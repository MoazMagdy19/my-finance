/* ==========================================================================
   backup-core.js — منطق النسخ الاحتياطي (بلا واجهة)
   - بناء الملف + بصمة SHA-256
   - قراءة الملف والتحقق منه والترقية من إصدارات أقدم
   - التحقق من سلامة البيانات والعلاقات بينها
   - تخطيط الدمج بالمعرفات الفريدة
   لا شيء هنا يكتب في قاعدة البيانات؛ الكتابة في database.js داخل معاملة واحدة.
   ========================================================================== */

import { SCHEMA_VERSION, ACCOUNT_TYPES, EXPENSE_KINDS, TX_TYPES, BACKUP_STORES } from './database.js';

export const BACKUP_APP = 'my-finance';
export const APP_VERSION = '1.0';

/* --------------------------------------------------------------------------
   SHA-256 — SubtleCrypto عند توفرها (https/localhost) وإلا تنفيذ JavaScript مكافئ
   -------------------------------------------------------------------------- */

const SHA_K = [];
const SHA_H = [];
(() => {
  const frac = (x) => x - Math.floor(x);
  for (let n = 2; SHA_K.length < 64; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
    if (!prime) continue;
    if (SHA_H.length < 8) SHA_H.push((frac(Math.sqrt(n)) * 4294967296) | 0);
    SHA_K.push((frac(Math.cbrt(n)) * 4294967296) | 0);
  }
})();

