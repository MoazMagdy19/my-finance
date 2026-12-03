/* ==========================================================================
   database.js — طبقة IndexedDB (المرحلة 2)

   القرارات التقنية المتعلقة بسلامة البيانات:
   1. المبالغ أعداد صحيحة بالقروش (لا كسور عشرية).
   2. الرصيد لا يُخزَّن أبدًا؛ يُحسب من الرصيد الافتتاحي + العمليات.
   3. العمليات كلها في مخزن واحد (transactions) بنوع: income | expense | transfer.
      - مصروف الشقة = عملية expense بها phaseId  → تُحتسب مرة واحدة فقط.
      - التحويل بين الحسابات وإيداع/سحب المدخرات = transfer → لا دخل ولا مصروف.
   4. الحساب الذي له عمليات لا يُحذف، بل يُوقَف (active = false).
   5. كل التحقق يتم هنا، وكل كتابة مرتبطة تتم داخل معاملة IndexedDB واحدة.
   6. المعرفات UUID تُنشأ عند الإضافة ولا تتغير (مهمة لاستيراد/دمج النسخ لاحقًا).
   ========================================================================== */

export const DB_NAME = 'my-finance';
export const DB_VERSION = 2;          // يزيد عند تغيير الهيكل
export const SCHEMA_VERSION = 2;      // يُكتب في النسخ الاحتياطية

export const STORES = {
  accounts: 'accounts',
  categories: 'categories',
  transactions: 'transactions',
  phases: 'apartmentPhases',
  goals: 'savingsGoals',
  settings: 'settings',
  invoices: 'invoices',   // صور فواتير الشقة (مفتاحها = معرّف العملية)
};

export const TX_TYPES = ['income', 'expense', 'transfer'];
export const ACCOUNT_TYPES = ['cash', 'bank', 'wallet', 'savings', 'other'];
export const EXPENSE_KINDS = ['materials', 'labor', 'transport', 'equipment', 'other'];

export const DEFAULT_INCOME_CATEGORIES = ['التدريس', 'الكورسات', 'المشاريع البرمجية', 'العمل الإضافي', 'مصادر أخرى'];
export const DEFAULT_EXPENSE_CATEGORIES = [
  'مصروفات شخصية', 'الطعام والمشروبات', 'المواصلات', 'الملابس', 'التعليم والتطوير',
  'الفواتير', 'الترفيه', 'مصروفات العمل', 'مصروفات الشقة', 'أخرى',
];
/** تصنيف مصروفات الشقة: يُستخدم تلقائيًا من قسم الشقة ويُخفى من نموذج المصروف اليدوي */
export const APARTMENT_CATEGORY_NAME = 'مصروفات الشقة';
export const DEFAULT_PHASES = [
  'السباكة', 'الكهرباء', 'المحارة', 'الأرضيات والسيراميك', 'الدهانات', 'النجارة والأبواب',
  'الألوميتال', 'الحمام', 'المطبخ', 'الإضاءة', 'الأثاث', 'مصروفات متنوعة',
];

/** خطأ يحمل رسالة عربية مناسبة للعرض للمستخدم */
export class DbError extends Error {
  constructor(message, code = 'DB_ERROR', cause = null) {
    super(message);
    this.name = 'DbError';
    this.code = code;
    this.cause = cause;
  }
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10));
const now = () => Date.now();

/* --------------------------------------------------------------------------
   فتح القاعدة وإنشاء المخازن
   -------------------------------------------------------------------------- */

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new DbError('هذا المتصفح لا يدعم التخزين المحلي (IndexedDB). جرّب متصفحًا حديثًا أو أغلق الوضع الخاص.', 'UNSUPPORTED'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = req.result;
      const tx = req.transaction;
      if (event.oldVersion < 1) createV1(db, tx);
      if (event.oldVersion < 2) createV2(db);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => reject(toDbError(req.error, 'تعذّر فتح قاعدة البيانات.'));
    req.onblocked = () => reject(new DbError('قاعدة البيانات مفتوحة في تبويب آخر بإصدار قديم. أغلق باقي التبويبات وأعد التحميل.', 'BLOCKED'));
  }).catch((e) => { dbPromise = null; throw e; });
  return dbPromise;
}

