/* Presenter control panel – single source of truth for the competition state */
(function () {
  var esc = QZ.esc, pad = QZ.pad, L = QZ.LIMITS;
  var $ = function (id) { return document.getElementById(id); };

  /* =========================================================
     STATE
  ========================================================= */
  var quiz = Object.assign(QZ.defaultQuiz(), QZ.loadJSON(QZ.KEYS.quiz, {}));
  var run = Object.assign(QZ.defaultRun(), QZ.loadJSON(QZ.KEYS.run, {}));
  var ui = { tab: 'setup', staging: null, jumpR: 0, jumpQ: 0, hostKey: false, sumScope: 'all', lastPing: 0, displayWin: null, uploadError: '' };
  var lastTs = 0, modalOpen = false;

  function rcount() { return Math.min(quiz.activeRounds || quiz.rounds.length, quiz.rounds.length); }
  function rounds() { return quiz.rounds.slice(0, rcount()); }
  function curRound() { return quiz.rounds[run.r]; }
  function totalQ() { return rounds().reduce(function (s, r) { return s + r.questions.length; }, 0); }
  function doneQ() { return Object.keys(run.status).filter(function (k) { return +k.split('-')[0] < rcount(); }).length; }
  function isLive() { return quiz.confirmed && run.phase !== 'welcome'; }
  function remMs() {
    var t = run.timer;
    if (t.status === 'running') return Math.max(0, t.endsAt - Date.now());
    if (t.status === 'paused') return t.remainingMs;
    if (t.status === 'expired') return 0;
    return quiz.timerSec * 1000;
  }
  function roundLabel(i) { var r = quiz.rounds[i]; return 'Round ' + (i + 1) + (r && r.name ? ' – ' + r.name : ''); }

  /* ----- restore after refresh: never keep a running clock, never auto-skip ----- */
  var restoredNote = '';
  (function restore() {
    if (!quiz.rounds.length) { quiz.confirmed = false; }
    if (run.timer.status === 'running') {
      run.timer.remainingMs = Math.max(1000, run.timer.endsAt - Date.now());
      run.timer.status = 'paused';
      restoredNote = 'Page was refreshed – the timer has been paused. Press Resume when ready.';
    }
    run.advanceAt = 0;
    if (run.timer.status === 'expired') restoredNote = restoredNote || 'Page was refreshed during a time-up. Press Next to continue.';
    if (run.frozen) restoredNote = 'Quiz is still frozen after refresh. Press RESUME QUIZ to continue.';
    if (!quiz.confirmed && isLiveRaw()) run = QZ.defaultRun();
    function isLiveRaw() { return run.phase !== 'welcome'; }
    if (quiz.confirmed && run.r >= rcount()) { run.r = 0; run.q = 0; }
    if (quiz.confirmed) ui.tab = isLive() ? 'live' : 'setup';
    ui.jumpR = run.r; ui.jumpQ = run.q;
  })();

  /* =========================================================
     PUBLISH TO AUDIENCE DISPLAY
  ========================================================= */
  function view() {
    if (run.phase === 'recap') return run.recap;
    if (run.phase === 'reveal') return run.reveal;
    return run;
  }
  function buildPub() {
    lastTs = Math.max(Date.now(), lastTs + 1);
    var pub = {
      ts: lastTs, title: quiz.title, logo: quiz.logo, timerSec: quiz.timerSec, muted: quiz.muted,
      confirmed: quiz.confirmed, phase: quiz.confirmed ? run.phase : 'welcome', frozen: !!run.frozen,
      timer: { status: run.timer.status, endsAt: run.timer.endsAt, remainingMs: run.timer.remainingMs, durMs: quiz.timerSec * 1000, id: run.timer.id }
    };
    if (!quiz.confirmed) return pub;
    var v = view(), rd = quiz.rounds[v.r];
    if (!rd) return pub;
    pub.r = v.r; pub.q = v.q; pub.qIndex = v.q; pub.roundNo = v.r + 1; pub.roundName = rd.name || '';
    pub.total = rd.questions.length; pub.qNum = v.q + 1;
    if (run.phase === 'question' || run.phase === 'recap' || run.phase === 'reveal') {
      var q = rd.questions[v.q];
      pub.question = { text: q.q, opts: q.opts.slice() };
      pub.revealed = run.phase === 'reveal' && !!run.reveal.revealed;
      pub.correct = pub.revealed ? q.ans : null;
      pub.pips = rd.questions.map(function (_, i) { return (run.phase === 'recap' || run.phase === 'reveal' || run.status[v.r + '-' + i]) ? 'done' : ''; });
    }
    if (run.phase === 'revealSummary') {
      var idx = run.summary.scope === 'all' ? rounds().map(function (_, i) { return i; }) : [+run.summary.scope];
      pub.summary = {
        scope: run.summary.scope,
        rounds: idx.map(function (ri) {
          var r = quiz.rounds[ri];
          return { no: ri + 1, name: r.name || '', items: r.questions.map(function (q, qi) { return { n: qi + 1, q: q.q, ans: q.ans, text: q.opts['ABCD'.indexOf(q.ans)] }; }) };
        })
      };
    }
    return pub;
  }
  function publish() {
    var pub = buildPub();
    try { if (QZ.channel) QZ.channel.postMessage({ type: 'state', pub: pub }); } catch (e) {}
    try { localStorage.setItem(QZ.KEYS.pub, JSON.stringify(pub)); } catch (e) {}
  }
  function save() {
    var ok1 = QZ.saveJSON(QZ.KEYS.quiz, quiz), ok2 = QZ.saveJSON(QZ.KEYS.run, run);
    if (!ok1 || !ok2) toast('Warning: could not save to browser storage (logo too large?).', 'warn');
  }
  function persist() { save(); publish(); Sfx.setMuted(quiz.muted); }
  function commit() { persist(); renderHeader(); if (ui.tab === 'live') renderLive(); }

  QZ.channel && (QZ.channel.onmessage = function (ev) {
    var m = ev.data || {};
    if (m.type === 'hello') { ui.lastPing = Date.now(); publish(); renderHeader(); }
    else if (m.type === 'ping') { ui.lastPing = Date.now(); }
    else if (m.type === 'cmd' && m.cmd === 'start') { if (quiz.confirmed && run.phase === 'welcome') actions.startComp(); }
  });
  setInterval(publish, 3000);

  /* =========================================================
     UI HELPERS: toast + confirm dialog
  ========================================================= */
  function toast(msg, kind) {
    var el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    el.textContent = msg;
    $('toasts').appendChild(el);
    setTimeout(function () { el.classList.add('out'); }, 3800);
    setTimeout(function () { el.remove(); }, 4400);
  }
  function dialog(opts) {
    return new Promise(function (resolve) {
      modalOpen = true;
      var ov = document.createElement('div');
      ov.className = 'overlay';
      var buttons = (opts.cancelText === null ? '' : '<button class="btn" data-r="0">' + esc(opts.cancelText || 'Cancel') + '</button>') +
        '<button class="btn ' + (opts.danger ? 'danger' : 'primary') + '" data-r="1">' + esc(opts.confirmText || 'OK') + '</button>';
      ov.innerHTML = '<div class="modal" role="dialog"><h3>' + esc(opts.title || 'Confirm') + '</h3><div class="modal-body">' + (opts.html || esc(opts.message || '')) + '</div><div class="modal-actions">' + buttons + '</div></div>';
      document.body.appendChild(ov);
      function done(v) { document.removeEventListener('keydown', onKey, true); ov.remove(); modalOpen = false; resolve(v); }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
        else if (e.key === 'Enter' && !opts.danger) { e.preventDefault(); e.stopPropagation(); done(true); }
        else if (e.key === ' ' || e.key.indexOf('Arrow') === 0) { e.stopPropagation(); }
      }
      document.addEventListener('keydown', onKey, true);
      ov.addEventListener('click', function (e) { var b = e.target.closest('button[data-r]'); if (b) done(b.getAttribute('data-r') === '1'); });
      var focusBtn = ov.querySelector(opts.danger ? 'button[data-r="0"]' : 'button[data-r="1"]') || ov.querySelector('button');
      focusBtn && focusBtn.focus();
    });
  }
  function confirmD(title, message, confirmText, danger) { return dialog({ title: title, message: message, confirmText: confirmText, danger: danger }); }

  /* =========================================================
     COMPETITION ACTIONS
  ========================================================= */
  function guard() {
    if (run.frozen) { toast('Quiz is frozen – press RESUME QUIZ first.', 'warn'); return false; }
    if (!quiz.confirmed) { toast('Load and confirm questions in Setup first.', 'warn'); return false; }
    return true;
  }
  function idleTimer() { run.timer = { status: 'idle', endsAt: 0, remainingMs: quiz.timerSec * 1000, durMs: quiz.timerSec * 1000, id: run.timer.id + 1 }; run.advanceAt = 0; }
  function startTimer() {
    var d = quiz.timerSec * 1000;
    run.timer = { status: 'running', endsAt: Date.now() + d, remainingMs: d, durMs: d, id: run.timer.id + 1 };
    run.advanceAt = 0;
  }
  function advanceQuestion(statusVal) {
    run.status[run.r + '-' + run.q] = statusVal;
    if (run.q < curRound().questions.length - 1) { run.q++; startTimer(); }
    else { run.phase = 'roundEnd'; idleTimer(); }
    run.advanceAt = 0;
    ui.jumpR = run.r; ui.jumpQ = run.q;
  }
  function recapAvail(i) {
    var p = run.phase;
    if (p === 'complete' || p === 'reveal' || p === 'revealSummary') return true;
    if (p === 'roundEnd') return i <= run.r;
    if (p === 'roundIntro') return i < run.r;
    return false;
  }

  var actions = {
    startComp: function () {
      if (!guard()) return;
      if (run.phase !== 'welcome') return;
      run.r = 0; run.q = 0; run.phase = 'roundIntro'; run.status = {}; idleTimer(); ui.tab = 'live'; showTab(); commit();
    },
    startRound: function () {
      if (!guard() || run.phase !== 'roundIntro') return;
      run.q = 0; run.phase = 'question'; startTimer(); ui.jumpR = run.r; ui.jumpQ = 0; commit();
    },
    startTimer: function () { if (!guard() || run.phase !== 'question' || run.timer.status !== 'idle') return; startTimer(); commit(); },
    pause: function () {
      if (!guard() || run.phase !== 'question' || run.timer.status !== 'running') return;
      run.timer.remainingMs = Math.max(0, run.timer.endsAt - Date.now()); run.timer.status = 'paused'; commit();
    },
    resume: function () {
      if (!guard() || run.phase !== 'question' || run.timer.status !== 'paused') return;
      run.timer.endsAt = Date.now() + run.timer.remainingMs; run.timer.status = 'running'; commit();
    },
    toggleTimer: function () {
      if (run.phase === 'reveal') return actions.revealToggle();
      if (run.timer.status === 'running') actions.pause();
      else if (run.timer.status === 'paused') actions.resume();
      else if (run.timer.status === 'idle') actions.startTimer();
    },
    restart: function () { if (!guard() || run.phase !== 'question') return; startTimer(); commit(); },
    next: async function (auto) {
      if (!guard()) return;
      var p = run.phase;
      if (p === 'roundIntro') return actions.startRound();
      if (p === 'question') { advanceQuestion('done'); return commit(); }
      if (p === 'roundEnd') return actions.nextRound();
      if (p === 'recap') {
        if (run.recap.q < quiz.rounds[run.recap.r].questions.length - 1) { run.recap.q++; commit(); }
        else toast('Last question of the recap. Use Exit Recap to return.');
        return;
      }
      if (p === 'reveal') {
        var rr = quiz.rounds[run.reveal.r];
        if (run.reveal.q < rr.questions.length - 1) { run.reveal.q++; run.reveal.revealed = false; }
        else if (run.reveal.r < rcount() - 1) { run.reveal.r++; run.reveal.q = 0; run.reveal.revealed = false; }
        else toast('That was the last question.');
        ui.jumpR = run.reveal.r; ui.jumpQ = run.reveal.q; return commit();
      }
    },
    prev: function () {
      if (!guard()) return;
      var p = run.phase;
      if (p === 'question') {
        if (run.q > 0) { run.q--; startTimer(); ui.jumpQ = run.q; commit(); } else toast('This is the first question of the round.');
      } else if (p === 'recap') {
        if (run.recap.q > 0) { run.recap.q--; commit(); } else toast('First question of the recap.');
      } else if (p === 'reveal') {
        if (run.reveal.q > 0) { run.reveal.q--; run.reveal.revealed = false; }
        else if (run.reveal.r > 0) { run.reveal.r--; run.reveal.q = quiz.rounds[run.reveal.r].questions.length - 1; run.reveal.revealed = false; }
        ui.jumpR = run.reveal.r; ui.jumpQ = run.reveal.q; commit();
      }
    },
    skip: function () {
      if (!guard()) return;
      if (run.phase === 'question') { advanceQuestion('skipped'); commit(); }
      else if (run.phase === 'recap') actions.next();
    },
    nextRound: async function () {
      if (!guard() || run.phase !== 'roundEnd') return;
      if (run.r < rcount() - 1) { run.r++; run.q = 0; run.phase = 'roundIntro'; idleTimer(); ui.jumpR = run.r; ui.jumpQ = 0; commit(); }
      else await actions.endComp(true);
    },
    endComp: async function (skipConfirm) {
      if (!quiz.confirmed || run.phase === 'welcome' || run.phase === 'complete') return;
      if (!skipConfirm) {
        var ok = await confirmD('End the competition?', 'The audience will see the “Competition Complete” screen. You can still replay round recaps and show the answers afterwards.', 'End Competition', true);
        if (!ok) return;
      }
      run.frozen = false; run.phase = 'complete'; idleTimer(); commit();
    },
    jump: async function () {
      if (!guard()) return;
      var r = +ui.jumpR, q = +ui.jumpQ;
      if (run.phase === 'recap') { run.recap.q = Math.min(q, quiz.rounds[run.recap.r].questions.length - 1); return commit(); }
      if (run.phase === 'reveal') { run.reveal.r = r; run.reveal.q = Math.min(q, quiz.rounds[r].questions.length - 1); run.reveal.revealed = false; return commit(); }
      if (['roundIntro', 'question', 'roundEnd'].indexOf(run.phase) < 0) return;
      q = Math.min(q, quiz.rounds[r].questions.length - 1);
      if (r !== run.r) {
        var ok = await confirmD('Jump to another round?', 'Go to Round ' + (r + 1) + ', question ' + (q + 1) + '? The timer for that question will start immediately.', 'Jump', false);
        if (!ok) return;
      }
      run.r = r; run.q = q; run.phase = 'question'; startTimer(); commit();
    },
    recap: function (ri) {
      if (!guard()) return;
      ri = (ri == null || typeof ri === 'object') ? run.r : +ri;
      if (!recapAvail(ri)) { toast('Finish that round first.', 'warn'); return; }
      if (run.phase === 'recap') return;
      run.recap = { r: ri, q: 0, returnPhase: run.phase };
      run.phase = 'recap'; ui.jumpQ = 0; commit();
    },
    exitRecap: function () {
      if (run.phase !== 'recap') return;
      run.phase = run.recap.returnPhase || 'roundEnd'; ui.jumpR = run.r; ui.jumpQ = run.q; commit();
    },
    showAnswers: async function () {
      if (run.phase !== 'complete') { toast('Answers can only be revealed after the competition is complete.', 'warn'); return; }
      var ok = await confirmD('Start Answer Reveal Mode?', 'The correct answers will be revealed to the audience, one question at a time. Continue?', 'Start Answer Reveal', false);
      if (!ok) return;
      run.phase = 'reveal'; run.reveal = { r: 0, q: 0, revealed: false }; ui.jumpR = 0; ui.jumpQ = 0; commit();
    },
    revealToggle: function () { if (run.phase !== 'reveal' || !guard()) return; run.reveal.revealed = !run.reveal.revealed; commit(); },
    exitReveal: function () { if (run.phase === 'reveal' || run.phase === 'revealSummary') { run.phase = 'complete'; commit(); } },
    summary: function () { run.summary = { scope: ui.sumScope }; run.phase = 'revealSummary'; commit(); },
    backToReveal: function () { if (run.phase === 'revealSummary') { run.phase = 'reveal'; commit(); } },
    freeze: function () {
      if (!quiz.confirmed || run.phase === 'welcome') return;
      if (!run.frozen) {
        run.frozen = true; run.frozenWasRunning = run.timer.status === 'running';
        if (run.frozenWasRunning) { run.timer.remainingMs = Math.max(0, run.timer.endsAt - Date.now()); run.timer.status = 'paused'; }
        run.advanceAt = 0;
      } else {
        run.frozen = false;
        if (run.frozenWasRunning && run.timer.status === 'paused') { run.timer.endsAt = Date.now() + run.timer.remainingMs; run.timer.status = 'running'; }
        run.frozenWasRunning = false;
        if (run.phase === 'question' && run.timer.status === 'expired') run.advanceAt = Date.now() + 1600;
      }
      commit();
    },
    reset: async function () {
      var ok = await confirmD('Reset competition?', 'All progress is cleared and the quiz returns to the opening screen. Your questions are kept.', 'Reset Competition', true);
      if (!ok) return;
      run = QZ.defaultRun(); run.timer.durMs = quiz.timerSec * 1000; ui.jumpR = 0; ui.jumpQ = 0; ui.tab = 'setup'; showTab(); commit(); renderSetup(); toast('Competition reset.');
    },
    clearAll: async function () {
      var ok = await confirmD('Delete everything?', 'This removes the questions, logo and competition progress stored in this browser. This cannot be undone.', 'Delete Everything', true);
      if (!ok) return;
      quiz = QZ.defaultQuiz(); run = QZ.defaultRun(); ui.staging = null; ui.tab = 'setup'; showTab(); commit(); renderSetup(); toast('All data cleared.');
    }
  };

  /* ----- timer tick (Web Worker so it is never throttled in background tabs) ----- */
  function tick() {
    updateClock();
    if (run.frozen || run.phase !== 'question' || !quiz.confirmed) return;
    var now = Date.now();
    if (run.timer.status === 'running' && now >= run.timer.endsAt) {
      run.timer.status = 'expired'; run.timer.remainingMs = 0; run.advanceAt = now + 1600; commit();
    } else if (run.timer.status === 'expired' && run.advanceAt && now >= run.advanceAt) {
      run.advanceAt = 0; actions.next(true);
    }
  }
  try {
    var wk = new Worker(URL.createObjectURL(new Blob(['setInterval(function(){postMessage(1)},200)'], { type: 'text/javascript' })));
    wk.onmessage = tick;
  } catch (e) { setInterval(tick, 200); }

  function updateClock() {
    var el = $('liveClock');
    if (el) {
      var s = Math.ceil(remMs() / 1000);
      el.textContent = run.phase === 'question' || run.phase === 'roundEnd' ? s : '–';
      el.className = 'clock' + (run.phase === 'question' && s <= 5 && run.timer.status !== 'idle' ? ' crit' : run.timer.status === 'paused' ? ' paused' : '');
      var st = $('clockState');
      if (st) st.textContent = run.phase !== 'question' ? '' : ({ running: 'running', paused: 'paused', expired: "time's up", idle: 'ready' })[run.timer.status];
    }
    var d = $('dispStatus');
    if (d) {
      var ok = Date.now() - ui.lastPing < 6000;
      d.className = 'pill ' + (ok ? 'ok' : 'off');
      d.lastChild.textContent = ok ? 'Display: connected' : 'Display: not connected';
    }
  }

  /* =========================================================
     HEADER / TABS
  ========================================================= */
  function showTab() {
    $('viewSetup').hidden = ui.tab !== 'setup';
    $('viewLive').hidden = ui.tab !== 'live';
    var fv = $('viewFinalists'); if (fv) fv.hidden = ui.tab !== 'finalists';
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) { b.classList.toggle('active', b.getAttribute('data-tab') === ui.tab); });
    if (ui.tab === 'finalists') { if (window.QZFinalists) window.QZFinalists.render(); }
    else if (ui.tab === 'live') renderLive(); else renderSetup();
  }
  function renderHeader() {
    $('hdrTitle').textContent = quiz.title || 'Quiz Control Panel';
    $('btnMute').textContent = quiz.muted ? '🔇 Sound off' : '🔊 Sound on';
    $('frozenBanner').hidden = !run.frozen;
    updateClock();
  }

  /* =========================================================
     LIVE VIEW
  ========================================================= */
  function phaseName() {
    return ({ welcome: 'Opening screen', roundIntro: 'Round introduction', question: 'Question on screen', roundEnd: 'Round complete', recap: 'Round recap', complete: 'Competition complete', reveal: 'Answer reveal', revealSummary: 'Answer summary' })[run.phase] || run.phase;
  }
  function primary() {
    var p = run.phase, last = run.r >= rcount() - 1;
    switch (p) {
      case 'welcome': return { label: 'START COMPETITION', act: 'startComp' };
      case 'roundIntro': return { label: 'START ROUND ' + (run.r + 1), act: 'startRound' };
      case 'question': return { label: run.q >= curRound().questions.length - 1 ? 'FINISH ROUND ▶' : 'NEXT QUESTION ▶', act: 'next' };
      case 'roundEnd': return { label: last ? 'FINISH COMPETITION' : 'NEXT ROUND ▶', act: 'nextRound' };
      case 'recap': return { label: 'NEXT ▶', act: 'next' };
      case 'complete': return { label: 'SHOW CORRECT ANSWERS', act: 'showAnswers' };
      case 'reveal': return run.reveal.revealed ? { label: 'NEXT QUESTION ▶', act: 'next' } : { label: 'REVEAL ANSWER', act: 'revealToggle' };
      case 'revealSummary': return { label: '◀ BACK TO ANSWERS', act: 'backToReveal' };
    }
    return { label: '', act: '' };
  }
  function B(act, label, o) {
    o = o || {};
    return '<button class="btn ' + (o.cls || '') + '" data-act="' + act + '"' + (o.arg != null ? ' data-arg="' + o.arg + '"' : '') + (o.dis ? ' disabled' : '') + (o.title ? ' title="' + esc(o.title) + '"' : '') + '>' + label + '</button>';
  }

  function renderLive() {
    var host = $('viewLive');
    if (!quiz.confirmed) {
      host.innerHTML = '<div class="empty card"><h2>No quiz loaded yet</h2><p>Upload your Excel file (or load the demo quiz) and confirm it in Setup.</p><button class="btn primary lg" data-go="setup">Go to Setup</button></div>';
      return;
    }
    var p = run.phase, f = run.frozen, ts = run.timer.status;
    var inQ = p === 'question', pr = primary();
    var v = view(), rd = quiz.rounds[v.r];
    var total = totalQ(), done = doneQ(), pct = total ? Math.round(done / total * 100) : 0;

    // preview
    var prev = '';
    if (rd && (p === 'question' || p === 'recap' || p === 'reveal')) {
      var qq = rd.questions[v.q];
      prev = '<div class="pv-q">' + esc(qq.q) + '</div><div class="pv-opts">' + qq.opts.map(function (o, i) {
        var L2 = 'ABCD'[i], key = ui.hostKey && qq.ans === L2;
        return '<div class="pv-o' + (key ? ' key' : '') + '"><b>' + L2 + '</b> ' + esc(o) + (key ? ' <span class="keytag">✓ answer</span>' : '') + '</div>';
      }).join('') + '</div>';
    } else {
      prev = '<div class="pv-msg">' + esc(phaseName()) + (p === 'roundIntro' || p === 'roundEnd' ? ' – ' + esc(roundLabel(run.r)) : '') + '</div>';
    }
    var vLabel = rd && (p === 'question' || p === 'recap' || p === 'reveal') ? 'Round ' + (v.r + 1) + ' · Question ' + (v.q + 1) + '/' + rd.questions.length : (rd ? roundLabel(run.r) : '');

    // jump selects
    var jr = Math.min(+ui.jumpR, rcount() - 1);
    var jrd = quiz.rounds[(p === 'recap' ? run.recap.r : jr)] || rd;
    var jumpRoundSel = '<select id="jumpR"' + (p === 'recap' ? ' disabled' : '') + '>' + rounds().map(function (r, i) { return '<option value="' + i + '"' + ((p === 'recap' ? run.recap.r : jr) === i ? ' selected' : '') + '>' + esc(roundLabel(i)) + '</option>'; }).join('') + '</select>';
    var jumpQSel = '<select id="jumpQ">' + jrd.questions.map(function (_, i) { return '<option value="' + i + '"' + (+ui.jumpQ === i ? ' selected' : '') + '>Question ' + (i + 1) + '</option>'; }).join('') + '</select>';
    var canJump = !f && ['roundIntro', 'question', 'roundEnd', 'recap', 'reveal'].indexOf(p) >= 0;

    // recap buttons
    var recapBtns = rounds().map(function (r, i) { return B('recap', 'Round ' + (i + 1), { arg: i, dis: f || !recapAvail(i) || p === 'recap', cls: 'sm' }); }).join('');

    var nav = '';
    nav += '<div class="grp"><h4>Competition</h4><div class="row">' +
      B('startComp', 'Start Competition', { dis: p !== 'welcome' }) +
      B('startRound', 'Start Round', { dis: f || p !== 'roundIntro' }) +
      B('nextRound', 'Move to Next Round', { dis: f || p !== 'roundEnd' }) +
      B('endComp', 'End Competition', { cls: 'danger-o', dis: ['welcome', 'complete'].indexOf(p) >= 0 }) + '</div></div>';
    nav += '<div class="grp"><h4>Questions</h4><div class="row">' +
      B('prev', '◀ Previous', { dis: f || ['question', 'recap', 'reveal'].indexOf(p) < 0 }) +
      B('next', 'Next ▶', { dis: f || ['roundIntro', 'question', 'roundEnd', 'recap', 'reveal'].indexOf(p) < 0 }) +
      B('skip', 'Skip Question ⏭', { dis: f || ['question', 'recap'].indexOf(p) < 0 }) + '</div></div>';
    nav += '<div class="grp"><h4>Timer</h4><div class="row">' +
      B('startTimer', 'Start Timer', { dis: f || !inQ || ts !== 'idle' }) +
      B('pause', '⏸ Pause', { dis: f || !inQ || ts !== 'running' }) +
      B('resume', '▶ Resume', { dis: f || !inQ || ts !== 'paused' }) +
      B('restart', '↺ Restart Timer', { dis: f || !inQ }) + '</div></div>';
    nav += '<div class="grp"><h4>Jump to a question</h4><div class="row jump">' + jumpRoundSel + jumpQSel + B('jump', 'Go', { dis: !canJump }) + '</div></div>';
    nav += '<div class="grp"><h4>Round recap <span class="hint">(no timer – manual only)</span></h4><div class="row">' +
      (p === 'roundEnd' ? B('recap', '↺ REPLAY ROUND RECAP', { cls: 'gold lg', arg: run.r, dis: f }) : '') +
      (p === 'recap' ? B('exitRecap', '✕ Exit Recap', { cls: 'gold' }) : '') + '</div>' +
      '<div class="row" style="margin-top:6px"><span class="lbl">Replay:</span>' + recapBtns + '</div></div>';
    nav += '<div class="grp"><h4>Answer reveal <span class="hint">(after the competition)</span></h4><div class="row">' +
      B('showAnswers', '★ Show Correct Answers', { cls: 'gold', dis: p !== 'complete' }) +
      B('revealToggle', run.reveal.revealed ? 'Hide Answer' : 'Reveal Answer', { dis: f || p !== 'reveal' }) +
      B('exitReveal', 'Exit Reveal', { dis: p !== 'reveal' && p !== 'revealSummary' }) + '</div>' +
      '<div class="row" style="margin-top:6px"><select id="sumScope"' + (['reveal', 'revealSummary'].indexOf(p) < 0 ? ' disabled' : '') + '><option value="all">All rounds</option>' +
      rounds().map(function (r, i) { return '<option value="' + i + '"' + (String(ui.sumScope) === String(i) ? ' selected' : '') + '>' + esc(roundLabel(i)) + '</option>'; }).join('') + '</select>' +
      B('summary', 'Show Answer Summary', { dis: ['reveal', 'revealSummary'].indexOf(p) < 0 }) + '</div></div>';

    host.innerHTML =
      '<div class="live-grid">' +
      '<div class="col">' +
      '<div class="card status">' +
        '<div class="stat"><span>Phase</span><b>' + esc(phaseName()) + '</b></div>' +
        '<div class="stat"><span>Round</span><b>' + (run.r + 1) + ' / ' + rcount() + '</b></div>' +
        '<div class="stat"><span>Question</span><b>' + (inQ || p === 'roundEnd' ? (run.q + 1) + ' / ' + curRound().questions.length : '–') + '</b></div>' +
        '<div class="stat clockbox"><span>Time left <em id="clockState"></em></span><b id="liveClock" class="clock">–</b></div>' +
        '<div class="stat wide"><span>Completed ' + done + ' of ' + total + ' questions (' + pct + '%)</span><div class="bar"><i style="width:' + pct + '%"></i></div></div>' +
      '</div>' +
      '<div class="card preview"><div class="pv-head"><span>Audience is seeing</span><b>' + esc(vLabel) + '</b>' +
        '<label class="chk"><input type="checkbox" id="hostKey"' + (ui.hostKey ? ' checked' : '') + '> show answer key to me</label></div>' + prev + '</div>' +
      '<div class="card main-act">' + (pr.label ? B(pr.act, pr.label, { cls: 'primary huge', dis: f && pr.act !== 'showAnswers' }) : '') +
        '<div class="hintline">Enter = main action · Space = pause/resume · ← → = previous / next · R = restart timer · F = open display · M = mute · X = freeze</div></div>' +
      '<div class="card emerg">' + (f
        ? B('freeze', '▶ RESUME QUIZ', { cls: 'gold huge' })
        : B('freeze', '⏸ FREEZE QUIZ', { cls: 'freeze huge', dis: p === 'welcome' || p === 'complete' })) +
        '<div class="hintline">Emergency stop: pauses the timer, locks all controls and shows “Technical pause” to the audience. No progress is lost.</div></div>' +
      '</div>' +
      '<div class="col"><div class="card controls">' + nav + '</div>' +
      '<div class="card small"><div class="row">' + B('reset', '↺ Reset Competition', { cls: 'danger-o' }) + B('toSetup', '⚙ Setup', {}) + '</div></div></div>' +
      '</div>';
    updateClock();
  }

  /* =========================================================
     SETUP VIEW
  ========================================================= */
  function renderSetup() {
    var host = $('viewSetup');
    var live = isLive();
    var h = '';
    if (live) {
      h += '<div class="card warn-card"><b>A competition is in progress.</b> Questions are locked to protect the live event. Go to <button class="btn sm" data-go="live">Live Control</button> or reset the competition below to edit questions.</div>';
    }
    // 1 details
    h += '<section class="card"><h2><span class="num">1</span> Competition details</h2><div class="form">' +
      '<label>Competition name<input id="fTitle" type="text" maxlength="90" value="' + esc(quiz.title) + '" placeholder="e.g. Inter-School Quiz Championship"></label>' +
      '<label>Timer per question (seconds)<input id="fTimer" type="number" min="5" max="120" value="' + quiz.timerSec + '"></label>' +
      '<div class="logo-box"><div class="logo-prev">' + (quiz.logo ? '<img src="' + quiz.logo + '" alt="logo">' : '<span>No logo</span>') + '</div>' +
      '<div class="logo-btns"><label class="btn sm file">Upload logo<input id="fLogo" type="file" accept="image/*" hidden></label>' + (quiz.logo ? '<button class="btn sm danger-o" data-act="removeLogo">Remove</button>' : '') + '<div class="hint">PNG with transparent background looks best.</div></div></div>' +
      '<div class="sound-box"><button class="btn sm" data-act="toggleMute">' + (quiz.muted ? '🔇 Sound off' : '🔊 Sound on') + '</button><button class="btn sm" data-act="testSound">Test sound</button></div>' +
      '</div></section>';

    // 2 questions
    var info = quiz.confirmed ? '<b>' + totalQ() + ' questions</b> in <b>' + rcount() + ' round' + (rcount() > 1 ? 's' : '') + '</b> loaded and confirmed.' : 'No questions confirmed yet.';
    h += '<section class="card"><h2><span class="num">2</span> Questions</h2><div class="status-line">' + info + '</div>' +
      '<div class="drop ' + (live ? 'disabled' : '') + '" id="drop"><div class="drop-t">📄 Drag &amp; drop your Excel (.xlsx) or CSV file here</div><div class="drop-s">or</div>' +
      '<label class="btn primary file' + (live ? ' disabled' : '') + '">Choose file…<input id="fQuiz" type="file" accept=".xlsx,.xls,.csv" hidden' + (live ? ' disabled' : '') + '></label></div>' +
      (ui.uploadError ? '<div class="err-box">⚠ ' + esc(ui.uploadError) + '</div>' : '') +
      '<div class="row mt">' +
      '<button class="btn" data-act="template">⬇ Download Excel template</button>' +
      '<button class="btn" data-act="demo"' + (live ? ' disabled' : '') + '>★ Load demo quiz (5 rounds × 10)</button>' +
      (quiz.confirmed ? '<button class="btn" data-act="editQ"' + (live ? ' disabled' : '') + '>✎ Review / edit questions</button><button class="btn" data-act="exportX">⬇ Export .xlsx</button><button class="btn" data-act="exportC">⬇ Export .csv</button>' : '') +
      '</div></section>';

    // staging
    if (ui.staging) h += stagingHTML();

    // 3 confirmed quiz
    if (quiz.confirmed && !ui.staging) {
      h += '<section class="card"><h2><span class="num">3</span> Quiz overview</h2><div class="rounds">' +
        quiz.rounds.map(function (r, i) {
          return '<div class="rbox' + (i >= rcount() ? ' off' : '') + '"><b>Round ' + (i + 1) + '</b><span>' + esc(r.name || '(no name)') + '</span><em>' + r.questions.length + ' questions</em></div>';
        }).join('') + '</div>' +
        '<div class="form"><label>Rounds to play<select id="fRounds"' + (live ? ' disabled' : '') + '>' +
        quiz.rounds.map(function (_, i) { return '<option value="' + (i + 1) + '"' + (rcount() === i + 1 ? ' selected' : '') + '>' + (i + 1) + ' round' + (i ? 's' : '') + '</option>'; }).join('') + '</select></label></div>' +
        '<div class="row mt"><button class="btn primary lg" data-go="live">Continue to Live Control →</button></div></section>';
    }

    h += '<section class="card"><h2>Danger zone</h2><div class="row"><button class="btn danger-o" data-act="reset">↺ Reset competition (keep questions)</button><button class="btn danger-o" data-act="clearAll">🗑 Delete all data</button></div></section>';
    host.innerHTML = h;
    wireSetup();
    if (ui.staging) validateStaging();
  }

  function stagingHTML() {
    var st = ui.staging;
    var rows = st.rows.map(function (r) {
      return '<tr data-id="' + r.id + '"><td class="ln">' + (r.line || '·') + '</td>' +
        ['round:7', 'num:4', 'q:30', 'a:14', 'b:14', 'c:14', 'd:14', 'ans:3'].map(function (spec) {
          var parts = spec.split(':'), f = parts[0];
          return '<td><input data-f="' + f + '" data-id="' + r.id + '" value="' + esc(r[f]) + '" style="width:' + parts[1] + 'em"></td>';
        }).join('') + '<td><button class="x" data-del="' + r.id + '" title="Delete row">✕</button></td></tr>';
    }).join('');
    return '<section class="card" id="stagingCard"><h2><span class="num">✓</span> Preview &amp; edit <small>' + esc(st.source) + '</small></h2>' +
      '<div class="chips" id="vChips"></div><div id="vIssues"></div>' +
      '<div class="tbl-wrap"><table class="grid"><thead><tr><th>Row</th><th>Round</th><th>Q#</th><th>Question</th><th>Option A</th><th>Option B</th><th>Option C</th><th>Option D</th><th>Ans</th><th></th></tr></thead><tbody id="gridBody">' + rows + '</tbody></table></div>' +
      '<div class="row mt"><button class="btn sm" data-act="addRow">+ Add row</button></div>' +
      '<div id="rnames" class="rnames"></div>' +
      '<div class="row mt"><button class="btn primary lg" id="btnConfirmImport" data-act="confirmImport">Confirm &amp; load quiz</button><button class="btn" data-act="cancelImport">Cancel</button></div></section>';
  }

  function validateStaging() {
    var st = ui.staging; if (!st) return;
    var v = QZExcel.validate(st.rows); st.v = v;
    var seenMsg = {}; v.errors = v.errors.filter(function (e) { return e.id && e.field ? true : true; });
    var uniq = v.errors.filter(function (e) { if (seenMsg[e.msg]) return false; seenMsg[e.msg] = 1; return true; });
    var chips = '<span class="chip">' + v.stats.rows + ' questions</span><span class="chip">' + v.stats.rounds + ' round' + (v.stats.rounds === 1 ? '' : 's') + '</span>' +
      '<span class="chip ' + (v.errors.length ? 'bad' : 'good') + '">' + v.errors.length + ' error' + (v.errors.length === 1 ? '' : 's') + '</span>' +
      '<span class="chip ' + (v.warnings.length ? 'warn' : 'good') + '">' + v.warnings.length + ' warning' + (v.warnings.length === 1 ? '' : 's') + '</span>';
    $('vChips').innerHTML = chips;
    var iss = '';
    if (v.errors.length) iss += '<div class="issues bad"><b>Fix these before continuing:</b><ul>' + uniq.slice(0, 40).map(function (e) { return '<li>' + esc(e.msg) + '</li>'; }).join('') + (uniq.length > 40 ? '<li>…and ' + (uniq.length - 40) + ' more</li>' : '') + '</ul></div>';
    if (v.warnings.length) iss += '<div class="issues warn"><b>Warnings:</b><ul>' + v.warnings.map(function (e) { return '<li>' + esc(e.msg) + '</li>'; }).join('') + '</ul></div>';
    if (!v.errors.length) iss += '<div class="issues good">✓ Everything looks valid. Review the table and press “Confirm &amp; load quiz”.</div>';
    $('vIssues').innerHTML = iss;
    Array.prototype.forEach.call(document.querySelectorAll('#gridBody input'), function (i) { i.classList.remove('bad'); i.title = ''; });
    v.errors.forEach(function (e) {
      if (!e.id || !e.field) return;
      var el = document.querySelector('#gridBody input[data-id="' + e.id + '"][data-f="' + e.field + '"]');
      if (el) { el.classList.add('bad'); el.title = e.msg; }
    });
    $('btnConfirmImport').disabled = !!v.errors.length;
    // round names
    var present = {};
    st.rows.forEach(function (r) { var n = QZExcel.roundNo(r.round); if (n >= 1 && n <= L.rounds) present[n] = true; });
    var rn = Object.keys(present).map(Number).sort();
    var box = $('rnames');
    var focusedName = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-rn');
    if (!focusedName) {
      box.innerHTML = rn.length ? '<h4>Round names <span class="hint">(optional – shown on the big screen)</span></h4><div class="rn-grid">' + rn.map(function (n) {
        return '<label>Round ' + n + '<input data-rn="' + n + '" type="text" maxlength="40" value="' + esc(st.names[n] || '') + '" placeholder="e.g. Science"></label>';
      }).join('') + '</div>' : '';
    }
  }

  function wireSetup() {
    var host = $('viewSetup');
    var t = $('fTitle'); if (t) t.oninput = function () { quiz.title = t.value; persist(); renderHeader(); };
    var tm = $('fTimer'); if (tm) tm.onchange = function () {
      var n = Math.round(+tm.value); if (!(n >= 5 && n <= 120)) { n = Math.min(120, Math.max(5, n || 20)); tm.value = n; toast('Timer must be between 5 and 120 seconds.', 'warn'); }
      quiz.timerSec = n; if (run.timer.status === 'idle') run.timer.remainingMs = n * 1000; persist();
    };
    var lg = $('fLogo'); if (lg) lg.onchange = function () { if (lg.files[0]) loadLogo(lg.files[0]); };
    var fq = $('fQuiz'); if (fq) fq.onchange = function () { if (fq.files[0]) handleQuizFile(fq.files[0]); fq.value = ''; };
    var dz = $('drop');
    if (dz) {
      ['dragenter', 'dragover'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('over'); }); });
      ['dragleave', 'drop'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('over'); }); });
      dz.addEventListener('drop', function (e) { if (isLive()) return; var f = e.dataTransfer.files[0]; if (f) handleQuizFile(f); });
    }
    var fr = $('fRounds'); if (fr) fr.onchange = function () { quiz.activeRounds = +fr.value; persist(); renderSetup(); };
    var gb = $('gridBody');
    if (gb) {
      gb.addEventListener('input', function (e) {
        var i = e.target; if (!i.getAttribute('data-id')) return;
        var row = ui.staging.rows.find(function (r) { return r.id === +i.getAttribute('data-id'); });
        if (row) { row[i.getAttribute('data-f')] = i.value; validateStaging(); }
      });
    }
    var rn = $('rnames');
    if (rn) rn.addEventListener('input', function (e) { var n = e.target.getAttribute('data-rn'); if (n) ui.staging.names[n] = e.target.value; });
  }

  async function handleQuizFile(file) {
    ui.uploadError = '';
    try {
      var res = await QZExcel.parseFile(file);
      ui.staging = { rows: res.rows, names: res.roundNames, source: file.name };
      renderSetup();
      var c = $('stagingCard'); c && c.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      ui.uploadError = err.message || String(err);
      renderSetup();
    }
  }
  function loadLogo(file) {
    var img = new Image(), url = URL.createObjectURL(file);
    img.onload = function () {
      var max = 700, s = Math.min(1, max / Math.max(img.width, img.height));
      var c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      quiz.logo = c.toDataURL('image/png'); URL.revokeObjectURL(url); persist(); renderSetup(); toast('Logo updated.');
    };
    img.onerror = function () { toast('Could not read that image.', 'warn'); };
    img.src = url;
  }
  function demoRows() {
    var rows = [], id = 1, names = {};
    QZ_SAMPLE.rounds.forEach(function (rd, ri) {
      names[ri + 1] = rd.name;
      rd.qs.forEach(function (q, qi) { rows.push({ id: id++, line: 0, round: 'Round ' + (ri + 1), num: String(qi + 1), q: q[0], a: q[1], b: q[2], c: q[3], d: q[4], ans: q[5] }); });
    });
    return { rows: rows, names: names };
  }

  /* setup-tab button actions */
  var setupActions = {
    template: function () { QZExcel.downloadTemplate(); },
    exportX: function () { QZExcel.exportQuiz(quiz, 'xlsx'); },
    exportC: function () { QZExcel.exportQuiz(quiz, 'csv'); },
    demo: function () {
      if (isLive()) return;
      var d = demoRows();
      ui.staging = { rows: d.rows, names: d.names, source: 'Demo quiz', demo: true };
      if (!quiz.title || quiz.title === 'Quiz Competition') { quiz.title = QZ_SAMPLE.title; persist(); }
      renderSetup(); var c = $('stagingCard'); c && c.scrollIntoView({ behavior: 'smooth' });
    },
    editQ: function () {
      if (isLive()) return;
      var names = {}; quiz.rounds.forEach(function (r, i) { if (r.name) names[i + 1] = r.name; });
      ui.staging = { rows: QZExcel.quizToRows(quiz), names: names, source: 'Current quiz' };
      renderSetup(); var c = $('stagingCard'); c && c.scrollIntoView({ behavior: 'smooth' });
    },
    addRow: function () {
      var st = ui.staging, id = st.rows.reduce(function (m, r) { return Math.max(m, r.id); }, 0) + 1;
      var last = st.rows[st.rows.length - 1];
      var rn = last ? last.round : 'Round 1', num = last && /^\d+$/.test(last.num) ? String(+last.num + 1) : '1';
      st.rows.push({ id: id, line: 0, round: rn, num: num, q: '', a: '', b: '', c: '', d: '', ans: '' });
      renderSetup();
    },
    cancelImport: function () { ui.staging = null; ui.uploadError = ''; renderSetup(); },
    confirmImport: async function () {
      var st = ui.staging, v = st.v || QZExcel.validate(st.rows);
      if (v.errors.length) return;
      if (v.warnings.length) {
        var ok = await confirmD('Continue with warnings?', v.warnings.length + ' warning(s) – for example a round with fewer than 10 questions. The quiz will play with the questions provided.', 'Load quiz', false);
        if (!ok) return;
      }
      quiz.rounds = v.rounds.map(function (b) { return { name: (st.names[b.no] || '').trim(), questions: b.questions }; });
      quiz.activeRounds = quiz.rounds.length; quiz.confirmed = true;
      run = QZ.defaultRun(); run.timer.durMs = quiz.timerSec * 1000; ui.jumpR = 0; ui.jumpQ = 0;
      ui.staging = null; ui.uploadError = ''; persist(); renderHeader(); renderSetup();
      toast('Quiz loaded: ' + totalQ() + ' questions in ' + rcount() + ' rounds.');
    },
    removeLogo: function () { quiz.logo = null; persist(); renderSetup(); },
    toggleMute: function () { toggleMute(); renderSetup(); },
    testSound: function () { Sfx.setMuted(false); Sfx.unlock(); Sfx.test(); Sfx.setMuted(quiz.muted); if (quiz.muted) toast('Sound is currently muted.'); }
  };
  function toggleMute() { quiz.muted = !quiz.muted; persist(); renderHeader(); }

  /* =========================================================
     EVENT WIRING
  ========================================================= */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-tab')) { ui.tab = t.getAttribute('data-tab'); showTab(); return; }
    if (t.hasAttribute('data-go')) { ui.tab = t.getAttribute('data-go'); showTab(); window.scrollTo(0, 0); return; }
    if (t.hasAttribute('data-del')) {
      var id = +t.getAttribute('data-del'); ui.staging.rows = ui.staging.rows.filter(function (r) { return r.id !== id; }); renderSetup(); return;
    }
    var act = t.getAttribute('data-act');
    if (!act) return;
    var arg = t.getAttribute('data-arg');
    if (act === 'toSetup') { ui.tab = 'setup'; showTab(); return; }
    if (setupActions[act]) setupActions[act]();
    else if (actions[act]) actions[act](arg);
    t.blur();
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'jumpR') { ui.jumpR = +t.value; ui.jumpQ = 0; renderLive(); }
    else if (t.id === 'jumpQ') ui.jumpQ = +t.value;
    else if (t.id === 'sumScope') ui.sumScope = t.value;
    else if (t.id === 'hostKey') { ui.hostKey = t.checked; renderLive(); }
  });
  $('btnMute').onclick = toggleMute;
  $('btnHelp').onclick = showHelp;
  $('btnOpenDisplay').onclick = openDisplay;

  function openDisplay() {
    try {
      if (ui.displayWin && !ui.displayWin.closed) { ui.displayWin.focus(); return; }
      ui.displayWin = window.open('display.html', 'qz_display', 'popup=yes,width=1280,height=720');
      if (!ui.displayWin) toast('Pop-up blocked. Allow pop-ups for this page, or open display.html in a second window manually.', 'warn');
      else toast('Display opened. Drag it to the projector screen and press F (or double-click) for full screen.');
    } catch (e) { toast('Could not open the display window.', 'warn'); }
  }
  function showHelp() {
    var rows = [['Space', 'Pause / resume timer (reveal the answer in Answer Reveal mode)'], ['→  Right arrow', 'Next question'], ['←  Left arrow', 'Previous question'], ['Enter', 'Main action (start round, next round, reveal …)'], ['R', 'Restart timer'], ['X', 'Freeze / resume quiz (emergency)'], ['M', 'Mute / unmute sound'], ['F', 'Open the audience display (press F in the display window for full screen)'], ['Esc', 'Close dialogs / exit full screen']];
    dialog({ title: 'Keyboard shortcuts', cancelText: null, confirmText: 'Close', html: '<table class="keys">' + rows.map(function (r) { return '<tr><td><kbd>' + esc(r[0]) + '</kbd></td><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</table><p class="hint">Shortcuts are ignored while you are typing in a text box.</p>' });
  }

  /* ----- keyboard shortcuts ----- */
  function typing(t) { return t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable); }
  document.addEventListener('keydown', function (e) {
    if (modalOpen || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    var k = e.key, handled = true;
    var live = ui.tab === 'live' && quiz.confirmed;
    if (k === 'f' || k === 'F') openDisplay();
    else if (k === 'm' || k === 'M') toggleMute();
    else if (!live) handled = false;
    else if (k === ' ' || e.code === 'Space') actions.toggleTimer();
    else if (k === 'ArrowRight') actions.next();
    else if (k === 'ArrowLeft') actions.prev();
    else if (k === 'r' || k === 'R') actions.restart();
    else if (k === 'x' || k === 'X') actions.freeze();
    else if (k === 'Enter') { var pr = primary(); if (pr.act && actions[pr.act]) actions[pr.act](); }
    else handled = false;
    if (handled) { e.preventDefault(); if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur(); }
  });
  document.addEventListener('keyup', function (e) { if (!modalOpen && !typing(e.target) && e.code === 'Space') e.preventDefault(); });

  /* ----- protect a live event from accidental refresh / navigation ----- */
  addEventListener('beforeunload', function (e) {
    if (quiz.confirmed && run.phase !== 'welcome') { e.preventDefault(); e.returnValue = ''; }
  });
  // first user gesture unlocks audio in this window too (used for "Test sound")
  document.addEventListener('pointerdown', function () { Sfx.unlock(); }, { once: true });

  /* ----- boot ----- */
  Sfx.setMuted(quiz.muted);
  renderHeader(); showTab(); publish();
  if (restoredNote) setTimeout(function () { toast(restoredNote, 'warn'); }, 400);
  window.__qz = { get quiz() { return quiz; }, get run() { return run; }, actions: actions };
})();
