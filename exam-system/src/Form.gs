/**
 * Form.gs
 * สร้าง Google Forms (ฟอร์มขอสอบ และฟอร์มข้อสอบรายบุคคล) และรับ/ตรวจคำตอบที่ส่งเข้ามา
 *
 * ความปลอดภัย: ฟอร์มข้อสอบไม่ได้ตั้งเป็น Quiz และไม่มีเฉลยอยู่ในฟอร์ม เฉลยอยู่เฉพาะในชีต QuestionBank
 * ระบบตรวจคะแนนจากชีตเท่านั้น และรับเฉพาะคำตอบจาก FormID ที่บันทึกไว้ใน ExamHistory
 */

// ============================================================
// ฟอร์มขอสอบ (ใช้ร่วมกันทุกคน สร้างครั้งเดียวตอน setupSystem)
// ============================================================

function createRequestForm() {
  var cfg = getConfig();
  var form = FormApp.create(cfg.SystemName + ' - ขอรับข้อสอบ');
  form.setDescription('กรอกรหัสพนักงานและอีเมลที่ลงทะเบียนไว้ ระบบจะส่งลิงก์ข้อสอบไปที่อีเมลภายในไม่กี่นาที\n' +
    'สอบได้สูงสุด ' + cfg.MaxAttempts + ' ครั้ง ครั้งละ ' + cfg.QuestionsPerExam + ' ข้อ ผ่านเมื่อได้ ' + cfg.PassScore + ' คะแนนขึ้นไป');
  form.setConfirmationMessage('ได้รับคำขอแล้ว กรุณาตรวจอีเมลของคุณ (รวมถึงโฟลเดอร์ Spam)');
  form.setAllowResponseEdits(false);
  form.setShowLinkToRespondAgain(false);
  form.setPublishingSummary(false);
  form.addTextItem().setTitle('รหัสพนักงาน (Employee ID)').setRequired(true);
  form.addTextItem().setTitle('อีเมล (Email)').setRequired(true);
  publishForm_(form);
  moveToExamFolder_(form.getId());
  return form;
}

// ============================================================
// ฟอร์มข้อสอบรายบุคคล
// ============================================================

/**
 * สร้างฟอร์มข้อสอบหนึ่งชุดสำหรับพนักงานหนึ่งคนหนึ่งครั้ง
 * @return {{formId:string, publishedUrl:string, editUrl:string, idItemId:string,
 *           items:{questionId:string,itemId:string,choiceOrder:string}[]}}
 */
function createExamForm(examId, employee, attempt, questions) {
  var cfg = getConfig();
  var form = FormApp.create(cfg.SystemName + ' - ครั้งที่ ' + attempt + ' - ' + employee.EmployeeID);
  try {
    form.setDescription(
      'รหัสข้อสอบ: ' + examId + '\n' +
      'ผู้สอบ: ' + employee.EmployeeID + ' (' + employee.Email + ')\n' +
      'จำนวน ' + questions.length + ' ข้อ ผ่านเมื่อได้ ' + calcPassScore(questions.length, cfg.PassPercent) + ' คะแนนขึ้นไป\n' +
      'ส่งคำตอบได้ครั้งเดียว ระบบจะส่งผลสอบทางอีเมล');
    // โหมดทดสอบไม่เก็บอีเมล เพื่อให้สคริปต์ส่งคำตอบจำลองได้ (ผู้สอบจริงใช้ TestMode = FALSE)
    if (!cfg.TestMode) setEmailCollection_(form, cfg.RequireSignIn);
    if (cfg.RequireSignIn) {
      try { form.setLimitOneResponsePerUser(true); } catch (err) { /* บางบัญชีไม่รองรับ */ }
      try { form.setRequireLogin(true); } catch (err) { /* ใช้ได้เฉพาะ Google Workspace */ }
    }
    form.setAllowResponseEdits(false);
    form.setShowLinkToRespondAgain(false);
    form.setPublishingSummary(false);
    form.setProgressBar(true);
    form.setShuffleQuestions(!!cfg.ShuffleQuestions);
    form.setConfirmationMessage('ส่งคำตอบเรียบร้อย ระบบจะตรวจและส่งผลไปที่อีเมลของคุณ');

    var idItem = form.addTextItem().setTitle(APP.ID_ITEM_TITLE).setHelpText('กรอกรหัสพนักงานของคุณ').setRequired(true);

    var items = questions.map(function (q) {
      var order = APP.CHOICE_KEYS.slice();
      if (cfg.ShuffleChoices) shuffleInPlace_(order);
      var item = form.addMultipleChoiceItem();
      item.setTitle(String(q.Question))
        .setChoiceValues(order.map(function (k) { return String(q['Choice' + k]).trim(); }))
        .setRequired(true);
      return { questionId: String(q.QuestionID).trim(), itemId: String(item.getId()), choiceOrder: order.join('') };
    });

    publishForm_(form);
    moveToExamFolder_(form.getId());
    return {
      formId: form.getId(),
      publishedUrl: form.getPublishedUrl(),
      editUrl: form.getEditUrl(),
      idItemId: String(idItem.getId()),
      items: items
    };
  } catch (err) {
    trashFormQuietly_(form.getId());
    throw err;
  }
}