function createV1(db, tx) {
  const accounts = db.createObjectStore(STORES.accounts, { keyPath: 'id' });
  accounts.createIndex('type', 'type');

  const cats = db.createObjectStore(STORES.categories, { keyPath: 'id' });
  cats.createIndex('kind', 'kind');

  const txs = db.createObjectStore(STORES.transactions, { keyPath: 'id' });
  txs.createIndex('date', 'date');
  txs.createIndex('type', 'type');
  txs.createIndex('accountId', 'accountId');
  txs.createIndex('toAccountId', 'toAccountId');
  txs.createIndex('categoryId', 'categoryId');
  txs.createIndex('phaseId', 'phaseId');
  txs.createIndex('goalId', 'goalId');

  db.createObjectStore(STORES.phases, { keyPath: 'id' }).createIndex('order', 'order');
  db.createObjectStore(STORES.goals, { keyPath: 'id' });
  const settings = db.createObjectStore(STORES.settings, { keyPath: 'key' });

  // بيانات افتراضية (ليست بيانات وهمية: تصنيفات ومراحل مطلوبة في المواصفات)
  const t = now();
  DEFAULT_INCOME_CATEGORIES.forEach((name) =>
    cats.add({ id: uid(), kind: 'income', name, isDefault: true, createdAt: t }));
  DEFAULT_EXPENSE_CATEGORIES.forEach((name) =>
    cats.add({ id: uid(), kind: 'expense', name, isDefault: true, createdAt: t }));
  DEFAULT_PHASES.forEach((name, i) =>
    tx.objectStore(STORES.phases).add({ id: uid(), name, budget: 0, order: i, createdAt: t }));
  settings.put({ key: 'schemaVersion', value: SCHEMA_VERSION });
  settings.put({ key: 'createdAt', value: t });
  settings.put({ key: 'apartment', value: { name: 'تجهيز الشقة', area: null, totalBudget: 0 } });
}

/** الإصدار 2: مخزن الفواتير. لا يمس أي بيانات موجودة. */
function createV2(db) {
  if (!db.objectStoreNames.contains(STORES.invoices)) db.createObjectStore(STORES.invoices, { keyPath: 'id' });
}

function toDbError(err, fallback) {
  if (err instanceof DbError) return err;
  const name = err && err.name;
  if (name === 'QuotaExceededError') return new DbError('مساحة التخزين على الجهاز ممتلئة. احذف بعض البيانات أو أنشئ نسخة احتياطية.', 'QUOTA', err);
  if (name === 'ConstraintError') return new DbError('تعذّر الحفظ: يوجد سجل مكرر بنفس المعرّف.', 'CONSTRAINT', err);
  if (name === 'InvalidStateError' || name === 'SecurityError') return new DbError('التخزين المحلي غير متاح (قد يكون الوضع الخاص مفعّلًا).', 'UNAVAILABLE', err);
  return new DbError(fallback || 'حدث خطأ في التخزين المحلي.', 'DB_ERROR', err);
}

/* --------------------------------------------------------------------------
   معاملة عامة: تنفّذ دالة داخل معاملة واحدة، وتتراجع كليًا عند أي خطأ
   -------------------------------------------------------------------------- */

export async function withTx(storeNames, mode, work) {
  const db = await openDB();
  const names = Array.isArray(storeNames) ? storeNames : [storeNames];
  return new Promise((resolve, reject) => {
    let result;
    let tx;
    try { tx = db.transaction(names, mode); } catch (e) { reject(toDbError(e)); return; }
    const stores = Object.fromEntries(names.map((n) => [n, tx.objectStore(n)]));
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(toDbError(tx.error, 'أُلغيت العملية ولم يُحفظ أي تغيير.'));
    tx.onerror = () => { /* يُعالج في onabort */ };
    Promise.resolve()
      .then(() => work(stores, tx))
      .then((r) => { result = r; })
      .catch((e) => { try { tx.abort(); } catch (_) {} reject(e instanceof DbError ? e : toDbError(e)); });
  });
}

