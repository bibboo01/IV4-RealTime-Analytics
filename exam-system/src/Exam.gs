/**
 * Exam.gs
 * ตรรกะหลักของการสอบ: ตรวจคลังข้อสอบ, ตรวจตัวตน, ตรวจสิทธิ์, สุ่มข้อสอบ, จัดสรร, ตรวจคะแนน, อัปเดตสถานะ
 */

var EMAIL_RE_ = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
var EMPLOYEE_ID_RE_ = /^[A-Z0-9_-]{1,30}$/;

// ============================================================
// คลังข้อสอบ
// ============================================================

/**
 * ตรวจคลังข้อสอบทุกข้อ: QuestionID ไม่ซ้ำ, มีตัวเลือก A-E ครบและไม่ซ้ำกัน, เฉลยเป็น A-E, Difficulty ถูกต้อง
 * และจำนวนข้อ Active พอให้สอบครบทุกครั้งโดยไม่ซ้ำ (QuestionsPerExam × MaxAttempts)
 * @return {{ok:boolean, active:number, valid:number, required:number, errors:string[], summary:string}}
 */
function validateQuestionBank() {
  var cfg = getConfig();
  var table = readTable(APP.SHEETS.QUESTION_BANK);
  var errors = [];
  var seen = {};
  var active = 0;
  var valid = 0;

  table.rows.forEach(function (q) {
    var problems = questionProblems_(q);
    var id = String(q.QuestionID).trim();
    if (id && seen[id]) problems.push('QuestionID ซ้ำกับแถว ' + seen[id]);
    if (id) seen[id] = q._row;
    if (isActive_(q.Active)) {
      active++;
      if (!problems.length) valid++;
    }
    if (problems.length) errors.push('แถว ' + q._row + ' (' + (id || 'ไม่มี ID') + '): ' + problems.join(', '));
  });

  var required = cfg.QuestionsPerExam * cfg.MaxAttempts;
  if (valid < required) {
    errors.push('ข้อสอบ Active ที่ถูกต้องมี ' + valid + ' ข้อ น้อยกว่าที่ต้องใช้ ' + required +
      ' ข้อ (' + cfg.QuestionsPerExam + ' ข้อ × ' + cfg.MaxAttempts + ' ครั้ง) ผู้สอบครั้งหลังๆ อาจได้ข้อสอบไม่ครบ');
  }
  return {
    ok: errors.length === 0,
    active: active,
    valid: valid,
    required: required,
    errors: errors,
    summary: 'ข้อสอบ Active ' + active + ' ข้อ, ถูกต้อง ' + valid + ' ข้อ, ต้องใช้อย่างน้อย ' + required +
      ' ข้อ, พบปัญหา ' + errors.length + ' รายการ'
  };
}

/** คืนรายการปัญหาของข้อสอบหนึ่งข้อ (ว่าง = ใช้ได้) */
function questionProblems_(q) {
  var p = [];
  if (!String(q.QuestionID || '').trim()) p.push('ไม่มี QuestionID');
  if (!String(q.Question || '').trim()) p.push('ไม่มีโจทย์');
  var texts = {};
  APP.CHOICE_KEYS.forEach(function (k) {
    var t = String(q['Choice' + k] === undefined ? '' : q['Choice' + k]).trim();
    if (!t) p.push('ไม่มี Choice' + k);
    else if (texts[t]) p.push('Choice' + k + ' ซ้ำกับ Choice' + texts[t]);
    else texts[t] = k;
  });
  var ans = String(q.CorrectAnswer || '').trim().toUpperCase();
  if (APP.CHOICE_KEYS.indexOf(ans) < 0) p.push('CorrectAnswer ต้องเป็น A-E');
  if (q.Difficulty && APP.DIFFICULTIES.indexOf(String(q.Difficulty).trim()) < 0) p.push('Difficulty ต้องเป็น Easy/Medium/Hard');
  return p;
}

function isActive_(v) {
  if (v === true) return true;
  var s = String(v).trim().toUpperCase();
  return s === 'TRUE' || s === 'YES' || s === 'Y' || s === '1';
}

/** map QuestionID → แถวข้อสอบ (ทุกข้อ รวมที่ปิดใช้งาน เพื่อให้ตรวจข้อสอบที่ออกไปแล้วได้) */
function getQuestionMap_() {
  var map = {};
  readTable(APP.SHEETS.QUESTION_BANK).rows.forEach(function (q) {
    var id = String(q.QuestionID).trim();
    if (id) map[id] = q;
  });
  return map;
}

// ============================================================
// ตัวตนและสิทธิ์
// ============================================================

