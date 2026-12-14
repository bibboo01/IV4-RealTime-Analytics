# ระบบข้อสอบออนไลน์พนักงาน (Google Sheets + Forms + Apps Script + Gmail)

เวอร์ชัน 1.0.0-test (Testing Version)

ระบบสุ่มข้อสอบ 20 ข้อจากคลัง 100 ข้อ สอบได้สูงสุด 5 ครั้ง ไม่ได้ข้อซ้ำกับครั้งก่อนของตัวเอง ตรวจคะแนนอัตโนมัติ ผ่านที่ 12/20 (60%) และแจ้งผลทางอีเมล

> **สถานะการทดสอบ:** โค้ดผ่านชุดทดสอบ 36 กรณีบนเครื่องจำลอง (Node.js + mock ของ Apps Script) แต่**ยังไม่เคยรันใน Google จริง**
> ก่อนใช้งานจริงให้รัน `runLiveTestSuite()` ใน Google ตามข้อ 4.4 รายละเอียดอยู่ใน [docs/รายงานผลการทดสอบ.md](docs/รายงานผลการทดสอบ.md)

---

## 1. Architecture

```
พนักงาน                         Google (บัญชีผู้ดูแล)
───────                         ──────────────────────────────────────────────────────────
[ฟอร์มขอสอบ] ──submit──▶ onRequestFormSubmit (trigger)
 EmployeeID + Email               │ requestExam()  ◀── ScriptLock ครอบทั้งขั้นตอน
                                  ├─ validateEmployee()      ตรวจ ID/Email กับ EmployeeStatus
                                  ├─ checkExamStatus()       นับครั้งจาก ExamHistory, ข้อสอบค้าง, ผ่านแล้ว?
                                  ├─ generateRandomQuestions() สุ่ม 20 ข้อที่ยังไม่เคยได้ (Fisher–Yates)
                                  ├─ createExamForm()        สร้าง Google Form เฉพาะคน (ไม่มีเฉลยในฟอร์ม)
                                  ├─ assignQuestions()       บันทึก ExamAllocation + ExamHistory (Pending)
                                  ├─ updateEmployeeStatus()  Attempts+1, InProgress
                                  └─ sendExamEmail()         ส่งลิงก์ฟอร์ม
[ฟอร์มข้อสอบ] ──submit──▶ (เก็บคำตอบในฟอร์ม)
                          processPendingSubmissions (trigger ทุก 5 นาที) ◀── ScriptLock
                                  ├─ processExamSubmission() รับเฉพาะ FormID ที่อยู่ใน ExamHistory
                                  │    ตรวจอีเมลผู้ส่ง + รหัสพนักงานที่กรอก, ใช้คำตอบแรกเท่านั้น
                                  ├─ gradeExam()             เทียบกับเฉลยในชีต QuestionBank
                                  ├─ updateEmployeeStatus()  Passed / Retake / Failed
                                  ├─ ปิดฟอร์ม (setAcceptingResponses false)
                                  └─ sendResultEmail()
ผู้ดูแล: เมนู "ระบบข้อสอบ" ในสเปรดชีต → generateDashboard(), ออกข้อสอบด้วยมือ, ส่งลิงก์ซ้ำ
```

**เหตุผลของการออกแบบ**

| การตัดสินใจ | เหตุผล |
|---|---|
| ฟอร์มข้อสอบแยกรายคนรายครั้ง | ข้อสอบแต่ละคนไม่เหมือนกัน และผูก FormID กับ ExamID ได้ตรงๆ |
| ไม่ตั้งฟอร์มเป็น Quiz, เฉลยอยู่ในชีตเท่านั้น | ผู้ที่ได้ลิงก์ฟอร์มหรือสำเนาฟอร์มไม่เห็นเฉลย |
| ตรวจคำตอบด้วย trigger ตามเวลา แทน onFormSubmit ต่อฟอร์ม | Apps Script จำกัด trigger 20 ตัวต่อผู้ใช้ต่อสคริปต์ ถ้าทำต่อฟอร์มจะรองรับผู้สอบพร้อมกันได้ไม่เกิน ~19 คน |
| นับครั้งจาก ExamHistory ไม่ใช่ตัวเลข Attempts | ถ้ามีคนแก้ตัวเลขในชีต ระบบยังไม่ให้เกิน 5 ครั้ง |
| สลับลำดับตัวเลือก และเก็บ ChoiceOrder | ผู้สอบคนละคนเห็นตัวเลือกคนละลำดับ แต่ระบบยังแปลงคำตอบกลับเป็น A-E ได้ถูก |
| ScriptLock ทุกจุดที่เขียนข้อมูล | กันคำขอพร้อมกันได้ครั้งที่ซ้ำหรือข้อสอบซ้ำ |