const req = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

/* --------------------------------------------------------------------------
   قراءات عامة
   -------------------------------------------------------------------------- */

export const getAll = (store) => withTx(store, 'readonly', (s) => req(s[store].getAll()));
export const getById = (store, id) => withTx(store, 'readonly', (s) => req(s[store].get(id)));
export const getByIndex = (store, index, value) =>
  withTx(store, 'readonly', (s) => req(s[store].index(index).getAll(value)));

export async function getSetting(key, fallback = null) {
  const row = await getById(STORES.settings, key);
  return row ? row.value : fallback;
}
export const setSetting = (key, value) =>
  withTx(STORES.settings, 'readwrite', (s) => req(s.settings.put({ key, value })));

/* --------------------------------------------------------------------------
   التحقق من المدخلات
   -------------------------------------------------------------------------- */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(str) {
  if (!DATE_RE.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const isMinor = (n) => Number.isSafeInteger(n);
const text = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const req_ = (cond, msg) => { if (!cond) throw new DbError(msg, 'VALIDATION'); };

/* --------------------------------------------------------------------------
   الحسابات
   -------------------------------------------------------------------------- */

function cleanAccount(input, existing) {
  const name = text(input.name, 80);
  req_(name, 'اسم الحساب مطلوب.');
  req_(ACCOUNT_TYPES.includes(input.type), 'نوع الحساب غير صالح.');
  req_(isMinor(input.openingBalance), 'الرصيد الافتتاحي غير صالح.');
  return {
    id: existing ? existing.id : uid(),
    name,
    type: input.type,
    openingBalance: input.openingBalance, // قد يكون سالبًا (حساب مدين) لكنه عدد صحيح بالقروش
    active: input.active === undefined ? (existing ? existing.active : true) : !!input.active,
    createdAt: existing ? existing.createdAt : now(),
    updatedAt: now(),
  };
}

export const accountsDb = {
  list: () => getAll(STORES.accounts),
  get: (id) => getById(STORES.accounts, id),

  add: (input) => withTx(STORES.accounts, 'readwrite', async (s) => {
    const rec = cleanAccount(input, null);
    await req(s.accounts.add(rec));
    return rec;
  }),

  update: (id, input) => withTx([STORES.accounts, STORES.goals], 'readwrite', async (s) => {
    const existing = await req(s.accounts.get(id));
    req_(existing, 'الحساب غير موجود.');
    const rec = cleanAccount({ ...existing, ...input }, existing);
    if (existing.type === 'savings' && rec.type !== 'savings') {
      const used = (await req(s.savingsGoals.getAll())).some((g) => g.savingsAccountId === id);
      req_(!used, 'لا يمكن تغيير نوع حساب مربوط بهدف ادخار.');
    }
    await req(s.accounts.put(rec));
    return rec;
  }),

  setActive: (id, active) => accountsDb.update(id, { active }),

  /** الحذف مسموح فقط لحساب لا توجد عليه أي عملية؛ وإلا يُوقَف */
  remove: (id) => withTx([STORES.accounts, STORES.transactions, STORES.goals], 'readwrite', async (s) => {
    const used = (await req(s.transactions.index('accountId').count(id)))
      + (await req(s.transactions.index('toAccountId').count(id)));
    req_(used === 0, 'لا يمكن حذف حساب عليه عمليات. يمكنك إيقاف استخدامه بدلًا من ذلك.');
    const hasGoal = (await req(s.savingsGoals.getAll())).some((g) => g.savingsAccountId === id);
    req_(!hasGoal, 'لا يمكن حذف حساب مربوط بهدف ادخار.');
    await req(s.accounts.delete(id));
  }),

  /** الرصيد الحالي = الافتتاحي + الدخل − المصروف ± التحويلات (يُحسب دائمًا ولا يُخزَّن) */
  async balance(id) {
    return withTx([STORES.accounts, STORES.transactions], 'readonly', async (s) => {
      const acc = await req(s.accounts.get(id));
      req_(acc, 'الحساب غير موجود.');
      const out = await req(s.transactions.index('accountId').getAll(id));
      const inn = await req(s.transactions.index('toAccountId').getAll(id));
      let bal = acc.openingBalance;
      for (const t of out) bal += t.type === 'income' ? t.amount : -t.amount; // transfer/expense خروج
      for (const t of inn) bal += t.amount;                                   // transfer دخول
      return bal;
    });
  },
};

/* --------------------------------------------------------------------------
   التصنيفات
   -------------------------------------------------------------------------- */

export const categoriesDb = {
  list: (kind) => (kind ? getByIndex(STORES.categories, 'kind', kind) : getAll(STORES.categories)),

  add: ({ kind, name }) => withTx(STORES.categories, 'readwrite', async (s) => {
    req_(kind === 'income' || kind === 'expense', 'نوع التصنيف غير صالح.');
    const n = text(name, 60);
    req_(n, 'اسم التصنيف مطلوب.');
    const same = (await req(s.categories.index('kind').getAll(kind))).some((c) => c.name === n);
    req_(!same, 'هذا التصنيف موجود بالفعل.');
    const rec = { id: uid(), kind, name: n, isDefault: false, createdAt: now() };
    await req(s.categories.add(rec));
    return rec;
  }),

  rename: (id, name) => withTx(STORES.categories, 'readwrite', async (s) => {
    const rec = await req(s.categories.get(id));
    req_(rec, 'التصنيف غير موجود.');
    const n = text(name, 60);
    req_(n, 'اسم التصنيف مطلوب.');
    rec.name = n;
    await req(s.categories.put(rec));
    return rec;
  }),

  remove: (id) => withTx([STORES.categories, STORES.transactions], 'readwrite', async (s) => {
    const used = await req(s.transactions.index('categoryId').count(id));
    req_(used === 0, 'لا يمكن حذف تصنيف مستخدم في عمليات مسجلة.');
    await req(s.categories.delete(id));
  }),
};

/* --------------------------------------------------------------------------
   العمليات (دخل / مصروف / تحويل)
   -------------------------------------------------------------------------- */

/** رصيد الهدف الحالي = المبلغ الابتدائي + الإيداعات − السحوبات (مع استثناء عملية اختيارية) */
async function goalCurrent(s, goal, excludeId = null) {
  const rows = await req(s.transactions.index('goalId').getAll(goal.id));
  let cur = goal.initialAmount;
  for (const t of rows) {
    if (t.id === excludeId) continue;
    cur += t.toAccountId === goal.savingsAccountId ? t.amount : -t.amount;
  }
  return cur;
}

async function cleanTransaction(s, input, existing) {
  req_(TX_TYPES.includes(input.type), 'نوع العملية غير صالح.');
  req_(isMinor(input.amount) && input.amount > 0, 'المبلغ يجب أن يكون أكبر من صفر.');
  req_(isValidDate(input.date), 'التاريخ غير صالح.');

  const acc = await req(s.accounts.get(input.accountId));
  req_(acc, 'الحساب غير موجود.');
  req_(acc.active || (existing && existing.accountId === acc.id), 'هذا الحساب موقوف عن الاستخدام.');

  const rec = {
    id: existing ? existing.id : uid(),
    type: input.type,
    amount: input.amount,
    date: input.date,
    accountId: input.accountId,
    method: text(input.method, 60),
    description: text(input.description, 300),
    notes: text(input.notes, 1000),
    createdAt: existing ? existing.createdAt : now(),
    updatedAt: now(),
  };

  if (input.type === 'transfer') {
    req_(input.toAccountId, 'اختر الحساب المحوَّل إليه.');
    req_(input.toAccountId !== input.accountId, 'لا يمكن التحويل إلى نفس الحساب.');
    const to = await req(s.accounts.get(input.toAccountId));
    req_(to, 'الحساب المحوَّل إليه غير موجود.');
    req_(to.active || (existing && existing.toAccountId === to.id), 'الحساب المحوَّل إليه موقوف.');
    rec.toAccountId = input.toAccountId;
    if (input.goalId) {
      const goal = await req(s.savingsGoals.get(input.goalId));
      req_(goal, 'هدف الادخار غير موجود.');
      req_(input.accountId === goal.savingsAccountId || input.toAccountId === goal.savingsAccountId,
        'التحويل المرتبط بهدف يجب أن يكون من حساب مدخرات الهدف أو إليه.');
      const isDeposit = input.toAccountId === goal.savingsAccountId;
      const base = await goalCurrent(s, goal, existing && existing.id);
      req_(base + (isDeposit ? input.amount : -input.amount) >= 0,
        isDeposit ? 'لا يمكن تقليل هذا الإيداع لأن سحوبات لاحقة تعتمد عليه.' : 'المبلغ المسحوب أكبر من رصيد الهدف الحالي.');
      rec.goalId = input.goalId;
    }
    return rec;
  }

  const cat = await req(s.categories.get(input.categoryId));
  req_(cat && cat.kind === input.type, 'التصنيف غير صالح لهذا النوع من العمليات.');
  rec.categoryId = input.categoryId;

  if (input.type === 'income') {
    rec.source = text(input.source, 120);
    req_(rec.source, 'مصدر الدخل مطلوب.');
  } else if (input.phaseId) {
    // مصروف شقة: سجل واحد فقط يُحتسب في المصروفات العامة وفي مرحلته
    req_(await req(s.apartmentPhases.get(input.phaseId)), 'مرحلة التشطيب غير موجودة.');
    req_(EXPENSE_KINDS.includes(input.expenseKind), 'نوع مصروف الشقة غير صالح.');
    rec.phaseId = input.phaseId;
    rec.expenseKind = input.expenseKind;
    rec.vendor = text(input.vendor, 120);
  }
  return rec;
}

const TX_STORES = [STORES.transactions, STORES.accounts, STORES.categories, STORES.phases, STORES.goals, STORES.invoices];
const MAX_INVOICE_CHARS = 1_500_000; // ~1.1MB بعد الضغط، حد أمان

function checkInvoice(data) {
  req_(typeof data === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(data), 'صيغة صورة الفاتورة غير مدعومة.');
  req_(data.length <= MAX_INVOICE_CHARS, 'صورة الفاتورة كبيرة جدًا.');
}

/**
 * يحفظ/يحذف صورة الفاتورة مع العملية في نفس المعاملة.
 * invoice: undefined = بلا تغيير، null = حذف، نص data: = استبدال/إضافة.
 */
async function applyInvoice(s, rec, invoice) {
  if (invoice === undefined) return;
  if (invoice === null || !rec.phaseId) {
    await req(s.invoices.delete(rec.id));
    rec.hasInvoice = false;
    return;
  }
  checkInvoice(invoice);
  await req(s.invoices.put({ id: rec.id, data: invoice, createdAt: now() }));
  rec.hasInvoice = true;
}

export const transactionsDb = {
  list: () => getAll(STORES.transactions),
  get: (id) => getById(STORES.transactions, id),
  byType: (type) => getByIndex(STORES.transactions, 'type', type),
  byPhase: (phaseId) => getByIndex(STORES.transactions, 'phaseId', phaseId),
  byAccount: (accountId) => getByIndex(STORES.transactions, 'accountId', accountId),
  byDateRange: (from, to) => withTx(STORES.transactions, 'readonly',
    (s) => req(s.transactions.index('date').getAll(IDBKeyRange.bound(from, to)))),
  getInvoice: async (id) => {
    const row = await getById(STORES.invoices, id);
    return row ? row.data : null;
  },

  add: (input) => withTx(TX_STORES, 'readwrite', async (s) => {
    const rec = await cleanTransaction(s, input, null);
    rec.hasInvoice = false;
    await applyInvoice(s, rec, input.invoice);
    await req(s.transactions.add(rec));
    return rec;
  }),

  update: (id, input) => withTx(TX_STORES, 'readwrite', async (s) => {
    const existing = await req(s.transactions.get(id));
    req_(existing, 'العملية غير موجودة.');
    const rec = await cleanTransaction(s, { ...input, type: existing.type }, existing);
    rec.hasInvoice = !!existing.hasInvoice && !!rec.phaseId;
    await applyInvoice(s, rec, input.invoice);
    await req(s.transactions.put(rec));
    return rec;
  }),

  /** الحذف يزيل صورة الفاتورة معه في نفس المعاملة */
  remove: (id) => withTx([STORES.transactions, STORES.invoices, STORES.goals], 'readwrite', async (s) => {
    const tx = await req(s.transactions.get(id));
    if (tx && tx.goalId) {
      const goal = await req(s.savingsGoals.get(tx.goalId));
      if (goal && tx.toAccountId === goal.savingsAccountId) {
        req_(await goalCurrent(s, goal, id) >= 0, 'لا يمكن حذف هذا الإيداع لأن سحوبات لاحقة تعتمد عليه.');
      }
    }
    await req(s.invoices.delete(id));
    await req(s.transactions.delete(id));
  }),
};

/* --------------------------------------------------------------------------
   مراحل الشقة
   -------------------------------------------------------------------------- */

export const phasesDb = {
  list: async () => (await getAll(STORES.phases)).sort((a, b) => a.order - b.order),

  add: ({ name, budget = 0 }) => withTx(STORES.phases, 'readwrite', async (s) => {
    const n = text(name, 80);
    req_(n, 'اسم المرحلة مطلوب.');
    req_(isMinor(budget) && budget >= 0, 'الميزانية غير صالحة.');
    const all = await req(s.apartmentPhases.getAll());
    const rec = { id: uid(), name: n, budget, order: all.length ? Math.max(...all.map((p) => p.order)) + 1 : 0, createdAt: now() };
    await req(s.apartmentPhases.add(rec));
    return rec;
  }),

  update: (id, { name, budget }) => withTx(STORES.phases, 'readwrite', async (s) => {
    const rec = await req(s.apartmentPhases.get(id));
    req_(rec, 'المرحلة غير موجودة.');
    if (name !== undefined) { rec.name = text(name, 80); req_(rec.name, 'اسم المرحلة مطلوب.'); }
    if (budget !== undefined) { req_(isMinor(budget) && budget >= 0, 'الميزانية غير صالحة.'); rec.budget = budget; }
    await req(s.apartmentPhases.put(rec));
    return rec;
  }),

  remove: (id) => withTx([STORES.phases, STORES.transactions], 'readwrite', async (s) => {
    const used = await req(s.transactions.index('phaseId').count(id));
    req_(used === 0, 'لا يمكن حذف مرحلة عليها مصروفات. احذف مصروفاتها أو انقلها أولًا.');
    await req(s.apartmentPhases.delete(id));
  }),
};

/* --------------------------------------------------------------------------
   أهداف الادخار
   الرصيد الحالي للهدف = المبلغ الابتدائي + إيداعاته − سحوباته (تحويلات مرتبطة بـ goalId)
   -------------------------------------------------------------------------- */

function cleanGoal(input, existing) {
  const name = text(input.name, 80);
  req_(name, 'اسم الهدف مطلوب.');
  req_(isMinor(input.target) && input.target > 0, 'المبلغ المستهدف يجب أن يكون أكبر من صفر.');
  const initialAmount = input.initialAmount === undefined ? (existing ? existing.initialAmount : 0) : input.initialAmount;
  req_(isMinor(initialAmount) && initialAmount >= 0, 'المبلغ الحالي غير صالح.');
  const savingsAccountId = input.savingsAccountId ?? (existing ? existing.savingsAccountId : null);
  req_(savingsAccountId, 'اختر حساب المدخرات الخاص بالهدف.');
  return {
    id: existing ? existing.id : uid(), name, target: input.target, initialAmount, savingsAccountId,
    createdAt: existing ? existing.createdAt : now(), updatedAt: now(),
  };
}

const GOAL_STORES = [STORES.goals, STORES.accounts, STORES.transactions];

export const goalsDb = {
  list: () => getAll(STORES.goals),

  add: (input) => withTx(GOAL_STORES, 'readwrite', async (s) => {
    const rec = cleanGoal(input, null);
    const acc = await req(s.accounts.get(rec.savingsAccountId));
    req_(acc && acc.type === 'savings', 'حساب الهدف يجب أن يكون من نوع «مدخرات».');
    await req(s.savingsGoals.add(rec));
    return rec;
  }),

  update: (id, input) => withTx(GOAL_STORES, 'readwrite', async (s) => {
    const existing = await req(s.savingsGoals.get(id));
    req_(existing, 'الهدف غير موجود.');
    const rec = cleanGoal({ ...existing, ...input }, existing);
    const acc = await req(s.accounts.get(rec.savingsAccountId));
    req_(acc && acc.type === 'savings', 'حساب الهدف يجب أن يكون من نوع «مدخرات».');
    const used = await req(s.transactions.index('goalId').count(id));
    if (rec.savingsAccountId !== existing.savingsAccountId) {
      req_(used === 0, 'لا يمكن تغيير حساب هدف عليه عمليات إيداع أو سحب.');
    }
    req_(await goalCurrent(s, rec) >= 0, 'المبلغ الحالي أقل من السحوبات المسجلة على الهدف.');
    await req(s.savingsGoals.put(rec));
    return rec;
  }),

  remove: (id) => withTx([STORES.goals, STORES.transactions], 'readwrite', async (s) => {
    const used = await req(s.transactions.index('goalId').count(id));
    req_(used === 0, 'لا يمكن حذف هدف عليه عمليات إيداع أو سحب.');
    await req(s.savingsGoals.delete(id));
  }),
};

/* --------------------------------------------------------------------------
   النسخ الاحتياطي: قراءة وكتابة كل المخازن (كل عملية في معاملة واحدة)
   -------------------------------------------------------------------------- */

export const BACKUP_STORES = [
  STORES.accounts, STORES.categories, STORES.transactions, STORES.phases,
  STORES.goals, STORES.settings, STORES.invoices,
];

/** لقطة متسقة من كل البيانات (معاملة قراءة واحدة) */
export const dumpAll = () => withTx(BACKUP_STORES, 'readonly', async (s) => {
  const out = {};
  for (const name of BACKUP_STORES) out[name] = await req(s[name].getAll());
  return out;
});

/** استبدال كامل: مسح كل المخازن ثم كتابة البيانات، في معاملة واحدة. أي فشل = لا تغيير إطلاقًا. */
export const replaceAll = (data) => withTx(BACKUP_STORES, 'readwrite', async (s) => {
  for (const name of BACKUP_STORES) {
    await req(s[name].clear());
    for (const rec of data[name] || []) await req(s[name].put(rec));
  }
});

/** إضافة سجلات جديدة فقط (add وليس put): أي معرّف مكرر يلغي المعاملة كلها */
export const addRecords = (adds) => withTx(BACKUP_STORES, 'readwrite', async (s) => {
  for (const name of BACKUP_STORES) {
    for (const rec of adds[name] || []) await req(s[name].add(rec));
  }
});

/* --------------------------------------------------------------------------
   حالة التخزين
   -------------------------------------------------------------------------- */

/** يطلب من المتصفح عدم حذف البيانات تلقائيًا عند ضيق المساحة (مهم لسفاري) */
export async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch (_) { /* غير مدعوم */ }
  return false;
}

export async function initDatabase() {
  await openDB();
  const persisted = await requestPersistentStorage();
  return { persisted };
}
