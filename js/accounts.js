/* ==========================================================================
   accounts.js — الحسابات والمحافظ والتحويلات (المرحلة 5)
   الرصيد الحالي لا يُخزَّن؛ يُحسب من الرصيد الافتتاحي والعمليات (finance.computeBalances).
   ========================================================================== */

import {
  $, esc, icon, moneyHTML, formatAmount, parseAmountToMinor, minorToInput, formatDate, emptyState,
  ACCOUNT_TYPE_LABELS,
} from './utils.js';
import { accountsDb, transactionsDb, goalsDb, ACCOUNT_TYPES, DbError } from './database.js';
import { computeBalances } from './finance.js';
import { formDialog, confirmDialog, toast, errorMessage } from './ui.js';
import { transferRow, openTransferForm } from './transfers.js';

const fail = (msg) => { throw new DbError(msg, 'VALIDATION'); };

let host = null;
let alive = () => true;
let data = null;

async function load() {
  const [accounts, txs, goals] = await Promise.all([accountsDb.list(), transactionsDb.list(), goalsDb.list()]);
  accounts.sort((a, b) => Number(b.active) - Number(a.active) || a.createdAt - b.createdAt);
  const transfers = txs.filter((t) => t.type === 'transfer')
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  data = {
    accounts, txs, transfers,
    balances: computeBalances(accounts, txs),
    accById: new Map(accounts.map((a) => [a.id, a])),
    goalById: new Map(goals.map((g) => [g.id, g])),
  };
}

const balTone = (n) => (n < 0 ? 'tone-expense' : '');

function accountRow(a) {
  const bal = data.balances.get(a.id);
  return `
    <li class="account${a.active ? '' : ' is-inactive'}" data-account="${esc(a.id)}">
      <div class="account-main">
        <p class="account-name">${esc(a.name)} ${a.active ? '' : '<span class="badge warn">موقوف</span>'}</p>
        <p class="tx-meta">${esc(ACCOUNT_TYPE_LABELS[a.type])} · رصيد افتتاحي ${formatAmount(a.openingBalance)} · أُنشئ ${formatDate(new Date(a.createdAt).toISOString().slice(0, 10))}</p>
      </div>
      <div class="account-side">
        <span class="account-balance ${balTone(bal)}">${moneyHTML(bal)}</span>
        <span class="tx-actions">
          <button type="button" class="icon-btn sm" data-act="edit-account" aria-label="تعديل الحساب">${icon('edit')}</button>
          <button type="button" class="btn btn-ghost sm" data-act="toggle-account">${a.active ? 'إيقاف' : 'تفعيل'}</button>
          <button type="button" class="icon-btn sm danger" data-act="delete-account" aria-label="حذف الحساب">${icon('trash')}</button>
        </span>
      </div>
    </li>`;
}

function pageHTML() {
  const active = data.accounts.filter((a) => a.active);
  const sum = (arr) => arr.reduce((t, a) => t + data.balances.get(a.id), 0);
  const total = sum(active);
  const savings = sum(active.filter((a) => a.type === 'savings'));

  return `
    <div class="page-bar">
      <p class="page-sub">أدر الكاش والحسابات البنكية والمحافظ الإلكترونية، وحوّل بينها دون أن يتأثر دخلك أو مصروفاتك.</p>
      <div class="btn-group">
        <button type="button" class="btn btn-ghost" data-act="transfer">${icon('transfer')}<span>تحويل</span></button>
        <button type="button" class="btn btn-primary" data-act="add-account">${icon('plus')}<span>إضافة حساب</span></button>
      </div>
    </div>

    <section class="panel strip" aria-label="إجمالي الأرصدة">
      <div class="balance-stats">
        <div class="stat"><p class="stat-label">إجمالي أرصدة الحسابات النشطة</p><p class="stat-value ${balTone(total)}">${moneyHTML(total)}</p></div>
        <div class="stat"><p class="stat-label">المتاح (دون المدخرات)</p><p class="stat-value ${balTone(total - savings)}">${moneyHTML(total - savings)}</p></div>
        <div class="stat"><p class="stat-label">في حسابات المدخرات</p><p class="stat-value">${moneyHTML(savings)}</p></div>
      </div>
    </section>

    <div class="grid grid-lower">
      <section class="panel" aria-labelledby="t-accs">
        <div class="panel-head"><h2 class="panel-title" id="t-accs">الحسابات</h2><span class="panel-note">${data.accounts.length}</span></div>
        <div class="panel-body">
          ${data.accounts.length
            ? `<ul class="accounts">${data.accounts.map(accountRow).join('')}</ul>`
            : emptyState({ iconName: 'accounts', title: 'لا توجد حسابات بعد', text: 'أضف حسابك الأول: كاش أو بنك أو محفظة إلكترونية.' })}
        </div>
      </section>
      <section class="panel" aria-labelledby="t-trans">
        <div class="panel-head"><h2 class="panel-title" id="t-trans">سجل التحويلات</h2><span class="panel-note">${data.transfers.length}</span></div>
        <div class="panel-body">
          ${data.transfers.length
            ? `<ul class="tx-list">${data.transfers.slice(0, 30).map((t) => transferRow(t, data)).join('')}</ul>`
            : emptyState({ iconName: 'transfer', title: 'لا توجد تحويلات', text: 'التحويلات بين حساباتك تظهر هنا ولا تُحتسب دخلًا أو مصروفًا.' })}
        </div>
      </section>
    </div>`;
}

