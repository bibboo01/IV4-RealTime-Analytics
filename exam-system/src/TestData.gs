/**
 * TestData.gs
 * ข้อมูลจำลองสำหรับ Testing Version (ไม่มีข้อมูลพนักงานจริง) และชุดทดสอบที่รันใน Google ได้จริง
 *
 * - ข้อสอบ 100 ข้อเป็นโจทย์บวกเลข มีเฉลยแน่นอน ใช้ทดสอบระบบเท่านั้น
 * - พนักงาน 5 คน รหัส TEST001-TEST005 อีเมล @example.com (โดเมนสำหรับทดสอบ ส่งอีเมลไม่ได้จริง)
 */

var TEST_EMPLOYEES = [
  ['TEST001', 'test001@example.com', 'พนักงานทดสอบ 1'],
  ['TEST002', 'test002@example.com', 'พนักงานทดสอบ 2'],
  ['TEST003', 'test003@example.com', 'พนักงานทดสอบ 3'],
  ['TEST004', 'test004@example.com', 'พนักงานทดสอบ 4'],
  ['TEST005', 'test005@example.com', 'พนักงานทดสอบ 5']
];

/** สร้างข้อสอบจำลอง n ข้อ (ค่าเริ่มต้น 100) Easy 30% / Medium 50% / Hard 20% */
function buildTestQuestions(n) {
  n = n || 100;
  var categories = ['ความปลอดภัย (ทดสอบ)', 'คุณภาพ (ทดสอบ)', 'กระบวนการผลิต (ทดสอบ)', '5ส (ทดสอบ)'];
  var out = [];
  for (var i = 1; i <= n; i++) {
    var a = 10 + (i * 7) % 83;
    var b = 3 + (i * 13) % 61;
    var correct = a + b;
    var correctIdx = (i - 1) % 5;
    var offsets = [-2, -1, 1, 2];
    var wrong = offsets.map(function (o) { return correct + o * ((i % 3) + 1); });
    var values = [];
    var w = 0;
    for (var k = 0; k < 5; k++) values.push(k === correctIdx ? correct : wrong[w++]);
    var difficulty = i <= Math.round(n * 0.3) ? 'Easy' : (i <= Math.round(n * 0.8) ? 'Medium' : 'Hard');
    out.push({
      QuestionID: 'Q' + ('00' + i).slice(-3),
      Category: categories[i % categories.length],
      Difficulty: difficulty,
      Question: '[ทดสอบ ข้อ ' + i + '] ' + a + ' + ' + b + ' เท่ากับเท่าใด',
      ChoiceA: String(values[0]), ChoiceB: String(values[1]), ChoiceC: String(values[2]),
      ChoiceD: String(values[3]), ChoiceE: String(values[4]),
      CorrectAnswer: APP.CHOICE_KEYS[correctIdx],
      Explanation: a + ' + ' + b + ' = ' + correct,
      Active: true
    });
  }
  return out;
}

/** โหลดข้อมูลจำลอง (เขียนทับ QuestionBank และ EmployeeStatus) ใช้ได้เฉพาะ TestMode */
function loadTestData() {
  resetConfigCache();
  if (!getConfig().TestMode) throw new Error('loadTestData ใช้ได้เฉพาะ TestMode = TRUE');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  [APP.SHEETS.QUESTION_BANK, APP.SHEETS.EMPLOYEE_STATUS].forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
  });
  resetExamData();
  appendObjects(APP.SHEETS.QUESTION_BANK, buildTestQuestions(100));
  appendObjects(APP.SHEETS.EMPLOYEE_STATUS, TEST_EMPLOYEES.map(function (e) {
    return { EmployeeID: e[0], Email: e[1], Name: e[2], Attempts: 0, Status: APP.STATUS.READY, UpdatedAt: new Date() };
  }));
  logAudit('INFO', 'TEST_DATA', '', '', 'โหลดข้อมูลจำลอง: ข้อสอบ 100 ข้อ พนักงาน ' + TEST_EMPLOYEES.length + ' คน', '');
  safeAlert_('โหลดข้อมูลจำลองแล้ว: ข้อสอบ 100 ข้อ พนักงาน ' + TEST_EMPLOYEES.length + ' คน');
}

// ============================================================
// ชุดทดสอบที่รันใน Google จริง (สร้าง Google Forms จริง 7 ฟอร์ม)
// ============================================================

/**
 * ส่งคำตอบเข้าฟอร์มข้อสอบด้วยสคริปต์ (จำลองผู้สอบ) ตอบถูก correctCount ข้อ
 * @param {string} examId
 * @param {number} correctCount
 * @param {string=} typedEmployeeId รหัสที่กรอกในข้อแรก (ค่าเริ่มต้น = เจ้าของข้อสอบ)
 */
function submitSimulatedAnswers(examId, correctCount, typedEmployeeId) {
  var exam = findExam_(examId);
  if (!exam) throw new Error('ไม่พบ ' + examId);
  var form = FormApp.openById(exam.FormID);
  var bank = getQuestionMap_();
  var alloc = readTable(APP.SHEETS.EXAM_ALLOCATION).rows.filter(function (r) { return r.ExamID === examId; });
  var resp = form.createResponse();
  form.getItems().forEach(function (item) {
    if (item.getTitle() === APP.ID_ITEM_TITLE) {
      resp.withItemResponse(item.asTextItem().createResponse(typedEmployeeId || exam.EmployeeID));
    }
  });
  alloc.forEach(function (a, i) {
    var q = bank[String(a.QuestionID).trim()];
    var correct = String(q.CorrectAnswer).trim();
    var letter = i < correctCount ? correct : APP.CHOICE_KEYS.filter(function (k) { return k !== correct; })[0];
    var item = form.getItemById(Number(a.ItemID)).asMultipleChoiceItem();
    resp.withItemResponse(item.createResponse(String(q['Choice' + letter]).trim()));
  });
  resp.submit();
}

