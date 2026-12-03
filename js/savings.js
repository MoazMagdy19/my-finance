/* ==========================================================================
   savings.js — المدخرات وأهداف الادخار (المرحلة 5)
   - الهدف مرتبط بحساب من نوع «مدخرات».
   - الإيداع = تحويل إلى حساب المدخرات، والسحب = تحويل منه؛ كلاهما ليس دخلًا ولا مصروفًا.
   - رصيد الهدف = المبلغ الابتدائي + الإيداعات − السحوبات.
   ========================================================================== */

import {
  $, esc, icon, moneyHTML, formatAmount, parseAmountToMinor, minorToInput, formatDate, emptyState,
} from './utils.js';
import { accountsDb, transactionsDb, goalsDb, DbError } from './database.js';
import { savingsOverview } from './finance.js';
import { formDialog, confirmDialog, toast, errorMessage } from './ui.js';
import { openTransferForm, transferRow } from './transfers.js';
import { wireNewToggles } from './forms.js';

const fail = (msg) => { throw new DbError(msg, 'VALIDATION'); };

let host = null;
let alive = () => true;
let data = null;
const state = { openGoal: null };

async function load() {
  const [accounts, txs, goals] = await Promise.all([accountsDb.list(), transactionsDb.list(), goalsDb.list()]);
  goals.sort((a, b) => a.createdAt - b.createdAt);
  data = {
    accounts, txs, goals,
    ov: savingsOverview({ accounts, transactions: txs, goals }),
    accById: new Map(accounts.map((a) => [a.id, a])),
    goalById: new Map(goals.map((g) => [g.id, g])),
  };
}

const pctText = (p) => (p === null ? '—' : `<span class="num">${p}%</span>`);

function goalHTML(st) {
  const g = st.goal;
  const acc = data.accById.get(g.savingsAccountId);
  const open = state.openGoal === g.id;
  const w = st.pct === null ? 0 : Math.min(100, st.pct);
  return `
    <li class="goal panel" data-goal="${esc(g.id)}">
      <div class="goal-top">
        <h3 class="phase-name">${esc(g.name)} ${st.achieved ? '<span class="badge ok">تحقق الهدف</span>' : ''}</h3>
        <span class="phase-pct">${pctText(st.pct)}</span>
      </div>
      <p class="goal-fig">${moneyHTML(st.current)} <span class="goal-of">من ${moneyHTML(g.target)}</span></p>
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(w)}">
        <div class="progress-fill ${st.achieved ? 'ok' : ''}" style="width:${w}%"></div></div>
      <p class="tx-meta" style="margin-top:8px">${st.achieved ? 'تجاوزت المستهدف' : `المتبقي ${formatAmount(st.remaining)} ج.م`} · الحساب: ${esc(acc ? acc.name : '—')}</p>
      <div class="phase-actions">
        <button type="button" class="btn btn-primary sm" data-act="deposit">${icon('plus')}<span>إيداع</span></button>
        <button type="button" class="btn btn-ghost sm" data-act="withdraw"${st.current <= 0 ? ' disabled' : ''}><span>سحب</span></button>
        <button type="button" class="btn btn-ghost sm" data-act="toggle-goal" aria-expanded="${open}"><span>السجل (${st.history.length})</span></button>
        <span class="spacer"></span>
        <button type="button" class="icon-btn sm" data-act="edit-goal" aria-label="تعديل الهدف">${icon('edit')}</button>
        <button type="button" class="icon-btn sm danger" data-act="delete-goal" aria-label="حذف الهدف">${icon('trash')}</button>
      </div>
      ${open ? (st.history.length
        ? `<ul class="tx-list phase-log">${st.history.map((t) => transferRow(t, data, { actions: false }).replace('</li>', `<button type="button" class="icon-btn sm danger" data-act="delete-transfer" aria-label="حذف">${icon('trash')}</button></li>`)).join('')}</ul>`
        : '<p class="phase-empty">لا توجد عمليات إيداع أو سحب بعد.</p>') : ''}
    </li>`;
}