/**
 * ตรวจ Employee ID + Email กับชีต EmployeeStatus
 * - รหัสมีอยู่ อีเมลตรง                    → ok
 * - รหัสมีอยู่ อีเมลไม่ตรง                  → ID_EMAIL_MISMATCH
 * - รหัสไม่มี แต่อีเมลเป็นของรหัสอื่น         → EMAIL_IN_USE
 * - ไม่มีทั้งคู่                             → NOT_REGISTERED (หรือ isNew ถ้า AllowSelfRegister)
 * - ข้อมูลในชีตซ้ำกันเอง                    → DATA_CONFLICT
 */
function validateEmployee(employeeId, email) {
  var id = normalizeEmployeeId(employeeId);
  var mail = normalizeEmail(email);
  if (!id) return fail_('MISSING_ID', 'กรุณากรอกรหัสพนักงาน');
  if (!EMPLOYEE_ID_RE_.test(id)) return fail_('INVALID_ID', 'รหัสพนักงานมีรูปแบบไม่ถูกต้อง: ' + id);
  if (!mail) return fail_('MISSING_EMAIL', 'กรุณากรอกอีเมล');
  if (!EMAIL_RE_.test(mail)) return fail_('INVALID_EMAIL', 'อีเมลมีรูปแบบไม่ถูกต้อง: ' + mail);

  var rows = readTable(APP.SHEETS.EMPLOYEE_STATUS).rows;
  var byId = rows.filter(function (r) { return normalizeEmployeeId(r.EmployeeID) === id; });
  var byEmail = rows.filter(function (r) { return normalizeEmail(r.Email) === mail; });

  if (byId.length > 1) return fail_('DATA_CONFLICT', 'รหัสพนักงาน ' + id + ' มีมากกว่า 1 แถวในชีต EmployeeStatus กรุณาติดต่อผู้ดูแล');
  if (byEmail.length > 1) return fail_('DATA_CONFLICT', 'อีเมล ' + mail + ' ถูกใช้กับหลายรหัสพนักงานในชีต EmployeeStatus กรุณาติดต่อผู้ดูแล');

  if (byId.length === 1) {
    if (normalizeEmail(byId[0].Email) !== mail) {
      return fail_('ID_EMAIL_MISMATCH', 'รหัสพนักงานและอีเมลไม่ตรงกับที่ลงทะเบียนไว้');
    }
    return { ok: true, isNew: false, employee: toEmployee_(byId[0]) };
  }
  if (byEmail.length === 1) {
    return fail_('EMAIL_IN_USE', 'อีเมลนี้ลงทะเบียนไว้กับรหัสพนักงานอื่นแล้ว');
  }
  if (!getConfig().AllowSelfRegister) {
    return fail_('NOT_REGISTERED', 'ไม่พบรหัสพนักงานนี้ในระบบ กรุณาติดต่อผู้ดูแล');
  }
  return { ok: true, isNew: true, employee: { EmployeeID: id, Email: mail, Attempts: 0, Status: APP.STATUS.READY, Name: '' } };
}

function fail_(code, message) {
  return { ok: false, code: code, message: message };
}

function toEmployee_(row) {
  return {
    EmployeeID: normalizeEmployeeId(row.EmployeeID),
    Email: normalizeEmail(row.Email),
    Attempts: Number(row.Attempts) || 0,
    Status: String(row.Status || APP.STATUS.READY),
    Name: row.Name || ''
  };
}

/**
 * ตรวจสิทธิ์การสอบจากประวัติจริงในชีต ExamHistory (ไม่เชื่อตัวเลข Attempts อย่างเดียว)
 * @return {{eligible:boolean, code:string, message:string, attemptsUsed:number, nextAttempt:number,
 *           pendingExam:Object|null, employee:Object|null}}
 */
function checkExamStatus(employeeId) {
  var cfg = getConfig();
  var id = normalizeEmployeeId(employeeId);
  var empRow = readTable(APP.SHEETS.EMPLOYEE_STATUS).rows.filter(function (r) {
    return normalizeEmployeeId(r.EmployeeID) === id;
  })[0];
  var employee = empRow ? toEmployee_(empRow) : null;
  var history = readTable(APP.SHEETS.EXAM_HISTORY).rows.filter(function (r) {
    return normalizeEmployeeId(r.EmployeeID) === id;
  });

  var attemptsUsed = Math.max(history.length, employee ? employee.Attempts : 0);
  var pending = history.filter(function (r) { return r.Result === APP.RESULT.PENDING; });
  var passed = history.some(function (r) { return r.Result === APP.RESULT.PASS; }) ||
    (employee && employee.Status === APP.STATUS.PASSED);

  var base = { attemptsUsed: attemptsUsed, nextAttempt: attemptsUsed + 1, pendingExam: null, employee: employee };

  if (!employee) return merge_(base, { eligible: false, code: 'NOT_REGISTERED', message: 'ไม่พบรหัสพนักงานในระบบ' });
  if (pending.length > 1) {
    return merge_(base, { eligible: false, code: 'DATA_CONFLICT', message: 'พบข้อสอบค้างมากกว่า 1 ชุด กรุณาติดต่อผู้ดูแล' });
  }
  if (pending.length === 1) {
    return merge_(base, { eligible: false, code: 'IN_PROGRESS', message: 'มีข้อสอบที่ยังไม่ได้ส่งคำตอบ', pendingExam: pending[0] });
  }
  if (passed) return merge_(base, { eligible: false, code: 'ALREADY_PASSED', message: 'สอบผ่านแล้ว ไม่ต้องสอบอีก' });
  if (attemptsUsed >= cfg.MaxAttempts) {
    return merge_(base, { eligible: false, code: 'MAX_ATTEMPTS', message: 'ใช้สิทธิ์สอบครบ ' + cfg.MaxAttempts + ' ครั้งแล้ว' });
  }
  return merge_(base, { eligible: true, code: 'ELIGIBLE', message: 'สอบได้ ครั้งที่ ' + (attemptsUsed + 1) });
}

