// يشغَّل بـ: node tests/db-test.cjs  (يحتاج الخادم المحلي يعمل على 8765 وplaywright)
const { chromium } = require('playwright');
const os = require('os'), fs = require('fs'), path = require('path');

const URL = 'http://localhost:8765/index.html';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-'));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

async function session(fn) {
  const ctx = await chromium.launchPersistentContext(dir, {});
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(URL); await p.waitForTimeout(400);
  const r = await p.evaluate(fn);
  await ctx.close();
  return { r, errs };
}

(async () => {
const A = await session(async () => {
  const db = await import('/js/database.js');
  const out = {};
  const rejects = async (f) => { try { await f(); return false; } catch (e) { return e.code || e.message; } };
  out.cats = (await db.categoriesDb.list()).length;
  out.phases = (await db.phasesDb.list()).map(p => p.name).length;
  const cash = await db.accountsDb.add({ name: 'كاش', type: 'cash', openingBalance: 100000 });
  const bank = await db.accountsDb.add({ name: 'بنك', type: 'bank', openingBalance: 0 });
  const sav = await db.accountsDb.add({ name: 'مدخرات', type: 'savings', openingBalance: 0 });
  const inc = (await db.categoriesDb.list('income'))[0];
  const exp = (await db.categoriesDb.list('expense'))[0];
  const phase = (await db.phasesDb.list())[0];
  await db.transactionsDb.add({ type: 'income', amount: 250050, date: '2026-12-01', accountId: bank.id, categoryId: inc.id, source: 'طالب' });
  await db.transactionsDb.add({ type: 'expense', amount: 10010, date: '2026-12-01', accountId: cash.id, categoryId: exp.id });
  await db.transactionsDb.add({ type: 'expense', amount: 5005, date: '2026-12-01', accountId: cash.id, categoryId: exp.id, phaseId: phase.id, expenseKind: 'materials', vendor: 'مورد' });
  await db.transactionsDb.add({ type: 'transfer', amount: 20000, date: '2026-12-01', accountId: bank.id, toAccountId: sav.id });
  out.bal = [await db.accountsDb.balance(cash.id), await db.accountsDb.balance(bank.id), await db.accountsDb.balance(sav.id)];
  const all = await db.transactionsDb.list();
  const sum = (t) => all.filter(x => x.type === t).reduce((a, x) => a + x.amount, 0);
  out.totals = [sum('income'), sum('expense'), sum('transfer')];
  out.phaseCount = (await db.transactionsDb.byPhase(phase.id)).length;
  out.neg = await rejects(() => db.transactionsDb.add({ type: 'expense', amount: -5, date: '2026-12-01', accountId: cash.id, categoryId: exp.id }));
  out.float = await rejects(() => db.transactionsDb.add({ type: 'expense', amount: 10.5, date: '2026-12-01', accountId: cash.id, categoryId: exp.id }));
  out.badDate = await rejects(() => db.transactionsDb.add({ type: 'expense', amount: 5, date: '2026-02-30', accountId: cash.id, categoryId: exp.id }));
  out.selfTransfer = await rejects(() => db.transactionsDb.add({ type: 'transfer', amount: 5, date: '2026-12-01', accountId: cash.id, toAccountId: cash.id }));
  out.wrongCat = await rejects(() => db.transactionsDb.add({ type: 'expense', amount: 5, date: '2026-12-01', accountId: cash.id, categoryId: inc.id }));
  out.delUsedAccount = await rejects(() => db.accountsDb.remove(cash.id));
  out.delUsedPhase = await rejects(() => db.phasesDb.remove(phase.id));
  out.delUsedCat = await rejects(() => db.categoriesDb.remove(exp.id));
  const before = (await db.transactionsDb.list()).length;
  out.badWrite = await rejects(() => db.transactionsDb.add({ type: 'transfer', amount: 5, date: '2026-12-01', accountId: cash.id, toAccountId: 'missing' }));
  out.noPartial = before === (await db.transactionsDb.list()).length;
  await db.accountsDb.setActive(sav.id, false);
  out.inactive = await rejects(() => db.transactionsDb.add({ type: 'transfer', amount: 5, date: '2026-12-01', accountId: cash.id, toAccountId: sav.id }));
  await db.accountsDb.setActive(sav.id, true);
  return out;
});
const a = A.r;
ok(a.cats === 15 && a.phases === 12, 'القيم الافتراضية: 15 تصنيفًا و12 مرحلة');
ok(JSON.stringify(a.bal) === JSON.stringify([84985, 230050, 20000]), 'الأرصدة صحيحة ' + a.bal);
ok(JSON.stringify(a.totals) === JSON.stringify([250050, 15015, 20000]), 'الدخل/المصروف/التحويل منفصلة (مصروف الشقة مرة واحدة) ' + a.totals);
ok(a.phaseCount === 1, 'مصروف الشقة مرتبط بمرحلته');
for (const k of ['neg', 'float', 'badDate', 'selfTransfer', 'wrongCat', 'delUsedAccount', 'delUsedPhase', 'delUsedCat', 'badWrite', 'inactive']) ok(a[k] === 'VALIDATION', 'رفض: ' + k);
ok(a.noPartial, 'لا حفظ جزئي عند الفشل');

const B = await session(async () => {
  const db = await import('/js/database.js');
  const accs = await db.accountsDb.list();
  return { n: accs.length, tx: (await db.transactionsDb.list()).length, bal: await db.accountsDb.balance(accs.find(x => x.name === 'كاش').id) };
});
ok(B.r.n === 3 && B.r.tx === 4 && B.r.bal === 84985, 'البيانات باقية بعد إغلاق المتصفح وإعادة فتحه ' + JSON.stringify(B.r));
ok(!A.errs.length && !B.errs.length, 'لا أخطاء في الصفحة');
console.log(fails ? `${fails} فشل` : 'كل الاختبارات نجحت');
process.exit(fails ? 1 : 0);
})();