## 2. Google Sheets Schema

คอลัมน์ตามสเปกอยู่ก่อน คอลัมน์ที่ระบบเพิ่ม (เสริม) อยู่ท้าย โค้ดอ่านตามชื่อหัวคอลัมน์ จึงย้ายลำดับคอลัมน์ได้

### QuestionBank (คลังข้อสอบ)
| คอลัมน์ | ชนิด | หมายเหตุ |
|---|---|---|
| QuestionID | ข้อความ | ไม่ซ้ำ เช่น Q001 |
| Category | ข้อความ | |
| Difficulty | Easy / Medium / Hard | |
| Question | ข้อความ | |
| ChoiceA … ChoiceE | ข้อความ | **ต้องมีครบ 5 ตัวเลือก และไม่ซ้ำกันในข้อเดียวกัน** |
| CorrectAnswer | A-E | |
| Explanation | ข้อความ | ไม่ถูกส่งให้ผู้สอบ |
| Active | TRUE/FALSE | FALSE = ไม่นำไปสุ่ม (ข้อที่ออกไปแล้วยังตรวจได้) |

ใช้คอลัมน์เดียวกับตัวสร้างข้อสอบด้วย AI (`question-generator`) ยกเว้นคอลัมน์ Reference ซึ่งคัดลอกมาได้โดยไม่มีผล

### EmployeeStatus (พนักงาน)
EmployeeID, Email, Attempts, Status, LastExamDate, PassedDate + เสริม: Name, BestScore, UpdatedAt

Status: `Ready` (ยังไม่เคยสอบ) → `InProgress` (มีข้อสอบค้าง) → `Passed` / `Retake` (ไม่ผ่าน ยังมีสิทธิ์) / `Failed` (ไม่ผ่านครบ 5 ครั้ง)

### ExamHistory (ประวัติการสอบ หนึ่งแถวต่อหนึ่งครั้ง)
ExamID, EmployeeID, Email, Attempt, FormID, Score, TotalScore, Percentage, Result, StartDate, SubmitDate
+ เสริม: FormUrl, ResponseID (คำตอบที่ใช้คิดคะแนน), RespondentEmail, GradedAt, Note (ResponseID ที่ถูกปฏิเสธ)

Result: `Pending` → `Pass` / `Fail` / `Expired`

### ExamAllocation (ข้อสอบที่จัดให้ หนึ่งแถวต่อหนึ่งข้อ)
EmployeeID, Attempt, ExamID, QuestionID + เสริม: ItemID (รหัสคำถามใน Form), ChoiceOrder (เช่น `CAEBD` = ตัวเลือกแรกที่แสดงคือ C), Answer, IsCorrect

### SystemConfig
ConfigKey, ConfigValue + เสริม: Description (ดูข้อ 5)

### ชีตเสริม
- **AuditLog** บันทึกทุกเหตุการณ์ (ออกข้อสอบ, ปฏิเสธคำขอ, คำตอบถูกปฏิเสธ, ส่งซ้ำ, ข้อผิดพลาด) สำหรับตรวจสอบย้อนหลัง
- **EmailLog** บันทึกอีเมลทุกฉบับ (TestMode บันทึกแทนการส่งจริง)
- **Dashboard** สร้างโดย `generateDashboard()`