function merge_(a, b) {
  var o = {};
  Object.keys(a).forEach(function (k) { o[k] = a[k]; });
  Object.keys(b).forEach(function (k) { o[k] = b[k]; });
  return o;
}

// ============================================================
// สุ่มและจัดสรรข้อสอบ
// ============================================================

/** QuestionID ทั้งหมดที่พนักงานคนนี้เคยได้รับ */
function getUsedQuestionIds_(employeeId) {
  var id = normalizeEmployeeId(employeeId);
  var used = {};
  readTable(APP.SHEETS.EXAM_ALLOCATION).rows.forEach(function (r) {
    if (normalizeEmployeeId(r.EmployeeID) === id) used[String(r.QuestionID).trim()] = true;
  });
  return used;
}

/**
 * สุ่มข้อสอบ count ข้อจากข้อที่ Active, ถูกต้อง และพนักงานคนนี้ยังไม่เคยได้รับ (Fisher–Yates)
 * @return {Object[]} แถวข้อสอบ
 */
function generateRandomQuestions(employeeId, count) {
  var used = getUsedQuestionIds_(employeeId);
  var pool = readTable(APP.SHEETS.QUESTION_BANK).rows.filter(function (q) {
    return isActive_(q.Active) && !used[String(q.QuestionID).trim()] && questionProblems_(q).length === 0;
  });
  // กันกรณี QuestionID ซ้ำในคลัง: เลือกแถวแรกของแต่ละ ID
  var seen = {};
  pool = pool.filter(function (q) {
    var id = String(q.QuestionID).trim();
    if (seen[id]) return false;
    seen[id] = true;
    return true;
  });
  if (pool.length < count) {
    throw examError('INSUFFICIENT_QUESTIONS', 'ข้อสอบที่ยังไม่เคยได้รับเหลือ ' + pool.length + ' ข้อ ไม่พอสำหรับ ' + count + ' ข้อ');
  }
  shuffleInPlace_(pool);
  return pool.slice(0, count);
}

