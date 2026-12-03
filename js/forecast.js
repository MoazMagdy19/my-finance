/* ==========================================================================
   forecast.js — حسابات التوقعات (نقية، بلا واجهة ولا قاعدة بيانات)
   كل ما يُعاد هنا "تقدير" مبني على متوسط آخر 3 أشهر مكتملة، وليس رقمًا مؤكدًا.
   - الأشهر المعتمدة: الأشهر الثلاثة السابقة للشهر الحالي، بشرط أن تقع بعد الشهر
     الذي سُجلت فيه أول عملية (ذلك الشهر غالبًا ناقص فلا يُحتسب).
   - التحويلات والادخار لا تدخل في الدخل أو المصروف.
   - مصروفات الشقة ضمن المصروفات مرة واحدة؛ وعند اختيار "خصم المتبقي من ميزانية الشقة"
     تُستبعد من المتوسط ويُخصم المتبقي من ميزانيتها مرة واحدة فقط.
   - التقريب مرة واحدة عند حساب المتوسط (بالقروش)، وما بعده جمع أعداد صحيحة.
   ========================================================================== */

import { monthBounds, todayISO } from './utils.js';
import { computeBalances, inRange, sumAmount, apartmentOverview, goalStats } from './finance.js';

export const HISTORY_MONTHS = 3;

/** الأشهر المعتمدة للمتوسط (الأحدث أولًا) */
export function baselineMonths(transactions, today = new Date()) {
  if (!transactions.length) return [];
  const first = transactions.reduce((m, t) => (t.date < m ? t.date : m), '9999-99-99');
  const firstMonth = first.slice(0, 7);
  const out = [];
  for (let i = 1; i <= HISTORY_MONTHS; i++) {
    const b = monthBounds(today, -i);
    if (b.from.slice(0, 7) > firstMonth) out.push(b);
  }
  return out;
}

const avg = (sum, n) => Math.round(sum / n);

/** يضيف أشهرًا لتاريخ ويثبّت اليوم داخل الشهر الهدف */
export function addMonths(date, k) {
  const d = new Date(date.getFullYear(), date.getMonth() + k, 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(date.getDate(), last));
  return d;
}

export function forecast({ accounts, transactions, goals, info, phases, today = new Date(), deductApartment = false }) {
  const months = baselineMonths(transactions, today);
  const n = months.length;
  if (n < 1) return { ok: false, reason: 'insufficient', months: [] };

  const isApt = (t) => deductApartment && t.type === 'expense' && t.phaseId;
  const rows = months.map((b) => {
    const tx = inRange(transactions, b.from, b.to);
    const income = sumAmount(tx.filter((t) => t.type === 'income'));
    const expense = sumAmount(tx.filter((t) => t.type === 'expense' && !isApt(t)));
    return { from: b.from, to: b.to, income, expense, net: income - expense };
  });
  const avgIncome = avg(rows.reduce((a, r) => a + r.income, 0), n);
  const avgExpense = avg(rows.reduce((a, r) => a + r.expense, 0), n);
  const avgNet = avgIncome - avgExpense;

  const bal = computeBalances(accounts, transactions);
  let available = 0;
  for (const a of accounts) if (a.active && a.type !== 'savings') available += bal.get(a.id);

  const ov = apartmentOverview({ info, phases, transactions });
  const aptRemaining = deductApartment
    ? (ov.totalBudget > 0 ? Math.max(0, ov.remaining) : ov.rows.reduce((a, r) => a + Math.max(0, r.remaining), 0))
    : 0;

  const projections = [3, 6, 12].map((k) => ({ months: k, balance: available + k * avgNet - aptRemaining }));
  const series = Array.from({ length: 13 }, (_, k) => available + k * avgNet - (k ? aptRemaining : 0));

  // تقدير نهاية الشهر الحالي
  const cm = monthBounds(today, 0);
  const cmTx = inRange(transactions, cm.from, todayISO(today));
  const incSoFar = sumAmount(cmTx.filter((t) => t.type === 'income'));
  const expSoFar = sumAmount(cmTx.filter((t) => t.type === 'expense' && !isApt(t)));
  const remInc = Math.max(0, avgIncome - incSoFar);
  const remExp = Math.max(0, avgExpense - expSoFar);
  const monthEnd = { incSoFar, expSoFar, remInc, remExp, balance: available + remInc - remExp };

  // الأهداف
  const goalRows = goals.map((g) => {
    const st = goalStats(g, transactions);
    let net = 0;
    for (const h of st.history) {
      if (months.some((b) => h.date >= b.from && h.date <= b.to)) net += h.kind === 'deposit' ? h.amount : -h.amount;
    }
    const avgNetGoal = avg(net, n);
    let eta = null;
    if (!st.achieved && avgNetGoal > 0) {
      const k = Math.ceil(st.remaining / avgNetGoal);
      eta = { months: k, date: todayISO(addMonths(today, k)) };
    }
    return { goal: g, current: st.current, remaining: st.remaining, achieved: st.achieved, avgNet: avgNetGoal, eta };
  });

  return { ok: true, n, rows, avgIncome, avgExpense, avgNet, available, aptRemaining, projections, series, monthEnd, goalRows, deductApartment };
}
