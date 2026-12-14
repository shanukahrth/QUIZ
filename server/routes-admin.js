'use strict';
/* Administrator API (/api/admin/*). Roles: viewer (read only) < admin (manage) < superadmin (users). */
const dbm = require('./db');
const U = require('./util');
const E = require('./engine');
const { HttpError } = E;

module.exports = function (route, { secret }) {
  const db = () => dbm.db;
  const A = { auth: 'admin' };                          // any signed-in role, read
  const W = { auth: 'admin', role: 'admin' };           // manage
  const S = { auth: 'admin', role: 'superadmin' };      // users
  const bool = (v) => (v ? 1 : 0);
  const SESSION_MS = 12 * 3600e3;
  const actor = (c) => ({ actorType: 'admin', actorId: c.admin.username, ip: c.ip });

  async function getExam(id) {
    const ex = await db().get('SELECT * FROM exams WHERE id = ?', [id]);
    if (!ex) throw new HttpError(404, 'Examination not found.');
    return ex;
  }
  const examOut = (ex) => Object.assign({}, ex, { duration_min: Math.round(ex.duration_sec / 6) / 10 });
  async function hasAttempts(examId) { return (await db().get("SELECT COUNT(*) AS c FROM attempts WHERE exam_id = ? AND status <> 'voided'", [examId])).c > 0; }
  async function poolSize(examId) {
    return (await db().get('SELECT COUNT(*) AS c FROM exam_questions eq JOIN questions q ON q.id = eq.question_id WHERE eq.exam_id = ? AND q.deleted = 0', [examId])).c;
  }

  /* ================= auth ================= */
  route('POST', '/api/admin/login', async (c) => {
    const username = U.clean(c.body.username, 60).toLowerCase(), password = String(c.body.password || '');
    if (!U.hit('alogin:' + c.ip + ':' + username, 10, 15 * 60e3)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes.');
    const u = await db().get('SELECT * FROM users WHERE LOWER(username) = ? AND active = 1', [username]);
    const ok = u && await U.verifyPassword(password, u.pass_hash);
    if (!ok) { await E.audit(db(), { actorType: 'admin', actorId: username, ip: c.ip, event: 'admin_login_failed' }); throw new HttpError(401, 'Incorrect username or password.'); }
    const token = U.rid(32), now = Date.now();
    await db().run('INSERT INTO admin_sessions (token_hash, user_id, created_at, expires_at, ip) VALUES (?,?,?,?,?)', [U.sha256(token), u.id, now, now + SESSION_MS, c.ip]);
    await db().run('UPDATE users SET last_login = ? WHERE id = ?', [now, u.id]);
    await E.audit(db(), { actorType: 'admin', actorId: u.username, ip: c.ip, event: 'admin_login' });
    c.res.setHeader('Set-Cookie', `qz_admin=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}${c.https ? '; Secure' : ''}`);
    return { user: { username: u.username, name: u.name, role: u.role } };
  });
  route('POST', '/api/admin/logout', A, async (c) => {
    const m = /qz_admin=([^;]+)/.exec(c.req.headers.cookie || '');
    if (m) await db().run('DELETE FROM admin_sessions WHERE token_hash = ?', [U.sha256(m[1])]);
    c.res.setHeader('Set-Cookie', 'qz_admin=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    return { ok: true };
  });
  route('GET', '/api/admin/me', A, async (c) => ({ user: { username: c.admin.username, name: c.admin.name, role: c.admin.role }, db: db().kind, server_now: Date.now() }));
  route('POST', '/api/admin/change-password', A, async (c) => {
    const u = await db().get('SELECT * FROM users WHERE id = ?', [c.admin.id]);
    if (!(await U.verifyPassword(String(c.body.current || ''), u.pass_hash))) throw new HttpError(400, 'Current password is incorrect.');
    const np = String(c.body.next || '');
    if (np.length < 10) throw new HttpError(400, 'New password must be at least 10 characters.');
    await db().run('UPDATE users SET pass_hash = ? WHERE id = ?', [await U.hashPassword(np), u.id]);
    await E.audit(db(), Object.assign(actor(c), { event: 'admin_password_changed' }));
    return { ok: true };
  });

  /* ================= users ================= */
  route('GET', '/api/admin/users', S, async () => ({ users: await db().all('SELECT id, username, name, role, active, created_at, last_login FROM users ORDER BY created_at') }));
  route('POST', '/api/admin/users', S, async (c) => {
    const username = U.clean(c.body.username, 60).toLowerCase(), name = U.clean(c.body.name, 80) || username, role = c.body.role, pw = String(c.body.password || '');
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new HttpError(400, 'Username: 3-40 letters, numbers, dot, dash or underscore.');
    if (!['viewer', 'admin', 'superadmin'].includes(role)) throw new HttpError(400, 'Invalid role.');
    if (pw.length < 10) throw new HttpError(400, 'Password must be at least 10 characters.');
    if (await db().get('SELECT id FROM users WHERE LOWER(username) = ?', [username])) throw new HttpError(409, 'That username already exists.');
    await db().run('INSERT INTO users (id, username, name, role, pass_hash, active, created_at) VALUES (?,?,?,?,?,1,?)', [U.rid(8), username, name, role, await U.hashPassword(pw), Date.now()]);
    await E.audit(db(), Object.assign(actor(c), { event: 'admin_user_created', detail: { username, role } }));
    return { ok: true };
  });
  route('PATCH', '/api/admin/users/:id', S, async (c) => {
    const u = await db().get('SELECT * FROM users WHERE id = ?', [c.params.id]);
    if (!u) throw new HttpError(404, 'User not found.');
    const b = c.body, role = b.role || u.role, active = b.active === undefined ? u.active : bool(b.active);
    if (!['viewer', 'admin', 'superadmin'].includes(role)) throw new HttpError(400, 'Invalid role.');
    if (u.id === c.admin.id && (!active || role !== 'superadmin')) throw new HttpError(400, 'You cannot demote or disable your own account.');
    let hash = u.pass_hash;
    if (b.password) { if (String(b.password).length < 10) throw new HttpError(400, 'Password must be at least 10 characters.'); hash = await U.hashPassword(String(b.password)); }
    await db().run('UPDATE users SET name = ?, role = ?, active = ?, pass_hash = ? WHERE id = ?', [U.clean(b.name || u.name, 80), role, active, hash, u.id]);
    if (!active || b.password) await db().run('DELETE FROM admin_sessions WHERE user_id = ?', [u.id]);
    await E.audit(db(), Object.assign(actor(c), { event: 'admin_user_updated', detail: { username: u.username, role, active, password_reset: !!b.password } }));
    return { ok: true };
  });

  /* ================= exams ================= */
  function parseExam(b, existing) {
    const out = {};
    const num = (v, def) => (v === '' || v === null || v === undefined ? def : Number(v));
    out.title = U.clean(b.title, 140);
    if (!out.title) throw new HttpError(400, 'Title is required.');
    out.description = String(b.description || '').slice(0, 4000);
    out.instructions = String(b.instructions || '').slice(0, 8000);
    out.id_prefix = String(b.id_prefix || 'QZ').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'QZ';
    for (const k of ['reg_open_at', 'reg_close_at', 'exam_open_at', 'exam_close_at']) {
      const v = b[k]; out[k] = v === null || v === '' || v === undefined ? null : Math.round(Number(v));
      if (out[k] !== null && !Number.isFinite(out[k])) throw new HttpError(400, 'Invalid date.');
    }
    if (out.reg_open_at && out.reg_close_at && out.reg_close_at <= out.reg_open_at) throw new HttpError(400, 'Registration closing must be after opening.');
    if (out.exam_open_at && out.exam_close_at && out.exam_close_at <= out.exam_open_at) throw new HttpError(400, 'Examination closing must be after opening.');
    const dm = num(b.duration_min, 20);
    if (!(dm >= 0.1 && dm <= 600)) throw new HttpError(400, 'Duration must be between 0.1 and 600 minutes.');
    out.duration_sec = Math.round(dm * 60);
    const mp = num(b.max_participants, null);
    if (mp !== null && !(Number.isInteger(mp) && mp >= 1)) throw new HttpError(400, 'Maximum participants must be a whole number (or empty for no limit).');
    out.max_participants = mp;
    const nq = num(b.num_questions, 40);
    if (!(Number.isInteger(nq) && nq >= 1 && nq <= 500)) throw new HttpError(400, 'Number of questions must be between 1 and 500.');
    out.num_questions = nq;
    out.shuffle_questions = bool(b.shuffle_questions === undefined ? 1 : b.shuffle_questions);
    out.shuffle_options = bool(b.shuffle_options === undefined ? 1 : b.shuffle_options);
    const mk = num(b.marks_per_question, 1);
    if (!(mk > 0 && mk <= 100)) throw new HttpError(400, 'Marks per question must be greater than 0.');
    out.marks_per_question = mk;
    const fc = num(b.finalists_count, 10);
    if (!(Number.isInteger(fc) && fc >= 1 && fc <= 500)) throw new HttpError(400, 'Number of finalists must be between 1 and 500.');
    out.finalists_count = fc;
    out.public_results = bool(b.public_results);
    return out;
  }
  const EXAM_COLS = ['slug', 'title', 'description', 'instructions', 'id_prefix', 'reg_open_at', 'reg_close_at', 'exam_open_at', 'exam_close_at', 'duration_sec', 'max_participants', 'num_questions', 'shuffle_questions', 'shuffle_options', 'marks_per_question', 'finalists_count', 'public_results'];

  route('GET', '/api/admin/exams', A, async () => {
    const list = await db().all('SELECT * FROM exams ORDER BY created_at DESC');
    const out = [];
    for (const ex of list) {
      const cnt = (await db().get('SELECT COUNT(*) AS c FROM participants WHERE exam_id = ?', [ex.id])).c;
      out.push(Object.assign(examOut(ex), { participants: cnt, pool: await poolSize(ex.id), registration: E.registrationState(ex, cnt), exam: E.examState(ex) }));
    }
    return { exams: out };
  });
  route('POST', '/api/admin/exams', W, async (c) => {
    const e = parseExam(c.body);
    let slug = U.slugify(c.body.slug || e.title) || 'exam';
    if (await db().get('SELECT id FROM exams WHERE slug = ?', [slug])) slug += '-' + U.code(3).toLowerCase();
    e.slug = slug;
    const id = U.rid(8), now = Date.now();
    const cols = EXAM_COLS;
    await db().run(`INSERT INTO exams (id, ${cols.join(',')}, status, registration_active, exam_state, created_at, updated_at) VALUES (?, ${cols.map(() => '?').join(',')}, 'published', 0, 'scheduled', ?, ?)`,
      [id, ...cols.map((k) => e[k]), now, now]);
    await E.audit(db(), Object.assign(actor(c), { examId: id, event: 'exam_created', detail: { title: e.title } }));
    return { exam: examOut(await getExam(id)) };
  });
  route('GET', '/api/admin/exams/:id', A, async (c) => ({ exam: examOut(await getExam(c.params.id)) }));
  route('PATCH', '/api/admin/exams/:id', W, async (c) => {
    const ex = await getExam(c.params.id);
    const e = parseExam(Object.assign({}, examOut(ex), c.body));
    if (await hasAttempts(ex.id)) {
      for (const k of ['duration_sec', 'num_questions', 'shuffle_questions', 'shuffle_options']) {
        if (e[k] !== ex[k]) throw new HttpError(409, 'Duration, number of questions and shuffle settings cannot be changed after participants have started the examination.');
      }
    }
    let slug = ex.slug;
    if (c.body.slug && U.slugify(c.body.slug) !== ex.slug) {
      slug = U.slugify(c.body.slug);
      if (!slug || await db().get('SELECT id FROM exams WHERE slug = ? AND id <> ?', [slug, ex.id])) throw new HttpError(409, 'That link name is already used.');
    }
    e.slug = slug;
    await db().run(`UPDATE exams SET ${EXAM_COLS.map((k) => k + ' = ?').join(', ')}, updated_at = ? WHERE id = ?`, [...EXAM_COLS.map((k) => e[k]), Date.now(), ex.id]);
    await E.audit(db(), Object.assign(actor(c), { examId: ex.id, event: 'exam_updated' }));
    return { exam: examOut(await getExam(ex.id)) };
  });
  route('DELETE', '/api/admin/exams/:id', S, async (c) => {
    const ex = await getExam(c.params.id);
    const n = (await db().get('SELECT COUNT(*) AS c FROM participants WHERE exam_id = ?', [ex.id])).c;
    if (n > 0) throw new HttpError(409, 'This examination has participants and cannot be deleted.');
    await db().run('DELETE FROM exam_questions WHERE exam_id = ?', [ex.id]);
    await db().run('DELETE FROM exams WHERE id = ?', [ex.id]);
    await E.audit(db(), Object.assign(actor(c), { event: 'exam_deleted', detail: { title: ex.title } }));
    return { ok: true };
  });
  route('POST', '/api/admin/exams/:id/action', W, async (c) => {
    const ex = await getExam(c.params.id), act = c.body.action;
    let extra = {};
    if (act === 'registration_open') await db().run('UPDATE exams SET registration_active = 1, updated_at = ? WHERE id = ?', [Date.now(), ex.id]);
    else if (act === 'registration_close') await db().run('UPDATE exams SET registration_active = 0, updated_at = ? WHERE id = ?', [Date.now(), ex.id]);
    else if (act === 'exam_start') {
      const pool = await poolSize(ex.id);
      if (!pool) throw new HttpError(409, 'Assign questions to this examination before starting it.');
      if (pool < ex.num_questions) throw new HttpError(409, `The examination needs ${ex.num_questions} questions but only ${pool} are assigned.`);
      await db().run("UPDATE exams SET exam_state = 'running', updated_at = ? WHERE id = ?", [Date.now(), ex.id]);
    } else if (act === 'exam_close') {
      await db().run("UPDATE exams SET exam_state = 'closed', updated_at = ? WHERE id = ?", [Date.now(), ex.id]);
      extra.auto_submitted = await E.finalizeAllForExam(db(), ex.id, 'exam_closed', actor(c));
    } else if (act === 'exam_schedule') await db().run("UPDATE exams SET exam_state = 'scheduled', updated_at = ? WHERE id = ?", [Date.now(), ex.id]);
    else throw new HttpError(400, 'Unknown action.');
    await E.audit(db(), Object.assign(actor(c), { examId: ex.id, event: 'exam_' + act, detail: extra }));
    return { exam: examOut(await getExam(ex.id)), ...extra };
  });

  /* ================= stats / live / leaderboard ================= */
  route('GET', '/api/admin/exams/:id/stats', A, async (c) => {
    const ex = await getExam(c.params.id);
    const rows = await E.ranked(db(), ex.id);
    const cnt = rows.length;
    return {
      exam: examOut(ex), registration: E.registrationState(ex, cnt), exam_state: E.examState(ex), pool: await poolSize(ex.id),
      stats: E.statsFromRows(rows),
      top: rows.filter((r) => r.rank).slice(0, ex.finalists_count).map(slim), server_now: Date.now()
    };
  });
  const slim = (r) => ({ rank: r.rank, code: r.code, name: r.full_name, organisation: r.organisation, score: r.score, correct: r.correct, incorrect: r.incorrect, unanswered: r.unanswered, total: r.total_q, percentage: r.percentage, time_taken_ms: r.time_taken_ms, submitted_at: r.submitted_at, status: r.astatus || 'not_started', reason: r.submit_reason });

  route('GET', '/api/admin/exams/:id/live', A, async (c) => {
    const ex = await getExam(c.params.id);
    const now = Date.now();
    const rows = await db().all(
      `SELECT p.code AS code, p.full_name AS name, p.organisation AS organisation, a.id AS aid, a.started_at AS started_at, a.deadline_at AS deadline_at, a.last_seen_at AS last_seen_at, a.total_q AS total_q,
              (SELECT COUNT(*) FROM answers an WHERE an.attempt_id = a.id AND an.chosen_pos IS NOT NULL) AS answered, p.id AS pid
       FROM attempts a JOIN participants p ON p.id = a.participant_id WHERE a.exam_id = ? AND a.status = 'in_progress' ORDER BY a.started_at`, [ex.id]);
    const ev = await db().all("SELECT participant_id, event, COUNT(*) AS n FROM audit_log WHERE exam_id = ? AND (event LIKE 'client_%' OR event IN ('connection_interruption','session_takeover','ip_change')) GROUP BY participant_id, event", [ex.id]);
    const evBy = {};
    ev.forEach((e) => { (evBy[e.participant_id] = evBy[e.participant_id] || {})[e.event] = e.n; });
    const recent = await db().all(
      `SELECT l.at AS at, l.event AS event, l.detail AS detail, p.code AS code, p.full_name AS name FROM audit_log l LEFT JOIN participants p ON p.id = l.participant_id
       WHERE l.exam_id = ? AND l.participant_id IS NOT NULL ORDER BY l.at DESC LIMIT 40`, [ex.id]);
    return {
      server_now: now,
      active: rows.map((r) => ({ code: r.code, name: r.name, organisation: r.organisation, started_at: r.started_at, deadline_at: r.deadline_at, last_seen_at: r.last_seen_at, answered: r.answered, total: r.total_q,
        online: r.last_seen_at && now - r.last_seen_at < 30000, events: evBy[r.pid] || {} })),
      recent: recent.map((r) => ({ at: r.at, event: r.event, code: r.code, name: r.name, detail: r.detail ? JSON.parse(r.detail) : null }))
    };
  });

  route('GET', '/api/admin/exams/:id/leaderboard', A, async (c) => {
    const ex = await getExam(c.params.id);
    const q = c.query;
    let rows = await E.ranked(db(), ex.id);
    const total = rows.length;
    if (q.status) rows = rows.filter((r) => (r.astatus || 'not_started') === q.status);
    if (q.org) rows = rows.filter((r) => (r.organisation || '').toLowerCase().includes(String(q.org).toLowerCase()));
    if (q.min !== undefined && q.min !== '') rows = rows.filter((r) => r.score !== null && r.score >= Number(q.min));
    if (q.max !== undefined && q.max !== '') rows = rows.filter((r) => r.score !== null && r.score <= Number(q.max));
    if (q.from) rows = rows.filter((r) => r.submitted_at && r.submitted_at >= Number(q.from));
    if (q.to) rows = rows.filter((r) => r.submitted_at && r.submitted_at <= Number(q.to));
    if (q.search) { const s = String(q.search).toLowerCase(); rows = rows.filter((r) => (r.full_name + ' ' + r.code).toLowerCase().includes(s)); }
    return { exam: examOut(ex), total, finalists_count: ex.finalists_count, rows: rows.map((r) => Object.assign(slim(r), { fstatus: r.fstatus, team: r.team, started_at: r.started_at })) };
  });
  route('POST', '/api/admin/exams/:id/rescore', W, async (c) => {
    const ex = await getExam(c.params.id);
    const r = await E.rescoreExam(db(), ex.id, { actorId: c.admin.username, ip: c.ip });
    return r;
  });

  /* ================= participants ================= */
  route('GET', '/api/admin/exams/:id/participants', A, async (c) => {
    const ex = await getExam(c.params.id);
    const rows = await E.ranked(db(), ex.id);
    return { participants: rows.map((r) => ({ id: r.pid, code: r.code, name: r.full_name, nic: r.nic, mobile: r.mobile, email: r.email, organisation: r.organisation, registered_at: r.registered_at, status: r.astatus || 'not_started', score: r.score, rank: r.rank })) };
  });
  route('GET', '/api/admin/participants/:pid', A, async (c) => {
    const p = await db().get('SELECT id, exam_id, code, full_name, nic, mobile, email, organisation, registered_at, ip FROM participants WHERE id = ?', [c.params.pid]);
    if (!p) throw new HttpError(404, 'Participant not found.');
    const a = await db().get("SELECT * FROM attempts WHERE participant_id = ? AND status <> 'voided'", [p.id]);
    let detail = [];
    if (a) {
      const order = JSON.parse(a.question_order), perm = JSON.parse(a.option_perm);
      const ph = order.map(() => '?').join(',');
      const qs = await db().all(`SELECT id, text, opt_a, opt_b, opt_c, opt_d, correct FROM questions WHERE id IN (${ph})`, order);
      const ans = await db().all('SELECT question_id, chosen_orig, saved_at FROM answers WHERE attempt_id = ?', [a.id]);
      const am = {}; ans.forEach((x) => { am[x.question_id] = x; });
      const qm = {}; qs.forEach((x) => { qm[x.id] = x; });
      detail = order.map((id, i) => { const q = qm[id], x = am[id]; return { n: i + 1, text: q.text, correct: q.correct, chosen: x ? x.chosen_orig : null, saved_at: x ? x.saved_at : null }; });
    }
    const events = await db().all('SELECT at, event, detail, ip FROM audit_log WHERE participant_id = ? ORDER BY at DESC LIMIT 200', [p.id]);
    return { participant: p, attempt: a ? { status: a.status, started_at: a.started_at, submitted_at: a.submitted_at, time_taken_ms: a.time_taken_ms, score: a.score, correct: a.correct, incorrect: a.incorrect, unanswered: a.unanswered, total: a.total_q, reason: a.submit_reason } : null, answers: detail, events: events.map((e) => Object.assign(e, { detail: e.detail ? JSON.parse(e.detail) : null })) };
  });
  route('PATCH', '/api/admin/participants/:pid', W, async (c) => {
    const p = await db().get('SELECT * FROM participants WHERE id = ?', [c.params.pid]);
    if (!p) throw new HttpError(404, 'Participant not found.');
    const b = c.body;
    const name = U.clean(b.full_name || p.full_name, 100), org = U.clean(b.organisation || p.organisation, 120), email = U.clean(b.email || p.email, 160).toLowerCase();
    const mobile = b.mobile ? U.normMobile(b.mobile) : p.mobile, nic = b.nic ? U.normNic(b.nic) : p.nic_norm;
    if (!U.isNic(nic)) throw new HttpError(400, 'Invalid NIC.'); if (!U.isMobile(mobile)) throw new HttpError(400, 'Invalid mobile number.'); if (!U.isEmail(email)) throw new HttpError(400, 'Invalid email.');
    if (nic !== p.nic_norm && await db().get('SELECT id FROM participants WHERE exam_id = ? AND nic_norm = ?', [p.exam_id, nic])) throw new HttpError(409, 'That NIC is already registered.');
    await db().run('UPDATE participants SET full_name = ?, organisation = ?, email = ?, mobile = ?, nic = ?, nic_norm = ? WHERE id = ?', [name, org, email, mobile, nic, nic, p.id]);
    await E.audit(db(), Object.assign(actor(c), { examId: p.exam_id, participantId: p.id, event: 'participant_edited' }));
    return { ok: true };
  });
  route('POST', '/api/admin/participants/:pid/reset-pin', W, async (c) => {
    const p = await db().get('SELECT * FROM participants WHERE id = ?', [c.params.pid]);
    if (!p) throw new HttpError(404, 'Participant not found.');
    const pin = U.newPin();
    await db().run('UPDATE participants SET pin_hash = ?, failed_logins = 0, locked_until = 0 WHERE id = ?', [U.pinHash(secret, p.code, pin), p.id]);
    await db().run('UPDATE participant_sessions SET active = 0 WHERE participant_id = ?', [p.id]);
    await E.audit(db(), Object.assign(actor(c), { examId: p.exam_id, participantId: p.id, event: 'participant_pin_reset' }));
    return { participant_id: p.code, pin };
  });
  route('POST', '/api/admin/participants/:pid/void-attempt', W, async (c) => {
    const p = await db().get('SELECT * FROM participants WHERE id = ?', [c.params.pid]);
    if (!p) throw new HttpError(404, 'Participant not found.');
    const r = await db().run("UPDATE attempts SET status = 'voided', finalized_at = ? WHERE participant_id = ? AND status <> 'voided'", [Date.now(), p.id]);
    if (!r.changes) throw new HttpError(409, 'There is no attempt to void.');
    await db().run('DELETE FROM finalists WHERE participant_id = ?', [p.id]);
    await E.audit(db(), Object.assign(actor(c), { examId: p.exam_id, participantId: p.id, event: 'attempt_voided', detail: { reason: String(c.body.reason || '').slice(0, 200) } }));
    return { ok: true };
  });
  route('DELETE', '/api/admin/participants/:pid', W, async (c) => {
    const p = await db().get('SELECT * FROM participants WHERE id = ?', [c.params.pid]);
    if (!p) throw new HttpError(404, 'Participant not found.');
    const n = (await db().get('SELECT COUNT(*) AS c FROM attempts WHERE participant_id = ?', [p.id])).c;
    if (n) throw new HttpError(409, 'This participant has an examination attempt on record and cannot be deleted. Void the attempt instead.');
    await db().run('DELETE FROM participant_sessions WHERE participant_id = ?', [p.id]);
    await db().run('DELETE FROM participants WHERE id = ?', [p.id]);
    await E.audit(db(), Object.assign(actor(c), { examId: p.exam_id, event: 'participant_deleted', detail: { code: p.code } }));
    return { ok: true };
  });

  /* ================= question bank ================= */
  function cleanQuestion(r, i) {
    const t = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
    const q = { round: t(r.round, 60), qnum: Number(r.qnum), text: t(r.text, 1000), a: t(r.a, 400), b: t(r.b, 400), c: t(r.c, 400), d: t(r.d, 400), correct: String(r.correct || '').trim().toUpperCase() };
    const row = i === undefined ? '' : ` (row ${i + 1})`;
    if (!q.round) throw new HttpError(400, 'Round is missing' + row);
    if (!Number.isInteger(q.qnum) || q.qnum < 1 || q.qnum > 100000) throw new HttpError(400, 'Invalid question number' + row);
    if (!q.text) throw new HttpError(400, 'Question text is missing' + row);
    if (!q.a || !q.b || !q.c || !q.d) throw new HttpError(400, 'All four options are required' + row);
    if (!['A', 'B', 'C', 'D'].includes(q.correct)) throw new HttpError(400, 'Correct answer must be A, B, C or D' + row);
    return q;
  }
  route('POST', '/api/admin/bank/import', W, async (c) => {
    const rows = Array.isArray(c.body.rows) ? c.body.rows : [];
    if (!rows.length) throw new HttpError(400, 'No questions to import.');
    if (rows.length > 2000) throw new HttpError(400, 'Too many questions in one upload (max 2000).');
    const batch = U.clean(c.body.batch || 'Upload ' + new Date().toISOString().slice(0, 16).replace('T', ' '), 80);
    const clean = rows.map(cleanQuestion);
    const seen = new Set();
    clean.forEach((q, i) => { const k = q.round.toLowerCase() + '|' + q.qnum; if (seen.has(k)) throw new HttpError(400, `Duplicate: ${q.round} question ${q.qnum} (row ${i + 1})`); seen.add(k); });
    const now = Date.now();
    await db().tx(async (t) => {
      for (const q of clean) await t.run('INSERT INTO questions (id, round, qnum, text, opt_a, opt_b, opt_c, opt_d, correct, qtype, batch, created_at, deleted) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)', [U.rid(8), q.round, q.qnum, q.text, q.a, q.b, q.c, q.d, q.correct, 'single', batch, now]);
      await E.audit(t, Object.assign(actor(c), { event: 'bank_import', detail: { count: clean.length, batch } }));
    });
    return { imported: clean.length, batch };
  });
  async function lockedQuestionIds() {
    const rows = await db().all("SELECT DISTINCT eq.question_id AS id FROM exam_questions eq JOIN attempts a ON a.exam_id = eq.exam_id AND a.status <> 'voided'");
    return new Set(rows.map((r) => r.id));
  }
  route('GET', '/api/admin/bank', A, async (c) => {
    const where = ['q.deleted = 0'], p = [];
    if (c.query.round) { where.push('q.round = ?'); p.push(c.query.round); }
    if (c.query.batch) { where.push('q.batch = ?'); p.push(c.query.batch); }
    if (c.query.q) { where.push('LOWER(q.text) LIKE ?'); p.push('%' + String(c.query.q).toLowerCase() + '%'); }
    const rows = await db().all(`SELECT q.id AS id, q.round AS round, q.qnum AS qnum, q.text AS text, q.opt_a AS a, q.opt_b AS b, q.opt_c AS c, q.opt_d AS d, q.correct AS correct, q.batch AS batch FROM questions q WHERE ${where.join(' AND ')} ORDER BY q.batch, q.round, q.qnum LIMIT 3000`, p);
    const inExam = new Set(c.query.exam ? (await db().all('SELECT question_id FROM exam_questions WHERE exam_id = ?', [c.query.exam])).map((r) => r.question_id) : []);
    const locked = await lockedQuestionIds();
    const meta = await db().all('SELECT DISTINCT round, batch FROM questions WHERE deleted = 0');
    return { questions: rows.map((r) => Object.assign(r, { in_exam: inExam.has(r.id), locked: locked.has(r.id) })), rounds: [...new Set(meta.map((m) => m.round))].sort(), batches: [...new Set(meta.map((m) => m.batch))].sort() };
  });
  route('PATCH', '/api/admin/bank/:id', W, async (c) => {
    if ((await lockedQuestionIds()).has(c.params.id)) throw new HttpError(409, 'This question belongs to an examination that has already been attempted and cannot be edited.');
    const cur = await db().get('SELECT * FROM questions WHERE id = ? AND deleted = 0', [c.params.id]);
    if (!cur) throw new HttpError(404, 'Question not found.');
    const q = cleanQuestion(Object.assign({ round: cur.round, qnum: cur.qnum }, c.body));
    await db().run('UPDATE questions SET round=?, qnum=?, text=?, opt_a=?, opt_b=?, opt_c=?, opt_d=?, correct=? WHERE id=?', [q.round, q.qnum, q.text, q.a, q.b, q.c, q.d, q.correct, cur.id]);
    await E.audit(db(), Object.assign(actor(c), { event: 'bank_question_edited', detail: { id: cur.id } }));
    return { ok: true };
  });
  route('POST', '/api/admin/bank/delete', W, async (c) => {
    const ids = Array.isArray(c.body.ids) ? c.body.ids.map(String) : [];
    const locked = await lockedQuestionIds();
    const ok = ids.filter((i) => !locked.has(i));
    await db().tx(async (t) => {
      for (const id of ok) { await t.run('DELETE FROM exam_questions WHERE question_id = ?', [id]); await t.run('UPDATE questions SET deleted = 1 WHERE id = ?', [id]); }
    });
    await E.audit(db(), Object.assign(actor(c), { event: 'bank_deleted', detail: { count: ok.length, skipped_locked: ids.length - ok.length } }));
    return { deleted: ok.length, skipped: ids.length - ok.length };
  });

  route('PUT', '/api/admin/exams/:id/questions', W, async (c) => {
    const ex = await getExam(c.params.id);
    if (await hasAttempts(ex.id)) throw new HttpError(409, 'Questions cannot be changed after participants have started the examination.');
    const ids = Array.isArray(c.body.ids) ? c.body.ids.map(String) : [];
    const mode = c.body.mode || 'replace';
    const cur = (await db().all('SELECT question_id FROM exam_questions WHERE exam_id = ? ORDER BY position', [ex.id])).map((r) => r.question_id);
    let next;
    if (mode === 'add') next = cur.concat(ids.filter((i) => !cur.includes(i)));
    else if (mode === 'remove') next = cur.filter((i) => !ids.includes(i));
    else next = [...new Set(ids)];
    if (next.length) {
      const ph = next.map(() => '?').join(',');
      const ok = await db().all(`SELECT id FROM questions WHERE deleted = 0 AND id IN (${ph})`, next);
      const okSet = new Set(ok.map((r) => r.id));
      next = next.filter((i) => okSet.has(i));
    }
    await db().tx(async (t) => {
      await t.run('DELETE FROM exam_questions WHERE exam_id = ?', [ex.id]);
      for (let i = 0; i < next.length; i++) await t.run('INSERT INTO exam_questions (exam_id, question_id, position) VALUES (?,?,?)', [ex.id, next[i], i]);
      await E.audit(t, Object.assign(actor(c), { examId: ex.id, event: 'exam_questions_set', detail: { mode, count: next.length } }));
    });
    return { count: next.length };
  });

  /* ================= finalists ================= */
  route('GET', '/api/admin/exams/:id/finalists', A, async (c) => {
    const ex = await getExam(c.params.id);
    const rows = (await E.ranked(db(), ex.id)).filter((r) => r.rank);
    const approved = rows.filter((r) => r.fstatus === 'approved');
    return { exam: examOut(ex), candidates: rows.slice(0, ex.finalists_count + 10).map((r) => Object.assign(slim(r), { pid: r.pid, email: r.email, mobile: r.mobile, fstatus: r.fstatus, team: r.team })), approved_count: approved.length, cutoff: ex.finalists_count };
  });
  route('PUT', '/api/admin/exams/:id/finalists', W, async (c) => {
    const ex = await getExam(c.params.id);
    const codes = Array.isArray(c.body.codes) ? c.body.codes.map(String) : [];
    const rows = (await E.ranked(db(), ex.id)).filter((r) => r.rank);
    const pick = rows.filter((r) => codes.includes(r.code));
    if (pick.length !== codes.length) throw new HttpError(400, 'Only participants who have submitted the examination can be finalists.');
    await db().tx(async (t) => {
      const existing = await t.all('SELECT participant_id, team, transferred_at FROM finalists WHERE exam_id = ?', [ex.id]);
      const prev = {}; existing.forEach((e) => { prev[e.participant_id] = e; });
      await t.run('DELETE FROM finalists WHERE exam_id = ?', [ex.id]);
      for (const r of pick) {
        const old = prev[r.pid];
        await t.run('INSERT INTO finalists (exam_id, participant_id, status, team, rank_snapshot, score_snapshot, time_snapshot, approved_by, approved_at, transferred_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
          [ex.id, r.pid, 'approved', old ? old.team : null, r.rank, r.score, r.time_taken_ms, c.admin.username, Date.now(), old ? old.transferred_at : null]);
      }
      await E.audit(t, Object.assign(actor(c), { examId: ex.id, event: 'finalists_approved', detail: { codes } }));
    });
    return { approved: pick.length };
  });
  route('POST', '/api/admin/exams/:id/finalists/teams', W, async (c) => {
    const ex = await getExam(c.params.id);
    const fin = (await E.ranked(db(), ex.id)).filter((r) => r.fstatus === 'approved').sort((a, b) => a.rank - b.rank);
    if (!fin.length) throw new HttpError(409, 'Approve finalists first.');
    const assign = {};
    if (c.body.mode === 'auto') {
      const size = Math.max(1, Math.min(50, parseInt(c.body.team_size, 10) || 2));
      const nTeams = Math.ceil(fin.length / size);
      // snake draft by rank so teams are balanced in strength
      fin.forEach((r, i) => { const round = Math.floor(i / nTeams), pos = i % nTeams; const t = round % 2 === 0 ? pos : nTeams - 1 - pos; assign[r.code] = 'Team ' + (t + 1); });
    } else if (c.body.mode === 'clear') {
      fin.forEach((r) => { assign[r.code] = null; });
    } else if (c.body.assignments && typeof c.body.assignments === 'object') {
      for (const k of Object.keys(c.body.assignments)) assign[k] = c.body.assignments[k] ? U.clean(c.body.assignments[k], 40) : null;
    } else throw new HttpError(400, 'Invalid request.');
    await db().tx(async (t) => {
      for (const r of fin) if (r.code in assign) await t.run('UPDATE finalists SET team = ? WHERE exam_id = ? AND participant_id = ?', [assign[r.code], ex.id, r.pid]);
      await E.audit(t, Object.assign(actor(c), { examId: ex.id, event: 'finalist_teams_assigned', detail: { mode: c.body.mode || 'manual' } }));
    });
    return { ok: true };
  });
  async function physicalPayload(ex) {
    const fin = (await E.ranked(db(), ex.id)).filter((r) => r.fstatus === 'approved').sort((a, b) => a.rank - b.rank);
    return {
      source: 'online-qualifier', exam: ex.title, exam_id: ex.id, generated_at: Date.now(),
      finalists: fin.map((r, i) => ({ no: i + 1, participant_id: r.code, name: r.full_name, organisation: r.organisation, mobile: r.mobile, email: r.email, score: r.score, total: r.total_q, time_taken_ms: r.time_taken_ms, rank: r.rank, team: r.team || '', status: 'Selected' }))
    };
  }
  route('GET', '/api/admin/exams/:id/finalists/physical', A, async (c) => physicalPayload(await getExam(c.params.id)));
  route('POST', '/api/admin/exams/:id/finalists/transfer', W, async (c) => {
    const ex = await getExam(c.params.id);
    const p = await physicalPayload(ex);
    if (!p.finalists.length) throw new HttpError(409, 'Approve finalists first.');
    await db().run('UPDATE finalists SET transferred_at = ? WHERE exam_id = ? AND status = ?', [Date.now(), ex.id, 'approved']);
    await E.audit(db(), Object.assign(actor(c), { examId: ex.id, event: 'finalists_transferred', detail: { count: p.finalists.length } }));
    return p;
  });

  /* ================= audit ================= */
  route('GET', '/api/admin/audit', A, async (c) => {
    const where = ['1=1'], p = [];
    if (c.query.exam) { where.push('l.exam_id = ?'); p.push(c.query.exam); }
    if (c.query.event) { where.push('l.event = ?'); p.push(c.query.event); }
    if (c.query.code) { where.push('(UPPER(pp.code) = ? OR LOWER(l.actor_id) = ?)'); p.push(String(c.query.code).toUpperCase(), String(c.query.code).toLowerCase()); }
    const rows = await db().all(`SELECT l.at AS at, l.actor_type AS actor_type, l.actor_id AS actor_id, l.event AS event, l.detail AS detail, l.ip AS ip, pp.code AS code FROM audit_log l LEFT JOIN participants pp ON pp.id = l.participant_id WHERE ${where.join(' AND ')} ORDER BY l.at DESC LIMIT ${Math.min(1000, parseInt(c.query.limit, 10) || 300)}`, p);
    return { rows: rows.map((r) => Object.assign(r, { detail: r.detail ? JSON.parse(r.detail) : null })) };
  });
};
