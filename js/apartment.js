/* ==========================================================================
   apartment.js — إدارة الشقة (المرحلة 4)
   - بيانات الشقة والميزانية الإجمالية (settings.apartment)
   - مراحل التشطيب: إضافة/تعديل/حذف وميزانية لكل مرحلة
   - مصروفات الشقة: عمليات expense عادية بها phaseId → تُحتسب في المصروفات العامة مرة واحدة
   - الميزانية المخططة لا تُحتسب مصروفًا في أي مكان
   ========================================================================== */

import {
  $, esc, icon, moneyHTML, formatAmount, parseAmountToMinor, minorToInput, todayISO, formatDate,
  emptyState, EXPENSE_KIND_LABELS,
} from './utils.js';
import {
  transactionsDb, accountsDb, categoriesDb, phasesDb, getSetting, setSetting,
  EXPENSE_KINDS, APARTMENT_CATEGORY_NAME, DbError,
} from './database.js';
import { apartmentOverview } from './finance.js';
import { formDialog, confirmDialog, toast, errorMessage } from './ui.js';
import { accountFieldsHTML, wireNewToggles, prepareAccount } from './forms.js';
import { compressImage, showInvoice } from './invoice.js';

const METHODS = ['نقدي', 'بطاقة', 'تحويل بنكي', 'محفظة إلكترونية', 'أخرى'];
const DEFAULT_INFO = { name: 'تجهيز الشقة', area: null, totalBudget: 0 };
const fail = (msg) => { throw new DbError(msg, 'VALIDATION'); };

let host = null;
let alive = () => true;
let data = null;
const state = { openPhase: null };

/* ---------- البيانات ---------- */

async function load() {
  const [info, phases, txs, accounts, categories] = await Promise.all([
    getSetting('apartment', DEFAULT_INFO), phasesDb.list(), transactionsDb.list(),
    accountsDb.list(), categoriesDb.list(),
  ]);
  data = {
    info: { ...DEFAULT_INFO, ...info },
    phases, accounts, categories, txs,
    accById: new Map(accounts.map((a) => [a.id, a])),
    phaseById: new Map(phases.map((p) => [p.id, p])),
  };
  data.ov = apartmentOverview({ info: data.info, phases, transactions: txs });
  data.ov.txs.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
}

/* ---------- العرض ---------- */

function progressClass(pct, over) {
  if (over || pct > 100) return 'over';
  if (pct >= 90) return 'warn';
  return '';
}

function progressHTML(pct, over = false) {
  const w = pct === null ? 0 : Math.min(100, pct);
  return `<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(w)}">
    <div class="progress-fill ${progressClass(pct, over)}" style="width:${w}%"></div></div>`;
}

const pctText = (pct) => (pct === null ? '—' : `<span class="num">${pct}%</span>`);

function expenseRow(t) {
  const phase = data.phaseById.get(t.phaseId);
  const acc = data.accById.get(t.accountId);
  const meta = [formatDate(t.date), phase && phase.name, EXPENSE_KIND_LABELS[t.expenseKind], t.vendor, acc && acc.name, t.method]
    .filter(Boolean).map(esc).join(' · ');
  const title = t.description || t.vendor || EXPENSE_KIND_LABELS[t.expenseKind] || 'مصروف';
  return `
    <li class="tx-row" data-id="${esc(t.id)}">
      <div class="tx-main">
        <p class="tx-title">${esc(title)}</p>
        <p class="tx-meta">${meta}</p>
        ${t.notes ? `<p class="tx-notes">${esc(t.notes)}</p>` : ''}
      </div>
      <div class="tx-side">
        <span class="tx-amount tone-expense"><span class="num">-${formatAmount(t.amount)}</span><span class="cur">ج.م</span></span>
        <span class="tx-actions">
          ${t.hasInvoice ? `<button type="button" class="icon-btn sm" data-act="view-invoice" aria-label="عرض الفاتورة">${icon('image')}</button>` : ''}
          <button type="button" class="icon-btn sm" data-act="edit-expense" aria-label="تعديل">${icon('edit')}</button>
          <button type="button" class="icon-btn sm danger" data-act="delete-expense" aria-label="حذف">${icon('trash')}</button>
        </span>
      </div>
    </li>`;
}

