/* Administrator dashboard (single page app). All data comes from /api/admin/* with an HttpOnly session cookie. */
(function () {
  'use strict';
  var root = document.getElementById('root');
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var S = { me: null, exams: [], examId: localStorage.getItem('qz.admin.exam') || '', page: 'dashboard', poll: null, q: { staging: null, sel: {}, bank: null } };
  var canWrite = function () { return S.me && S.me.role !== 'viewer'; };

  /* ---------- helpers ---------- */
  function toast(msg, err) { var t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg; document.getElementById('toasts').appendChild(t); setTimeout(function () { t.remove(); }, err ? 6000 : 3500); }
  function fmtDT(ms) { return ms ? new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—'; }
  function fmtDTs(ms) { return ms ? new Date(ms).toLocaleString([], { dateStyle: 'short', timeStyle: 'medium' }) : '—'; }
  function toInput(ms) { if (!ms) return ''; var d = new Date(ms), p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()); }
  function fromInput(v) { return v ? new Date(v).getTime() : null; }
  function mmss(ms) { if (ms == null) return '—'; var s = Math.round(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function chip(txt, cls) { return '<span class="chip ' + (cls || '') + '">' + esc(txt) + '</span>'; }
  var STATUS = { submitted: ['Submitted', 'ok'], in_progress: ['In progress', 'info'], not_started: ['Not started', ''], voided: ['Voided', 'bad'] };
  function statusChip(s) { var x = STATUS[s] || [s, '']; return chip(x[0], x[1]); }
  var REG = { open: ['Open', 'ok'], inactive: ['Not active', 'warn'], not_yet: ['Not yet open', 'warn'], closed: ['Closed', 'bad'], full: ['Full', 'bad'] };
  var EXS = { open: ['Open', 'ok'], not_open: ['Not open', 'warn'], closed: ['Closed', 'bad'] };

  function api(method, url, body) {
    return fetch('/api/admin' + url, { method: method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'qz' }, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', cache: 'no-store' }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (r.status === 401) { showLogin(); throw new Error('Signed out'); }
        if (!r.ok) { var e = new Error(d.error || 'Request failed'); e.data = d; throw e; }
        return d;
      });
    });
  }
  function fail(e) { if (e && e.message !== 'Signed out') toast(e.message, true); }
  function modal(html, cls) {
    var ov = document.createElement('div'); ov.className = 'overlay';
    ov.innerHTML = '<div class="modal ' + (cls || '') + '">' + html + '</div>';
    document.body.appendChild(ov);
    ov.close = function () { ov.remove(); };
    ov.addEventListener('mousedown', function (e) { if (e.target === ov && !ov.sticky) ov.close(); });
    return ov;
  }
  function confirmBox(title, msg, okText, danger) {
    return new Promise(function (res) {
      var ov = modal('<h3>' + esc(title) + '</h3><p>' + msg + '</p><div class="actions"><button class="btn" data-r="0">Cancel</button><button class="btn ' + (danger ? 'red' : 'primary') + '" data-r="1">' + esc(okText || 'OK') + '</button></div>', 'sm');
      ov.addEventListener('click', function (e) { var b = e.target.closest('[data-r]'); if (b) { ov.close(); res(b.getAttribute('data-r') === '1'); } });
    });
  }
  function exportXlsx(file, sheet, headers, rows) {
    var ws = XLSX.utils.aoa_to_sheet([headers].concat(rows));
    ws['!cols'] = headers.map(function (h, i) { var w = h.length + 4; rows.slice(0, 80).forEach(function (r) { w = Math.max(w, String(r[i] == null ? '' : r[i]).length + 2); }); return { wch: Math.min(w, 50) }; });
    var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, sheet); XLSX.writeFile(wb, file);
  }
  function download(name, text, type) { var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type || 'application/json' })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
  function curExam() { return S.exams.find(function (x) { return x.id === S.examId; }); }
  function slug() { var e = curExam(); return e ? e.slug : ''; }
  function shareUrl() { return location.origin + '/e/' + slug(); }
  function noExam(el) { el.innerHTML = '<div class="card"><h2>No examination selected</h2><p class="muted">Create an examination first.</p>' + (canWrite() ? '<button class="btn primary" data-act="new-exam">+ Create examination</button>' : '') + '</div>'; }

  /* ---------- login / shell ---------- */
  function showLogin(msg) {
    clearInterval(S.poll); S.me = null;
    root.innerHTML = '<div class="login"><div class="card"><h1>Quiz Administration</h1><p class="muted">Sign in to manage examinations.</p><div id="lerr"></div>' +
      '<form id="lf" class="form" style="grid-template-columns:1fr"><label>Username<input id="lu" type="text" autocomplete="username" autofocus></label><label>Password<input id="lp" type="password" autocomplete="current-password"></label><button class="btn primary" style="padding:11px">Sign in</button></form></div></div>';
    if (msg) document.getElementById('lerr').innerHTML = '<div class="alert warn">' + esc(msg) + '</div>';
    document.getElementById('lf').addEventListener('submit', function (e) {
      e.preventDefault();
      fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ username: document.getElementById('lu').value, password: document.getElementById('lp').value }) })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (r) { if (!r.ok) { document.getElementById('lerr').innerHTML = '<div class="alert err">' + esc(r.d.error) + '</div>'; return; } boot(); });
    });
  }
  var NAV = [['dashboard', 'Dashboard', '▦'], ['exams', 'Competitions / Exams', '✎'], ['questions', 'Question bank', '?'], ['participants', 'Participants', '☺'], ['live', 'Live activity', '●'], ['leaderboard', 'Leaderboard', '★'], ['finalists', 'Top 10 finalists', '♛'], ['audit', 'Audit log', '≡'], ['users', 'Users & roles', '⚙']];
  function shell() {
    root.innerHTML = '<div class="shell"><aside class="side"><div class="logo"><i></i><div>Quiz Admin<div class="muted" style="font-size:11px;font-weight:400">' + esc(S.me.name) + ' · ' + esc(S.me.role) + '</div></div></div><nav class="nav">' +
      NAV.filter(function (n) { return n[0] !== 'users' || S.me.role === 'superadmin'; }).map(function (n) { return '<a href="#/' + n[0] + '" data-p="' + n[0] + '"><span>' + n[2] + '</span>' + n[1] + '</a>'; }).join('') +
      '<div class="sep">Live event</div><a href="/index.html" target="_blank" rel="noopener"><span>▶</span>Physical quiz (big screen)</a><a href="/e/' + esc(slug()) + '" target="_blank" rel="noopener"><span>↗</span>Public page</a>' +
      '<div class="sep">Account</div><a href="#" data-act="chgpw"><span>🔑</span>Change password</a><a href="#" data-act="logout"><span>⏻</span>Sign out</a></nav></aside>' +
      '<div class="main"><div class="top"><h1 id="ptitle"></h1><label class="muted">Competition&nbsp;<select id="examSel">' + S.exams.map(function (x) { return '<option value="' + x.id + '"' + (x.id === S.examId ? ' selected' : '') + '>' + esc(x.title) + '</option>'; }).join('') + '</select></label></div><div id="page"></div></div></div>';
    document.getElementById('examSel').onchange = function () { S.examId = this.value; localStorage.setItem('qz.admin.exam', S.examId); S.q.staging = null; route(); shellNavLinks(); };
    if (!S.exams.length) document.getElementById('examSel').outerHTML = '<span class="muted">No examinations yet</span>';
  }
  function shellNavLinks() { var a = document.querySelector('.nav a[target][href^="/e/"]'); if (a) a.href = '/e/' + slug(); }

  function boot() {
    api('GET', '/me').then(function (m) { S.me = m.user; S.db = m.db; return api('GET', '/exams'); }).then(function (d) {
      S.exams = d.exams;
      if (!S.exams.find(function (x) { return x.id === S.examId; })) S.examId = S.exams[0] ? S.exams[0].id : '';
      shell(); route();
    }).catch(function (e) { if (e.message !== 'Signed out') showLogin(); });
  }
  function reloadExams(keepPage) { return api('GET', '/exams').then(function (d) { S.exams = d.exams; if (!S.exams.find(function (x) { return x.id === S.examId; })) S.examId = S.exams[0] ? S.exams[0].id : ''; shell(); route(); }); }

  var PAGES = { dashboard: pDashboard, exams: pExams, questions: pQuestions, participants: pParticipants, live: pLive, leaderboard: pLeaderboard, finalists: pFinalists, audit: pAudit, users: pUsers };
  var TITLES = { dashboard: 'Dashboard', exams: 'Competitions / Examinations', questions: 'Question bank & assignment', participants: 'Participants', live: 'Live participant activity', leaderboard: 'Leaderboard', finalists: 'Top finalists', audit: 'Audit log', users: 'Users & roles' };
  function route() {
    clearInterval(S.poll);
    var p = (location.hash.replace(/^#\//, '') || 'dashboard').split('/')[0];
    if (!PAGES[p]) p = 'dashboard';
    S.page = p;
    document.getElementById('ptitle').textContent = TITLES[p];
    Array.prototype.forEach.call(document.querySelectorAll('.nav a[data-p]'), function (a) { a.classList.toggle('on', a.getAttribute('data-p') === p); });
    var el = document.getElementById('page'); el.innerHTML = '<div class="boot">Loading…</div>';
    Promise.resolve(PAGES[p](el)).catch(fail);
  }
  window.addEventListener('hashchange', function () { if (S.me) route(); });

  /* ================= DASHBOARD ================= */
  function pDashboard(el) {
    if (!S.examId) return noExam(el);
    function load() {
      return api('GET', '/exams/' + S.examId + '/stats').then(function (d) {
        if (S.page !== 'dashboard') return;
        var s = d.stats, ex = d.exam, r = REG[d.registration], e = EXS[d.exam_state];
        var w = canWrite();
        el.innerHTML =
          '<div class="stats"><div class="stat"><span>Registered participants</span><b>' + s.registered + '</b></div><div class="stat"><span>Examination attempts</span><b>' + s.attempts + '</b></div>' +
          '<div class="stat green"><span>Taking the exam now</span><b>' + s.in_progress + '</b></div><div class="stat"><span>Completed</span><b>' + s.completed + '</b></div><div class="stat"><span>Pending (not started)</span><b>' + s.pending + '</b></div>' +
          '<div class="stat"><span>Average score</span><b>' + s.avg_score + '</b></div><div class="stat gold"><span>Highest score</span><b>' + s.highest_score + '</b></div></div>' +
          '<div class="card"><h2>' + esc(ex.title) + '</h2><div class="row" style="margin-bottom:10px"><span class="muted">Registration</span> ' + chip(r[0], r[1]) + ' <span class="muted" style="margin-left:10px">Examination</span> ' + chip(e[0], e[1]) +
          ' <span class="muted" style="margin-left:10px">Questions assigned</span> ' + chip(d.pool + ' / ' + ex.num_questions + ' per attempt', d.pool >= ex.num_questions ? 'ok' : 'warn') + '</div>' +
          (w ? '<div class="row"><button class="btn" data-act="exam-action" data-a="' + (ex.registration_active ? 'registration_close' : 'registration_open') + '">' + (ex.registration_active ? '⏸ Deactivate registration' : '▶ Activate registration') + '</button>' +
            '<button class="btn gold" data-act="exam-action" data-a="exam_start">▶ Start examination now</button><button class="btn red" data-act="exam-action" data-a="exam_close">■ Close examination</button>' +
            (ex.exam_state !== 'scheduled' ? '<button class="btn" data-act="exam-action" data-a="exam_schedule">↺ Follow schedule</button>' : '') + '</div>' : '<p class="muted">Read-only access.</p>') +
          '<div class="mt"><h3>Share this link with participants</h3><div class="sharebox"><input type="text" readonly value="' + esc(shareUrl()) + '" id="shareIn"><button class="btn primary" data-act="copy-link">Copy link</button></div></div></div>' +
          '<div class="card"><h2>Top ' + ex.finalists_count + ' participants</h2>' + topTable(d.top) + '</div>';
      });
    }
    return load().then(function () { S.poll = setInterval(function () { load().catch(function () {}); }, 5000); });
  }
  function topTable(rows) {
    if (!rows.length) return '<p class="muted">No completed examinations yet.</p>';
    return '<div class="tw"><table><thead><tr><th>Rank</th><th>ID</th><th>Name</th><th>Organisation</th><th class="num">Score</th><th class="num">Time</th></tr></thead><tbody>' +
      rows.map(function (r) { return '<tr><td><b>' + r.rank + '</b></td><td>' + esc(r.code) + '</td><td>' + esc(r.name) + '</td><td>' + esc(r.organisation) + '</td><td class="num"><b>' + r.score + '</b> / ' + r.total + '</td><td class="num">' + mmss(r.time_taken_ms) + '</td></tr>'; }).join('') + '</tbody></table></div>';
  }

  /* ================= EXAMS ================= */
  function pExams(el) {
    var rows = S.exams.map(function (x) {
      var r = REG[x.registration], e = EXS[x.exam];
      return '<tr><td><b>' + esc(x.title) + '</b><div class="muted">/e/' + esc(x.slug) + '</div></td><td>' + x.participants + (x.max_participants ? ' / ' + x.max_participants : '') + '</td><td>' + x.pool + ' (ask ' + x.num_questions + ')</td><td>' + x.duration_min + ' min</td>' +
        '<td>' + chip(r[0], r[1]) + '</td><td>' + chip(e[0], e[1]) + '</td><td class="row"><button class="btn sm" data-act="select-exam" data-id="' + x.id + '">Open</button>' + (canWrite() ? '<button class="btn sm" data-act="edit-exam" data-id="' + x.id + '">Edit</button>' : '') + '</td></tr>';
    }).join('');
    el.innerHTML = '<div class="card"><div class="row"><h2 class="grow" style="margin:0">All examinations</h2>' + (canWrite() ? '<button class="btn primary" data-act="new-exam">+ New examination</button>' : '') + '</div>' +
      (S.exams.length ? '<div class="tw mt"><table><thead><tr><th>Competition</th><th>Participants</th><th>Questions in pool</th><th>Duration</th><th>Registration</th><th>Exam</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '<p class="muted">None yet.</p>') + '</div>';
  }
  function examForm(ex) {
    var n = !ex; ex = ex || { title: '', description: '', instructions: '', id_prefix: 'QZ', duration_min: 20, num_questions: 40, shuffle_questions: 1, shuffle_options: 1, marks_per_question: 1, finalists_count: 10, public_results: 0 };
    var ov = modal('<h3>' + (n ? 'New examination' : 'Edit examination') + '</h3><div id="ferr"></div><div class="form">' +
      '<label class="wide">Competition name<input type="text" id="x_title" value="' + esc(ex.title) + '"></label>' +
      '<label class="wide">Introduction (shown on the landing page)<textarea id="x_desc">' + esc(ex.description) + '</textarea></label>' +
      '<label class="wide">Instructions (leave empty for the standard instructions)<textarea id="x_instr">' + esc(ex.instructions) + '</textarea></label>' +
      '<label>Registration opens<input type="datetime-local" id="x_ro" value="' + toInput(ex.reg_open_at) + '"></label><label>Registration closes<input type="datetime-local" id="x_rc" value="' + toInput(ex.reg_close_at) + '"></label>' +
      '<label>Examination opens<input type="datetime-local" id="x_eo" value="' + toInput(ex.exam_open_at) + '"></label><label>Examination closes<input type="datetime-local" id="x_ec" value="' + toInput(ex.exam_close_at) + '"></label>' +
      '<label>Duration (minutes)<input type="number" step="0.1" min="0.1" id="x_dur" value="' + ex.duration_min + '"></label><label>Questions per participant<input type="number" min="1" id="x_nq" value="' + ex.num_questions + '"></label>' +
      '<label>Maximum participants (empty = unlimited)<input type="number" min="1" id="x_max" value="' + (ex.max_participants || '') + '"></label><label>Marks per correct answer<input type="number" step="0.5" min="0.5" id="x_mk" value="' + ex.marks_per_question + '"></label>' +
      '<label>Number of finalists<input type="number" min="1" id="x_fin" value="' + ex.finalists_count + '"></label><label>Participant ID prefix<input type="text" id="x_pre" maxlength="6" value="' + esc(ex.id_prefix) + '"></label>' +
      '<label>Link name (URL: /e/…)<input type="text" id="x_slug" value="' + esc(ex.slug || '') + '" placeholder="auto"></label><span></span>' +
      '<label class="chk"><input type="checkbox" id="x_sq"' + (ex.shuffle_questions ? ' checked' : '') + '> Randomise question order</label><label class="chk"><input type="checkbox" id="x_so"' + (ex.shuffle_options ? ' checked' : '') + '> Randomise answer options</label>' +
      '<label class="chk wide"><input type="checkbox" id="x_pub"' + (ex.public_results ? ' checked' : '') + '> Publish results publicly (participants see their score and the public results page)</label></div>' +
      '<p class="muted small">Question type: single-answer multiple choice (four options). If the pool has more questions than "questions per participant", each participant receives a random selection (when randomising) or the first ones (when not).</p>' +
      '<div class="actions"><button class="btn" data-r="0">Cancel</button><button class="btn primary" data-r="1">Save</button></div>');
    ov.sticky = true;
    ov.addEventListener('click', function (e) {
      var b = e.target.closest('[data-r]'); if (!b) return;
      if (b.getAttribute('data-r') === '0') return ov.close();
      var v = function (id) { return document.getElementById(id).value; };
      var body = { title: v('x_title'), description: v('x_desc'), instructions: v('x_instr'), reg_open_at: fromInput(v('x_ro')), reg_close_at: fromInput(v('x_rc')), exam_open_at: fromInput(v('x_eo')), exam_close_at: fromInput(v('x_ec')),
        duration_min: v('x_dur'), num_questions: v('x_nq'), max_participants: v('x_max'), marks_per_question: v('x_mk'), finalists_count: v('x_fin'), id_prefix: v('x_pre'), slug: v('x_slug'),
        shuffle_questions: document.getElementById('x_sq').checked ? 1 : 0, shuffle_options: document.getElementById('x_so').checked ? 1 : 0, public_results: document.getElementById('x_pub').checked ? 1 : 0 };
      api(n ? 'POST' : 'PATCH', n ? '/exams' : '/exams/' + ex.id, body).then(function (d) { ov.close(); S.examId = d.exam.id; localStorage.setItem('qz.admin.exam', S.examId); toast('Saved'); return reloadExams(); })
        .catch(function (err) { document.getElementById('ferr').innerHTML = '<div class="alert err">' + esc(err.message) + '</div>'; });
    });
  }

  /* ================= QUESTION BANK ================= */
  function normRound(v) { var s = String(v == null ? '' : v).trim().replace(/\s+/g, ' '); return /^\d+(\.0+)?$/.test(s) ? 'Round ' + parseInt(s, 10) : s; }
  function validateBank(rows) {
    var errs = [], seen = {}, warn = [];
    rows.forEach(function (r) {
      r._err = {};
      var rd = normRound(r.round), n = String(r.num).trim();
      if (!rd) r._err.round = 'Round missing';
      if (!/^\d+$/.test(n) || +n < 1) r._err.num = 'Question number must be a positive whole number';
      if (!String(r.q).trim()) r._err.q = 'Question missing';
      ['a', 'b', 'c', 'd'].forEach(function (k) { if (!String(r[k]).trim()) r._err[k] = 'Option ' + k.toUpperCase() + ' missing'; });
      var an = String(r.ans).trim().toUpperCase().replace(/^(OPTION|ANSWER)\s*/, '').replace(/[\s.)\]:]+$/g, '');
      if (!/^[A-D]$/.test(an)) r._err.ans = 'Correct answer must be A, B, C or D'; else r.ans = an;
      if (rd && /^\d+$/.test(n)) { var k = rd.toLowerCase() + '|' + parseInt(n, 10); (seen[k] = seen[k] || []).push(r); }
    });
    Object.keys(seen).forEach(function (k) { if (seen[k].length > 1) seen[k].forEach(function (r) { r._err.num = 'Duplicate question number in ' + normRound(r.round) + ' (rows ' + seen[k].map(function (x) { return x.line || x.id; }).join(', ') + ')'; }); });
    rows.forEach(function (r) { Object.keys(r._err).forEach(function (f) { errs.push('Row ' + (r.line || r.id) + ': ' + r._err[f]); }); });
    var rounds = {}; rows.forEach(function (r) { var rd = normRound(r.round); if (rd) rounds[rd] = (rounds[rd] || 0) + 1; });
    Object.keys(rounds).forEach(function (rd) { if (rounds[rd] < 10) warn.push(rd + ' has only ' + rounds[rd] + ' questions'); });
    return { errs: Array.from(new Set(errs)), warn: warn, rounds: rounds };
  }
  function stagingHtml() {
    var st = S.q.staging; if (!st) return '';
    var v = validateBank(st.rows); st.v = v;
    var body = st.rows.map(function (r) {
      return '<tr data-id="' + r.id + '"><td>' + (r.line || '·') + '</td>' + ['round:80', 'num:50', 'q:300', 'a:120', 'b:120', 'c:120', 'd:120', 'ans:40'].map(function (s) {
        var p = s.split(':'), f = p[0];
        return '<td><input class="cell' + (r._err[f] ? ' bad' : '') + '" data-f="' + f + '" data-id="' + r.id + '" value="' + esc(r[f]) + '" style="min-width:' + p[1] + 'px" title="' + esc(r._err[f] || '') + '"></td>';
      }).join('') + '<td><button class="btn sm red" data-act="stg-del" data-id="' + r.id + '">✕</button></td></tr>';
    }).join('');
    return '<div class="card" id="stg"><h2>Preview before publishing <span class="muted" style="font-weight:400">— ' + esc(st.source) + '</span></h2>' +
      '<div class="row" style="margin-bottom:8px">' + chip(st.rows.length + ' questions') + chip(Object.keys(v.rounds).length + ' round/topic group(s)') + chip(v.errs.length + ' errors', v.errs.length ? 'bad' : 'ok') + chip(v.warn.length + ' warnings', v.warn.length ? 'warn' : 'ok') + '</div>' +
      (v.errs.length ? '<div class="alert err"><b>Fix before publishing:</b><ul>' + v.errs.slice(0, 25).map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + (v.errs.length > 25 ? '<li>…and ' + (v.errs.length - 25) + ' more</li>' : '') + '</ul></div>' : '<div class="alert ok">✓ Valid. Review the questions and answers, then publish to the bank.</div>') +
      (v.warn.length ? '<div class="alert warn">' + v.warn.map(esc).join('<br>') + '</div>' : '') +
      '<div class="tw"><table><thead><tr><th>Row</th><th>Round</th><th>Q#</th><th>Question</th><th>A</th><th>B</th><th>C</th><th>D</th><th>Ans</th><th></th></tr></thead><tbody id="stgBody">' + body + '</tbody></table></div>' +
      '<div class="row mt"><label class="muted">Batch name <input type="text" id="batchName" style="width:240px" value="' + esc(st.batch) + '"></label><button class="btn primary" data-act="stg-publish"' + (v.errs.length ? ' disabled' : '') + '>Publish to question bank</button><button class="btn" data-act="stg-cancel">Cancel</button></div></div>';
  }
  function pQuestions(el) {
    var f = S.q.filter = S.q.filter || { round: '', batch: '', q: '' };
    var qs = '?exam=' + encodeURIComponent(S.examId || '') + '&round=' + encodeURIComponent(f.round) + '&batch=' + encodeURIComponent(f.batch) + '&q=' + encodeURIComponent(f.q);
    return api('GET', '/bank' + qs).then(function (d) {
      S.q.bank = d;
      var ex = curExam(), inEx = d.questions.filter(function (x) { return x.in_exam; }).length;
      var rows = d.questions.map(function (q) {
        return '<tr><td><input type="checkbox" data-sel="' + q.id + '"' + (S.q.sel[q.id] ? ' checked' : '') + '></td><td>' + (q.in_exam ? '<span class="ok-t">✓</span>' : '') + '</td><td>' + esc(q.round) + '</td><td>' + q.qnum + '</td><td class="q">' + esc(q.text) + '</td>' +
          '<td>' + esc(q.a) + '</td><td>' + esc(q.b) + '</td><td>' + esc(q.c) + '</td><td>' + esc(q.d) + '</td><td><b>' + q.correct + '</b></td><td class="muted">' + esc(q.batch) + '</td><td>' + (canWrite() && !q.locked ? '<button class="btn sm" data-act="bank-edit" data-id="' + q.id + '">Edit</button>' : (q.locked ? chip('locked', 'warn') : '')) + '</td></tr>';
      }).join('');
      var poolInfo = ex ? '<div class="alert info">Selected examination <b>' + esc(ex.title) + '</b> asks each participant <b>' + ex.num_questions + '</b> questions. Currently assigned (in this filter): <b>' + inEx + '</b>. Total assigned: <b>' + (S.exams.find(function (x) { return x.id === S.examId; }).pool) + '</b>.</div>' : '<div class="alert warn">Create an examination to assign questions.</div>';
      el.innerHTML =
        (canWrite() ? '<div class="card"><h2>Upload questions (Excel or CSV)</h2><p class="muted">Columns: Round, Question Number, Question, Option A–D, Correct Answer. Questions are validated and previewed before they enter the bank. The correct answers are stored on the server only.</p>' +
          '<div class="row"><label class="btn primary" style="display:inline-block">Choose file…<input type="file" id="bankFile" accept=".xlsx,.xls,.csv" hidden></label><button class="btn" data-act="template">⬇ Download template</button></div></div>' : '') +
        '<div id="stgHost">' + stagingHtml() + '</div>' +
        '<div class="card"><h2>Question bank <span class="muted" style="font-weight:400">(' + d.questions.length + ' shown)</span></h2>' + poolInfo +
        '<div class="row" style="margin-bottom:10px"><select id="fRound" style="width:160px"><option value="">All rounds/topics</option>' + d.rounds.map(function (r) { return '<option' + (f.round === r ? ' selected' : '') + '>' + esc(r) + '</option>'; }).join('') + '</select>' +
        '<select id="fBatch" style="width:220px"><option value="">All batches</option>' + d.batches.map(function (r) { return '<option' + (f.batch === r ? ' selected' : '') + '>' + esc(r) + '</option>'; }).join('') + '</select><input type="text" id="fText" placeholder="Search text…" value="' + esc(f.q) + '" style="width:200px"><button class="btn" data-act="bank-filter">Filter</button></div>' +
        (canWrite() ? '<div class="row" style="margin-bottom:10px"><button class="btn gold" data-act="bank-assign" data-m="replace">Assign selected to exam (replace)</button><button class="btn" data-act="bank-assign" data-m="add">Add selected</button><button class="btn" data-act="bank-assign" data-m="remove">Remove selected from exam</button><button class="btn" data-act="bank-physical">⬇ Export selected for physical quiz</button><button class="btn red" data-act="bank-delete">Delete selected</button></div>' : '') +
        '<div class="tw"><table><thead><tr><th><input type="checkbox" id="selAll"></th><th>In exam</th><th>Round</th><th>#</th><th>Question</th><th>A</th><th>B</th><th>C</th><th>D</th><th>Ans</th><th>Batch</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';
    });
  }
  function selectedIds() { return Object.keys(S.q.sel).filter(function (k) { return S.q.sel[k]; }); }

  /* ================= PARTICIPANTS ================= */
  var P = { rows: [], search: '' };
  function pParticipants(el) {
    if (!S.examId) return noExam(el);
    return api('GET', '/exams/' + S.examId + '/participants').then(function (d) {
      P.rows = d.participants; drawParticipants(el);
    });
  }
  function drawParticipants(el) {
    el = el || document.getElementById('page');
    var s = P.search.toLowerCase();
    var rows = P.rows.filter(function (r) { return !s || (r.name + ' ' + r.code + ' ' + r.nic + ' ' + r.organisation + ' ' + r.mobile + ' ' + r.email).toLowerCase().indexOf(s) >= 0; });
    el.innerHTML = '<div class="card"><div class="row" style="margin-bottom:10px"><input type="text" id="pSearch" placeholder="Search name, ID, NIC, organisation…" value="' + esc(P.search) + '" style="max-width:340px"><span class="muted grow">' + rows.length + ' of ' + P.rows.length + ' participants</span><button class="btn" data-act="export-participants">⬇ Export Excel</button></div>' +
      '<div class="tw"><table><thead><tr><th>ID</th><th>Name</th><th>NIC</th><th>Mobile</th><th>Email</th><th>Organisation</th><th>Registered</th><th>Status</th><th></th></tr></thead><tbody>' +
      rows.map(function (r) { return '<tr><td><b>' + esc(r.code) + '</b></td><td>' + esc(r.name) + '</td><td>' + esc(r.nic) + '</td><td>' + esc(r.mobile) + '</td><td>' + esc(r.email) + '</td><td>' + esc(r.organisation) + '</td><td>' + fmtDTs(r.registered_at) + '</td><td>' + statusChip(r.status) + (r.score !== null && r.score !== undefined ? ' <b>' + r.score + '</b>' : '') + '</td><td class="row"><button class="btn sm" data-act="p-view" data-id="' + r.id + '">View</button>' + (canWrite() ? '<button class="btn sm" data-act="p-edit" data-id="' + r.id + '">Edit</button><button class="btn sm" data-act="p-pin" data-id="' + r.id + '">Reset PIN</button>' : '') + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
    var inp = document.getElementById('pSearch'); inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
  }
  function participantDetail(id) {
    api('GET', '/participants/' + id).then(function (d) {
      var p = d.participant, a = d.attempt;
      var ov = modal('<h3>' + esc(p.full_name) + ' <span class="muted">· ' + esc(p.code) + '</span></h3><div class="kv"><span>NIC</span><span>' + esc(p.nic) + '</span><span>Mobile</span><span>' + esc(p.mobile) + '</span><span>Email</span><span>' + esc(p.email) + '</span><span>Organisation</span><span>' + esc(p.organisation) + '</span><span>Registered</span><span>' + fmtDTs(p.registered_at) + '</span></div>' +
        (a ? '<h3 class="mt">Attempt</h3><div class="kv"><span>Status</span><span>' + statusChip(a.status) + ' ' + esc(a.reason || '') + '</span><span>Started</span><span>' + fmtDTs(a.started_at) + '</span><span>Submitted</span><span>' + fmtDTs(a.submitted_at) + '</span><span>Score</span><span>' + (a.score == null ? '—' : a.score + ' / ' + a.total + ' (correct ' + a.correct + ', incorrect ' + a.incorrect + ', unanswered ' + a.unanswered + ')') + '</span><span>Time taken</span><span>' + mmss(a.time_taken_ms) + '</span></div>' +
          '<details class="mt"><summary>Answers (' + d.answers.length + ')</summary><div class="tw"><table><thead><tr><th>#</th><th>Question</th><th>Chosen</th><th>Correct</th></tr></thead><tbody>' + d.answers.map(function (x) { return '<tr><td>' + x.n + '</td><td class="q">' + esc(x.text) + '</td><td>' + (x.chosen ? '<span class="' + (x.chosen === x.correct ? 'ok-t' : 'bad-t') + '">' + x.chosen + '</span>' : '<span class="muted">—</span>') + '</td><td>' + x.correct + '</td></tr>'; }).join('') + '</tbody></table></div></details>' : '<p class="muted mt">No attempt yet.</p>') +
        '<details class="mt"><summary>Activity & audit trail (' + d.events.length + ')</summary><div class="tw"><table><tbody>' + d.events.map(function (e) { return '<tr><td>' + fmtDTs(e.at) + '</td><td>' + esc(e.event) + '</td><td class="muted">' + esc(e.detail ? JSON.stringify(e.detail) : '') + '</td><td class="muted">' + esc(e.ip || '') + '</td></tr>'; }).join('') + '</tbody></table></div></details>' +
        '<div class="actions">' + (canWrite() && a && a.status !== 'voided' ? '<button class="btn red" data-act="p-void" data-id="' + p.id + '">Void attempt</button>' : '') + (canWrite() && !a ? '<button class="btn red" data-act="p-del" data-id="' + p.id + '">Delete</button>' : '') + '<button class="btn" data-r="0">Close</button></div>');
      ov.addEventListener('click', function (e) { if (e.target.closest('[data-r]')) ov.close(); });
    }).catch(fail);
  }

  /* ================= LIVE ================= */
  function pLive(el) {
    if (!S.examId) return noExam(el);
    function load() {
      return api('GET', '/exams/' + S.examId + '/live').then(function (d) {
        if (S.page !== 'live') return;
        var skew = d.server_now - Date.now();
        el.innerHTML = '<div class="card"><h2>Currently taking the examination (' + d.active.length + ')</h2>' + (d.active.length ?
          '<div class="tw"><table><thead><tr><th>Connection</th><th>ID</th><th>Name</th><th>Organisation</th><th>Progress</th><th>Time left</th><th>Interruptions</th><th>Tab switches</th><th>Flags</th></tr></thead><tbody>' + d.active.map(function (a) {
            var left = Math.max(0, Math.round((a.deadline_at - (Date.now() + skew)) / 1000)), ev = a.events || {};
            var flags = [ev.session_takeover ? 'session taken over ×' + ev.session_takeover : '', ev.ip_change ? 'IP changed' : '', ev.client_copy_attempt || ev.client_paste_attempt ? 'copy/paste' : ''].filter(Boolean).join(', ');
            return '<tr><td><span class="dot ' + (a.online ? 'on' : 'off') + '"></span>' + (a.online ? 'online' : 'offline') + '</td><td>' + esc(a.code) + '</td><td>' + esc(a.name) + '</td><td>' + esc(a.organisation) + '</td><td><span class="bar"><i style="width:' + (a.total ? Math.round(a.answered / a.total * 100) : 0) + '%"></i></span> ' + a.answered + '/' + a.total + '</td><td class="num">' + mmss(left * 1000) + '</td><td>' + ((ev.connection_interruption || 0) + (ev.client_offline || 0)) + '</td><td>' + (ev.client_focus_lost || 0) + '</td><td>' + esc(flags) + '</td></tr>';
          }).join('') + '</tbody></table></div>' : '<p class="muted">Nobody is taking the examination right now.</p>') + '</div>' +
          '<div class="card"><h2>Recent activity</h2><div class="tw"><table><tbody>' + d.recent.map(function (r) { return '<tr><td>' + fmtDTs(r.at) + '</td><td>' + esc(r.code || '') + ' ' + esc(r.name || '') + '</td><td>' + esc(r.event) + '</td><td class="muted">' + esc(r.detail ? JSON.stringify(r.detail) : '') + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
      });
    }
    return load().then(function () { S.poll = setInterval(function () { load().catch(function () {}); }, 3000); });
  }

  /* ================= LEADERBOARD ================= */
  var LB = { f: { status: '', org: '', min: '', max: '', from: '', to: '', search: '' }, rows: [], cut: 10 };
  function pLeaderboard(el) {
    if (!S.examId) return noExam(el);
    el.innerHTML = '<div class="card"><div class="form" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))"><label>Status<select id="l_status"><option value="">All</option><option value="submitted">Completed</option><option value="in_progress">In progress</option><option value="not_started">Not started</option></select></label>' +
      '<label>Organisation<input type="text" id="l_org"></label><label>Score from<input type="number" id="l_min"></label><label>Score to<input type="number" id="l_max"></label><label>Submitted from<input type="datetime-local" id="l_from"></label><label>Submitted to<input type="datetime-local" id="l_to"></label><label>Search<input type="text" id="l_search" placeholder="name or ID"></label></div>' +
      '<div class="row mt"><button class="btn primary" data-act="lb-load">Apply filters</button><button class="btn" data-act="lb-reset">Reset</button><span class="grow"></span>' + (canWrite() ? '<button class="btn gold" data-act="lb-rescore">⟳ Generate rankings</button>' : '') + '<button class="btn" data-act="lb-export">⬇ Export results to Excel</button>' + (canWrite() ? '<button class="btn" data-act="lb-public">Toggle public results</button>' : '') + '</div></div><div class="card" id="lbBody"></div>';
    Object.keys(LB.f).forEach(function (k) { var i = document.getElementById('l_' + k); if (i) i.value = k === 'from' || k === 'to' ? toInput(LB.f[k]) : LB.f[k]; });
    return loadLB();
  }
  function loadLB() {
    var f = LB.f, q = '?status=' + encodeURIComponent(f.status) + '&org=' + encodeURIComponent(f.org) + '&min=' + f.min + '&max=' + f.max + '&from=' + (f.from || '') + '&to=' + (f.to || '') + '&search=' + encodeURIComponent(f.search);
    return api('GET', '/exams/' + S.examId + '/leaderboard' + q).then(function (d) {
      LB.rows = d.rows; LB.cut = d.finalists_count; LB.exam = d.exam;
      var host = document.getElementById('lbBody'); if (!host) return;
      host.innerHTML = '<div class="row" style="margin-bottom:8px"><b>' + d.rows.length + '</b><span class="muted">of ' + d.total + ' participants · ranking: highest score first, then fastest time, then earliest submission · top ' + d.finalists_count + ' highlighted · public results ' + (d.exam.public_results ? '<b class="ok-t">ON</b>' : 'OFF') + '</span></div>' +
        '<div class="tw"><table><thead><tr><th>Rank</th><th>Participant ID</th><th>Participant name</th><th>Organisation</th><th class="num">Score</th><th class="num">Correct</th><th class="num">Incorrect</th><th class="num">Unanswered</th><th class="num">Time taken</th><th>Submission status</th></tr></thead><tbody>' +
        d.rows.map(function (r) { return '<tr class="' + (r.rank && r.rank <= d.finalists_count ? 'top10' : '') + '"><td><b>' + (r.rank || '—') + '</b></td><td>' + esc(r.code) + '</td><td>' + esc(r.name) + '</td><td>' + esc(r.organisation) + '</td><td class="num"><b>' + (r.score == null ? '—' : r.score) + '</b></td><td class="num">' + (r.correct == null ? '—' : r.correct) + '</td><td class="num">' + (r.incorrect == null ? '—' : r.incorrect) + '</td><td class="num">' + (r.unanswered == null ? '—' : r.unanswered) + '</td><td class="num">' + mmss(r.time_taken_ms) + '</td><td>' + statusChip(r.status) + (r.reason && r.reason !== 'manual' ? ' <span class="muted">(' + esc(r.reason) + ')</span>' : '') + '</td></tr>'; }).join('') + '</tbody></table></div>';
    });
  }

  /* ================= FINALISTS ================= */
  var F = { data: null, checked: {} };
  function pFinalists(el) {
    if (!S.examId) return noExam(el);
    return api('GET', '/exams/' + S.examId + '/finalists').then(function (d) {
      F.data = d;
      var hasApproved = d.approved_count > 0;
      if (!F.init || F.init !== S.examId) { F.checked = {}; d.candidates.forEach(function (c) { if (hasApproved ? c.fstatus === 'approved' : c.rank <= d.cutoff) F.checked[c.code] = true; }); F.init = S.examId; }
      var n = Object.keys(F.checked).filter(function (k) { return F.checked[k]; }).length;
      el.innerHTML = '<div class="card"><h2>Top ' + d.cutoff + ' finalists — ' + esc(d.exam.title) + '</h2><p class="muted">The system identifies the top ' + d.cutoff + ' (score first, then time, then submission order). Tick the participants to approve — you can replace a withdrawn finalist with a reserve. ' + (hasApproved ? '<b class="ok-t">' + d.approved_count + ' approved.</b>' : '<b>None approved yet.</b>') + '</p>' +
        (n !== d.cutoff ? '<div class="alert warn">' + n + ' selected (the target is ' + d.cutoff + ').</div>' : '') +
        '<div class="tw"><table><thead><tr><th></th><th>Rank</th><th>ID</th><th>Name</th><th>Organisation</th><th>Mobile</th><th>Email</th><th class="num">Score</th><th class="num">Time</th><th>Selection</th><th>Team</th></tr></thead><tbody>' +
        d.candidates.map(function (c) { return '<tr class="' + (c.rank <= d.cutoff ? 'top10' : '') + '"><td><input type="checkbox" data-fin="' + esc(c.code) + '"' + (F.checked[c.code] ? ' checked' : '') + (canWrite() ? '' : ' disabled') + '></td><td><b>' + c.rank + '</b></td><td>' + esc(c.code) + '</td><td>' + esc(c.name) + '</td><td>' + esc(c.organisation) + '</td><td>' + esc(c.mobile) + '</td><td>' + esc(c.email) + '</td><td class="num"><b>' + c.score + '</b> / ' + c.total + '</td><td class="num">' + mmss(c.time_taken_ms) + '</td><td>' + (c.fstatus === 'approved' ? chip('Approved', 'ok') : (c.rank <= d.cutoff ? chip('Qualifying', 'warn') : chip('Reserve'))) + '</td><td>' + (c.fstatus === 'approved' && canWrite() ? '<input type="text" class="cell" style="width:100px" data-team="' + esc(c.code) + '" value="' + esc(c.team || '') + '">' : esc(c.team || '')) + '</td></tr>'; }).join('') + '</tbody></table></div>' +
        (canWrite() ? '<div class="row mt"><button class="btn gold" data-act="fin-approve">✓ Approve selected finalists</button><button class="btn" data-act="fin-teams-auto">Auto-assign teams</button><button class="btn" data-act="fin-teams-save">Save team names</button><button class="btn" data-act="fin-teams-clear">Clear teams</button></div>' : '') +
        '<div class="row mt"><button class="btn" data-act="fin-export"' + (hasApproved ? '' : ' disabled') + '>⬇ Export finalists to Excel</button>' + (canWrite() ? '<button class="btn primary" data-act="fin-transfer"' + (hasApproved ? '' : ' disabled') + '>▶ Transfer to physical quiz</button>' : '') + '<a class="btn" href="/index.html" target="_blank" rel="noopener">Open physical quiz module</a></div></div>';
    });
  }

  /* ================= AUDIT ================= */
  function pAudit(el) {
    var EV = ['registration', 'login', 'login_failed', 'login_locked', 'exam_start', 'exam_submit', 'exam_auto_submit', 'connection_interruption', 'client_offline', 'client_focus_lost', 'session_takeover', 'ip_change', 'pin_recovered', 'participant_pin_reset', 'attempt_voided', 'finalists_approved', 'finalists_transferred', 'rankings_generated', 'admin_login', 'admin_login_failed', 'exam_exam_start', 'exam_exam_close', 'bank_import', 'exam_questions_set'];
    el.innerHTML = '<div class="card"><div class="row" style="margin-bottom:10px"><select id="a_ev" style="width:240px"><option value="">All events</option>' + EV.map(function (e) { return '<option>' + e + '</option>'; }).join('') + '</select><input type="text" id="a_code" placeholder="Participant ID / admin username" style="width:240px"><label class="muted"><input type="checkbox" id="a_all"> all competitions</label><button class="btn primary" data-act="audit-load">Load</button></div><div id="auditBody"></div></div>';
    return loadAudit();
  }
  function loadAudit() {
    var q = '?limit=400&event=' + encodeURIComponent((document.getElementById('a_ev') || {}).value || '') + '&code=' + encodeURIComponent((document.getElementById('a_code') || {}).value || '') + ((document.getElementById('a_all') || {}).checked ? '' : '&exam=' + S.examId);
    return api('GET', '/audit' + q).then(function (d) {
      document.getElementById('auditBody').innerHTML = '<div class="tw"><table><thead><tr><th>Time</th><th>Who</th><th>Event</th><th>Details</th><th>IP</th></tr></thead><tbody>' + d.rows.map(function (r) { return '<tr><td>' + fmtDTs(r.at) + '</td><td>' + esc(r.code || r.actor_id || r.actor_type) + '</td><td>' + esc(r.event) + '</td><td class="muted">' + esc(r.detail ? JSON.stringify(r.detail) : '') + '</td><td class="muted">' + esc(r.ip || '') + '</td></tr>'; }).join('') + '</tbody></table></div>';
    });
  }

  /* ================= USERS ================= */
  function pUsers(el) {
    return api('GET', '/users').then(function (d) {
      el.innerHTML = '<div class="card"><div class="row"><h2 class="grow" style="margin:0">Administrator accounts</h2><button class="btn primary" data-act="user-new">+ New user</button></div><p class="muted">Roles: <b>viewer</b> — read-only; <b>admin</b> — manage examinations, questions, participants, finalists; <b>superadmin</b> — also manages users and can delete examinations.</p>' +
        '<div class="tw"><table><thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Status</th><th>Last login</th><th></th></tr></thead><tbody>' + d.users.map(function (u) { return '<tr><td>' + esc(u.username) + '</td><td>' + esc(u.name) + '</td><td>' + chip(u.role, u.role === 'superadmin' ? 'warn' : u.role === 'admin' ? 'info' : '') + '</td><td>' + (u.active ? chip('Active', 'ok') : chip('Disabled', 'bad')) + '</td><td>' + fmtDTs(u.last_login) + '</td><td><button class="btn sm" data-act="user-edit" data-id="' + u.id + '" data-u=\'' + esc(JSON.stringify(u)) + '\'>Edit</button></td></tr>'; }).join('') + '</tbody></table></div></div>';
    });
  }
  function userForm(u) {
    var n = !u; u = u || { username: '', name: '', role: 'admin', active: 1 };
    var ov = modal('<h3>' + (n ? 'New user' : 'Edit ' + esc(u.username)) + '</h3><div id="uerr"></div><div class="form">' + (n ? '<label>Username<input type="text" id="u_un"></label>' : '') + '<label>Full name<input type="text" id="u_name" value="' + esc(u.name) + '"></label>' +
      '<label>Role<select id="u_role">' + ['viewer', 'admin', 'superadmin'].map(function (r) { return '<option' + (u.role === r ? ' selected' : '') + '>' + r + '</option>'; }).join('') + '</select></label><label>' + (n ? 'Password (min 10 characters)' : 'New password (leave empty to keep)') + '<input type="password" id="u_pw" autocomplete="new-password"></label>' +
      (n ? '' : '<label class="chk"><input type="checkbox" id="u_act"' + (u.active ? ' checked' : '') + '> Account active</label>') + '</div><div class="actions"><button class="btn" data-r="0">Cancel</button><button class="btn primary" data-r="1">Save</button></div>', 'sm');
    ov.sticky = true;
    ov.addEventListener('click', function (e) {
      var b = e.target.closest('[data-r]'); if (!b) return; if (b.getAttribute('data-r') === '0') return ov.close();
      var body = { name: document.getElementById('u_name').value, role: document.getElementById('u_role').value, password: document.getElementById('u_pw').value };
      var p;
      if (n) { body.username = document.getElementById('u_un').value; p = api('POST', '/users', body); }
      else { body.active = document.getElementById('u_act').checked; if (!body.password) delete body.password; p = api('PATCH', '/users/' + u.id, body); }
      p.then(function () { ov.close(); toast('Saved'); route(); }).catch(function (err) { document.getElementById('uerr').innerHTML = '<div class="alert err">' + esc(err.message) + '</div>'; });
    });
  }

  /* ================= EVENT DELEGATION ================= */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]'); if (!t) return;
    var a = t.getAttribute('data-act'), id = t.getAttribute('data-id');
    if (t.tagName === 'A' && a) e.preventDefault();
    var go = function (p) { return p.catch(fail); };
    switch (a) {
      case 'logout': return go(api('POST', '/logout', {}).then(function () { showLogin(); }));
      case 'chgpw': return changePw();
      case 'new-exam': return examForm(null);
      case 'edit-exam': return examForm(S.exams.find(function (x) { return x.id === id; }));
      case 'select-exam': S.examId = id; localStorage.setItem('qz.admin.exam', id); location.hash = '#/dashboard'; return shell(), route();
      case 'copy-link': { var i = document.getElementById('shareIn'); i.select(); (navigator.clipboard ? navigator.clipboard.writeText(i.value) : Promise.reject()).then(function () { toast('Link copied'); }, function () { document.execCommand('copy'); toast('Link copied'); }); return; }
      case 'exam-action': {
        var act = t.getAttribute('data-a');
        var msgs = { exam_start: ['Start the examination now?', 'Participants will be able to begin immediately.', 'Start'], exam_close: ['Close the examination?', 'All attempts in progress are submitted automatically with the answers saved so far, and nobody can start afterwards.', 'Close examination'], registration_close: ['Deactivate registration?', 'New participants will not be able to register.', 'Deactivate'] };
        var m = msgs[act]; var run = function () { return go(api('POST', '/exams/' + S.examId + '/action', { action: act }).then(function (d) { toast(d.auto_submitted ? 'Closed. ' + d.auto_submitted + ' attempt(s) auto-submitted.' : 'Done'); return reloadExams(); })); };
        if (m) return confirmBox(m[0], m[1], m[2], act === 'exam_close').then(function (ok) { if (ok) run(); });
        return run();
      }
      case 'template': return QZExcel.downloadTemplate();
      case 'stg-del': S.q.staging.rows = S.q.staging.rows.filter(function (r) { return r.id !== +id; }); return refreshStaging();
      case 'stg-cancel': S.q.staging = null; return refreshStaging();
      case 'stg-publish': {
        var st = S.q.staging, rows = st.rows.map(function (r) { return { round: normRound(r.round), qnum: parseInt(r.num, 10), text: r.q, a: r.a, b: r.b, c: r.c, d: r.d, correct: r.ans }; });
        return go(api('POST', '/bank/import', { rows: rows, batch: document.getElementById('batchName').value }).then(function (d) { S.q.staging = null; toast(d.imported + ' questions published to the bank'); return reloadExams(); }));
      }
      case 'bank-filter': S.q.filter = { round: document.getElementById('fRound').value, batch: document.getElementById('fBatch').value, q: document.getElementById('fText').value }; return route();
      case 'bank-assign': {
        var ids = selectedIds(), mode = t.getAttribute('data-m');
        if (!ids.length) return toast('Tick the questions first', true);
        return go(api('PUT', '/exams/' + S.examId + '/questions', { ids: ids, mode: mode }).then(function (d) { toast('Examination now has ' + d.count + ' assigned questions'); S.q.sel = {}; return reloadExams(); }));
      }
      case 'bank-delete': {
        var del = selectedIds(); if (!del.length) return toast('Tick the questions first', true);
        return confirmBox('Delete ' + del.length + ' question(s)?', 'They are removed from the bank and from any examination that uses them (questions already used in attempted examinations are kept).', 'Delete', true).then(function (ok) { if (ok) go(api('POST', '/bank/delete', { ids: del }).then(function (d) { toast(d.deleted + ' deleted' + (d.skipped ? ', ' + d.skipped + ' locked' : '')); S.q.sel = {}; return reloadExams(); })); });
      }
      case 'bank-physical': {
        var sel = selectedIds(); var list = S.q.bank.questions.filter(function (q) { return sel.length ? sel.indexOf(q.id) >= 0 : q.in_exam; });
        if (!list.length) return toast('Tick questions to export', true);
        var rows2 = list.map(function (q) { return { round: q.round, num: String(q.qnum), q: q.text, a: q.a, b: q.b, c: q.c, d: q.d, ans: q.correct }; });
        var v = QZExcel.validate(rows2.map(function (r, i) { r.id = i + 1; return r; }));
        var aoa = QZExcel.rowsToAoa(rows2, {}); var ws = XLSX.utils.aoa_to_sheet(aoa), wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Questions'); XLSX.writeFile(wb, 'physical-quiz-questions.xlsx');
        return toast(v.errors.length ? 'Exported, but the physical quiz needs Round 1–5 with question numbers 1–10: ' + v.errors[0].msg : 'Exported in the physical-quiz format. Upload it in the big-screen module.', !!v.errors.length);
      }
      case 'bank-edit': return editQuestion(id);
      case 'export-participants': return exportXlsx('participants.xlsx', 'Participants', ['Participant ID', 'Name', 'NIC', 'Mobile', 'Email', 'Organisation', 'Registered', 'Status', 'Score'], P.rows.map(function (r) { return [r.code, r.name, r.nic, r.mobile, r.email, r.organisation, fmtDTs(r.registered_at), r.status, r.score]; }));
      case 'p-view': return participantDetail(id);
      case 'p-edit': return editParticipant(id);
      case 'p-pin': return confirmBox('Reset PIN?', 'A new PIN is generated and the participant is signed out. Give the new PIN to the participant only.', 'Reset PIN').then(function (ok) { if (ok) go(api('POST', '/participants/' + id + '/reset-pin', {}).then(function (d) { var ov = modal('<h3>New PIN</h3><p>Participant ID <b>' + esc(d.participant_id) + '</b></p><div class="bigcode">' + esc(d.pin) + '</div><div class="actions"><button class="btn primary" data-r="0">Done</button></div>', 'sm'); ov.addEventListener('click', function (ev) { if (ev.target.closest('[data-r]')) ov.close(); }); })); });
      case 'p-void': return voidAttempt(id);
      case 'p-del': return confirmBox('Delete participant?', 'Removes the registration permanently.', 'Delete', true).then(function (ok) { if (ok) go(api('DELETE', '/participants/' + id).then(function () { document.querySelectorAll('.overlay').forEach(function (o) { o.remove(); }); toast('Deleted'); route(); })); });
      case 'lb-load': readLBFilters(); return go(loadLB());
      case 'lb-reset': LB.f = { status: '', org: '', min: '', max: '', from: '', to: '', search: '' }; return route();
      case 'lb-rescore': return go(api('POST', '/exams/' + S.examId + '/rescore', {}).then(function (d) { toast('Rankings generated from ' + d.attempts + ' submitted attempts (' + d.changed + ' scores changed)'); return loadLB(); }));
      case 'lb-export': return exportXlsx('results-' + slug() + '.xlsx', 'Results', ['Rank', 'Participant ID', 'Name', 'Organisation', 'Score', 'Total questions', 'Correct', 'Incorrect', 'Unanswered', 'Percentage', 'Time taken (mm:ss)', 'Submitted at', 'Submission status', 'Top finalist'], LB.rows.map(function (r) { return [r.rank, r.code, r.name, r.organisation, r.score, r.total, r.correct, r.incorrect, r.unanswered, r.percentage, mmss(r.time_taken_ms), r.submitted_at ? fmtDTs(r.submitted_at) : '', r.status + (r.reason && r.reason !== 'manual' ? ' (' + r.reason + ')' : ''), r.rank && r.rank <= LB.cut ? 'Yes' : '']; }));
      case 'lb-public': return go(api('PATCH', '/exams/' + S.examId, { public_results: LB.exam.public_results ? 0 : 1, title: LB.exam.title }).then(function () { toast('Public results ' + (LB.exam.public_results ? 'disabled' : 'enabled')); return reloadExams(); }));
      case 'fin-approve': {
        var codes = Object.keys(F.checked).filter(function (k) { return F.checked[k]; });
        if (!codes.length) return toast('Select at least one participant', true);
        return confirmBox('Approve ' + codes.length + ' finalists?', 'Their rank, score and time are recorded as the final qualifying result.', 'Approve').then(function (ok) { if (ok) go(api('PUT', '/exams/' + S.examId + '/finalists', { codes: codes }).then(function (d) { toast(d.approved + ' finalists approved'); return route(); })); });
      }
      case 'fin-teams-auto': return teamPrompt();
      case 'fin-teams-clear': return go(api('POST', '/exams/' + S.examId + '/finalists/teams', { mode: 'clear' }).then(function () { toast('Teams cleared'); return route(); }));
      case 'fin-teams-save': { var as = {}; Array.prototype.forEach.call(document.querySelectorAll('[data-team]'), function (i) { as[i.getAttribute('data-team')] = i.value; }); return go(api('POST', '/exams/' + S.examId + '/finalists/teams', { assignments: as }).then(function () { toast('Teams saved'); return route(); })); }
      case 'fin-export': return exportXlsx('finalists-' + slug() + '.xlsx', 'Finalists', ['No', 'Participant ID', 'Name', 'Organisation', 'Mobile', 'Email', 'Qualifying score', 'Out of', 'Time taken (mm:ss)', 'Final rank', 'Team', 'Selection status'], F.data.candidates.filter(function (c) { return c.fstatus === 'approved'; }).map(function (c, i) { return [i + 1, c.code, c.name, c.organisation, c.mobile, c.email, c.score, c.total, mmss(c.time_taken_ms), c.rank, c.team || '', 'Selected']; }));
      case 'fin-transfer': return confirmBox('Transfer finalists to the physical quiz?', 'This records the transfer and downloads a finalists file. In the big-screen module open the <b>Finalists</b> tab and use “Load from server” (when running from this server) or “Import file”.', 'Transfer').then(function (ok) { if (ok) go(api('POST', '/exams/' + S.examId + '/finalists/transfer', {}).then(function (p) { download('finalists-' + slug() + '.json', JSON.stringify(p, null, 2)); toast(p.finalists.length + ' finalists transferred'); })); });
      case 'audit-load': return go(loadAudit());
      case 'user-new': return userForm(null);
      case 'user-edit': return userForm(JSON.parse(t.getAttribute('data-u')));
    }
  });
  function readLBFilters() { var g = function (k) { return document.getElementById('l_' + k).value; }; LB.f = { status: g('status'), org: g('org'), min: g('min'), max: g('max'), from: fromInput(g('from')) || '', to: fromInput(g('to')) || '', search: g('search') }; }
  function refreshStaging() { var h = document.getElementById('stgHost'); if (h) h.innerHTML = stagingHtml(); }

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'pSearch') { P.search = t.value; drawParticipants(); }
    else if (t.classList && t.classList.contains('cell') && t.getAttribute('data-f') && S.q.staging) {
      var row = S.q.staging.rows.find(function (r) { return r.id === +t.getAttribute('data-id'); }); if (!row) return; row[t.getAttribute('data-f')] = t.value;
      var v = validateBank(S.q.staging.rows); S.q.staging.v = v;
      // update only the markers (keep focus)
      Array.prototype.forEach.call(document.querySelectorAll('#stgBody input'), function (i) { var r = S.q.staging.rows.find(function (x) { return x.id === +i.getAttribute('data-id'); }); var bad = r && r._err[i.getAttribute('data-f')]; i.classList.toggle('bad', !!bad); i.title = bad || ''; });
      var btn = document.querySelector('[data-act="stg-publish"]'); if (btn) btn.disabled = v.errs.length > 0;
    }
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'bankFile' && t.files[0]) {
      var file = t.files[0];
      QZExcel.parseFile(file).then(function (res) {
        S.q.staging = { rows: res.rows, source: file.name, batch: file.name.replace(/\.[^.]+$/, '') + ' ' + new Date().toISOString().slice(0, 10) };
        refreshStaging(); var c = document.getElementById('stg'); c && c.scrollIntoView({ behavior: 'smooth' });
      }).catch(function (err) { toast(err.message, true); });
      t.value = '';
    } else if (t.hasAttribute && t.hasAttribute('data-sel')) S.q.sel[t.getAttribute('data-sel')] = t.checked;
    else if (t.id === 'selAll') { Array.prototype.forEach.call(document.querySelectorAll('[data-sel]'), function (i) { i.checked = t.checked; S.q.sel[i.getAttribute('data-sel')] = t.checked; }); }
    else if (t.hasAttribute && t.hasAttribute('data-fin')) F.checked[t.getAttribute('data-fin')] = t.checked;
  });

  /* ---------- modals ---------- */
  function changePw() {
    var ov = modal('<h3>Change password</h3><div id="perr"></div><div class="form" style="grid-template-columns:1fr"><label>Current password<input type="password" id="pw0" autocomplete="current-password"></label><label>New password (min 10 characters)<input type="password" id="pw1" autocomplete="new-password"></label></div><div class="actions"><button class="btn" data-r="0">Cancel</button><button class="btn primary" data-r="1">Change</button></div>', 'sm');
    ov.sticky = true;
    ov.addEventListener('click', function (e) { var b = e.target.closest('[data-r]'); if (!b) return; if (b.getAttribute('data-r') === '0') return ov.close(); api('POST', '/change-password', { current: document.getElementById('pw0').value, next: document.getElementById('pw1').value }).then(function () { ov.close(); toast('Password changed'); }).catch(function (err) { document.getElementById('perr').innerHTML = '<div class="alert err">' + esc(err.message) + '</div>'; }); });
  }
  function editQuestion(id) {
    var q = S.q.bank.questions.find(function (x) { return x.id === id; });
    var ov = modal('<h3>Edit question</h3><div id="qerr"></div><div class="form"><label class="wide">Question<textarea id="e_q">' + esc(q.text) + '</textarea></label>' + ['a', 'b', 'c', 'd'].map(function (k) { return '<label>Option ' + k.toUpperCase() + '<input type="text" id="e_' + k + '" value="' + esc(q[k]) + '"></label>'; }).join('') + '<label>Correct answer<select id="e_correct">' + 'ABCD'.split('').map(function (l) { return '<option' + (q.correct === l ? ' selected' : '') + '>' + l + '</option>'; }).join('') + '</select></label></div><div class="actions"><button class="btn" data-r="0">Cancel</button><button class="btn primary" data-r="1">Save</button></div>');
    ov.sticky = true;
    ov.addEventListener('click', function (e) {
      var b = e.target.closest('[data-r]'); if (!b) return; if (b.getAttribute('data-r') === '0') return ov.close();
      var v = function (i) { return document.getElementById(i).value; };
      api('PATCH', '/bank/' + id, { text: v('e_q'), a: v('e_a'), b: v('e_b'), c: v('e_c'), d: v('e_d'), correct: v('e_correct') }).then(function () { ov.close(); toast('Saved'); route(); }).catch(function (err) { document.getElementById('qerr').innerHTML = '<div class="alert err">' + esc(err.message) + '</div>'; });
    });
  }
  function editParticipant(id) {
    var p = P.rows.find(function (x) { return x.id === id; });
    var ov = modal('<h3>Edit participant ' + esc(p.code) + '</h3><div id="perr"></div><div class="form"><label>Full name<input type="text" id="pe_n" value="' + esc(p.name) + '"></label><label>NIC<input type="text" id="pe_nic" value="' + esc(p.nic) + '"></label><label>Mobile<input type="text" id="pe_m" value="' + esc(p.mobile) + '"></label><label>Email<input type="text" id="pe_e" value="' + esc(p.email) + '"></label><label>Organisation<input type="text" id="pe_o" value="' + esc(p.organisation) + '"></label></div><div class="actions"><button class="btn" data-r="0">Cancel</button><button class="btn primary" data-r="1">Save</button></div>', 'sm');
    ov.sticky = true;
    ov.addEventListener('click', function (e) { var b = e.target.closest('[data-r]'); if (!b) return; if (b.getAttribute('data-r') === '0') return ov.close(); var v = function (i) { return document.getElementById(i).value; };
      api('PATCH', '/participants/' + id, { full_name: v('pe_n'), nic: v('pe_nic'), mobile: v('pe_m'), email: v('pe_e'), organisation: v('pe_o') }).then(function () { ov.close(); toast('Saved'); route(); }).catch(function (err) { document.getElementById('perr').innerHTML = '<div class="alert err">' + esc(err.message) + '</div>'; }); });
  }
  function voidAttempt(id) {
    var ov = modal('<h3>Void this attempt?</h3><p>The attempt is cancelled and the participant may take the examination again (use only after a verified technical failure). This is recorded in the audit log.</p><label class="muted">Reason<input type="text" id="vr" style="margin-top:4px"></label><div class="actions"><button class="btn" data-r="0">Cancel</button><button class="btn red" data-r="1">Void attempt</button></div>', 'sm');
    ov.addEventListener('click', function (e) { var b = e.target.closest('[data-r]'); if (!b) return; if (b.getAttribute('data-r') === '0') return ov.close(); api('POST', '/participants/' + id + '/void-attempt', { reason: document.getElementById('vr').value }).then(function () { document.querySelectorAll('.overlay').forEach(function (o) { o.remove(); }); toast('Attempt voided'); route(); }).catch(fail); });
  }
  function teamPrompt() {
    var ov = modal('<h3>Auto-assign teams</h3><p class="muted">Finalists are spread across teams by rank (snake order) so the teams are balanced.</p><label class="muted">Team size<input type="number" id="ts" value="2" min="1" max="50"></label><div class="actions"><button class="btn" data-r="0">Cancel</button><button class="btn primary" data-r="1">Assign</button></div>', 'sm');
    ov.addEventListener('click', function (e) { var b = e.target.closest('[data-r]'); if (!b) return; if (b.getAttribute('data-r') === '0') return ov.close(); api('POST', '/exams/' + S.examId + '/finalists/teams', { mode: 'auto', team_size: document.getElementById('ts').value }).then(function () { ov.close(); toast('Teams assigned'); route(); }).catch(fail); });
  }

  boot();
})();
