// اختبار المرحلة 7: node tests/e2e-phase7.cjs
const { chromium } = require('playwright');
const fs = require('fs'); const crypto = require('crypto');
let fails = 0; const ok = (c, m, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : '  ' + String(x).slice(0, 300))); if (!c) fails++; };
const U = 'http://localhost:8765/index.html';
const TMP = '/tmp/p7'; fs.mkdirSync(TMP, { recursive: true });
const sha = (o) => 'sha256:' + crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');
const reseal = (b) => { b.checksum = sha(b.data); return b; };

(async () => {
  const br = await chromium.launch();
  const mk = async (vp = { width: 1280, height: 1000 }) => {
    const ctx = await br.newContext({ viewport: vp, locale: 'ar-EG', acceptDownloads: true });
    await ctx.clock.setFixedTime(new Date('2026-12-01T12:00:00'));
    const p = await ctx.newPage(); p.errs = [];
    p.on('pageerror', e => p.errs.push(e.message)); p.on('console', m => m.type() === 'error' && p.errs.push(m.text()));
    return { ctx, p };
  };
  const go = async (p, h) => { await p.goto(U + h); await p.reload(); await p.waitForTimeout(450); };
  const dump = (p) => p.evaluate(async () => { const d = await import('/js/database.js'); return d.dumpAll(); });

  /* ---------- SHA-256 ---------- */
  const A = await mk(); const pa = A.p;
  await go(pa, '#/backup');
  const h = await pa.evaluate(async () => {
    const c = await import('/js/backup-core.js'); const s = 'مرحبا My Finance ' + 'x'.repeat(300);
    return { abc: c.sha256Fallback('abc'), fb: c.sha256Fallback(s), sub: await c.sha256Hex(s), empty: c.sha256Fallback('') };
  });
  ok(h.abc === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'SHA-256 البديل يطابق المتجه القياسي');
  ok(h.fb === h.sub && h.sub === crypto.createHash('sha256').update('مرحبا My Finance ' + 'x'.repeat(300)).digest('hex'), 'SHA-256 للنص العربي يطابق Node وSubtleCrypto');
  ok(h.empty === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'SHA-256 للنص الفارغ');

  /* ---------- صفحة فارغة + بيانات ---------- */
  ok(/لا توجد مزامنة تلقائية/.test(await pa.locator('.notice').textContent()), 'تنبيه عدم وجود مزامنة تلقائية ظاهر');
  await pa.evaluate(async () => {
    const db = await import('/js/database.js');
    const cash = await db.accountsDb.add({ name: 'كاش', type: 'cash', openingBalance: 100000 });
    const sav = await db.accountsDb.add({ name: 'مدخراتي', type: 'savings', openingBalance: 0 });
    const inc = (await db.categoriesDb.list('income'))[0];
    const ex = await db.categoriesDb.list('expense'); const apt = ex.find(c => c.name === 'مصروفات الشقة'); const food = ex.find(c => c.name === 'الطعام والمشروبات');
    const ph = (await db.phasesDb.list())[0];
    await db.transactionsDb.add({ type: 'income', amount: 500050, date: '2026-11-10', accountId: cash.id, categoryId: inc.id, source: 'طالب' });
    await db.transactionsDb.add({ type: 'expense', amount: 12345, date: '2026-11-12', accountId: cash.id, categoryId: food.id, description: 'غداء' });
    await db.transactionsDb.add({ type: 'expense', amount: 40000, date: '2026-11-13', accountId: cash.id, categoryId: apt.id, phaseId: ph.id, expenseKind: 'materials' });
    const g = await db.goalsDb.add({ name: 'هدف', target: 1000000, initialAmount: 0, savingsAccountId: sav.id });
    await db.transactionsDb.add({ type: 'transfer', amount: 100000, date: '2026-11-15', accountId: cash.id, toAccountId: sav.id, goalId: g.id });
    const png = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
    await db.transactionsDb.add({ type: 'expense', amount: 5000, date: '2026-11-16', accountId: cash.id, categoryId: food.id, description: 'بفاتورة' }, { invoice: png }).catch(() => {});
  });
  const base = await dump(pa);
  await go(pa, '#/backup');
  ok((await pa.locator('.ledger').first().textContent()).includes('2'), 'إحصاءات الجهاز تظهر');

  /* ---------- التصدير ---------- */
  const [dl] = await Promise.all([pa.waitForEvent('download'), pa.click('#btn-export')]);
  const file = TMP + '/' + dl.suggestedFilename(); await dl.saveAs(file);
  ok(/^my-finance-backup-\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(dl.suggestedFilename()), 'اسم الملف', dl.suggestedFilename());
  const raw = fs.readFileSync(file, 'utf8'); const bk = JSON.parse(raw);
  ok(bk.app === 'my-finance' && bk.schemaVersion === 2 && !!bk.createdAt && bk.checksum === sha(bk.data), 'بنية الملف والبصمة (محسوبة بـ Node)');
  ok(bk.counts.accounts === base.accounts.length && bk.counts.transactions === base.transactions.length, 'العدادات تطابق القاعدة');
  ok(JSON.stringify(Object.keys(bk.data)) === JSON.stringify(['accounts', 'categories', 'transactions', 'apartmentPhases', 'savingsGoals', 'settings', 'invoices']), 'كل المخازن موجودة');
  ok(!!(await pa.evaluate(() => localStorage.getItem('myfinance.lastBackup'))), 'تسجيل وقت آخر نسخة');

  /* ---------- النقل إلى جهاز جديد (استيراد إلى فارغ) ---------- */
  const B = await mk(); const pb = B.p;
  await go(pb, '#/backup');
  await pb.setInputFiles('#file-in', file);
  await pb.waitForSelector('dialog.modal[open]');
  ok(await pb.locator('input[value=empty]').isChecked(), 'الوضع الافتراضي: إلى بيانات فارغة');
  ok(await pb.locator('input[value=merge]').isDisabled(), 'الدمج معطل على جهاز فارغ');
  ok(/ناجح/.test(await pb.locator('dialog .field-hint').first().textContent()), 'ملخص يذكر نجاح التحقق من السلامة');
  await pb.click('dialog [type=submit]');
  await pb.waitForSelector('dialog .confirm-text');
  await pb.click('dialog [type=submit]'); await pb.waitForTimeout(900);
  const dumpB = await dump(pb);
  const canon = (v) => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v;
  const norm = (d) => JSON.stringify(canon(['accounts', 'categories', 'transactions', 'apartmentPhases', 'savingsGoals', 'invoices'].map(k => d[k].slice().sort((a, b) => a.id < b.id ? -1 : 1))));
  ok(norm(dumpB) === norm(base), 'البيانات على الجهاز الجديد مطابقة تمامًا مع المعرّفات الأصلية');
  ok(pb.url().endsWith('#/dashboard'), 'العودة إلى لوحة التحكم');
  const dashA = await (async () => { await go(pa, '#/dashboard'); return pa.locator('.balance-figure').textContent(); })();
  const dashB = await pb.locator('.balance-figure').textContent();
  ok(dashA.trim() === dashB.trim(), 'الرصيد المتاح متطابق بين الجهازين', dashA + ' / ' + dashB);

  /* ---------- الدمج ---------- */
  await pa.evaluate(async () => {
    const db = await import('/js/database.js'); const acc = (await db.accountsDb.list())[0];
    const cat = (await db.categoriesDb.list('expense'))[0];
    await db.transactionsDb.add({ type: 'expense', amount: 7777, date: '2026-11-20', accountId: acc.id, categoryId: cat.id, description: 'جديدة من الجهاز أ' });
  });
  const [dl2] = await Promise.all([pa.waitForEvent('download'), (async () => { await go(pa, '#/backup'); await pa.click('#btn-export'); })()]);
  const file2 = TMP + '/second.json'; await dl2.saveAs(file2);
  await go(pb, '#/backup');
  const beforeMerge = await dump(pb);
  await pb.setInputFiles('#file-in', file2); await pb.waitForSelector('dialog.modal[open]');
  ok(await pb.locator('input[value=empty]').isDisabled() && await pb.locator('input[value=merge]').isChecked(), 'جهاز به بيانات: الدمج افتراضي والفارغ معطل');
  await pb.click('dialog [type=submit]'); await pb.waitForSelector('dialog .confirm-text'); await pb.click('dialog [type=submit]'); await pb.waitForTimeout(900);
  const afterMerge = await dump(pb);
  ok(afterMerge.transactions.length === beforeMerge.transactions.length + 1, 'الدمج أضاف عملية واحدة فقط');
  ok(afterMerge.categories.length === beforeMerge.categories.length && afterMerge.apartmentPhases.length === beforeMerge.apartmentPhases.length, 'لا تكرار للتصنيفات والمراحل');
  ok(new Set(afterMerge.transactions.map(t => t.id)).size === afterMerge.transactions.length, 'لا معرّفات مكررة');
  // دمج نفس الملف مرة ثانية = لا شيء جديد
  await go(pb, '#/backup'); await pb.setInputFiles('#file-in', file2); await pb.waitForSelector('dialog.modal[open]');
  ok(/يُضاف 0 سجل/.test(await pb.locator('.mode').nth(1).textContent()), 'إعادة دمج نفس الملف لا تضيف شيئًا');
  await pb.click('dialog [data-cancel]'); await pb.waitForTimeout(200);

  /* ---------- الاستبدال + نسخة أمان ---------- */
  await pb.setInputFiles('#file-in', file); await pb.waitForSelector('dialog.modal[open]');
  await pb.check('input[value=replace]');
  await pb.click('dialog [type=submit]');
  ok(/أكّد/.test(await pb.locator('dialog .form-error').textContent()), 'الاستبدال يتطلب إقرارًا صريحًا');
  ok((await dump(pb)).transactions.length === afterMerge.transactions.length, 'لم يتغير شيء قبل الإقرار');
  await pb.check('input[name=ack]');
  const [safety] = await Promise.all([pb.waitForEvent('download'), pb.click('dialog [type=submit]')]);
  const sf = JSON.parse(fs.readFileSync(await (async () => { const f = TMP + '/safety.json'; await safety.saveAs(f); return f; })(), 'utf8'));
  ok(sf.counts.transactions === afterMerge.transactions.length, 'نسخة الأمان تحتوي البيانات القديمة');
  await pb.waitForSelector('dialog .confirm-text'); await pb.click('dialog [type=submit]'); await pb.waitForTimeout(900);
  ok((await dump(pb)).transactions.length === base.transactions.length, 'الاستبدال أعاد البيانات إلى حالة الملف');

  /* ---------- رفض الملفات الفاسدة ---------- */
  const bad = async (name, content) => {
    const f = TMP + '/' + name; fs.writeFileSync(f, content);
    const before = JSON.stringify(await dump(pb)); await go(pb, '#/backup');
    await pb.setInputFiles('#file-in', f); await pb.waitForTimeout(400);
    const shown = !(await pb.locator('#import-err').isHidden()); const dlg = await pb.locator('dialog[open]').count();
    ok(shown && dlg === 0 && JSON.stringify(await dump(pb)) === before, 'مرفوض بلا تغيير: ' + name, await pb.locator('#import-err').textContent());
    return pb.locator('#import-err').textContent();
  };
  await bad('notjson.json', '{ هذا ليس json');
  await bad('other.json', JSON.stringify({ app: 'other', schemaVersion: 2, data: {}, checksum: 'x' }));
  const mut = (fn, seal = true) => { const o = JSON.parse(raw); fn(o); return JSON.stringify(seal ? reseal(o) : o); };
  ok(/أحدث/.test(await bad('v99.json', mut(o => { o.schemaVersion = 99; }))), 'رسالة الإصدار الأحدث');
  ok(/البصمة/.test(await bad('tamper.json', mut(o => { o.data.transactions[0].amount += 1; }, false))), 'رسالة عدم تطابق البصمة');
  await bad('nochecksum.json', mut(o => { delete o.checksum; }, false));
  await bad('dangling.json', mut(o => { o.data.transactions[0].accountId = 'ghost'; }));
  await bad('negative.json', mut(o => { o.data.transactions[0].amount = -5; }));
  await bad('baddate.json', mut(o => { o.data.transactions[0].date = '2026-02-31'; }));
  await bad('dupid.json', mut(o => { o.data.accounts.push({ ...o.data.accounts[0] }); }));
  await bad('floatamt.json', mut(o => { o.data.transactions[0].amount = 10.5; }));
  await bad('goalneg.json', mut(o => { const g = o.data.savingsGoals[0]; o.data.transactions.push({ id: 'zz1', type: 'transfer', amount: 999999999, date: '2026-11-30', accountId: g.savingsAccountId, toAccountId: o.data.accounts.find(a => a.id !== g.savingsAccountId).id, goalId: g.id, createdAt: 1 }); }));
  await bad('invmissing.json', mut(o => { const t = o.data.transactions.find(x => x.type === 'income'); t.hasInvoice = true; }));

  /* ---------- ترقية v1 ---------- */
  const v1 = JSON.parse(raw); v1.schemaVersion = 1; delete v1.data.invoices; v1.data.transactions.forEach(t => delete t.hasInvoice);
  v1.data = { accounts: v1.data.accounts, categories: v1.data.categories, transactions: v1.data.transactions, apartmentPhases: v1.data.apartmentPhases, savingsGoals: v1.data.savingsGoals, settings: v1.data.settings };
  reseal(v1); fs.writeFileSync(TMP + '/v1.json', JSON.stringify(v1));
  const C = await mk(); const pc = C.p; await go(pc, '#/backup'); await pc.setInputFiles('#file-in', TMP + '/v1.json'); await pc.waitForSelector('dialog.modal[open]');
  ok(/من الإصدار 1/.test(await pc.locator('dialog .field-hint').first().textContent()), 'ملف v1 يُرقّى ويُبلَّغ بذلك');
  await pc.click('dialog [type=submit]'); await pc.waitForSelector('dialog .confirm-text'); await pc.click('dialog [type=submit]'); await pc.waitForTimeout(900);
  const dc = await dump(pc);
  ok(dc.transactions.length === base.transactions.filter(t => true).length && dc.invoices.length === 0 && dc.transactions.every(t => t.hasInvoice === false), 'ترقية v1: invoices فارغة وhasInvoice=false');

  /* ---------- ذرّية الاستبدال ---------- */
  const atom = await pb.evaluate(async () => {
    const d = await import('/js/database.js'); const before = JSON.stringify(await d.dumpAll());
    const data = JSON.parse(before); data.transactions.push({ id: 'x1', type: 'income' }); data.accounts.push(null);
    let threw = false; try { await d.replaceAll(data); } catch (_) { threw = true; }
    return { threw, same: JSON.stringify(await d.dumpAll()) === before };
  });
  ok(atom.threw && atom.same, 'replaceAll الفاشل لا يغيّر البيانات (ذرّي)');

  /* ---------- التذكير ---------- */
  await go(pb, '#/dashboard');
  ok(await pb.locator('.reminder-bar').count() === 0, 'لا تذكير ما دام غير مفعّل');
  await go(pb, '#/backup'); await pb.check('#rem-on'); await pb.selectOption('#rem-days', '7');
  await pb.evaluate(() => localStorage.setItem('myfinance.lastBackup', String(Date.now() - 10 * 86400000)));
  await go(pb, '#/dashboard');
  ok(await pb.locator('.reminder-bar').count() === 1, 'يظهر التذكير بعد مرور المدة');
  await pb.click('.reminder-bar [data-snooze]'); await go(pb, '#/dashboard');
  ok(await pb.locator('.reminder-bar').count() === 0, 'التأجيل يخفيه 24 ساعة');
  await pb.evaluate(() => { localStorage.setItem('myfinance.lastBackup', String(Date.now())); localStorage.setItem('myfinance.reminderSnooze', '0'); });
  await go(pb, '#/dashboard');
  ok(await pb.locator('.reminder-bar').count() === 0, 'لا تذكير بعد نسخة حديثة');

  /* ---------- جوال ---------- */
  const M = await mk({ width: 390, height: 800 }); const pm = M.p; await go(pm, '#/backup');
  const ov = await pm.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(ov <= 0, 'لا تمرير أفقي على الجوال', ov);
  await pm.setInputFiles('#file-in', file); await pm.waitForSelector('dialog.modal[open]');
  ok(await pm.evaluate(() => { const d = document.querySelector('dialog[open]'); return d.scrollWidth <= d.clientWidth + 1; }), 'نافذة الاستيراد بلا تمرير أفقي على الجوال');
  await pm.screenshot({ path: TMP + '/mobile-import.png' }); await pm.click('dialog [data-cancel]');

  for (const [n, x] of [['A', A], ['B', B], ['C', C], ['M', M]]) ok(x.p.errs.length === 0, 'لا أخطاء في الكونسول ' + n, x.p.errs.join('|'));
  await br.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
