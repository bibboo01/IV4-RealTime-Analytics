// In-memory mocks of the Apps Script services used by the exam system, for local testing in Node.
// The mocks follow the documented Apps Script API surface used by the code; they are not Google's code,
// so passing here does not prove the code runs in Google. See docs/ for the live test suite.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const isEmpty = v => v === '' || v === null || v === undefined;
const chain = (obj, names) => names.forEach(n => { obj[n] = function () { return this; }; });

// ---------------- Spreadsheet ----------------
class Range {
  constructor(sheet, row, col, nr, nc) { Object.assign(this, { sheet, row, col, nr: nr || 1, nc: nc || 1 }); }
  getValues() {
    const out = [];
    for (let r = 0; r < this.nr; r++) {
      const line = [];
      for (let c = 0; c < this.nc; c++) {
        const v = (this.sheet.data[this.row - 1 + r] || [])[this.col - 1 + c];
        line.push(v === undefined ? '' : v);
      }
      out.push(line);
    }
    return out;
  }
  getValue() { return this.getValues()[0][0]; }
  setValues(values) {
    if (values.length !== this.nr || values.some(r => r.length !== this.nc)) {
      throw new Error(`setValues size mismatch: range ${this.nr}x${this.nc}, data ${values.length}x${values[0] && values[0].length}`);
    }
    values.forEach((line, r) => line.forEach((v, c) => {
      const rr = this.row - 1 + r;
      while (this.sheet.data.length <= rr) this.sheet.data.push([]);
      // Sheets stores booleans/numbers/dates as-is; undefined is not allowed
      if (v === undefined) throw new Error('setValues: undefined value');
      this.sheet.data[rr][this.col - 1 + c] = v;
    }));
    this.sheet.ss.writes++;
    return this;
  }
  setValue(v) { return this.setValues([[v]]); }
  clearContent() {
    for (let r = 0; r < this.nr; r++) for (let c = 0; c < this.nc; c++) {
      const row = this.sheet.data[this.row - 1 + r];
      if (row) row[this.col - 1 + c] = '';
    }
    return this;
  }
}
chain(Range.prototype, ['setFontWeight', 'setBackground', 'setFontColor', 'setFontSize', 'setNumberFormat', 'setWrap']);

class Protection {
  constructor() { this.editors = [{ getEmail: () => 'other@example.com' }]; this.domain = true; }
  setDescription() { return this; }
  addEditor() { return this; }
  removeEditors(list) { this.editors = this.editors.filter(e => !list.includes(e)); return this; }
  getEditors() { return this.editors.slice(); }
  canDomainEdit() { return this.domain; }
  setDomainEdit(v) { this.domain = v; return this; }
}

class Sheet {
  constructor(ss, name) { this.ss = ss; this.name = name; this.data = []; this.charts = []; this.protections = []; }
  getName() { return this.name; }
  getRange(row, col, nr, nc) {
    if (row < 1 || col < 1) throw new Error(`getRange invalid ${row},${col}`);
    if ((nr !== undefined && nr < 1) || (nc !== undefined && nc < 1)) throw new Error(`getRange invalid size ${nr}x${nc}`);
    return new Range(this, row, col, nr, nc);
  }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) if ((this.data[i] || []).some(v => !isEmpty(v))) return i + 1;
    return 0;
  }
  getLastColumn() {
    let m = 0;
    this.data.forEach(r => { for (let i = (r || []).length - 1; i >= 0; i--) if (!isEmpty(r[i])) { m = Math.max(m, i + 1); break; } });
    return m;
  }
  appendRow(row) { this.getRange(this.getLastRow() + 1, 1, 1, row.length).setValues([row]); }
  clear() { this.data = []; }
  setFrozenRows() {}
  getMaxRows() { return 1000; }
  getCharts() { return this.charts.slice(); }
  removeChart(c) { this.charts = this.charts.filter(x => x !== c); }
  insertChart(c) { this.charts.push(c); }
  newChart() {
    const spec = {};
    const b = {
      setChartType(t) { spec.type = t; return b; }, addRange(r) { spec.range = r; return b; },
      setPosition() { return b; }, setOption(k, v) { spec[k] = v; return b; }, build() { return spec; }
    };
    return b;
  }
  protect() { const p = new Protection(); this.protections.push(p); return p; }
  getProtections() { return this.protections.slice(); }
}

