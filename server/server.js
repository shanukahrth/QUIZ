'use strict';
/* HTTP server: static files, tiny router, security headers, background sweeper. No framework dependencies. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const dbm = require('./db');
const U = require('./util');
const E = require('./engine');

const ROOT = path.join(__dirname, '..');
const PORT = parseInt(process.env.PORT || '3000', 10);
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const MAX_BODY = 8 * 1024 * 1024;

const routes = [];
function route(method, pattern, opts, handler) {
  if (typeof opts === 'function') { handler = opts; opts = {}; }
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:[a-zA-Z_]+/g, (m) => { keys.push(m.slice(1)); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, opts, handler });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8' };
const STATIC_DIRS = ['css', 'js', 'lib', 'admin', 'portal', 'samples'];
const STATIC_FILES = ['index.html', 'display.html'];
const gzCache = new Map();

function securityHeaders(res, https) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'");
  if (https) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
}

function sendJson(res, status, data, extraHeaders) {
  const body = JSON.stringify(data);
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) }, extraHeaders || {}));
  res.end(body);
}

function serveFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    const ext = path.extname(file).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const isHtml = ext === '.html';
    const headers = { 'Content-Type': type, 'Cache-Control': isHtml ? 'no-store' : 'public, max-age=300' };
    const textual = /^(text|application\/(json|javascript))/.test(type) || ext === '.js';
    if (textual && /gzip/.test(req.headers['accept-encoding'] || '')) {
      const key = file + ':' + st.mtimeMs;
      let gz = gzCache.get(key);
      if (!gz) { gz = zlib.gzipSync(fs.readFileSync(file)); gzCache.set(key, gz); }
      headers['Content-Encoding'] = 'gzip'; headers['Content-Length'] = gz.length;
      res.writeHead(200, headers); return res.end(gz);
    }
    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
  });
}

function parseCookies(h) {
  const out = {};
  String(h || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new E.HttpError(413, 'Request too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(new E.HttpError(400, 'Invalid JSON.')); }
    });
    req.on('error', reject);
  });
}

/* ---------- auth helpers ---------- */
async function loadAdmin(ctx) {
  const tok = parseCookies(ctx.req.headers.cookie).qz_admin;
  if (!tok) return null;
  const row = await dbm.db.get(
    'SELECT u.id AS id, u.username AS username, u.name AS name, u.role AS role, s.expires_at AS expires_at FROM admin_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND u.active = 1', [U.sha256(tok)]);
  if (!row || row.expires_at < Date.now()) return null;
  return row;
}
async function loadParticipant(ctx) {
  const h = ctx.req.headers.authorization || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!tok) return null;
  const s = await dbm.db.get(
    `SELECT s.active AS sactive, s.expires_at AS expires_at, p.id AS id, p.exam_id AS exam_id, p.code AS code, p.full_name AS full_name, p.organisation AS organisation
     FROM participant_sessions s JOIN participants p ON p.id = s.participant_id WHERE s.token_hash = ?`, [U.sha256(tok)]);
  if (!s || s.expires_at < Date.now()) return null;
  if (!s.sactive) throw new E.HttpError(401, 'This session was signed out because you logged in on another device or browser.', { code: 'session_replaced' });
  return s;
}

