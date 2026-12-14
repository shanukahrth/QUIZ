/* Synthesised sound effects (no audio files, works offline) */
(function () {
  var ctx = null;
  var muted = false;
  function ensure() {
    try {
      if (!ctx) { var AC = window.AudioContext || window.webkitAudioContext; if (AC) ctx = new AC(); }
      if (ctx && ctx.state === 'suspended') ctx.resume();
    } catch (e) {}
    return ctx;
  }
  function tone(freq, dur, type, vol, delay, slideTo) {
    if (muted || !ensure()) return;
    var t0 = ctx.currentTime + (delay || 0);
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol || 0.2, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(ctx.destination);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }
  window.Sfx = {
    setMuted: function (m) { muted = !!m; },
    unlock: function () { return !!ensure(); },
    isRunning: function () { return !!ctx && ctx.state === 'running'; },
    tick: function (urgent) { tone(urgent ? 1320 : 880, 0.09, 'square', urgent ? 0.14 : 0.1); },
    buzzer: function () { tone(160, 0.9, 'sawtooth', 0.28); tone(120, 0.9, 'square', 0.18, 0.02); },
    stinger: function () {
      tone(392, 0.25, 'triangle', 0.2, 0); tone(523, 0.25, 'triangle', 0.2, 0.12);
      tone(659, 0.35, 'triangle', 0.22, 0.24); tone(784, 0.6, 'triangle', 0.22, 0.4);
    },
    whoosh: function () { tone(200, 0.35, 'sine', 0.12, 0, 900); },
    reveal: function () { tone(523, 0.18, 'triangle', 0.22, 0); tone(784, 0.18, 'triangle', 0.22, 0.12); tone(1046, 0.5, 'triangle', 0.24, 0.24); },
    fanfare: function () {
      [523, 659, 784, 1046, 784, 1046, 1318].forEach(function (f, i) { tone(f, 0.28, 'triangle', 0.22, i * 0.15); });
    },
    test: function () { this.tick(false); setTimeout(function () { Sfx.tick(true); }, 250); setTimeout(function () { Sfx.buzzer(); }, 600); }
  };
})();
