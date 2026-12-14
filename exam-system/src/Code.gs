/**
 * Code.gs
 * จุดเริ่มต้นของระบบ: เมนู, setupSystem, Trigger, การรับคำขอสอบ, ฟังก์ชันช่วยอ่าน/เขียนชีต และ Audit Log
 */

// ============================================================
// เมนู
// ============================================================

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('ระบบข้อสอบ')
    .addItem('1) ติดตั้งระบบ (setupSystem)', 'setupSystem')
    .addItem('2) ตรวจสอบคลังข้อสอบ', 'menuValidateQuestionBank')
    .addSeparator()
    .addItem('ออกข้อสอบให้พนักงาน (ด้วยมือ)', 'menuIssueExam')
    .addItem('ส่งลิงก์ข้อสอบที่ค้างอยู่ซ้ำ', 'menuResendExam')
    .addItem('ตรวจคำตอบที่ส่งเข้ามาตอนนี้', 'menuProcessNow')
    .addItem('อัปเดต Dashboard', 'generateDashboard')
    .addSeparator()
    .addSubMenu(SpreadsheetApp.getUi().createMenu('โหมดทดสอบ')
      .addItem('โหลดข้อมูลจำลอง (ข้อสอบ 100 ข้อ + พนักงาน 5 คน)', 'loadTestData')
      .addItem('รันชุดทดสอบใน Google (สร้างฟอร์มจริง)', 'runLiveTestSuite')
      .addItem('ล้างข้อมูลการสอบทั้งหมด', 'menuResetExamData'))
    .addToUi();
}

// ============================================================
// ติดตั้งระบบ
// ============================================================

/**
 * สร้างชีตทั้งหมด หัวคอลัมน์ ค่า config เริ่มต้น ฟอร์มขอสอบ โฟลเดอร์เก็บฟอร์ม และ Trigger
 * รันซ้ำได้: ไม่ลบข้อมูลเดิม ไม่สร้างฟอร์มขอสอบซ้ำ
 */
function setupSystem() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var created = [];

  Object.keys(APP.HEADERS).forEach(function (name) {
    var sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
      created.push(name);
    }
    ensureHeaders_(sheet, APP.HEADERS[name]);
  });

  // ค่าเริ่มต้น SystemConfig (เติมเฉพาะ key ที่ยังไม่มี)
  var cfgTable = readTable(APP.SHEETS.SYSTEM_CONFIG);
  var existing = {};
  cfgTable.rows.forEach(function (r) { existing[String(r.ConfigKey).trim()] = true; });
  var missing = APP.DEFAULT_CONFIG.filter(function (r) { return !existing[r[0]]; })
    .map(function (r) { return { ConfigKey: r[0], ConfigValue: r[1], Description: r[2] }; });
  if (missing.length) appendObjects(APP.SHEETS.SYSTEM_CONFIG, missing);
  resetConfigCache();

  if (!ss.getSheetByName(APP.SHEETS.DASHBOARD)) ss.insertSheet(APP.SHEETS.DASHBOARD);

  var cfg = getConfig();

  // โฟลเดอร์เก็บฟอร์มข้อสอบ
  if (!cfg.ExamFolderId) {
    try {
      var folder = DriveApp.createFolder('Exam Forms - ' + cfg.SystemName);
      setConfigValue('ExamFolderId', folder.getId());
    } catch (err) {
      logAudit('WARN', 'SETUP', '', '', 'สร้างโฟลเดอร์เก็บฟอร์มไม่สำเร็จ ฟอร์มจะอยู่ที่ My Drive', String(err));
    }
  }

  // ฟอร์มขอสอบ (สร้างครั้งเดียว)
  if (!getConfig().RequestFormId) {
    var reqForm = createRequestForm();
    setConfigValue('RequestFormId', reqForm.getId());
    setConfigValue('RequestFormUrl', reqForm.getPublishedUrl());
  }

  protectSheets_();
  installTriggers();

  var bank = validateQuestionBank();
  logAudit('INFO', 'SETUP', '', '', 'ติดตั้งระบบสำเร็จ', JSON.stringify({ created: created, bank: bank.summary }));

  var msg = 'ติดตั้งระบบเรียบร้อย\n' +
    'ชีตที่สร้างใหม่: ' + (created.join(', ') || '-') + '\n' +
    'ลิงก์ฟอร์มขอสอบ: ' + getConfig().RequestFormUrl + '\n' +
    'คลังข้อสอบ: ' + bank.summary;
  safeAlert_(msg);
  return { created: created, requestFormUrl: getConfig().RequestFormUrl, bank: bank };
}

