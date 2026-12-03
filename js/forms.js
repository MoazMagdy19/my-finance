/* ==========================================================================
   forms.js — أجزاء نماذج مشتركة: اختيار الحساب مع إنشاء حساب جديد سريع
   ========================================================================== */

import { esc, parseAmountToMinor, ACCOUNT_TYPE_LABELS } from './utils.js';
import { accountsDb, ACCOUNT_TYPES, DbError } from './database.js';

const fail = (msg) => { throw new DbError(msg, 'VALIDATION'); };

/** حقل اختيار الحساب + نموذج مصغّر لحساب جديد (يظهر عند اختيار "+ حساب جديد") */
export function accountFieldsHTML({ accounts, selectedId = null, label }) {
  const noAccounts = accounts.length === 0;
  return `
    <label class="field"><span class="field-label">${esc(label)} *</span>
      <select class="input" name="accountId">
        ${accounts.map((a) => `<option value="${esc(a.id)}"${a.id === selectedId ? ' selected' : ''}>${esc(a.name)} — ${esc(ACCOUNT_TYPE_LABELS[a.type])}</option>`).join('')}
        <option value="__new__"${noAccounts ? ' selected' : ''}>+ حساب جديد…</option>
      </select></label>
    <div class="inline-new" data-new="account" ${noAccounts ? '' : 'hidden'}>
      ${noAccounts ? '<p class="field-hint">لا توجد حسابات بعد. أنشئ حسابك الأول هنا، وتُدار الحسابات كاملة لاحقًا من قسم الحسابات.</p>' : ''}
      <label class="field"><span class="field-label">اسم الحساب *</span>
        <input class="input" name="newAccName" maxlength="80" autocomplete="off" placeholder="مثال: محفظتي"></label>
      <div class="field-row">
        <label class="field"><span class="field-label">نوع الحساب</span>
          <select class="input" name="newAccType">${ACCOUNT_TYPES.map((t) => `<option value="${t}">${esc(ACCOUNT_TYPE_LABELS[t])}</option>`).join('')}</select></label>
        <label class="field"><span class="field-label">الرصيد الافتتاحي (ج.م)</span>
          <input class="input" name="newAccOpening" inputmode="decimal" autocomplete="off" placeholder="0"></label>
      </div>
    </div>`;
}

/** يربط قائمة اختيار بصندوق "جديد" المرتبط بها: pairs = [['categoryId','category'], ...] */
export function wireNewToggles(dlg, pairs) {
  for (const [selectName, key] of pairs) {
    const select = dlg.querySelector(`[name="${selectName}"]`);
    const box = dlg.querySelector(`[data-new="${key}"]`);
    if (!select || !box) continue;
    const apply = () => { box.hidden = select.value !== '__new__'; };
    select.addEventListener('change', apply);
    apply();
  }
}

/**
 * يتحقق من بيانات الحساب الجديد (إن اختير) دون إنشائه، ويعيد دالة الإنشاء.
 * الفصل بين التحقق والإنشاء يضمن ألا يُنشأ حساب إذا فشل تحقق باقي الحقول.
 */
export function prepareAccount(f) {
  const id = f.get('accountId');
  if (id !== '__new__') return async () => id;
  const name = String(f.get('newAccName') || '').trim();
  if (!name) fail('أدخل اسم الحساب الجديد.');
  let opening = 0;
  const raw = String(f.get('newAccOpening') || '').trim();
  if (raw) {
    opening = parseAmountToMinor(raw);
    if (opening === null) fail('الرصيد الافتتاحي غير صالح.');
  }
  return async () => (await accountsDb.add({ name, type: f.get('newAccType'), openingBalance: opening })).id;
}