/**
 * ฟอร์มที่สร้างผ่าน API หลัง 30 มิ.ย. 2026 เริ่มต้นเป็น "ยังไม่เผยแพร่" และไม่รับคำตอบ จึงต้องเผยแพร่เอง
 * (ถ้า Apps Script รุ่นที่ใช้ยังไม่มี setPublished จะข้ามไป เพราะฟอร์มรุ่นเก่าเผยแพร่อัตโนมัติ)
 */
function publishForm_(form) {
  if (typeof form.setPublished !== 'function') return;
  form.setPublished(true);
}

function setEmailCollection_(form, verified) {
  try {
    form.setEmailCollectionType(verified ? FormApp.EmailCollectionType.VERIFIED : FormApp.EmailCollectionType.RESPONDER_INPUT);
  } catch (err) {
    form.setCollectEmail(true); // Apps Script รุ่นที่ยังไม่มี setEmailCollectionType
  }
}

function moveToExamFolder_(fileId) {
  var folderId = getConfig().ExamFolderId;
  if (!folderId) return;
  try {
    DriveApp.getFileById(fileId).moveTo(DriveApp.getFolderById(folderId));
  } catch (err) {
    logAudit('WARN', 'DRIVE', '', '', 'ย้ายฟอร์มเข้าโฟลเดอร์ไม่สำเร็จ', fileId + ' ' + err);
  }
}

// ============================================================
// รับและตรวจคำตอบ
// ============================================================

/**
 * Trigger ตามเวลา: ตรวจทุกข้อสอบที่ยัง Pending และจัดการข้อสอบที่หมดเวลา
 * @return {{checked:number, graded:number, expired:number, errors:number}}
 */
function processPendingSubmissions() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { checked: 0, graded: 0, expired: 0, errors: 0, busy: true };
  var summary = { checked: 0, graded: 0, expired: 0, errors: 0 };
  try {
    resetConfigCache();
    var pending = readTable(APP.SHEETS.EXAM_HISTORY).rows.filter(function (r) { return r.Result === APP.RESULT.PENDING; });
    var startedAt = Date.now();
    pending.forEach(function (exam) {
      // Apps Script จำกัดเวลาทำงาน 6 นาที: หยุดที่ 4.5 นาที ที่เหลือรอรอบถัดไป
      if (Date.now() - startedAt > 270000) { summary.deferred = (summary.deferred || 0) + 1; return; }
      summary.checked++;
      try {
        var r = processExamSubmission_(exam.FormID);
        if (r.code === 'GRADED') summary.graded++;
        else if (r.code === 'NO_VALID_RESPONSE' && expireIfOverdue_(exam)) summary.expired++;
      } catch (err) {
        summary.errors++;
        logAudit('ERROR', 'GRADING', exam.EmployeeID, exam.ExamID, String(err && err.message || err), String(err && err.stack || ''));
        notifyAdmin_('ตรวจข้อสอบไม่สำเร็จ', exam.ExamID + '\n' + err);
      }
    });
  } finally {
    lock.releaseLock();
  }
  return summary;
}

/**
 * ตรวจคำตอบของฟอร์มหนึ่งฟอร์ม (เรียกจากภายนอกได้ จะขอ lock เอง)
 * @return {{code:string, message:string, examId?:string, score?:number, result?:string}}
 */
function processExamSubmission(formId) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { code: 'BUSY', message: 'ระบบไม่ว่าง' };
  try {
    resetConfigCache();
    return processExamSubmission_(formId);
  } finally {
    lock.releaseLock();
  }
}

