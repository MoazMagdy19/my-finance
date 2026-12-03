/* ==========================================================================
   ui.js — مكوّنات واجهة مشتركة: نافذة نموذج، نافذة تأكيد، إشعار قصير
   تعتمد على عنصر <dialog> الأصلي (إدارة التركيز وزر Esc مدمجة).
   ========================================================================== */

import { esc, icon } from './utils.js';
import { DbError } from './database.js';

/** رسالة مناسبة للعرض من أي خطأ */
export function errorMessage(err) {
  if (err instanceof DbError) return err.message;
  console.error(err);
  return 'حدث خطأ غير متوقع، لم يتم حفظ أي تغيير.';
}

/**
 * نافذة نموذج. onSubmit(form) تُرمي DbError لعرض الرسالة وإبقاء النافذة مفتوحة.
 * تُعيد Promise<boolean>: true إذا تم الحفظ.
 */
export function formDialog({ title, bodyHTML, submitLabel = 'حفظ', danger = false, onMount, onSubmit }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'modal';
    dlg.innerHTML = `
      <form class="modal-form" novalidate>
        <header class="modal-head">
          <h2>${esc(title)}</h2>
          <button type="button" class="icon-btn" data-cancel aria-label="إغلاق">${icon('close')}</button>
        </header>
        <div class="modal-body">
          ${bodyHTML}
          <p class="form-error" role="alert" hidden></p>
        </div>
        <footer class="modal-foot">
          <button type="button" class="btn btn-ghost" data-cancel>إلغاء</button>
          <button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}">${esc(submitLabel)}</button>
        </footer>
      </form>`;
    document.body.append(dlg);

    const form = dlg.querySelector('form');
    const errEl = dlg.querySelector('.form-error');
    const submitBtn = dlg.querySelector('[type="submit"]');

    dlg.addEventListener('click', (e) => {
      if (e.target === dlg || e.target.closest('[data-cancel]')) dlg.close('cancel');
    });
    dlg.addEventListener('close', () => {
      const ok = dlg.returnValue === 'ok';
      dlg.remove();
      resolve(ok);
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submitBtn.disabled) return;
      errEl.hidden = true;
      submitBtn.disabled = true;
      try {
        await onSubmit(form, dlg);
        dlg.close('ok');
      } catch (err) {
        errEl.textContent = errorMessage(err);
        errEl.hidden = false;
        errEl.scrollIntoView({ block: 'nearest' });
        submitBtn.disabled = false;
      }
    });

    dlg.showModal();
    if (onMount) onMount(dlg, form);
    const first = dlg.querySelector('[autofocus], .modal-body input:not([type=hidden]), .modal-body select');
    if (first && !matchMedia('(pointer: coarse)').matches) first.focus();
  });
}

/** نافذة تأكيد (للحذف مثلًا). تُعيد Promise<boolean> */
export function confirmDialog({ title, message, confirmLabel = 'تأكيد', danger = true }) {
  return formDialog({
    title,
    bodyHTML: `<p class="confirm-text">${esc(message)}</p>`,
    submitLabel: confirmLabel,
    danger,
    onSubmit: async () => {},
  });
}

/** إشعار قصير أسفل الشاشة */
export function toast(message, kind = 'ok') {
  let host = document.getElementById('toasts');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toasts';
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    document.body.append(host);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.textContent = message;
  host.append(el);
  setTimeout(() => { el.classList.add('is-leaving'); setTimeout(() => el.remove(), 250); }, 2800);
}
