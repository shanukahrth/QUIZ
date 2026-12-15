'use strict';
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L
const rid = (n = 16) => crypto.randomBytes(n).toString('hex');
function code(len) { const b = crypto.randomBytes(len); let s = ''; for (let i = 0; i < len; i++) s += ALPHA[b[i] % ALPHA.length]; return s; }
const newPin = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = await scrypt(pw, salt, 32);
  return salt.toString('hex') + ':' + h.toString('hex');
}
async function verifyPassword(pw, stored) {
  try {
    const [salt, h] = String(stored).split(':');
    const c = await scrypt(pw, Buffer.from(salt, 'hex'), 32);
    const hb = Buffer.from(h, 'hex');
    return hb.length === c.length && crypto.timingSafeEqual(c, hb);
  } catch (e) { return false; }
}
// PIN hashing: keyed HMAC (fast, non-blocking); brute force is stopped by lockouts + rate limits
const pinHash = (secret, participantCode, pin) => crypto.createHmac('sha256', secret).update(participantCode + ':' + pin).digest('hex');
function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(0, i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/* ----- in-memory rate limiter (single node). For multi-node, put a limiter in front (e.g. the host's WAF). ----- */
const buckets = new Map();
function hit(key, limit, windowMs) {
  const now = Date.now();
  let arr = buckets.get(key);
  if (!arr) { arr = []; buckets.set(key, arr); }
  while (arr.length && arr[0] <= now - windowMs) arr.shift();
  if (arr.length >= limit) return false;
  arr.push(now);
  return true;
}
setInterval(() => { const now = Date.now(); for (const [k, a] of buckets) { if (!a.length || a[a.length - 1] < now - 3600e3) buckets.delete(k); } }, 600e3).unref();

/* ----- validation ----- */
const normNic = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, '');
const isNic = (s) => /^(\d{9}[VX]|\d{12})$/.test(s);
const normMobile = (s) => { let d = String(s || '').replace(/[^\d+]/g, ''); if (d.startsWith('+')) d = d.slice(1); return d.replace(/\D/g, ''); };
const isMobile = (d) => d.length >= 9 && d.length <= 15;
/* Identity key for a phone number: the last 9 digits, so 0771234567, +94771234567 and 94771234567 are the same person. */
const mobileKey = (d) => String(d || '').replace(/\D/g, '').slice(-9);
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) && s.length <= 160;
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

module.exports = { rid, code, newPin, sha256, hashPassword, verifyPassword, pinHash, safeEq, shuffle, hit, normNic, isNic, normMobile, isMobile, mobileKey, isEmail, clean, slugify };