/** ตัวทำงานจริง (ต้องถือ lock อยู่แล้ว) */
function processExamSubmission_(formId) {
  var cfg = getConfig();
  var histTable = readTable(APP.SHEETS.EXAM_HISTORY);
  var matches = histTable.rows.filter(function (r) { return String(r.FormID) === String(formId); });
  if (matches.length !== 1) {
    logAudit('WARN', 'UNKNOWN_FORM', '', '', 'ได้รับคำตอบจากฟอร์มที่ระบบไม่ได้สร้าง หรือ FormID ซ้ำ', formId);
    return { code: 'UNKNOWN_FORM', message: 'FormID ไม่อยู่ในระบบ' };
  }
  var exam = matches[0];
  if (exam.Result !== APP.RESULT.PENDING) {
    return { code: 'ALREADY_GRADED', message: 'ข้อสอบนี้ตรวจแล้ว', examId: exam.ExamID };
  }

  var form = FormApp.openById(formId);
  if (form.getId() !== String(formId)) throw examError('FORM_MISMATCH', 'FormID ไม่ตรงกับฟอร์มที่เปิดได้');

  var alloc = readTable(APP.SHEETS.EXAM_ALLOCATION).rows.filter(function (r) { return r.ExamID === exam.ExamID; });
  if (!alloc.length) throw examError('UNKNOWN_EXAM', 'ไม่พบการจัดสรรข้อสอบของ ' + exam.ExamID);
  var allocByItem = {};
  alloc.forEach(function (r) { allocByItem[String(r.ItemID)] = r; });

  var responses = form.getResponses().slice().sort(function (a, b) {
    return a.getTimestamp().getTime() - b.getTimestamp().getTime();
  });
  if (!responses.length) return { code: 'NO_VALID_RESPONSE', message: 'ยังไม่มีคำตอบ', examId: exam.ExamID };

  var alreadyRejected = String(exam.Note || '').split(',').filter(function (s) { return s; });
  var accepted = null;
  var acceptedIdx = -1;
  for (var i = 0; i < responses.length; i++) {
    var v = validateResponse_(responses[i], exam, form, allocByItem, cfg);
    if (v.ok) { accepted = v; acceptedIdx = i; break; }
    var rid = responses[i].getId();
    if (alreadyRejected.indexOf(rid) < 0) {
      alreadyRejected.push(rid);
      logAudit('WARN', 'RESPONSE_REJECTED', exam.EmployeeID, exam.ExamID, v.message, JSON.stringify({ code: v.code, responseId: rid }));
    }
  }
  if (!accepted) {
    updateRow(histTable, exam._row, { Note: alreadyRejected.join(',') });
    return { code: 'NO_VALID_RESPONSE', message: 'ยังไม่มีคำตอบที่ถูกต้อง', examId: exam.ExamID };
  }

  // ตรวจคะแนนและบันทึก
  var g = gradeExam(exam.ExamID, accepted.answers);
  var allocTable = readTable(APP.SHEETS.EXAM_ALLOCATION);
  var byRow = {};
  g.details.forEach(function (d) { byRow[d.row] = d; });
  allocTable.rows.forEach(function (r) {
    var d = byRow[r._row];
    if (d) updateRow(allocTable, r._row, { Answer: d.answer, IsCorrect: d.isCorrect });
  });

  var resp = responses[acceptedIdx];
  finalizeExam_(histTable, exam, {
    Score: g.score, Percentage: g.percentage, Result: g.result,
    SubmitDate: resp.getTimestamp(), ResponseID: resp.getId(),
    RespondentEmail: accepted.respondentEmail, GradedAt: new Date(), Note: alreadyRejected.join(',')
  }, g.passed, g.score, form);

  // คำตอบที่ส่งมาหลังคำตอบที่รับแล้ว = ส่งซ้ำ ไม่นำมาคิดคะแนน
  for (var j = acceptedIdx + 1; j < responses.length; j++) {
    logAudit('WARN', 'DUPLICATE_SUBMISSION', exam.EmployeeID, exam.ExamID, 'มีการส่งคำตอบซ้ำ ไม่นำมาคิดคะแนน', responses[j].getId());
  }

  logAudit('INFO', 'GRADED', exam.EmployeeID, exam.ExamID,
    'ได้ ' + g.score + '/' + g.total + ' (' + g.result + ')', JSON.stringify({ responseId: resp.getId() }));
  return { code: 'GRADED', message: 'ตรวจแล้ว', examId: exam.ExamID, score: g.score, result: g.result };
}

/**
 * ตรวจความถูกต้องของคำตอบหนึ่งชุด และแปลงคำตอบเป็นตัวอักษร A-E ตามลำดับตัวเลือกที่แสดงจริง
 * @return {{ok:boolean, code?:string, message?:string, answers?:Object, respondentEmail?:string}}
 */