function pageHTML() {
  const { ov } = data;
  const over = ov.unallocated < 0;
  return `
    <div class="page-bar">
      <p class="page-sub">أنشئ أهداف ادخار وتابع تقدمك نحوها. التحويل إلى المدخرات ليس مصروفًا، والسحب منها ليس دخلًا.</p>
      <button type="button" class="btn btn-primary" data-act="add-goal">${icon('plus')}<span>هدف جديد</span></button>
    </div>

    ${over ? `<div class="alert warn" role="alert">${icon('alert')}<p>مجموع أرصدة الأهداف يزيد عن رصيد حسابات المدخرات بمقدار ${moneyHTML(-ov.unallocated)}. راجع المبالغ الابتدائية للأهداف أو الرصيد الافتتاحي لحساب المدخرات.</p></div>` : ''}

    <section class="panel balance" aria-label="ملخص المدخرات">
      <div class="balance-main">
        <p class="eyebrow">إجمالي المدخرات</p>
        <p class="balance-figure">${moneyHTML(ov.total)}</p>
        <p class="balance-hint">أرصدة حسابات المدخرات النشطة</p>
      </div>
      <div class="balance-stats">
        <div class="stat"><p class="stat-label">مخصص للأهداف</p><p class="stat-value">${moneyHTML(ov.inGoals)}</p></div>
        <div class="stat"><p class="stat-label">غير مخصص لهدف</p><p class="stat-value ${over ? 'tone-expense' : ''}">${moneyHTML(ov.unallocated)}</p></div>
        <div class="stat"><p class="stat-label">عدد الأهداف</p><p class="stat-value"><span class="num">${ov.stats.length}</span></p></div>
      </div>
    </section>

    ${ov.stats.length
      ? `<ul class="goals">${ov.stats.map(goalHTML).join('')}</ul>`
      : `<section class="panel">${emptyState({ iconName: 'savings', title: 'لا توجد أهداف ادخار', text: 'أنشئ هدفًا مثل «صندوق الطوارئ» أو «تجهيز الشقة» وحدد مبلغه المستهدف.', page: true })}</section>`}

    <section class="panel" aria-labelledby="t-sh" style="margin-top:16px">
      <div class="panel-head"><h2 class="panel-title" id="t-sh">آخر عمليات المدخرات</h2></div>
      <div class="panel-body">
        ${ov.history.length
          ? `<ul class="tx-list">${ov.history.slice(0, 15).map((t) => transferRow(t, data, { actions: false })).join('')}</ul>`
          : emptyState({ iconName: 'list', title: 'لا توجد عمليات', text: 'إيداعاتك وسحوباتك على الأهداف تظهر هنا.' })}
      </div>
    </section>`;
}

function draw() { host.innerHTML = pageHTML(); }
async function refresh() { await load(); if (alive()) draw(); }

/* ---------- الأهداف ---------- */

