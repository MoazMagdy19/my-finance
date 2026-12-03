// اختبار المرحلة 5: node tests/e2e-phase5.cjs [مجلد_لقطات]
const { chromium } = require('playwright');
const SHOTS = process.argv[2] || '';
let fails = 0; const ok = (c, m, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : '  ' + x)); if (!c) fails++; };
const U = 'http://localhost:8765/index.html';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'ar-EG' });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const txt = (s) => p.locator(s).first().textContent().then(t => t.replace(/\s+/g, ' ').trim());
  const go = async (h) => { await p.goto(U + h); await p.waitForTimeout(400); };
  const err = async () => (await p.locator('dialog .form-error:not([hidden])').count()) ? txt('dialog .form-error') : null;
  const submit = async () => { await p.click('dialog [type=submit]'); await p.waitForTimeout(450); };
  const pick = async (sel, frag) => { const v = await p.evaluate(([s, f]) => [...document.querySelectorAll(`dialog [name=${s}] option`)].find(o => o.textContent.includes(f))?.value, [sel, frag]); await p.selectOption(`dialog [name=${sel}]`, v); };
  const acc = (n) => p.locator('.account').filter({ has: p.locator('.account-name', { hasText: n }) });
  const goal = (n) => p.locator('.goal').filter({ has: p.locator('.phase-name', { hasText: n }) });
  const toast = async () => (await p.locator('#toasts .toast').last().textContent().catch(() => '')) || '';
  const addAccount = async (name, type, opening) => {
    await p.click('[data-act=add-account]'); await p.fill('dialog [name=name]', name);
    await p.selectOption('dialog [name=type]', type); await p.fill('dialog [name=opening]', opening); await submit();
  };

  /* ---------- الحسابات ---------- */
  await go('#/accounts');
  ok((await txt('.empty-title')).includes('لا توجد حسابات'), 'حالة فارغة للحسابات');
  await addAccount('كاش', 'cash', '5000'); await addAccount('بنك', 'bank', '20000'); await addAccount('مدخراتي', 'savings', '');
  ok(await p.locator('.account').count() === 3, 'ثلاثة حسابات');
  ok((await txt('.strip')).includes('25,000.00'), 'إجمالي الأرصدة 25,000', await txt('.strip'));

  await p.click('[data-act=add-account]'); await p.fill('dialog [name=name]', 'x'); await p.fill('dialog [name=opening]', 'abc'); await submit();
  ok(!!(await err()), 'رفض رصيد افتتاحي غير صالح'); await p.click('dialog [data-cancel].btn');

  // تحويل
  await p.click('.page-bar [data-act=transfer]');
  await pick('accountId', 'كاش'); await pick('toAccountId', 'كاش'); await p.fill('dialog [name=amount]', '100'); await submit();
  ok((await err() || '').includes('نفس الحساب'), 'رفض التحويل لنفس الحساب', await err());
  await pick('toAccountId', 'بنك'); await p.fill('dialog [name=amount]', '-3'); await submit();
  ok(!!(await err()), 'رفض مبلغ سالب');
  await p.fill('dialog [name=amount]', '1000'); await submit();
  ok((await acc('كاش').textContent()).includes('4,000.00') && (await acc('بنك').textContent()).includes('21,000.00'), 'أرصدة بعد التحويل');
  ok((await txt('.strip')).includes('25,000.00'), 'الإجمالي لا يتغير بالتحويل');
  await p.locator('.tx-row [data-act=edit-transfer]').click(); await p.fill('dialog [name=amount]', '1500'); await submit();
  ok((await acc('كاش').textContent()).includes('3,500.00') && (await acc('بنك').textContent()).includes('21,500.00'), 'تعديل التحويل يعدّل الأرصدة');

  // إيقاف/تفعيل
  await acc('بنك').locator('[data-act=toggle-account]').click(); await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok((await txt('.strip')).includes('3,500.00') && (await acc('بنك').textContent()).includes('موقوف'), 'الحساب الموقوف خارج الإجمالي');
  await p.click('.page-bar [data-act=transfer]');
  ok(!(await p.locator('dialog [name=toAccountId]').innerHTML()).includes('بنك'), 'الحساب الموقوف غير متاح للتحويل'); await p.click('dialog [data-cancel].btn');
  await acc('بنك').locator('[data-act=toggle-account]').click(); await p.waitForTimeout(400);
  ok(!(await acc('بنك').textContent()).includes('موقوف'), 'إعادة التفعيل');

  // حذف
  await acc('كاش').locator('[data-act=delete-account]').click(); await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok((await toast()).includes('عليه عمليات'), 'منع حذف حساب عليه عمليات', await toast());
  await addAccount('مؤقت', 'other', '');
  await acc('مؤقت').locator('[data-act=delete-account]').click(); await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok(await p.locator('.account').count() === 3, 'حذف حساب بلا عمليات');

  /* ---------- الأهداف ---------- */
  await go('#/savings');
  ok((await txt('.empty-title')).includes('لا توجد أهداف'), 'حالة فارغة للأهداف');
  await p.click('.page-bar [data-act=add-goal]');
  await p.fill('dialog [name=name]', 'صندوق الطوارئ'); await p.fill('dialog [name=target]', '10000');
  await pick('savingsAccountId', 'مدخراتي'); await submit();
  ok(await p.locator('.goal').count() === 1, 'إنشاء هدف');

  await goal('الطوارئ').locator('[data-act=deposit]').click();
  await pick('accountId', 'كاش'); await p.fill('dialog [name=amount]', '3000'); await submit();
  ok((await goal('الطوارئ').textContent()).includes('30%'), 'نسبة الإنجاز 30%', await goal('الطوارئ').textContent());
  ok((await txt('.balance-main')).includes('3,000.00') && (await txt('.balance-stats')).includes('غير مخصص'), 'إجمالي المدخرات 3,000');

  await goal('الطوارئ').locator('[data-act=withdraw]').click();
  await pick('toAccountId', 'بنك'); await p.fill('dialog [name=amount]', '4000'); await submit();
  ok((await err() || '').includes('أكبر'), 'رفض سحب أكبر من رصيد الهدف', await err());
  await p.fill('dialog [name=amount]', '1000'); await submit();
  ok((await goal('الطوارئ').textContent()).includes('20%'), 'بعد السحب 20%');

  // حماية السجل
  await goal('الطوارئ').locator('[data-act=toggle-goal]').click();
  ok(await goal('الطوارئ').locator('.tx-row').count() === 2, 'سجل الهدف');
  await goal('الطوارئ').locator('.tx-row').filter({ hasText: 'إيداع' }).locator('[data-act=delete-transfer]').click();
  await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok((await toast()).includes('سحوبات لاحقة'), 'منع حذف إيداع تعتمد عليه سحوبات', await toast());
  await goal('الطوارئ').locator('[data-act=delete-goal]').click(); await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok((await toast()).includes('لا يمكن حذف هدف'), 'منع حذف هدف عليه عمليات', await toast());

  // هدف ثانٍ مع حساب مدخرات جديد
  await p.click('.page-bar [data-act=add-goal]');
  await p.fill('dialog [name=name]', 'معدات العمل'); await p.fill('dialog [name=target]', '2000'); await p.fill('dialog [name=initial]', '500');
  await pick('savingsAccountId', 'جديد'); await submit();
  ok((await err() || '').includes('اسم حساب'), 'اسم حساب المدخرات الجديد مطلوب', await err());
  await p.fill('dialog [name=newSavName]', 'مدخرات العمل'); await submit();
  ok(await p.locator('.goal').count() === 2, 'هدف ثانٍ بحساب جديد');
  ok((await txt('.balance-main')).includes('2,500.00'), 'إجمالي المدخرات 2,500 (2,000 + 500)', await txt('.balance-main'));
  ok(await p.locator('.alert.warn').count() === 0, 'لا تنبيه: غير المخصص = 0');

  // تحقيق الهدف مع سحب كاش للسالب (مسموح)
  await goal('معدات').locator('[data-act=deposit]').click(); await pick('accountId', 'كاش'); await p.fill('dialog [name=amount]', '1500'); await submit();
  ok((await goal('معدات').textContent()).includes('تحقق الهدف') && (await goal('معدات').textContent()).includes('100%'), 'تحقق الهدف');

  /* ---------- سلامة على مستوى القاعدة ---------- */
  const r = await p.evaluate(async () => {
    const db = await import('/js/database.js'); const f = await import('/js/finance.js');
    const rej = async (fn) => { try { await fn(); return 'accepted'; } catch (e) { return e.code; } };
    const [A, T, G, C] = [await db.accountsDb.list(), await db.transactionsDb.list(), await db.goalsDb.list(), await db.categoriesDb.list()];
    const g1 = G.find(g => g.name.includes('الطوارئ')); const g2 = G.find(g => g.name.includes('معدات'));
    const cash = A.find(a => a.name === 'كاش'); const bank = A.find(a => a.name === 'بنك');
    const bal = f.computeBalances(A, T); const same = [];
    for (const a of A) same.push(bal.get(a.id) === await db.accountsDb.balance(a.id));
    const s = f.dashboardSummary({ accounts: A, transactions: T, categories: C });
    return {
      same: same.every(Boolean),
      changeAcc: await rej(() => db.goalsDb.update(g1.id, { savingsAccountId: g2.savingsAccountId })),
      typeChange: await rej(() => db.accountsDb.update(g1.savingsAccountId, { type: 'cash' })),
      delSavAcc: await rej(() => db.accountsDb.remove(g2.savingsAccountId)),
      goalToWrongAcc: await rej(() => db.transactionsDb.add({ type: 'transfer', amount: 1, date: '2026-12-01', accountId: cash.id, toAccountId: bank.id, goalId: g1.id })),
      notSavingsGoal: await rej(() => db.goalsDb.add({ name: 'x', target: 100, initialAmount: 0, savingsAccountId: bank.id })),
      lowerInitial: await rej(() => db.goalsDb.update(g1.id, { initialAmount: -5 })),
      income: s.monthIncome, expense: s.monthExpense, savings: s.savings, available: s.available,
      cashBal: bal.get(cash.id),
    };
  });
  ok(r.same, 'computeBalances = accountsDb.balance لكل الحسابات');
  ok(r.changeAcc === 'VALIDATION', 'منع تغيير حساب هدف عليه عمليات');
  ok(r.typeChange === 'VALIDATION', 'منع تغيير نوع حساب مربوط بهدف');
  ok(r.delSavAcc === 'VALIDATION', 'منع حذف حساب مربوط بهدف');
  ok(r.goalToWrongAcc === 'VALIDATION', 'منع تحويل مرتبط بهدف بين حسابين لا يخصانه');
  ok(r.notSavingsGoal === 'VALIDATION', 'الهدف يتطلب حساب مدخرات');
  ok(r.lowerInitial === 'VALIDATION', 'رفض مبلغ ابتدائي سالب');
  ok(r.income === 0 && r.expense === 0, 'التحويلات والمدخرات لا تدخل الدخل/المصروفات', `${r.income}/${r.expense}`);
  ok(r.savings === 400000, 'المدخرات في اللوحة = 4,000 (هدف 2,000 + هدف 2,000)', r.savings);
  ok(r.cashBal === 5000_00 - 1500_00 - 3000_00 - 1500_00, 'الكاش يصبح سالبًا ومسموحًا (-1,000)', r.cashBal);
  ok(r.available === r.cashBal + 21500_00 + 1000_00, 'المتاح = كاش + بنك', r.available);

  await go('#/accounts');
  ok((await acc('كاش').textContent()).includes('-1,000.00') && await acc('كاش').locator('.tone-expense').count() === 1, 'الرصيد السالب بالأحمر');
  await go('#/dashboard');
  ok((await txt('.ledger')).includes('4,000.00'), 'إجمالي المدخرات في لوحة التحكم');
  ok((await txt('.balance-stats')).includes('0.00'), 'دخل ومصروفات الشهر صفر');

  if (SHOTS) {
    await go('#/savings'); await goal('الطوارئ').locator('[data-act=toggle-goal]').click();
    await p.screenshot({ path: SHOTS + '/p5-sav-d.png', fullPage: true });
    await go('#/accounts'); await p.screenshot({ path: SHOTS + '/p5-acc-d.png', fullPage: true });
    await p.evaluate(() => document.documentElement.dataset.theme = 'dark'); await p.setViewportSize({ width: 390, height: 844 });
    await go('#/savings'); await p.screenshot({ path: SHOTS + '/p5-sav-m.png', fullPage: true });
    await go('#/accounts'); await p.screenshot({ path: SHOTS + '/p5-acc-m.png', fullPage: true });
    ok(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), 'لا تمرير أفقي على الهاتف');
  }
  ok(errs.length === 0, 'لا أخطاء في الكونسول', errs.join(' | '));
  console.log(fails ? fails + ' فشل' : 'كل الاختبارات نجحت');
  await b.close(); process.exit(fails ? 1 : 0);
})();
