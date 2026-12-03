/* ==========================================================================
   transfers.js — نموذج التحويل بين الحسابات + صف عرض التحويل
   يُستخدم من قسم الحسابات (تحويل عام) ومن قسم المدخرات (إيداع/سحب على هدف).
   التحويل ليس دخلًا ولا مصروفًا مهما كان نوع الحسابين.
   ========================================================================== */

import { esc, icon, moneyHTML, formatAmount, parseAmountToMinor, minorToInput, todayISO, formatDate, ACCOUNT_TYPE_LABELS } from './utils.js';
import { transactionsDb, DbError } from './database.js';
import { formDialog } from './ui.js';

const fail = (msg) => { throw new DbError(msg, 'VALIDATION'); };

/** صف عملية تحويل. goalById اختياري لعرض اسم الهدف */
export function transferRow(t, { accById, goalById }, { actions = true } = {}) {
  const from = accById.get(t.accountId);
  const to = accById.get(t.toAccountId);
  const goal = t.goalId && goalById ? goalById.get(t.goalId) : null;
  const deposit = goal && t.toAccountId === goal.savingsAccountId;
  const title = goal
    ? `${deposit ? 'إيداع في' : 'سحب من'} «${goal.name}»`
    : (t.description || 'تحويل بين حسابين');
  const meta = [formatDate(t.date), `${from ? from.name : '—'} ← ${to ? to.name : '—'}`, goal && t.description ? t.description : null]
    .filter(Boolean).map(esc).join(' · ');
  return `
    <li class="tx-row" data-id="${esc(t.id)}">
      <div class="tx-main">
        <p class="tx-title">${esc(title)}</p>
        <p class="tx-meta">${meta}</p>
        ${t.notes ? `<p class="tx-notes">${esc(t.notes)}</p>` : ''}
      </div>
      <div class="tx-side">
        <span class="tx-amount">${moneyHTML(t.amount)}</span>
        ${actions ? `<span class="tx-actions">
          ${goal ? '' : `<button type="button" class="icon-btn sm" data-act="edit-transfer" aria-label="تعديل">${icon('edit')}</button>`}
          <button type="button" class="icon-btn sm danger" data-act="delete-transfer" aria-label="حذف">${icon('trash')}</button>
        </span>` : ''}
      </div>
    </li>`;
}

const accOption = (a, balances, selected) =>
  `<option value="${esc(a.id)}"${selected ? ' selected' : ''}>${esc(a.name)} — ${esc(ACCOUNT_TYPE_LABELS[a.type])}${balances ? ` (رصيد ${formatAmount(balances.get(a.id) ?? 0)})` : ''}</option>`;

/**
 * mode: null (تحويل عام) | 'deposit' | 'withdraw' (مع goal و goalCurrent)
 * يُعيد Promise<boolean> (true = تم الحفظ)
 */
export async function openTransferForm({ accounts, balances, tx = null, goal = null, mode = null, goalCurrent = 0 }) {
  const active = accounts.filter((a) => a.active || (tx && (tx.accountId === a.id || tx.toAccountId === a.id)));
  const goalAcc = goal ? accounts.find((a) => a.id === goal.savingsAccountId) : null;
  const others = active.filter((a) => !goalAcc || a.id !== goalAcc.id);

  let fromHTML;
  let toHTML;
  if (mode === 'deposit') {
    fromHTML = `<label class="field"><span class="field-label">من حساب *</span>
      <select class="input" name="accountId">${others.map((a) => accOption(a, balances)).join('')}</select></label>`;
    toHTML = `<div class="field"><span class="field-label">إلى حساب المدخرات</span>
      <p class="static-value">${esc(goalAcc.name)}</p><input type="hidden" name="toAccountId" value="${esc(goalAcc.id)}"></div>`;
  } else if (mode === 'withdraw') {
    fromHTML = `<div class="field"><span class="field-label">من حساب المدخرات</span>
      <p class="static-value">${esc(goalAcc.name)}</p><input type="hidden" name="accountId" value="${esc(goalAcc.id)}"></div>`;
    toHTML = `<label class="field"><span class="field-label">إلى حساب *</span>
      <select class="input" name="toAccountId">${others.map((a) => accOption(a, balances)).join('')}</select></label>`;
  } else {
    fromHTML = `<label class="field"><span class="field-label">من حساب *</span>
      <select class="input" name="accountId">${active.map((a) => accOption(a, balances, tx && tx.accountId === a.id)).join('')}</select></label>`;
    toHTML = `<label class="field"><span class="field-label">إلى حساب *</span>
      <select class="input" name="toAccountId">${active.map((a, i) => accOption(a, balances, tx ? tx.toAccountId === a.id : i === 1)).join('')}</select></label>`;
  }

  const titles = { deposit: `إيداع في «${goal && goal.name}»`, withdraw: `سحب من «${goal && goal.name}»` };
  return formDialog({
    title: titles[mode] || (tx ? 'تعديل التحويل' : 'تحويل بين الحسابات'),
    bodyHTML: `
      ${fromHTML}${toHTML}
      <div class="field-row">
        <label class="field"><span class="field-label">المبلغ (ج.م) *</span>
          <input class="input" name="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${tx ? esc(minorToInput(tx.amount)) : ''}"></label>
        <label class="field"><span class="field-label">التاريخ *</span>
          <input class="input" type="date" name="date" value="${esc(tx ? tx.date : todayISO())}"></label>
      </div>
      ${mode === 'withdraw' ? `<p class="field-hint">الحد الأقصى للسحب من هذا الهدف: ${formatAmount(goalCurrent)} ج.م</p>` : ''}
      <label class="field"><span class="field-label">الوصف (اختياري)</span>
        <input class="input" name="description" maxlength="300" autocomplete="off" value="${esc(tx ? tx.description : '')}"></label>
      <label class="field"><span class="field-label">ملاحظات (اختياري)</span>
        <textarea class="input" name="notes" rows="2" maxlength="1000">${esc(tx ? tx.notes : '')}</textarea></label>
      <p class="field-hint">التحويل بين حساباتك لا يُحتسب دخلًا ولا مصروفًا.</p>`,
    submitLabel: tx ? 'حفظ التعديلات' : 'تنفيذ التحويل',
    onSubmit: async (form) => {
      const f = new FormData(form);
      const amount = parseAmountToMinor(f.get('amount'));
      if (amount === null || amount <= 0) fail('أدخل مبلغًا صحيحًا أكبر من صفر (حتى خانتين عشريتين).');
      if (!f.get('date')) fail('اختر التاريخ.');
      const accountId = f.get('accountId');
      const toAccountId = f.get('toAccountId');
      if (!accountId || !toAccountId) fail('اختر الحسابين.');
      if (accountId === toAccountId) fail('لا يمكن التحويل إلى نفس الحساب.');
      if (mode === 'withdraw' && amount > goalCurrent) fail('المبلغ المسحوب أكبر من رصيد الهدف الحالي.');
      const input = {
        type: 'transfer', amount, date: f.get('date'), accountId, toAccountId,
        description: f.get('description'), notes: f.get('notes'),
      };
      if (goal) input.goalId = goal.id;
      if (tx) await transactionsDb.update(tx.id, input);
      else await transactionsDb.add(input);
    },
  });
}
