/* ==========================================================================
   invoice.js — ضغط صورة الفاتورة وعرضها
   تُصغَّر الصورة (أقصى بُعد 1400px) وتُحفظ JPEG كنص data: داخل IndexedDB.
   ========================================================================== */

import { icon } from './utils.js';
import { formDialog } from './ui.js';
import { DbError } from './database.js';

const MAX_SIDE = 1400;
const QUALITY = 0.72;

export async function compressImage(file) {
  if (!file || !file.type.startsWith('image/')) throw new DbError('اختر ملف صورة صالحًا.', 'VALIDATION');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (_) {
    throw new DbError('تعذّر قراءة الصورة. جرّب صورة بصيغة JPEG أو PNG.', 'VALIDATION');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // خلفية بيضاء للصور الشفافة
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  if (bitmap.close) bitmap.close();
  return canvas.toDataURL('image/jpeg', QUALITY);
}

/** عرض الفاتورة في نافذة */
export function showInvoice(dataUrl, title = 'صورة الفاتورة') {
  return formDialog({
    title,
    bodyHTML: `<img class="invoice-full" alt="صورة الفاتورة" src="${dataUrl}">`,
    submitLabel: 'إغلاق',
    onSubmit: async () => {},
  });
}

export const invoiceIcon = () => icon('image');