async function openGoalForm(goal = null) {
  const savAccounts = data.accounts.filter((a) => a.type === 'savings' && (a.active || (goal && a.id === goal.savingsAccountId)));
  const locked = goal ? data.ov.stats.find((s) => s.goal.id === goal.id).history.length > 0 : false;
  const none = savAccounts.length === 0;

  const saved = await formDialog({
    title: goal ? 'تعديل الهدف' : 'هدف ادخار جديد',
    bodyHTML: `
      <label class="field"><span class="field-label">اسم الهدف *</span>
        <input class="input" name="name" maxlength="80" autocomplete="off" placeholder="مثال: صندوق الطوارئ" value="${esc(goal ? goal.name : '')}"></label>
      <div class="field-row">
        <label class="field"><span class="field-label">المبلغ المستهدف (ج.م) *</span>
          <input class="input" name="target" inputmode="decimal" autocomplete="off" value="${goal ? esc(minorToInput(goal.target)) : ''}"></label>
        <label class="field"><span class="field-label">المبلغ الحالي (ج.م)</span>
          <input class="input" name="initial" inputmode="decimal" autocomplete="off" placeholder="0" value="${goal && goal.initialAmount ? esc(minorToInput(goal.initialAmount)) : ''}"></label>
      </div>
      <label class="field"><span class="field-label">حساب المدخرات *</span>
        <select class="input" name="savingsAccountId"${locked ? ' disabled' : ''}>
          ${savAccounts.map((a) => `<option value="${esc(a.id)}"${goal && goal.savingsAccountId === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}
          ${goal ? '' : `<option value="__new__"${none ? ' selected' : ''}>+ حساب مدخرات جديد…</option>`}
        </select></label>
      <div class="inline-new" data-new="sav" hidden>
        <label class="field"><span class="field-label">اسم حساب المدخرات الجديد *</span>
          <input class="input" name="newSavName" maxlength="80" autocomplete="off" placeholder="مثال: حساب المدخرات"></label>
        <p class="field-hint">يُفتح الحساب برصيد افتتاحي يساوي «المبلغ الحالي» أعلاه.</p>
      </div>
      <p class="field-hint">${locked ? 'لا يمكن تغيير حساب الهدف لأن عليه عمليات. ' : ''}«المبلغ الحالي» يُعدّ موجودًا في حساب المدخرات مسبقًا، وتُضاف الإيداعات والسحوبات فوقه.</p>`,
    onMount: (dlg) => wireNewToggles(dlg, [['savingsAccountId', 'sav']]),
    onSubmit: async (form) => {
      const f = new FormData(form);
      const target = parseAmountToMinor(f.get('target'));
      if (target === null || target <= 0) fail('أدخل مبلغًا مستهدفًا صحيحًا أكبر من صفر.');
      const rawInit = String(f.get('initial') || '').trim();
      const initialAmount = rawInit ? parseAmountToMinor(rawInit) : 0;
      if (initialAmount === null) fail('المبلغ الحالي غير صالح.');
      const name = String(f.get('name') || '').trim();
      if (!name) fail('اسم الهدف مطلوب.');

      let savingsAccountId = locked ? goal.savingsAccountId : f.get('savingsAccountId');
      let newName = null;
      if (savingsAccountId === '__new__') {
        newName = String(f.get('newSavName') || '').trim();
        if (!newName) fail('أدخل اسم حساب المدخرات الجديد.');
      }
      if (newName) {
        savingsAccountId = (await accountsDb.add({ name: newName, type: 'savings', openingBalance: initialAmount })).id;
      }
      const input = { name, target, initialAmount, savingsAccountId };
      if (goal) await goalsDb.update(goal.id, input);
      else await goalsDb.add(input);
    },
  });
  if (saved) { toast(goal ? 'تم حفظ الهدف' : 'تم إنشاء الهدف'); await refresh(); }
}

async function deleteGoal(goal) {
  const ok = await confirmDialog({
    title: 'حذف الهدف',
    message: `سيتم حذف هدف «${goal.name}». لا يمكن حذف هدف عليه عمليات إيداع أو سحب، ولا يتأثر رصيد حساب المدخرات.`,
    confirmLabel: 'حذف',
  });
  if (!ok) return;
  try { await goalsDb.remove(goal.id); toast('تم حذف الهدف'); await refresh(); }
  catch (err) { toast(errorMessage(err), 'error'); }
}

async function moveMoney(goal, mode) {
  const st = data.ov.stats.find((s) => s.goal.id === goal.id);
  const acc = data.accById.get(goal.savingsAccountId);
  if (!acc || !acc.active) { toast('حساب مدخرات هذا الهدف موقوف. فعّله من قسم الحسابات أولًا.', 'error'); return; }
  const others = data.accounts.filter((a) => a.active && a.id !== acc.id);
  if (!others.length) { toast('تحتاج حسابًا نشطًا آخر غير حساب المدخرات لإتمام العملية.', 'error'); return; }
  const saved = await openTransferForm({
    accounts: data.accounts, balances: data.ov.balances, goal, mode, goalCurrent: st.current,
  });
  if (saved) { toast(mode === 'deposit' ? 'تم الإيداع' : 'تم السحب'); await refresh(); }
}

async function deleteTransfer(id) {
  const tx = data.txs.find((t) => t.id === id);
  const ok = await confirmDialog({
    title: 'حذف العملية',
    message: `سيتم حذف هذه العملية (${formatAmount(tx.amount)} ج.م بتاريخ ${formatDate(tx.date)}) ويرجع رصيد الحسابين والهدف كأنها لم تحدث.`,
    confirmLabel: 'حذف',
  });
  if (!ok) return;
  try { await transactionsDb.remove(id); toast('تم الحذف'); await refresh(); }
  catch (err) { toast(errorMessage(err), 'error'); }
}

function onClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn || btn.disabled) return;
  const goalId = btn.closest('.goal')?.dataset.goal;
  const goal = goalId ? data.goalById.get(goalId) : null;
  switch (btn.dataset.act) {
    case 'add-goal': openGoalForm(); break;
    case 'edit-goal': openGoalForm(goal); break;
    case 'delete-goal': deleteGoal(goal); break;
    case 'deposit': moveMoney(goal, 'deposit'); break;
    case 'withdraw': moveMoney(goal, 'withdraw'); break;
    case 'toggle-goal': state.openGoal = state.openGoal === goalId ? null : goalId; draw(); break;
    case 'delete-transfer': deleteTransfer(btn.closest('.tx-row').dataset.id); break;
    default:
  }
}

export const savingsPage = {
  id: 'savings',
  title: 'المدخرات',
  navLabel: 'المدخرات',
  icon: 'savings',
  group: 'flow',

  render() {
    return '<div class="page" data-page="savings"><div class="page-loading" role="status">جارٍ التحميل…</div></div>';
  },

  async mount(view, isAlive) {
    host = $('.page', view);
    alive = isAlive;
    host.addEventListener('click', onClick);
    await refresh();
  },
};
