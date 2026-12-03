/* ==========================================================================
   finance.js — حسابات مالية نقية (بدون واجهة ولا قاعدة بيانات)
   كل المبالغ أعداد صحيحة بالقروش. هنا المكان الوحيد لقواعد الاحتساب.

   القواعد:
   - الدخل = عمليات type=income فقط. المصروف = عمليات type=expense فقط.
   - التحويلات (transfer) لا تدخل في الدخل أو المصروف أبدًا.
   - مصروف الشقة = expense بها phaseId؛ وهي تُحتسب ضمن المصروفات العامة مرة واحدة.
   - الرصيد = الافتتاحي + الدخل − المصروف − التحويلات الخارجة + التحويلات الداخلة.
   ========================================================================== */

import { monthBounds, todayISO } from './utils.js';

export const sumAmount = (txs) => txs.reduce((a, t) => a + t.amount, 0);
export const ofType = (txs, type) => txs.filter((t) => t.type === type);
export const inRange = (txs, from, to) => txs.filter((t) => t.date >= from && t.date <= to);

/** يجمع المبالغ حسب مفتاح → Map(key → {sum, count}) */
export function groupSum(txs, keyFn) {
  const map = new Map();
  for (const t of txs) {
    const k = keyFn(t);
    const row = map.get(k) || { sum: 0, count: 0 };
    row.sum += t.amount;
    row.count += 1;
    map.set(k, row);
  }
  return map;
}

/** Map(accountId → الرصيد الحالي) */
export function computeBalances(accounts, txs) {
  const bal = new Map(accounts.map((a) => [a.id, a.openingBalance]));
  const add = (id, v) => { if (bal.has(id)) bal.set(id, bal.get(id) + v); };
  for (const t of txs) {
    if (t.type === 'income') add(t.accountId, t.amount);
    else if (t.type === 'expense') add(t.accountId, -t.amount);
    else if (t.type === 'transfer') { add(t.accountId, -t.amount); add(t.toAccountId, t.amount); }
  }
  return bal;
}

/** نسبة التغير بالمئة (منزلة عشرية واحدة) أو null إذا كانت القيمة السابقة صفرًا */
export function pctChange(current, previous) {
  if (!previous) return null;
  return Math.round(((current - previous) * 1000) / previous) / 10;
}

/* --------------------------------------------------------------------------
   الفترات والتجميع الزمني (تُستخدم في لوحة التحكم والتقارير)
   كل التواريخ نصوص YYYY-MM-DD؛ الأسبوع يبدأ من السبت.
   -------------------------------------------------------------------------- */

const parseISO = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (iso, n) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return todayISO(d); };
export const daysBetween = (a, b) => {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000) + 1;
};
export const weekStart = (iso) => addDays(iso, -((parseISO(iso).getDay() + 1) % 7)); // السبت = 0
const yearRange = (y) => ({ from: `${y}-01-01`, to: `${y}-12-31` });

/** نطاق فترة من نوعها ونقطة ارتكاز: day | week | month | year */
export function rangeFor(kind, anchor) {
  if (kind === 'day') return { from: anchor, to: anchor };
  if (kind === 'week') { const f = weekStart(anchor); return { from: f, to: addDays(f, 6) }; }
  if (kind === 'month') return monthBounds(parseISO(anchor), 0);
  if (kind === 'year') return yearRange(anchor.slice(0, 4));
  throw new Error('نوع فترة غير معروف');
}

/** إزاحة فترة بعدد n من وحداتها (سالب = السابقة). المخصصة تُزاح بطولها */
export function shiftRange(kind, range, n) {
  if (kind === 'day') return { from: addDays(range.from, n), to: addDays(range.to, n) };
  if (kind === 'week') return { from: addDays(range.from, 7 * n), to: addDays(range.to, 7 * n) };
  if (kind === 'month') return monthBounds(parseISO(range.from), n);
  if (kind === 'year') return yearRange(Number(range.from.slice(0, 4)) + n);
  const len = daysBetween(range.from, range.to);
  return { from: addDays(range.from, len * n), to: addDays(range.to, len * n) };
}

const shortMonth = (iso, withYear) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', withYear ? { month: 'short', year: '2-digit' } : { month: 'short' }).format(parseISO(iso));

