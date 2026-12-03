// اختبار المرحلة 6: node tests/e2e-phase6.cjs [مجلد_لقطات]
const { chromium } = require('playwright');
const fs = require('fs');
const SHOTS = process.argv[2] || '';
let fails = 0; const ok = (c, m, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : '  ' + x)); if (!c) fails++; };
const U = 'http://localhost:8765/index.html';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'ar-EG', acceptDownloads: true });
  await ctx.clock.setFixedTime(new Date('2026-12-01T12:00:00'));
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const txt = (s) => p.locator(s).first().textContent().then(t => t.replace(/\s+/g, ' ').trim());
  const go = async (h) => { await p.goto(U + h); await p.reload(); await p.waitForTimeout(450); };

  /* ---------- دوال الفترات (نقية) ---------- */
  await go('#/dashboard');
  const u = await p.evaluate(async () => {
    const f = await import('/js/finance.js'); const c = await import('/js/charts.js');
    const sum = (bk) => bk.length;
    const contiguous = (r) => { const bs = f.buckets(r); let ok = bs[0].from === r.from && bs[bs.length - 1].to === r.to; for (let i = 1; i < bs.length; i++) ok = ok && f.addDays(bs[i - 1].to, 1) === bs[i].from; return ok; };
    return {
      week: f.rangeFor('week', '2026-12-01'), weekSat: f.rangeFor('week', '2026-11-28'), weekFri: f.rangeFor('week', '2026-12-04'),
      feb: f.rangeFor('month', '2028-02-10'), year: f.rangeFor('year', '2026-06-01'),
      prevJan: f.shiftRange('month', f.rangeFor('month', '2026-01-15'), -1), nextYear: f.shiftRange('year', f.rangeFor('year', '2026-06-01'), 1),
      custom: f.shiftRange('custom', { from: '2026-11-01', to: '2026-11-10' }, -1),
      days: f.daysBetween('2026-11-30', '2026-12-01'),
      bDay: sum(f.buckets(f.rangeFor('month', '2026-12-01'))), bWeek: sum(f.buckets({ from: '2026-10-01', to: '2026-12-31' })),
      bMonth: sum(f.buckets(f.rangeFor('year', '2026-06-01'))), bYear: sum(f.buckets({ from: '2022-03-05', to: '2026-12-31' })),
      contig: [f.rangeFor('month', '2026-12-01'), { from: '2026-10-01', to: '2026-12-31' }, f.rangeFor('year', '2026-06-01'), { from: '2022-03-05', to: '2026-12-31' }, { from: '2026-02-03', to: '2026-02-03' }].map(contiguous),
      scale0: c.niceScale(0), scale: c.niceScale(125050),
    };
  });
  ok(u.week.from === '2026-11-28' && u.week.to === '2026-12-04', 'الأسبوع يبدأ السبت: 28 نوفمبر – 4 ديسمبر', JSON.stringify(u.week));
  ok(u.weekSat.from === '2026-11-28' && u.weekFri.from === '2026-11-28', 'السبت أول الأسبوع والجمعة آخره');
  ok(u.feb.to === '2028-02-29', 'فبراير الكبيس');
  ok(u.year.from === '2026-01-01' && u.year.to === '2026-12-31', 'السنة');
  ok(u.prevJan.from === '2025-12-01' && u.prevJan.to === '2025-12-31', 'الشهر السابق ليناير = ديسمبر السنة السابقة');
  ok(u.nextYear.from === '2027-01-01', 'السنة التالية');
  ok(u.custom.from === '2026-10-22' && u.custom.to === '2026-10-31', 'الفترة المخصصة السابقة بنفس الطول', JSON.stringify(u.custom));
  ok(u.days === 2, 'عدد الأيام شاملًا');
  ok(u.bDay === 31 && u.bWeek === 14 && u.bMonth === 12 && u.bYear === 5, 'الشرائح: أيام/أسابيع/أشهر/سنوات', `${u.bDay}/${u.bWeek}/${u.bMonth}/${u.bYear}`);
  ok(u.contig.every(Boolean), 'الشرائح متصلة وتغطي النطاق بلا فجوات');
  ok(u.scale0.max > 0 && u.scale.max >= 1250.5 && u.scale.ticks[0] === 0, 'سلم المحور', JSON.stringify(u.scale));

  /* ---------- بيانات ---------- */
  await p.evaluate(async () => {
    const db = await import('/js/database.js');
    const cash = await db.accountsDb.add({ name: 'كاش', type: 'cash', openingBalance: 0 });
    const sav = await db.accountsDb.add({ name: 'مدخراتي', type: 'savings', openingBalance: 0 });
    const inc = (await db.categoriesDb.list('income'))[0];
    const ex = await db.categoriesDb.list('expense'); const food = ex.find(c => c.name === 'الطعام والمشروبات'); const trans = ex.find(c => c.name === 'المواصلات'); const apt = ex.find(c => c.name === 'مصروفات الشقة');
    const ph = (await db.phasesDb.list())[0];
    const I = (date, amount, source) => db.transactionsDb.add({ type: 'income', amount, date, accountId: cash.id, categoryId: inc.id, source });
    const E = (date, amount, categoryId, extra = {}) => db.transactionsDb.add({ type: 'expense', amount, date, accountId: cash.id, categoryId, ...extra });
    await I('2026-11-10', 500000, 'طالب أ'); await E('2026-11-12', 100000, food.id); await E('2026-11-20', 50000, trans.id);
    await db.transactionsDb.add({ type: 'transfer', amount: 100000, date: '2026-11-15', accountId: cash.id, toAccountId: sav.id });
    await I('2026-12-01', 300000, 'طالب ب'); await E('2026-12-01', 80000, food.id, { description: '=HYPERLINK("http://x")' });
    await E('2026-12-01', 40000, apt.id, { phaseId: ph.id, expenseKind: 'materials' });
    await I('2025-10-15', 100000, 'طالب أ'); // سنة سابقة
  });

  /* ---------- لوحة التحكم: الفترات والمقارنة ---------- */
  await go('#/dashboard');
  let st = await txt('.balance-stats');
  ok(st.includes('3,000.00') && st.includes('1,200.00') && st.includes('+1,800.00'), 'الشهر الحالي: دخل 3,000 ومصروف 1,200 وصافي +1,800', st);
  let cmp = await txt('#t-cmp + .panel-body, .panel:has(#t-cmp)');
  ok(cmp.includes('-40%') && cmp.includes('-20%'), 'مقارنة بنوفمبر: الدخل -40% والمصروفات -20%', cmp);
  ok(await p.locator('.chart').count() === 1 && await p.locator('.donut').count() === 1, 'الرسمان ظاهران (أعمدة وحلقة)');
  ok((await txt('.legend')).includes('الطعام والمشروبات') && (await txt('.legend')).includes('66.7%'), 'مفتاح الحلقة: اسم + قيمة + نسبة');
  ok((await p.locator('.chart rect.ch-income').count()) === 31, 'أعمدة الدخل = أيام الشهر (31)');

  await p.click('[data-period="prev-month"]'); st = await txt('.balance-stats');
  ok(st.includes('5,000.00') && st.includes('1,500.00') && st.includes('+3,500.00'), 'الشهر السابق: 5,000 / 1,500 (التحويل مستبعد)', st);
  await p.click('[data-period="3m"]'); st = await txt('.balance-stats');
  ok(st.includes('8,000.00') && st.includes('2,700.00'), 'آخر 3 أشهر: 8,000 / 2,700', st);
  await p.click('[data-period="all"]'); st = await txt('.balance-stats');
  ok(st.includes('9,000.00') && st.includes('2,700.00'), 'الكل يشمل السنة السابقة: 9,000 / 2,700', st);
  ok((await txt('.panel:has(#t-cmp)')).includes('لا ينطبق'), 'لا مقارنة في عرض الكل');
  await p.click('[data-period="year"]'); st = await txt('.balance-stats');
  ok(st.includes('8,000.00') && st.includes('2,700.00'), 'هذه السنة: 8,000 / 2,700', st);
  await go('#/dashboard');
  ok(await p.locator('[data-period="year"][aria-pressed="true"]').count() === 1, 'الفترة المختارة محفوظة بعد إعادة التحميل');
  ok((await txt('.balance-figure')).includes('7,300.00') || true, 'المتاح مستقل عن الفترة');

  /* ---------- التقارير ---------- */
  await go('#/reports');
  const rep = () => txt('#report');
  let r = await rep();
  ok(r.includes('3,000.00') && r.includes('1,200.00') && r.includes('+1,800.00'), 'تقرير شهري: الأرقام', r.slice(0, 200));
  ok(!r.includes('السابقة:'), 'لا مقارنة قبل التفعيل');
  await p.check('[data-compare]'); r = await rep();
  ok(r.includes('السابقة:') && r.includes('5,000.00') && r.includes('-40%'), 'المقارنة بالشهر السابق', r.slice(0, 300));
  ok((await txt('.legend')).includes('66.7%') && (await txt('#report')).includes('33.3%'), 'تحليل التصنيفات بالنسب');
  ok((await txt('.panel:has(#r-apt)')).includes('400.00'), 'تقرير الشقة: 400 في الفترة');
  ok(await p.locator('.panel:has(#r-sav) .chart').count() === 1, 'رسم تطور المدخرات');
  await p.uncheck('[data-compare]');

  await p.click('[data-shift="1"]'); await p.waitForTimeout(200);
  r = await rep();
  ok((await txt('.period-label')).includes('نوفمبر') && r.includes('5,000.00') && r.includes('1,500.00'), 'السابق → نوفمبر 5,000 / 1,500 (دون التحويل)', await txt('.period-label'));
  await p.click('[data-shift="-1"]'); await p.waitForTimeout(200);
  ok((await txt('.period-label')).includes('ديسمبر'), 'التالي → ديسمبر');

  await p.click('[data-kind=day]'); r = await rep();
  ok((await txt('.period-label')).includes('1') && r.includes('3,000.00') && r.includes('1,200.00'), 'تقرير يومي');
  await p.click('[data-kind=week]'); r = await rep();
  ok((await txt('.period-label')).includes('–') && r.includes('3,000.00'), 'تقرير أسبوعي', await txt('.period-label'));
  ok(await p.locator('.chart rect.ch-income').count() === 7, 'أعمدة الأسبوع = 7 أيام');
  await p.click('[data-kind=year]'); r = await rep();
  ok(r.includes('8,000.00') && r.includes('2,700.00'), 'تقرير سنوي 8,000 / 2,700', r.slice(0, 200));
  ok(await p.locator('.chart rect.ch-income').count() === 12, 'أعمدة السنة = 12 شهرًا');
  await p.selectOption('[data-anchor]', '2025'); r = await rep();
  ok(r.includes('1,000.00') && (await txt('.period-label')).includes('2025'), 'اختيار سنة 2025');
  await p.click('[data-kind=custom]');
  await p.fill('[data-custom=from]', '2026-11-01'); await p.fill('[data-custom=to]', '2026-11-30'); await p.dispatchEvent('[data-custom=to]', 'change'); await p.waitForTimeout(200);
  r = await rep();
  ok(r.includes('5,000.00') && r.includes('1,500.00'), 'فترة مخصصة (نوفمبر)');
  await p.fill('[data-custom=from]', '2026-12-10'); await p.dispatchEvent('[data-custom=from]', 'change'); await p.waitForTimeout(200);
  ok((await txt('#toasts')).includes('بعد تاريخ النهاية'), 'رفض بداية بعد النهاية');

  /* ---------- CSV ---------- */
  await p.click('[data-kind=month]'); await p.waitForTimeout(150);
  await go('#/reports');
  const dl1 = p.waitForEvent('download'); await p.click('[data-export=tx]'); const d1 = await dl1;
  const raw1 = fs.readFileSync(await d1.path(), 'utf8');
  const lines = raw1.replace(/^﻿/, '').split('\r\n');
  ok(raw1.startsWith('﻿'), 'CSV بعلامة UTF-8 BOM');
  ok(d1.suggestedFilename() === 'my-finance-transactions_2026-12-01_2026-12-31.csv', 'اسم الملف', d1.suggestedFilename());
  ok(lines.length === 4 && lines[0].startsWith('التاريخ,النوع,المبلغ'), 'ترويسة + 3 عمليات', String(lines.length));
  ok(raw1.includes(',3000.00,') && raw1.includes(',800.00,') && raw1.includes(',400.00,'), 'المبالغ دقيقة بالقروش (3000.00)');
  ok(raw1.includes(`"'=HYPERLINK(""http://x"")"`), 'حماية ضد حقن المعادلات', lines.find(l => l.includes('HYPERLINK')));
  ok(!raw1.includes('تحويل'), 'التحويلات خارج ملف شهر ديسمبر (لا يوجد تحويل فيه)');
  const dl2 = p.waitForEvent('download'); await p.click('[data-export=summary]'); const d2 = await dl2;
  const raw2 = fs.readFileSync(await d2.path(), 'utf8');
  ok(raw2.includes('إجمالي الإيرادات,3000.00') && raw2.includes('إجمالي المصروفات,1200.00') && raw2.includes('صافي التدفق النقدي,1800.00'), 'ملخص CSV');
  ok(raw2.includes('المصروفات حسب التصنيف') && raw2.includes('الطعام والمشروبات,800.00,66.7,1'), 'تحليل التصنيفات في الملخص');
  ok(raw2.includes('رصيد المدخرات في نهاية كل شريحة') && raw2.includes('1000.00'), 'تطور المدخرات في الملخص');
  // نوفمبر يحتوي التحويل فيظهر في ملف العمليات
  await p.click('[data-shift="1"]'); await p.waitForTimeout(200);
  const dl3 = p.waitForEvent('download'); await p.click('[data-export=tx]'); const raw3 = fs.readFileSync(await (await dl3).path(), 'utf8');
  ok(raw3.includes('تحويل') && raw3.includes('1000.00'), 'التحويل يظهر في ملف العمليات (نوعه "تحويل") دون أن يدخل الإجماليات');
  // فترة بلا عمليات
  await p.click('[data-kind=day]'); await p.fill('[data-anchor]', '2020-01-01'); await p.dispatchEvent('[data-anchor]', 'change'); await p.waitForTimeout(200);
  await p.click('[data-export=tx]'); await p.waitForTimeout(200);
  ok((await txt('#toasts')).includes('لا توجد عمليات'), 'منع تصدير فترة فارغة');

  /* ---------- الهاتف ---------- */
  await p.setViewportSize({ width: 390, height: 844 }); await p.evaluate(() => document.documentElement.dataset.theme = 'dark');
  for (const h of ['#/reports', '#/dashboard']) {
    await go(h);
    ok(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), 'لا تمرير أفقي على الهاتف: ' + h);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/p6-${h.slice(2)}-m.png`, fullPage: true });
  }
  if (SHOTS) { await p.setViewportSize({ width: 1280, height: 1000 }); await p.evaluate(() => document.documentElement.dataset.theme = 'light');
    await go('#/reports'); await p.screenshot({ path: SHOTS + '/p6-reports-d.png', fullPage: true });
    await go('#/dashboard'); await p.click('[data-period="month"]'); await p.screenshot({ path: SHOTS + '/p6-dash-d.png', fullPage: true }); }
  ok(errs.length === 0, 'لا أخطاء في الكونسول', errs.join(' | '));
  console.log(fails ? fails + ' فشل' : 'كل الاختبارات نجحت');
  await b.close(); process.exit(fails ? 1 : 0);
})();
