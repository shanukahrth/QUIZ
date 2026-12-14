'use strict';
/* Participant-facing API (/api/p/*). Correct answers are never selected or returned by anything in this file. */
const dbm = require('./db');
const U = require('./util');
const E = require('./engine');
const { HttpError } = E;

module.exports = function (route, { secret }) {
  const db = () => dbm.db;
  const SESSION_MS = 12 * 3600e3;

  async function examBySlug(slug) {
    const ex = await db().get("SELECT * FROM exams WHERE slug = ? AND status = 'published'", [String(slug).toLowerCase()]);
    if (!ex) throw new HttpError(404, 'Examination not found.');
    return ex;
  }
  async function poolSize(examId) {
    const r = await db().get('SELECT COUNT(*) AS c FROM exam_questions eq JOIN questions q ON q.id = eq.question_id WHERE eq.exam_id = ? AND q.deleted = 0', [examId]);
    return r.c;
  }
  async function examPublic(ex) {
    const cnt = (await db().get('SELECT COUNT(*) AS c FROM participants WHERE exam_id = ?', [ex.id])).c;
    const pool = await poolSize(ex.id);
    return {
      slug: ex.slug, title: ex.title, description: ex.description, instructions: ex.instructions,
      reg_open_at: ex.reg_open_at, reg_close_at: ex.reg_close_at, exam_open_at: ex.exam_open_at, exam_close_at: ex.exam_close_at,
      duration_min: Math.round(ex.duration_sec / 6) / 10, question_count: Math.min(ex.num_questions, pool || ex.num_questions),
      registration: E.registrationState(ex, cnt), exam: E.examState(ex), public_results: !!ex.public_results,
      seats_left: ex.max_participants ? Math.max(0, ex.max_participants - cnt) : null, server_now: Date.now()
    };
  }
  async function getAttempt(pid) { return db().get("SELECT * FROM attempts WHERE participant_id = ? AND status <> 'voided'", [pid]); }
  async function lazyFinalize(a) {
    if (a && a.status === 'in_progress' && Date.now() > a.deadline_at + E.GRACE_MS) {
      await E.finalizeById(db(), a.id, 'timeout', a.deadline_at, {});
      return db().get('SELECT * FROM attempts WHERE id = ?', [a.id]);
    }
    return a;
  }
  async function resultFor(ex, a) {
    if (!a || a.status !== 'submitted') return null;
    const base = { submitted_at: a.submitted_at, time_taken_ms: a.time_taken_ms, reason: a.submit_reason };
    if (!ex.public_results) return Object.assign(base, { visible: false });
    const rows = await E.ranked(db(), ex.id);
    const me = rows.find((r) => r.aid === a.id);
    return Object.assign(base, { visible: true, score: a.score, total: a.total_q, correct: a.correct, incorrect: a.incorrect, unanswered: a.unanswered, percentage: a.percentage, rank: me ? me.rank : null, participants: rows.filter((r) => r.astatus === 'submitted').length });
  }
  const attemptInfo = (a) => a ? { id: a.id, status: a.status, started_at: a.started_at, deadline_at: a.deadline_at, submitted_at: a.submitted_at } : null;

  /* ---------- public info ---------- */
  route('GET', '/api/p/exams', async () => {
    const list = await db().all("SELECT * FROM exams WHERE status = 'published' ORDER BY created_at DESC");
    return { exams: await Promise.all(list.map(examPublic)) };
  });
  route('GET', '/api/p/exams/:slug', async (c) => ({ exam: await examPublic(await examBySlug(c.params.slug)) }));

  route('GET', '/api/p/public-results/:slug', async (c) => {
    const ex = await examBySlug(c.params.slug);
    if (!ex.public_results) return { enabled: false };
    const rows = (await E.ranked(db(), ex.id)).filter((r) => r.astatus === 'submitted');
    return { enabled: true, title: ex.title, results: rows.map((r) => ({ rank: r.rank, code: r.code, name: r.full_name, score: r.score, total: r.total_q, time_taken_ms: r.time_taken_ms })) };
  });

  /* ---------- registration ---------- */
  route('POST', '/api/p/exams/:slug/register', async (c) => {
    if (!U.hit('reg:' + c.ip, parseInt(process.env.REG_LIMIT || '300', 10), 600e3)) throw new HttpError(429, 'Too many registrations from this network. Please wait a few minutes.');
    const ex = await examBySlug(c.params.slug);
    const b = c.body;
    const f = { name: U.clean(b.full_name, 100), nic: U.normNic(b.nic), mobile: U.normMobile(b.mobile), email: U.clean(b.email, 160).toLowerCase(), org: U.clean(b.organisation, 120) };
    const errors = {};
    if (f.name.length < 2) errors.full_name = 'Please enter your full name.';
    if (!f.nic) errors.nic = 'NIC number is required.'; else if (!U.isNic(f.nic)) errors.nic = 'Enter a valid NIC (9 digits + V/X, or 12 digits).';
    if (!f.mobile) errors.mobile = 'Mobile number is required.'; else if (!U.isMobile(f.mobile)) errors.mobile = 'Enter a valid mobile number.';
    if (!f.email) errors.email = 'Email address is required.'; else if (!U.isEmail(f.email)) errors.email = 'Enter a valid email address.';
    if (!f.org) errors.organisation = 'Organisation / Department is required.';
    if (Object.keys(errors).length) throw new HttpError(422, 'Please correct the highlighted fields.', { fields: errors });

    const pin = U.newPin();
    for (let attempt = 0; attempt < 6; attempt++) {
      const pcode = `${ex.id_prefix}-${U.code(6)}`;
      try {
        const out = await db().tx(async (t) => {
          const fresh = await t.get('SELECT * FROM exams WHERE id = ?' + t.forUpdate, [ex.id]);
          const cnt = (await t.get('SELECT COUNT(*) AS c FROM participants WHERE exam_id = ?', [ex.id])).c;
          const st = E.registrationState(fresh, cnt);
          if (st !== 'open') throw new HttpError(403, { inactive: 'Registration is not open.', not_yet: 'Registration has not opened yet.', closed: 'Registration is closed.', full: 'Registration is full. The maximum number of participants has been reached.' }[st]);
          const dup = await t.get('SELECT id FROM participants WHERE exam_id = ? AND nic_norm = ?', [ex.id, f.nic]);
          if (dup) throw new HttpError(409, 'This NIC number is already registered for this competition.', { fields: { nic: 'This NIC number is already registered.' } });
          const id = U.rid(10), now = Date.now();
          await t.run('INSERT INTO participants (id, exam_id, code, full_name, nic, nic_norm, mobile, email, organisation, pin_hash, registered_at, ip) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
            [id, ex.id, pcode, f.name, f.nic, f.nic, f.mobile, f.email, f.org, U.pinHash(secret, pcode, pin), now, c.ip]);
          await E.audit(t, { actorType: 'participant', actorId: pcode, examId: ex.id, participantId: id, ip: c.ip, event: 'registration' });
          return { code: pcode, registered_at: now };
        });
        return { ok: true, participant_id: out.code, pin, full_name: f.name, registered_at: out.registered_at };
      } catch (e) {
        if (e instanceof HttpError) throw e;
        const msg = String(e.message || '') + String(e.code || '');
        if (/nic|participants\.exam_id/i.test(msg) && /UNIQUE|23505|unique/i.test(msg)) throw new HttpError(409, 'This NIC number is already registered for this competition.', { fields: { nic: 'This NIC number is already registered.' } });
        if (/UNIQUE|23505|unique/i.test(msg)) continue; // participant-code collision, retry
        throw e;
      }
    }
    throw new HttpError(500, 'Could not generate a participant ID. Please try again.');
  });

  /* ---------- login / recovery ---------- */
  route('POST', '/api/p/login', async (c) => {
    const code = String(c.body.participant_id || '').trim().toUpperCase();
    const pin = String(c.body.pin || '').trim();
    if (!U.hit('login:' + c.ip, parseInt(process.env.LOGIN_LIMIT || '120', 10), 600e3)) throw new HttpError(429, 'Too many sign-in attempts. Please wait a few minutes.');
    const p = code ? await db().get('SELECT * FROM participants WHERE code = ?', [code]) : null;
    const bad = new HttpError(401, 'Participant ID or PIN is incorrect.');
    if (!p) throw bad;
    if (p.locked_until > Date.now()) throw new HttpError(429, 'Too many wrong PIN attempts. Try again in a few minutes, or ask the organiser to reset your PIN.');
    if (!U.safeEq(U.pinHash(secret, p.code, pin), p.pin_hash)) {
      const fails = p.failed_logins + 1;
      const lock = fails >= 5 ? Date.now() + 10 * 60e3 : 0;
      await db().run('UPDATE participants SET failed_logins = ?, locked_until = ? WHERE id = ?', [lock ? 0 : fails, lock, p.id]);
      await E.audit(db(), { actorType: 'participant', actorId: p.code, examId: p.exam_id, participantId: p.id, ip: c.ip, event: lock ? 'login_locked' : 'login_failed' });
      throw bad;
    }
    const token = U.rid(24), now = Date.now();
    const prev = await db().all('SELECT ip FROM participant_sessions WHERE participant_id = ? AND active = 1', [p.id]);
    await db().tx(async (t) => {
      await t.run('UPDATE participant_sessions SET active = 0 WHERE participant_id = ?', [p.id]);
      await t.run('INSERT INTO participant_sessions (token_hash, participant_id, created_at, expires_at, ip, ua, active) VALUES (?,?,?,?,?,?,1)', [U.sha256(token), p.id, now, now + SESSION_MS, c.ip, c.ua.slice(0, 250)]);
      await t.run('UPDATE participants SET failed_logins = 0, locked_until = 0 WHERE id = ?', [p.id]);
      await E.audit(t, { actorType: 'participant', actorId: p.code, examId: p.exam_id, participantId: p.id, ip: c.ip, event: 'login' });
      const a = await t.get("SELECT * FROM attempts WHERE participant_id = ? AND status = 'in_progress'", [p.id]);
      if (a && prev.length) {
        await E.audit(t, { actorType: 'participant', actorId: p.code, examId: p.exam_id, participantId: p.id, ip: c.ip, event: 'session_takeover', detail: { previous_ips: prev.map((x) => x.ip), new_ip: c.ip } });
      }
      if (a && a.start_ip && a.start_ip !== c.ip) {
        await E.audit(t, { actorType: 'participant', actorId: p.code, examId: p.exam_id, participantId: p.id, ip: c.ip, event: 'ip_change', detail: { started_from: a.start_ip, now: c.ip } });
      }
    });
    const ex = await db().get('SELECT * FROM exams WHERE id = ?', [p.exam_id]);
    return { token, participant: { code: p.code, full_name: p.full_name, organisation: p.organisation }, exam: await examPublic(ex) };
  });

  route('POST', '/api/p/recover', async (c) => {
    if (!U.hit('rec:' + c.ip, 30, 600e3)) throw new HttpError(429, 'Too many attempts. Please wait a few minutes.');
    const ex = await examBySlug(c.body.exam_slug);
    const nic = U.normNic(c.body.nic), mobile = U.normMobile(c.body.mobile);
    const p = await db().get('SELECT * FROM participants WHERE exam_id = ? AND nic_norm = ?', [ex.id, nic]);
    if (!p || p.mobile !== mobile) throw new HttpError(404, 'No registration matches those details.');
    const a = await getAttempt(p.id);
    if (a && a.status === 'in_progress') throw new HttpError(403, 'Your examination is in progress. Please contact the organiser to reset your PIN.');
    const pin = U.newPin();
    await db().tx(async (t) => {
      await t.run('UPDATE participants SET pin_hash = ?, failed_logins = 0, locked_until = 0 WHERE id = ?', [U.pinHash(secret, p.code, pin), p.id]);
      await t.run('UPDATE participant_sessions SET active = 0 WHERE participant_id = ?', [p.id]);
      await E.audit(t, { actorType: 'participant', actorId: p.code, examId: ex.id, participantId: p.id, ip: c.ip, event: 'pin_recovered' });
    });
    return { participant_id: p.code, pin, full_name: p.full_name };
  });

  /* ---------- session / exam ---------- */
  route('GET', '/api/p/me', { auth: 'participant' }, async (c) => {
    const ex = await db().get('SELECT * FROM exams WHERE id = ?', [c.participant.exam_id]);
    const a = await lazyFinalize(await getAttempt(c.participant.id));
    return { participant: { code: c.participant.code, full_name: c.participant.full_name, organisation: c.participant.organisation }, exam: await examPublic(ex), attempt: attemptInfo(a), result: await resultFor(ex, a), server_now: Date.now() };
  });

  route('POST', '/api/p/logout', { auth: 'participant' }, async (c) => {
    const tok = (c.req.headers.authorization || '').slice(7).trim();
    await db().run('UPDATE participant_sessions SET active = 0 WHERE token_hash = ?', [U.sha256(tok)]);
    return { ok: true };
  });

  const payload = async (a) => {
    const s = await E.sessionPayload(db(), a);
    return { attempt: attemptInfo(a), questions: s.questions, answers: s.answers, server_now: Date.now() };
  };

  route('POST', '/api/p/start', { auth: 'participant' }, async (c) => {
    if (!U.hit('start:' + c.participant.id, 20, 60e3)) throw new HttpError(429, 'Please wait a moment.');
    const ex = await db().get('SELECT * FROM exams WHERE id = ?', [c.participant.exam_id]);
    const a0 = await lazyFinalize(await getAttempt(c.participant.id));
    if (a0 && a0.status === 'submitted') throw new HttpError(409, 'You have already completed this examination.', { code: 'already_submitted' });
    const a = await E.startAttempt(db(), { id: c.participant.id, code: c.participant.code }, ex, { ip: c.ip, ua: c.ua });
    return payload(a);
  });

  route('GET', '/api/p/session', { auth: 'participant' }, async (c) => {
    const a = await lazyFinalize(await getAttempt(c.participant.id));
    if (!a) throw new HttpError(404, 'No examination in progress.', { code: 'no_attempt' });
    if (a.status !== 'in_progress') return { attempt: attemptInfo(a), submitted: true, server_now: Date.now() };
    await E.heartbeat(db(), a, { ip: c.ip });
    return payload(a);
  });

  const myActive = async (c) => {
    const a = await getAttempt(c.participant.id);
    if (!a) throw new HttpError(404, 'No examination in progress.', { code: 'no_attempt' });
    return a;
  };

  route('POST', '/api/p/answer', { auth: 'participant' }, async (c) => {
    const a = await myActive(c);
    const qid = String(c.body.question_id || '');
    const pos = c.body.pos === null || c.body.pos === undefined ? null : Number(c.body.pos);
    const seq = Number(c.body.seq);
    if (!Number.isFinite(seq)) throw new HttpError(400, 'Bad request.');
    const r = await E.saveAnswer(db(), a.id, { id: c.participant.id }, qid, pos, Math.floor(seq), { ip: c.ip });
    if (r.locked) throw new HttpError(409, 'The examination has been submitted. Answers are locked.', { code: 'locked', server_now: r.server_now });
    return r;
  });

  route('POST', '/api/p/heartbeat', { auth: 'participant' }, async (c) => {
    const a = await myActive(c);
    return E.heartbeat(db(), a, { ip: c.ip });
  });

  const EVENT_TYPES = ['offline', 'online', 'focus_lost', 'focus_gained', 'copy_attempt', 'paste_attempt', 'contextmenu'];
  route('POST', '/api/p/event', { auth: 'participant' }, async (c) => {
    const type = String(c.body.type || '');
    if (!EVENT_TYPES.includes(type)) throw new HttpError(400, 'Bad event.');
    if (!U.hit('ev:' + c.participant.id, 200, 3600e3)) return { ok: true };
    const a = await getAttempt(c.participant.id);
    if (!a || a.status !== 'in_progress') return { ok: true };
    await E.audit(db(), { actorType: 'participant', actorId: c.participant.code, examId: a.exam_id, participantId: a.participant_id, ip: c.ip, event: 'client_' + type, detail: { at_client: Number(c.body.at) || null, duration_ms: Number(c.body.duration_ms) || null } });
    return { ok: true };
  });

  route('POST', '/api/p/submit', { auth: 'participant' }, async (c) => {
    const a = await myActive(c);
    const done = await E.submitAttempt(db(), a, { ip: c.ip, code: c.participant.code });
    const ex = await db().get('SELECT * FROM exams WHERE id = ?', [c.participant.exam_id]);
    return { attempt: attemptInfo(done), result: await resultFor(ex, done), server_now: Date.now() };
  });
};
