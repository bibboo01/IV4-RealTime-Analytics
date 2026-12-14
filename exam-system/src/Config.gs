/**
 * Config.gs
 * ค่าคงที่ของระบบ โครงสร้างชีต (Schema) และการอ่านค่าจากชีต SystemConfig
 *
 * หลักการ: ค่าที่ผู้ดูแลอาจต้องปรับ (จำนวนข้อ, เกณฑ์ผ่าน, โหมดทดสอบ ฯลฯ) อยู่ในชีต SystemConfig
 * ส่วนค่าที่เป็นโครงสร้างของระบบ (ชื่อชีต, หัวคอลัมน์, สถานะ) อยู่ในไฟล์นี้
 */

var APP = {
  VERSION: '1.0.0-test',

  SHEETS: {
    QUESTION_BANK: 'QuestionBank',
    EMPLOYEE_STATUS: 'EmployeeStatus',
    EXAM_HISTORY: 'ExamHistory',
    EXAM_ALLOCATION: 'ExamAllocation',
    SYSTEM_CONFIG: 'SystemConfig',
    DASHBOARD: 'Dashboard',
    AUDIT_LOG: 'AuditLog',
    EMAIL_LOG: 'EmailLog'
  },

  // หัวคอลัมน์ของแต่ละชีต: คอลัมน์ตามสเปกอยู่ก่อน คอลัมน์เสริม (ระบุใน docs) อยู่ท้าย
  // โค้ดอ่าน/เขียนตามชื่อหัวคอลัมน์ จึงสลับลำดับคอลัมน์ในชีตได้โดยไม่พัง
  HEADERS: {
    QuestionBank: [
      'QuestionID', 'Category', 'Difficulty', 'Question',
      'ChoiceA', 'ChoiceB', 'ChoiceC', 'ChoiceD', 'ChoiceE',
      'CorrectAnswer', 'Explanation', 'Active'
    ],
    EmployeeStatus: [
      'EmployeeID', 'Email', 'Attempts', 'Status', 'LastExamDate', 'PassedDate',
      // เสริม
      'Name', 'BestScore', 'UpdatedAt'
    ],
    ExamHistory: [
      'ExamID', 'EmployeeID', 'Email', 'Attempt', 'FormID', 'Score', 'TotalScore',
      'Percentage', 'Result', 'StartDate', 'SubmitDate',
      // เสริม
      'FormUrl', 'ResponseID', 'RespondentEmail', 'GradedAt', 'Note'
    ],
    ExamAllocation: [
      'EmployeeID', 'Attempt', 'ExamID', 'QuestionID',
      // เสริม: ItemID = รหัสคำถามใน Google Form, ChoiceOrder = ลำดับตัวเลือกที่แสดง (เช่น CAEBD)
      'ItemID', 'ChoiceOrder', 'Answer', 'IsCorrect'
    ],
    SystemConfig: ['ConfigKey', 'ConfigValue', 'Description'],
    AuditLog: ['Timestamp', 'Level', 'Event', 'EmployeeID', 'ExamID', 'Message', 'Detail'],
    EmailLog: ['Timestamp', 'Mode', 'To', 'Subject', 'Body', 'Status']
  },

  // คอลัมน์ที่ต้องเป็นข้อความ (กัน Sheets แปลงรหัส 001234 เป็นตัวเลข 1234)
  TEXT_COLUMNS: ['EmployeeID', 'QuestionID', 'ExamID', 'FormID', 'ItemID', 'ChoiceOrder', 'Email',
    'ChoiceA', 'ChoiceB', 'ChoiceC', 'ChoiceD', 'ChoiceE', 'CorrectAnswer', 'ResponseID'],

  CHOICE_KEYS: ['A', 'B', 'C', 'D', 'E'],
  DIFFICULTIES: ['Easy', 'Medium', 'Hard'],

  STATUS: {
    READY: 'Ready',            // ลงทะเบียนแล้ว ยังไม่เคยสอบ
    IN_PROGRESS: 'InProgress', // ได้รับข้อสอบแล้ว รอส่งคำตอบ
    RETAKE: 'Retake',          // สอบไม่ผ่าน ยังมีสิทธิ์สอบใหม่
    PASSED: 'Passed',          // สอบผ่าน ปิดสิทธิ์
    FAILED: 'Failed'           // ครบจำนวนครั้งแล้วยังไม่ผ่าน ปิดสิทธิ์
  },

  RESULT: {
    PENDING: 'Pending',
    PASS: 'Pass',
    FAIL: 'Fail',
    EXPIRED: 'Expired'
  },

  // ชื่อคำถามระบุตัวตนในฟอร์มข้อสอบ (ใช้ค้นหา item)
  ID_ITEM_TITLE: 'รหัสพนักงาน (Employee ID)',

  // ค่าเริ่มต้นของชีต SystemConfig: [Key, Value, คำอธิบาย]
  DEFAULT_CONFIG: [
    ['SystemName', 'แบบทดสอบความรู้พนักงาน', 'ชื่อระบบ ใช้เป็นหัวข้อฟอร์มและอีเมล'],
    ['TestMode', true, 'TRUE = โหมดทดสอบ: ไม่ส่งอีเมลจริง บันทึกลงชีต EmailLog แทน'],
    ['QuestionsPerExam', 20, 'จำนวนข้อต่อการสอบหนึ่งครั้ง'],
    ['MaxAttempts', 5, 'จำนวนครั้งสูงสุดที่สอบได้'],
    ['PassPercent', 60, 'เกณฑ์ผ่าน (%) 60% ของ 20 ข้อ = 12 คะแนน'],
    ['AllowSelfRegister', false, 'TRUE = รหัสพนักงาน+อีเมลที่ยังไม่มีในระบบ ลงทะเบียนอัตโนมัติ / FALSE = ต้องมีในชีต EmployeeStatus ก่อน'],
    ['RequireSignIn', false, 'TRUE = ผู้สอบต้องลงชื่อเข้า Google และตอบได้ครั้งเดียว (ใช้อีเมลที่ยืนยันแล้ว)'],
    ['RequireEmailMatch', true, 'TRUE = อีเมลผู้ส่งคำตอบต้องตรงกับอีเมลที่ลงทะเบียน'],
    ['ShuffleQuestions', true, 'TRUE = สลับลำดับข้อในฟอร์ม'],
    ['ShuffleChoices', true, 'TRUE = สลับลำดับตัวเลือก A-E ในแต่ละข้อ'],
    ['ExamExpiryHours', 0, 'จำนวนชั่วโมงที่ต้องส่งคำตอบ 0 = ไม่หมดอายุ (หมดอายุ = นับเป็นครั้งที่สอบไม่ผ่าน 0 คะแนน)'],
    ['GradingIntervalMinutes', 5, 'ความถี่ที่ระบบตรวจคำตอบอัตโนมัติ (1, 5, 10, 15 หรือ 30 นาที)'],
    ['AdminEmail', '', 'อีเมลผู้ดูแล รับสำเนาแจ้งเตือนข้อผิดพลาด (เว้นว่างได้)'],
    ['ExamFolderId', '', 'ID โฟลเดอร์ Drive ที่เก็บฟอร์มข้อสอบ (setupSystem สร้างให้)'],
    ['RequestFormId', '', 'ID ฟอร์มขอสอบ (setupSystem สร้างให้ ห้ามแก้)'],
    ['RequestFormUrl', '', 'ลิงก์ฟอร์มขอสอบสำหรับแจกพนักงาน (setupSystem สร้างให้)']
  ]
};

