/* Excel / CSV import, validation, template and export */
(function () {
  var L = QZ.LIMITS;
  var HEADERS = ['Round', 'Question Number', 'Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Answer', 'Round Name'];

  function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function cell(v) { return v == null ? '' : String(v).trim(); }

  var ALIASES = {
    round: ['round', 'roundnumber', 'roundno'],
    num: ['questionnumber', 'questionno', 'questionnum', 'qno', 'qnumber', 'number', 'no', 'qn'],
    q: ['question', 'questiontext'],
    a: ['optiona', 'a', 'answera', 'choicea'],
    b: ['optionb', 'b', 'answerb', 'choiceb'],
    c: ['optionc', 'c', 'answerc', 'choicec'],
    d: ['optiond', 'd', 'answerd', 'choiced'],
    ans: ['correctanswer', 'answer', 'correct', 'correctoption', 'key'],
    rname: ['roundname', 'roundtitle', 'name']
  };

  /* ---------- parse a File into staging rows ---------- */
  async function parseFile(file) {
    var name = file.name.toLowerCase();
    var wb;
    if (name.endsWith('.csv') || name.endsWith('.txt')) {
      var text = await file.text();
      wb = XLSX.read(text.replace(/^﻿/, ''), { type: 'string' });
    } else if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
      wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
    } else {
      throw new Error('Unsupported file type. Please upload an .xlsx or .csv file.');
    }
    var sheetName = wb.SheetNames.find(function (n) { return /question/i.test(n); }) || wb.SheetNames[0];
    var ws = wb.Sheets[sheetName];
    if (!ws) throw new Error('The file contains no worksheet.');
    var grid = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false, blankrows: false });
    if (!grid.length) throw new Error('The worksheet is empty.');

    // locate header row (first 6 rows)
    var hdrIdx = -1, map = null;
    for (var i = 0; i < Math.min(grid.length, 6); i++) {
      var m = mapHeaders(grid[i]);
      if (m.round != null && m.q != null) { hdrIdx = i; map = m; break; }
    }
    if (hdrIdx < 0) throw new Error('Could not find the header row. Expected columns: ' + HEADERS.slice(0, 8).join(', ') + '.');
    var missing = ['round', 'num', 'q', 'a', 'b', 'c', 'd', 'ans'].filter(function (k) { return map[k] == null; });
    if (missing.length) throw new Error('Missing column(s) in header: ' + missing.map(function (k) {
      return { round: 'Round', num: 'Question Number', q: 'Question', a: 'Option A', b: 'Option B', c: 'Option C', d: 'Option D', ans: 'Correct Answer' }[k];
    }).join(', '));

    var rows = [], names = {};
    for (var r = hdrIdx + 1; r < grid.length; r++) {
      var g = grid[r];
      var o = {
        line: r + 1,
        round: cell(g[map.round]), num: cell(g[map.num]), q: cell(g[map.q]),
        a: cell(g[map.a]), b: cell(g[map.b]), c: cell(g[map.c]), d: cell(g[map.d]),
        ans: cell(g[map.ans])
      };
      if (!(o.round || o.num || o.q || o.a || o.b || o.c || o.d || o.ans)) continue;
      rows.push(o);
      if (map.rname != null) {
        var rn = cell(g[map.rname]);
        var rk = roundNo(o.round);
        if (rn && rk && !names[rk]) names[rk] = rn;
      }
    }
    if (!rows.length) throw new Error('No question rows were found below the header.');
    rows.forEach(function (x, i) { x.id = i + 1; });
    return { rows: rows, roundNames: names };
  }

  function mapHeaders(arr) {
    var m = {};
    (arr || []).forEach(function (h, idx) {
      var n = norm(h);
      if (!n) return;
      Object.keys(ALIASES).forEach(function (k) {
        if (m[k] == null && ALIASES[k].indexOf(n) >= 0) m[k] = idx;
      });
    });
    return m;
  }

  function roundNo(v) {
    var m = String(v == null ? '' : v).match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
  }
  function intOf(v) {
    var s = String(v == null ? '' : v).trim();
    return /^\d+(\.0+)?$/.test(s) ? parseInt(s, 10) : NaN;
  }
  function normAns(v) {
    var s = String(v == null ? '' : v).trim().toUpperCase().replace(/^(OPTION|ANSWER)\s*/, '').replace(/[\s.)\]:]+$/g, '');
    return /^[A-D]$/.test(s) ? s : '';
  }

  /* ---------- validate staging rows ---------- */
  // returns { errors:[{id,field,msg}], warnings:[{msg}], rounds:[...] | null, stats }
  function validate(rows) {
    var errors = [], warnings = [];
    function err(row, field, msg) { errors.push({ id: row.id, field: field, msg: msg + (row.line ? ' (row ' + row.line + ')' : '') }); }

    if (!rows.length) { errors.push({ id: 0, field: '', msg: 'No questions found.' }); return { errors: errors, warnings: warnings, rounds: null, stats: { rows: 0, rounds: 0 } }; }
    if (rows.length > L.rounds * L.perRound) {
      errors.push({ id: 0, field: '', msg: 'Too many questions: ' + rows.length + ' rows (maximum ' + (L.rounds * L.perRound) + ').' });
    }

    var groups = {}, roundsPresent = {};
    rows.forEach(function (row) {
      var rn = roundNo(row.round), qn = intOf(row.num);
      if (!rn || rn < 1 || rn > L.rounds) err(row, 'round', 'Invalid round "' + row.round + '" (use Round 1 to Round ' + L.rounds + ')');
      if (isNaN(qn) || qn < 1 || qn > L.perRound) err(row, 'num', 'Invalid question number "' + row.num + '" (use 1 to ' + L.perRound + ')');
      if (!row.q) err(row, 'q', 'Question text is missing');
      ['a', 'b', 'c', 'd'].forEach(function (k) { if (!row[k]) err(row, k, 'Option ' + k.toUpperCase() + ' is missing'); });
      if (!row.ans) err(row, 'ans', 'Correct answer is missing');
      else if (!normAns(row.ans)) err(row, 'ans', 'Correct answer "' + row.ans + '" must be A, B, C or D');
      if (rn >= 1 && rn <= L.rounds && qn >= 1 && qn <= L.perRound) {
        var key = rn + '-' + qn;
        (groups[key] = groups[key] || []).push(row);
        roundsPresent[rn] = true;
      }
    });

    Object.keys(groups).forEach(function (k) {
      if (groups[k].length > 1) {
        var parts = k.split('-');
        groups[k].forEach(function (row) {
          errors.push({ id: row.id, field: 'num', msg: 'Duplicate: Round ' + parts[0] + ' Question ' + parts[1] + ' appears ' + groups[k].length + ' times (rows ' + groups[k].map(function (x) { return x.line || x.id; }).join(', ') + ')' });
        });
      }
    });

    var present = Object.keys(roundsPresent).map(Number).sort(function (a, b) { return a - b; });
    var maxRound = present.length ? present[present.length - 1] : 0;
    for (var r = 1; r <= maxRound; r++) {
      if (!roundsPresent[r]) errors.push({ id: 0, field: '', msg: 'Round ' + r + ' has no questions, but Round ' + maxRound + ' does. Rounds must be consecutive from Round 1.' });
    }

    // missing numbers per round -> warnings
    present.forEach(function (rn) {
      var missing = [];
      for (var q = 1; q <= L.perRound; q++) if (!groups[rn + '-' + q]) missing.push(q);
      if (missing.length) warnings.push({ msg: 'Round ' + rn + ' has ' + (L.perRound - missing.length) + ' of ' + L.perRound + ' questions. Missing: Q' + missing.join(', Q') + (missing.length ? '. The round will play with the questions provided.' : '') });
    });

    // duplicate question text
    var seen = {};
    rows.forEach(function (row) {
      var t = row.q.toLowerCase().replace(/\s+/g, ' ');
      if (!t) return;
      if (seen[t]) warnings.push({ msg: 'Same question text appears twice (rows ' + (seen[t].line || seen[t].id) + ' and ' + (row.line || row.id) + ')' });
      else seen[t] = row;
    });

    var built = null;
    if (!errors.length) {
      built = [];
      present.forEach(function (rn) {
        var list = rows.filter(function (x) { return roundNo(x.round) === rn; })
          .sort(function (x, y) { return intOf(x.num) - intOf(y.num); })
          .map(function (x) { return { q: x.q, opts: [x.a, x.b, x.c, x.d], ans: normAns(x.ans) }; });
        built.push({ no: rn, questions: list });
      });
    }
    return { errors: errors, warnings: warnings, rounds: built, stats: { rows: rows.length, rounds: present.length } };
  }

  /* ---------- quiz <-> rows ---------- */
  function quizToRows(quiz) {
    var rows = [], id = 1;
    quiz.rounds.forEach(function (rd, ri) {
      rd.questions.forEach(function (q, qi) {
        rows.push({ id: id++, line: 0, round: 'Round ' + (ri + 1), num: String(qi + 1), q: q.q, a: q.opts[0], b: q.opts[1], c: q.opts[2], d: q.opts[3], ans: q.ans });
      });
    });
    return rows;
  }

  /* ---------- downloads ---------- */
  function rowsToAoa(rows, names) {
    var aoa = [HEADERS.slice()];
    var shown = {};
    rows.forEach(function (r) {
      var rn = roundNo(r.round);
      var nm = '';
      if (rn && !shown[rn]) { nm = (names && names[rn]) || ''; shown[rn] = true; }
      aoa.push([r.round, r.num, r.q, r.a, r.b, r.c, r.d, r.ans, nm]);
    });
    return aoa;
  }
  function sheetFrom(aoa) {
    var ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 10 }, { wch: 16 }, { wch: 60 }, { wch: 24 }, { wch: 24 }, { wch: 24 }, { wch: 24 }, { wch: 15 }, { wch: 24 }];
    return ws;
  }
  function downloadTemplate() {
    var rows = [
      { round: 'Round 1', num: '1', q: 'What is the capital of Japan?', a: 'Seoul', b: 'Tokyo', c: 'Beijing', d: 'Bangkok', ans: 'B' },
      { round: 'Round 1', num: '2', q: 'Example question', a: 'Answer 1', b: 'Answer 2', c: 'Answer 3', d: 'Answer 4', ans: 'C' }
    ];
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheetFrom(rowsToAoa(rows, { 1: 'General Knowledge' })), 'Questions');
    var help = [
      ['Quiz upload instructions'],
      [''],
      ['1. Keep the header row exactly as in the Questions sheet.'],
      ['2. Round: "Round 1" to "Round 5" (a plain number also works). Rounds must be consecutive.'],
      ['3. Question Number: 1 to 10 within each round. No duplicates.'],
      ['4. Fill all four options (Option A to D).'],
      ['5. Correct Answer: a single letter A, B, C or D.'],
      ['6. Round Name (optional): type it once on any row of the round.'],
      ['7. Maximum 5 rounds x 10 questions = 50 questions. Delete the two example rows before use.'],
      ['8. Save as .xlsx or .csv and upload it in the Setup tab.']
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(help), 'Instructions');
    XLSX.writeFile(wb, 'Quiz-Template.xlsx');
  }
  function exportQuiz(quiz, fmt) {
    var rows = quizToRows(quiz), names = {};
    quiz.rounds.forEach(function (rd, i) { if (rd.name) names[i + 1] = rd.name; });
    var aoa = rowsToAoa(rows, names);
    var base = (quiz.title || 'quiz').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'quiz';
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheetFrom(aoa), 'Questions');
    if (fmt === 'csv') {
      var csv = XLSX.utils.sheet_to_csv(wb.Sheets['Questions']);
      var blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = base + '-questions.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    } else {
      XLSX.writeFile(wb, base + '-questions.xlsx');
    }
  }

  window.QZExcel = { HEADERS: HEADERS, parseFile: parseFile, validate: validate, quizToRows: quizToRows, downloadTemplate: downloadTemplate, exportQuiz: exportQuiz, roundNo: roundNo, rowsToAoa: rowsToAoa };
})();
