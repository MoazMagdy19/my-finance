/* ==========================================================================
   transactions-view.js — صفحة عمليات (دخل أو مصروفات) مشتركة بين income.js و expenses.js
   تشمل: القائمة، البحث والتصفية، الإجماليات، نموذج الإضافة/التعديل، الحذف بتأكيد.
   ========================================================================== */

import {
  $, $$, esc, icon, moneyHTML, formatAmount, parseAmountToMinor, minorToInput,
  todayISO, formatDate, monthLabel, normalizeDigits, emptyState, monthBounds, ACCOUNT_TYPE_LABELS,
} from './utils.js';
import {
  transactionsDb, accountsDb, categoriesDb, ACCOUNT_TYPES, APARTMENT_CATEGORY_NAME, DbError,
} from './database.js';
import { formDialog, confirmDialog, toast, errorMessage } from './ui.js';
import { groupSum, sumAmount, inRange } from './finance.js';
import { accountFieldsHTML, wireNewToggles, prepareAccount } from './forms.js';

const METHODS = {
  income: ['نقدي', 'تحويل بنكي', 'محفظة إلكترونية', 'شيك', 'أخرى'],
  expense: ['نقدي', 'بطاقة', 'تحويل بنكي', 'محفظة إلكترونية', 'أخرى'],
};