ไฟล์ [docs/ExamSystem_Template.xlsx](docs/ExamSystem_Template.xlsx) มีหัวคอลัมน์ทั้งหมดและข้อมูลจำลอง (ข้อสอบ 100 ข้อ พนักงาน 5 คน) แต่วิธีที่แนะนำคือให้ `setupSystem()` สร้างชีตเอง

## 3. ไฟล์โค้ด

| ไฟล์ | ฟังก์ชันหลัก |
|---|---|
| `Config.gs` | `APP` (schema, สถานะ), `getConfig()`, `setConfigValue()`, `calcPassScore()` |
| `Code.gs` | `onOpen()`, **`setupSystem()`**, `installTriggers()`, `onRequestFormSubmit()`, `requestExam()`, ฟังก์ชันอ่าน/เขียนชีต, `logAudit()` |
| `Exam.gs` | **`validateEmployee()`, `checkExamStatus()`, `generateRandomQuestions()`, `assignQuestions()`, `gradeExam()`, `updateEmployeeStatus()`**, `validateQuestionBank()` |
| `Form.gs` | **`createExamForm()`, `processExamSubmission()`**, `processPendingSubmissions()`, `createRequestForm()` |
| `Email.gs` | **`sendExamEmail()`, `sendResultEmail()`** |
| `Dashboard.gs` | **`generateDashboard()`**, `computeDashboardStats()` |
| `TestData.gs` | `loadTestData()`, `buildTestQuestions()`, `runLiveTestSuite()`, `submitSimulatedAnswers()` |
| `appsscript.json` | timezone Asia/Bangkok, V8, รายการสิทธิ์ |

## 4. การติดตั้ง

### 4.1 สร้างโปรเจกต์
1. สร้าง Google Sheets ใหม่ (ใช้บัญชีผู้ดูแลที่จะเป็นผู้ส่งอีเมล) **ห้ามแชร์ไฟล์นี้ให้ผู้สอบ** เพราะมีเฉลย
2. เมนู **ส่วนขยาย → Apps Script**
3. ⚙️ การตั้งค่าโปรเจกต์ → ติ๊ก **"แสดงไฟล์ Manifest appsscript.json ในเครื่องมือแก้ไข"**
4. สร้างไฟล์ `Config.gs`, `Code.gs`, `Exam.gs`, `Form.gs`, `Email.gs`, `Dashboard.gs`, `TestData.gs` แล้ววางโค้ดจากโฟลเดอร์ `src/` (ลบ `Code.gs` เดิมที่ว่างอยู่ก่อน) และแทนที่ `appsscript.json`
5. บันทึก

### 4.2 ติดตั้งระบบ
1. เลือกฟังก์ชัน `setupSystem` แล้วกด **เรียกใช้** → อนุญาตสิทธิ์ (ข้อ 6)
2. ระบบจะสร้างชีตทั้งหมด, ค่า SystemConfig, โฟลเดอร์ "Exam Forms - …" ใน Drive, ฟอร์มขอสอบ และ trigger 2 ตัว
3. กลับไปที่สเปรดชีตแล้วรีเฟรช จะมีเมนู **ระบบข้อสอบ**

### 4.3 โหมดทดสอบ (TestMode = TRUE ค่าเริ่มต้น)
- เมนู **ระบบข้อสอบ → โหมดทดสอบ → โหลดข้อมูลจำลอง** ได้ข้อสอบบวกเลข 100 ข้อ และพนักงาน TEST001-TEST005 (`@example.com`)
- อีเมลไม่ถูกส่งจริง ดูได้ในชีต **EmailLog**
- ฟอร์มข้อสอบในโหมดนี้ไม่เก็บอีเมลผู้ตอบ เพื่อให้สคริปต์ส่งคำตอบจำลองได้