function alertsHTML(ov) {
  const out = [];
  if (ov.overTotal) {
    out.push(`<div class="alert danger" role="alert">${icon('alert')}<p>تجاوزت المصروفات الميزانية الإجمالية للشقة بمقدار ${moneyHTML(ov.paid - ov.totalBudget)}.</p></div>`);
  }
  if (ov.overPhases.length) {
    out.push(`<div class="alert warn" role="alert">${icon('alert')}<div>
      <p><strong>تجاوز ميزانية ${ov.overPhases.length === 1 ? 'مرحلة' : 'مراحل'}:</strong></p>
      <ul class="alert-list">${ov.overPhases.map((r) => `<li>${esc(r.name)} — بزيادة ${moneyHTML(r.overBy)}</li>`).join('')}</ul></div></div>`);
  }
  return out.join('');
}

function phaseHTML(r) {
  const open = state.openPhase === r.id;
  const txs = data.ov.txs.filter((t) => t.phaseId === r.id);
  let badge = '';
  if (r.over) badge = '<span class="badge danger">تجاوز الميزانية</span>';
  else if (r.unbudgeted) badge = '<span class="badge warn">بدون ميزانية مخططة</span>';
  else if (r.budget > 0 && r.pct >= 90) badge = '<span class="badge warn">اقتربت من الحد</span>';

  return `
    <li class="phase" data-phase="${esc(r.id)}">
      <div class="phase-head">
        <h3 class="phase-name">${esc(r.name)} ${badge}</h3>
        <span class="phase-pct">${pctText(r.pct)}</span>
      </div>
      <div class="phase-nums">
        <div><p class="mini-label">الميزانية المخططة</p><p class="mini-value">${moneyHTML(r.budget)}</p></div>
        <div><p class="mini-label">المصروف الفعلي</p><p class="mini-value">${moneyHTML(r.actual)}</p></div>
        <div><p class="mini-label">${r.remaining < 0 ? 'التجاوز' : 'المتبقي'}</p>
          <p class="mini-value ${r.remaining < 0 ? 'tone-expense' : ''}">${moneyHTML(Math.abs(r.remaining))}</p></div>
      </div>
      ${progressHTML(r.pct, r.over)}
      <div class="phase-actions">
        <button type="button" class="btn btn-ghost sm" data-act="toggle-phase" aria-expanded="${open}">
          <span>سجل العمليات (${r.count})</span></button>
        <button type="button" class="btn btn-ghost sm" data-act="add-expense">${icon('plus')}<span>مصروف</span></button>
        <span class="spacer"></span>
        <button type="button" class="icon-btn sm" data-act="edit-phase" aria-label="تعديل المرحلة وميزانيتها">${icon('edit')}</button>
        <button type="button" class="icon-btn sm danger" data-act="delete-phase" aria-label="حذف المرحلة">${icon('trash')}</button>
      </div>
      ${open ? (txs.length
        ? `<ul class="tx-list phase-log">${txs.map(expenseRow).join('')}</ul>`
        : '<p class="phase-empty">لا توجد مصروفات مسجلة لهذه المرحلة.</p>') : ''}
    </li>`;
}

