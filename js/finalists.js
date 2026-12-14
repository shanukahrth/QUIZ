/* Finalists tab for the physical (big-screen) quiz. Additive module: it only reads/writes its own
   localStorage key (qz.finalists) and never touches the quiz data or the audience display. */
(function () {
  'use strict';
  var KEY = 'qz.finalists';
  var host = document.getElementById('viewFinalists');
  if (!host) return;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var data = load(), msg = '', exams = null;
  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {} }
  function mmss(ms) { if (ms == null || ms === '') return '—'; var s = Math.round(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function note(t, bad) { msg = t ? '<div style="margin:10px 0;padding:10px 14px;border-radius:10px;border:1px solid ' + (bad ? '#8a2a42;background:#3a1020;color:#ffb3c2' : '#1f7a58;background:#0c3326;color:#8ff0c8') + '">' + t + '</div>' : ''; render(); }

  function normalise(p) {
    return { source: p.source || 'import', exam: p.exam || '', generated_at: p.generated_at || Date.now(), finalists: (p.finalists || []).map(function (f, i) {
      return { no: f.no || i + 1, participant_id: String(f.participant_id || ''), name: String(f.name || ''), organisation: String(f.organisation || ''), mobile: String(f.mobile || ''), email: String(f.email || ''), score: f.score, total: f.total, time_taken_ms: f.time_taken_ms, rank: f.rank, team: String(f.team || ''), status: f.status || 'Selected' };
    }) };
  }
  function fromRows(rows) {
    var g = function (r, names) { for (var i = 0; i < names.length; i++) if (r[names[i]] !== undefined && r[names[i]] !== '') return r[names[i]]; return ''; };
    var f = rows.filter(function (r) { return g(r, ['Participant ID', 'participant_id']); }).map(function (r, i) {
      var t = String(g(r, ['Time taken (mm:ss)', 'Time']) || ''), m = /^(\d+):(\d+)$/.exec(t);
      return { no: i + 1, participant_id: g(r, ['Participant ID', 'participant_id']), name: g(r, ['Name', 'name']), organisation: g(r, ['Organisation', 'organisation']), mobile: g(r, ['Mobile', 'mobile']), email: g(r, ['Email', 'email']), score: Number(g(r, ['Qualifying score', 'Score'])) || 0, total: Number(g(r, ['Out of', 'Total'])) || null, time_taken_ms: m ? (+m[1] * 60 + +m[2]) * 1000 : null, rank: Number(g(r, ['Final rank', 'Rank'])) || i + 1, team: g(r, ['Team', 'team']), status: 'Selected' };
    });
    return { source: 'excel', exam: 'Imported finalists', generated_at: Date.now(), finalists: f };
  }

  function fromServer() {
    note('Contacting the server…');
    fetch('/api/admin/exams', { credentials: 'same-origin', headers: { 'X-Requested-With': 'qz' } }).then(function (r) {
      if (r.status === 401) throw new Error('Not signed in. Sign in at /admin in this browser first, then try again.');
      if (!r.ok) throw new Error('Server not reachable.');
      return r.json();
    }).then(function (d) { exams = d.exams; msg = ''; render(); }).catch(function (e) {
      note(esc(e.message === 'Failed to fetch' ? 'No server found. This page is not running from the quiz server — use “Import file” instead.' : e.message), true);
    });
  }
  function loadExam(id) {
    fetch('/api/admin/exams/' + id + '/finalists/physical', { credentials: 'same-origin', headers: { 'X-Requested-With': 'qz' } }).then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || 'Failed'); return d; }); })
      .then(function (p) { if (!p.finalists.length) return note('That examination has no approved finalists yet. Approve them in the admin dashboard (Top 10 finalists page).', true); data = normalise(p); save(); exams = null; note('Loaded ' + data.finalists.length + ' finalists from “' + esc(p.exam) + '”.'); })
      .catch(function (e) { note(esc(e.message), true); });
  }
  function importFile(file) {
    var name = file.name.toLowerCase();
    var done = function (p) { if (!p.finalists.length) return note('No finalists were found in that file.', true); data = normalise(p); save(); note('Imported ' + data.finalists.length + ' finalists.'); };
    if (/\.json$/.test(name)) file.text().then(function (t) { try { var p = JSON.parse(t); if (!p.finalists) throw 0; done(p); } catch (e) { note('That is not a finalists file from the dashboard.', true); } });
    else if (/\.(xlsx|xls|csv)$/.test(name) && window.XLSX) {
      (/\.csv$/.test(name) ? file.text().then(function (t) { return XLSX.read(t, { type: 'string' }); }) : file.arrayBuffer().then(function (b) { return XLSX.read(new Uint8Array(b), { type: 'array' }); }))
        .then(function (wb) { done(fromRows(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false }))); }).catch(function () { note('Could not read that file.', true); });
    } else note('Use the finalists .json or .xlsx exported from the admin dashboard.', true);
  }

  function render() {
    var h = '<div class="card"><h2>Finalists from the online qualifier <small>' + (data ? esc(data.exam) : '') + '</small></h2>' +
      '<p style="color:var(--muted);margin:0 0 12px">Bring the approved top finalists into the live event. This list is only a roster: the quiz questions, rounds and timers on the other tabs are not affected.</p>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn primary" data-fa="server">Load from server</button><label class="btn" style="display:inline-block">Import file (.json / .xlsx)<input type="file" id="finFile" accept=".json,.xlsx,.xls,.csv" hidden></label>' +
      (data ? '<button class="btn" data-fa="export">⬇ Export roster</button><button class="btn" data-fa="print">🖨 Print roster</button><button class="btn danger-o" data-fa="clear">Clear</button>' : '') + '</div>' + msg;
    if (exams) h += '<div style="margin-top:12px"><h4>Choose the examination</h4>' + (exams.length ? exams.map(function (x) { return '<button class="btn sm" style="margin:0 8px 8px 0" data-fa="exam" data-id="' + esc(x.id) + '">' + esc(x.title) + '</button>'; }).join('') : '<span style="color:var(--muted)">No examinations on the server.</span>') + '</div>';
    h += '</div>';
    if (data && data.finalists.length) {
      var teams = {}, order = [];
      data.finalists.forEach(function (f, i) { var t = f.team || '(No team)'; if (!teams[t]) { teams[t] = []; order.push(t); } teams[t].push(i); });
      h += '<div class="card" id="finRoster"><h2>Roster <small>' + data.finalists.length + ' finalists' + (order.length > 1 || order[0] !== '(No team)' ? ' · ' + order.length + ' team group(s)' : '') + '</small></h2>' +
        '<div class="tbl-wrap" style="max-height:none"><table class="grid" style="width:100%"><thead><tr><th>#</th><th>Final rank</th><th>Participant ID</th><th>Name</th><th>Organisation</th><th>Mobile</th><th>Qualifying score</th><th>Time</th><th>Team</th><th>Status</th></tr></thead><tbody>' +
        order.map(function (t) {
          return '<tr><td colspan="10" style="background:#0f1944;font-weight:800;padding:8px">' + esc(t) + '</td></tr>' + teams[t].map(function (i) {
            var f = data.finalists[i];
            return '<tr><td>' + (i + 1) + '</td><td><b>' + esc(f.rank) + '</b></td><td>' + esc(f.participant_id) + '</td><td><b>' + esc(f.name) + '</b></td><td>' + esc(f.organisation) + '</td><td>' + esc(f.mobile) + '</td><td>' + esc(f.score) + (f.total ? ' / ' + esc(f.total) : '') + '</td><td>' + mmss(f.time_taken_ms) + '</td><td><input data-ft="' + i + '" value="' + esc(f.team) + '" style="width:110px;background:#0a1130;border:1px solid var(--line);border-radius:6px;padding:4px 6px"></td><td>' + esc(f.status) + '</td></tr>';
          }).join('');
        }).join('') + '</tbody></table></div></div>';
    } else h += '<div class="card"><p style="color:var(--muted);margin:0">No finalists loaded yet.</p></div>';
    host.innerHTML = h;
  }

  host.addEventListener('click', function (e) {
    var t = e.target.closest('[data-fa]'); if (!t) return;
    var a = t.getAttribute('data-fa');
    if (a === 'server') fromServer();
    else if (a === 'exam') loadExam(t.getAttribute('data-id'));
    else if (a === 'clear') { if (confirm('Remove the finalists roster from this browser? (The quiz itself is not affected.)')) { data = null; try { localStorage.removeItem(KEY); } catch (x) {} note('', false); } }
    else if (a === 'print') window.print();
    else if (a === 'export' && window.XLSX) {
      var rows = [['No', 'Participant ID', 'Name', 'Organisation', 'Mobile', 'Email', 'Qualifying score', 'Out of', 'Time taken (mm:ss)', 'Final rank', 'Team', 'Selection status']].concat(data.finalists.map(function (f, i) { return [i + 1, f.participant_id, f.name, f.organisation, f.mobile, f.email, f.score, f.total, mmss(f.time_taken_ms), f.rank, f.team, f.status]; }));
      var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Finalists'); XLSX.writeFile(wb, 'finalists-roster.xlsx');
    }
  });
  host.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'finFile' && t.files[0]) { var f = t.files[0]; t.value = ''; importFile(f); }
    else if (t.hasAttribute('data-ft')) { data.finalists[+t.getAttribute('data-ft')].team = t.value.trim(); save(); render(); }
  });
  window.QZFinalists = { render: render, get: function () { return data; } };
})();
