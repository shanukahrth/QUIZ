/* Participant portal: landing, registration, login, examination (server-timed, auto-saved), result. */
(function () {
  'use strict';
  var app = document.getElementById('app');
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var S = { offset: 0, slug: null, exam: null };
  var X = null; // live examination state
  var tzName = (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return ''; } })();

  /* ---------- helpers ---------- */
  function fmt(ms) { return ms ? new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—'; }
  function dur(ms) { var s = Math.round(ms / 1000), m = Math.floor(s / 60); return m + 'm ' + String(s % 60).padStart(2, '0') + 's'; }
  function toast(msg) { var t = document.getElementById('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, 3500); }
  function tokenKey(slug) { return 'qzp:' + slug; }
  function getToken() { try { return localStorage.getItem(tokenKey(S.slug)); } catch (e) { return null; } }
  function setToken(t) { try { if (t) localStorage.setItem(tokenKey(S.slug), t); else localStorage.removeItem(tokenKey(S.slug)); } catch (e) {} }
  function now() { return Date.now() + S.offset; }

  function api(method, url, body, auth) {
    var t0 = Date.now();
    var headers = { 'Content-Type': 'application/json' };
    if (auth) { var tk = getToken(); if (tk) headers.Authorization = 'Bearer ' + tk; }
    return fetch(url, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' }).then(function (r) {
      var t1 = Date.now();
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (d && d.server_now) S.offset = d.server_now - Math.round((t0 + t1) / 2);
        return { ok: r.ok, status: r.status, data: d };
      });
    });
  }

  /* ---------- router ---------- */
  function parse() {
    var p = location.pathname.replace(/\/+$/, '') || '/';
    var m = /^\/e\/([^/]+)(?:\/([a-z]+))?$/.exec(p);
    if (m) return { view: m[2] || 'landing', slug: decodeURIComponent(m[1]) };
    return { view: 'home' };
  }
  function go(path, replace) { if (replace) history.replaceState(null, '', path); else history.pushState(null, '', path); route(); }
  window.addEventListener('popstate', function () { if (X && X.active) { history.pushState(null, '', location.pathname); return; } route(); });
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-link]');
    if (a) { e.preventDefault(); if (X && X.active) return; go(a.getAttribute('href')); }
  });

  function route() {
    stopExam();
    var r = parse();
    S.slug = r.slug || null;
    window.scrollTo(0, 0);
    if (r.view === 'home') return viewHome();
    if (r.view === 'landing') return viewLanding();
    if (r.view === 'register') return viewRegister();
    if (r.view === 'login') return viewLogin();
    if (r.view === 'recover') return viewRecover();
    if (r.view === 'exam') return viewExamGate();
    if (r.view === 'results') return viewResults();
    viewHome();
  }

  /* ---------- home ---------- */
  function viewHome() {
    api('GET', '/api/p/exams').then(function (r) {
      var list = (r.data && r.data.exams) || [];
      if (list.length === 1) return go('/e/' + list[0].slug, true);
      app.innerHTML = '<div class="hero"><div class="wrap"><div class="eyebrow">Online qualifying quiz</div><h1>Competitions</h1><p>Choose a competition to register or take the examination.</p></div></div>' +
        '<div class="main">' + (list.length ? list.map(function (x) { return '<div class="card"><h2>' + esc(x.title) + '</h2><p class="muted">' + esc(x.description || '') + '</p><a class="btn primary" data-link href="/e/' + esc(x.slug) + '">View competition</a></div>'; }).join('') : '<div class="card center"><h2>No competitions available</h2><p class="muted">Please check back later or use the link shared by the organiser.</p></div>') + '</div>';
    }).catch(function () { app.innerHTML = '<div class="main"><div class="card center">Unable to reach the server. Please check your connection and reload.</div></div>'; });
  }

  /* ---------- landing ---------- */
  function loadExam(slug) { return api('GET', '/api/p/exams/' + encodeURIComponent(slug)).then(function (r) { if (!r.ok) throw new Error(r.data.error || 'Not found'); S.exam = r.data.exam; return S.exam; }); }
  function notFound(msg) { app.innerHTML = '<div class="main" style="margin-top:40px"><div class="card center"><h2>' + esc(msg || 'Competition not found') + '</h2><a class="btn" data-link href="/">Back</a></div></div>'; }

  function viewLanding() {
    loadExam(S.slug).then(function (ex) {
      var reg = ex.registration, st = ex.exam;
      var regMsg = { open: 'Registration is open', inactive: 'Registration is not open yet', not_yet: 'Registration opens ' + fmt(ex.reg_open_at), closed: 'Registration is closed', full: 'Registration is full' }[reg];
      var badge = reg === 'open' ? 'open' : (reg === 'not_yet' || reg === 'inactive' ? 'wait' : 'closed');
      var examTxt = st === 'open' ? 'Open now' : (st === 'closed' ? 'Closed' : (ex.exam_open_at ? fmt(ex.exam_open_at) : 'To be announced'));
      app.innerHTML =
        '<div class="hero"><div class="wrap"><div class="eyebrow">Online qualifying examination</div><h1>' + esc(ex.title) + '</h1>' +
        (ex.description ? '<p>' + esc(ex.description) + '</p>' : '') + '<span class="badge ' + badge + '">' + esc(regMsg) + '</span></div></div>' +
        '<div class="main"><div class="card"><div class="grid4">' +
        '<div class="fact"><span>Registration closes</span><b>' + (ex.reg_close_at ? esc(fmt(ex.reg_close_at)) : 'To be announced') + '</b></div>' +
        '<div class="fact"><span>Examination date &amp; time</span><b>' + esc(examTxt) + '</b>' + (ex.exam_close_at ? '<small class="muted">until ' + esc(fmt(ex.exam_close_at)) + '</small>' : '') + '</div>' +
        '<div class="fact"><span>Duration</span><b>' + esc(ex.duration_min) + ' minutes</b></div>' +
        '<div class="fact"><span>Questions</span><b>' + esc(ex.question_count) + ' (multiple choice)</b></div></div>' +
        (tzName ? '<p class="muted small" style="margin:12px 0 0">Times are shown in your local time zone (' + esc(tzName) + ').</p>' : '') + '</div>' +
        '<div class="card"><h2>Instructions</h2><div class="instr">' + esc(ex.instructions || defaultInstructions(ex)) + '</div></div>' +
        '<div class="card center"><div class="row" style="justify-content:center">' +
        '<a class="btn primary lg' + '" data-link href="/e/' + esc(S.slug) + '/register"' + (reg === 'open' ? '' : ' style="pointer-events:none;opacity:.45" aria-disabled="true" tabindex="-1"') + '>REGISTER NOW</a>' +
        '<a class="btn ghost" data-link href="/e/' + esc(S.slug) + '/login">Already registered? Sign in / take the exam</a></div>' +
        (ex.seats_left !== null && reg === 'open' ? '<p class="muted small">' + ex.seats_left + ' places remaining</p>' : '') +
        (ex.public_results ? '<p><a data-link href="/e/' + esc(S.slug) + '/results">View results</a></p>' : '') + '</div></div>';
    }).catch(function () { notFound(); });
  }
  function defaultInstructions(ex) {
    return '• You may take this examination once only.\n• You will have ' + ex.duration_min + ' minutes. The timer runs on our server and keeps running if you disconnect or refresh.\n• Each question has four options and one correct answer. You can change answers and move between questions before you submit.\n• Your answers are saved automatically each time you choose one.\n• Switching tabs or windows is recorded. Do not seek help from others or use unauthorised resources.\n• The examination is submitted automatically when the time is over.';
  }

  /* ---------- registration ---------- */
  function fieldHtml(id, label, type, hint, ph) {
    return '<div class="field" id="f_' + id + '"><label for="' + id + '">' + label + '</label><input id="' + id + '" name="' + id + '" type="' + type + '" placeholder="' + esc(ph || '') + '" autocomplete="off">' + (hint ? '<div class="hint">' + hint + '</div>' : '') + '<div class="msg"></div></div>';
  }
  function viewRegister() {
    loadExam(S.slug).then(function (ex) {
      if (ex.registration !== 'open') {
        app.innerHTML = '<div class="main" style="margin-top:30px"><div class="card center"><h2>Registration is not available</h2><p class="muted">' + esc({ inactive: 'Registration is not open yet.', not_yet: 'Registration opens ' + fmt(ex.reg_open_at), closed: 'Registration has closed.', full: 'The maximum number of participants has been reached.' }[ex.registration] || '') + '</p><a class="btn" data-link href="/e/' + esc(S.slug) + '">Back</a></div></div>';
        return;
      }
      app.innerHTML = '<div class="topbar"><div class="wrap"><b>' + esc(ex.title) + '</b><a data-link href="/e/' + esc(S.slug) + '">← Back</a></div></div>' +
        '<div class="main" style="margin-top:20px"><div class="card"><h2>Register</h2><div id="formErr"></div><form class="form" id="regForm" novalidate>' +
        fieldHtml('full_name', 'Full name', 'text', '', 'As on your NIC') + fieldHtml('nic', 'NIC number', 'text', 'Old format (9 digits + V) or new format (12 digits). Each NIC can register once.', '') +
        fieldHtml('mobile', 'Mobile number', 'tel', '', '07XXXXXXXX') + fieldHtml('email', 'Email address', 'email', '', 'name@example.com') +
        fieldHtml('organisation', 'Organisation / Department', 'text', '', '') +
        '<button class="btn primary lg" type="submit" id="regBtn">Register</button></form></div></div>';
      document.getElementById('regForm').addEventListener('submit', submitRegister);
    }).catch(function () { notFound(); });
  }
  function setErrors(fields) {
    ['full_name', 'nic', 'mobile', 'email', 'organisation'].forEach(function (k) {
      var f = document.getElementById('f_' + k); if (!f) return;
      f.classList.toggle('err', !!(fields && fields[k]));
      f.querySelector('.msg').textContent = (fields && fields[k]) || '';
    });
  }
  function submitRegister(e) {
    e.preventDefault();
    var v = {}; ['full_name', 'nic', 'mobile', 'email', 'organisation'].forEach(function (k) { v[k] = document.getElementById(k).value.trim(); });
    var errs = {};
    if (v.full_name.length < 2) errs.full_name = 'Please enter your full name.';
    if (!/^(\d{9}[vVxX]|\d{12})$/.test(v.nic.replace(/\s/g, ''))) errs.nic = 'Enter a valid NIC (9 digits + V/X, or 12 digits).';
    if (v.mobile.replace(/\D/g, '').length < 9) errs.mobile = 'Enter a valid mobile number.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email)) errs.email = 'Enter a valid email address.';
    if (!v.organisation) errs.organisation = 'Organisation / Department is required.';
    setErrors(errs); document.getElementById('formErr').innerHTML = '';
    if (Object.keys(errs).length) return;
    var btn = document.getElementById('regBtn'); btn.disabled = true; btn.textContent = 'Registering…';
    api('POST', '/api/p/exams/' + encodeURIComponent(S.slug) + '/register', v).then(function (r) {
      btn.disabled = false; btn.textContent = 'Register';
      if (!r.ok) {
        setErrors(r.data.fields || {});
        document.getElementById('formErr').innerHTML = '<div class="alert err">' + esc(r.data.error || 'Registration failed.') + '</div>';
        return;
      }
      showConfirmation(r.data);
    }).catch(function () { btn.disabled = false; btn.textContent = 'Register'; document.getElementById('formErr').innerHTML = '<div class="alert err">Could not reach the server. Please check your connection and try again.</div>'; });
  }
  function showConfirmation(d) {
    var ex = S.exam;
    app.innerHTML = '<div class="main" style="margin-top:30px"><div class="card center"><div class="bigcheck">✓</div><h2>Registration successful</h2>' +
      '<p>Thank you, <b>' + esc(d.full_name) + '</b>. You are registered for <b>' + esc(ex.title) + '</b>.</p>' +
      '<div class="idbox"><div class="lab">Your participant ID</div><div class="val">' + esc(d.participant_id) + '</div><div class="lab" style="margin-top:14px">Your PIN</div><div class="val pin">' + esc(d.pin) + '</div></div>' +
      '<div class="alert warn" style="text-align:left"><b>Save these now.</b> You need both your participant ID and PIN to sign in and take the examination. Take a screenshot or download them below. Registered on ' + esc(fmt(d.registered_at)) + '.</div>' +
      '<div class="row" style="justify-content:center;margin:12px 0"><button class="btn" id="dl">Download ID &amp; PIN</button><button class="btn" id="cp">Copy</button><button class="btn" id="pr">Print</button></div>' +
      '<p class="muted small">Examination: ' + (ex.exam_open_at ? esc(fmt(ex.exam_open_at)) : 'date to be announced') + ' · ' + esc(ex.duration_min) + ' minutes</p>' +
      '<a class="btn primary lg" data-link href="/e/' + esc(S.slug) + '/login">Continue to sign in</a></div></div>';
    var text = 'Competition: ' + ex.title + '\nName: ' + d.full_name + '\nParticipant ID: ' + d.participant_id + '\nPIN: ' + d.pin + '\nRegistered: ' + fmt(d.registered_at) + '\nSign in at: ' + location.origin + '/e/' + S.slug + '/login\n';
    document.getElementById('dl').onclick = function () { var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = 'participant-' + d.participant_id + '.txt'; document.body.appendChild(a); a.click(); a.remove(); };
    document.getElementById('cp').onclick = function () { (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast('Copied'); }, function () { toast('Copy not available – use Download'); }); };
    document.getElementById('pr').onclick = function () { window.print(); };
  }

  /* ---------- login / recover ---------- */
  function viewLogin() {
    loadExam(S.slug).then(function (ex) {
      app.innerHTML = '<div class="topbar"><div class="wrap"><b>' + esc(ex.title) + '</b><a data-link href="/e/' + esc(S.slug) + '">← Back</a></div></div>' +
        '<div class="main" style="margin-top:20px"><div class="card"><h2>Sign in</h2><div id="lErr"></div><form class="form" id="lf">' +
        '<div class="field"><label for="pid">Participant ID</label><input id="pid" autocomplete="username" autocapitalize="characters" placeholder="e.g. QZ-AB12CD"></div>' +
        '<div class="field"><label for="pin">PIN</label><input id="pin" inputmode="numeric" autocomplete="current-password" type="password" maxlength="6" placeholder="6-digit PIN"></div>' +
        '<button class="btn primary lg" id="lb" type="submit">Sign in</button></form>' +
        '<p class="small"><a data-link href="/e/' + esc(S.slug) + '/recover">Forgot your ID or PIN?</a></p></div></div>';
      document.getElementById('lf').addEventListener('submit', function (e) {
        e.preventDefault();
        var b = document.getElementById('lb'); b.disabled = true;
        api('POST', '/api/p/login', { participant_id: document.getElementById('pid').value, pin: document.getElementById('pin').value }).then(function (r) {
          b.disabled = false;
          if (!r.ok) { document.getElementById('lErr').innerHTML = '<div class="alert err">' + esc(r.data.error || 'Sign in failed') + '</div>'; return; }
          setToken(r.data.token); go('/e/' + S.slug + '/exam');
        }).catch(function () { b.disabled = false; document.getElementById('lErr').innerHTML = '<div class="alert err">Could not reach the server.</div>'; });
      });
    }).catch(function () { notFound(); });
  }
  function viewRecover() {
    app.innerHTML = '<div class="topbar"><div class="wrap"><b>Recover participant ID</b><a data-link href="/e/' + esc(S.slug) + '/login">← Sign in</a></div></div>' +
      '<div class="main" style="margin-top:20px"><div class="card"><h2>Recover your ID and PIN</h2><p class="muted">Enter the NIC and mobile number you registered with. A new PIN will be issued.</p><div id="rErr"></div>' +
      '<form class="form" id="rf"><div class="field"><label>NIC number</label><input id="rn"></div><div class="field"><label>Mobile number</label><input id="rm" type="tel"></div><button class="btn primary lg" type="submit">Recover</button></form></div></div>';
    document.getElementById('rf').addEventListener('submit', function (e) {
      e.preventDefault();
      api('POST', '/api/p/recover', { exam_slug: S.slug, nic: document.getElementById('rn').value, mobile: document.getElementById('rm').value }).then(function (r) {
        if (!r.ok) { document.getElementById('rErr').innerHTML = '<div class="alert err">' + esc(r.data.error) + '</div>'; return; }
        app.innerHTML = '<div class="main" style="margin-top:30px"><div class="card center"><h2>Your details</h2><div class="idbox"><div class="lab">Participant ID</div><div class="val">' + esc(r.data.participant_id) + '</div><div class="lab" style="margin-top:14px">New PIN</div><div class="val pin">' + esc(r.data.pin) + '</div></div><a class="btn primary lg" data-link href="/e/' + esc(S.slug) + '/login">Sign in</a></div></div>';
      });
    });
  }

  /* ---------- results ---------- */
  function viewResults() {
    api('GET', '/api/p/public-results/' + encodeURIComponent(S.slug)).then(function (r) {
      var d = r.data;
      if (!d.enabled) { app.innerHTML = '<div class="main" style="margin-top:30px"><div class="card center"><h2>Results are not published yet</h2><a class="btn" data-link href="/e/' + esc(S.slug) + '">Back</a></div></div>'; return; }
      app.innerHTML = '<div class="topbar"><div class="wrap"><b>' + esc(d.title) + ' — Results</b><a data-link href="/e/' + esc(S.slug) + '">← Back</a></div></div><div class="main" style="margin-top:20px"><div class="card" style="overflow:auto"><table class="res"><thead><tr><th>Rank</th><th>ID</th><th>Name</th><th>Score</th><th>Time</th></tr></thead><tbody>' +
        d.results.map(function (x) { return '<tr><td>' + x.rank + '</td><td>' + esc(x.code) + '</td><td>' + esc(x.name) + '</td><td>' + x.score + ' / ' + x.total + '</td><td>' + dur(x.time_taken_ms) + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
    });
  }

  /* ---------- exam gate ---------- */
  function signedOut(msg) { setToken(null); stopExam(); app.innerHTML = '<div class="main" style="margin-top:40px"><div class="card center"><h2>Signed out</h2><p>' + esc(msg || 'Please sign in again.') + '</p><a class="btn primary" data-link href="/e/' + esc(S.slug) + '/login">Sign in</a></div></div>'; }

  function viewExamGate() {
    if (!getToken()) return go('/e/' + S.slug + '/login', true);
    api('GET', '/api/p/me', undefined, true).then(function (r) {
      if (r.status === 401) return signedOut(r.data.error);
      if (!r.ok) { app.innerHTML = '<div class="main"><div class="card center">' + esc(r.data.error || 'Error') + '</div></div>'; return; }
      var d = r.data, ex = d.exam; S.exam = ex;
      if (d.attempt && d.attempt.status === 'submitted') return renderSubmitted(d.result, d.participant);
      if (d.attempt && d.attempt.status === 'in_progress') return renderResumeGate(d);
      renderStartGate(d);
    }).catch(function () { app.innerHTML = '<div class="main" style="margin-top:40px"><div class="card center"><h2>Cannot reach the server</h2><p>Check your connection and <a href="">reload</a>. Your progress is stored on the server.</p></div></div>'; });
  }
  function head(d) {
    return '<div class="topbar"><div class="wrap"><b>' + esc(d.exam.title) + '</b><span class="small">' + esc(d.participant.full_name) + ' · ' + esc(d.participant.code) + ' · <a href="#" id="so">Sign out</a></span></div></div>';
  }
  function bindSignOut() { var so = document.getElementById('so'); if (so) so.onclick = function (e) { e.preventDefault(); api('POST', '/api/p/logout', {}, true).then(function () { signedOut('You have signed out.'); }); }; }

  function renderStartGate(d) {
    var ex = d.exam, st = ex.exam;
    var body;
    if (st === 'closed') body = '<div class="alert err">The examination is closed. You did not start an attempt before it closed.</div>';
    else if (st === 'not_open') body = '<div class="alert info" id="wait">The examination opens ' + (ex.exam_open_at ? '<b>' + esc(fmt(ex.exam_open_at)) + '</b><div id="cd" class="muted"></div>' : 'soon. This page will update automatically when it starts.') + '</div>';
    else body = '<h2>Ready to begin?</h2><div class="instr" style="margin-bottom:14px">' + esc(ex.instructions || defaultInstructions(ex)) + '</div>' +
      '<div class="alert warn"><b>' + esc(ex.question_count) + ' questions · ' + esc(ex.duration_min) + ' minutes.</b> The timer starts the moment you press the button and cannot be paused. You have one attempt only.</div>' +
      '<label class="small"><input type="checkbox" id="agree"> I have read the instructions and I am ready to start.</label><div style="margin-top:14px"><button class="btn gold lg" id="startBtn" disabled>START EXAMINATION</button></div><div id="sErr"></div>';
    app.innerHTML = head(d) + '<div class="main" style="margin-top:20px"><div class="card">' + body + '</div></div>';
    bindSignOut();
    var chk = document.getElementById('agree');
    if (chk) { chk.onchange = function () { document.getElementById('startBtn').disabled = !chk.checked; }; document.getElementById('startBtn').onclick = startExam; }
    if (st === 'not_open') {
      var poll = setInterval(function () {
        if (parse().view !== 'exam') return clearInterval(poll);
        var cd = document.getElementById('cd');
        if (cd && ex.exam_open_at) { var s = Math.max(0, Math.round((ex.exam_open_at - now()) / 1000)); cd.textContent = 'Starts in ' + Math.floor(s / 3600) + 'h ' + String(Math.floor(s % 3600 / 60)).padStart(2, '0') + 'm ' + String(s % 60).padStart(2, '0') + 's'; }
      }, 1000);
      var refresh = setInterval(function () { if (parse().view !== 'exam') return clearInterval(refresh); api('GET', '/api/p/me', undefined, true).then(function (r) { if (r.ok && r.data.exam.exam !== 'not_open') { clearInterval(refresh); clearInterval(poll); viewExamGate(); } }).catch(function () {}); }, 8000);
    }
  }
  function renderResumeGate(d) {
    app.innerHTML = head(d) + '<div class="main" style="margin-top:20px"><div class="card center"><h2>Your examination is in progress</h2><p>Your answers are saved. The timer has been running on the server, so continue right away.</p><button class="btn primary lg" id="resume">Resume examination</button></div></div>';
    bindSignOut();
    document.getElementById('resume').onclick = function () { api('GET', '/api/p/session', undefined, true).then(function (r) { if (r.status === 401) return signedOut(r.data.error); if (r.data.submitted) return viewExamGate(); beginExam(r.data, d); }); };
  }
  function startExam() {
    var b = document.getElementById('startBtn'); b.disabled = true; b.textContent = 'Starting…';
    api('POST', '/api/p/start', {}, true).then(function (r) {
      if (r.status === 401) return signedOut(r.data.error);
      if (!r.ok) { b.disabled = false; b.textContent = 'START EXAMINATION'; document.getElementById('sErr').innerHTML = '<div class="alert err" style="margin-top:12px">' + esc(r.data.error || 'Could not start') + '</div>'; if (r.data.code === 'already_submitted') viewExamGate(); return; }
      api('GET', '/api/p/me', undefined, true).then(function (m) { beginExam(r.data, m.data); });
    }).catch(function () { b.disabled = false; b.textContent = 'START EXAMINATION'; document.getElementById('sErr').innerHTML = '<div class="alert err" style="margin-top:12px">Could not reach the server. Please try again.</div>'; });
  }

  /* ---------- examination ---------- */
  function stopExam() {
    if (!X) return;
    X.active = false;
    clearInterval(X.tickT); clearInterval(X.hbT); clearTimeout(X.retryT);
    window.removeEventListener('beforeunload', guard); window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline);
    document.removeEventListener('visibilitychange', onVis); document.removeEventListener('keydown', onKey);
    X = null;
  }
  function guard(e) { if (X && X.active) { e.preventDefault(); e.returnValue = ''; } }

  function beginExam(sess, me) {
    stopExam();
    var pending = {};
    try { pending = JSON.parse(sessionStorage.getItem('qzpend:' + sess.attempt.id) || '{}'); } catch (e) {}
    X = { active: true, attempt: sess.attempt, questions: sess.questions, answers: sess.answers || {}, idx: 0, pending: new Map(), flushing: false, seq: Date.now() * 1000, me: me, online: true, offlineAt: 0, hiddenAt: 0, submitting: false, panelOpen: false, lastEv: {} };
    Object.keys(pending).forEach(function (q) { if (X.questions.some(function (x) { return x.id === q; })) { X.pending.set(q, pending[q]); X.answers[q] = pending[q].pos === null ? undefined : pending[q].pos; } });
    history.replaceState(null, '', '/e/' + S.slug + '/exam'); history.pushState(null, '', '/e/' + S.slug + '/exam');
    window.addEventListener('beforeunload', guard); window.addEventListener('online', onOnline); window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVis); document.addEventListener('keydown', onKey);
    ['copy', 'paste', 'contextmenu'].forEach(function (t) { document.addEventListener(t, function (ev) { if (X && X.active) sendEvent(t === 'contextmenu' ? 'contextmenu' : t + '_attempt'); }); });
    X.tickT = setInterval(tick, 250);
    X.hbT = setInterval(heartbeat, 15000);
    renderExam(); tick();
    if (X.pending.size) flush();
  }

  function renderExam() {
    if (!X) return;
    var d = X.me, q = X.questions[X.idx], total = X.questions.length;
    var answered = X.questions.filter(function (x) { return X.answers[x.id] !== undefined && X.answers[x.id] !== null; }).length;
    var grid = X.questions.map(function (x, i) { return '<button class="qb' + (X.answers[x.id] !== undefined && X.answers[x.id] !== null ? ' ans' : '') + (i === X.idx ? ' cur' : '') + '" data-i="' + i + '" aria-label="Question ' + (i + 1) + '">' + (i + 1) + '</button>'; }).join('');
    var opts = q.options.map(function (o, i) { return '<button class="opt' + (X.answers[q.id] === i ? ' sel' : '') + '" data-pos="' + i + '"><span class="l">' + 'ABCD'[i] + '</span><span>' + esc(o) + '</span></button>'; }).join('');
    document.getElementById('app').innerHTML =
      '<div class="exam-top"><div class="in"><div><div class="t">' + esc(d.exam.title) + '</div><div class="who">' + esc(d.participant.full_name) + ' · ID ' + esc(d.participant.code) + '</div><div class="save" id="save">All answers saved</div></div>' +
      '<div class="timer" id="timer"><b id="tt">--:--</b><span>time left</span></div></div></div>' +
      '<div class="exam-body"><div><div class="qcard"><div class="qno">Question ' + (X.idx + 1) + ' of ' + total + '</div><div class="qtext">' + esc(q.text) + '</div><div id="opts">' + opts + '</div>' +
      '<div class="navrow"><button class="btn" id="prev"' + (X.idx === 0 ? ' disabled' : '') + '>← Previous</button>' + (X.idx < total - 1 ? '<button class="btn primary" id="next">Next →</button>' : '<button class="btn gold" id="submitBtn2">Review &amp; submit</button>') + '</div></div></div>' +
      '<div class="panel' + (X.panelOpen ? '' : ' collapsed') + '" id="panel"><h3>Questions <button class="btn ghost toggle-panel" id="tp" style="padding:4px 10px;font-size:13px;float:right">' + (X.panelOpen ? 'Hide' : 'Show') + '</button></h3>' +
      '<div class="progressbar"><i style="width:' + Math.round(answered / total * 100) + '%"></i></div><div class="small muted">' + answered + ' of ' + total + ' answered</div>' +
      '<div class="legend"><span><i class="a"></i>Answered</span><span><i></i>Unanswered</span></div><div class="qgrid">' + grid + '</div>' +
      '<div style="margin-top:14px"><button class="btn gold" style="width:100%" id="submitBtn">Submit examination</button></div></div></div>';
    document.getElementById('opts').addEventListener('click', function (e) { var b = e.target.closest('.opt'); if (b) choose(parseInt(b.getAttribute('data-pos'), 10)); });
    document.querySelector('.qgrid').addEventListener('click', function (e) { var b = e.target.closest('.qb'); if (b) { X.idx = parseInt(b.getAttribute('data-i'), 10); renderExam(); window.scrollTo(0, 0); } });
    var pv = document.getElementById('prev'); if (pv) pv.onclick = function () { X.idx--; renderExam(); window.scrollTo(0, 0); };
    var nx = document.getElementById('next'); if (nx) nx.onclick = function () { X.idx++; renderExam(); window.scrollTo(0, 0); };
    document.getElementById('submitBtn').onclick = confirmSubmit;
    var s2 = document.getElementById('submitBtn2'); if (s2) s2.onclick = confirmSubmit;
    document.getElementById('tp').onclick = function () { X.panelOpen = !X.panelOpen; renderExam(); };
    setSave(X.pending.size ? (X.online ? 'saving' : 'off') : (X.online ? 'ok' : 'off')); tick();
  }

  function setSave(state) {
    var el = document.getElementById('save'); if (!el) return;
    el.className = 'save' + (state === 'off' ? ' off' : state === 'err' ? ' err' : '');
    el.textContent = { ok: '✓ All answers saved', saving: 'Saving…', off: '⚠ Connection lost – your answers will be saved when you reconnect', err: 'Could not save – retrying…' }[state];
  }

  function choose(pos) {
    var q = X.questions[X.idx];
    if (X.submitting) return;
    var newPos = X.answers[q.id] === pos ? null : pos; // tapping the selected option clears it
    if (newPos === null) delete X.answers[q.id]; else X.answers[q.id] = newPos;
    X.seq = Math.max(X.seq + 1, Date.now() * 1000);
    X.pending.set(q.id, { pos: newPos, seq: X.seq });
    persistPending();
    renderExam(); setSave('saving'); flush();
  }
  function persistPending() {
    try { var o = {}; X.pending.forEach(function (v, k) { o[k] = v; }); sessionStorage.setItem('qzpend:' + X.attempt.id, JSON.stringify(o)); } catch (e) {}
  }

  function flush() {
    if (!X || X.flushing || !X.active) return;
    X.flushing = true;
    var cur = X;
    (function loop() {
      if (!X || X !== cur) return;
      if (!X.pending.size) { X.flushing = false; persistPending(); setSave('ok'); return; }
      var it = X.pending.entries().next().value, qid = it[0], e = it[1];
      api('POST', '/api/p/answer', { question_id: qid, pos: e.pos, seq: e.seq }, true).then(function (r) {
        if (!X || X !== cur) return;
        if (r.ok) { if (X.pending.get(qid) === e) X.pending.delete(qid); markOnline(); return loop(); }
        if (r.status === 409) { X.flushing = false; return lockedByServer(); }
        if (r.status === 401) { X.flushing = false; return signedOut(r.data.error); }
        if (r.status === 400) { X.pending.delete(qid); return loop(); }
        throw new Error('retry');
      }).catch(function () {
        if (!X || X !== cur) return;
        X.flushing = false; markOffline(); setSave('off');
        clearTimeout(X.retryT); X.retryT = setTimeout(flush, 2500);
      });
    })();
  }

  function markOffline() { if (X && X.online) { X.online = false; X.offlineAt = Date.now(); } }
  function markOnline() {
    if (X && !X.online) { var d = Date.now() - X.offlineAt; X.online = true; sendEvent('offline', d); }
  }
  function onOffline() { markOffline(); setSave('off'); }
  function onOnline() { setSave(X && X.pending.size ? 'saving' : 'ok'); flush(); heartbeat(); }
  function onVis() {
    if (!X) return;
    if (document.hidden) X.hiddenAt = Date.now();
    else if (X.hiddenAt) { sendEvent('focus_lost', Date.now() - X.hiddenAt); X.hiddenAt = 0; }
  }
  function sendEvent(type, durMs) {
    if (!X) return;
    var t = Date.now(); if (X.lastEv[type] && t - X.lastEv[type] < 2000 && type !== 'offline') return; X.lastEv[type] = t;
    api('POST', '/api/p/event', { type: type, at: t, duration_ms: durMs || null }, true).catch(function () {});
  }
  function onKey(e) {
    if (!X || X.submitting || document.querySelector('.overlay')) return;
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (e.key === 'ArrowRight' && X.idx < X.questions.length - 1) { X.idx++; renderExam(); }
    else if (e.key === 'ArrowLeft' && X.idx > 0) { X.idx--; renderExam(); }
    else if (/^[1-4]$/.test(e.key)) choose(parseInt(e.key, 10) - 1);
  }

  function heartbeat() {
    if (!X) return;
    var cur = X;
    api('POST', '/api/p/heartbeat', {}, true).then(function (r) {
      if (!X || X !== cur) return;
      if (r.status === 401) return signedOut(r.data.error);
      if (r.ok) { markOnline(); if (r.data.status !== 'in_progress') return finishFromServer(); if (X.attempt.deadline_at !== r.data.deadline_at) X.attempt.deadline_at = r.data.deadline_at; if (X.pending.size) flush(); else setSave('ok'); }
      else if (r.status === 404 || r.status === 409) finishFromServer();
    }).catch(function () { markOffline(); setSave('off'); });
  }

  function tick() {
    if (!X) return;
    var left = X.attempt.deadline_at - now();
    var el = document.getElementById('timer'), tt = document.getElementById('tt');
    if (tt) {
      var s = Math.max(0, Math.ceil(left / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
      tt.textContent = (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(sec).padStart(2, '0');
      el.className = 'timer' + (left <= 60000 ? ' crit' : left <= 300000 ? ' warn' : '');
    }
    if (left <= 0 && !X.submitting) autoSubmit();
  }

  function confirmSubmit() {
    if (!X || X.submitting) return;
    var un = [], an = 0;
    X.questions.forEach(function (q, i) { if (X.answers[q.id] === undefined || X.answers[q.id] === null) un.push(i); else an++; });
    var ov = document.createElement('div'); ov.className = 'overlay';
    ov.innerHTML = '<div class="modal"><h3>Submit your examination?</h3><p class="muted" style="margin:0">You cannot change your answers after submitting.</p><div class="nums"><div class="an"><b>' + an + '</b>answered</div><div class="un"><b>' + un.length + '</b>unanswered</div></div>' +
      (un.length ? '<div class="unlist">Unanswered: ' + un.slice(0, 60).map(function (i) { return '<button data-go="' + i + '">' + (i + 1) + '</button>'; }).join('') + '</div>' : '') +
      '<div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" id="mc">Go back</button><button class="btn primary" id="mo">Yes, submit now</button></div><div id="mErr"></div></div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', function (e) {
      var g = e.target.closest('[data-go]'); if (g) { X.idx = parseInt(g.getAttribute('data-go'), 10); ov.remove(); renderExam(); }
    });
    ov.querySelector('#mc').onclick = function () { ov.remove(); };
    ov.querySelector('#mo').onclick = function () {
      var b = this; b.disabled = true; b.textContent = 'Submitting…';
      doSubmit(false).then(function (ok) { if (!ok) { b.disabled = false; b.textContent = 'Yes, submit now'; ov.querySelector('#mErr').innerHTML = '<div class="alert err" style="margin-top:10px">Could not submit – you appear to be offline. Your answers are safe; check your connection and try again. The timer is still running.</div>'; } else ov.remove(); });
    };
  }

  // wait (max ~6s) for pending answers to reach the server, then submit
  function doSubmit(auto) {
    var cur = X;
    return new Promise(function (resolve) {
      var tries = 0;
      (function attempt() {
        if (!X || X !== cur) return resolve(true);
        if (X.pending.size && tries < 12) { tries++; flush(); return setTimeout(attempt, 500); }
        api('POST', '/api/p/submit', {}, true).then(function (r) {
          if (r.status === 401) { signedOut(r.data.error); return resolve(true); }
          if (r.ok) { var res = r.data.result; var me = X ? X.me : null; stopExam(); try { sessionStorage.clear(); } catch (e) {} renderSubmitted(res, me && me.participant, auto); return resolve(true); }
          if (r.status === 404 || r.status === 409) { finishFromServer(); return resolve(true); }
          resolve(false);
        }).catch(function () { resolve(false); });
      })();
    });
  }
  function autoSubmit() {
    X.submitting = true;
    var ov = document.createElement('div'); ov.className = 'overlay'; ov.id = 'timeup';
    ov.innerHTML = '<div class="modal center"><h3>Time is up</h3><p>Submitting your answers…</p></div>'; document.body.appendChild(ov);
    var cur = X;
    (function loop() {
      if (!X || X !== cur) return;
      doSubmit(true).then(function (ok) { if (!ok && X === cur) setTimeout(loop, 2500); });
    })();
  }
  function lockedByServer() { finishFromServer(); }
  function finishFromServer() {
    var me = X && X.me; stopExam();
    var ov = document.getElementById('timeup'); if (ov) ov.remove();
    api('GET', '/api/p/me', undefined, true).then(function (r) { if (r.ok) renderSubmitted(r.data.result, r.data.participant, true); else viewExamGate(); });
  }

  function renderSubmitted(result, participant, auto) {
    document.querySelectorAll('.overlay').forEach(function (o) { o.remove(); });
    var ex = S.exam || { title: '' };
    var inner;
    if (result && result.visible) {
      inner = '<div class="idbox"><div class="lab">Your score</div><div class="val">' + result.score + ' / ' + result.total + '</div><div class="lab" style="margin-top:8px">' + result.percentage + '% · ' + result.correct + ' correct · ' + result.incorrect + ' incorrect · ' + result.unanswered + ' unanswered</div>' +
        (result.rank ? '<div class="lab" style="margin-top:8px">Rank ' + result.rank + ' of ' + result.participants + '</div>' : '') + '</div>';
    } else inner = '<p class="muted">Your result will be announced by the organisers. Shortlisted participants will be contacted.</p>';
    app.innerHTML = '<div class="topbar"><div class="wrap"><b>' + esc(ex.title) + '</b><span class="small">' + (participant ? esc(participant.full_name) + ' · ' + esc(participant.code) : '') + '</span></div></div>' +
      '<div class="main" style="margin-top:30px"><div class="card center"><div class="bigcheck">✓</div><h2>Examination submitted</h2><p>' + (result && result.reason && result.reason !== 'manual' ? 'Your answers were submitted automatically when the time ended.' : 'Thank you. Your answers have been recorded.') + '</p>' +
      (result && result.submitted_at ? '<p class="muted small">Submitted ' + esc(fmt(result.submitted_at)) + ' · time taken ' + esc(dur(result.time_taken_ms)) + '</p>' : '') + inner + '<button class="btn" id="so2">Sign out</button></div></div>';
    document.getElementById('so2').onclick = function () { api('POST', '/api/p/logout', {}, true).then(function () { signedOut('You have signed out.'); }); };
  }

  route();
})();