### 4.4 รันชุดทดสอบใน Google (ต้องทำก่อนใช้งานจริง)
- เมนู **โหมดทดสอบ → รันชุดทดสอบใน Google** (หรือรัน `runLiveTestSuite`)
- สร้าง Google Form จริง 7 ฟอร์ม ส่งคำตอบจำลอง ตรวจคะแนน และเขียนผลลงชีต **TestResults**
- ใช้เวลาประมาณ 2-5 นาที ถ้าเกิน 6 นาทีจะหยุด (ข้อจำกัดของ Apps Script) ให้แจ้งกลับมา
- ลองทำด้วยมือเพิ่ม: เปิดลิงก์ฟอร์มขอสอบ กรอก TEST005 / test005@example.com แล้วดูชีต EmailLog เพื่อเอาลิงก์ข้อสอบ ทำข้อสอบ แล้วกด **ตรวจคำตอบที่ส่งเข้ามาตอนนี้**

### 4.5 เปลี่ยนเป็นใช้งานจริง
1. ใส่ข้อสอบจริงในชีต QuestionBank (คัดลอกจากชีต Questions ของตัวสร้างข้อสอบ AI ได้ คอลัมน์ Reference ไม่ต้องใช้) แล้วกด **ตรวจสอบคลังข้อสอบ** ให้ไม่มีข้อผิดพลาด
2. ใส่รายชื่อพนักงานจริงใน EmployeeStatus (EmployeeID, Email, Attempts = 0, Status = Ready)
3. ลบแถว TEST001-TEST005 และล้าง ExamHistory / ExamAllocation (เมนู "ล้างข้อมูลการสอบทั้งหมด" ทำได้ขณะ TestMode = TRUE)
4. ตั้ง `TestMode` = FALSE, ใส่ `AdminEmail`
5. ถ้าพนักงานทุกคนมีบัญชี Google ตั้ง `RequireSignIn` = TRUE (อีเมลที่ยืนยันแล้ว และตอบได้ครั้งเดียว)
6. แจกลิงก์ `RequestFormUrl` ในชีต SystemConfig ให้พนักงาน

## 5. ค่ากำหนด (ชีต SystemConfig)

| Key | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| TestMode | TRUE | TRUE = ไม่ส่งอีเมลจริง |
| QuestionsPerExam | 20 | ข้อต่อครั้ง |
| MaxAttempts | 5 | ครั้งสูงสุด |
| PassPercent | 60 | เกณฑ์ผ่าน % (20 ข้อ → 12 คะแนน ปัดขึ้น) |
| AllowSelfRegister | FALSE | TRUE = ID+Email ใหม่ลงทะเบียนเองได้ (ยังกัน ID/Email ซ้ำกับคนอื่น) |
| RequireSignIn | FALSE | TRUE = ผู้สอบต้องล็อกอิน Google, อีเมลยืนยันแล้ว, ตอบได้ครั้งเดียว |
| RequireEmailMatch | TRUE | อีเมลผู้ตอบต้องตรงกับที่ลงทะเบียน |
| ShuffleQuestions / ShuffleChoices | TRUE | สลับลำดับข้อ / ตัวเลือก |
| ExamExpiryHours | 0 | 0 = ไม่หมดอายุ, >0 = เกินเวลานับเป็นไม่ผ่าน 0 คะแนน |
| GradingIntervalMinutes | 5 | ความถี่ตรวจคำตอบ (1/5/10/15/30) เปลี่ยนแล้วรัน `installTriggers` |
| AdminEmail | ว่าง | รับแจ้งข้อผิดพลาด |
| ExamFolderId, RequestFormId, RequestFormUrl | อัตโนมัติ | ห้ามแก้ |

## 6. สิทธิ์ที่ต้องอนุญาต (appsscript.json)

| Scope | ใช้ทำอะไร |
|---|---|
| `spreadsheets.currentonly` | อ่าน/เขียนสเปรดชีตนี้เท่านั้น |
| `forms` | สร้างฟอร์มข้อสอบ อ่านคำตอบ ปิดฟอร์ม |
| `script.send_mail` | ส่งอีเมลผ่าน MailApp (ส่งจาก Gmail ของเจ้าของสคริปต์) |
| `script.scriptapp` | สร้าง trigger |
| `script.container.ui` | เมนูและกล่องข้อความในสเปรดชีต |
| `drive` | สร้างโฟลเดอร์เก็บฟอร์ม ย้ายฟอร์ม และลบฟอร์มที่สร้างค้างเมื่อเกิดข้อผิดพลาด (DriveApp ต้องใช้ scope นี้) |
| `userinfo.email` | อ่านอีเมลผู้ดูแลเพื่อตั้งการป้องกันชีต |