/** تقسيم النطاق إلى شرائح زمنية: أيام (≤31) أو أسابيع (≤140) أو أشهر (≤1100) أو سنوات */
export function buckets(range) {
  const days = daysBetween(range.from, range.to);
  const out = [];
  const min = (a, b) => (a < b ? a : b);
  const max = (a, b) => (a > b ? a : b);
  if (days <= 31) {
    for (let i = 0; i < days; i++) { const d = addDays(range.from, i); out.push({ from: d, to: d, label: String(Number(d.slice(8))) }); }
  } else if (days <= 140) {
    for (let s = range.from; s <= range.to; s = addDays(s, 7)) {
      const e = min(addDays(s, 6), range.to);
      out.push({ from: s, to: e, label: `${Number(s.slice(8))}/${Number(s.slice(5, 7))}` });
    }
  } else if (days <= 1100) {
    const multiYear = range.from.slice(0, 4) !== range.to.slice(0, 4);
    let cur = `${range.from.slice(0, 7)}-01`;
    while (cur <= range.to) {
      const end = monthBounds(parseISO(cur), 0).to;
      out.push({ from: max(cur, range.from), to: min(end, range.to), label: shortMonth(cur, multiYear) });
      cur = addDays(end, 1);
    }
  } else {
    for (let y = Number(range.from.slice(0, 4)); y <= Number(range.to.slice(0, 4)); y++) {
      out.push({ from: max(`${y}-01-01`, range.from), to: min(`${y}-12-31`, range.to), label: String(y) });
    }
  }
  return out;
}

/** دخل ومصروف لكل شريحة زمنية */
export function flowByBucket(transactions, bks) {
  return bks.map((b) => {
    let income = 0;
    let expense = 0;
    for (const t of transactions) {
      if (t.date < b.from || t.date > b.to) continue;
      if (t.type === 'income') income += t.amount;
      else if (t.type === 'expense') expense += t.amount;
    }
    return { ...b, income, expense };
  });
}

/** تجميع حسب مفتاح مع النسبة من الإجمالي (منزلة عشرية واحدة) مرتبًا تنازليًا */
export function breakdown(txs, keyFn, nameFn) {
  const total = sumAmount(txs);
  return [...groupSum(txs, keyFn).entries()]
    .map(([key, v]) => ({ key, name: nameFn(key), sum: v.sum, count: v.count, pct: pct1(v.sum, total) }))
    .sort((a, b) => b.sum - a.sum);
}

/** إجمالي أرصدة حسابات المدخرات النشطة في نهاية كل شريحة */
export function savingsSeries(accounts, transactions, bks) {
  const sav = accounts.filter((a) => a.type === 'savings' && a.active);
  return bks.map((b) => {
    const bal = computeBalances(sav, transactions.filter((t) => t.date <= b.to));
    return sav.reduce((acc, a) => acc + bal.get(a.id), 0);
  });
}

/** فترات لوحة التحكم: month | prev-month | 3m | year | all */
export const DASH_PERIODS = {
  month: { label: 'هذا الشهر', noun: 'الشهر' },
  'prev-month': { label: 'الشهر السابق', noun: 'الشهر' },
  '3m': { label: 'آخر 3 أشهر', noun: 'الفترة' },
  year: { label: 'هذه السنة', noun: 'السنة' },
  all: { label: 'الكل', noun: 'الفترة' },
};

export function dashboardRange(period, transactions, today = new Date()) {
  const m = (o) => monthBounds(today, o);
  switch (period) {
    case 'prev-month': return { cur: m(-1), prev: m(-2) };
    case '3m': return { cur: { from: m(-2).from, to: m(0).to }, prev: { from: m(-5).from, to: m(-3).to } };
    case 'year': { const y = today.getFullYear(); return { cur: yearRange(y), prev: yearRange(y - 1) }; }
    case 'all': {
      const first = transactions.reduce((mn, t) => (t.date < mn ? t.date : mn), todayISO(today));
      return { cur: { from: first, to: todayISO(today) }, prev: null };
    }
    default: return { cur: m(0), prev: m(-1) };
  }
}

/** ملخص لوحة التحكم من البيانات الفعلية. period يحدد نطاق الأرقام والرسوم */
export function dashboardSummary({ accounts, transactions, categories, today = new Date(), period = 'month' }) {
  const { cur, prev } = dashboardRange(period, transactions, today);
  const incomes = ofType(transactions, 'income');
  const expenses = ofType(transactions, 'expense');
  const bal = computeBalances(accounts, transactions);

  // "المتاح" = الحسابات النشطة غير حسابات المدخرات؛ "المدخرات" = حسابات المدخرات النشطة (أرصدة حالية)
  let available = 0;
  let savings = 0;
  for (const a of accounts) {
    if (!a.active) continue;
    if (a.type === 'savings') savings += bal.get(a.id);
    else available += bal.get(a.id);
  }

  const periodIncome = sumAmount(inRange(incomes, cur.from, cur.to));
  const periodExpenseTxs = inRange(expenses, cur.from, cur.to);
  const periodExpense = sumAmount(periodExpenseTxs);
  const prevIncome = prev ? sumAmount(inRange(incomes, prev.from, prev.to)) : 0;
  const prevExpense = prev ? sumAmount(inRange(expenses, prev.from, prev.to)) : 0;

  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const byCat = breakdown(periodExpenseTxs, (t) => t.categoryId, (id) => catName.get(id) || 'غير مصنّف');

  const recent = [...transactions]
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
    .slice(0, 8);

  return {
    period, range: cur, prevRange: prev,
    available,
    savings,
    periodIncome, periodExpense,
    // أسماء قديمة محفوظة للتوافق (تساوي قيم الفترة المختارة؛ الافتراضي الشهر الحالي)
    monthIncome: periodIncome,
    monthExpense: periodExpense,
    netFlow: periodIncome - periodExpense,
    lifetimeIncome: sumAmount(incomes),
    apartment: sumAmount(expenses.filter((t) => t.phaseId)),
    incomeChange: prev ? pctChange(periodIncome, prevIncome) : null,
    expenseChange: prev ? pctChange(periodExpense, prevExpense) : null,
    topCategories: byCat.slice(0, 5).map((c) => ({ id: c.key, name: c.name, sum: c.sum, count: c.count })),
    categoryBreakdown: byCat,
    flow: flowByBucket(transactions, buckets(cur)),
    monthExpenseTotal: periodExpense,
    recent,
    hasData: transactions.length > 0,
    today: todayISO(today),
  };
}