function pageHTML() {
  const { info, ov } = data;
  const area = info.area ? `<span class="num">${info.area}</span> م²` : 'المساحة غير محددة';
  const noBudget = ov.totalBudget === 0;

  return `
    <div class="page-bar">
      <p class="page-sub">تابع ميزانية تجهيز وتشطيب شقتك مرحلة بمرحلة، وكل مصروف هنا يُحتسب في مصروفاتك العامة مرة واحدة.</p>
      <div class="btn-group">
        <button type="button" class="btn btn-ghost" data-act="edit-info">تعديل بيانات الشقة</button>
        <button type="button" class="btn btn-primary" data-act="add-expense">${icon('plus')}<span>إضافة مصروف</span></button>
      </div>
    </div>

    ${alertsHTML(ov)}

    <section class="panel balance" aria-label="ملخص ميزانية الشقة">
      <div class="balance-main">
        <p class="eyebrow">${esc(info.name)}</p>
        <p class="balance-figure">${moneyHTML(ov.paid)}</p>
        <p class="balance-hint">إجمالي ما تم دفعه · ${area}</p>
      </div>
      <div class="balance-stats">
        <div class="stat"><p class="stat-label">الميزانية الإجمالية المتوقعة</p>
          <p class="stat-value">${noBudget ? '<span class="tone-muted">غير محددة</span>' : moneyHTML(ov.totalBudget)}</p></div>
        <div class="stat"><p class="stat-label">${!noBudget && ov.remaining < 0 ? 'تجاوز الميزانية' : 'المتبقي من الميزانية'}</p>
          <p class="stat-value ${noBudget ? 'tone-muted' : ov.remaining < 0 ? 'tone-expense' : 'tone-income'}">${noBudget ? '—' : moneyHTML(Math.abs(ov.remaining))}</p></div>
        <div class="stat"><p class="stat-label">نسبة استهلاك الميزانية</p>
          <p class="stat-value">${pctText(ov.consumptionPct)}</p></div>
      </div>
    </section>

    <section class="panel" aria-labelledby="t-prog" style="margin-bottom:16px">
      <div class="panel-head"><h2 class="panel-title" id="t-prog">تقدم الميزانية</h2></div>
      <div class="panel-body">
        ${noBudget ? '<p class="field-hint" style="margin-bottom:12px">حدّد الميزانية الإجمالية من «تعديل بيانات الشقة» لتظهر نسبة الاستهلاك.</p>' : ''}
        <div class="prog-row"><span>استهلاك الميزانية الإجمالية</span><strong>${pctText(ov.consumptionPct)}</strong></div>
        ${progressHTML(ov.consumptionPct, ov.overTotal)}
        <div class="prog-row" style="margin-top:14px"><span>الإنجاز المالي (المدفوع ضمن ميزانيات المراحل)</span><strong>${pctText(ov.completionPct)}</strong></div>
        ${progressHTML(ov.completionPct)}
        <p class="field-hint" style="margin-top:12px">
          مجموع ميزانيات المراحل: ${moneyHTML(ov.phaseBudgetSum)}
          ${noBudget ? '' : ov.unallocated >= 0
            ? ` · غير موزّع على المراحل: ${moneyHTML(ov.unallocated)}`
            : ` · <span class="tone-expense">ميزانيات المراحل تزيد عن الإجمالية بمقدار ${moneyHTML(-ov.unallocated)}</span>`}
        </p>
      </div>
    </section>

    <div class="grid grid-lower">
      <section class="panel" aria-labelledby="t-phases">
        <div class="panel-head">
          <h2 class="panel-title" id="t-phases">مراحل التشطيب</h2>
          <button type="button" class="btn btn-ghost sm" data-act="add-phase">${icon('plus')}<span>مرحلة</span></button>
        </div>
        <div class="panel-body">
          ${ov.rows.length ? `<ul class="phases">${ov.rows.map(phaseHTML).join('')}</ul>`
            : emptyState({ iconName: 'apartment', title: 'لا توجد مراحل', text: 'أضف مرحلة لتبدأ تسجيل المصروفات.' })}
        </div>
      </section>

      <div class="stack">
        <section class="panel" aria-labelledby="t-kind">
          <div class="panel-head"><h2 class="panel-title" id="t-kind">المصروفات حسب النوع</h2></div>
          <div class="panel-body">
            ${ov.byKind.length ? `<ul class="bars">${ov.byKind.map((k) => `
              <li class="bar-row">
                <div class="bar-line"><span class="bar-label">${esc(EXPENSE_KIND_LABELS[k.kind] || k.kind)}</span><span class="bar-value">${moneyHTML(k.sum)}</span></div>
                <div class="bar-track"><div class="bar-fill expense" style="width:${Math.max(2, Math.round((k.sum / ov.byKind[0].sum) * 100))}%"></div></div>
              </li>`).join('')}</ul>`
              : emptyState({ iconName: 'list', title: 'لا توجد مصروفات بعد', text: 'خامات، صنايعي، نقل، معدات…' })}
          </div>
        </section>
        <section class="panel" aria-labelledby="t-latest">
          <div class="panel-head"><h2 class="panel-title" id="t-latest">آخر مصروفات الشقة</h2></div>
          <div class="panel-body">
            ${ov.txs.length ? `<ul class="tx-list">${ov.txs.slice(0, 6).map(expenseRow).join('')}</ul>`
              : emptyState({ iconName: 'list', title: 'لا توجد مصروفات', text: 'سجّل أول مصروف للشقة.' })}
          </div>
        </section>
      </div>
    </div>`;
}

