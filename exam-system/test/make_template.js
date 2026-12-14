// Writes the sheet schema + mock data as JSON, used by make_template.py to build the .xlsx template.
'use strict';
const { createContext } = require('./gas_mock');
const ctx = createContext();
ctx.setupSystem();
ctx.loadTestData();
const out = {};
['QuestionBank', 'EmployeeStatus', 'ExamHistory', 'ExamAllocation', 'SystemConfig'].forEach(n => {
  const sh = ctx.__ss.getSheetByName(n);
  out[n] = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), sh.getLastColumn()).getValues()
    .map(r => r.map(v => v instanceof Date ? '' : v));
});
// IDs created by the mock must not end up in the template
out.SystemConfig.forEach(r => { if (['ExamFolderId', 'RequestFormId', 'RequestFormUrl'].includes(r[0])) r[1] = ''; });
process.stdout.write(JSON.stringify(out));