function draw() { host.innerHTML = pageHTML(); }
async function refresh() { await load(); if (alive()) draw(); }

/* ---------- نماذج ---------- */

async function openAccountForm(acc = null) {
  const saved = await formDialog({
    title: acc ? 'تعديل الحساب' : 'إضافة حساب',
    bodyHTML: `
      <label class="field"><span class="field-label">اسم الحساب *</span>
        <input class="input" name="name" maxlength="80" autocomplete="off" value="${esc(acc ? acc.name : '')}"></label>
      <div class="field-row">
        <label class="field"><span class="field-label">نوع الحساب *</span>
          <select class="input" name="type">${ACCOUNT_TYPES.map((t) => `<option value="${t}"${acc && acc.type === t ? ' selected' : ''}>${esc(ACCOUNT_TYPE_LABELS[t])}</option>`).join('')}</select></label>
        <label class="field"><span class="field-label">الرصيد الافتتاحي (ج.م)</span>
          <input class="input" name="opening" inputmode="decimal" autocomplete="off" placeholder="0" value="${acc ? esc(minorToInput(acc.openingBalance)) : ''}"></label>
      </div>
      ${acc ? '<p class="field-hint">تغيير الرصيد الافتتاحي يغيّر الرصيد الحالي بنفس الفرق، فالعمليات المسجلة تبقى كما هي.</p>' : ''}`,
    onSubmit: async (form) => {
      const f = new FormData(form);
      const raw = String(f.get('opening') || '').trim();
      const openingBalance = raw ? parseAmountToMinor(raw) : 0;
      if (openingBalance === null) fail('الرصيد الافتتاحي غير صالح.');
      const input = { name: f.get('name'), type: f.get('type'), openingBalance };
      if (acc) await accountsDb.update(acc.id, input);
      else await accountsDb.add(input);
    },
  });
  if (saved) { toast(acc ? 'تم حفظ الحساب' : 'تمت إضافة الحساب'); await refresh(); }
}

async function toggleAccount(acc) {
  const bal = data.balances.get(acc.id);
  if (acc.active) {
    const ok = await confirmDialog({
      title: 'إيقاف الحساب',
      message: `لن تُسجَّل عمليات جديدة على «${acc.name}» ولن يدخل رصيده${bal !== 0 ? ` (${formatAmount(bal)} ج.م)` : ''} في إجمالي المتاح. يبقى سجله محفوظًا ويمكنك تفعيله لاحقًا.`,
      confirmLabel: 'إيقاف', danger: false,
    });
    if (!ok) return;
  }
  try { await accountsDb.setActive(acc.id, !acc.active); toast(acc.active ? 'تم إيقاف الحساب' : 'تم تفعيل الحساب'); await refresh(); }
  catch (err) { toast(errorMessage(err), 'error'); }
}

async function deleteAccount(acc) {
  const ok = await confirmDialog({
    title: 'حذف الحساب',
    message: `سيتم حذف «${acc.name}» نهائيًا. لا يمكن حذف حساب عليه عمليات؛ أوقفه بدلًا من ذلك.`,
    confirmLabel: 'حذف',
  });
  if (!ok) return;
  try { await accountsDb.remove(acc.id); toast('تم حذف الحساب'); await refresh(); }
  catch (err) { toast(errorMessage(err), 'error'); }
}

async function transfer(tx = null) {
  if (data.accounts.filter((a) => a.active).length < 2 && !tx) { toast('تحتاج حسابين نشطين على الأقل للتحويل بينهما', 'error'); return; }
  const saved = await openTransferForm({ accounts: data.accounts, balances: data.balances, tx });
  if (saved) { toast(tx ? 'تم حفظ التعديلات' : 'تم التحويل'); await refresh(); }
}

async function deleteTransfer(tx) {
  const ok = await confirmDialog({
    title: 'حذف التحويل',
    message: `سيتم حذف هذا التحويل (${formatAmount(tx.amount)} ج.م) ويرجع الرصيد في الحسابين كأنه لم يحدث. لا يمكن التراجع.`,
    confirmLabel: 'حذف',
  });
  if (!ok) return;
  try { await transactionsDb.remove(tx.id); toast('تم الحذف'); await refresh(); }
  catch (err) { toast(errorMessage(err), 'error'); }
}

function onClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const acc = data.accById.get(btn.closest('.account')?.dataset.account);
  const tx = data.transfers.find((t) => t.id === btn.closest('.tx-row')?.dataset.id);
  switch (btn.dataset.act) {
    case 'add-account': openAccountForm(); break;
    case 'edit-account': openAccountForm(acc); break;
    case 'toggle-account': toggleAccount(acc); break;
    case 'delete-account': deleteAccount(acc); break;
    case 'transfer': transfer(); break;
    case 'edit-transfer': transfer(tx); break;
    case 'delete-transfer': deleteTransfer(tx); break;
    default:
  }
}

export const accountsPage = {
  id: 'accounts',
  title: 'الحسابات والمحافظ',
  navLabel: 'الحسابات',
  icon: 'accounts',
  group: 'flow',

  render() {
    return '<div class="page" data-page="accounts"><div class="page-loading" role="status">جارٍ التحميل…</div></div>';
  },

  async mount(view, isAlive) {
    host = $('.page', view);
    alive = isAlive;
    host.addEventListener('click', onClick);
    await refresh();
  },
};