function draw() { host.innerHTML = pageHTML(); }

async function refresh() {
  await load();
  if (!alive()) return;
  draw();
}

/* ---------- النماذج ---------- */

async function openInfoForm() {
  const i = data.info;
  const saved = await formDialog({
    title: 'بيانات الشقة',
    bodyHTML: `
      <label class="field"><span class="field-label">اسم المشروع *</span>
        <input class="input" name="name" maxlength="80" value="${esc(i.name)}"></label>
      <div class="field-row">
        <label class="field"><span class="field-label">المساحة (م²)</span>
          <input class="input" name="area" inputmode="decimal" autocomplete="off" value="${i.area ?? ''}"></label>
        <label class="field"><span class="field-label">الميزانية الإجمالية المتوقعة (ج.م)</span>
          <input class="input" name="totalBudget" inputmode="decimal" autocomplete="off" value="${i.totalBudget ? minorToInput(i.totalBudget) : ''}"></label>
      </div>`,
    onSubmit: async (form) => {
      const f = new FormData(form);
      const name = String(f.get('name') || '').trim();
      if (!name) fail('اسم المشروع مطلوب.');
      let area = null;
      const rawArea = String(f.get('area') || '').trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٫،,]/g, '.');
      if (rawArea) {
        area = Number(rawArea);
        if (!Number.isFinite(area) || area <= 0 || area > 100000) fail('المساحة غير صالحة.');
      }
      const raw = String(f.get('totalBudget') || '').trim();
      const totalBudget = raw ? parseAmountToMinor(raw) : 0;
      if (totalBudget === null) fail('الميزانية الإجمالية غير صالحة.');
      await setSetting('apartment', { name, area, totalBudget });
    },
  });
  if (saved) { toast('تم حفظ بيانات الشقة'); await refresh(); }
}

async function openPhaseForm(phase = null) {
  const saved = await formDialog({
    title: phase ? 'تعديل المرحلة' : 'إضافة مرحلة',
    bodyHTML: `
      <label class="field"><span class="field-label">اسم المرحلة *</span>
        <input class="input" name="name" maxlength="80" value="${esc(phase ? phase.name : '')}"></label>
      <label class="field"><span class="field-label">الميزانية المخططة (ج.م)</span>
        <input class="input" name="budget" inputmode="decimal" autocomplete="off" placeholder="0" value="${phase && phase.budget ? minorToInput(phase.budget) : ''}"></label>
      <p class="field-hint">الميزانية المخططة تقدير للمتابعة فقط، ولا تُحتسب مصروفًا.</p>`,
    onSubmit: async (form) => {
      const f = new FormData(form);
      const raw = String(f.get('budget') || '').trim();
      const budget = raw ? parseAmountToMinor(raw) : 0;
      if (budget === null) fail('الميزانية غير صالحة.');
      if (phase) await phasesDb.update(phase.id, { name: f.get('name'), budget });
      else await phasesDb.add({ name: f.get('name'), budget });
    },
  });
  if (saved) { toast(phase ? 'تم تعديل المرحلة' : 'تمت إضافة المرحلة'); await refresh(); }
}

