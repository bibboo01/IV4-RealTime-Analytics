/**
 * Dashboard.gs
 * สรุปภาพรวมการสอบลงชีต Dashboard: สถานะพนักงาน, ผลรายครั้ง, รายชื่อพนักงาน และวิเคราะห์ข้อสอบรายข้อ
 */

/**
 * คำนวณสถิติจากชีต (แยกจากการเขียน เพื่อทดสอบได้)
 */
function computeDashboardStats() {
  var cfg = getConfig();
  var emps = readTable(APP.SHEETS.EMPLOYEE_STATUS).rows;
  var hist = readTable(APP.SHEETS.EXAM_HISTORY).rows;
  var alloc = readTable(APP.SHEETS.EXAM_ALLOCATION).rows;
  var bank = getQuestionMap_();

  var statusCounts = {};
  Object.keys(APP.STATUS).forEach(function (k) { statusCounts[APP.STATUS[k]] = 0; });
  emps.forEach(function (e) {
    var s = String(e.Status || APP.STATUS.READY);
    statusCounts[s] = (statusCounts[s] || 0) + 1;
  });

  var graded = hist.filter(function (h) { return h.Result && h.Result !== APP.RESULT.PENDING; });
  var passes = graded.filter(function (h) { return h.Result === APP.RESULT.PASS; });
  var avg = graded.length ? graded.reduce(function (s, h) { return s + (Number(h.Score) || 0); }, 0) / graded.length : 0;

  var perAttempt = [];
  for (var a = 1; a <= cfg.MaxAttempts; a++) {
    var rows = graded.filter(function (h) { return Number(h.Attempt) === a; });
    var p = rows.filter(function (h) { return h.Result === APP.RESULT.PASS; }).length;
    var sc = rows.reduce(function (s, h) { return s + (Number(h.Score) || 0); }, 0);
    perAttempt.push({
      attempt: a, taken: rows.length, passed: p,
      passRate: rows.length ? round2_(p / rows.length * 100) : 0,
      avgScore: rows.length ? round2_(sc / rows.length) : 0
    });
  }

  var itemStats = {};
  alloc.forEach(function (r) {
    if (r.IsCorrect === '' || r.IsCorrect === null || r.IsCorrect === undefined) return; // ยังไม่ตรวจ
    var id = String(r.QuestionID).trim();
    var s = itemStats[id] || (itemStats[id] = { questionId: id, used: 0, correct: 0 });
    s.used++;
    if (r.IsCorrect === true || String(r.IsCorrect).toUpperCase() === 'TRUE') s.correct++;
  });
  var items = Object.keys(itemStats).map(function (id) {
    var s = itemStats[id];
    var q = bank[id] || {};
    s.category = q.Category || '';
    s.difficulty = q.Difficulty || '';
    s.correctRate = round2_(s.correct / s.used * 100);
    return s;
  }).sort(function (x, y) { return x.correctRate - y.correctRate || (x.questionId < y.questionId ? -1 : 1); });

  return {
    employees: emps.length,
    statusCounts: statusCounts,
    examsIssued: hist.length,
    examsGraded: graded.length,
    examsPending: hist.length - graded.length,
    passRate: graded.length ? round2_(passes.length / graded.length * 100) : 0,
    avgScore: round2_(avg),
    perAttempt: perAttempt,
    items: items,
    employeeRows: emps.map(function (e) {
      return [e.EmployeeID, e.Email, Number(e.Attempts) || 0, e.Status, e.BestScore === '' ? '' : e.BestScore, e.LastExamDate, e.PassedDate];
    })
  };
}