/** สร้าง/ตรวจ Trigger: ฟอร์มขอสอบ (onFormSubmit) และตัวตรวจคำตอบตามเวลา */
function installTriggers() {
  var cfg = getConfig();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var fn = t.getHandlerFunction();
    if (fn === 'onRequestFormSubmit' || fn === 'processPendingSubmissions') ScriptApp.deleteTrigger(t);
  });
  if (cfg.RequestFormId) {
    ScriptApp.newTrigger('onRequestFormSubmit')
      .forForm(FormApp.openById(cfg.RequestFormId))
      .onFormSubmit()
      .create();
  }
  var allowed = [1, 5, 10, 15, 30];
  var minutes = allowed.indexOf(Number(cfg.GradingIntervalMinutes)) >= 0 ? Number(cfg.GradingIntervalMinutes) : 5;
  ScriptApp.newTrigger('processPendingSubmissions').timeBased().everyMinutes(minutes).create();
}

/** ลบ Trigger ของระบบทั้งหมด (ใช้ตอนเลิกใช้งาน) */
function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
}

/**
 * ป้องกันชีตที่มีเฉลยและข้อมูลการสอบ ให้แก้ได้เฉพาะเจ้าของ
 * หมายเหตุ: การป้องกันที่แท้จริงคือ "ไม่แชร์สเปรดชีตนี้ให้ผู้สอบ" เพราะผู้มีสิทธิ์ดูไฟล์จะเห็นเฉลยได้เสมอ
 */
function protectSheets_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  [APP.SHEETS.QUESTION_BANK, APP.SHEETS.EXAM_ALLOCATION, APP.SHEETS.EXAM_HISTORY,
    APP.SHEETS.EMPLOYEE_STATUS, APP.SHEETS.AUDIT_LOG].forEach(function (name) {
    var sheet = ss.getSheetByName(name);
    if (!sheet) return;
    try {
      var existing = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
      var p = existing.length ? existing[0] : sheet.protect();
      p.setDescription('ระบบข้อสอบ: แก้ไขได้เฉพาะผู้ดูแล');
      var me = Session.getEffectiveUser();
      p.addEditor(me);
      p.removeEditors(p.getEditors().filter(function (u) { return u.getEmail() !== me.getEmail(); }));
      if (p.canDomainEdit()) p.setDomainEdit(false);
    } catch (err) {
      logAudit('WARN', 'SETUP', '', '', 'ตั้งค่าการป้องกันชีต ' + name + ' ไม่สำเร็จ', String(err));
    }
  });
}

// ============================================================
// รับคำขอสอบ
// ============================================================

/** Trigger: เมื่อมีคนส่งฟอร์มขอสอบ */
function onRequestFormSubmit(e) {
  var employeeId = '';
  var email = '';
  try {
    var itemResponses = e.response.getItemResponses();
    itemResponses.forEach(function (ir) {
      var title = ir.getItem().getTitle();
      if (title.indexOf('Employee ID') >= 0) employeeId = String(ir.getResponse());
      if (title.indexOf('Email') >= 0) email = String(ir.getResponse());
    });
    var verified = e.response.getRespondentEmail ? e.response.getRespondentEmail() : '';
    if (verified && getConfig().RequireSignIn) email = verified;
    return requestExam(employeeId, email, 'RequestForm');
  } catch (err) {
    logAudit('ERROR', 'REQUEST', employeeId, '', 'ประมวลผลคำขอสอบล้มเหลว', String(err && err.stack || err));
    notifyAdmin_('ประมวลผลคำขอสอบล้มเหลว', 'EmployeeID: ' + employeeId + '\n' + err);
    return { ok: false, code: 'ERROR', message: String(err) };
  }
}

/**
 * ขั้นตอนหลักของการออกข้อสอบหนึ่งครั้ง (ข้อ 1-7 ของ Workflow)
 * ทำงานภายใต้ ScriptLock ทั้งหมด เพื่อไม่ให้คำขอพร้อมกันได้ครั้งที่/ข้อสอบซ้ำกัน
 *
 * @return {{ok:boolean, code:string, message:string, examId?:string, formUrl?:string, attempt?:number}}
 */
