// اختبار المرحلة 4: node tests/e2e-phase4.cjs [مجلد_لقطات]
const { chromium } = require('playwright');
const SHOTS = process.argv[2] || '';
let fails = 0; const ok = (c, m, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : '  ' + x)); if (!c) fails++; };
const U = 'http://localhost:8765/index.html';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'ar-EG' });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const txt = (s) => p.locator(s).first().textContent().then(t => t.replace(/\s+/g, ' ').trim());
  const go = async (h) => { await p.goto(U + h); await p.waitForTimeout(400); };
  const phase = (name) => p.locator('.phase').filter({ has: p.locator('.phase-name', { hasText: name }) });
  const err = async () => (await p.locator('dialog .form-error:not([hidden])').count()) ? txt('dialog .form-error') : null;
  const dbq = (fn, arg) => p.evaluate(fn, arg);

  /* ---------- ترقية قاعدة بيانات v1 → v2 دون فقد بيانات ---------- */
  await p.goto('http://localhost:8765/README.md');
  await p.evaluate(() => new Promise((res, rej) => {
    const r = indexedDB.open('my-finance', 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('accounts', { keyPath: 'id' }).createIndex('type', 'type');
      db.createObjectStore('categories', { keyPath: 'id' }).createIndex('kind', 'kind');
      const t = db.createObjectStore('transactions', { keyPath: 'id' });
      ['date', 'type', 'accountId', 'toAccountId', 'categoryId', 'phaseId', 'goalId'].forEach(i => t.createIndex(i, i));
      db.createObjectStore('apartmentPhases', { keyPath: 'id' }).createIndex('order', 'order');
      db.createObjectStore('savingsGoals', { keyPath: 'id' });
      const s = db.createObjectStore('settings', { keyPath: 'key' });
      s.put({ key: 'schemaVersion', value: 1 });
      r.transaction.objectStore('accounts').put({ id: 'old-acc', name: 'حساب قديم', type: 'cash', openingBalance: 12345, active: true, createdAt: 1, updatedAt: 1 });
      r.transaction.objectStore('apartmentPhases').put({ id: 'old-ph', name: 'مرحلة قديمة', budget: 777, order: 0, createdAt: 1 });
    };
    r.onsuccess = () => { r.result.close(); res(); }; r.onerror = () => rej(r.error);
  }));
  await go('#/apartment');
  const up = await dbq(async () => {
    const db = await import('/js/database.js');
    const acc = await db.accountsDb.get('old-acc');
    return { acc: acc && acc.openingBalance, stores: [...(await db.openDB()).objectStoreNames], ph: (await db.phasesDb.list()).map(x => x.name) };
  });
  ok(up.acc === 12345 && up.stores.includes('invoices') && up.ph.includes('مرحلة قديمة'), 'ترقية v1→v2 تحفظ البيانات وتضيف مخزن الفواتير', JSON.stringify(up));
  await p.goto('http://localhost:8765/README.md'); // صفحة محايدة تُغلق اتصالات القاعدة
  await p.evaluate(() => new Promise(r => { const q = indexedDB.deleteDatabase('my-finance'); q.onsuccess = q.onerror = q.onblocked = () => r(); }));

  /* ---------- الصفحة من الصفر ---------- */
  await go('#/apartment');
  ok(await p.locator('.phase').count() === 12, '12 مرحلة افتراضية');
  ok((await txt('.balance-stats')).includes('—'), 'نسبة الاستهلاك "—" قبل تحديد الميزانية');

  await p.click('[data-act=edit-info]');
  await p.fill('dialog [name=name]', 'شقتي'); await p.fill('dialog [name=area]', '٩٥'); await p.fill('dialog [name=totalBudget]', '100000');
  await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok((await txt('.balance-main')).includes('95') && (await txt('.balance-main')).includes('شقتي'), 'حفظ بيانات الشقة');
  ok((await txt('.balance-stats')).includes('100,000.00'), 'الميزانية الإجمالية');

  await phase('السباكة').locator('[data-act=edit-phase]').click();
  await p.fill('dialog [name=budget]', '10000'); await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  await phase('الكهرباء').locator('[data-act=edit-phase]').click();
  await p.fill('dialog [name=budget]', '5000'); await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok((await txt('#t-prog + .panel-body, .panel:has(#t-prog) .field-hint')).includes('15,000.00'), 'مجموع ميزانيات المراحل');

  // ميزانية سالبة مرفوضة
  await phase('الدهانات').locator('[data-act=edit-phase]').click();
  await p.fill('dialog [name=budget]', '-5'); await p.click('dialog [type=submit]');
  ok(!!(await err()), 'رفض ميزانية سالبة'); await p.click('dialog [data-cancel].btn');

  /* ---------- مصروف مع فاتورة وحساب جديد ---------- */
  await p.click('.page-bar [data-act=add-expense]');
  await p.selectOption('dialog [name=phaseId]', { label: 'السباكة' });
  await p.fill('dialog [name=amount]', '4000'); await p.selectOption('dialog [name=expenseKind]', 'labor');
  await p.fill('dialog [name=vendor]', 'أحمد السباك');
  await p.fill('dialog [name=newAccName]', 'كاش'); await p.fill('dialog [name=newAccOpening]', '50000');
  await p.setInputFiles('dialog [name=invoice]', { name: 'inv.png', mimeType: 'image/png', buffer: PNG });
  await p.click('dialog [type=submit]'); await p.waitForTimeout(600);
  ok(!(await err()), 'حفظ مصروف الشقة', await err());
  ok((await txt('.balance-main')).includes('4,000.00'), 'المدفوع 4,000');
  ok((await txt('.balance-stats')).includes('96,000.00') && (await txt('.balance-stats')).includes('4%'), 'المتبقي 96,000 والاستهلاك 4%');
  ok((await txt('.panel:has(#t-prog)')).includes('26.7%'), 'الإنجاز المالي 26.7%', await txt('.panel:has(#t-prog)'));
  ok((await phase('السباكة').textContent()).includes('40%'), 'نسبة السباكة 40%');
  ok(await p.locator('.alert').count() === 0, 'لا تنبيه ضمن الميزانية');

  let inv = await dbq(async () => { const db = await import('/js/database.js'); return [(await db.getAll('invoices')).length, (await db.transactionsDb.list())[0].hasInvoice]; });
  ok(inv[0] === 1 && inv[1] === true, 'حُفظت الفاتورة في مخزنها وعُلِّمت العملية');

  /* ---------- تجاوز ميزانية المرحلة ---------- */
  await phase('السباكة').locator('[data-act=add-expense]').click();
  ok(await p.locator('dialog [name=phaseId]').inputValue().then(v => v.length > 0), 'اختيار المرحلة مسبقًا من زر المرحلة');
  await p.fill('dialog [name=amount]', '7000'); await p.click('dialog [type=submit]'); await p.waitForTimeout(500);
  ok(await p.locator('.alert.warn').count() === 1, 'تنبيه تجاوز ميزانية مرحلة');
  ok((await txt('.alert.warn')).includes('السباكة') && (await txt('.alert.warn')).includes('1,000.00'), 'التنبيه يذكر المرحلة ومقدار التجاوز', await txt('.alert.warn'));
  ok((await phase('السباكة').textContent()).includes('تجاوز الميزانية'), 'شارة تجاوز');
  ok((await txt('.panel:has(#t-prog)')).includes('66.7%'), 'الإنجاز لا يتجاوز المخطط (66.7%)', await txt('.panel:has(#t-prog)'));

  /* ---------- الفاتورة: عرض/إزالة/عدم وجود يتيم ---------- */
  await phase('السباكة').locator('[data-act=toggle-phase]').click();
  ok(await phase('السباكة').locator('.tx-row').count() === 2, 'سجل المرحلة يعرض العمليتين');
  await phase('السباكة').locator('.tx-row:has([data-act=view-invoice]) [data-act=view-invoice]').click();
  await p.waitForSelector('dialog .invoice-full');
  ok(await p.locator('dialog .invoice-full').getAttribute('src').then(s => s.startsWith('data:image/jpeg')), 'عرض الفاتورة مضغوطة JPEG');
  await p.click('dialog [type=submit]'); await p.waitForTimeout(200);

  await phase('السباكة').locator('.tx-row:has([data-act=view-invoice]) [data-act=edit-expense]').click();
  await p.fill('dialog [name=amount]', '4500'); await p.click('dialog [type=submit]'); await p.waitForTimeout(500);
  inv = await dbq(async () => (await (await import('/js/database.js')).getAll('invoices')).length);
  ok(inv === 1, 'تعديل المبلغ لا يمس الفاتورة');
  await phase('السباكة').locator('.tx-row:has([data-act=view-invoice]) [data-act=edit-expense]').click();
  await p.check('dialog [name=removeInvoice]'); await p.click('dialog [type=submit]'); await p.waitForTimeout(500);
  inv = await dbq(async () => { const db = await import('/js/database.js'); return [(await db.getAll('invoices')).length, (await db.transactionsDb.list()).filter(t => t.hasInvoice).length]; });
  ok(inv[0] === 0 && inv[1] === 0, 'إزالة الفاتورة');

  // رفض ملف غير صورة
  await p.click('.page-bar [data-act=add-expense]');
  await p.fill('dialog [name=amount]', '10'); await p.selectOption('dialog [name=phaseId]', { label: 'الكهرباء' });
  await p.setInputFiles('dialog [name=invoice]', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
  await p.click('dialog [type=submit]'); await p.waitForTimeout(300);
  ok((await err() || '').includes('صورة'), 'رفض ملف غير صورة', await err());
  await p.click('dialog [data-cancel].btn');

  // إضافة بفاتورة ثم حذف العملية → لا فاتورة يتيمة
  await p.click('.page-bar [data-act=add-expense]');
  await p.selectOption('dialog [name=phaseId]', { label: 'الكهرباء' }); await p.fill('dialog [name=amount]', '300');
  await p.setInputFiles('dialog [name=invoice]', { name: 'inv.png', mimeType: 'image/png', buffer: PNG });
  await p.click('dialog [type=submit]'); await p.waitForTimeout(600);
  await phase('الكهرباء').locator('[data-act=toggle-phase]').click();
  await phase('الكهرباء').locator('[data-act=delete-expense]').click(); await p.click('dialog [type=submit]'); await p.waitForTimeout(500);
  inv = await dbq(async () => (await (await import('/js/database.js')).getAll('invoices')).length);
  ok(inv === 0, 'حذف العملية يحذف فاتورتها');

  /* ---------- حذف المراحل ---------- */
  await phase('السباكة').locator('[data-act=delete-phase]').click(); await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok((await txt('#toasts')).includes('عليها مصروفات') || (await txt('#toasts')).includes('لا يمكن'), 'منع حذف مرحلة عليها مصروفات', await txt('#toasts'));
  await phase('الألوميتال').locator('[data-act=delete-phase]').click(); await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok(await p.locator('.phase').count() === 11, 'حذف مرحلة فارغة');
  await p.click('[data-act=add-phase]'); await p.fill('dialog [name=name]', 'الواجهة'); await p.fill('dialog [name=budget]', '2000');
  await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok(await p.locator('.phase').count() === 12, 'إضافة مرحلة');

  /* ---------- تكامل مع المصروفات العامة ولوحة التحكم (مرة واحدة) ---------- */
  // المصروف الآن: 4500 + 7000 = 11500
  await go('#/expenses');
  ok(await p.locator('.badge:has-text("الشقة")').count() === 2, 'مصروفات الشقة في السجل العام بشارة');
  ok((await txt('.strip .stat-value')).includes('11,500.00'), 'إجمالي المصروفات العام = الشقة مرة واحدة', await txt('.strip .stat-value'));
  await go('#/dashboard');
  const st = await txt('.balance-stats');
  ok(st.includes('11,500.00'), 'مصروفات الشهر في اللوحة', st);
  ok((await txt('.balance-figure')).includes('38,500.00'), 'المتاح = 50,000 − 11,500', await txt('.balance-figure'));
  ok((await txt('.ledger')).includes('11,500.00'), 'مصروفات الشقة في الملخص');

  /* ---------- تجاوز الميزانية الإجمالية ---------- */
  await go('#/apartment');
  await p.click('[data-act=edit-info]'); await p.fill('dialog [name=totalBudget]', '10000'); await p.click('dialog [type=submit]'); await p.waitForTimeout(400);
  ok(await p.locator('.alert.danger').count() === 1 && (await txt('.alert.danger')).includes('1,500.00'), 'تنبيه تجاوز الميزانية الإجمالية', await p.locator('.alert.danger').count() ? await txt('.alert.danger') : '');
  ok((await txt('.balance-stats')).includes('تجاوز الميزانية'), 'تسمية "تجاوز الميزانية" بدل المتبقي');

  /* ---------- الاستمرار ---------- */
  await go('#/apartment');
  ok(await p.locator('.phase').count() === 12 && (await txt('.balance-main')).includes('11,500.00'), 'البيانات باقية بعد إعادة التحميل');

  if (SHOTS) {
    await phase('السباكة').locator('[data-act=toggle-phase]').click();
    await p.screenshot({ path: SHOTS + '/p4-d.png', fullPage: true });
    await p.evaluate(() => document.documentElement.dataset.theme = 'dark');
    await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(200);
    await p.screenshot({ path: SHOTS + '/p4-m-dark.png', fullPage: false });
    await p.evaluate(() => scrollTo(0, 700)); await p.screenshot({ path: SHOTS + '/p4-m-dark2.png' });
    await p.click('.page-bar [data-act=add-expense]'); await p.waitForTimeout(300); await p.screenshot({ path: SHOTS + '/p4-form-m.png' });
    const ov = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth); ok(!ov, 'لا تمرير أفقي على الهاتف');
    if (ov) console.log(await p.evaluate(() => { const W = innerWidth, o = []; document.querySelectorAll('body *').forEach(e => { const r = e.getBoundingClientRect(); if (r.width && (r.right > W + 1 || r.left < -1)) o.push(e.tagName + '.' + e.className + ' ' + Math.round(r.left) + '..' + Math.round(r.right)); }); return o.slice(0, 15).join('\n'); }));
  }
  ok(errs.length === 0, 'لا أخطاء في الكونسول', errs.join(' | '));
  console.log(fails ? fails + ' فشل' : 'كل الاختبارات نجحت');
  await b.close(); process.exit(fails ? 1 : 0);
})();
