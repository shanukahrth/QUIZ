'use strict';
/* Examination engine: sessions, server-timed attempts, answer saving, submission, scoring, ranking. */
const U = require('./util');

const GRACE_MS = 3000;          // network grace for the final save / submit at the deadline
const GAP_MS = 45000;           // heartbeat gap that is recorded as a connection interruption
const L = 'ABCD';

class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }

async function audit(q, e) {
  await q.run('INSERT INTO audit_log (id,at,actor_type,actor_id,exam_id,participant_id,event,detail,ip) VALUES (?,?,?,?,?,?,?,?,?)',
    [U.rid(8), Date.now(), e.actorType || 'system', e.actorId || null, e.examId || null, e.participantId || null, e.event, e.detail ? JSON.stringify(e.detail) : null, e.ip || null]);
}

/* ---------- availability ---------- */
function registrationState(exam, count, t = Date.now()) {
  if (!exam.registration_active) return 'inactive';
  if (exam.reg_open_at && t < exam.reg_open_at) return 'not_yet';
  if (exam.reg_close_at && t >= exam.reg_close_at) return 'closed';
  if (exam.max_participants && count >= exam.max_participants) return 'full';
  return 'open';
}
function examState(exam, t = Date.now()) {
  if (exam.exam_state === 'closed') return 'closed';
  if (exam.exam_state === 'running') return exam.exam_close_at && t >= exam.exam_close_at ? 'closed' : 'open';
  if (!exam.exam_open_at || t < exam.exam_open_at) return 'not_open';
  if (exam.exam_close_at && t >= exam.exam_close_at) return 'closed';
  return 'open';
}

/* ---------- scoring ---------- */
async function computeScore(q, attemptRow, marks) {
  const order = JSON.parse(attemptRow.question_order);
  const ph = order.map(() => '?').join(',');
  const rows = order.length ? await q.all(
    `SELECT qu.id AS id, qu.correct AS correct, an.chosen_orig AS chosen FROM questions qu LEFT JOIN answers an ON an.question_id = qu.id AND an.attempt_id = ? WHERE qu.id IN (${ph})`,
    [attemptRow.id, ...order]) : [];
  let correct = 0, incorrect = 0, unanswered = 0;
  for (const r of rows) {
    if (!r.chosen) unanswered++;
    else if (r.chosen === r.correct) correct++;
    else incorrect++;
  }
  const total = order.length;
  return { total, correct, incorrect, unanswered, score: correct * marks, percentage: total ? Math.round((correct / total) * 10000) / 100 : 0 };
}

/* finalise inside an open transaction. Idempotent: only the first caller wins. */
async function finalizeTx(t, a, reason, atMs, ctx = {}) {
  if (a.status !== 'in_progress') return false;
  const ex = await t.get('SELECT marks_per_question FROM exams WHERE id = ?', [a.exam_id]);
  const s = await computeScore(t, a, ex.marks_per_question);
  const submittedAt = Math.min(atMs, a.deadline_at);
  const r = await t.run(
    `UPDATE attempts SET status='submitted', submitted_at=?, finalized_at=?, submit_reason=?, total_q=?, correct=?, incorrect=?, unanswered=?, score=?, percentage=?, time_taken_ms=?
     WHERE id=? AND status='in_progress'`,
    [submittedAt, Date.now(), reason, s.total, s.correct, s.incorrect, s.unanswered, s.score, s.percentage, Math.max(0, submittedAt - a.started_at), a.id]);
  if (r.changes === 1) {
    await audit(t, { actorType: ctx.actorType || 'system', actorId: ctx.actorId, examId: a.exam_id, participantId: a.participant_id, ip: ctx.ip,
      event: reason === 'manual' ? 'exam_submit' : 'exam_auto_submit', detail: { reason, score: s.score, correct: s.correct, answered: s.total - s.unanswered, total: s.total } });
    return true;
  }
  return false;
}