function requestExam(employeeId, email, source) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    logAudit('WARN', 'REQUEST', employeeId, '', 'ระบบไม่ว่าง (รอ lock เกิน 30 วินาที)', '');
    notifyAdmin_('คำขอสอบไม่ได้ประมวลผล (ระบบไม่ว่าง)', 'EmployeeID: ' + employeeId + ' กรุณาออกข้อสอบด้วยมือ');
    return { ok: false, code: 'BUSY', message: 'ระบบกำลังทำงานอยู่ กรุณาลองใหม่อีกครั้ง' };
  }
  try {
    resetConfigCache();
    var cfg = getConfig();

    // 1-2) ตรวจตัวตน
    var v = validateEmployee(employeeId, email);
    if (!v.ok) {
      logAudit('WARN', 'REQUEST_REJECTED', employeeId, '', v.message, JSON.stringify({ code: v.code, email: email, source: source || '' }));
      return { ok: false, code: v.code, message: v.message };
    }
    var emp = v.employee;
    if (v.isNew) {
      registerEmployee_(emp.EmployeeID, emp.Email);
      logAudit('INFO', 'REGISTER', emp.EmployeeID, '', 'ลงทะเบียนพนักงานใหม่อัตโนมัติ', emp.Email);
    }

    // 3) ตรวจสิทธิ์และประวัติ
    var st = checkExamStatus(emp.EmployeeID);
    if (st.pendingExam) {
      // มีข้อสอบค้างอยู่แล้ว: ส่งลิงก์เดิมซ้ำ ไม่สร้างใหม่
      sendExamEmail(emp, st.pendingExam, true);
      logAudit('INFO', 'RESEND', emp.EmployeeID, st.pendingExam.ExamID, 'มีข้อสอบค้างอยู่ ส่งลิงก์เดิมซ้ำ', '');
      return { ok: true, code: 'RESENT', message: 'มีข้อสอบที่ยังไม่ได้ส่ง ส่งลิงก์เดิมให้อีกครั้ง',
        examId: st.pendingExam.ExamID, formUrl: st.pendingExam.FormUrl, attempt: Number(st.pendingExam.Attempt) };
    }
    if (!st.eligible) {
      logAudit('INFO', 'REQUEST_DENIED', emp.EmployeeID, '', st.message, st.code);
      sendNoticeEmail_(emp, st);
      return { ok: false, code: st.code, message: st.message };
    }

    // 4) สุ่มข้อสอบที่ไม่เคยได้รับ
    var attempt = st.nextAttempt;
    var examId = newExamId_(emp.EmployeeID, attempt);
    var questions = generateRandomQuestions(emp.EmployeeID, cfg.QuestionsPerExam);

    // 5) สร้างฟอร์ม
    var formInfo = createExamForm(examId, emp, attempt, questions);

    // 6) บันทึก FormID และข้อสอบที่ได้รับ (ถ้าล้มเหลว ลบฟอร์มทิ้ง)
    try {
      assignQuestions(examId, emp, attempt, formInfo, questions);
      updateEmployeeStatus(emp.EmployeeID, {
        Attempts: attempt,
        Status: APP.STATUS.IN_PROGRESS,
        LastExamDate: new Date()
      });
    } catch (err) {
      trashFormQuietly_(formInfo.formId);
      throw err;
    }
    SpreadsheetApp.flush();

    var exam = findExam_(examId);
    logAudit('INFO', 'EXAM_ISSUED', emp.EmployeeID, examId, 'ออกข้อสอบครั้งที่ ' + attempt,
      JSON.stringify({ formId: formInfo.formId, questions: questions.map(function (q) { return q.QuestionID; }) }));

    // 7) ส่งลิงก์ทางอีเมล (ถ้าส่งไม่สำเร็จ ข้อสอบยังอยู่ ผู้ดูแลส่งซ้ำได้จากเมนู)
    try {
      sendExamEmail(emp, exam, false);
    } catch (err) {
      logAudit('ERROR', 'EMAIL', emp.EmployeeID, examId, 'ส่งอีเมลลิงก์ข้อสอบไม่สำเร็จ', String(err));
    }

    return { ok: true, code: 'ISSUED', message: 'ออกข้อสอบครั้งที่ ' + attempt + ' แล้ว',
      examId: examId, formUrl: formInfo.publishedUrl, attempt: attempt };
  } catch (err) {
    var code = err && err.code ? err.code : 'ERROR';
    logAudit('ERROR', 'REQUEST', employeeId, '', String(err && err.message || err), String(err && err.stack || ''));
    notifyAdmin_('ออกข้อสอบไม่สำเร็จ', 'EmployeeID: ' + employeeId + '\n' + err);
    return { ok: false, code: code, message: String(err && err.message || err) };
  } finally {
    lock.releaseLock();
  }
}