/** เขียน Dashboard ลงชีต พร้อมกราฟ */
function generateDashboard() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(APP.SHEETS.DASHBOARD) || ss.insertSheet(APP.SHEETS.DASHBOARD);
  sheet.getCharts().forEach(function (c) { sheet.removeChart(c); });
  sheet.clear();

  var st = computeDashboardStats();
  var cfg = getConfig();
  var row = 1;

  sheet.getRange(row, 1).setValue('Dashboard: ' + cfg.SystemName + (cfg.TestMode ? ' (โหมดทดสอบ)' : '')).setFontWeight('bold').setFontSize(14);
  sheet.getRange(row + 1, 1).setValue('อัปเดตเมื่อ ' + formatDateTime_(new Date()));
  row += 3;

  // ภาพรวม
  var kpi = [
    ['ตัวชี้วัด', 'ค่า'],
    ['พนักงานทั้งหมด', st.employees],
    ['ข้อสอบที่ออกแล้ว', st.examsIssued],
    ['ตรวจแล้ว', st.examsGraded],
    ['รอส่งคำตอบ', st.examsPending],
    ['อัตราผ่านต่อครั้งที่สอบ (%)', st.passRate],
    ['คะแนนเฉลี่ย (เต็ม ' + cfg.QuestionsPerExam + ')', st.avgScore]
  ];
  writeBlock_(sheet, row, 1, kpi);

  // สถานะพนักงาน
  var statusRows = [['สถานะ', 'จำนวนคน']].concat(Object.keys(st.statusCounts).map(function (k) { return [k, st.statusCounts[k]]; }));
  writeBlock_(sheet, row, 4, statusRows);
  var statusRange = sheet.getRange(row, 4, statusRows.length, 2);
  row += Math.max(kpi.length, statusRows.length) + 2;

  // ผลรายครั้ง
  var attemptRows = [['ครั้งที่', 'จำนวนที่ตรวจแล้ว', 'ผ่าน', 'อัตราผ่าน (%)', 'คะแนนเฉลี่ย']].concat(st.perAttempt.map(function (p) {
    return [p.attempt, p.taken, p.passed, p.passRate, p.avgScore];
  }));
  sheet.getRange(row - 1, 1).setValue('ผลสอบแยกตามครั้งที่สอบ').setFontWeight('bold');
  writeBlock_(sheet, row, 1, attemptRows);
  var attemptRange = sheet.getRange(row, 1, attemptRows.length, 3);
  row += attemptRows.length + 2;

  // รายชื่อพนักงาน
  var empRows = [['EmployeeID', 'Email', 'Attempts', 'Status', 'BestScore', 'LastExamDate', 'PassedDate']].concat(st.employeeRows);
  sheet.getRange(row - 1, 1).setValue('สถานะรายบุคคล').setFontWeight('bold');
  writeBlock_(sheet, row, 1, empRows);
  row += empRows.length + 2;

  // วิเคราะห์ข้อสอบ (ข้อที่ตอบถูกน้อยที่สุดอยู่บน)
  var itemRows = [['QuestionID', 'Category', 'Difficulty', 'ถูกใช้ (ครั้ง)', 'ตอบถูก', 'ตอบถูก (%)']].concat(st.items.map(function (s) {
    return [s.questionId, s.category, s.difficulty, s.used, s.correct, s.correctRate];
  }));
  sheet.getRange(row - 1, 1).setValue('วิเคราะห์ข้อสอบรายข้อ (เรียงจากตอบถูกน้อยสุด)').setFontWeight('bold');
  if (itemRows.length > 1) writeBlock_(sheet, row, 1, itemRows);
  else sheet.getRange(row, 1).setValue('ยังไม่มีข้อสอบที่ตรวจแล้ว');

  // กราฟ
  try {
    sheet.insertChart(sheet.newChart().setChartType(Charts.ChartType.PIE).addRange(statusRange)
      .setPosition(4, 8, 0, 0).setOption('title', 'สถานะพนักงาน').build());
    sheet.insertChart(sheet.newChart().setChartType(Charts.ChartType.COLUMN).addRange(attemptRange)
      .setPosition(22, 8, 0, 0).setOption('title', 'จำนวนที่สอบและผ่าน แยกตามครั้งที่').build());
  } catch (err) {
    logAudit('WARN', 'DASHBOARD', '', '', 'สร้างกราฟไม่สำเร็จ', String(err));
  }
  return st;
}

function writeBlock_(sheet, row, col, values) {
  sheet.getRange(row, col, values.length, values[0].length).setValues(values);
  sheet.getRange(row, col, 1, values[0].length).setFontWeight('bold').setBackground('#d9e2f3');
}

function round2_(n) {
  return Math.round(n * 100) / 100;
}
