/* ==========================================================================
   utils.js — أدوات مشتركة بلا اعتماد على أي قسم آخر
   ========================================================================== */

export const CURRENCY_LABEL = 'ج.م';

/** تحديد عنصر واحد / عدة عناصر */
export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

/** تهريب النص قبل إدراجه داخل HTML (حماية من حقن الشيفرة في الأوصاف والملاحظات) */
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

/** وصول آمن إلى LocalStorage (قد يُمنع في الوضع الخاص أو عند امتلاء المساحة) */
export const safeStorage = {
  get(key, fallback = null) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch (_) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (_) { return false; }
  },
};

/* --------------------------------------------------------------------------
   المبالغ المالية
   قرار تقني يؤثر على سلامة البيانات: تُخزَّن كل المبالغ كأعداد صحيحة بوحدة
   القرش (مثلاً 125.50 ج.م = 12550) لتجنب أخطاء الفاصلة العشرية في JavaScript.
   لا يُستخدم الجمع على أعداد عشرية في أي مكان.
   -------------------------------------------------------------------------- */

const groupFmt = new Intl.NumberFormat('en-US', { useGrouping: true, maximumFractionDigits: 0 });

/** يحوّل مبلغًا بالقروش إلى نص مثل: 1,250.50 */
export function formatAmount(minor) {
  const n = Math.trunc(Number(minor) || 0);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const whole = Math.trunc(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${groupFmt.format(whole)}.${frac}`;
}

/** مبلغ كعنصر HTML: الرقم معزول اتجاهيًا + رمز العملة */
export function moneyHTML(minor, { signed = false } = {}) {
  const n = Math.trunc(Number(minor) || 0);
  const plus = signed && n > 0 ? '+' : '';
  return `<span class="num">${plus}${formatAmount(n)}</span><span class="cur">${CURRENCY_LABEL}</span>`;
}

/** يحوّل نص المستخدم (يقبل الأرقام العربية والفاصلة العربية) إلى قروش، أو null إن كان غير صالح */
export function parseAmountToMinor(input) {
  if (input === null || input === undefined) return null;
  const normalized = String(input)
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[٫,،]/g, '.')
    .replace(/\s/g, '');
  if (!/^\d+(\.\d{0,2})?$/.test(normalized)) return null;
  const [whole, frac = ''] = normalized.split('.');
  return parseInt(whole, 10) * 100 + parseInt(frac.padEnd(2, '0') || '0', 10);
}

/* --------------------------------------------------------------------------
   التواريخ
   -------------------------------------------------------------------------- */

export function formatLongDate(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    }).format(date);
  } catch (_) {
    return date.toLocaleDateString();
  }
}

/* --------------------------------------------------------------------------
   مكوّنات واجهة صغيرة مشتركة
   -------------------------------------------------------------------------- */

export function icon(name) {
  return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

/** حالة فارغة داخل لوحة */
export function emptyState({ iconName = 'list', title, text = '', phase = '', planned = [], page = false }) {
  const items = planned.length
    ? `<ul class="planned">${planned.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`
    : '';
  return `
    <div class="empty${page ? ' is-page' : ''}">
      <span class="empty-icon">${icon(iconName)}</span>
      <p class="empty-title">${esc(title)}</p>
      ${text ? `<p class="empty-text">${esc(text)}</p>` : ''}
      ${items}
      ${phase ? `<span class="empty-phase">${esc(phase)}</span>` : ''}
    </div>`;
}

/** هيكل صفحة قسم لم يُنفَّذ بعد: وصف + لوحة بحالة فارغة صريحة */
export function pendingPage({ description, iconName, title, planned, phase }) {
  return `
    <p class="page-sub">${esc(description)}</p>
    <section class="panel" aria-label="${esc(title)}">
      ${emptyState({ iconName, title, text: 'لم يُفعَّل هذا القسم بعد.', planned, phase, page: true })}
    </section>`;
}

/* --------------------------------------------------------------------------
   إضافات المرحلة 3: تواريخ ومبالغ للنماذج
   -------------------------------------------------------------------------- */

export const ACCOUNT_TYPE_LABELS = {
  cash: 'كاش', bank: 'حساب بنكي', wallet: 'محفظة إلكترونية', savings: 'مدخرات', other: 'أخرى',
};

/** يحوّل الأرقام العربية-الهندية إلى لاتينية (للبحث) */
export const normalizeDigits = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

/** تاريخ اليوم المحلي بصيغة YYYY-MM-DD (وليس UTC، حتى لا يتغير اليوم قرب منتصف الليل) */
export function todayISO(d = new Date()) {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** بداية ونهاية الشهر (YYYY-MM-DD) للتاريخ المعطى مع إزاحة بالأشهر */
export function monthBounds(d = new Date(), offset = 0) {
  const first = new Date(d.getFullYear(), d.getMonth() + offset, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  return { from: todayISO(first), to: todayISO(last) };
}

export function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', year: 'numeric' })
    .format(new Date(y, m - 1, d));
}

export function monthLabel(key) {
  const [y, m] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1));
}

/** قروش → نص مناسب لحقل الإدخال (بدون فواصل آلاف): 12550 → "125.5" */
export function minorToInput(minor) {
  const n = Math.abs(Math.trunc(minor));
  const whole = Math.trunc(n / 100);
  const frac = String(n % 100).padStart(2, '0').replace(/0$/, '');
  return `${minor < 0 ? '-' : ''}${whole}${frac ? '.' + frac : ''}`;
}

export const EXPENSE_KIND_LABELS = {
  materials: 'خامات', labor: 'صنايعي', transport: 'نقل', equipment: 'معدات', other: 'أخرى',
};