function registerEmployee_(employeeId, email) {
  appendObjects(APP.SHEETS.EMPLOYEE_STATUS, [{
    EmployeeID: employeeId, Email: email, Attempts: 0, Status: APP.STATUS.READY, UpdatedAt: new Date()
  }]);
}

function newExamId_(employeeId, attempt) {
  var stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Bangkok', 'yyyyMMddHHmmss');
  var rand = Utilities.getUuid().replace(/-/g, '').substring(0, 6).toUpperCase();
  return 'EX-' + stamp + '-' + employeeId + '-A' + attempt + '-' + rand;
}

// ============================================================
// เมนูสำหรับผู้ดูแล
// ============================================================

function menuValidateQuestionBank() {
  var r = validateQuestionBank();
  safeAlert_(r.summary + (r.errors.length ? '\n\nข้อผิดพลาด:\n' + r.errors.slice(0, 20).join('\n') : ''));
}

function menuIssueExam() {
  var ui = SpreadsheetApp.getUi();
  var a = ui.prompt('ออกข้อสอบ', 'รหัสพนักงาน (Employee ID):', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  var b = ui.prompt('ออกข้อสอบ', 'อีเมล:', ui.ButtonSet.OK_CANCEL);
  if (b.getSelectedButton() !== ui.Button.OK) return;
  var r = requestExam(a.getResponseText(), b.getResponseText(), 'AdminMenu');
  ui.alert(r.ok ? 'สำเร็จ' : 'ไม่สำเร็จ', r.code + ': ' + r.message + (r.formUrl ? '\n' + r.formUrl : ''), ui.ButtonSet.OK);
}

function menuResendExam() {
  var ui = SpreadsheetApp.getUi();
  var a = ui.prompt('ส่งลิงก์ซ้ำ', 'รหัสพนักงาน (Employee ID):', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  var id = normalizeEmployeeId(a.getResponseText());
  var st = checkExamStatus(id);
  if (!st.pendingExam) { ui.alert('ไม่มีข้อสอบค้างของ ' + id); return; }
  sendExamEmail(st.employee, st.pendingExam, true);
  ui.alert('ส่งลิงก์ข้อสอบ ' + st.pendingExam.ExamID + ' ซ้ำแล้ว');
}

function menuProcessNow() {
  var r = processPendingSubmissions();
  safeAlert_('ตรวจแล้ว ' + r.graded + ' รายการ, หมดอายุ ' + r.expired + ', ข้อผิดพลาด ' + r.errors);
}

/** ล้างข้อมูลการสอบ (ประวัติ, การจัดสรร) และรีเซ็ตสถานะพนักงาน ใช้ในโหมดทดสอบเท่านั้น */
function menuResetExamData() {
  if (!getConfig().TestMode) {
    safeAlert_('ล้างข้อมูลได้เฉพาะเมื่อ TestMode = TRUE');
    return;
  }
  resetExamData();
  safeAlert_('ล้างข้อมูลการสอบแล้ว');
}

function resetExamData() {
  if (!getConfig().TestMode) throw new Error('resetExamData ใช้ได้เฉพาะ TestMode = TRUE');
  [APP.SHEETS.EXAM_HISTORY, APP.SHEETS.EXAM_ALLOCATION].forEach(function (name) {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
    if (sheet && sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).clearContent();
  });
  var emp = readTable(APP.SHEETS.EMPLOYEE_STATUS);
  emp.rows.forEach(function (r) {
    updateRow(emp, r._row, { Attempts: 0, Status: APP.STATUS.READY, LastExamDate: '', PassedDate: '', BestScore: '', UpdatedAt: new Date() });
  });
  logAudit('WARN', 'RESET', '', '', 'ล้างข้อมูลการสอบ (TestMode)', '');
}

// ============================================================
// ฟังก์ชันช่วยอ่าน/เขียนชีตตามชื่อหัวคอลัมน์
// ============================================================

/**
 * อ่านชีตเป็นรายการ object ตามหัวคอลัมน์
 * @return {{sheet:Sheet, headers:string[], index:Object, rows:Object[]}} rows แต่ละตัวมี _row = เลขแถวในชีต
 */
function readTable(name) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error('ไม่พบชีต ' + name + ' กรุณารัน setupSystem() ก่อน');
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return { sheet: sheet, headers: [], index: {}, rows: [] };
  var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  var headers = values[0].map(function (h) { return String(h).trim(); });
  var index = {};
  headers.forEach(function (h, i) { if (h) index[h] = i; });
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var line = values[r];
    if (line.every(function (v) { return v === '' || v === null; })) continue;
    var obj = { _row: r + 1 };
    headers.forEach(function (h, i) { if (h) obj[h] = line[i]; });
    rows.push(obj);
  }
  return { sheet: sheet, headers: headers, index: index, rows: rows };
}

