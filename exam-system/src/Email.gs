/**
 * Email.gs
 * ส่งอีเมลลิงก์ข้อสอบ ผลสอบ และแจ้งเตือน
 * TestMode = TRUE: ไม่ส่งจริง บันทึกลงชีต EmailLog แทน (ข้อมูลทดสอบใช้อีเมล @example.com)
 * ไม่ส่งเฉลยหรือคำอธิบายข้อสอบทางอีเมล เพื่อไม่ให้คลังข้อสอบรั่วไปยังผู้สอบคนอื่น
 */

/** ส่งลิงก์ข้อสอบ (isResend = ส่งลิงก์เดิมซ้ำ) */
function sendExamEmail(employee, exam, isResend) {
  var cfg = getConfig();
  var subject = '[' + cfg.SystemName + '] ' + (isResend ? 'ลิงก์ข้อสอบเดิม' : 'ลิงก์ข้อสอบ') + ' ครั้งที่ ' + exam.Attempt;
  var lines = [
    'เรียน ' + (employee.Name || employee.EmployeeID),
    '',
    isResend ? 'คุณยังมีข้อสอบที่ยังไม่ได้ส่งคำตอบ นี่คือลิงก์เดิม:' : 'ข้อสอบครั้งที่ ' + exam.Attempt + ' จาก ' + cfg.MaxAttempts + ' ครั้ง พร้อมแล้ว:',
    String(exam.FormUrl),
    '',
    'จำนวน ' + exam.TotalScore + ' ข้อ ผ่านเมื่อได้ ' + calcPassScore(Number(exam.TotalScore), cfg.PassPercent) + ' คะแนนขึ้นไป',
    'กรุณากรอกรหัสพนักงาน ' + employee.EmployeeID + ' ในข้อแรกของแบบทดสอบ และส่งคำตอบได้เพียงครั้งเดียว'
  ];
  if (cfg.ExamExpiryHours > 0) lines.push('ต้องส่งคำตอบภายใน ' + cfg.ExamExpiryHours + ' ชั่วโมง มิฉะนั้นจะนับเป็นครั้งที่สอบไม่ผ่าน');
  lines.push('', 'รหัสข้อสอบ: ' + exam.ExamID, '', 'อีเมลนี้ส่งจากระบบอัตโนมัติ');
  return sendMail_(employee.Email, subject, lines.join('\n'));
}

/** ส่งผลสอบ */
function sendResultEmail(exam, status) {
  var cfg = getConfig();
  var attempt = Number(exam.Attempt);
  var remaining = Math.max(cfg.MaxAttempts - attempt, 0);
  var resultText = exam.Result === APP.RESULT.PASS ? 'ผ่าน' : (exam.Result === APP.RESULT.EXPIRED ? 'ไม่ผ่าน (หมดเวลาส่งคำตอบ)' : 'ไม่ผ่าน');
  var lines = [
    'เรียน ' + exam.EmployeeID,
    '',
    'ผลสอบครั้งที่ ' + attempt + ': ' + resultText,
    'คะแนน ' + exam.Score + ' / ' + exam.TotalScore + ' (' + exam.Percentage + '%) เกณฑ์ผ่าน ' +
      calcPassScore(Number(exam.TotalScore), cfg.PassPercent) + ' คะแนน',
    ''
  ];
  if (status === APP.STATUS.PASSED) {
    lines.push('ยินดีด้วย คุณสอบผ่านแล้ว ไม่ต้องสอบอีก');
  } else if (status === APP.STATUS.RETAKE) {
    lines.push('คุณยังสอบได้อีก ' + remaining + ' ครั้ง ขอข้อสอบชุดใหม่ (ไม่ซ้ำข้อเดิม) ได้ที่:');
    lines.push(String(cfg.RequestFormUrl || '(ติดต่อผู้ดูแล)'));
  } else if (status === APP.STATUS.FAILED) {
    lines.push('คุณใช้สิทธิ์สอบครบ ' + cfg.MaxAttempts + ' ครั้งแล้ว กรุณาติดต่อผู้ดูแลหรือหัวหน้างาน');
  }
  lines.push('', 'รหัสข้อสอบ: ' + exam.ExamID, '', 'อีเมลนี้ส่งจากระบบอัตโนมัติ');
  var sent = sendMail_(exam.Email, '[' + cfg.SystemName + '] ผลสอบครั้งที่ ' + attempt + ': ' + resultText, lines.join('\n'));
  if (status === APP.STATUS.FAILED) notifyAdmin_('พนักงานสอบไม่ผ่านครบทุกครั้ง', exam.EmployeeID + ' ' + exam.Email);
  return sent;
}

/** แจ้งพนักงานเมื่อขอสอบแต่ไม่มีสิทธิ์ (ส่งไปอีเมลที่ลงทะเบียนเท่านั้น) */
function sendNoticeEmail_(employee, status) {
  if (!employee || !employee.Email) return false;
  var cfg = getConfig();
  return sendMail_(employee.Email, '[' + cfg.SystemName + '] ไม่สามารถออกข้อสอบได้',
    'เรียน ' + employee.EmployeeID + '\n\n' + status.message + '\n\nอีเมลนี้ส่งจากระบบอัตโนมัติ');
}

/**
 * ส่งอีเมลจริงผ่าน MailApp (ส่งจากบัญชี Gmail ของเจ้าของสคริปต์) หรือบันทึกลง EmailLog เมื่อ TestMode
 * @return {boolean} true ถ้าส่ง/บันทึกสำเร็จ
 */
function sendMail_(to, subject, body) {
  var cfg = getConfig();
  var mode = cfg.TestMode ? 'TEST (ไม่ได้ส่งจริง)' : 'LIVE';
  if (!EMAIL_RE_.test(normalizeEmail(to))) throw new Error('อีเมลผู้รับไม่ถูกต้อง: ' + to);
  if (!cfg.TestMode) {
    if (MailApp.getRemainingDailyQuota() < 1) {
      appendObjects(APP.SHEETS.EMAIL_LOG, [{ Timestamp: new Date(), Mode: mode, To: to, Subject: subject, Body: body, Status: 'QUOTA_EXCEEDED' }]);
      throw new Error('โควต้าส่งอีเมลรายวันหมดแล้ว');
    }
    MailApp.sendEmail({ to: to, subject: subject, body: body, name: cfg.SystemName });
  }
  appendObjects(APP.SHEETS.EMAIL_LOG, [{ Timestamp: new Date(), Mode: mode, To: to, Subject: subject, Body: body, Status: 'OK' }]);
  return true;
}