class Spreadsheet {
  constructor() { this.sheets = {}; this.writes = 0; }
  getSheetByName(n) { return this.sheets[n] || null; }
  insertSheet(n) { if (this.sheets[n]) throw new Error('exists ' + n); this.sheets[n] = new Sheet(this, n); return this.sheets[n]; }
  getName() { return 'ExamSystemTest'; }
}

// ---------------- Forms ----------------
let idSeq = 1000;
class Choice { constructor(v) { this.v = v; } getValue() { return this.v; } }

class Item {
  constructor(form, type) { this.form = form; this.type = type; this.id = ++idSeq; this.title = ''; this.choices = []; this.required = false; }
  getId() { return this.id; }
  getTitle() { return this.title; }
  setTitle(t) { this.title = t; return this; }
  setHelpText() { return this; }
  setRequired(r) { this.required = r; return this; }
  setChoiceValues(vals) {
    if (new Set(vals).size !== vals.length) throw new Error('Duplicate choice values');
    this.choices = vals.map(v => new Choice(v)); return this;
  }
  getChoices() { return this.choices.slice(); }
  asMultipleChoiceItem() { if (this.type !== 'MC') throw new Error('Item is not MULTIPLE_CHOICE'); return this; }
  asTextItem() { if (this.type !== 'TEXT') throw new Error('Item is not TEXT'); return this; }
  createResponse(value) {
    if (this.type === 'MC' && !this.choices.some(c => c.getValue() === value)) {
      throw new Error('Invalid response value for item: ' + value); // Forms rejects values not in the list
    }
    return new ItemResponse(this, value);
  }
}

class ItemResponse {
  constructor(item, value) { this.item = item; this.value = value; }
  getItem() { return this.item; }
  getResponse() { return this.value; }
}

class FormResponse {
  constructor(form, email) { this.form = form; this.id = 'R' + (++idSeq); this.items = []; this.email = email || ''; this.ts = null; }
  withItemResponse(ir) { this.items.push(ir); return this; }
  getId() { return this.id; }
  getRespondentEmail() { return this.email; }
  getTimestamp() { return this.ts; }
  getItemResponses() { return this.items.slice(); }
  submit() {
    if (!this.form.accepting) throw new Error('Form is not accepting responses');
    for (const it of this.form.items) {
      if (it.required && !this.items.some(r => r.item === it)) throw new Error('Missing required item ' + it.title);
    }
    this.ts = new Date(Date.now() + (++this.form.env.clock));
    this.form.responses.push(this);
    return this;
  }
}

class Form {
  constructor(env, title) {
    this.env = env; this.id = 'FORM' + (++idSeq); this.title = title; this.items = []; this.responses = [];
    this.accepting = true; this.settings = {};
  }
  getId() { return this.id; }
  getTitle() { return this.title; }
  getPublishedUrl() { return 'https://docs.google.com/forms/d/e/' + this.id + '/viewform'; }
  getEditUrl() { return 'https://docs.google.com/forms/d/' + this.id + '/edit'; }
  addTextItem() { const i = new Item(this, 'TEXT'); this.items.push(i); return i; }
  addMultipleChoiceItem() { const i = new Item(this, 'MC'); this.items.push(i); return i; }
  getItems() { return this.items.slice(); }
  getItemById(id) { return this.items.find(i => i.id === Number(id)) || null; }
  getResponses() { return this.responses.slice(); }
  createResponse() { return new FormResponse(this, this.env.nextRespondentEmail || ''); }
  setAcceptingResponses(v) { this.accepting = v; return this; }
  isAcceptingResponses() { return this.accepting; }
}
['setDescription', 'setConfirmationMessage', 'setAllowResponseEdits', 'setShowLinkToRespondAgain', 'setPublishingSummary',
  'setProgressBar', 'setShuffleQuestions', 'setCollectEmail', 'setEmailCollectionType', 'setLimitOneResponsePerUser',
  'setRequireLogin', 'setCustomClosedFormMessage', 'setPublished'].forEach(n => {
  Form.prototype[n] = function (v) { this.settings[n] = v === undefined ? true : v; return this; };
});