ถ้าไม่ต้องการให้สคริปต์มีสิทธิ์ Drive ทั้งหมด ลบบรรทัด `drive` ได้ ระบบยังทำงาน แต่ฟอร์มจะอยู่ใน My Drive และฟอร์มค้างจะไม่ถูกลบ (มีบันทึก WARN ใน AuditLog)

## 7. ความปลอดภัยและการตรวจสอบ

| ข้อกำหนด | วิธีที่ระบบทำ |
|---|---|
| Employee ID ซ้ำกับ Email อื่น | `validateEmployee` → `ID_EMAIL_MISMATCH` |
| Email เดิมใช้หลาย Employee ID | `validateEmployee` → `EMAIL_IN_USE`, ข้อมูลในชีตซ้ำ → `DATA_CONFLICT` |
| ส่งคำตอบซ้ำ | รับคำตอบแรกที่ถูกต้องเท่านั้น ที่เหลือบันทึก `DUPLICATE_SUBMISSION` แล้วปิดฟอร์ม |
| สร้างข้อสอบเกินจำนวนครั้ง | นับจาก ExamHistory + ตรวจซ้ำใน `assignQuestions` + มีข้อสอบค้างจะได้ลิงก์เดิม |
| ข้อสอบซ้ำ | ตัดข้อที่เคยได้ออกก่อนสุ่ม + ตรวจซ้ำก่อนบันทึก |
| จำกัดการเข้าถึงเฉลย | เฉลยอยู่ในชีตเท่านั้น ฟอร์มไม่ใช่ Quiz อีเมลไม่มีเฉลย ชีตถูก protect (แต่ต้องไม่แชร์ไฟล์) |
| ตรวจ Form ID / Exam ID | รับเฉพาะ FormID ที่มีใน ExamHistory หนึ่งแถว ผูกกับ ExamID, ItemID ต้องอยู่ในการจัดสรรของ ExamID นั้น |
| LockService | `requestExam`, `processPendingSubmissions`, `processExamSubmission` ใช้ ScriptLock (รอสูงสุด 30 วินาที) |
| คำตอบจากฟอร์มที่ระบบสร้างจริง | ฟอร์มที่ไม่มีใน ExamHistory → `UNKNOWN_FORM`, ผู้ตอบต้องอีเมลตรงและกรอกรหัสพนักงานตรง |

## 8. ข้อจำกัดที่ควรรู้

- ฟอร์มที่สร้างผ่าน API หลัง 30 มิ.ย. 2026 เป็น "ยังไม่เผยแพร่" โดยค่าเริ่มต้น ([ประกาศของ Google](https://developers.google.com/workspace/forms/api/guides/api-changes-to-google-forms)) โค้ดเรียก `setPublished(true)` ให้แล้ว ต้องยืนยันใน 4.4
- `setEmailCollectionType` อาจไม่มีใน Apps Script บางรุ่น โค้ดจะใช้ `setCollectEmail(true)` แทน พฤติกรรม (อีเมลยืนยันหรือให้กรอกเอง) ต้องดูจากฟอร์มจริง
- คำตอบจะถูกตรวจภายใน `GradingIntervalMinutes` นาทีหลังส่ง ไม่ใช่ทันที
- โควต้า Gmail: บัญชีทั่วไป ~100 ฉบับ/วัน, Google Workspace ~1,500 ฉบับ/วัน (คำขอสอบ 1 ครั้ง = 2 ฉบับ)
- ถ้าไม่ใช้ RequireSignIn อีเมลผู้ตอบเป็นข้อมูลที่ผู้ตอบพิมพ์เอง ป้องกันได้แค่การกรอกผิด ไม่กันการปลอมตัว

## 9. การทดสอบบนเครื่อง

```bash
node exam-system/test/run_tests.js                    # 36 กรณี
node exam-system/test/run_tests.js --json out.json    # บันทึกผลเป็น JSON
```