function validateResponse_(response, exam, form, allocByItem, cfg) {
  var respondentEmail = normalizeEmail(response.getRespondentEmail ? response.getRespondentEmail() : '');
  var registered = normalizeEmail(exam.Email);
  if (cfg.RequireEmailMatch) {
    if (respondentEmail && respondentEmail !== registered) {
      return { ok: false, code: 'EMAIL_MISMATCH', message: 'อีเมลผู้ส่ง (' + respondentEmail + ') ไม่ตรงกับอีเมลที่ลงทะเบียน' };
    }
    if (!respondentEmail && !cfg.TestMode) {
      return { ok: false, code: 'NO_EMAIL', message: 'คำตอบไม่มีอีเมลผู้ส่ง' };
    }
  }

  var answers = {};
  var idAnswer = null;
  var itemResponses = response.getItemResponses();
  for (var i = 0; i < itemResponses.length; i++) {
    var ir = itemResponses[i];
    var item = ir.getItem();
    var itemId = String(item.getId());
    if (item.getTitle() === APP.ID_ITEM_TITLE) {
      idAnswer = normalizeEmployeeId(ir.getResponse());
      continue;
    }
    var a = allocByItem[itemId];
    if (!a) return { ok: false, code: 'FOREIGN_ITEM', message: 'พบคำตอบของคำถามที่ไม่ได้อยู่ในข้อสอบชุดนี้' };
    var choices = item.asMultipleChoiceItem().getChoices().map(function (c) { return String(c.getValue()); });
    var idx = choices.indexOf(String(ir.getResponse()));
    var order = String(a.ChoiceOrder);
    answers[String(a.QuestionID).trim()] = idx >= 0 && idx < order.length ? order.charAt(idx) : '';
  }
  if (idAnswer !== normalizeEmployeeId(exam.EmployeeID)) {
    return { ok: false, code: 'EMPLOYEE_ID_MISMATCH', message: 'รหัสพนักงานที่กรอกในข้อสอบ (' + idAnswer + ') ไม่ตรงกับเจ้าของข้อสอบ' };
  }
  return { ok: true, answers: answers, respondentEmail: respondentEmail };
}

/** บันทึกผลลงประวัติ อัปเดตสถานะพนักงาน ปิดฟอร์ม และส่งอีเมลผล */
function finalizeExam_(histTable, exam, changes, passed, score, form) {
  var cfg = getConfig();
  updateRow(histTable, exam._row, changes);

  var attempt = Number(exam.Attempt);
  var status = statusAfterResult(passed, attempt, cfg.MaxAttempts);
  var empRow = readTable(APP.SHEETS.EMPLOYEE_STATUS).rows.filter(function (r) {
    return normalizeEmployeeId(r.EmployeeID) === normalizeEmployeeId(exam.EmployeeID);
  })[0];
  var best = Math.max(Number(empRow && empRow.BestScore) || 0, score);
  var empChanges = { Status: status, BestScore: best };
  if (passed) empChanges.PassedDate = changes.SubmitDate || new Date();
  updateEmployeeStatus(exam.EmployeeID, empChanges);

  try {
    (form || FormApp.openById(exam.FormID)).setAcceptingResponses(false)
      .setCustomClosedFormMessage('ข้อสอบชุดนี้ปิดรับคำตอบแล้ว');
  } catch (err) {
    logAudit('WARN', 'FORM_CLOSE', exam.EmployeeID, exam.ExamID, 'ปิดฟอร์มไม่สำเร็จ', String(err));
  }
  SpreadsheetApp.flush();

  try {
    var updated = findExam_(exam.ExamID);
    sendResultEmail(updated, status);
  } catch (err) {
    logAudit('ERROR', 'EMAIL', exam.EmployeeID, exam.ExamID, 'ส่งอีเมลผลสอบไม่สำเร็จ', String(err));
  }
}

/** ถ้ากำหนด ExamExpiryHours และเลยเวลาแล้ว: ปิดข้อสอบ นับเป็นครั้งที่ไม่ผ่าน 0 คะแนน */
function expireIfOverdue_(exam) {
  var cfg = getConfig();
  if (!(cfg.ExamExpiryHours > 0)) return false;
  var start = exam.StartDate instanceof Date ? exam.StartDate : new Date(exam.StartDate);
  if (isNaN(start.getTime())) return false;
  if (Date.now() - start.getTime() < cfg.ExamExpiryHours * 3600 * 1000) return false;
  var histTable = readTable(APP.SHEETS.EXAM_HISTORY);
  var row = histTable.rows.filter(function (r) { return r.ExamID === exam.ExamID; })[0];
  if (!row || row.Result !== APP.RESULT.PENDING) return false;
  finalizeExam_(histTable, row, {
    Score: 0, Percentage: 0, Result: APP.RESULT.EXPIRED, GradedAt: new Date(),
    Note: (row.Note ? row.Note + ',' : '') + 'expired'
  }, false, 0, null);
  logAudit('INFO', 'EXPIRED', exam.EmployeeID, exam.ExamID, 'หมดเวลาส่งคำตอบ นับเป็นครั้งที่ไม่ผ่าน', '');
  return true;
}
