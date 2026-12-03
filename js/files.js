/* ==========================================================================
   files.js — CSV وتنزيل الملفات (يُعاد استخدامه في النسخ الاحتياطي لاحقًا)
   ========================================================================== */

/**
 * خلية CSV: تُحاط بعلامات اقتباس وتُهرَّب الاقتباسات.
 * الخلايا النصية التي تبدأ بـ = + - @ أو مسافة تحكم تُسبق بفاصلة عليا لمنع تنفيذها كمعادلة في Excel.
 * الأعداد (من نوع number) تُكتب كما هي.
 */
export function csvCell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export const toCSV = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n');

/** قروش → نص عشري دقيق بدون أعداد عائمة: 125050 → "1250.50" */
export function minorToDecimal(minor) {
  const n = Math.trunc(minor);
  const abs = Math.abs(n);
  return `${n < 0 ? '-' : ''}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** تنزيل نص كملف. BOM يجعل Excel يقرأ العربية UTF-8 بشكل صحيح */
export function downloadText(filename, text, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob(['﻿', text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