const fail = (msg) => { throw new DbError(msg, 'VALIDATION'); };
const byNewest = (a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt;

/* --------------------------------------------------------------------------
   صف عملية (يُستخدم هنا وفي لوحة التحكم)
   -------------------------------------------------------------------------- */

export function txRowHTML(t, { accById, catById }, { actions = false } = {}) {
  const acc = accById.get(t.accountId);
  const to = t.toAccountId ? accById.get(t.toAccountId) : null;
  const cat = t.categoryId ? catById.get(t.categoryId) : null;

  let title;
  let tone = '';
  let amount;
  if (t.type === 'transfer') {
    title = t.description || `تحويل من ${acc ? acc.name : '—'} إلى ${to ? to.name : '—'}`;
    amount = moneyHTML(t.amount);
  } else if (t.type === 'income') {
    title = t.description || t.source || (cat && cat.name) || 'دخل';
    tone = 'tone-income';
    amount = moneyHTML(t.amount, { signed: true });
  } else {
    title = t.description || (cat && cat.name) || 'مصروف';
    tone = 'tone-expense';
    amount = `<span class="num">-${formatAmount(t.amount)}</span><span class="cur">ج.م</span>`;
  }

  const meta = [
    formatDate(t.date),
    t.type === 'transfer' ? 'تحويل بين حسابات' : (cat && cat.name),
    t.type === 'income' && t.source && t.source !== title ? t.source : null,
    t.type === 'transfer' ? null : (acc && acc.name),
    t.method,
    t.vendor,
  ].filter(Boolean).map(esc).join(' · ');

  const isApartment = !!t.phaseId;
  const canEdit = actions && !isApartment;

  return `
    <li class="tx-row" data-id="${esc(t.id)}">
      <div class="tx-main">
        <p class="tx-title">${esc(title)}${isApartment ? ' <span class="badge">الشقة</span>' : ''}</p>
        <p class="tx-meta">${meta}</p>
        ${t.notes && actions ? `<p class="tx-notes">${esc(t.notes)}</p>` : ''}
      </div>
      <div class="tx-side">
        <span class="tx-amount ${tone}">${amount}</span>
        ${canEdit ? `
          <span class="tx-actions">
            <button type="button" class="icon-btn sm" data-act="edit" aria-label="تعديل">${icon('edit')}</button>
            <button type="button" class="icon-btn sm danger" data-act="delete" aria-label="حذف">${icon('trash')}</button>
          </span>` : (actions && isApartment ? '<span class="tx-hint">تُدار من قسم الشقة</span>' : '')}
      </div>
    </li>`;
}

/* --------------------------------------------------------------------------
   فاصل زمني بسيط لأشرطة التقدم
   -------------------------------------------------------------------------- */

function barsHTML(rows, tone) {
  const max = Math.max(...rows.map((r) => r.sum), 1);
  return `<ul class="bars">${rows.map((r) => `
    <li class="bar-row">
      <div class="bar-line"><span class="bar-label">${esc(r.label)}</span><span class="bar-value">${moneyHTML(r.sum)}</span></div>
      <div class="bar-track"><div class="bar-fill ${tone}" style="width:${Math.max(2, Math.round((r.sum / max) * 100))}%"></div></div>
      <p class="bar-sub">${r.count} ${r.count === 1 ? 'عملية' : 'عمليات'}</p>
    </li>`).join('')}</ul>`;
}

/* --------------------------------------------------------------------------
   إنشاء الصفحة
   -------------------------------------------------------------------------- */

export function createTransactionsPage(cfg) {
  const state = { q: '', from: '', to: '', categoryId: '', accountId: '', source: '', limit: 50 };
  let data = null;
  let host = null;
  let alive = () => true;

  /* ---------- البيانات ---------- */

  async function load() {
    const [txs, accounts, categories] = await Promise.all([
      transactionsDb.byType(cfg.type), accountsDb.list(), categoriesDb.list(),
    ]);
    txs.sort(byNewest);
    data = {
      txs, accounts, categories,
      accById: new Map(accounts.map((a) => [a.id, a])),
      catById: new Map(categories.map((c) => [c.id, c])),
    };
  }

  function matches(t) {
    if (state.from && t.date < state.from) return false;
    if (state.to && t.date > state.to) return false;
    if (state.categoryId && t.categoryId !== state.categoryId) return false;
    if (state.accountId && t.accountId !== state.accountId) return false;
    if (state.source && t.source !== state.source) return false;
    const q = normalizeDigits(state.q).trim().toLowerCase();
    if (q) {
      const cat = data.catById.get(t.categoryId);
      const acc = data.accById.get(t.accountId);
      const hay = [t.description, t.notes, t.source, t.vendor, t.method, cat && cat.name, acc && acc.name, formatAmount(t.amount), formatAmount(t.amount).replace(/,/g, ''), minorToInput(t.amount)]
        .filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  /* ---------- العرض ---------- */

  function pageHTML() {
    const catsForFilter = data.categories.filter((c) => c.kind === cfg.type);
    const sources = cfg.type === 'income'
      ? [...new Set(data.txs.map((t) => t.source).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'))
      : [];
    const opt = (v, l, sel) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(l)}</option>`;

    return `
      <div class="page-bar">
        <p class="page-sub">${esc(cfg.description)}</p>
        <button type="button" class="btn btn-primary" data-act="add">${icon('plus')}<span>${esc(cfg.addLabel)}</span></button>
      </div>
      ${data.txs.length === 0 ? `
        <section class="panel">${emptyState({ iconName: cfg.icon, title: cfg.emptyTitle, text: cfg.emptyText, page: true })}</section>
      ` : `
        <section class="panel toolbar" aria-label="البحث والتصفية">
          <label class="field tb-search"><span class="field-label">بحث</span>
            <input class="input" type="search" data-f="q" value="${esc(state.q)}" placeholder="وصف، ملاحظة، مبلغ…" autocomplete="off"></label>
          <label class="field"><span class="field-label">من تاريخ</span>
            <input class="input" type="date" data-f="from" value="${esc(state.from)}"></label>
          <label class="field"><span class="field-label">إلى تاريخ</span>
            <input class="input" type="date" data-f="to" value="${esc(state.to)}"></label>
          <label class="field"><span class="field-label">التصنيف</span>
            <select class="input" data-f="categoryId">${opt('', 'الكل', !state.categoryId)}${catsForFilter.map((c) => opt(c.id, c.name, state.categoryId === c.id)).join('')}</select></label>
          ${cfg.type === 'income' ? `<label class="field"><span class="field-label">المصدر</span>
            <select class="input" data-f="source">${opt('', 'الكل', !state.source)}${sources.map((s) => opt(s, s, state.source === s)).join('')}</select></label>` : ''}
          <label class="field"><span class="field-label">الحساب</span>
            <select class="input" data-f="accountId">${opt('', 'الكل', !state.accountId)}${data.accounts.map((a) => opt(a.id, a.name, state.accountId === a.id)).join('')}</select></label>
          <button type="button" class="btn btn-ghost tb-clear" data-act="clear">مسح التصفية</button>
        </section>
        <div id="results"></div>
      `}`;
  }

  function resultsHTML() {
    const filtered = data.txs.filter(matches);
    const total = sumAmount(filtered);
    const cur = monthBounds();
    const monthTotal = sumAmount(inRange(data.txs, cur.from, cur.to));
    const tone = cfg.type === 'income' ? 'tone-income' : 'tone-expense';

    const months = [...groupSum(filtered, (t) => t.date.slice(0, 7)).entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([k, v]) => ({ label: monthLabel(k), ...v }));
    const groups = [...groupSum(filtered, cfg.type === 'income'
      ? (t) => t.source || 'بدون مصدر'
      : (t) => (data.catById.get(t.categoryId) || { name: 'غير مصنّف' }).name).entries()]
      .sort((a, b) => b[1].sum - a[1].sum)
      .map(([k, v]) => ({ label: k, ...v }));

    const shown = filtered.slice(0, state.limit);
    const filteredNote = filtered.length !== data.txs.length ? ' (حسب التصفية)' : '';

    return `
      <section class="panel strip" aria-label="الإجماليات">
        <div class="balance-stats">
          <div class="stat"><p class="stat-label">إجمالي ${esc(cfg.noun)}${filteredNote}</p>
            <p class="stat-value ${tone}">${moneyHTML(total)}</p></div>
          <div class="stat"><p class="stat-label">عدد العمليات</p>
            <p class="stat-value"><span class="num">${filtered.length}</span></p></div>
          <div class="stat"><p class="stat-label">${esc(cfg.noun)} هذا الشهر</p>
            <p class="stat-value ${tone}">${moneyHTML(monthTotal)}</p></div>
        </div>
      </section>

      <div class="grid grid-lower">
        <section class="panel" aria-labelledby="t-log">
          <div class="panel-head"><h2 class="panel-title" id="t-log">سجل العمليات</h2>
            <span class="panel-note">${filtered.length} من ${data.txs.length}</span></div>
          <div class="panel-body">
            ${filtered.length === 0
              ? emptyState({ iconName: 'search', title: 'لا توجد نتائج مطابقة', text: 'غيّر عبارة البحث أو امسح التصفية.' })
              : `<ul class="tx-list">${shown.map((t) => txRowHTML(t, data, { actions: true })).join('')}</ul>
                 ${filtered.length > shown.length ? `<button type="button" class="btn btn-ghost block" data-act="more">عرض المزيد (${filtered.length - shown.length})</button>` : ''}`}
          </div>
        </section>

        <div class="stack">
          <section class="panel" aria-labelledby="t-months">
            <div class="panel-head"><h2 class="panel-title" id="t-months">${esc(cfg.noun)} حسب الشهر</h2></div>
            <div class="panel-body">${months.length ? barsHTML(months, cfg.type) : emptyState({ title: 'لا توجد بيانات' })}</div>
          </section>
          <section class="panel" aria-labelledby="t-groups">
            <div class="panel-head"><h2 class="panel-title" id="t-groups">${esc(cfg.groupTitle)}</h2></div>
            <div class="panel-body">${groups.length ? barsHTML(groups, cfg.type) : emptyState({ title: 'لا توجد بيانات' })}</div>
          </section>
        </div>
      </div>`;
  }

  function renderResults() {
    const el = $('#results', host);
    if (el) el.innerHTML = resultsHTML();
  }

  async function refresh() {
    await load();
    if (!alive()) return;
    host.innerHTML = pageHTML();
    renderResults();
  }

  /* ---------- النموذج ---------- */

  function formBody(tx) {
    const isEdit = !!tx;
    const cats = data.categories
      .filter((c) => c.kind === cfg.type)
      .filter((c) => !(cfg.type === 'expense' && c.name === APARTMENT_CATEGORY_NAME && (!tx || tx.categoryId !== c.id)));
    const accs = data.accounts.filter((a) => a.active || (tx && tx.accountId === a.id));
    const noAccounts = accs.length === 0;
    const sel = (cond) => (cond ? ' selected' : '');
    const sources = [...new Set(data.txs.map((t) => t.source).filter(Boolean))];

    return `
      <div class="field-row">
        <label class="field"><span class="field-label">المبلغ (ج.م) *</span>
          <input class="input" name="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" required value="${tx ? esc(minorToInput(tx.amount)) : ''}"></label>
        <label class="field"><span class="field-label">التاريخ *</span>
          <input class="input" type="date" name="date" required value="${esc(tx ? tx.date : todayISO())}"></label>
      </div>

      ${cfg.type === 'income' ? `
        <label class="field"><span class="field-label">مصدر الدخل *</span>
          <input class="input" name="source" list="sources-list" autocomplete="off" placeholder="مثال: اسم الطالب أو العميل" value="${esc(tx ? tx.source : '')}">
          <datalist id="sources-list">${sources.map((s) => `<option value="${esc(s)}">`).join('')}</datalist></label>` : ''}

      <label class="field"><span class="field-label">التصنيف *</span>
        <select class="input" name="categoryId">
          ${cats.map((c) => `<option value="${esc(c.id)}"${sel(tx && tx.categoryId === c.id)}>${esc(c.name)}</option>`).join('')}
          <option value="__new__">+ تصنيف جديد…</option>
        </select></label>
      <div class="inline-new" data-new="category" hidden>
        <label class="field"><span class="field-label">اسم التصنيف الجديد *</span>
          <input class="input" name="newCategory" maxlength="60" autocomplete="off"></label>
      </div>

      ${accountFieldsHTML({ accounts: accs, selectedId: tx && tx.accountId, label: cfg.accountLabel })}

      <label class="field"><span class="field-label">${esc(cfg.methodLabel)}</span>
        <select class="input" name="method">
          <option value="">— غير محدد —</option>
          ${METHODS[cfg.type].map((m) => `<option${sel(tx && tx.method === m)}>${esc(m)}</option>`).join('')}
        </select></label>

      <label class="field"><span class="field-label">الوصف</span>
        <input class="input" name="description" maxlength="300" autocomplete="off" value="${esc(tx ? tx.description : '')}"></label>
      <label class="field"><span class="field-label">ملاحظات (اختياري)</span>
        <textarea class="input" name="notes" rows="2" maxlength="1000">${esc(tx ? tx.notes : '')}</textarea></label>
    `;
  }

  async function openForm(tx = null) {
    const saved = await formDialog({
      title: tx ? cfg.dialogEdit : cfg.dialogAdd,
      bodyHTML: formBody(tx),
      submitLabel: tx ? 'حفظ التعديلات' : 'حفظ',
      onMount: (dlg) => wireNewToggles(dlg, [['categoryId', 'category'], ['accountId', 'account']]),
      onSubmit: async (form) => {
        const f = new FormData(form);
        const amount = parseAmountToMinor(f.get('amount'));
        if (amount === null || amount <= 0) fail('أدخل مبلغًا صحيحًا أكبر من صفر (حتى خانتين عشريتين).');
        const date = f.get('date');
        if (!date) fail('اختر التاريخ.');
        const source = String(f.get('source') || '').trim();
        if (cfg.type === 'income' && !source) fail('أدخل مصدر الدخل.');

        // التحقق من الحقول الجديدة قبل إنشاء أي شيء
        let categoryId = f.get('categoryId');
        const newCategory = String(f.get('newCategory') || '').trim();
        if (categoryId === '__new__' && !newCategory) fail('أدخل اسم التصنيف الجديد.');
        const makeAccount = prepareAccount(f);

        if (categoryId === '__new__') categoryId = (await categoriesDb.add({ kind: cfg.type, name: newCategory })).id;
        const accountId = await makeAccount();

        const input = {
          type: cfg.type, amount, date, accountId, categoryId,
          method: f.get('method'), description: f.get('description'), notes: f.get('notes'),
        };
        if (cfg.type === 'income') input.source = source;
        if (tx) await transactionsDb.update(tx.id, input);
        else await transactionsDb.add(input);
      },
    });
    if (saved) {
      toast(tx ? 'تم حفظ التعديلات' : 'تمت الإضافة');
      await refresh();
    }
  }

  async function deleteTx(id) {
    const tx = data.txs.find((t) => t.id === id);
    if (!tx) return;
    const ok = await confirmDialog({
      title: 'تأكيد الحذف',
      message: `سيتم حذف هذه العملية (${formatAmount(tx.amount)} ج.م بتاريخ ${formatDate(tx.date)}) ويتغير رصيد حسابها. لا يمكن التراجع.`,
      confirmLabel: 'حذف',
    });
    if (!ok) return;
    try {
      await transactionsDb.remove(id);
      toast('تم الحذف');
      await refresh();
    } catch (err) { toast(errorMessage(err), 'error'); }
  }

  /* ---------- الأحداث ---------- */

  function onClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const id = btn.closest('.tx-row')?.dataset.id;
    if (act === 'add') openForm();
    else if (act === 'edit') openForm(data.txs.find((t) => t.id === id));
    else if (act === 'delete') deleteTx(id);
    else if (act === 'more') { state.limit += 50; renderResults(); }
    else if (act === 'clear') {
      Object.assign(state, { q: '', from: '', to: '', categoryId: '', accountId: '', source: '', limit: 50 });
      host.innerHTML = pageHTML();
      renderResults();
    }
  }

  function onFilter(e) {
    const key = e.target.dataset && e.target.dataset.f;
    if (!key) return;
    state[key] = e.target.value;
    state.limit = 50;
    renderResults();
  }

  return {
    id: cfg.id,
    title: cfg.title,
    navLabel: cfg.navLabel,
    icon: cfg.icon,
    group: cfg.group,

    render() { return `<div class="page" data-page="${cfg.id}"><div class="page-loading" role="status">جارٍ التحميل…</div></div>`; },

    async mount(view, isAlive) {
      host = $('.page', view);
      alive = isAlive;
      host.addEventListener('click', onClick);
      host.addEventListener('input', onFilter);
      host.addEventListener('change', onFilter);
      await refresh();
    },
  };
}
