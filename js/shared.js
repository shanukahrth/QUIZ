/* Shared helpers used by both the control panel and the audience display */
(function () {
  var KEYS = { quiz: 'qz.quiz', run: 'qz.run', pub: 'qz.pub' };
  var LIMITS = { rounds: 5, perRound: 10 };
  var channel = null;
  try { if (typeof BroadcastChannel !== 'undefined') channel = new BroadcastChannel('qz-channel'); } catch (e) {}

  window.QZ = {
    KEYS: KEYS,
    LIMITS: LIMITS,
    channel: channel,
    loadJSON: function (k, def) {
      try { var s = localStorage.getItem(k); return s ? JSON.parse(s) : def; } catch (e) { return def; }
    },
    saveJSON: function (k, v) {
      try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; }
    },
    esc: function (s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    },
    pad: function (n) { return String(n).padStart(2, '0'); },
    defaultQuiz: function () {
      return { title: 'Quiz Competition', logo: null, timerSec: 20, muted: false, confirmed: false, activeRounds: 0, rounds: [] };
    },
    defaultRun: function () {
      return {
        phase: 'welcome', r: 0, q: 0,
        timer: { status: 'idle', endsAt: 0, remainingMs: 0, durMs: 20000, id: 0 },
        frozen: false, frozenWasRunning: false, advanceAt: 0,
        status: {},
        recap: { r: 0, q: 0, returnPhase: 'roundEnd' },
        reveal: { r: 0, q: 0, revealed: false },
        summary: { scope: 'all' }
      };
    }
  };
})();