async function deletePhase(phase) {
  const ok = await confirmDialog({
    title: 'حذف المرحلة',
    message: `سيتم حذف مرحلة «${phase.name}» وميزانيتها المخططة. لا يمكن حذف مرحلة عليها مصروفات.`,
    confirmLabel: 'حذف',
  });
  if (!ok) return;
  try {
    await phasesDb.remove(phase.id);
    if (state.openPhase === phase.id) state.openPhase = null;
    toast('تم حذف المرحلة');
    await refresh();
  } catch (err) { toast(errorMessage(err), 'error'); }
}

async function openExpenseForm({ tx = null, phaseId = null } = {}) {
  if (!data.phases.length) { toast('أضف مرحلة أولًا لتسجيل مصروف عليها', 'error'); return; }
  const accs = data.accounts.filter((a) => a.active || (tx && tx.accountId === a.id));
  const sel = (c) => (c ? ' selected' : '');
  const currentPhase = tx ? tx.phaseId : phaseId;
  let existingInvoice = null;
  if (tx && tx.hasInvoice) existingInvoice = await transactionsDb.getInvoice(tx.id);

  const saved = await formDialog({
    title: tx ? 'تعديل مصروف الشقة' : 'إضافة مصروف للشقة',
    bodyHTML: `
      <label class="field"><span class="field-label">المرحلة *</span>
        <select class="input" name="phaseId">
          ${data.phases.map((p) => `<option value="${esc(p.id)}"${sel(p.id === currentPhase)}>${esc(p.name)}</option>`).join('')}
        </select></label>
      <div class="field-row">
        <label class="field"><span class="field-label">المبلغ (ج.م) *</span>
          <input class="input" name="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${tx ? esc(minorToInput(tx.amount)) : ''}"></label>
        <label class="field"><span class="field-label">التاريخ *</span>
          <input class="input" type="date" name="date" value="${esc(tx ? tx.date : todayISO())}"></label>
      </div>
      <div class="field-row">
        <label class="field"><span class="field-label">نوع المصروف *</span>
          <select class="input" name="expenseKind">
            ${EXPENSE_KINDS.map((k) => `<option value="${k}"${sel(tx && tx.expenseKind === k)}>${esc(EXPENSE_KIND_LABELS[k])}</option>`).join('')}
          </select></label>
        <label class="field"><span class="field-label">المورد / الصنايعي</span>
          <input class="input" name="vendor" maxlength="120" autocomplete="off" value="${esc(tx ? tx.vendor : '')}"></label>
      </div>
      ${accountFieldsHTML({ accounts: accs, selectedId: tx && tx.accountId, label: 'الحساب المدفوع منه' })}
      <label class="field"><span class="field-label">طريقة الدفع</span>
        <select class="input" name="method"><option value="">— غير محدد —</option>
          ${METHODS.map((m) => `<option${sel(tx && tx.method === m)}>${esc(m)}</option>`).join('')}</select></label>
      <label class="field"><span class="field-label">الوصف</span>
        <input class="input" name="description" maxlength="300" autocomplete="off" value="${esc(tx ? tx.description : '')}"></label>
      <label class="field"><span class="field-label">ملاحظات (اختياري)</span>
        <textarea class="input" name="notes" rows="2" maxlength="1000">${esc(tx ? tx.notes : '')}</textarea></label>
      <div class="field">
        <span class="field-label">صورة الفاتورة (اختياري)</span>
        ${existingInvoice ? `<div class="invoice-current"><img class="invoice-thumb" alt="الفاتورة الحالية" src="${existingInvoice}">
          <label class="check"><input type="checkbox" name="removeInvoice"> إزالة الفاتورة الحالية</label></div>` : ''}
        <input class="input" type="file" name="invoice" accept="image/*">
        <span class="field-hint">تُصغَّر الصورة تلقائيًا وتُحفظ على جهازك فقط.</span>
      </div>`,
    submitLabel: tx ? 'حفظ التعديلات' : 'حفظ',
    onMount: (dlg) => wireNewToggles(dlg, [['accountId', 'account']]),
    onSubmit: async (form) => {
      const f = new FormData(form);
      const amount = parseAmountToMinor(f.get('amount'));
      if (amount === null || amount <= 0) fail('أدخل مبلغًا صحيحًا أكبر من صفر (حتى خانتين عشريتين).');
      if (!f.get('date')) fail('اختر التاريخ.');
      const makeAccount = prepareAccount(f);

      let invoice; // undefined = بلا تغيير
      const file = form.querySelector('[name="invoice"]').files[0];
      if (file) invoice = await compressImage(file);
      else if (f.get('removeInvoice')) invoice = null;

      // تصنيف الشقة التلقائي (يُنشأ إن لم يكن موجودًا)
      let cat = data.categories.find((c) => c.kind === 'expense' && c.name === APARTMENT_CATEGORY_NAME);
      if (!cat) cat = await categoriesDb.add({ kind: 'expense', name: APARTMENT_CATEGORY_NAME });
      const accountId = await makeAccount();

      const input = {
        type: 'expense', amount, date: f.get('date'), accountId, categoryId: cat.id,
        phaseId: f.get('phaseId'), expenseKind: f.get('expenseKind'), vendor: f.get('vendor'),
        method: f.get('method'), description: f.get('description'), notes: f.get('notes'),
      };
      if (invoice !== undefined) input.invoice = invoice;
      if (tx) await transactionsDb.update(tx.id, input);
      else await transactionsDb.add(input);
    },
  });
  if (saved) {
    if (!tx) state.openPhase = null;
    toast(tx ? 'تم حفظ التعديلات' : 'تمت إضافة المصروف');
    await refresh();
  }
}

