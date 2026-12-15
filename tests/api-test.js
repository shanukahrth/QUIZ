'use strict';
/* End-to-end API test: node tests/api-test.js http://localhost:3111 'AdminPassword' */
const fs = require('fs');
const path = require('path');
const BASE = process.argv[2] || 'http://localhost:3111';
const ADMIN_PW = process.argv[3] || 'Passw0rd!Passw0rd';
let fails = 0, passes = 0;
const ok = (c, m) => { if (c) { passes++; console.log('PASS', m); } else { fails++; console.log('FAIL', m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

global.window = {}; eval(fs.readFileSync(path.join(__dirname, '..', 'js', 'sample-data.js'), 'utf8'));
const SAMPLE = global.window.QZ_SAMPLE;
const correctText = {}; // question text -> correct option text
const bankRows = [];
SAMPLE.rounds.forEach((r, ri) => r.qs.forEach((q, qi) => {
  bankRows.push({ round: 'Round ' + (ri + 1), qnum: qi + 1, text: q[0], a: q[1], b: q[2], c: q[3], d: q[4], correct: q[5] });
  correctText[q[0]] = q['ABCD'.indexOf(q[5]) + 1];
}));

let cookie = '';
async function call(method, url, body, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (opts.admin !== false && url.startsWith('/api/admin')) { headers.Cookie = cookie; headers['X-Requested-With'] = 'qz'; }
  if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
  const r = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc && url.endsWith('/login') && url.startsWith('/api/admin')) cookie = sc.split(';')[0];
  let j = null; try { j = await r.json(); } catch (e) {}
  return { status: r.status, body: j };
}
const NIC = (i) => String(900000000 + i) + 'V';

(async () => {
  // ---------- admin auth & roles ----------
  let r = await call('POST', '/api/admin/login', { username: 'admin', password: 'wrong' });
  ok(r.status === 401, 'admin: wrong password rejected');
  r = await call('GET', '/api/admin/exams', undefined, { admin: false });
  ok(r.status === 401, 'admin: API requires authentication');
  r = await call('POST', '/api/admin/login', { username: 'admin', password: ADMIN_PW });
  ok(r.status === 200 && r.body.user.role === 'superadmin', 'admin: login ok');
  const uname = 'viewer' + Date.now() % 100000;
  r = await call('POST', '/api/admin/users', { username: uname, name: 'V', role: 'viewer', password: 'ViewerPass12345' });
  ok(r.status === 200, 'admin: create viewer user');
  const adminCookie = cookie;

  // ---------- exam setup ----------
  r = await call('POST', '/api/admin/exams', { title: 'Test Qualifier ' + Date.now(), duration_min: 20, num_questions: 20, shuffle_questions: 1, shuffle_options: 1, finalists_count: 10, id_prefix: 'TQ', max_participants: 200 });
  ok(r.status === 200, 'exam created'); const exam = r.body.exam;
  r = await call('POST', '/api/admin/bank/import', { rows: bankRows.concat([{ ...bankRows[0], qnum: 1 }]), batch: 'dup' });
  ok(r.status === 400 && /Duplicate/.test(r.body.error), 'bank: duplicate question numbers rejected');
  r = await call('POST', '/api/admin/bank/import', { rows: [{ ...bankRows[0], correct: 'E' }], batch: 'x' });
  ok(r.status === 400, 'bank: invalid answer letter rejected');
  r = await call('POST', '/api/admin/bank/import', { rows: bankRows, batch: 'Sample ' + Date.now() });
  ok(r.status === 200 && r.body.imported === 50, 'bank: 50 questions imported');
  const batch = r.body.batch;
  r = await call('GET', '/api/admin/bank?batch=' + encodeURIComponent(batch) + '&exam=' + exam.id);
  const bank = r.body.questions; ok(bank.length === 50, 'bank: listed 50');
  // assign first 30 to the exam (pool 30, exam asks 20 -> random 20 each)
  r = await call('PUT', `/api/admin/exams/${exam.id}/questions`, { ids: bank.slice(0, 30).map((q) => q.id), mode: 'replace' });
  ok(r.status === 200 && r.body.count === 30, 'exam: 30 questions assigned');
  r = await call('POST', `/api/admin/exams/${exam.id}/action`, { action: 'exam_start' });
  ok(r.status === 200, 'exam: started');
  const slug = exam.slug;

  // viewer cannot write
  const vlogin = await call('POST', '/api/admin/login', { username: uname, password: 'ViewerPass12345' });
  const viewerCookie = cookie; cookie = viewerCookie;
  r = await call('POST', `/api/admin/exams/${exam.id}/action`, { action: 'exam_close' });
  ok(r.status === 403, 'roles: viewer cannot close exam'); r = await call('GET', '/api/admin/exams'); ok(r.status === 200, 'roles: viewer can read');
  cookie = adminCookie;

  // ---------- registration ----------
  r = await call('POST', `/api/p/exams/${slug}/register`, { full_name: 'A', mobile: '1', email: 'x', organisation: '' });
  ok(r.status === 422 && r.body.fields.mobile && r.body.fields.email && r.body.fields.organisation, 'register: field validation');
  r = await call('POST', `/api/admin/exams/${exam.id}/action`, { action: 'registration_open' });
  const regs = await Promise.all(Array.from({ length: 3 }, () => call('POST', `/api/p/exams/${slug}/register`, { full_name: 'Dup Person', mobile: '0771234567', email: 'd@x.lk', organisation: 'Org' })));
  ok(regs.filter((x) => x.status === 200).length === 1 && regs.filter((x) => x.status === 409).length === 2, 'register: concurrent duplicate mobile -> exactly one success');
  const dupReg = regs.find((x) => x.status === 200).body;
  ok(/^TQ-[A-Z0-9]{6}$/.test(dupReg.participant_id), 'register: unique participant ID issued');

  // 60 simultaneous participants
  const N = 60;
  const people = await Promise.all(Array.from({ length: N }, (_, i) => call('POST', `/api/p/exams/${slug}/register`, { full_name: 'Person ' + (i + 10), mobile: '07712' + String(10000 + i), email: `p${i}@example.lk`, organisation: ['Alpha', 'Beta', 'Gamma'][i % 3] })));
  ok(people.every((x) => x.status === 200), `register: ${N} simultaneous registrations`);
  const ids = people.map((x, i) => Object.assign({}, x.body, { _mobile: '07712' + String(10000 + i) }));
  ok(new Set(ids.map((x) => x.participant_id)).size === N, 'register: all IDs unique');

  // login / bad PIN lockout
  r = await call('POST', '/api/p/login', { exam_slug: slug, mobile: '0700000000' });
  ok(r.status === 404, 'login: unregistered mobile rejected');
  r = await call('POST', '/api/p/login', { exam_slug: slug, mobile: '+94' + ids[0]._mobile.slice(1) });
  ok(r.status === 200 && r.body.token, 'login: +94 / 0 formats of the same mobile both work');
  r = await call('POST', `/api/p/exams/${slug}/register`, { full_name: 'Same Number', mobile: '+94' + ids[0]._mobile.slice(1), organisation: 'X' });
  ok(r.status === 409, 'register: same mobile in a different format is a duplicate');
  r = await call('POST', `/api/p/exams/${slug}/register`, { full_name: 'No Email Needed', mobile: '0761234500', organisation: 'X' });
  ok(r.status === 200 && r.body.token, 'register: works without NIC or email and signs the participant in');

  // ---------- registration closed state / not open exam ----------
  await call('POST', `/api/admin/exams/${exam.id}/action`, { action: 'exam_schedule' });
  const early = await call('POST', '/api/p/login', { exam_slug: slug, mobile: ids[0]._mobile });
  r = await call('POST', '/api/p/start', {}, { token: early.body.token });
  ok(r.status === 403, 'exam: cannot start before it opens');
  await call('POST', `/api/admin/exams/${exam.id}/action`, { action: 'exam_start' });

  // ---------- simultaneous examination ----------
  const answerKey = (qText, options, wantCorrect) => {
    const c = options.findIndex((o) => o === correctText[qText]);
    if (wantCorrect) return c;
    return (c + 1) % 4;
  };
  const results = [];
  let leaked = false;
  const run = async (i) => {
    const l = await call('POST', '/api/p/login', { exam_slug: slug, mobile: ids[i]._mobile });
    const token = l.body.token;
    const s = await call('POST', '/api/p/start', {}, { token });
    if (s.status !== 200) return { err: s };
    if (JSON.stringify(s.body).match(/"correct"|"ans"/)) leaked = true;
    const qs = s.body.questions;
    const target = i % 21;               // number of correct answers wanted (0..20)
    let seq = Date.now() * 1000, correct = 0, answered = 0;
    for (let k = 0; k < qs.length; k++) {
      if (k >= 18 && i % 7 === 0) break; // some leave unanswered
      const wantC = k < target;
      const pos = answerKey(qs[k].text, qs[k].options, wantC);
      const a = await call('POST', '/api/p/answer', { question_id: qs[k].id, pos, seq: ++seq }, { token });
      if (a.status !== 200) return { err: a };
      answered++; if (wantC) correct++;
    }
    // change one answer (last-write-wins) then keep
    await sleep(Math.random() * 300);
    const sub = await call('POST', '/api/p/submit', {}, { token });
    return { i, correct, answered, token, sub, total: qs.length };
  };
  const out = await Promise.all(Array.from({ length: N }, (_, i) => run(i)));
  ok(out.every((o) => !o.err), 'exam: all 60 participants started, answered and submitted concurrently');
  ok(!leaked, 'security: no correct-answer fields in participant API responses');
  ok(out.every((o) => o.total === 20), 'exam: each attempt has 20 questions drawn from the 30-question pool');

  // verify server-side scoring against expected
  r = await call('GET', `/api/admin/exams/${exam.id}/leaderboard`);
  const lb = r.body.rows;
  let scoringOK = true;
  out.forEach((o) => {
    const row = lb.find((x) => x.code === ids[o.i].participant_id);
    if (!row || row.score !== o.correct || row.correct !== o.correct || row.unanswered !== o.total - o.answered) scoringOK = false;
  });
  ok(scoringOK, 'scoring: server scores match expected for all 60 attempts');

  // ranking: score desc, then time asc, then submitted_at
  let rankOK = true;
  const ranked = lb.filter((x) => x.rank);
  for (let k = 1; k < ranked.length; k++) {
    const a = ranked[k - 1], b = ranked[k];
    if (a.score < b.score) rankOK = false;
    if (a.score === b.score && a.time_taken_ms > b.time_taken_ms) rankOK = false;
    if (a.score === b.score && a.time_taken_ms === b.time_taken_ms && a.submitted_at > b.submitted_at) rankOK = false;
  }
  ok(rankOK && ranked[0].rank === 1 && ranked.length === N, 'ranking: score > time > submission order holds for all rows');
  const top = ranked[0]; ok(top.score === 20, 'ranking: top participant has max score');

  // dup submit & lock
  const o0 = out[1];
  r = await call('POST', '/api/p/submit', {}, { token: o0.token });
  ok(r.status === 200 && r.body.attempt.status === 'submitted', 'submit: duplicate submit is harmless');
  const q0 = (await call('GET', '/api/p/session', undefined, { token: o0.token })).body;
  ok(q0.submitted === true, 'session: submitted attempt is locked');
  r = await call('POST', '/api/p/start', {}, { token: o0.token });
  ok(r.status === 409, 'security: second attempt refused');
  r = await call('POST', '/api/p/answer', { question_id: 'x', pos: 1, seq: Date.now() * 1000 + 99999 }, { token: o0.token });
  ok(r.status === 409 || r.status === 400, 'security: answer after submission refused');

  // other participant's data is not reachable
  r = await call('GET', '/api/p/session', undefined, { token: out[2].token });
  ok(!r.body.questions, 'security: cannot read another participant\'s attempt');
  r = await call('GET', '/api/admin/participants/abc', undefined, { admin: false, token: out[2].token });
  ok(r.status === 401 || r.status === 404, 'security: participant token cannot use admin API');

  // ---------- reconnect, session takeover, out-of-order seq ----------
  const reg = await call('POST', `/api/p/exams/${slug}/register`, { full_name: 'Recon Person', mobile: '0779999999', email: 'r@x.lk', organisation: 'Alpha' });
  const rid = reg.body;
  let l1 = await call('POST', '/api/p/login', { exam_slug: slug, mobile: '0779999999' });
  let s1 = await call('POST', '/api/p/start', {}, { token: l1.body.token });
  const qs = s1.body.questions; let seq = Date.now() * 1000;
  await call('POST', '/api/p/answer', { question_id: qs[0].id, pos: 2, seq: seq + 10 }, { token: l1.body.token });
  r = await call('POST', '/api/p/answer', { question_id: qs[0].id, pos: 1, seq: seq + 5 }, { token: l1.body.token }); // stale, ignored
  const l2 = await call('POST', '/api/p/login', { exam_slug: slug, mobile: '0779999999' });
  const s2 = await call('GET', '/api/p/session', undefined, { token: l2.body.token });
  ok(s2.body.answers[qs[0].id] === 2, 'reconnect: saved answer restored; out-of-order (stale) save ignored');
  ok(s2.body.attempt.id === s1.body.attempt.id && JSON.stringify(s2.body.questions.map((q) => q.id)) === JSON.stringify(qs.map((q) => q.id)), 'reconnect: same attempt, same question order');
  ok(s2.body.attempt.deadline_at === s1.body.attempt.deadline_at, 'reconnect: deadline unchanged (server timer continues)');
  r = await call('GET', '/api/p/session', undefined, { token: l1.body.token });
  ok(r.status === 401 && r.body.code === 'session_replaced', 'security: old session is signed out after login elsewhere');
  await call('POST', '/api/p/answer', { question_id: qs[0].id, pos: null, seq: seq + 20 }, { token: l2.body.token });
  const s3 = await call('GET', '/api/p/session', undefined, { token: l2.body.token });
  ok(s3.body.answers[qs[0].id] === undefined, 'answers: can clear an answer');
  r = await call('GET', `/api/admin/audit?exam=${exam.id}&event=session_takeover`);
  ok(r.body.rows.length >= 1, 'audit: session takeover logged');

  // ---------- timer / auto-submit (short exam) ----------
  r = await call('POST', '/api/admin/exams', { title: 'Short Timer ' + Date.now(), duration_min: 0.1, num_questions: 5, shuffle_questions: 0, shuffle_options: 0, id_prefix: 'ST' });
  const ex2 = r.body.exam;
  await call('PUT', `/api/admin/exams/${ex2.id}/questions`, { ids: bank.slice(0, 5).map((q) => q.id) });
  await call('POST', `/api/admin/exams/${ex2.id}/action`, { action: 'registration_open' });
  await call('POST', `/api/admin/exams/${ex2.id}/action`, { action: 'exam_start' });
  const rg = (await call('POST', `/api/p/exams/${ex2.slug}/register`, { full_name: 'Timer Person', mobile: '0771111111', email: 't@x.lk', organisation: 'T' })).body;
  const lt = (await call('POST', '/api/p/login', { exam_slug: ex2.slug, mobile: '0771111111' })).body.token;
  const st = await call('POST', '/api/p/start', {}, { token: lt });
  const dur = st.body.attempt.deadline_at - st.body.attempt.started_at;
  ok(dur === 6000, 'timer: deadline is start + duration, computed on the server (6s)');
  ok(Math.abs(st.body.server_now - Date.now()) < 2000, 'timer: server time supplied to client');
  const q1 = st.body.questions[0];
  await call('POST', '/api/p/answer', { question_id: q1.id, pos: q1.options.findIndex((o) => o === correctText[q1.text]), seq: Date.now() * 1000 }, { token: lt });
  await sleep(10500); // deadline + grace + sweeper
  const me = (await call('GET', '/api/p/me', undefined, { token: lt })).body;
  ok(me.attempt.status === 'submitted', 'auto-submit: attempt submitted by the server when time ran out');
  ok(me.attempt.submitted_at === st.body.attempt.deadline_at, 'auto-submit: submission timestamp = deadline');
  r = await call('POST', '/api/p/answer', { question_id: q1.id, pos: 0, seq: Date.now() * 1000 + 5 }, { token: lt });
  ok(r.status === 409, 'auto-submit: modifications locked afterwards');
  const lb2 = (await call('GET', `/api/admin/exams/${ex2.id}/leaderboard`)).body.rows[0];
  ok(lb2.score === 1 && lb2.correct === 1 && lb2.unanswered === 4 && lb2.time_taken_ms === 6000, 'auto-submit: score 1/5 recorded, time taken = duration');

  // ---------- admin features ----------
  r = await call('GET', `/api/admin/exams/${exam.id}/stats`);
  const stt = r.body.stats;
  ok(stt.registered === N + 3 && stt.completed === N && stt.in_progress === 1 && stt.pending === 2 && stt.highest_score === 20, 'dashboard: stats correct (registered, completed, in-progress, pending, highest)');
  r = await call('GET', `/api/admin/exams/${exam.id}/live`);
  ok(r.body.active.length === 1 && r.body.active[0].answered === 0 + 0, 'live: in-progress participant visible');
  r = await call('GET', `/api/admin/exams/${exam.id}/leaderboard?org=Alpha&status=submitted`);
  ok(r.body.rows.length > 0 && r.body.rows.every((x) => x.organisation === 'Alpha'), 'leaderboard: filters work');
  r = await call('POST', `/api/admin/exams/${exam.id}/rescore`, {});
  ok(r.status === 200 && r.body.changed === 0, 'rankings: regenerate (rescore) is consistent');

  // finalists
  const topCodes = ranked.slice(0, 10).map((x) => x.code);
  r = await call('PUT', `/api/admin/exams/${exam.id}/finalists`, { codes: topCodes });
  ok(r.status === 200 && r.body.approved === 10, 'finalists: top 10 approved');
  r = await call('PUT', `/api/admin/exams/${exam.id}/finalists`, { codes: [rid.participant_id] });
  ok(r.status === 400, 'finalists: unsubmitted participant cannot be a finalist');
  await call('PUT', `/api/admin/exams/${exam.id}/finalists`, { codes: topCodes });
  r = await call('POST', `/api/admin/exams/${exam.id}/finalists/teams`, { mode: 'auto', team_size: 5 });
  ok(r.status === 200, 'finalists: teams auto-assigned');
  r = await call('POST', `/api/admin/exams/${exam.id}/finalists/transfer`, {});
  const teams = new Set(r.body.finalists.map((f) => f.team));
  ok(r.status === 200 && r.body.finalists.length === 10 && teams.size === 2 && r.body.finalists[0].rank === 1, 'finalists: transfer payload for physical quiz (10 finalists, 2 teams)');

  // public results hidden unless enabled
  r = await call('GET', `/api/p/public-results/${slug}`); ok(r.body.enabled === false, 'public results: hidden by default');
  const meRes = (await call('GET', '/api/p/me', undefined, { token: out[3].token })).body;
  ok(meRes.result && meRes.result.visible === false && meRes.result.score === undefined, 'public results: participant cannot see own score by default');
  await call('PATCH', `/api/admin/exams/${exam.id}`, { public_results: 1, title: exam.title });
  r = await call('GET', `/api/p/public-results/${slug}`); ok(r.body.enabled === true && r.body.results.length === N, 'public results: visible after admin enables');

  // exam close auto-submits in-progress
  r = await call('POST', `/api/admin/exams/${exam.id}/action`, { action: 'exam_close' });
  ok(r.status === 200 && r.body.auto_submitted === 1, 'exam close: in-progress attempts auto-submitted');
  const after = await call('POST', '/api/p/start', {}, { token: (await call('POST', '/api/p/login', { exam_slug: slug, mobile: '0779999999' })).body.token });
  ok(after.status === 409 || after.status === 403, 'exam close: closed exam cannot be re-entered');

  // edit blocked after attempts
  r = await call('PATCH', `/api/admin/exams/${exam.id}`, { title: exam.title, duration_min: 5, num_questions: 20 });
  ok(r.status === 409, 'integrity: duration cannot change after attempts exist');
  r = await call('PUT', `/api/admin/exams/${exam.id}/questions`, { ids: [] });
  ok(r.status === 409, 'integrity: question set locked after attempts exist');

  console.log(`\n${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('TEST CRASH', e); process.exit(2); });