const ROLE_RANK = { viewer: 1, admin: 2, superadmin: 3 };
async function handle(req, res) {
  const t0 = Date.now();
  const u = new URL(req.url, 'http://x');
  const pathname = decodeURIComponent(u.pathname);
  const https = req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === '1';
  securityHeaders(res, https);
  const ip = (TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';

  if (pathname === '/healthz') return sendJson(res, 200, { ok: true, db: dbm.db.kind, time: Date.now() });

  if (pathname.startsWith('/api/')) {
    const ctx = { req, res, ip, query: Object.fromEntries(u.searchParams), params: {}, body: {}, https, ua: req.headers['user-agent'] || '' };
    try {
      const r = routes.find((x) => x.method === req.method && x.re.test(pathname));
      if (!r) throw new E.HttpError(404, 'Not found.');
      const m = r.re.exec(pathname); r.keys.forEach((k, i) => { ctx.params[k] = m[i + 1]; });
      if (req.method !== 'GET' && req.method !== 'HEAD') ctx.body = await readBody(req);
      if (r.opts.auth === 'admin') {
        if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'qz') throw new E.HttpError(403, 'Missing request header.');
        ctx.admin = await loadAdmin(ctx);
        if (!ctx.admin) throw new E.HttpError(401, 'Please sign in.');
        const need = r.opts.role || 'viewer';
        if (ROLE_RANK[ctx.admin.role] < ROLE_RANK[need]) throw new E.HttpError(403, 'Your role does not allow this action.');
      } else if (r.opts.auth === 'participant') {
        ctx.participant = await loadParticipant(ctx);
        if (!ctx.participant) throw new E.HttpError(401, 'Please sign in.', { code: 'unauthenticated' });
      }
      const out = await r.handler(ctx);
      if (!res.writableEnded) sendJson(res, 200, out === undefined ? { ok: true } : out);
    } catch (e) {
      if (e instanceof E.HttpError) return sendJson(res, e.status, Object.assign({ error: e.message }, e.extra || {}));
      console.error('[error]', req.method, pathname, e && e.stack || e);
      sendJson(res, 500, { error: 'Server error. Please try again.' });
    }
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }

  // pages
  if (pathname === '/' || pathname === '/portal' || pathname.startsWith('/e/')) return serveFile(req, res, path.join(ROOT, 'portal', 'index.html'));
  if (pathname === '/admin' || pathname === '/admin/') return serveFile(req, res, path.join(ROOT, 'admin', 'index.html'));
  const rel = pathname.replace(/^\/+/, '');
  const top = rel.split('/')[0];
  if (STATIC_FILES.includes(rel) || STATIC_DIRS.includes(top)) {
    const file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end(); }
    return serveFile(req, res, file);
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found');
}

async function ensureSettings() {
  const db = dbm.db;
  let s = await db.get("SELECT value FROM settings WHERE key = 'secret'");
  if (!s) {
    await db.run("INSERT INTO settings (key, value) VALUES ('secret', ?) ON CONFLICT (key) DO NOTHING", [U.rid(32)]);
    s = await db.get("SELECT value FROM settings WHERE key = 'secret'");
  }
  return s.value;
}
async function ensureAdmin() {
  const db = dbm.db;
  const c = await db.get('SELECT COUNT(*) AS c FROM users');
  if (c.c > 0) return;
  const username = process.env.ADMIN_USERNAME || 'admin';
  const given = process.env.ADMIN_PASSWORD;
  const pw = given || U.code(12);
  await db.run('INSERT INTO users (id, username, name, role, pass_hash, active, created_at) VALUES (?,?,?,?,?,?,?)',
    [U.rid(8), username, 'Administrator', 'superadmin', await U.hashPassword(pw), 1, Date.now()]);
  console.log('\n==============================================================');
  console.log(' FIRST RUN: administrator account created');
  console.log('   username: ' + username);
  console.log('   password: ' + (given ? '(the ADMIN_PASSWORD you configured)' : pw));
  if (!given) console.log('   Sign in at /admin and change this password straight away.');
  console.log('==============================================================\n');
}

async function start() {
  const db = await dbm.init();
  const secret = await ensureSettings();
  await ensureAdmin();
  require('./routes-public')(route, { secret });
  require('./routes-admin')(route, { secret });
  const server = http.createServer((req, res) => { handle(req, res).catch((e) => { console.error(e); try { res.writeHead(500); res.end(); } catch (x) {} }); });
  server.keepAliveTimeout = 65000;
  server.listen(PORT, () => console.log(`Quiz platform running on http://localhost:${PORT}  (database: ${db.kind})`));
  const sweep = async () => { try { const n = await E.sweepExpired(db); if (n) console.log(`[sweeper] auto-submitted ${n} expired attempt(s)`); } catch (e) { console.error('[sweeper]', e.message); } };
  setInterval(sweep, 5000).unref();
  setInterval(() => { db.run('DELETE FROM admin_sessions WHERE expires_at < ?', [Date.now()]).catch(() => {}); db.run('DELETE FROM participant_sessions WHERE expires_at < ?', [Date.now()]).catch(() => {}); }, 3600e3).unref();
  const stop = async () => { console.log('Shutting down…'); server.close(); try { await db.close(); } catch (e) {} process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  return server;
}
if (require.main === module) start().catch((e) => { console.error('Failed to start:', e); process.exit(1); });
module.exports = { start };