async function deleteExpense(tx) {
  const ok = await confirmDialog({
    title: 'تأكيد الحذف',
    message: `سيتم حذف هذا المصروف (${formatAmount(tx.amount)} ج.م بتاريخ ${formatDate(tx.date)})${tx.hasInvoice ? ' وصورة فاتورته' : ''}، ويتغير رصيد حسابه. لا يمكن التراجع.`,
    confirmLabel: 'حذف',
  });
  if (!ok) return;
  try {
    await transactionsDb.remove(tx.id);
    toast('تم الحذف');
    await refresh();
  } catch (err) { toast(errorMessage(err), 'error'); }
}

/* ---------- الأحداث ---------- */

function onClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  const phaseId = btn.closest('.phase')?.dataset.phase;
  const txId = btn.closest('.tx-row')?.dataset.id;
  const tx = txId ? data.txs.find((t) => t.id === txId) : null;
  const phase = phaseId ? data.phaseById.get(phaseId) : null;

  if (act === 'edit-info') openInfoForm();
  else if (act === 'add-phase') openPhaseForm();
  else if (act === 'edit-phase') openPhaseForm(phase);
  else if (act === 'delete-phase') deletePhase(phase);
  else if (act === 'add-expense') openExpenseForm({ phaseId });
  else if (act === 'edit-expense') openExpenseForm({ tx });
  else if (act === 'delete-expense') deleteExpense(tx);
  else if (act === 'toggle-phase') { state.openPhase = state.openPhase === phaseId ? null : phaseId; draw(); }
  else if (act === 'view-invoice') {
    transactionsDb.getInvoice(txId).then((src) => (src ? showInvoice(src) : toast('لا توجد صورة لهذه العملية', 'error')));
  }
}

export const apartmentPage = {
  id: 'apartment',
  title: 'تجهيز الشقة',
  navLabel: 'الشقة',
  icon: 'apartment',
  group: 'flow',

  render() {
    return '<div class="page" data-page="apartment"><div class="page-loading" role="status">جارٍ التحميل…</div></div>';
  },

  async mount(view, isAlive) {
    host = $('.page', view);
    alive = isAlive;
    host.addEventListener('click', onClick);
    await refresh();
  },
};