// ---------------- Context ----------------
function createContext(opts) {
  opts = opts || {};
  const ss = new Spreadsheet();
  const env = { clock: 0, forms: {}, mails: [], triggers: [], trashed: [], lockHeld: false, lockAcquisitions: 0,
    hooks: {}, nextRespondentEmail: '' };
  const logs = [];

  const lock = {
    tryLock() {
      if (env.lockHeld) return false; // another execution holds the script lock
      env.lockHeld = true; env.lockAcquisitions++; return true;
    },
    waitLock() { if (!lock.tryLock()) throw new Error('Lock timeout'); },
    releaseLock() { env.lockHeld = false; },
    hasLock() { return env.lockHeld; }
  };

  const ctx = {
    console: { log: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push('ERR ' + a.join(' ')) },
    JSON, Math, Date, String, Number, Object, Array, Error, RegExp, parseInt, parseFloat, isNaN, Infinity,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      getUi: () => { throw new Error('No UI in test'); },
      flush: () => {},
      ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' }
    },
    FormApp: {
      EmailCollectionType: { VERIFIED: 'VERIFIED', RESPONDER_INPUT: 'RESPONDER_INPUT', DO_NOT_COLLECT: 'DO_NOT_COLLECT' },
      create: title => {
        if (env.hooks.beforeFormCreate) env.hooks.beforeFormCreate(title);
        if (env.hooks.failFormCreate) throw new Error('Forms quota exceeded (simulated)');
        const f = new Form(env, title); env.forms[f.id] = f; return f;
      },
      openById: id => { const f = env.forms[id]; if (!f) throw new Error('No form with id ' + id); return f; }
    },
    DriveApp: {
      createFolder: name => ({ getId: () => 'FOLDER1', getName: () => name }),
      getFolderById: id => ({ getId: () => id }),
      getFileById: id => ({ moveTo() { return this; }, setTrashed(v) { if (v) env.trashed.push(id); return this; } })
    },
    LockService: { getScriptLock: () => lock },
    MailApp: {
      getRemainingDailyQuota: () => 100,
      sendEmail: o => env.mails.push(o)
    },
    Utilities: {
      formatDate: (d, tz, fmt) => d.toISOString().replace(/[-:T]/g, '').slice(0, 14),
      getUuid: () => 'xxxxxxxx-xxxx-4xxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16))
    },
    Session: {
      getScriptTimeZone: () => 'Asia/Bangkok',
      getEffectiveUser: () => ({ getEmail: () => 'admin@example.com' })
    },
    ScriptApp: {
      getProjectTriggers: () => env.triggers.slice(),
      deleteTrigger: t => { env.triggers = env.triggers.filter(x => x !== t); },
      newTrigger: fn => {
        const t = { fn, getHandlerFunction: () => fn };
        const b = {
          forForm() { t.kind = 'form'; return b; }, onFormSubmit() { return b; },
          timeBased() { t.kind = 'time'; return b; }, everyMinutes(m) { t.minutes = m; return b; },
          create() { env.triggers.push(t); return t; }
        };
        return b;
      }
    },
    Charts: { ChartType: { PIE: 'PIE', COLUMN: 'COLUMN' } }
  };
  vm.createContext(ctx);
  const srcDir = path.join(__dirname, '..', 'src');
  fs.readdirSync(srcDir).filter(f => f.endsWith('.gs')).sort().forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(srcDir, f), 'utf8'), ctx, { filename: f });
  });
  ctx.__ss = ss;
  ctx.__env = env;
  ctx.__logs = logs;
  return ctx;
}

module.exports = { createContext };
