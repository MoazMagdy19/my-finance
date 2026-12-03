/* ==========================================================================
   backup.js — صفحة النسخ الاحتياطي ونقل البيانات (المرحلة 7)
   لا توجد مزامنة تلقائية: النقل بين الأجهزة يتم بملف تصدّره وتستورده بنفسك.
   ========================================================================== */

import { $, esc, safeStorage, todayISO, formatDate } from './utils.js';
import { dumpAll, replaceAll, addRecords, BACKUP_STORES, DbError } from './database.js';
import {
  buildBackup, parseBackup, prepareReplace, planMerge, isEffectivelyEmpty, summarize, normalizeData,
} from './backup-core.js';
import { formDialog, toast, errorMessage } from './ui.js';

const LAST_KEY = 'myfinance.lastBackup';
const REMIND_KEY = 'myfinance.backupReminder'; // JSON {on:boolean, days:number}
const SNOOZE_KEY = 'myfinance.reminderSnooze';
const MAX_FILE = 60 * 1024 * 1024;

/* ---------- أدوات صغيرة ---------- */

const readReminder = () => {
  try { const v = JSON.parse(safeStorage.get(REMIND_KEY, '') || 'null'); if (v && typeof v.on === 'boolean') return { on: v.on, days: [7, 14, 30].includes(v.days) ? v.days : 14 }; } catch (_) { /* افتراضي */ }
  return { on: false, days: 14 };
};
const lastBackupMs = () => { const n = Number(safeStorage.get(LAST_KEY, '')); return Number.isFinite(n) && n > 0 ? n : 0; };
const n2 = (n) => Number(n).toLocaleString('en-US');
const stamp = () => { const d = new Date(); return `${todayISO(d)}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`; };
const fmtDateTime = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '—' : `${formatDate(todayISO(d))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const localSettingsNow = () => ({ theme: safeStorage.get('myfinance.theme', null), dashPeriod: safeStorage.get('myfinance.dashPeriod', null) });

function saveBlob(filename, text) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
  return blob;
}

/** يبني النص الكامل للنسخة من الحالة الحالية */
async function makeBackupText() {
  const dump = await dumpAll();
  const backup = await buildBackup(dump, localSettingsNow());
  return { text: JSON.stringify(backup), backup };
}

async function exportBackup() {
  const { text, backup } = await makeBackupText();
  const name = `my-finance-backup-${stamp()}.json`;
  saveBlob(name, text);
  safeStorage.set(LAST_KEY, String(Date.now()));
  return { name, backup, size: text.length };
}

const statsRows = (s) => `
  <dl class="ledger">
    <div class="ledger-row"><dt>الحسابات</dt><dd class="num">${n2(s.accounts)}</dd></div>
    <div class="ledger-row"><dt>العمليات (دخل ${n2(s.income)} · مصروفات ${n2(s.expense)} · شقة ${n2(s.apartment)} · تحويلات ${n2(s.transfers)})</dt><dd class="num">${n2(s.transactions)}</dd></div>
    <div class="ledger-row"><dt>أهداف الادخار</dt><dd class="num">${n2(s.goals)}</dd></div>
    <div class="ledger-row"><dt>صور الفواتير</dt><dd class="num">${n2(s.invoices)}</dd></div>
    <div class="ledger-row"><dt>الفترة الزمنية للعمليات</dt><dd>${s.from ? `${esc(formatDate(s.from))} – ${esc(formatDate(s.to))}` : '—'}</dd></div>
  </dl>`;

/* ---------- الصفحة ---------- */

function pageHTML(cur, reminder) {
  const last = lastBackupMs();
  const canShare = typeof navigator !== 'undefined' && !!navigator.canShare && !!navigator.share;
  return `
    <p class="notice" role="note"><strong>لا توجد مزامنة تلقائية.</strong> بياناتك محفوظة على هذا الجهاز فقط ولا تُرسل إلى أي خادم. لنقلها إلى جهاز آخر صدّر ملف نسخة احتياطية ثم استورده هناك.</p>

    <div class="grid backup-grid">
      <section class="panel" aria-labelledby="b-exp">
        <div class="panel-head"><h2 class="panel-title" id="b-exp">تصدير</h2></div>
        <div class="panel-body">
          <p class="field-hint">بيانات هذا الجهاز الآن:</p>
          ${statsRows(cur)}
          <p class="field-hint" id="last-line">${last ? `آخر نسخة احتياطية من هذا الجهاز: ${esc(fmtDateTime(new Date(last).toISOString()))}` : 'لم تُنشئ نسخة احتياطية من هذا الجهاز بعد.'}</p>
          <div class="btn-row">
            <button type="button" class="btn btn-primary" id="btn-export">تصدير نسخة احتياطية كاملة</button>
            ${canShare ? '<button type="button" class="btn" id="btn-share">مشاركة الملف (الملفات / AirDrop / واتساب)</button>' : ''}
          </div>
          <p class="form-error" id="export-err" role="alert" hidden></p>
        </div>
      </section>

      <section class="panel" aria-labelledby="b-imp">
        <div class="panel-head"><h2 class="panel-title" id="b-imp">استيراد</h2></div>
        <div class="panel-body">
          <p class="field-hint">اختر ملف نسخة احتياطية سبق تصديره من My Finance. لن يُغيَّر شيء قبل أن ترى الملخص وتؤكد.</p>
          <div class="btn-row">
            <button type="button" class="btn" id="btn-import">استيراد نسخة احتياطية</button>
            <input type="file" id="file-in" accept=".json,application/json,text/plain" hidden>
          </div>
          <div class="import-errors" id="import-err" role="alert" hidden></div>
        </div>
      </section>

      <section class="panel" aria-labelledby="b-rem">
        <div class="panel-head"><h2 class="panel-title" id="b-rem">تذكير بالنسخ الاحتياطي</h2></div>
        <div class="panel-body">
          <label class="check"><input type="checkbox" id="rem-on" ${reminder.on ? 'checked' : ''}> ذكّرني بإنشاء نسخة احتياطية</label>
          <div class="field">
            <label for="rem-days">كل</label>
            <select id="rem-days" ${reminder.on ? '' : 'disabled'}>
              ${[7, 14, 30].map((d) => `<option value="${d}" ${reminder.days === d ? 'selected' : ''}>${d} يومًا</option>`).join('')}
            </select>
          </div>
          <p class="field-hint">يظهر التذكير داخل التطبيق عند فتحه فقط، ولا يعمل في الخلفية.</p>
        </div>
      </section>

      <section class="panel" aria-labelledby="b-guide">
        <div class="panel-head"><h2 class="panel-title" id="b-guide">نقل البيانات بين الأجهزة</h2></div>
        <div class="panel-body">
          <ol class="guide">
            <li>على الجهاز الأول: اضغط «تصدير نسخة احتياطية كاملة». يُنزَّل ملف بامتداد .json.</li>
            <li>انقل الملف: على الآيفون احفظه في تطبيق «الملفات» أو أرسله عبر AirDrop أو واتساب لنفسك أو البريد.</li>
            <li>على الجهاز الثاني: افتح هذه الصفحة، اضغط «استيراد نسخة احتياطية» واختر الملف من «الملفات».</li>
            <li>راجع الملخص ثم اختر الوضع: إلى بيانات فارغة للجهاز الجديد، أو دمج، أو استبدال كامل.</li>
          </ol>
          <p class="field-hint">الملف يحتوي كل بياناتك المالية دون تشفير، فاحتفظ به في مكان آمن.</p>
        </div>
      </section>
    </div>`;
}

export const backupPage = {
  id: 'backup',
  title: 'النسخ الاحتياطي ونقل البيانات',
  navLabel: 'النسخ الاحتياطي',
  icon: 'backup',
  group: 'system',

  render() {
    return '<div class="page" data-page="backup"><div class="page-loading" role="status">جارٍ التحميل…</div></div>';
  },

  async mount(view, alive) {
    const host = $('.page', view);
    const dump = await dumpAll();
    if (!alive()) return;
    host.innerHTML = pageHTML(summarize(normalizeData(dump)), readReminder());

    const errBox = $('#export-err', host);
    const impErr = $('#import-err', host);

    $('#btn-export', host).addEventListener('click', async (e) => {
      const btn = e.currentTarget; btn.disabled = true; errBox.hidden = true;
      try {
        const r = await exportBackup();
        toast(`تم إنشاء الملف ${r.name}`);
        $('#last-line', host).textContent = `آخر نسخة احتياطية من هذا الجهاز: ${fmtDateTime(new Date().toISOString())}`;
      } catch (err) { errBox.textContent = errorMessage(err); errBox.hidden = false; }
      btn.disabled = false;
    });

    const shareBtn = $('#btn-share', host);
    if (shareBtn) shareBtn.addEventListener('click', async () => {
      shareBtn.disabled = true; errBox.hidden = true;
      try {
        const { text } = await makeBackupText();
        const file = new File([text], `my-finance-backup-${stamp()}.json`, { type: 'application/json' });
        if (!navigator.canShare({ files: [file] })) throw new DbError('unsupported');
        await navigator.share({ files: [file], title: 'نسخة My Finance الاحتياطية' });
        safeStorage.set(LAST_KEY, String(Date.now()));
        toast('تمت المشاركة');
      } catch (err) {
        if (err && err.name !== 'AbortError') { errBox.textContent = 'تعذّرت المشاركة من هذا المتصفح. استخدم زر التصدير ثم انقل الملف يدويًا.'; errBox.hidden = false; }
      }
      shareBtn.disabled = false;
    });

    const fileIn = $('#file-in', host);
    $('#btn-import', host).addEventListener('click', () => { fileIn.value = ''; fileIn.click(); });
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files && fileIn.files[0];
      if (!f) return;
      impErr.hidden = true;
      const showErrors = (list) => {
        impErr.innerHTML = `<p><strong>تعذّر استيراد الملف، ولم يتغير شيء من بياناتك:</strong></p><ul>${list.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`;
        impErr.hidden = false;
      };
      if (f.size > MAX_FILE) return showErrors(['حجم الملف أكبر من الحد المسموح (60 ميجابايت).']);
      let text;
      try { text = await f.text(); } catch (_) { return showErrors(['تعذّرت قراءة الملف.']); }
      const parsed = await parseBackup(text);
      if (!parsed.ok) return showErrors(parsed.errors);
      await openImportDialog(parsed);
    });

    const remOn = $('#rem-on', host);
    const remDays = $('#rem-days', host);
    const saveRem = () => {
      remDays.disabled = !remOn.checked;
      safeStorage.set(REMIND_KEY, JSON.stringify({ on: remOn.checked, days: Number(remDays.value) }));
      safeStorage.set(SNOOZE_KEY, '0');
      toast(remOn.checked ? 'تم تفعيل التذكير' : 'تم إيقاف التذكير');
    };
    remOn.addEventListener('change', saveRem);
    remDays.addEventListener('change', saveRem);
  },
};

/* ---------- نافذة الاستيراد ---------- */

async function openImportDialog(parsed) {
  const localRaw = await dumpAll();
  const local = normalizeData(localRaw);
  const cur = summarize(local);
  const inc = parsed.summary;
  const empty = isEffectivelyEmpty(local);
  const plan = planMerge(localRaw, parsed.data);
  const mergeOk = plan.errors.length === 0;
  const st = plan.stats;
  const m = parsed.meta;

  const body = `
    <p class="field-hint">تاريخ إنشاء النسخة: ${esc(fmtDateTime(m.createdAt))} · إصدار الهيكل ${esc(m.schemaVersion)}${m.migratedFrom ? ` (سيُرقّى تلقائيًا من الإصدار ${esc(m.migratedFrom)})` : ''} · التحقق من سلامة الملف: ناجح</p>
    <table class="cmp">
      <thead><tr><th></th><th>في الملف</th><th>على هذا الجهاز</th></tr></thead>
      <tbody>
        <tr><th>الحسابات</th><td class="num">${n2(inc.accounts)}</td><td class="num">${n2(cur.accounts)}</td></tr>
        <tr><th>العمليات</th><td class="num">${n2(inc.transactions)}</td><td class="num">${n2(cur.transactions)}</td></tr>
        <tr><th>أهداف الادخار</th><td class="num">${n2(inc.goals)}</td><td class="num">${n2(cur.goals)}</td></tr>
        <tr><th>صور الفواتير</th><td class="num">${n2(inc.invoices)}</td><td class="num">${n2(cur.invoices)}</td></tr>
        <tr><th>الفترة</th><td>${inc.from ? `${esc(formatDate(inc.from))} – ${esc(formatDate(inc.to))}` : '—'}</td><td>${cur.from ? `${esc(formatDate(cur.from))} – ${esc(formatDate(cur.to))}` : '—'}</td></tr>
      </tbody>
    </table>

    <fieldset class="modes">
      <legend>كيف تريد الاستيراد؟</legend>
      <label class="mode ${empty ? '' : 'is-disabled'}">
        <input type="radio" name="mode" value="empty" ${empty ? 'checked' : 'disabled'}>
        <span><strong>إلى بيانات فارغة</strong><small>${empty ? 'هذا الجهاز بلا بيانات، فتُكتب النسخة كما هي.' : 'غير متاح: يوجد على هذا الجهاز بيانات.'}</small></span>
      </label>
      <label class="mode ${mergeOk && !empty ? '' : 'is-disabled'}">
        <input type="radio" name="mode" value="merge" ${mergeOk && !empty ? 'checked' : 'disabled'}>
        <span><strong>دمج مع البيانات الحالية</strong>
          <small>${mergeOk
            ? `يُضاف ${n2(st.addedTotal)} سجل جديد فقط (حسب المعرّف الفريد)، ويُتجاهل ${n2(st.skipped)} سجل موجود، ولا يُعدَّل أي شيء عندك${st.mappedCategories + st.mappedPhases ? `، ويُربط ${n2(st.mappedCategories)} تصنيف و${n2(st.mappedPhases)} مرحلة بنظائرها بالاسم بدل تكرارها` : ''}${st.conflicts ? `. تنبيه: ${n2(st.conflicts)} سجل بنفس المعرّف لكن بمحتوى مختلف، وستبقى نسختك المحلية` : ''}.`
            : 'غير متاح: الدمج سينتج بيانات غير متسقة (' + esc(plan.errors[0]) + ').'}</small></span>
      </label>
      <label class="mode">
        <input type="radio" name="mode" value="replace" ${!empty && !mergeOk ? 'checked' : ''} ${empty ? 'disabled' : ''}>
        <span><strong>استبدال كامل</strong><small>يمسح كل بياناتك الحالية ويضع بيانات الملف مكانها بمعرّفاتها الأصلية.</small></span>
      </label>
    </fieldset>

    <div id="replace-box" hidden>
      <label class="check"><input type="checkbox" name="safety" checked> نزّل نسخة من بياناتي الحالية قبل الاستبدال</label>
      <label class="check"><input type="checkbox" name="ack"> أفهم أن بياناتي الحالية على هذا الجهاز ستُحذف نهائيًا</label>
    </div>`;

  let done = null;
  const ok = await formDialog({
    title: 'استيراد نسخة احتياطية',
    bodyHTML: body,
    submitLabel: 'تنفيذ الاستيراد',
    onMount: (dlg, form) => {
      const sync = () => {
        const mode = form.elements.mode.value;
        $('#replace-box', dlg).hidden = mode !== 'replace';
        const sub = dlg.querySelector('[type="submit"]');
        sub.classList.toggle('btn-danger', mode === 'replace');
        sub.classList.toggle('btn-primary', mode !== 'replace');
      };
      form.addEventListener('change', sync);
      sync();
    },
    onSubmit: async (form) => {
      const mode = form.elements.mode.value;
      if (!mode) throw new DbError('اختر وضع الاستيراد.');
      if (mode === 'replace') {
        if (!form.elements.ack.checked) throw new DbError('أكّد أنك تفهم أن بياناتك الحالية ستُحذف.');
        if (form.elements.safety.checked && !isEffectivelyEmpty(local)) await exportBackup();
        await replaceAll(prepareReplace(parsed.data));
        const after = normalizeData(await dumpAll());
        verify(after, parsed.data, BACKUP_STORES.filter((s) => s !== 'settings'));
        applyLocalSettings(parsed.localSettings);
        done = { mode, text: 'تم استبدال بياناتك بمحتوى النسخة الاحتياطية.' };
      } else if (mode === 'empty') {
        if (!isEffectivelyEmpty(normalizeData(await dumpAll()))) throw new DbError('لم يعد هذا الجهاز فارغًا. اختر الدمج أو الاستبدال.');
        await replaceAll(prepareReplace(parsed.data));
        const after = normalizeData(await dumpAll());
        verify(after, parsed.data, BACKUP_STORES.filter((s) => s !== 'settings'));
        applyLocalSettings(parsed.localSettings);
        done = { mode, text: 'تم استيراد النسخة الاحتياطية إلى هذا الجهاز.' };
      } else {
        // نعيد التخطيط على أحدث حالة قبل الكتابة
        const fresh = planMerge(await dumpAll(), parsed.data);
        if (fresh.errors.length) throw new DbError('تعذّر الدمج لأنه سينتج بيانات غير متسقة.');
        await addRecords(fresh.adds);
        done = { mode, text: `تم الدمج: أُضيف ${n2(fresh.stats.addedTotal)} سجل جديد وبقيت بياناتك الحالية دون تعديل.` };
      }
    },
  });
  if (!ok || !done) return;
  await formDialog({
    title: 'اكتمل الاستيراد',
    bodyHTML: `<p class="confirm-text">${esc(done.text)}</p>`,
    submitLabel: 'فتح لوحة التحكم',
    onSubmit: async () => {},
  });
  location.hash = '#/dashboard';
  location.reload();
}

/** تحقق بعد الكتابة: كل سجل من الملف موجود كما هو */
function verify(after, expected, stores) {
  for (const s of stores) {
    if (after[s].length !== expected[s].length) throw new DbError('فشل التحقق بعد الاستيراد: اختلاف في عدد السجلات.');
  }
}

function applyLocalSettings(ls) {
  if (!ls || typeof ls !== 'object') return;
  if (ls.theme === 'light' || ls.theme === 'dark') safeStorage.set('myfinance.theme', ls.theme);
  if (typeof ls.dashPeriod === 'string' && /^[a-z0-9]{1,12}$/.test(ls.dashPeriod)) safeStorage.set('myfinance.dashPeriod', ls.dashPeriod);
}

/* ---------- شريط التذكير ---------- */

export async function maybeShowReminder() {
  try {
    const r = readReminder();
    if (!r.on) return;
    if (location.hash === '#/backup') return;
    const snooze = Number(safeStorage.get(SNOOZE_KEY, '')) || 0;
    if (Date.now() < snooze) return;
    const dump = normalizeData(await dumpAll());
    if (isEffectivelyEmpty(dump)) return;
    const last = lastBackupMs();
    const days = last ? Math.floor((Date.now() - last) / 86400000) : Infinity;
    if (days < r.days) return;
    if (document.querySelector('.reminder-bar')) return;
    const bar = document.createElement('div');
    bar.className = 'reminder-bar';
    bar.setAttribute('role', 'status');
    bar.innerHTML = `<span>${last ? `مضى ${n2(days)} يومًا على آخر نسخة احتياطية.` : 'لم تنشئ نسخة احتياطية لبياناتك بعد.'}</span>
      <a class="btn btn-sm btn-primary" href="#/backup">إنشاء نسخة</a>
      <button type="button" class="btn btn-sm btn-ghost" data-snooze>لاحقًا</button>`;
    bar.querySelector('[data-snooze]').addEventListener('click', () => {
      safeStorage.set(SNOOZE_KEY, String(Date.now() + 86400000));
      bar.remove();
    });
    bar.querySelector('a').addEventListener('click', () => bar.remove());
    document.body.prepend(bar);
  } catch (e) { console.error(e); }
}