export function sha256Fallback(text) {
  const bytes = new TextEncoder().encode(text);
  const len = bytes.length;
  const padded = ((len + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(padded);
  buf.set(bytes);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  const bits = len * 8;
  dv.setUint32(padded - 8, Math.floor(bits / 4294967296));
  dv.setUint32(padded - 4, bits >>> 0);
  const w = new Int32Array(64);
  let h = SHA_H.slice();
  for (let off = 0; off < padded; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getInt32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15];
      const b = w[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + SHA_K[i] + w[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h = [(h[0] + a) | 0, (h[1] + b) | 0, (h[2] + c) | 0, (h[3] + d) | 0, (h[4] + e) | 0, (h[5] + f) | 0, (h[6] + g) | 0, (h[7] + hh) | 0];
  }
  return h.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

export async function sha256Hex(text) {
  try {
    if (globalThis.crypto && crypto.subtle) {
      const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
    }
  } catch (_) { /* نرجع للتنفيذ البرمجي */ }
  return sha256Fallback(text);
}

/** بصمة البيانات: تُحسب على JSON مضغوط لكائن data بترتيب مفاتيحه كما في الملف */
export const checksumOf = async (data) => `sha256:${await sha256Hex(JSON.stringify(data))}`;

/* --------------------------------------------------------------------------
   الحقول المسموحة لكل مخزن (تنظيف: أي حقل غير معروف يُهمل عند الاستيراد)
   -------------------------------------------------------------------------- */

const FIELDS = {
  accounts: ['id', 'name', 'type', 'openingBalance', 'active', 'createdAt', 'updatedAt'],
  categories: ['id', 'kind', 'name', 'isDefault', 'createdAt'],
  transactions: ['id', 'type', 'amount', 'date', 'accountId', 'toAccountId', 'categoryId', 'goalId', 'phaseId',
    'expenseKind', 'vendor', 'source', 'method', 'description', 'notes', 'hasInvoice', 'createdAt', 'updatedAt'],
  apartmentPhases: ['id', 'name', 'budget', 'order', 'createdAt'],
  savingsGoals: ['id', 'name', 'target', 'initialAmount', 'savingsAccountId', 'createdAt', 'updatedAt'],
  settings: ['key', 'value'],
  invoices: ['id', 'data', 'createdAt'],
};
const SETTING_KEYS = ['apartment', 'schemaVersion', 'createdAt'];

const pick = (rec, fields) => {
  const out = {};
  for (const f of fields) if (rec[f] !== undefined) out[f] = rec[f];
  return out;
};

export function normalizeData(data) {
  const out = {};
  for (const store of BACKUP_STORES) {
    const list = Array.isArray(data[store]) ? data[store] : [];
    out[store] = list.filter((r) => r && typeof r === 'object').map((r) => pick(r, FIELDS[store]));
  }
  out.settings = out.settings.filter((s) => SETTING_KEYS.includes(s.key));
  return out;
}

/* --------------------------------------------------------------------------
   التحقق من سلامة البيانات والعلاقات
   -------------------------------------------------------------------------- */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function validDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
const isInt = Number.isSafeInteger;
const isStr = (v, max = 2000) => typeof v === 'string' && v.length <= max;
const isOptStr = (v, max = 2000) => v === undefined || isStr(v, max);

/** يُعيد قائمة أخطاء (فارغة = سليم) */
export function validateData(data) {
  const errs = [];
  const err = (m) => errs.push(m);
  const ids = {};
  for (const store of BACKUP_STORES) {
    const keyField = store === 'settings' ? 'key' : 'id';
    const seen = new Set();
    for (const r of data[store]) {
      const k = r[keyField];
      if (!isStr(k, 200) || !k) { err(`سجل بلا معرّف صالح في «${store}».`); continue; }
      if (seen.has(k)) err(`معرّف مكرر في «${store}»: ${k}`);
      seen.add(k);
    }
    ids[store] = seen;
  }
  const accById = new Map(data.accounts.map((a) => [a.id, a]));
  const catById = new Map(data.categories.map((c) => [c.id, c]));
  const phaseIds = ids.apartmentPhases;
  const goalById = new Map(data.savingsGoals.map((g) => [g.id, g]));

  for (const a of data.accounts) {
    if (!isStr(a.name, 80) || !a.name.trim()) err(`حساب باسم غير صالح (${a.id}).`);
    if (!ACCOUNT_TYPES.includes(a.type)) err(`نوع حساب غير صالح (${a.id}).`);
    if (!isInt(a.openingBalance)) err(`رصيد افتتاحي غير صالح للحساب ${a.id}.`);
    if (typeof a.active !== 'boolean') err(`حالة الحساب غير صالحة (${a.id}).`);
  }
  for (const c of data.categories) {
    if (c.kind !== 'income' && c.kind !== 'expense') err(`نوع تصنيف غير صالح (${c.id}).`);
    if (!isStr(c.name, 60) || !c.name.trim()) err(`تصنيف باسم غير صالح (${c.id}).`);
  }
  for (const p of data.apartmentPhases) {
    if (!isStr(p.name, 80) || !p.name.trim()) err(`مرحلة باسم غير صالح (${p.id}).`);
    if (!isInt(p.budget) || p.budget < 0) err(`ميزانية مرحلة غير صالحة (${p.id}).`);
  }
  for (const g of data.savingsGoals) {
    if (!isStr(g.name, 80) || !g.name.trim()) err(`هدف باسم غير صالح (${g.id}).`);
    if (!isInt(g.target) || g.target <= 0) err(`مبلغ مستهدف غير صالح للهدف ${g.id}.`);
    if (!isInt(g.initialAmount) || g.initialAmount < 0) err(`مبلغ ابتدائي غير صالح للهدف ${g.id}.`);
    const sa = accById.get(g.savingsAccountId);
    if (!sa) err(`الهدف ${g.id} يشير إلى حساب غير موجود.`);
    else if (sa.type !== 'savings') err(`حساب الهدف ${g.id} ليس من نوع مدخرات.`);
  }

  const goalCur = new Map(data.savingsGoals.map((g) => [g.id, isInt(g.initialAmount) ? g.initialAmount : 0]));
  for (const t of data.transactions) {
    const tag = `العملية ${t.id}`;
    if (!TX_TYPES.includes(t.type)) { err(`${tag}: نوع غير صالح.`); continue; }
    if (!isInt(t.amount) || t.amount <= 0) err(`${tag}: مبلغ غير صالح.`);
    if (!validDate(t.date)) err(`${tag}: تاريخ غير صالح.`);
    if (!accById.has(t.accountId)) err(`${tag}: حساب غير موجود.`);
    for (const f of ['description', 'notes', 'vendor', 'source', 'method']) if (!isOptStr(t[f])) err(`${tag}: حقل «${f}» غير صالح.`);
    if (t.type === 'transfer') {
      if (!accById.has(t.toAccountId)) err(`${tag}: الحساب المحوَّل إليه غير موجود.`);
      if (t.toAccountId === t.accountId) err(`${tag}: تحويل إلى نفس الحساب.`);
      if (t.goalId !== undefined) {
        const g = goalById.get(t.goalId);
        if (!g) err(`${tag}: هدف غير موجود.`);
        else if (t.accountId !== g.savingsAccountId && t.toAccountId !== g.savingsAccountId) err(`${tag}: لا يخص حساب مدخرات الهدف.`);
        else if (isInt(t.amount)) goalCur.set(g.id, goalCur.get(g.id) + (t.toAccountId === g.savingsAccountId ? t.amount : -t.amount));
      }
    } else {
      const c = catById.get(t.categoryId);
      if (!c) err(`${tag}: تصنيف غير موجود.`);
      else if (c.kind !== t.type) err(`${tag}: نوع التصنيف لا يطابق نوع العملية.`);
      if (t.type === 'income' && !(isStr(t.source) && t.source)) err(`${tag}: مصدر الدخل مطلوب.`);
      if (t.phaseId !== undefined) {
        if (t.type !== 'expense') err(`${tag}: مرحلة شقة على غير مصروف.`);
        if (!phaseIds.has(t.phaseId)) err(`${tag}: مرحلة شقة غير موجودة.`);
        if (!EXPENSE_KINDS.includes(t.expenseKind)) err(`${tag}: نوع مصروف الشقة غير صالح.`);
      }
    }
  }
  for (const [id, cur] of goalCur) if (cur < 0) err(`رصيد الهدف ${id} سالب (السحوبات أكبر من الإيداعات).`);

  const txIds = ids.transactions;
  for (const inv of data.invoices) {
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(inv.data || '')) err(`فاتورة ${inv.id}: صيغة صورة غير مدعومة.`);
    else if (inv.data.length > 1_500_000) err(`فاتورة ${inv.id}: حجم الصورة كبير جدًا.`);
    if (!txIds.has(inv.id)) err(`فاتورة ${inv.id} لا تتبع أي عملية.`);
  }
  const invIds = ids.invoices;
  for (const t of data.transactions) if (t.hasInvoice && !invIds.has(t.id)) err(`العملية ${t.id}: صورة الفاتورة مفقودة.`);

  for (const s of data.settings) {
    if (s.key === 'apartment') {
      const v = s.value;
      if (!v || !isStr(v.name, 80) || !(v.area === null || (typeof v.area === 'number' && v.area > 0 && v.area <= 100000)) || !isInt(v.totalBudget) || v.totalBudget < 0) {
        err('بيانات الشقة في الإعدادات غير صالحة.');
      }
    }
  }
  return errs;
}

/* --------------------------------------------------------------------------
   ملخص البيانات
   -------------------------------------------------------------------------- */

export function summarize(data) {
  const tx = data.transactions;
  const dates = tx.map((t) => t.date).sort();
  return {
    accounts: data.accounts.length,
    categories: data.categories.length,
    phases: data.apartmentPhases.length,
    goals: data.savingsGoals.length,
    income: tx.filter((t) => t.type === 'income').length,
    expense: tx.filter((t) => t.type === 'expense' && !t.phaseId).length,
    apartment: tx.filter((t) => t.type === 'expense' && t.phaseId).length,
    transfers: tx.filter((t) => t.type === 'transfer').length,
    transactions: tx.length,
    invoices: data.invoices.length,
    from: dates[0] || null,
    to: dates[dates.length - 1] || null,
  };
}

/** "فارغ" = لا حسابات ولا عمليات ولا أهداف (التصنيفات والمراحل الافتراضية لا تُحتسب) */
export const isEffectivelyEmpty = (data) =>
  !data.accounts.length && !data.transactions.length && !data.savingsGoals.length && !data.invoices.length;

/* --------------------------------------------------------------------------
   بناء الملف وقراءته
   -------------------------------------------------------------------------- */

export async function buildBackup(dump, localSettings = {}) {
  const data = {};
  for (const store of BACKUP_STORES) data[store] = dump[store] || [];
  const s = summarize(data);
  return {
    app: BACKUP_APP,
    schemaVersion: SCHEMA_VERSION,
    appVersion: APP_VERSION,
    createdAt: new Date().toISOString(),
    counts: { accounts: s.accounts, categories: s.categories, apartmentPhases: s.phases, savingsGoals: s.goals,
      transactions: s.transactions, invoices: s.invoices },
    localSettings,
    checksum: await checksumOf(data),
    data,
  };
}

const fail = (errors) => ({ ok: false, errors: Array.isArray(errors) ? errors : [errors] });

/** ترقية البيانات من إصدارات أقدم إلى الحالي */
function migrate(data, fromVersion) {
  const d = { ...data };
  if (fromVersion < 2) {
    d.invoices = Array.isArray(d.invoices) ? d.invoices : [];
    d.transactions = (d.transactions || []).map((t) => (t.hasInvoice === undefined ? { ...t, hasInvoice: false } : t));
  }
  return d;
}

export async function parseBackup(text) {
  let obj;
  try { obj = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch (_) { return fail('الملف ليس بصيغة JSON صالحة، قد يكون تالفًا أو ليس نسخة احتياطية.'); }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return fail('بنية الملف غير معروفة.');
  if (obj.app !== BACKUP_APP) return fail('هذا الملف ليس نسخة احتياطية من تطبيق My Finance.');
  if (!Number.isInteger(obj.schemaVersion) || obj.schemaVersion < 1) return fail('إصدار هيكل البيانات في الملف غير صالح.');
  if (obj.schemaVersion > SCHEMA_VERSION) {
    return fail(`هذه النسخة من إصدار أحدث (${obj.schemaVersion}) من إصدار هذا التطبيق (${SCHEMA_VERSION}). حدّث التطبيق ثم أعد المحاولة.`);
  }
  if (!obj.data || typeof obj.data !== 'object') return fail('الملف لا يحتوي على بيانات.');
  if (typeof obj.checksum !== 'string') return fail('الملف بلا بصمة تحقق، لا يمكن التأكد من سلامته.');
  const actual = await checksumOf(obj.data);
  if (actual !== obj.checksum) return fail('فشل التحقق من سلامة الملف: البصمة لا تطابق المحتوى. الملف تالف أو عُدّل بعد تصديره.');

  const migrated = migrate(obj.data, obj.schemaVersion);
  const data = normalizeData(migrated);
  const errors = validateData(data);
  if (errors.length) return { ok: false, errors: errors.slice(0, 12).concat(errors.length > 12 ? [`… و${errors.length - 12} أخطاء أخرى`] : []) };
  return {
    ok: true,
    data,
    meta: { createdAt: obj.createdAt, schemaVersion: obj.schemaVersion, appVersion: obj.appVersion, migratedFrom: obj.schemaVersion < SCHEMA_VERSION ? obj.schemaVersion : null },
    localSettings: obj.localSettings && typeof obj.localSettings === 'object' ? obj.localSettings : {},
    summary: summarize(data),
  };
}

/* --------------------------------------------------------------------------
   الاستبدال والدمج
   -------------------------------------------------------------------------- */

/** يجهّز بيانات الاستبدال: نفس السجلات + إعدادات النظام بإصدار الهيكل الحالي */
export function prepareReplace(data) {
  const settings = data.settings.filter((s) => s.key !== 'schemaVersion');
  settings.push({ key: 'schemaVersion', value: SCHEMA_VERSION });
  if (!settings.some((s) => s.key === 'createdAt')) settings.push({ key: 'createdAt', value: Date.now() });
  return { ...data, settings };
}

const sameRec = (a, b, store) => {
  const f = FIELDS[store].filter((x) => x !== 'updatedAt');
  return f.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
};

/**
 * خطة الدمج: يضيف فقط السجلات التي معرّفها غير موجود محليًا، ولا يعدّل أي سجل محلي.
 * التصنيفات (النوع+الاسم) والمراحل (الاسم) المتطابقة تُربط بالمحلية بدل تكرارها.
 */
export function planMerge(localRaw, incoming) {
  const local = normalizeData(localRaw);
  const adds = Object.fromEntries(BACKUP_STORES.map((s) => [s, []]));
  const stats = { added: {}, skipped: 0, conflicts: 0, mappedCategories: 0, mappedPhases: 0, conflictExamples: [] };

  const noteConflict = (store, rec) => { stats.conflicts += 1; if (stats.conflictExamples.length < 5) stats.conflictExamples.push(`${store}: ${rec.id}`); };

  // التصنيفات
  const catMap = new Map(); // incoming id → local/final id
  const localCatById = new Map(local.categories.map((c) => [c.id, c]));
  const catByKey = new Map(local.categories.map((c) => [`${c.kind}|${c.name}`, c.id]));
  for (const c of incoming.categories) {
    if (localCatById.has(c.id)) { catMap.set(c.id, c.id); stats.skipped += 1; if (!sameRec(c, localCatById.get(c.id), 'categories')) noteConflict('categories', c); continue; }
    const same = catByKey.get(`${c.kind}|${c.name}`);
    if (same) { catMap.set(c.id, same); stats.mappedCategories += 1; continue; }
    catMap.set(c.id, c.id); adds.categories.push(c); catByKey.set(`${c.kind}|${c.name}`, c.id);
  }
  // المراحل
  const phaseMap = new Map();
  const localPhaseById = new Map(local.apartmentPhases.map((p) => [p.id, p]));
  const phaseByName = new Map(local.apartmentPhases.map((p) => [p.name, p.id]));
  const maxOrder = local.apartmentPhases.reduce((m, p) => Math.max(m, p.order ?? 0), -1);
  let nextOrder = maxOrder + 1;
  for (const p of incoming.apartmentPhases) {
    if (localPhaseById.has(p.id)) { phaseMap.set(p.id, p.id); stats.skipped += 1; if (!sameRec(p, localPhaseById.get(p.id), 'apartmentPhases')) noteConflict('apartmentPhases', p); continue; }
    const same = phaseByName.get(p.name);
    if (same) { phaseMap.set(p.id, same); stats.mappedPhases += 1; continue; }
    phaseMap.set(p.id, p.id); adds.apartmentPhases.push({ ...p, order: nextOrder++ }); phaseByName.set(p.name, p.id);
  }
  // حسابات وأهداف وعمليات وفواتير: بالمعرّف فقط
  const addById = (store, remap) => {
    const localById = new Map(local[store].map((r) => [r.id, r]));
    for (const r of incoming[store]) {
      const mine = localById.get(r.id);
      if (mine) { stats.skipped += 1; if (!sameRec(r, mine, store)) noteConflict(store, r); continue; }
      adds[store].push(remap ? remap(r) : r);
    }
  };
  addById('accounts');
  addById('savingsGoals');
  addById('transactions', (t) => {
    const r = { ...t };
    if (r.categoryId !== undefined) r.categoryId = catMap.get(r.categoryId) ?? r.categoryId;
    if (r.phaseId !== undefined) r.phaseId = phaseMap.get(r.phaseId) ?? r.phaseId;
    return r;
  });
  const addedTx = new Set(adds.transactions.map((t) => t.id));
  adds.invoices = incoming.invoices.filter((i) => addedTx.has(i.id));

  for (const s of BACKUP_STORES) stats.added[s] = adds[s].length;
  stats.addedTotal = BACKUP_STORES.reduce((a, s) => a + adds[s].length, 0);

  const merged = {};
  for (const s of BACKUP_STORES) merged[s] = s === 'settings' ? local.settings : [...local[s], ...adds[s]];
  const errors = validateData(merged);
  return { adds, stats, errors, merged };
}
