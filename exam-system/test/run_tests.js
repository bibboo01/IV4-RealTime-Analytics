// Local test suite for the exam system. Run: node exam-system/test/run_tests.js
'use strict';
const { createContext } = require('./gas_mock');

const results = [];
let current = '';
function test(id, name, fn) {
  current = id;
  try {
    fn();
    results.push({ id, name, ok: true });
  } catch (err) {
    results.push({ id, name, ok: false, err: err && err.stack || String(err) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error('Assertion failed: ' + msg); }
function eq(a, b, msg) { if (a !== b) throw new Error(`${msg}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }

function fresh(configOverrides) {
  const ctx = createContext();
  ctx.setupSystem();
  ctx.loadTestData();
  Object.entries(configOverrides || {}).forEach(([k, v]) => ctx.setConfigValue(k, v));
  ctx.resetConfigCache();
  return ctx;
}
const rows = (ctx, sheet) => ctx.readTable(sheet).rows;
const audit = (ctx, ev) => rows(ctx, 'AuditLog').filter(r => r.Event === ev);
function req(ctx, id, email) { const r = ctx.requestExam(id, email, 'test'); assert(!ctx.__env.lockHeld, 'lock released after requestExam'); return r; }
function submit(ctx, examId, correct, opts) {
  opts = opts || {};
  ctx.__env.nextRespondentEmail = opts.email !== undefined ? opts.email : ctx.findExam_(examId).Email;
  ctx.submitSimulatedAnswers(examId, correct, opts.typedId);
}
function grade(ctx) { const r = ctx.processPendingSubmissions(); assert(!ctx.__env.lockHeld, 'lock released after processing'); return r; }
function takeExam(ctx, id, correct) {
  const r = req(ctx, id, id.toLowerCase() + '@example.com');
  assert(r.ok && r.code === 'ISSUED', 'issued: ' + JSON.stringify(r));
  submit(ctx, r.examId, correct);
  grade(ctx);
  return { req: r, exam: ctx.findExam_(r.examId) };
}

// ======================= Unit tests =======================

test('U01', 'เกณฑ์ผ่าน: 60% ของ 20 ข้อ = 12 คะแนน', () => {
  const ctx = createContext();
  eq(ctx.calcPassScore(20, 60), 12, 'pass score 20@60');
  eq(ctx.calcPassScore(10, 60), 6, 'pass score 10@60');
  eq(ctx.calcPassScore(7, 60), 5, 'rounds up 4.2 -> 5');
});

test('U02', 'setupSystem สร้างชีตครบ หัวคอลัมน์ตามสเปก ค่า config และ trigger 2 ตัว', () => {
  const ctx = createContext();
  const out = ctx.setupSystem();
  ['QuestionBank', 'EmployeeStatus', 'ExamHistory', 'ExamAllocation', 'SystemConfig', 'Dashboard', 'AuditLog', 'EmailLog']
    .forEach(n => assert(ctx.__ss.getSheetByName(n), 'sheet ' + n));
  const qb = ctx.readTable('QuestionBank').headers;
  ['QuestionID', 'Category', 'Difficulty', 'Question', 'ChoiceA', 'ChoiceB', 'ChoiceC', 'ChoiceD', 'ChoiceE', 'CorrectAnswer', 'Explanation', 'Active']
    .forEach(h => assert(qb.includes(h), 'QuestionBank header ' + h));
  const eh = ctx.readTable('ExamHistory').headers;
  ['ExamID', 'EmployeeID', 'Email', 'Attempt', 'FormID', 'Score', 'TotalScore', 'Percentage', 'Result', 'StartDate', 'SubmitDate']
    .forEach(h => assert(eh.includes(h), 'ExamHistory header ' + h));
  const cfg = ctx.getConfig();
  eq(cfg.QuestionsPerExam, 20, 'QuestionsPerExam'); eq(cfg.MaxAttempts, 5, 'MaxAttempts'); eq(cfg.PassScore, 12, 'PassScore');
  assert(cfg.RequestFormId && out.requestFormUrl, 'request form created');
  eq(ctx.__env.triggers.length, 2, 'two triggers');
  assert(ctx.__ss.getSheetByName('QuestionBank').getProtections().length === 1, 'QuestionBank protected');
});

test('U03', 'รัน setupSystem ซ้ำ: ไม่สร้าง config/ฟอร์มขอสอบ/trigger ซ้ำ และไม่ลบข้อมูล', () => {
  const ctx = fresh();
  const formId = ctx.getConfig().RequestFormId;
  const cfgRows = rows(ctx, 'SystemConfig').length;
  ctx.setupSystem();
  eq(ctx.getConfig().RequestFormId, formId, 'same request form');
  eq(rows(ctx, 'SystemConfig').length, cfgRows, 'no duplicate config');
  eq(ctx.__env.triggers.length, 2, 'still two triggers');
  eq(rows(ctx, 'QuestionBank').length, 100, 'questions kept');
});

test('U04', 'ข้อสอบจำลอง 100 ข้อ: 5 ตัวเลือก เฉลยถูกต้องทางคณิตศาสตร์ Easy/Medium/Hard = 30/50/20', () => {
  const ctx = createContext();
  const qs = ctx.buildTestQuestions(100);
  eq(qs.length, 100, 'count');
  const diff = { Easy: 0, Medium: 0, Hard: 0 };
  qs.forEach(q => {
    const m = q.Question.match(/(\d+) \+ (\d+)/);
    eq(Number(q['Choice' + q.CorrectAnswer]), Number(m[1]) + Number(m[2]), q.QuestionID + ' correct value');
    const vals = ['A', 'B', 'C', 'D', 'E'].map(k => q['Choice' + k]);
    eq(new Set(vals).size, 5, q.QuestionID + ' distinct choices');
    diff[q.Difficulty]++;
  });
  eq(JSON.stringify(diff), JSON.stringify({ Easy: 30, Medium: 50, Hard: 20 }), 'difficulty split');
});

test('U05', 'validateQuestionBank: ข้อมูลจำลองผ่าน และจับข้อผิดพลาดได้', () => {
  const ctx = fresh();
  let r = ctx.validateQuestionBank();
  assert(r.ok, r.summary + ' ' + r.errors.join('|'));
  eq(r.valid, 100, 'valid 100');
  const t = ctx.readTable('QuestionBank');
  const q = t.rows;
  ctx.updateRow(t, q[0]._row, { ChoiceE: '' });            // missing E
  ctx.updateRow(t, q[1]._row, { CorrectAnswer: 'F' });     // bad answer
  ctx.updateRow(t, q[2]._row, { QuestionID: q[3].QuestionID }); // duplicate ID
  ctx.updateRow(t, q[4]._row, { ChoiceB: q[4].ChoiceA });  // duplicate choice text
  ctx.updateRow(t, q[5]._row, { Difficulty: 'Super' });
  r = ctx.validateQuestionBank();
  assert(!r.ok, 'should fail');
  const all = r.errors.join('\n');
  ['ไม่มี ChoiceE', 'CorrectAnswer ต้องเป็น A-E', 'QuestionID ซ้ำ', 'ChoiceB ซ้ำกับ ChoiceA', 'Difficulty', 'น้อยกว่าที่ต้องใช้ 100']
    .forEach(s => assert(all.includes(s), 'error mentions ' + s));
});

test('U06', 'generateRandomQuestions: 20 ข้อไม่ซ้ำ เฉพาะ Active และสุ่มต่างกันทุกครั้ง', () => {
  const ctx = fresh();
  const t = ctx.readTable('QuestionBank');
  t.rows.slice(0, 10).forEach(r => ctx.updateRow(t, r._row, { Active: false }));
  const a = ctx.generateRandomQuestions('TEST001', 20).map(q => q.QuestionID);
  const b = ctx.generateRandomQuestions('TEST001', 20).map(q => q.QuestionID);
  eq(new Set(a).size, 20, 'distinct');
  assert(a.every(id => Number(id.slice(1)) > 10), 'no inactive questions');
  assert(a.join() !== b.join(), 'two draws differ');
});

test('U07', 'validateEmployee: ตรง/ไม่ตรง/อีเมลของคนอื่น/ไม่ลงทะเบียน/รูปแบบผิด/ตัวพิมพ์', () => {
  const ctx = fresh();
  eq(ctx.validateEmployee('TEST001', 'test001@example.com').ok, true, 'exact');
  eq(ctx.validateEmployee(' test001 ', ' TEST001@Example.com ').ok, true, 'case/space-insensitive');
  eq(ctx.validateEmployee('TEST001', 'test002@example.com').code, 'ID_EMAIL_MISMATCH', 'mismatch');
  eq(ctx.validateEmployee('NEW999', 'test002@example.com').code, 'EMAIL_IN_USE', 'email used by another ID');
  eq(ctx.validateEmployee('NEW999', 'new999@example.com').code, 'NOT_REGISTERED', 'not registered');
  eq(ctx.validateEmployee('', 'a@example.com').code, 'MISSING_ID', 'missing id');
  eq(ctx.validateEmployee('BAD ID!', 'a@example.com').code, 'INVALID_ID', 'invalid id');
  eq(ctx.validateEmployee('X1', 'not-an-email').code, 'INVALID_EMAIL', 'invalid email');
  ctx.setConfigValue('AllowSelfRegister', true);
  const r = ctx.validateEmployee('NEW999', 'new999@example.com');
  assert(r.ok && r.isNew, 'self register allowed');
});

test('U08', 'validateEmployee: ข้อมูลซ้ำในชีต (ID เดียวกัน 2 แถว / อีเมลเดียวกัน 2 ID) ถูกบล็อก', () => {
  const ctx = fresh();
  ctx.appendObjects('EmployeeStatus', [{ EmployeeID: 'TEST001', Email: 'other@example.com', Attempts: 0, Status: 'Ready' }]);
  eq(ctx.validateEmployee('TEST001', 'test001@example.com').code, 'DATA_CONFLICT', 'dup id');
  const ctx2 = fresh();
  ctx2.appendObjects('EmployeeStatus', [{ EmployeeID: 'TEST009', Email: 'test002@example.com', Attempts: 0, Status: 'Ready' }]);
  eq(ctx2.validateEmployee('TEST002', 'test002@example.com').code, 'DATA_CONFLICT', 'dup email');
});

test('U09', 'statusAfterResult: ผ่าน→Passed, ไม่ผ่านครั้ง 1-4→Retake, ไม่ผ่านครั้ง 5→Failed', () => {
  const ctx = createContext();
  eq(ctx.statusAfterResult(true, 3, 5), 'Passed', 'pass');
  eq(ctx.statusAfterResult(false, 4, 5), 'Retake', 'retake');
  eq(ctx.statusAfterResult(false, 5, 5), 'Failed', 'failed');
});

// ======================= Integration tests =======================

test('I01', 'สอบผ่านครั้งแรก: ออกข้อสอบ ส่งอีเมล ตรวจคะแนน ปิดฟอร์ม ปิดสิทธิ์', () => {
  const ctx = fresh();
  const { req: r, exam } = takeExam(ctx, 'TEST001', 15);
  eq(r.attempt, 1, 'attempt 1');
  eq(exam.Result, 'Pass', 'result'); eq(exam.Score, 15, 'score'); eq(exam.TotalScore, 20, 'total'); eq(exam.Percentage, 75, 'pct');
  assert(exam.SubmitDate instanceof Date && exam.ResponseID, 'submit date + response id');
  const emp = rows(ctx, 'EmployeeStatus').find(e => e.EmployeeID === 'TEST001');
  eq(emp.Status, 'Passed', 'status'); eq(emp.Attempts, 1, 'attempts'); assert(emp.PassedDate instanceof Date, 'passed date');
  eq(ctx.FormApp.openById(exam.FormID).isAcceptingResponses(), false, 'form closed');
  const mails = rows(ctx, 'EmailLog').filter(m => m.To === 'test001@example.com');
  eq(mails.length, 2, 'link + result email');
  assert(mails[0].Body.includes(exam.FormUrl), 'link email has form url');
  assert(/ผ่าน/.test(mails[1].Subject) && mails[1].Body.includes('15 / 20'), 'result email');
  eq(ctx.__env.mails.length, 0, 'TestMode: no real email sent');
  const again = req(ctx, 'TEST001', 'test001@example.com');
  eq(again.code, 'ALREADY_PASSED', 'locked after pass');
  eq(rows(ctx, 'ExamHistory').length, 1, 'no new exam');
});

test('I02', 'สอบไม่ผ่านครบ 5 ครั้ง: ได้ข้อสอบ 100 ข้อไม่ซ้ำ สถานะ Failed ขอครั้งที่ 6 ไม่ได้', () => {
  const ctx = fresh();
  for (let a = 1; a <= 5; a++) {
    const { req: r, exam } = takeExam(ctx, 'TEST002', 11);
    eq(r.attempt, a, 'attempt ' + a); eq(exam.Result, 'Fail', 'fail ' + a);
    const st = rows(ctx, 'EmployeeStatus').find(e => e.EmployeeID === 'TEST002').Status;
    eq(st, a < 5 ? 'Retake' : 'Failed', 'status after ' + a);
  }
  const used = rows(ctx, 'ExamAllocation').filter(r => r.EmployeeID === 'TEST002').map(r => r.QuestionID);
  eq(used.length, 100, 'allocated 100'); eq(new Set(used).size, 100, 'all unique');
  const r6 = req(ctx, 'TEST002', 'test002@example.com');
  eq(r6.code, 'MAX_ATTEMPTS', '6th denied');
  eq(rows(ctx, 'ExamHistory').length, 5, 'only 5 exams');
  const last = rows(ctx, 'EmailLog').filter(m => m.To === 'test002@example.com').slice(-1)[0];
  assert(last.Subject.includes('ไม่สามารถออกข้อสอบได้'), 'denial notice emailed to registered address');
});

test('I03', 'ไม่ผ่าน 2 ครั้งแล้วผ่านครั้งที่ 3: ข้อสอบ 60 ข้อไม่ซ้ำ สถานะ Passed', () => {
  const ctx = fresh();
  takeExam(ctx, 'TEST003', 8);
  takeExam(ctx, 'TEST003', 11);
  const { exam } = takeExam(ctx, 'TEST003', 18);
  eq(exam.Attempt, 3, 'attempt 3'); eq(exam.Result, 'Pass', 'pass');
  const used = rows(ctx, 'ExamAllocation').filter(r => r.EmployeeID === 'TEST003').map(r => r.QuestionID);
  eq(new Set(used).size, 60, '60 unique');
  const emp = rows(ctx, 'EmployeeStatus').find(e => e.EmployeeID === 'TEST003');
  eq(emp.Status, 'Passed', 'status'); eq(emp.BestScore, 18, 'best score'); eq(emp.Attempts, 3, 'attempts');
  eq(req(ctx, 'TEST003', 'test003@example.com').code, 'ALREADY_PASSED', 'locked');
});

test('I04', 'ขอบเกณฑ์: 12 คะแนน = ผ่าน, 11 คะแนน = ไม่ผ่าน, 0 คะแนน = ไม่ผ่าน', () => {
  const ctx = fresh();
  eq(takeExam(ctx, 'TEST001', 12).exam.Result, 'Pass', '12');
  eq(takeExam(ctx, 'TEST002', 11).exam.Result, 'Fail', '11');
  const z = takeExam(ctx, 'TEST003', 0).exam;
  eq(z.Result, 'Fail', '0'); eq(z.Score, 0, 'score 0');
});

test('I05', 'บันทึก Answer/IsCorrect รายข้อ และแปลงคำตอบถูกต้องแม้สลับลำดับตัวเลือก', () => {
  const ctx = fresh();
  const { exam } = takeExam(ctx, 'TEST001', 13);
  const al = rows(ctx, 'ExamAllocation').filter(r => r.ExamID === exam.ExamID);
  eq(al.length, 20, '20 rows');
  eq(al.filter(r => r.IsCorrect === true).length, 13, '13 correct flags');
  assert(al.some(r => r.ChoiceOrder !== 'ABCDE'), 'choices were shuffled');
  assert(al.every(r => /^[A-E]{5}$/.test(r.ChoiceOrder) && new Set(r.ChoiceOrder).size === 5), 'valid order');
  const bank = ctx.getQuestionMap_();
  al.forEach(r => eq(r.IsCorrect, r.Answer === bank[r.QuestionID].CorrectAnswer, 'flag matches ' + r.QuestionID));
});

test('I06', 'ส่งคำตอบซ้ำ: ใช้คำตอบแรกเท่านั้น บันทึก DUPLICATE_SUBMISSION', () => {
  const ctx = fresh();
  const r = req(ctx, 'TEST004', 'test004@example.com');
  submit(ctx, r.examId, 5);
  submit(ctx, r.examId, 20);
  grade(ctx);
  const exam = ctx.findExam_(r.examId);
  eq(exam.Score, 5, 'first response counted'); eq(exam.Result, 'Fail', 'fail');
  eq(audit(ctx, 'DUPLICATE_SUBMISSION').length, 1, 'duplicate logged');
  eq(ctx.processExamSubmission(exam.FormID).code, 'ALREADY_GRADED', 're-process is no-op');
  eq(ctx.findExam_(r.examId).Score, 5, 'score unchanged');
});

test('I07', 'ส่งคำตอบหลังตรวจแล้ว: ฟอร์มปิดรับคำตอบ', () => {
  const ctx = fresh();
  const { exam } = takeExam(ctx, 'TEST001', 10);
  let threw = false;
  try { submit(ctx, exam.ExamID, 20); } catch (e) { threw = /not accepting/.test(e.message); }
  assert(threw, 'closed form rejects submission');
});

test('I08', 'ขอสอบซ้ำระหว่างมีข้อสอบค้าง: ได้ลิงก์เดิม ไม่สร้างข้อสอบหรือใช้สิทธิ์เพิ่ม', () => {
  const ctx = fresh();
  const r1 = req(ctx, 'TEST005', 'test005@example.com');
  const r2 = req(ctx, 'TEST005', 'test005@example.com');
  eq(r2.code, 'RESENT', 'resent'); eq(r2.examId, r1.examId, 'same exam');
  eq(rows(ctx, 'ExamHistory').length, 1, 'one exam');
  eq(rows(ctx, 'ExamAllocation').length, 20, '20 allocations');
  eq(rows(ctx, 'EmployeeStatus').find(e => e.EmployeeID === 'TEST005').Attempts, 1, 'attempts 1');
  eq(Object.keys(ctx.__env.forms).length, 2, 'request form + one exam form');
});

test('I09', 'Email กับ Employee ID ไม่ตรงกัน: ไม่ออกข้อสอบ บันทึก REQUEST_REJECTED', () => {
  const ctx = fresh();
  eq(req(ctx, 'TEST001', 'test002@example.com').code, 'ID_EMAIL_MISMATCH', 'id with other email');
  eq(req(ctx, 'XYZ1', 'test002@example.com').code, 'EMAIL_IN_USE', 'other id with registered email');
  eq(req(ctx, 'XYZ1', 'xyz1@example.com').code, 'NOT_REGISTERED', 'unknown');
  eq(rows(ctx, 'ExamHistory').length, 0, 'no exams');
  eq(audit(ctx, 'REQUEST_REJECTED').length, 3, 'audited');
  eq(rows(ctx, 'EmailLog').length, 0, 'no email to unverified addresses');
});

test('I10', 'คำตอบจากอีเมลอื่น: ไม่รับ ข้อสอบยังค้าง แล้วรับคำตอบจากเจ้าของ', () => {
  const ctx = fresh();
  const r = req(ctx, 'TEST001', 'test001@example.com');
  submit(ctx, r.examId, 20, { email: 'intruder@example.com' });
  grade(ctx);
  eq(ctx.findExam_(r.examId).Result, 'Pending', 'still pending');
  eq(audit(ctx, 'RESPONSE_REJECTED').length, 1, 'rejected logged');
  grade(ctx);
  eq(audit(ctx, 'RESPONSE_REJECTED').length, 1, 'not re-logged on next poll');
  submit(ctx, r.examId, 9);
  grade(ctx);
  const e = ctx.findExam_(r.examId);
  eq(e.Score, 9, 'owner response graded'); eq(e.RespondentEmail, 'test001@example.com', 'respondent');
});

test('I11', 'กรอกรหัสพนักงานในข้อสอบไม่ตรงเจ้าของ: ไม่รับคำตอบ', () => {
  const ctx = fresh();
  const r = req(ctx, 'TEST001', 'test001@example.com');
  submit(ctx, r.examId, 20, { typedId: 'TEST002' });
  grade(ctx);
  eq(ctx.findExam_(r.examId).Result, 'Pending', 'pending');
  assert(audit(ctx, 'RESPONSE_REJECTED')[0].Detail.includes('EMPLOYEE_ID_MISMATCH'), 'reason');
});

test('I12', 'ไม่มีอีเมลผู้ส่ง (โหมดใช้งานจริง): ไม่รับคำตอบ', () => {
  const ctx = fresh({ TestMode: false });
  const r = req(ctx, 'TEST001', 'test001@example.com');
  submit(ctx, r.examId, 20, { email: '' });
  grade(ctx);
  eq(ctx.findExam_(r.examId).Result, 'Pending', 'pending');
  assert(audit(ctx, 'RESPONSE_REJECTED')[0].Detail.includes('NO_EMAIL'), 'reason');
});

test('I13', 'FormID ที่ระบบไม่ได้สร้าง: ไม่ตรวจ บันทึก UNKNOWN_FORM', () => {
  const ctx = fresh();
  const rogue = ctx.FormApp.create('rogue');
  eq(ctx.processExamSubmission(rogue.getId()).code, 'UNKNOWN_FORM', 'unknown');
  eq(audit(ctx, 'UNKNOWN_FORM').length, 1, 'logged');
});

test('I14', 'ทำงานพร้อมกัน: คำขอที่ 2 ระหว่างคำขอแรกถือ lock ถูกปฏิเสธ (BUSY) ไม่เกิดข้อสอบซ้ำ', () => {
  const ctx = fresh();
  let inner = null;
  ctx.__env.hooks.beforeFormCreate = () => {
    ctx.__env.hooks.beforeFormCreate = null;
    inner = ctx.requestExam('TEST001', 'test001@example.com', 'concurrent');   // same person, same time
  };
  const outer = req(ctx, 'TEST001', 'test001@example.com');
  eq(inner.code, 'BUSY', 'second request blocked by lock');
  eq(outer.code, 'ISSUED', 'first request completes');
  eq(rows(ctx, 'ExamHistory').length, 1, 'only one exam');
  // processing while a request holds the lock is skipped, not interleaved
  ctx.__env.hooks.beforeFormCreate = () => {
    ctx.__env.hooks.beforeFormCreate = null;
    inner = ctx.processPendingSubmissions();
  };
  req(ctx, 'TEST002', 'test002@example.com');
  eq(inner.busy, true, 'grading skipped while locked');
});

test('I15', 'หลายคนสอบพร้อมกัน: 5 คนขอสอบและส่งคำตอบสลับกัน ผลถูกต้องทุกคน', () => {
  const ctx = fresh();
  const ids = ['TEST001', 'TEST002', 'TEST003', 'TEST004', 'TEST005'];
  const scores = { TEST001: 20, TEST002: 3, TEST003: 12, TEST004: 11, TEST005: 17 };
  const reqs = ids.map(id => req(ctx, id, id.toLowerCase() + '@example.com'));
  assert(reqs.every(r => r.code === 'ISSUED'), 'all issued');
  eq(new Set(reqs.map(r => r.examId)).size, 5, 'distinct exam ids');
  [4, 0, 2, 1, 3].forEach(i => submit(ctx, reqs[i].examId, scores[ids[i]]));
  const p = grade(ctx);
  eq(p.graded, 5, 'all graded in one run');
  ids.forEach((id, i) => {
    const e = ctx.findExam_(reqs[i].examId);
    eq(e.Score, scores[id], id + ' score');
    eq(e.Result, scores[id] >= 12 ? 'Pass' : 'Fail', id + ' result');
  });
  eq(ctx.__env.lockAcquisitions, 6, 'every operation took the lock');
});

test('I16', 'สร้างฟอร์มล้มเหลว: ไม่ใช้สิทธิ์ ไม่มีแถวค้าง และปล่อย lock', () => {
  const ctx = fresh();
  ctx.__env.hooks.failFormCreate = true;
  const r = req(ctx, 'TEST001', 'test001@example.com');
  eq(r.ok, false, 'failed');
  eq(rows(ctx, 'ExamHistory').length, 0, 'no history'); eq(rows(ctx, 'ExamAllocation').length, 0, 'no allocation');
  eq(rows(ctx, 'EmployeeStatus').find(e => e.EmployeeID === 'TEST001').Attempts, 0, 'attempt not consumed');
  ctx.__env.hooks.failFormCreate = false;
  eq(req(ctx, 'TEST001', 'test001@example.com').attempt, 1, 'retry gets attempt 1');
});

test('I17', 'บันทึกการจัดสรรล้มเหลว: ลบฟอร์มที่สร้างไปแล้วทิ้ง', () => {
  const ctx = fresh();
  const sheet = ctx.__ss.sheets.ExamAllocation;
  let created = null;
  const origCreate = ctx.FormApp.create;
  ctx.FormApp.create = t => { created = origCreate(t); if (/ครั้งที่/.test(t)) ctx.__ss.sheets.ExamAllocation = undefined; return created; };
  const r = req(ctx, 'TEST001', 'test001@example.com');
  ctx.__ss.sheets.ExamAllocation = sheet;
  ctx.FormApp.create = origCreate;
  eq(r.ok, false, 'failed');
  assert(ctx.__env.trashed.includes(created.getId()), 'orphan form trashed');
  eq(rows(ctx, 'ExamHistory').length, 0, 'no history row');
});

test('I18', 'ข้อสอบไม่พอ: Active เหลือ 30 ข้อ ครั้งที่ 2 ออกไม่ได้ (INSUFFICIENT_QUESTIONS)', () => {
  const ctx = fresh();
  const t = ctx.readTable('QuestionBank');
  t.rows.slice(30).forEach(r => ctx.updateRow(t, r._row, { Active: false }));
  takeExam(ctx, 'TEST001', 5);
  const r = req(ctx, 'TEST001', 'test001@example.com');
  eq(r.code, 'INSUFFICIENT_QUESTIONS', 'blocked');
  eq(rows(ctx, 'EmployeeStatus').find(e => e.EmployeeID === 'TEST001').Attempts, 1, 'attempt not consumed');
});

test('I19', 'ปิดใช้งานข้อสอบหลังออกข้อสอบไปแล้ว: ยังตรวจคะแนนได้', () => {
  const ctx = fresh();
  const r = req(ctx, 'TEST001', 'test001@example.com');
  const t = ctx.readTable('QuestionBank');
  t.rows.forEach(q => ctx.updateRow(t, q._row, { Active: false }));
  submit(ctx, r.examId, 14);
  grade(ctx);
  eq(ctx.findExam_(r.examId).Score, 14, 'graded');
});

test('I20', 'หมดเวลาส่งคำตอบ: Expired 0 คะแนน นับเป็นครั้งที่ไม่ผ่าน (Retake)', () => {
  const ctx = fresh({ ExamExpiryHours: 1 });
  const r = req(ctx, 'TEST001', 'test001@example.com');
  const t = ctx.readTable('ExamHistory');
  ctx.updateRow(t, t.rows[0]._row, { StartDate: new Date(Date.now() - 2 * 3600 * 1000) });
  const p = grade(ctx);
  eq(p.expired, 1, 'expired');
  const e = ctx.findExam_(r.examId);
  eq(e.Result, 'Expired', 'result'); eq(e.Score, 0, 'score');
  eq(rows(ctx, 'EmployeeStatus').find(x => x.EmployeeID === 'TEST001').Status, 'Retake', 'retake');
  eq(req(ctx, 'TEST001', 'test001@example.com').attempt, 2, 'can take attempt 2');
});

test('I21', 'ยังไม่หมดเวลา: ไม่ expire', () => {
  const ctx = fresh({ ExamExpiryHours: 1 });
  req(ctx, 'TEST001', 'test001@example.com');
  eq(grade(ctx).expired, 0, 'not expired');
});

test('I22', 'โหมดใช้งานจริง (TestMode=FALSE): ส่งอีเมลผ่าน MailApp', () => {
  const ctx = fresh({ TestMode: false });
  const r = req(ctx, 'TEST001', 'test001@example.com');
  submit(ctx, r.examId, 12);
  grade(ctx);
  eq(ctx.__env.mails.length, 2, 'two real mails');
  eq(ctx.__env.mails[0].to, 'test001@example.com', 'to');
  eq(ctx.FormApp.openById(ctx.findExam_(r.examId).FormID).settings.setEmailCollectionType, 'RESPONDER_INPUT', 'live mode collects email');
  assert(!ctx.__env.mails[1].body.includes('Explanation') && !/เฉลย/.test(ctx.__env.mails[1].body), 'no answer key in result mail');
});

test('I23', 'เฉลยไม่อยู่ในฟอร์ม: ฟอร์มไม่ใช่ Quiz ไม่มีคำอธิบาย/เฉลย', () => {
  const ctx = fresh();
  const r = req(ctx, 'TEST001', 'test001@example.com');
  const form = ctx.FormApp.openById(ctx.findExam_(r.examId).FormID);
  assert(!('setIsQuiz' in form.settings), 'not a quiz');
  const bank = ctx.getQuestionMap_();
  const text = JSON.stringify(form.items.map(i => [i.title, i.choices.map(c => c.v)]));
  assert(!Object.values(bank).some(q => text.includes(q.Explanation)), 'no explanations in form');
  eq(form.items.length, 21, 'ID item + 20 questions');
  assert(form.items.every(i => i.required), 'all required');
  eq(form.settings.setAllowResponseEdits, false, 'no response edits');
  eq(form.settings.setPublished, true, 'form published');
  assert(!('setEmailCollectionType' in form.settings), 'TestMode: no email collection');
});

test('I24', 'Attempts ในชีตถูกแก้ให้น้อยลง: ระบบนับจากประวัติจริง ไม่ให้เกิน 5 ครั้ง', () => {
  const ctx = fresh();
  for (let i = 0; i < 5; i++) takeExam(ctx, 'TEST002', 2);
  const t = ctx.readTable('EmployeeStatus');
  ctx.updateRow(t, t.rows.find(r => r.EmployeeID === 'TEST002')._row, { Attempts: 1, Status: 'Retake' });
  eq(req(ctx, 'TEST002', 'test002@example.com').code, 'MAX_ATTEMPTS', 'still blocked');
});

test('I25', 'Dashboard: ตัวเลขสรุปถูกต้อง', () => {
  const ctx = fresh();
  takeExam(ctx, 'TEST001', 15);          // pass att1
  takeExam(ctx, 'TEST002', 10);          // fail att1
  takeExam(ctx, 'TEST002', 13);          // pass att2
  req(ctx, 'TEST003', 'test003@example.com'); // pending
  const st = ctx.generateDashboard();
  eq(st.employees, 5, 'employees'); eq(st.examsIssued, 4, 'issued'); eq(st.examsGraded, 3, 'graded'); eq(st.examsPending, 1, 'pending');
  eq(st.passRate, 66.67, 'pass rate'); eq(st.avgScore, 12.67, 'avg');
  eq(st.statusCounts.Passed, 2, 'passed'); eq(st.statusCounts.InProgress, 1, 'in progress'); eq(st.statusCounts.Ready, 2, 'ready');
  eq(st.perAttempt[0].taken, 2, 'att1 taken'); eq(st.perAttempt[1].passed, 1, 'att2 passed');
  eq(st.items.reduce((s, i) => s + i.used, 0), 60, 'item usage counts graded only');
  eq(ctx.__ss.sheets.Dashboard.charts.length, 2, 'two charts');
  ctx.generateDashboard();
  eq(ctx.__ss.sheets.Dashboard.charts.length, 2, 'charts replaced not duplicated');
});

test('I26', 'ฟอร์มขอสอบ: trigger onRequestFormSubmit ออกข้อสอบได้', () => {
  const ctx = fresh();
  const form = ctx.FormApp.openById(ctx.getConfig().RequestFormId);
  const items = form.getItems();
  const resp = form.createResponse()
    .withItemResponse(items[0].asTextItem().createResponse('TEST005'))
    .withItemResponse(items[1].asTextItem().createResponse('test005@example.com')).submit();
  const r = ctx.onRequestFormSubmit({ response: resp });
  eq(r.code, 'ISSUED', 'issued via request form');
});

test('I27', 'ชุดทดสอบ runLiveTestSuite (ที่ให้รันใน Google) ผ่านทั้งหมดใน mock', () => {
  const ctx = fresh();
  const origSubmit = ctx.submitSimulatedAnswers;
  ctx.__env.nextRespondentEmail = '';  // script-submitted responses carry no respondent email
  const out = ctx.runLiveTestSuite();
  const failed = out.results.filter(r => r[2] !== 'PASS');
  assert(failed.length === 0, 'failed: ' + JSON.stringify(failed));
  assert(out.total >= 15, 'ran ' + out.total + ' checks');
  void origSubmit;
});

// ======================= Report =======================
const passed = results.filter(r => r.ok).length;
results.forEach(r => console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.id}  ${r.name}${r.ok ? '' : '\n      ' + r.err.split('\n').slice(0, 3).join('\n      ')}`));
console.log(`\n${passed}/${results.length} passed`);
if (process.argv.includes('--json')) {
  require('fs').writeFileSync(process.argv[process.argv.indexOf('--json') + 1],
    JSON.stringify({ when: new Date().toISOString(), node: process.version, passed, total: results.length, results }, null, 2));
}
process.exitCode = passed === results.length ? 0 : 1;
