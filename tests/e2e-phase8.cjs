// اختبار المرحلة 8: node tests/e2e-phase8.cjs
const { chromium } = require('playwright');
let fails = 0; const ok = (c, m, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : '  ' + String(x).slice(0, 300))); if (!c) fails++; };
const U = 'http://localhost:8765/index.html';
(async () => {
  const br = await chromium.launch();
  const mk = async (vp = { width: 1280, height: 900 }, scheme = 'light') => {
    const ctx = await br.newContext({ viewport: vp, locale: 'ar-EG', colorScheme: scheme });
    await ctx.clock.setFixedTime(new Date('2026-12-01T12:00:00'));
    const p = await ctx.newPage(); p.errs = [];
    p.on('pageerror', e => p.errs.push(e.message)); p.on('console', m => m.type() === 'error' && p.errs.push(m.text()));
    return p;
  };
  const go = async (p, h) => { await p.goto(U + h); await p.reload(); await p.waitForTimeout(450); };
  const rows = (p) => p.locator('.ledger-row').evaluateAll(els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim().replace(/(\D)(\d[\d,]*\.\d\d)/, '$1 $2')));

  /* بيانات فارغة */
  const p = await mk();
  await go(p, '#/forecast');
  ok(/غير كافية/.test(await p.locator('.page').textContent()), 'بيانات فارغة: رسالة عدم كفاية');

  /* بيانات بعد شهر التسجيل الأول فقط (لا أشهر مكتملة) */
  await p.evaluate(async () => {
    const db = await import('/js/database.js');
    const a = await db.accountsDb.add({ name: 'كاش', type: 'cash', openingBalance: 0 });
    const inc = (await db.categoriesDb.list('income'))[0];
    await db.transactionsDb.add({ type: 'income', amount: 100000, date: '2026-11-05', accountId: a.id, categoryId: inc.id, source: 'x' });
  });
  await go(p, '#/forecast');
  ok(/غير كافية/.test(await p.locator('.page').textContent()), 'شهر التسجيل الأول لا يُحتسب → بيانات غير كافية');

  /* بيانات كاملة */
  await p.evaluate(async () => {
    const db = await import('/js/database.js');
    for (const t of await db.transactionsDb.list()) await db.transactionsDb.remove(t.id);
    const cash = (await db.accountsDb.list())[0];
    const sav = await db.accountsDb.add({ name: 'مدخراتي', type: 'savings', openingBalance: 0 });
    const inc = (await db.categoriesDb.list('income'))[0];
    const ex = await db.categoriesDb.list('expense'); const food = ex.find(c => c.name === 'الطعام والمشروبات'); const apt = ex.find(c => c.name === 'مصروفات الشقة');
    const ph = (await db.phasesDb.list())[0];
    await db.setSetting('apartment', { name: 'شقتي', area: null, totalBudget: 100000 });
    const I = (date, amount) => db.transactionsDb.add({ type: 'income', amount, date, accountId: cash.id, categoryId: inc.id, source: 's' });
    const E = (date, amount, x = {}) => db.transactionsDb.add({ type: 'expense', amount, date, accountId: cash.id, categoryId: food.id, ...x });
    await I('2026-08-15', 30000);
    await I('2026-09-10', 100000); await E('2026-09-12', 40000);
    await I('2026-10-10', 200000); await E('2026-10-12', 60000);
    const g = await db.goalsDb.add({ name: 'هدف', target: 300000, initialAmount: 0, savingsAccountId: sav.id });
    await db.transactionsDb.add({ type: 'transfer', amount: 50000, date: '2026-10-20', accountId: cash.id, toAccountId: sav.id, goalId: g.id });
    await I('2026-11-10', 150000); await E('2026-11-12', 30000);
    await E('2026-11-15', 20000, { categoryId: apt.id, phaseId: ph.id, expenseKind: 'materials' });
  });
  await go(p, '#/forecast');
  let r = (await rows(p)).join('|');
  ok(/متوسط الدخل 1,500\.00/.test(r) && /متوسط المصروفات 500\.00/.test(r), 'المتوسطات (آب لا يُحتسب)', r);
  ok(/الرصيد المتاح الآن 2,800\.00/.test(r), 'المتاح الآن: التحويل للمدخرات لا يعدّ مصروفًا', r);
  ok(/نهاية هذا الشهر 3,800\.00/.test(r), 'نهاية الشهر', r);
  ok(/بعد 3 أشهر 5,800\.00/.test(r) && /بعد 6 أشهر 8,800\.00/.test(r) && /بعد سنة 14,800\.00/.test(r), 'الإسقاطات 3/6/12', r);
  ok(/خلال 15 شهرًا/.test(await p.locator('.bars').textContent()), 'تقدير الوصول للهدف 15 شهرًا', await p.locator('.bars').textContent());
  ok(await p.locator('svg.chart').count() === 1, 'الرسم يظهر');
  await p.check('#fc-apt'); r = (await rows(p)).join('|');
  ok(/متوسط المصروفات 433\.33/.test(r) && /بعد 3 أشهر 5,200\.01/.test(r), 'خيار الشقة: المتوسط والخصم مرة واحدة والتقريب', r);
  ok(/800\.00/.test(await p.locator('.page').textContent()), 'المتبقي من ميزانية الشقة 800');
  ok(await p.locator('#fc-apt').isChecked(), 'الخيار يبقى مفعّلًا بعد إعادة الرسم');

  /* لا تعديل في البيانات من صفحة التوقع */
  const cnt = await p.evaluate(async () => (await (await import('/js/database.js')).transactionsDb.list()).length);
  ok(cnt === 9, 'صفحة التوقع لا تغيّر البيانات', cnt);

  /* اختبار شامل: كل الصفحات، فاتح/داكن، حاسوب/جوال */
  const routes = ['dashboard', 'income', 'expenses', 'apartment', 'savings', 'accounts', 'reports', 'forecast', 'backup'];
  for (const [vp, scheme, label] of [[{ width: 1280, height: 900 }, 'light', 'حاسوب فاتح'], [{ width: 390, height: 800 }, 'dark', 'جوال داكن']]) {
    const q = await mk(vp, scheme);
    await go(q, '#/dashboard');
    await q.evaluate(async (src) => { const db = await import('/js/database.js'); await db.replaceAll(src); }, await p.evaluate(async () => (await import('/js/database.js')).dumpAll()));
    for (const rt of routes) {
      await go(q, '#/' + rt);
      const o = await q.evaluate(() => ({ ov: document.documentElement.scrollWidth - document.documentElement.clientWidth, loading: !!document.querySelector('.page-loading'), bad: /undefined|NaN|\[object/.test(document.querySelector('#view').textContent) }));
      ok(o.ov <= 0 && !o.loading && !o.bad, `${label} /${rt}: بلا تمرير أفقي ولا NaN/undefined`, JSON.stringify(o));
    }
    if (scheme === 'dark') await q.screenshot({ path: '/tmp/p7/fc-mobile-dark.png' });
    ok(q.errs.length === 0, `${label}: لا أخطاء كونسول`, q.errs.join('|'));
  }
  ok(p.errs.length === 0, 'لا أخطاء كونسول في صفحة التوقعات', p.errs.join('|'));
  await br.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