/* --------------------------------------------------------------------------
   الشقة
   مصروفات الشقة = عمليات expense بها phaseId (نفس السجلات الموجودة في المصروفات العامة).
   - الميزانية المخططة لا تُحتسب مصروفًا أبدًا.
   - نسبة استهلاك الميزانية = المدفوع ÷ الميزانية الإجمالية.
   - نسبة الإنجاز المالي = ما دُفع ضمن حدود ميزانية كل مرحلة ÷ مجموع ميزانيات المراحل
     (التجاوز لا يرفعها فوق ما خُطط له).
   -------------------------------------------------------------------------- */

const pct1 = (a, b) => (b > 0 ? Math.round((a * 1000) / b) / 10 : null);

export function apartmentOverview({ info, phases, transactions }) {
  const txs = transactions.filter((t) => t.type === 'expense' && t.phaseId);
  const byPhase = groupSum(txs, (t) => t.phaseId);

  const rows = phases.map((p) => {
    const g = byPhase.get(p.id) || { sum: 0, count: 0 };
    return {
      id: p.id, name: p.name, budget: p.budget, actual: g.sum, count: g.count,
      remaining: p.budget - g.sum,
      pct: pct1(g.sum, p.budget),
      over: p.budget > 0 && g.sum > p.budget,
      overBy: p.budget > 0 && g.sum > p.budget ? g.sum - p.budget : 0,
      unbudgeted: p.budget === 0 && g.sum > 0,
    };
  });

  const totalBudget = info.totalBudget || 0;
  const paid = sumAmount(txs);
  const phaseBudgetSum = rows.reduce((a, r) => a + r.budget, 0);
  const funded = rows.reduce((a, r) => a + Math.min(r.actual, r.budget), 0);

  return {
    rows,
    totalBudget,
    paid,
    remaining: totalBudget - paid,
    consumptionPct: pct1(paid, totalBudget),
    phaseBudgetSum,
    unallocated: totalBudget - phaseBudgetSum,
    completionPct: pct1(funded, phaseBudgetSum),
    overTotal: totalBudget > 0 && paid > totalBudget,
    overPhases: rows.filter((r) => r.over),
    byKind: [...groupSum(txs, (t) => t.expenseKind || 'other').entries()]
      .map(([kind, v]) => ({ kind, ...v })).sort((a, b) => b.sum - a.sum),
    txs,
  };
}

/* --------------------------------------------------------------------------
   المدخرات والأهداف
   - إجمالي المدخرات = أرصدة حسابات المدخرات النشطة (تحويلات + افتتاحي).
   - رصيد الهدف = المبلغ الابتدائي + الإيداعات − السحوبات (تحويلات مرتبطة بالهدف).
   - "غير مخصص" = إجمالي المدخرات − مجموع أرصدة الأهداف.
   -------------------------------------------------------------------------- */

export function goalStats(goal, transactions) {
  let deposits = 0;
  let withdrawals = 0;
  const history = [];
  for (const t of transactions) {
    if (t.type !== 'transfer' || t.goalId !== goal.id) continue;
    const isDeposit = t.toAccountId === goal.savingsAccountId;
    if (isDeposit) deposits += t.amount; else withdrawals += t.amount;
    history.push({ ...t, kind: isDeposit ? 'deposit' : 'withdraw' });
  }
  history.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const current = goal.initialAmount + deposits - withdrawals;
  return {
    goal, current, deposits, withdrawals, history,
    remaining: Math.max(0, goal.target - current),
    pct: pct1(current, goal.target),
    achieved: current >= goal.target,
  };
}

export function savingsOverview({ accounts, transactions, goals }) {
  const bal = computeBalances(accounts, transactions);
  const savingsAccounts = accounts.filter((a) => a.type === 'savings' && a.active);
  const total = savingsAccounts.reduce((a, x) => a + bal.get(x.id), 0);
  const stats = goals.map((g) => goalStats(g, transactions));
  const inGoals = stats.reduce((a, g) => a + g.current, 0);
  return {
    total, inGoals, unallocated: total - inGoals, stats,
    history: stats.flatMap((g) => g.history.map((h) => ({ ...h, goalName: g.goal.name })))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt),
    savingsAccounts, balances: bal,
  };
}
