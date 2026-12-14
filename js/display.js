/* Audience display: renders whatever state the control panel publishes */
(function () {
  var esc = QZ.esc, pad = QZ.pad;
  var stage = document.getElementById('stage');
  var screen = document.getElementById('screen');
  var hint = document.getElementById('hint');
  var S = null;               // latest published state
  var lastTs = 0;
  var curKey = '';
  var lastTimerId = -1, lastSec = null, buzzedFor = -1;
  var CIRC = 2 * Math.PI * 150;

  /* ---------- stage scaling ---------- */
  function fit() {
    var s = Math.min(innerWidth / 1920, innerHeight / 1080);
    stage.style.transform = 'translate(-50%,-50%) scale(' + s + ')';
  }
  addEventListener('resize', fit); fit();

  /* ---------- receiving state ---------- */
  function accept(pub) {
    if (!pub || !pub.ts || pub.ts < lastTs) return;
    lastTs = pub.ts;
    S = pub;
    Sfx.setMuted(S.muted);
    render();
  }
  if (QZ.channel) QZ.channel.onmessage = function (ev) {
    var m = ev.data || {};
    if (m.type === 'state') accept(m.pub);
  };
  addEventListener('storage', function (e) {
    if (e.key === QZ.KEYS.pub && e.newValue) { try { accept(JSON.parse(e.newValue)); } catch (x) {} }
  });
  function send(msg) { try { if (QZ.channel) QZ.channel.postMessage(msg); } catch (e) {} }
  var initial = QZ.loadJSON(QZ.KEYS.pub, null);
  if (initial) accept(initial); else render();
  send({ type: 'hello' });
  setInterval(function () { send({ type: 'ping' }); }, 2000);

  /* ---------- helpers ---------- */
  function fontFor(len, steps) { for (var i = 0; i < steps.length; i++) if (len <= steps[i][0]) return steps[i][1]; return steps[steps.length - 1][1]; }

  function bgTitleHTML(title) {
    var size = fontFor((title || '').length, [[18, 150], [30, 120], [48, 96], [70, 76], [999, 62]]);
    return '<div class="title" style="font-size:' + size + 'px"><span class="shimmer gold-text">' + esc(title) + '</span></div>';
  }

  /* ---------- screens ---------- */
  function welcomeHTML() {
    var canStart = S && S.confirmed && S.phase === 'welcome';
    return '<div class="scr welcome">' +
      (S && S.logo ? '<img class="logo" src="' + S.logo + '" alt="">' : '') +
      '<div class="tag">Live Quiz Competition</div>' +
      bgTitleHTML(S ? S.title : 'Quiz Competition') +
      '<div class="underline"></div>' +
      (canStart ? '<button class="start-btn" id="startBtn">Start Quiz</button>' : '<div class="standby">Starting soon…</div>') +
      '</div>';
  }
  function roundIntroHTML() {
    return '<div class="scr round-screen"><div class="sweep"></div><div class="sweep s2"></div>' +
      '<div class="round-word">Round</div>' +
      '<div class="round-num gold-text">' + S.roundNo + '</div>' +
      (S.roundName ? '<div class="round-name blue-text">' + esc(S.roundName) + '</div>' : '') +
      '<div class="round-meta"><div class="chip">' + S.total + ' questions</div><div class="chip">' + S.timerSec + ' seconds each</div></div>' +
      '</div>';
  }
  function roundEndHTML() {
    return '<div class="scr round-screen"><div class="sweep"></div>' +
      '<div class="complete-ring">✓</div>' +
      '<div class="round-word" style="font-size:80px;letter-spacing:26px;margin-right:-26px">Round ' + S.roundNo + '</div>' +
      '<div class="round-name gold-text" style="font-size:130px">Complete</div>' +
      (S.roundName ? '<div class="round-meta"><div class="chip">' + esc(S.roundName) + '</div></div>' : '') +
      '</div>';
  }
  function questionHTML(mode) {
    var q = S.question || { text: '', opts: ['', '', '', ''] };
    var qSize = fontFor(q.text.length, [[55, 70], [100, 60], [150, 50], [210, 43], [999, 36]]);
    var maxOpt = Math.max.apply(null, q.opts.map(function (o) { return o.length; }));
    var oSize = fontFor(maxOpt, [[16, 46], [30, 40], [50, 34], [80, 29], [999, 25]]);
    var pips = (S.pips || []).map(function (p, i) { return '<div class="pip ' + (i === S.qIndex ? 'cur' : p) + '"></div>'; }).join('');
    var badge = mode === 'recap' ? '<div class="badge recap">Recap · Round ' + S.roundNo + '</div>' : '<div class="badge">Round ' + S.roundNo + '</div>';
    var right;
    if (mode === 'recap') {
      right = '<div class="recap-badge"><div class="ic">↺</div><div class="t">RECAP</div></div>';
    } else if (mode === 'reveal') {
      right = '<div class="recap-badge" style="box-shadow:0 0 0 14px rgba(255,200,61,.55),0 0 80px rgba(255,200,61,.4)"><div class="ic" style="animation:none">★</div><div class="t">ANSWER</div></div>';
    } else {
      right = '<div class="timer" id="timer"><svg viewBox="0 0 400 400"><circle class="trk" cx="200" cy="200" r="150"/><circle class="prg" id="tring" cx="200" cy="200" r="150" stroke-dasharray="' + CIRC.toFixed(2) + '" stroke-dashoffset="0"/></svg>' +
        '<div class="num"><span id="tnum">' + S.timerSec + '</span><small>seconds</small></div></div><div class="timer-label" id="tlabel"></div>';
    }
    var opts = q.opts.map(function (o, i) {
      var L = 'ABCD'[i];
      return '<div class="opt' + (S.correct === L ? ' correct' : '') + '" style="font-size:' + oSize + 'px"><div class="let">' + L + '</div><div class="txt">' + esc(o) + '</div></div>';
    }).join('');
    return '<div class="scr">' +
      '<div class="q-top"><div class="q-round">' + badge + (S.roundName ? '<div class="rname">' + esc(S.roundName) + '</div>' : '') + '</div>' +
      '<div class="q-count">' + pad(S.qNum) + ' <small>/ ' + pad(S.total) + '</small></div></div>' +
      '<div class="q-left"><div class="q-card" style="font-size:' + qSize + 'px">' + esc(q.text) + '</div><div class="opts' + (S.revealed ? ' revealed' : '') + '" id="opts">' + opts + '</div></div>' +
      '<div class="q-right">' + right + '</div>' +
      (mode === 'question' || mode === 'recap' || mode === 'reveal' ? '<div class="q-pips">' + pips + '</div>' : '') +
      '</div>';
  }
  function completeHTML() {
    var conf = '';
    var cols = ['#2f7bff', '#8b3dff', '#ffc83d', '#19d3ff', '#d13dff', '#ff9f1c'];
    for (var i = 0; i < 70; i++) {
      conf += '<span class="confetti" style="left:' + (Math.random() * 100).toFixed(1) + '%;background:' + cols[i % cols.length] + ';animation-duration:' + (4 + Math.random() * 5).toFixed(1) + 's;animation-delay:-' + (Math.random() * 8).toFixed(1) + 's;transform:rotate(' + Math.floor(Math.random() * 360) + 'deg)"></span>';
    }
    return '<div class="scr round-screen">' + conf +
      (S.logo ? '<img class="logo" style="max-height:200px" src="' + S.logo + '" alt="">' : '') +
      '<div class="big-title gold-text">Competition<br>Complete</div>' +
      '<div class="sub-title">Thank you for taking part</div>' +
      '<div class="round-meta" style="margin-top:40px"><div class="chip">' + esc(S.title) + '</div></div></div>';
  }
  function summaryHTML() {
    var sm = S.summary || { rounds: [] };
    var single = sm.rounds.length === 1;
    var head = single ? 'Round ' + sm.rounds[0].no + ' — Correct Answers' : 'Correct Answers';
    var cols = sm.rounds.map(function (rd, ci) {
      var rows = rd.items.map(function (it) {
        if (single) {
          return '<div class="sum-row"><div class="n">' + pad(it.n) + '</div><div class="l">' + it.ans + '</div><div class="qq"><div class="qt">' + esc(it.q) + '</div><div class="qa">' + esc(it.text) + '</div></div></div>';
        }
        return '<div class="sum-row"><div class="n">' + pad(it.n) + '</div><div class="l">' + it.ans + '</div><div class="a">' + esc(it.text) + '</div></div>';
      }).join('');
      return '<div class="sum-col" style="animation-delay:' + (ci * 0.12) + 's"><h3>R' + rd.no + (rd.name ? ' · ' + esc(rd.name) : '') + '</h3>' + rows + '</div>';
    }).join('');
    return '<div class="scr"><div class="sum-head gold-text">' + esc(head) + '</div>' +
      '<div class="sum-cols ' + (single ? 'sum-single' : '') + '" style="grid-template-columns:repeat(' + (single ? 1 : sm.rounds.length) + ',1fr)">' + cols + '</div></div>';
  }

  /* ---------- render ---------- */
  function keyOf() {
    if (!S) return 'none';
    var p = S.phase;
    if (p === 'question' || p === 'recap' || p === 'reveal') return p + '|' + S.r + '|' + S.q + '|' + S.total;
    if (p === 'roundIntro' || p === 'roundEnd') return p + '|' + S.r;
    if (p === 'revealSummary') return p + '|' + (S.summary ? S.summary.scope : '');
    if (p === 'welcome') return 'welcome|' + (S.confirmed ? 1 : 0) + '|' + S.title + '|' + (S.logo ? S.logo.length : 0);
    return p;
  }
  function render() {
    if (!S) { var k0 = 'empty'; if (curKey !== k0) { curKey = k0; screen.innerHTML = '<div class="scr welcome"><div class="standby">Waiting for control panel…</div></div>'; } return; }
    var key = keyOf();
    if (key !== curKey) {
      var prev = curKey; curKey = key;
      var html;
      switch (S.phase) {
        case 'roundIntro': html = roundIntroHTML(); Sfx.stinger(); break;
        case 'roundEnd': html = roundEndHTML(); Sfx.fanfare(); break;
        case 'question': html = questionHTML('question'); if (prev.indexOf('question') !== 0) Sfx.whoosh(); break;
        case 'recap': html = questionHTML('recap'); break;
        case 'reveal': html = questionHTML('reveal'); break;
        case 'complete': html = completeHTML(); Sfx.fanfare(); break;
        case 'revealSummary': html = summaryHTML(); break;
        default: html = welcomeHTML();
      }
      screen.innerHTML = html;
      var sb = document.getElementById('startBtn');
      if (sb) sb.addEventListener('click', function () { Sfx.unlock(); send({ type: 'cmd', cmd: 'start' }); });
    }
    // dynamic bits that must not rebuild the screen
    stage.classList.toggle('frozen', !!S.frozen);
    var opts = document.getElementById('opts');
    if (opts && S.phase === 'reveal') {
      var wasRevealed = opts.classList.contains('revealed');
      if (S.revealed && !wasRevealed) {
        Array.prototype.forEach.call(opts.children, function (el, i) { el.classList.toggle('correct', 'ABCD'[i] === S.correct); });
        opts.classList.add('revealed'); Sfx.reveal();
      } else if (!S.revealed && wasRevealed) {
        opts.classList.remove('revealed');
        Array.prototype.forEach.call(opts.children, function (el) { el.classList.remove('correct'); });
      }
    }
    if (hint && Sfx.isRunning()) hint.classList.add('gone');
  }

  /* ---------- timer animation loop (uses absolute timestamps, immune to frame drops) ---------- */
  function remainingMs() {
    var t = S && S.timer;
    if (!t) return 0;
    if (t.status === 'running') return Math.max(0, t.endsAt - Date.now());
    if (t.status === 'paused') return t.remainingMs;
    if (t.status === 'expired') return 0;
    return t.durMs;
  }
  function frame() {
    requestAnimationFrame(frame);
    if (!S || S.phase !== 'question') { stage.classList.remove('alert'); return; }
    var el = document.getElementById('timer');
    if (!el) return;
    var t = S.timer, ms = remainingMs();
    var sec = Math.ceil(ms / 1000);
    var frac = t.durMs ? Math.max(0, Math.min(1, ms / t.durMs)) : 0;
    document.getElementById('tring').setAttribute('stroke-dashoffset', (CIRC * (1 - frac)).toFixed(2));
    var numEl = document.getElementById('tnum');
    if (numEl.textContent !== String(sec)) numEl.textContent = sec;
    var crit = t.status === 'running' && sec <= 5 && sec > 0;
    el.classList.toggle('warn', sec <= 10 && sec > 5);
    el.classList.toggle('crit', crit || (t.status === 'paused' && sec <= 5 && sec > 0));
    el.classList.toggle('expired', t.status === 'expired');
    stage.classList.toggle('alert', crit);
    var lbl = document.getElementById('tlabel');
    var txt = '', cls = 'timer-label';
    if (S.frozen) { txt = ''; }
    else if (t.status === 'paused') { txt = 'Paused'; cls += ' paused'; }
    else if (t.status === 'expired') { txt = "Time's up!"; cls += ' up'; }
    if (lbl.textContent !== txt) { lbl.textContent = txt; lbl.className = cls; }

    // sounds
    if (t.id !== lastTimerId) { lastTimerId = t.id; lastSec = null; }
    if (t.status === 'running') {
      if (sec !== lastSec) {
        if (sec > 0 && sec <= 5) Sfx.tick(sec <= 3);
        lastSec = sec;
      }
    } else if (t.status === 'expired' && buzzedFor !== t.id) {
      buzzedFor = t.id; Sfx.buzzer();
    }
  }
  requestAnimationFrame(frame);

  /* ---------- fullscreen, sound unlock, wake lock, safety ---------- */
  function toggleFS() {
    if (document.fullscreenElement) document.exitFullscreen && document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {});
  }
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'f' || e.key === 'F') { Sfx.unlock(); toggleFS(); }
  });
  document.addEventListener('dblclick', toggleFS);
  document.addEventListener('pointerdown', function () { if (Sfx.unlock()) setTimeout(function () { if (Sfx.isRunning()) hint.classList.add('gone'); }, 200); }, { passive: true });
  var hideT;
  document.addEventListener('mousemove', function () {
    document.body.classList.remove('cursor-hide'); clearTimeout(hideT);
    hideT = setTimeout(function () { document.body.classList.add('cursor-hide'); }, 3000);
  });
  hideT = setTimeout(function () { document.body.classList.add('cursor-hide'); }, 5000);

  async function wake() { try { if (navigator.wakeLock) await navigator.wakeLock.request('screen'); } catch (e) {} }
  wake(); document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') wake(); });

  addEventListener('beforeunload', function (e) {
    if (S && S.confirmed && S.phase !== 'welcome') { e.preventDefault(); e.returnValue = ''; }
  });
})();
