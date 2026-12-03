// اختبار شامل للمرحلة 3: node tests/e2e-phase3.cjs (الخادم المحلي على 8765 + playwright)
const { chromium } = require('playwright');
const SHOTS = process.argv[2] || '';
let fails = 0; const ok = (c, m, x='') => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : '  ' + x)); if (!c) fails++; };
const U = 'http://localhost:8765/index.html';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ar-EG' });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type()==='error' && errs.push(m.text()));
  const txt = (s) => p.textContent(s).then(t => t.replace(/\s+/g,' ').trim());
  const go = async (h) => { await p.goto(U + h); await p.waitForTimeout(350); };
  const submitErr = async () => (await p.locator('dialog .form-error:not([hidden])').count()) ? txt('dialog .form-error') : null;

  await go('#/income');
  ok(await p.locator('.empty-title').first().textContent().then(t=>t.includes('لا يوجد دخل')), 'حالة فارغة للدخل');

  // تحقق المدخلات
  await p.click('[data-act=add]');
  await p.fill('[name=amount]', '-5'); await p.click('dialog [type=submit]');
  ok(!!(await submitErr()), 'رفض مبلغ سالب', await submitErr());
  await p.fill('[name=amount]', 'abc'); await p.click('dialog [type=submit]');
  ok(!!(await submitErr()), 'رفض نص بدل المبلغ');
  await p.fill('[name=amount]', '0'); await p.click('dialog [type=submit]');
  ok(!!(await submitErr()), 'رفض الصفر');
  await p.fill('[name=amount]', '١٢٥٠٫٥'); // أرقام عربية
  await p.click('dialog [type=submit]');
  ok((await submitErr() || '').includes('مصدر'), 'مصدر الدخل مطلوب', await submitErr());
  await p.fill('[name=source]', 'طالب أ');
  await p.click('dialog [type=submit]');
  ok((await submitErr() || '').includes('الحساب'), 'اسم الحساب الجديد مطلوب (لا حسابات)', await submitErr());
  await p.fill('[name=newAccName]', 'كاش'); await p.fill('[name=newAccOpening]', '1000');
  await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok(await p.locator('.tx-row').count() === 1, 'ظهرت عملية الدخل');
  ok((await txt('.strip .stat-value')).includes('1,250.50'), 'إجمالي الدخل 1,250.50', await txt('.strip .stat-value'));

  // مصروف مع تصنيف جديد
  await go('#/expenses');
  await p.click('[data-act=add]');
  const cats = await p.locator('dialog [name=categoryId] option').allTextContents();
  ok(!cats.includes('مصروفات الشقة'), 'تصنيف الشقة مخفي من نموذج المصروف');
  await p.fill('[name=amount]', '300.25');
  await p.selectOption('[name=categoryId]', '__new__'); await p.fill('[name=newCategory]', 'قهوة');
  await p.fill('dialog [name=description]', 'قهوة الصباح');
  await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok(await p.locator('.tx-row').count() === 1, 'ظهر المصروف');
  ok((await txt('.tx-title')).includes('قهوة الصباح'), 'وصف المصروف');

  // لوحة التحكم: 1000 + 1250.50 - 300.25 = 1950.25
  await go('#/dashboard');
  ok((await txt('.balance-figure')).includes('1,950.25'), 'المتاح = 1,950.25', await txt('.balance-figure'));
  const stats = await txt('.balance-stats');
  ok(stats.includes('1,250.50') && stats.includes('300.25') && stats.includes('+950.25'), 'دخل/مصروف/صافي الشهر', stats);
  ok(await p.locator('.tx-row').count() === 2, 'آخر العمليات (2)');
  ok((await txt('.bars')).includes('قهوة'), 'أكثر التصنيفات');

  // تحويل ومصروف شقة مباشرة من قاعدة البيانات: لا يؤثران على الدخل/المصروف (الشقة تُحتسب مرة)
  const r = await p.evaluate(async () => {
    const db = await import('/js/database.js'); const f = await import('/js/finance.js');
    const accs = await db.accountsDb.list(); const cash = accs[0];
    const sav = await db.accountsDb.add({ name: 'مدخرات', type: 'savings', openingBalance: 0 });
    await db.transactionsDb.add({ type: 'transfer', amount: 50000, date: new Date().toISOString().slice(0,10), accountId: cash.id, toAccountId: sav.id });
    const cat = (await db.categoriesDb.list('expense')).find(c => c.name === 'مصروفات الشقة');
    const ph = (await db.phasesDb.list())[0];
    await db.transactionsDb.add({ type: 'expense', amount: 10000, date: new Date().toISOString().slice(0,10), accountId: cash.id, categoryId: cat.id, phaseId: ph.id, expenseKind: 'materials' });
    const [A, T, C] = [await db.accountsDb.list(), await db.transactionsDb.list(), await db.categoriesDb.list()];
    const bal = f.computeBalances(A, T); const dbBal = {};
    for (const a of A) dbBal[a.id] = await db.accountsDb.balance(a.id);
    const same = A.every(a => bal.get(a.id) === dbBal[a.id]);
    return { same, s: f.dashboardSummary({ accounts: A, transactions: T, categories: C }) };
  });
  ok(r.same, 'finance.computeBalances = accountsDb.balance');
  ok(r.s.monthIncome === 125050, 'التحويل لا يؤثر على الدخل');
  ok(r.s.monthExpense === 30025 + 10000, 'المصروف يشمل الشقة مرة واحدة', r.s.monthExpense);
  ok(r.s.apartment === 10000, 'مصروفات الشقة', r.s.apartment);
  ok(r.s.savings === 50000, 'المدخرات = رصيد حساب المدخرات');
  ok(r.s.available === 195025 - 50000 - 10000, 'المتاح بعد تحويل المدخرات ومصروف الشقة', r.s.available);

  // مصروف الشقة في صفحة المصروفات: شارة بلا أزرار تعديل
  await go('#/expenses');
  ok(await p.locator('.badge').count() === 1 && await p.locator('.tx-row:has(.badge) [data-act=edit]').count() === 0, 'مصروف الشقة بلا تعديل هنا');

  // تعديل دخل
  await go('#/income');
  await p.click('[data-act=edit]'); await p.fill('[name=amount]', '2000');
  await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok((await txt('.strip .stat-value')).includes('2,000.00'), 'تعديل الدخل');

  // بحث وتصفية
  await p.fill('[data-f=q]', 'غير موجود'); await p.waitForTimeout(150);
  ok((await txt('#results')).includes('لا توجد نتائج مطابقة'), 'بحث بلا نتائج');
  await p.fill('[data-f=q]', '٢٠٠٠'); await p.waitForTimeout(150);
  ok(await p.locator('.tx-row').count() === 1, 'بحث بأرقام عربية');
  await p.click('[data-act=clear]');

  // حذف بتأكيد
  await p.click('[data-act=delete]');
  ok(await p.locator('dialog').count() === 1, 'نافذة تأكيد الحذف');
  await p.click('dialog [data-cancel].btn'); await p.waitForTimeout(200);
  ok(await p.locator('.tx-row').count() === 1, 'الإلغاء لا يحذف');
  await p.click('[data-act=delete]'); await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok(await p.locator('.tx-row').count() === 0, 'الحذف بعد التأكيد');

  // استمرار البيانات بعد إعادة التحميل
  await go('#/expenses');
  ok(await p.locator('.tx-row').count() === 2, 'البيانات باقية بعد إعادة التحميل');

  if (SHOTS) {
    await go('#/income'); await p.click('[data-act=add]'); await p.waitForTimeout(300);
    await p.screenshot({ path: SHOTS + '/p3-form-d.png' }); await p.keyboard.press('Escape');
    await go('#/expenses'); await p.screenshot({ path: SHOTS + '/p3-exp-d.png' });
    await go('#/dashboard'); await p.screenshot({ path: SHOTS + '/p3-dash-d.png' });
    await p.emulateMedia({ colorScheme: 'dark' }); await p.evaluate(() => document.documentElement.dataset.theme = 'dark');
    await p.setViewportSize({ width: 390, height: 844 });
    await go('#/dashboard'); await p.screenshot({ path: SHOTS + '/p3-dash-m.png' });
    await go('#/expenses'); await p.screenshot({ path: SHOTS + '/p3-exp-m.png' });
    await p.click('[data-act=add]'); await p.waitForTimeout(300); await p.screenshot({ path: SHOTS + '/p3-form-m.png' });
    const ov = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth); ok(!ov, 'لا تمرير أفقي على الهاتف');
  }
  ok(errs.length === 0, 'لا أخطاء في الكونسول', errs.join(' | '));
  console.log(fails ? fails + ' فشل' : 'كل الاختبارات نجحت');
  await b.close(); process.exit(fails ? 1 : 0);
})();