/** เขียนค่าบางคอลัมน์ของแถวเดียว */
function updateRow(table, rowNumber, changes) {
  Object.keys(changes).forEach(function (key) {
    var col = table.index[key];
    if (col === undefined) throw new Error('ไม่พบคอลัมน์ ' + key + ' ในชีต ' + table.sheet.getName());
    table.sheet.getRange(rowNumber, col + 1).setValue(changes[key]);
  });
}

/** เพิ่มหลายแถวต่อท้ายชีต ในครั้งเดียว */
function appendObjects(name, objects) {
  if (!objects.length) return;
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error('ไม่พบชีต ' + name);
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  var rows = objects.map(function (o) {
    return headers.map(function (h) { return o[h] === undefined || o[h] === null ? '' : o[h]; });
  });
  var start = sheet.getLastRow() + 1;
  sheet.getRange(start, 1, rows.length, headers.length).setValues(rows);
}

/** เพิ่มหัวคอลัมน์ที่ขาด (ไม่ลบ/ย้ายคอลัมน์เดิม) */
function ensureHeaders_(sheet, headers) {
  var lastCol = sheet.getLastColumn();
  var current = lastCol > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); }) : [];
  var toAdd = headers.filter(function (h) { return current.indexOf(h) < 0; });
  if (!toAdd.length && current.length) return;
  var all = current.filter(function (h) { return h; }).concat(toAdd);
  sheet.getRange(1, 1, 1, all.length).setValues([all]).setFontWeight('bold').setBackground('#d9e2f3');
  sheet.setFrozenRows(1);
  all.forEach(function (h, i) {
    if (APP.TEXT_COLUMNS.indexOf(h) >= 0 && sheet.getMaxRows() > 1) {
      sheet.getRange(2, i + 1, sheet.getMaxRows() - 1, 1).setNumberFormat('@');
    }
  });
}

// ============================================================
// Audit log, แจ้งเตือน, ฟังก์ชันช่วย
// ============================================================

function logAudit(level, event, employeeId, examId, message, detail) {
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(APP.SHEETS.AUDIT_LOG);
    if (!sheet) { console.log(level, event, message); return; }
    sheet.appendRow([new Date(), level, event, employeeId || '', examId || '', message || '', String(detail || '').substring(0, 45000)]);
  } catch (err) {
    console.error('logAudit failed: ' + err);
  }
}

function notifyAdmin_(subject, body) {
  try {
    var cfg = getConfig();
    if (!cfg.AdminEmail) return;
    sendMail_(cfg.AdminEmail, '[' + cfg.SystemName + '] ' + subject, body);
  } catch (err) {
    console.error('notifyAdmin failed: ' + err);
  }
}

function safeAlert_(msg) {
  try {
    SpreadsheetApp.getUi().alert(msg);
  } catch (err) {
    console.log(msg); // รันจาก editor/trigger ไม่มี UI
  }
}

function trashFormQuietly_(formId) {
  try {
    DriveApp.getFileById(formId).setTrashed(true);
  } catch (err) {
    logAudit('WARN', 'CLEANUP', '', '', 'ลบฟอร์มที่สร้างค้างไม่สำเร็จ', formId + ' ' + err);
  }
}

/** สร้าง Error ที่มีรหัส เพื่อให้ผู้เรียกแยกประเภทได้ */
function examError(code, message) {
  var e = new Error(message);
  e.code = code;
  return e;
}

function normalizeEmployeeId(id) {
  return String(id === null || id === undefined ? '' : id).trim().toUpperCase();
}

function normalizeEmail(email) {
  return String(email === null || email === undefined ? '' : email).trim().toLowerCase();
}

function formatDateTime_(d) {
  if (!(d instanceof Date)) return String(d || '');
  return Utilities.formatDate(d, Session.getScriptTimeZone() || 'Asia/Bangkok', 'dd/MM/yyyy HH:mm');
}