/**
 * รันชุดทดสอบใน Google: ต้องเป็น TestMode และโหลดข้อมูลจำลองแล้ว
 * ผลลัพธ์อยู่ในชีต TestResults และ Logger
 */
function runLiveTestSuite() {
  resetConfigCache();
  if (!getConfig().TestMode) throw new Error('runLiveTestSuite ใช้ได้เฉพาะ TestMode = TRUE');
  loadTestData();
  var results = [];
  function check(name, cond, detail) {
    results.push([new Date(), name, cond ? 'PASS' : 'FAIL', detail || '']);
  }
  function req(id, email) { return requestExam(id, email, 'LiveTest'); }

  try {
    // TC-L1 สอบผ่านครั้งแรก
    var r1 = req('TEST001', 'test001@example.com');
    check('TC-L1a ออกข้อสอบครั้งที่ 1', r1.ok && r1.code === 'ISSUED' && r1.attempt === 1, JSON.stringify(r1));
    submitSimulatedAnswers(r1.examId, 15);
    var p1 = processPendingSubmissions();
    var e1 = findExam_(r1.examId);
    check('TC-L1b ตรวจคะแนน 15/20 = Pass', e1.Result === 'Pass' && Number(e1.Score) === 15, JSON.stringify(p1));
    check('TC-L1c สถานะ Passed และปิดสิทธิ์', checkExamStatus('TEST001').code === 'ALREADY_PASSED', '');
    check('TC-L1d ฟอร์มปิดรับคำตอบ', FormApp.openById(e1.FormID).isAcceptingResponses() === false, '');

    // TC-L2 สอบไม่ผ่านครบ 5 ครั้ง + ไม่มีข้อซ้ำ
    for (var a = 1; a <= 5; a++) {
      var r = req('TEST002', 'test002@example.com');
      check('TC-L2 ออกข้อสอบครั้งที่ ' + a, r.ok && r.attempt === a, JSON.stringify(r));
      submitSimulatedAnswers(r.examId, 11);
      processPendingSubmissions();
    }
    var used = readTable(APP.SHEETS.EXAM_ALLOCATION).rows.filter(function (x) { return x.EmployeeID === 'TEST002'; })
      .map(function (x) { return x.QuestionID; });
    var uniq = {};
    used.forEach(function (q) { uniq[q] = true; });
    check('TC-L2 ได้ข้อสอบ 100 ข้อไม่ซ้ำกัน', used.length === 100 && Object.keys(uniq).length === 100, used.length + ' / ' + Object.keys(uniq).length);
    var r6 = req('TEST002', 'test002@example.com');
    check('TC-L2 ครั้งที่ 6 ถูกปฏิเสธ', !r6.ok && r6.code === 'MAX_ATTEMPTS', JSON.stringify(r6));
    check('TC-L2 สถานะ Failed', checkExamStatus('TEST002').employee.Status === 'Failed', '');

    // TC-L3 Email/ID ไม่ตรงกัน
    var bad = req('TEST003', 'test004@example.com');
    check('TC-L3 Email ไม่ตรง ID ถูกปฏิเสธ', !bad.ok && bad.code === 'ID_EMAIL_MISMATCH', JSON.stringify(bad));

    // TC-L4 ขอซ้ำระหว่างมีข้อสอบค้าง + ส่งคำตอบซ้ำ
    var r4 = req('TEST004', 'test004@example.com');
    var r4b = req('TEST004', 'test004@example.com');
    check('TC-L4a ขอซ้ำได้ลิงก์เดิม', r4b.code === 'RESENT' && r4b.examId === r4.examId, JSON.stringify(r4b));
    submitSimulatedAnswers(r4.examId, 5);
    submitSimulatedAnswers(r4.examId, 20);
    processPendingSubmissions();
    var e4 = findExam_(r4.examId);
    check('TC-L4b ใช้คำตอบแรกเท่านั้น (5 คะแนน)', Number(e4.Score) === 5 && e4.Result === 'Fail', 'score=' + e4.Score);
    check('TC-L4c สถานะ Retake', checkExamStatus('TEST004').employee.Status === 'Retake', '');
  } catch (err) {
    check('ข้อผิดพลาดระหว่างทดสอบ', false, String(err && err.stack || err));
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName('TestResults') || ss.insertSheet('TestResults');
  sh.clear();
  sh.getRange(1, 1, 1, 4).setValues([['Timestamp', 'TestCase', 'Result', 'Detail']]).setFontWeight('bold');
  if (results.length) sh.getRange(2, 1, results.length, 4).setValues(results);
  var failed = results.filter(function (r) { return r[2] !== 'PASS'; }).length;
  generateDashboard();
  safeAlert_('ชุดทดสอบใน Google: ผ่าน ' + (results.length - failed) + ' / ' + results.length + ' (ดูชีต TestResults)');
  return { total: results.length, failed: failed, results: results };
}