function shuffleInPlace_(arr) {
  for (var i = arr.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

/**
 * บันทึกข้อสอบที่จัดสรร (ExamAllocation) และแถวประวัติ (ExamHistory, Result = Pending)
 * ตรวจซ้ำอีกชั้นก่อนเขียน: ครั้งที่ไม่เกิน, ไม่มีข้อที่เคยได้รับ, ExamID/FormID ไม่ซ้ำ
 */
function assignQuestions(examId, employee, attempt, formInfo, questions) {
  var cfg = getConfig();
  if (attempt > cfg.MaxAttempts) throw examError('MAX_ATTEMPTS', 'ครั้งที่ ' + attempt + ' เกินจำนวนสูงสุด ' + cfg.MaxAttempts);
  if (questions.length !== cfg.QuestionsPerExam) {
    throw examError('BAD_ALLOCATION', 'จำนวนข้อ ' + questions.length + ' ไม่เท่ากับ ' + cfg.QuestionsPerExam);
  }
  var used = getUsedQuestionIds_(employee.EmployeeID);
  var dup = questions.filter(function (q) { return used[String(q.QuestionID).trim()]; });
  if (dup.length) throw examError('DUPLICATE_QUESTION', 'ข้อสอบซ้ำกับครั้งก่อน: ' + dup.map(function (q) { return q.QuestionID; }).join(', '));

  var history = readTable(APP.SHEETS.EXAM_HISTORY).rows;
  if (history.some(function (r) { return r.ExamID === examId || r.FormID === formInfo.formId; })) {
    throw examError('DUPLICATE_EXAM', 'ExamID หรือ FormID ซ้ำกับที่มีอยู่');
  }
  if (history.some(function (r) {
    return normalizeEmployeeId(r.EmployeeID) === employee.EmployeeID && Number(r.Attempt) === attempt;
  })) {
    throw examError('DUPLICATE_ATTEMPT', 'มีการสอบครั้งที่ ' + attempt + ' ของ ' + employee.EmployeeID + ' อยู่แล้ว');
  }

  var itemByQ = {};
  formInfo.items.forEach(function (it) { itemByQ[it.questionId] = it; });

  appendObjects(APP.SHEETS.EXAM_ALLOCATION, questions.map(function (q) {
    var it = itemByQ[q.QuestionID];
    if (!it) throw examError('BAD_ALLOCATION', 'ไม่พบคำถาม ' + q.QuestionID + ' ในฟอร์ม');
    return {
      EmployeeID: employee.EmployeeID, Attempt: attempt, ExamID: examId, QuestionID: q.QuestionID,
      ItemID: String(it.itemId), ChoiceOrder: it.choiceOrder, Answer: '', IsCorrect: ''
    };
  }));

  appendObjects(APP.SHEETS.EXAM_HISTORY, [{
    ExamID: examId, EmployeeID: employee.EmployeeID, Email: employee.Email, Attempt: attempt,
    FormID: formInfo.formId, Score: '', TotalScore: questions.length, Percentage: '',
    Result: APP.RESULT.PENDING, StartDate: new Date(), SubmitDate: '', FormUrl: formInfo.publishedUrl
  }]);
}

// ============================================================
// ตรวจคะแนน
// ============================================================

/**
 * ตรวจคะแนนข้อสอบหนึ่งชุด
 * @param {string} examId
 * @param {Object} answers map QuestionID → ตัวอักษรที่ตอบ (A-E) หรือ '' ถ้าไม่ตอบ
 * @return {{score:number, total:number, percentage:number, passed:boolean, result:string, details:Object[]}}
 */
function gradeExam(examId, answers) {
  var cfg = getConfig();
  var alloc = readTable(APP.SHEETS.EXAM_ALLOCATION).rows.filter(function (r) { return r.ExamID === examId; });
  if (!alloc.length) throw examError('UNKNOWN_EXAM', 'ไม่พบการจัดสรรข้อสอบของ ' + examId);
  var bank = getQuestionMap_();
  var score = 0;
  var details = alloc.map(function (r) {
    var qid = String(r.QuestionID).trim();
    var q = bank[qid];
    if (!q) throw examError('QUESTION_MISSING', 'ไม่พบข้อ ' + qid + ' ในคลังข้อสอบ (ถูกลบ?) ตรวจคะแนนไม่ได้');
    var correct = String(q.CorrectAnswer).trim().toUpperCase();
    var given = String(answers[qid] || '').trim().toUpperCase();
    var ok = given !== '' && given === correct;
    if (ok) score++;
    return { questionId: qid, row: r._row, answer: given, correct: correct, isCorrect: ok };
  });
  var total = alloc.length;
  var passScore = calcPassScore(total, cfg.PassPercent);
  var passed = score >= passScore;
  return {
    score: score,
    total: total,
    passScore: passScore,
    percentage: Math.round(score / total * 10000) / 100,
    passed: passed,
    result: passed ? APP.RESULT.PASS : APP.RESULT.FAIL,
    details: details
  };
}

/** สถานะพนักงานหลังตรวจข้อสอบครั้งที่ attempt */
function statusAfterResult(passed, attempt, maxAttempts) {
  if (passed) return APP.STATUS.PASSED;
  return attempt >= maxAttempts ? APP.STATUS.FAILED : APP.STATUS.RETAKE;
}

/**
 * อัปเดตแถวของพนักงานในชีต EmployeeStatus
 * @param {string} employeeId
 * @param {Object} changes เช่น {Status:'Passed', PassedDate:new Date()}
 */
function updateEmployeeStatus(employeeId, changes) {
  var id = normalizeEmployeeId(employeeId);
  var table = readTable(APP.SHEETS.EMPLOYEE_STATUS);
  var rows = table.rows.filter(function (r) { return normalizeEmployeeId(r.EmployeeID) === id; });
  if (rows.length !== 1) throw examError('DATA_CONFLICT', 'พบแถวของ ' + id + ' จำนวน ' + rows.length + ' แถว');
  var c = merge_(changes, { UpdatedAt: new Date() });
  if (c.Status && Object.keys(APP.STATUS).map(function (k) { return APP.STATUS[k]; }).indexOf(c.Status) < 0) {
    throw new Error('สถานะไม่ถูกต้อง: ' + c.Status);
  }
  updateRow(table, rows[0]._row, c);
}

/** หาแถวประวัติจาก ExamID */
function findExam_(examId) {
  return readTable(APP.SHEETS.EXAM_HISTORY).rows.filter(function (r) { return r.ExamID === examId; })[0] || null;
}