async function finalizeById(db, attemptId, reason, atMs, ctx) {
  return db.tx(async (t) => {
    const a = await t.get('SELECT * FROM attempts WHERE id = ?' + t.forUpdate, [attemptId]);
    if (!a) return false;
    return finalizeTx(t, a, reason, atMs, ctx);
  });
}

/* auto-submit every attempt whose time is up (called by the sweeper and when an exam is closed) */
async function sweepExpired(db) {
  const cutoff = Date.now() - GRACE_MS;
  const rows = await db.all("SELECT id, deadline_at FROM attempts WHERE status = 'in_progress' AND deadline_at < ?", [cutoff]);
  for (const r of rows) await finalizeById(db, r.id, 'timeout', r.deadline_at, {});
  return rows.length;
}
async function finalizeAllForExam(db, examId, reason, ctx) {
  const rows = await db.all("SELECT id, deadline_at FROM attempts WHERE exam_id = ? AND status = 'in_progress'", [examId]);
  for (const r of rows) await finalizeById(db, r.id, reason, Math.min(Date.now(), r.deadline_at), ctx);
  return rows.length;
}

/* ---------- attempts ---------- */
async function startAttempt(db, participant, exam, ctx) {
  return db.tx(async (t) => {
    await t.get('SELECT id FROM participants WHERE id = ?' + t.forUpdate, [participant.id]); // serialise double-clicks
    const existing = await t.get("SELECT * FROM attempts WHERE participant_id = ? AND status <> 'voided'", [participant.id]);
    if (existing) return existing;
    const state = examState(exam);
    if (state !== 'open') throw new HttpError(403, state === 'closed' ? 'The examination is closed.' : 'The examination has not opened yet.');
    const pool = (await t.all(
      'SELECT q.id AS id FROM exam_questions eq JOIN questions q ON q.id = eq.question_id WHERE eq.exam_id = ? AND q.deleted = 0 ORDER BY eq.position', [exam.id])).map((r) => r.id);
    if (!pool.length) throw new HttpError(409, 'No questions have been assigned to this examination yet.');
    const n = Math.min(exam.num_questions, pool.length);
    let picked = pool.length > n ? (exam.shuffle_questions ? U.shuffle(pool).slice(0, n) : pool.slice(0, n)) : pool;
    const order = exam.shuffle_questions ? U.shuffle(picked) : picked;
    const perm = {};
    order.forEach((id) => { perm[id] = exam.shuffle_options ? U.shuffle([0, 1, 2, 3]) : [0, 1, 2, 3]; });
    const startedAt = Date.now();
    let deadline = startedAt + exam.duration_sec * 1000;
    if (exam.exam_close_at && exam.exam_close_at < deadline) deadline = exam.exam_close_at;
    const id = U.rid(12);
    await t.run(
      `INSERT INTO attempts (id, exam_id, participant_id, status, started_at, deadline_at, question_order, option_perm, total_q, last_seen_at, start_ip, start_ua)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, exam.id, participant.id, 'in_progress', startedAt, deadline, JSON.stringify(order), JSON.stringify(perm), order.length, startedAt, ctx.ip || null, (ctx.ua || '').slice(0, 250)]);
    await audit(t, { actorType: 'participant', actorId: participant.code, examId: exam.id, participantId: participant.id, ip: ctx.ip, event: 'exam_start', detail: { questions: order.length, deadline } });
    return t.get('SELECT * FROM attempts WHERE id = ?', [id]);
  });
}

/* Public view of an attempt. NEVER selects the `correct` column. */
async function sessionPayload(db, a) {
  const order = JSON.parse(a.question_order), perm = JSON.parse(a.option_perm);
  const ph = order.map(() => '?').join(',');
  const rows = await db.all(`SELECT id, text, opt_a, opt_b, opt_c, opt_d FROM questions WHERE id IN (${ph})`, order);
  const byId = {}; rows.forEach((r) => { byId[r.id] = r; });
  const questions = order.map((id) => {
    const r = byId[id], orig = [r.opt_a, r.opt_b, r.opt_c, r.opt_d], p = perm[id];
    return { id, text: r.text, options: p.map((i) => orig[i]) };
  });
  const ans = await db.all('SELECT question_id, chosen_pos FROM answers WHERE attempt_id = ? AND chosen_pos IS NOT NULL', [a.id]);
  const answers = {}; ans.forEach((r) => { answers[r.question_id] = r.chosen_pos; });
  return { questions, answers };
}

async function saveAnswer(db, attemptId, participant, qid, pos, seq, ctx) {
  return db.tx(async (t) => {
    const a = await t.get('SELECT * FROM attempts WHERE id = ? AND participant_id = ?' + t.forUpdate, [attemptId, participant.id]);
    if (!a) throw new HttpError(404, 'Attempt not found.');
    const now = Date.now();
    if (a.status !== 'in_progress') return { locked: true, status: a.status, server_now: now };
    if (now > a.deadline_at + GRACE_MS) { await finalizeTx(t, a, 'timeout', a.deadline_at, {}); return { locked: true, status: 'submitted', server_now: now }; }
    const order = JSON.parse(a.question_order);
    if (!order.includes(qid)) throw new HttpError(400, 'Unknown question.');
    let orig = null;
    if (pos !== null) {
      if (!Number.isInteger(pos) || pos < 0 || pos > 3) throw new HttpError(400, 'Invalid option.');
      orig = L[JSON.parse(a.option_perm)[qid][pos]];
    }
    await t.run(
      `INSERT INTO answers (attempt_id, question_id, chosen_pos, chosen_orig, seq, saved_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT (attempt_id, question_id) DO UPDATE SET chosen_pos = excluded.chosen_pos, chosen_orig = excluded.chosen_orig, seq = excluded.seq, saved_at = excluded.saved_at
       WHERE excluded.seq > answers.seq`, [a.id, qid, pos, orig, seq, now]);
    await touchTx(t, a, now, ctx);
    return { saved: true, server_now: now, deadline_at: a.deadline_at };
  });
}

async function touchTx(t, a, now, ctx) {
  if (a.last_seen_at && now - a.last_seen_at > GAP_MS) {
    await audit(t, { actorType: 'participant', examId: a.exam_id, participantId: a.participant_id, ip: ctx && ctx.ip, event: 'connection_interruption', detail: { gap_ms: now - a.last_seen_at } });
  }
  if (!a.last_seen_at || now - a.last_seen_at > 2000) await t.run('UPDATE attempts SET last_seen_at = ? WHERE id = ?', [now, a.id]);
}

async function heartbeat(db, a, ctx) {
  return db.tx(async (t) => {
    const cur = await t.get('SELECT * FROM attempts WHERE id = ?', [a.id]);
    const now = Date.now();
    if (cur.status === 'in_progress') {
      if (now > cur.deadline_at + GRACE_MS) { await finalizeTx(t, cur, 'timeout', cur.deadline_at, {}); }
      else await touchTx(t, cur, now, ctx);
    }
    const fin = await t.get('SELECT status, deadline_at FROM attempts WHERE id = ?', [a.id]);
    return { status: fin.status, deadline_at: fin.deadline_at, server_now: now };
  });
}

async function submitAttempt(db, a, ctx) {
  return db.tx(async (t) => {
    const cur = await t.get('SELECT * FROM attempts WHERE id = ?' + t.forUpdate, [a.id]);
    const now = Date.now();
    if (cur.status === 'in_progress') {
      const late = now > cur.deadline_at;
      if (late && now > cur.deadline_at + GRACE_MS) await finalizeTx(t, cur, 'timeout', cur.deadline_at, ctx);
      else await finalizeTx(t, cur, late ? 'timeout' : 'manual', now, { actorType: 'participant', actorId: ctx.code, ip: ctx.ip });
    }
    return t.get('SELECT * FROM attempts WHERE id = ?', [a.id]);
  });
}

/* ---------- ranking ---------- */
const ROW_SQL = `
  SELECT p.id AS pid, p.code AS code, p.full_name AS full_name, p.nic AS nic, p.mobile AS mobile, p.email AS email, p.organisation AS organisation, p.registered_at AS registered_at,
         a.id AS aid, a.status AS astatus, a.score AS score, a.correct AS correct, a.incorrect AS incorrect, a.unanswered AS unanswered, a.total_q AS total_q,
         a.percentage AS percentage, a.started_at AS started_at, a.submitted_at AS submitted_at, a.time_taken_ms AS time_taken_ms, a.submit_reason AS submit_reason,
         a.deadline_at AS deadline_at, a.last_seen_at AS last_seen_at,
         f.status AS fstatus, f.team AS team, f.rank_snapshot AS rank_snapshot
  FROM participants p
  LEFT JOIN attempts a ON a.participant_id = p.id AND a.status <> 'voided'
  LEFT JOIN finalists f ON f.participant_id = p.id AND f.exam_id = p.exam_id
  WHERE p.exam_id = ?`;

/* Score first, then fastest time, then earliest submission. Ties beyond that fall back to registration time (deterministic). */
function rankRows(rows) {
  const done = rows.filter((r) => r.astatus === 'submitted');
  done.sort((x, y) => (y.score - x.score) || (x.time_taken_ms - y.time_taken_ms) || (x.submitted_at - y.submitted_at) || (x.registered_at - y.registered_at) || (x.code < y.code ? -1 : 1));
  done.forEach((r, i) => { r.rank = i + 1; });
  const rest = rows.filter((r) => r.astatus !== 'submitted');
  rest.forEach((r) => { r.rank = null; });
  rest.sort((x, y) => (x.full_name || '').localeCompare(y.full_name || ''));
  return done.concat(rest);
}
async function ranked(db, examId) { return rankRows(await db.all(ROW_SQL, [examId])); }

async function rescoreExam(db, examId, ctx) {
  const ex = await db.get('SELECT marks_per_question FROM exams WHERE id = ?', [examId]);
  const rows = await db.all("SELECT * FROM attempts WHERE exam_id = ? AND status = 'submitted'", [examId]);
  let changed = 0;
  for (const a of rows) {
    await db.tx(async (t) => {
      const s = await computeScore(t, a, ex.marks_per_question);
      if (s.score !== a.score || s.correct !== a.correct) changed++;
      await t.run('UPDATE attempts SET total_q=?, correct=?, incorrect=?, unanswered=?, score=?, percentage=? WHERE id=?', [s.total, s.correct, s.incorrect, s.unanswered, s.score, s.percentage, a.id]);
    });
  }
  await audit(db, { actorType: 'admin', actorId: ctx.actorId, examId, event: 'rankings_generated', detail: { attempts: rows.length, changed }, ip: ctx.ip });
  return { attempts: rows.length, changed };
}

function statsFromRows(rows) {
  const done = rows.filter((r) => r.astatus === 'submitted');
  const taking = rows.filter((r) => r.astatus === 'in_progress' && r.deadline_at > Date.now());
  const scores = done.map((r) => r.score);
  return {
    registered: rows.length,
    attempts: rows.filter((r) => r.astatus).length,
    in_progress: taking.length,
    completed: done.length,
    pending: rows.filter((r) => !r.astatus).length,
    avg_score: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100 : 0,
    highest_score: scores.length ? Math.max(...scores) : 0
  };
}

module.exports = { HttpError, GRACE_MS, audit, registrationState, examState, startAttempt, sessionPayload, saveAnswer, heartbeat, submitAttempt,
  finalizeById, sweepExpired, finalizeAllForExam, ranked, rankRows, rescoreExam, statsFromRows, computeScore };