/** cache ค่า config ภายในการทำงานหนึ่งครั้ง */
var _configCache = null;

/**
 * อ่านค่าทั้งหมดจากชีต SystemConfig แปลงชนิดข้อมูล และเติมค่าเริ่มต้นถ้าไม่มี
 * @return {Object} config
 */
function getConfig() {
  if (_configCache) return _configCache;
  var cfg = {};
  APP.DEFAULT_CONFIG.forEach(function (r) { cfg[r[0]] = r[1]; });

  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(APP.SHEETS.SYSTEM_CONFIG);
  if (sheet && sheet.getLastRow() > 1) {
    var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
    values.forEach(function (r) {
      var key = String(r[0]).trim();
      if (!key) return;
      cfg[key] = coerceConfigValue_(r[1], cfg[key]);
    });
  }

  cfg.QuestionsPerExam = toPositiveInt_(cfg.QuestionsPerExam, 'QuestionsPerExam');
  cfg.MaxAttempts = toPositiveInt_(cfg.MaxAttempts, 'MaxAttempts');
  cfg.PassPercent = Number(cfg.PassPercent);
  if (!(cfg.PassPercent > 0 && cfg.PassPercent <= 100)) {
    throw new Error('ค่า PassPercent ต้องอยู่ระหว่าง 1-100 (ปัจจุบัน: ' + cfg.PassPercent + ')');
  }
  cfg.ExamExpiryHours = Number(cfg.ExamExpiryHours) || 0;
  cfg.PassScore = calcPassScore(cfg.QuestionsPerExam, cfg.PassPercent);
  _configCache = cfg;
  return cfg;
}

/** ล้าง cache (ใช้หลังแก้ SystemConfig หรือในการทดสอบ) */
function resetConfigCache() {
  _configCache = null;
}

/**
 * คะแนนขั้นต่ำที่ผ่าน = ปัดขึ้นของ total × percent / 100
 * 20 ข้อ × 60% = 12 คะแนน
 */
function calcPassScore(total, percent) {
  return Math.ceil(total * percent / 100 - 1e-9);
}

/** บันทึกค่า config หนึ่งรายการลงชีต (เพิ่มแถวถ้ายังไม่มี) */
function setConfigValue(key, value) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(APP.SHEETS.SYSTEM_CONFIG);
  if (!sheet) throw new Error('ไม่พบชีต SystemConfig กรุณารัน setupSystem() ก่อน');
  var last = sheet.getLastRow();
  if (last > 1) {
    var keys = sheet.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i][0]).trim() === key) {
        sheet.getRange(i + 2, 2).setValue(value);
        resetConfigCache();
        return;
      }
    }
  }
  sheet.appendRow([key, value, '']);
  resetConfigCache();
}

function coerceConfigValue_(value, defaultValue) {
  if (typeof defaultValue === 'boolean') {
    if (typeof value === 'boolean') return value;
    var s = String(value).trim().toUpperCase();
    if (s === 'TRUE' || s === 'YES' || s === '1') return true;
    if (s === 'FALSE' || s === 'NO' || s === '0' || s === '') return false;
    return defaultValue;
  }
  if (typeof defaultValue === 'number') {
    if (value === '' || value === null) return defaultValue;
    var n = Number(value);
    return isNaN(n) ? defaultValue : n;
  }
  return value === null || value === undefined ? '' : String(value).trim();
}

function toPositiveInt_(v, name) {
  var n = Number(v);
  if (!(n > 0) || Math.floor(n) !== n) throw new Error('ค่า ' + name + ' ต้องเป็นจำนวนเต็มบวก (ปัจจุบัน: ' + v + ')');
  return n;
}
