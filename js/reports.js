/* ==========================================================================
   reports.js — التقارير (المرحلة 6)
   يومي / أسبوعي (من السبت) / شهري / سنوي / مخصص، مع مقارنة بالفترة السابقة.
   كل الأرقام تأتي من finance.js (أعداد صحيحة بالقروش) ويمكن تصديرها CSV.
   التحويلات بين الحسابات لا تدخل في الإيرادات ولا المصروفات.
   ========================================================================== */

import {
  $, esc, moneyHTML, formatDate, monthLabel, emptyState, todayISO, EXPENSE_KIND_LABELS,
} from './utils.js';
import { transactionsDb, accountsDb, categoriesDb, phasesDb, goalsDb, getSetting } from './database.js';
import {
  inRange, ofType, sumAmount, rangeFor, shiftRange, buckets, flowByBucket, breakdown,
  savingsSeries, pctChange, goalStats, apartmentOverview,
} from './finance.js';
import { flowChart, lineChart, donutChart, legendHTML, topWithOthers } from './charts.js';
import { toCSV, minorToDecimal, downloadText } from './files.js';
import { toast } from './ui.js';

const KINDS = { day: 'يومي', week: 'أسبوعي', month: 'شهري', year: 'سنوي', custom: 'مخصص' };
const TYPE_LABELS = { income: 'دخل', expense: 'مصروف', transfer: 'تحويل' };

let host = null;
let alive = () => true;
let data = null;
const state = { kind: 'month', range: null, compare: false };

async function load() {
  const [transactions, accounts, categories, phases, goals, info] = await Promise.all([
    transactionsDb.list(), accountsDb.list(), categoriesDb.list(), phasesDb.list(), goalsDb.list(),
    getSetting('apartment', { name: 'تجهيز الشقة', area: null, totalBudget: 0 }),
  ]);
  data = {
    transactions, accounts, categories, phases, goals, info,
    catName: new Map(categories.map((c) => [c.id, c.name])),
    accName: new Map(accounts.map((a) => [a.id, a.name])),
    phaseName: new Map(phases.map((p) => [p.id, p.name])),
  };
  if (!state.range) state.range = rangeFor('month', todayISO());
}

/* ---------- حساب التقرير ---------- */

function compute() {
  const { transactions } = data;
  const range = state.range;
  const cur = inRange(transactions, range.from, range.to);
  const prevRange = state.compare ? shiftRange(state.kind, range, -1) : null;
  const prev = prevRange ? inRange(transactions, prevRange.from, prevRange.to) : null;

  const incomes = ofType(cur, 'income');
  const expenses = ofType(cur, 'expense');
  const pIncomes = prev ? ofType(prev, 'income') : null;
  const pExpenses = prev ? ofType(prev, 'expense') : null;

  const byCat = breakdown(expenses, (t) => t.categoryId, (id) => data.catName.get(id) || 'غير مصنّف');
  const bySource = breakdown(incomes, (t) => t.source || 'بدون مصدر', (k) => k);
  const prevCat = pExpenses ? new Map(breakdown(pExpenses, (t) => t.categoryId, (id) => id).map((r) => [r.key, r.sum])) : null;
  const prevSource = pIncomes ? new Map(breakdown(pIncomes, (t) => t.source || 'بدون مصدر', (k) => k).map((r) => [r.key, r.sum])) : null;

  const bks = buckets(range);
  const aptAll = apartmentOverview({ info: data.info, phases: data.phases, transactions });
  const aptPeriod = expenses.filter((t) => t.phaseId);
  const aptByPhase = breakdown(aptPeriod, (t) => t.phaseId, (id) => data.phaseName.get(id) || '—');
  const aptByKind = breakdown(aptPeriod, (t) => t.expenseKind || 'other', (k) => EXPENSE_KIND_LABELS[k] || k);

  const upTo = transactions.filter((t) => t.date <= range.to);
  return {
    range, prevRange, cur, bks,
    income: sumAmount(incomes), expense: sumAmount(expenses),
    pIncome: pIncomes ? sumAmount(pIncomes) : null, pExpense: pExpenses ? sumAmount(pExpenses) : null,
    byCat, bySource, prevCat, prevSource,
    flow: flowByBucket(transactions, bks),
    aptAll, aptPeriod, aptByPhase, aptByKind,
    savings: savingsSeries(data.accounts, transactions, bks),
    goals: data.goals.map((g) => goalStats(g, upTo)),
    hasSavingsAccounts: data.accounts.some((a) => a.type === 'savings' && a.active),
  };
}

/* ---------- عرض ---------- */

function periodLabel() {
  const { range, kind } = state;
  if (kind === 'day') return formatDate(range.from);
  if (kind === 'month') return monthLabel(range.from.slice(0, 7));
  if (kind === 'year') return range.from.slice(0, 4);
  return `${formatDate(range.from)} – ${formatDate(range.to)}`;
}

function controlsHTML() {
  const { kind, range } = state;
  const years = (() => {
    const set = new Set([new Date().getFullYear(), Number(range.from.slice(0, 4))]);
    data.transactions.forEach((t) => set.add(Number(t.date.slice(0, 4))));
    return [...set].sort((a, b) => b - a);
  })();
  let input = '';
  if (kind === 'day' || kind === 'week') input = `<input class="input" type="date" data-anchor value="${esc(range.from)}" aria-label="اختر تاريخًا داخل الفترة">`;
  else if (kind === 'month') input = `<input class="input" type="month" data-anchor value="${esc(range.from.slice(0, 7))}" aria-label="اختر الشهر">`;
  else if (kind === 'year') input = `<select class="input" data-anchor aria-label="اختر السنة">${years.map((y) => `<option${String(y) === range.from.slice(0, 4) ? ' selected' : ''}>${y}</option>`).join('')}</select>`;
  else input = `<input class="input" type="date" data-custom="from" value="${esc(range.from)}" aria-label="من تاريخ"><input class="input" type="date" data-custom="to" value="${esc(range.to)}" aria-label="إلى تاريخ">`;

  return `
    <section class="panel report-controls" aria-label="خيارات التقرير">
      <div class="rc-row">
        <div class="seg" role="group" aria-label="نوع التقرير">
          ${Object.entries(KINDS).map(([k, l]) => `<button type="button" data-kind="${k}" aria-pressed="${k === kind}">${l}</button>`).join('')}
        </div>
      </div>
      <div class="rc-row">
        ${kind === 'custom' ? '' : `<div class="period-nav">
          <button type="button" class="icon-btn" data-shift="1" aria-label="الفترة السابقة"><svg class="icon" aria-hidden="true"><use href="#i-chevron-r"/></svg></button>
          <span class="period-label" aria-live="polite">${esc(periodLabel())}</span>
          <button type="button" class="icon-btn" data-shift="-1" aria-label="الفترة التالية"><svg class="icon" aria-hidden="true"><use href="#i-chevron-l"/></svg></button>
        </div>`}
        ${input}
        <label class="check"><input type="checkbox" data-compare${state.compare ? ' checked' : ''}> مقارنة بالفترة السابقة</label>
      </div>
      <div class="rc-row">
        <button type="button" class="btn btn-ghost sm" data-export="tx">تصدير العمليات (CSV)</button>
        <button type="button" class="btn btn-ghost sm" data-export="summary">تصدير الملخص (CSV)</button>
      </div>
    </section>`;
}

function deltaHTML(cur, prev, goodWhenUp, { diffOnly = false } = {}) {
  if (prev === null) return '';
  const pct = pctChange(cur, prev);
  const up = cur >= prev;
  const tone = cur === prev ? '' : (up === goodWhenUp ? 'tone-income' : 'tone-expense');
  const pctPart = diffOnly || pct === null ? '' : ` · <span class="num ${tone}">${pct > 0 ? '+' : ''}${pct}%</span>`;
  return `<span class="delta">السابقة: ${moneyHTML(prev)}${pctPart}</span>`;
}

function tableHTML(rows, prevMap, valueCol) {
  return `<div class="table-wrap"><table class="data-table compact">
    <thead><tr><th scope="col">${valueCol}</th><th scope="col" class="col-amount">المبلغ</th><th scope="col" class="col-amount">النسبة</th><th scope="col" class="col-amount">العمليات</th>${prevMap ? '<th scope="col" class="col-amount">السابقة</th>' : ''}</tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${esc(r.name)}</td><td class="col-amount">${moneyHTML(r.sum)}</td>
      <td class="col-amount">${r.pct === null ? '—' : `<span class="num">${r.pct}%</span>`}</td><td class="col-amount"><span class="num">${r.count}</span></td>
      ${prevMap ? `<td class="col-amount">${moneyHTML(prevMap.get(r.key) || 0)}</td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}

function reportHTML(r) {
  const net = r.income - r.expense;
  const pNet = r.pIncome === null ? null : r.pIncome - r.pExpense;
  const hasFlow = r.income + r.expense > 0;
  const catRows = topWithOthers(r.byCat, 7);

  return `
    <section class="panel strip" aria-label="ملخص الفترة">
      <div class="balance-stats">
        <div class="stat"><p class="stat-label"><span class="stat-dot income"></span>إجمالي الإيرادات</p>
          <p class="stat-value tone-income">${moneyHTML(r.income)}</p>${deltaHTML(r.income, r.pIncome, true)}</div>
        <div class="stat"><p class="stat-label"><span class="stat-dot expense"></span>إجمالي المصروفات</p>
          <p class="stat-value tone-expense">${moneyHTML(r.expense)}</p>${deltaHTML(r.expense, r.pExpense, false)}</div>
        <div class="stat"><p class="stat-label"><span class="stat-dot"></span>صافي التدفق النقدي</p>
          <p class="stat-value ${net > 0 ? 'tone-income' : net < 0 ? 'tone-expense' : ''}">${moneyHTML(net, { signed: true })}</p>${deltaHTML(net, pNet, true, { diffOnly: true })}</div>
      </div>
    </section>

    <section class="panel" style="margin-bottom:16px" aria-labelledby="r-flow">
      <div class="panel-head"><h2 class="panel-title" id="r-flow">الدخل مقابل المصروفات</h2><span class="panel-note">${r.bks.length} ${r.bks.length === 1 ? 'شريحة' : 'شريحة زمنية'}</span></div>
      <div class="panel-body">
        ${hasFlow ? `<div class="legend-inline"><span class="li-income"><i></i>الدخل</span><span class="li-expense"><i></i>المصروفات</span></div>${flowChart(r.flow)}`
          : emptyState({ iconName: 'chart', title: 'لا توجد عمليات في هذه الفترة', text: 'اختر فترة أخرى أو سجّل عمليات ضمنها.' })}
      </div>
    </section>

    <div class="report-grid">
      <section class="panel" aria-labelledby="r-cat">
        <div class="panel-head"><h2 class="panel-title" id="r-cat">تحليل المصروفات حسب التصنيف</h2></div>
        <div class="panel-body">
          ${r.byCat.length
            ? `${donutChart(catRows, {}, 'توزيع المصروفات حسب التصنيف')}${legendHTML(catRows, (v) => moneyHTML(v))}
               <details class="more"><summary>عرض الجدول التفصيلي</summary>${tableHTML(r.byCat, r.prevCat, 'التصنيف')}</details>`
            : emptyState({ iconName: 'pie', title: 'لا توجد مصروفات', text: 'لا مصروفات مسجلة في هذه الفترة.' })}
        </div>
      </section>
      <section class="panel" aria-labelledby="r-src">
        <div class="panel-head"><h2 class="panel-title" id="r-src">تحليل الدخل حسب المصدر</h2></div>
        <div class="panel-body">
          ${r.bySource.length
            ? `<ul class="bars">${r.bySource.slice(0, 8).map((s) => `
                <li class="bar-row"><div class="bar-line"><span class="bar-label">${esc(s.name)}</span><span class="bar-value">${moneyHTML(s.sum)}</span></div>
                <div class="bar-track"><div class="bar-fill income" style="width:${Math.max(2, Math.round((s.sum / r.bySource[0].sum) * 100))}%"></div></div>
                <p class="bar-sub"><span class="num">${s.pct}%</span> · ${s.count} ${s.count === 1 ? 'عملية' : 'عمليات'}</p></li>`).join('')}</ul>
               <details class="more"><summary>عرض الجدول التفصيلي</summary>${tableHTML(r.bySource, r.prevSource, 'المصدر')}</details>`
            : emptyState({ iconName: 'income', title: 'لا يوجد دخل', text: 'لا دخل مسجل في هذه الفترة.' })}
        </div>
      </section>
    </div>

    <section class="panel" style="margin-bottom:16px" aria-labelledby="r-apt">
      <div class="panel-head"><h2 class="panel-title" id="r-apt">تقرير الشقة</h2><span class="panel-note">${esc(data.info.name)}</span></div>
      <div class="panel-body">
        <dl class="ledger">
          <div class="ledger-row"><dt>مصروفات الشقة في هذه الفترة</dt><dd>${moneyHTML(sumAmount(r.aptPeriod))}</dd></div>
          <div class="ledger-row"><dt>إجمالي ما دُفع حتى الآن</dt><dd>${moneyHTML(r.aptAll.paid)}</dd></div>
          <div class="ledger-row"><dt>الميزانية الإجمالية</dt><dd>${r.aptAll.totalBudget ? moneyHTML(r.aptAll.totalBudget) : '<span class="tone-muted">غير محددة</span>'}</dd></div>
          ${r.aptAll.totalBudget ? `<div class="ledger-row"><dt>${r.aptAll.remaining < 0 ? 'تجاوز الميزانية' : 'المتبقي من الميزانية'}</dt>
            <dd class="${r.aptAll.remaining < 0 ? 'tone-expense' : ''}">${moneyHTML(Math.abs(r.aptAll.remaining))}</dd></div>` : ''}
        </dl>
        ${r.aptByPhase.length ? `<div class="report-grid" style="margin:16px 0 0">
          <div><h3 class="sub-title">حسب المرحلة</h3>${tableHTML(r.aptByPhase, null, 'المرحلة')}</div>
          <div><h3 class="sub-title">حسب نوع المصروف</h3>${tableHTML(r.aptByKind, null, 'النوع')}</div></div>`
          : '<p class="field-hint" style="margin-top:12px">لا توجد مصروفات شقة في هذه الفترة.</p>'}
      </div>
    </section>

    <section class="panel" aria-labelledby="r-sav">
      <div class="panel-head"><h2 class="panel-title" id="r-sav">تطور المدخرات</h2><span class="panel-note">رصيد حسابات المدخرات في نهاية كل شريحة</span></div>
      <div class="panel-body">
        ${r.hasSavingsAccounts
          ? `${lineChart(r.bks.map((b) => b.label), r.savings, 'تطور إجمالي المدخرات')}
             ${r.goals.length ? `<h3 class="sub-title" style="margin-top:16px">الأهداف حتى نهاية الفترة</h3>
               <div class="table-wrap"><table class="data-table compact"><thead><tr><th scope="col">الهدف</th><th scope="col" class="col-amount">الرصيد</th><th scope="col" class="col-amount">المستهدف</th><th scope="col" class="col-amount">الإنجاز</th></tr></thead>
               <tbody>${r.goals.map((g) => `<tr><td>${esc(g.goal.name)}</td><td class="col-amount">${moneyHTML(g.current)}</td><td class="col-amount">${moneyHTML(g.goal.target)}</td><td class="col-amount">${g.pct === null ? '—' : `<span class="num">${g.pct}%</span>`}</td></tr>`).join('')}</tbody></table></div>` : ''}`
          : emptyState({ iconName: 'savings', title: 'لا توجد حسابات مدخرات', text: 'أنشئ حساب مدخرات أو هدفًا ليظهر تطوره هنا.' })}
      </div>
    </section>`;
}

function draw() {
  const r = compute();
  host.innerHTML = `${controlsHTML()}<div id="report">${reportHTML(r)}</div>`;
}

/* ---------- التصدير CSV ---------- */

function exportTransactions() {
  const { range } = state;
  const txs = inRange(data.transactions, range.from, range.to).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  if (!txs.length) { toast('لا توجد عمليات في هذه الفترة للتصدير', 'error'); return; }
  const rows = [['التاريخ', 'النوع', 'المبلغ', 'التصنيف', 'المصدر', 'الحساب', 'إلى حساب', 'الطريقة', 'مرحلة الشقة', 'نوع مصروف الشقة', 'المورد', 'الوصف', 'ملاحظات', 'المعرّف']];
  for (const t of txs) {
    rows.push([
      t.date, TYPE_LABELS[t.type], minorToDecimal(t.amount),
      t.categoryId ? data.catName.get(t.categoryId) || '' : '', t.source || '',
      data.accName.get(t.accountId) || '', t.toAccountId ? data.accName.get(t.toAccountId) || '' : '',
      t.method || '', t.phaseId ? data.phaseName.get(t.phaseId) || '' : '',
      t.expenseKind ? EXPENSE_KIND_LABELS[t.expenseKind] || '' : '', t.vendor || '', t.description || '', t.notes || '', t.id,
    ]);
  }
  downloadText(`my-finance-transactions_${range.from}_${range.to}.csv`, toCSV(rows));
  toast('تم تنزيل ملف العمليات');
}

function exportSummary() {
  const r = compute();
  const dec = minorToDecimal;
  const rows = [
    ['تقرير My Finance'], ['من', r.range.from], ['إلى', r.range.to], [],
    ['الملخص'], ['إجمالي الإيرادات', dec(r.income)], ['إجمالي المصروفات', dec(r.expense)], ['صافي التدفق النقدي', dec(r.income - r.expense)],
    ['عدد العمليات (دخل ومصروف)', r.cur.filter((t) => t.type !== 'transfer').length],
  ];
  if (r.pIncome !== null) {
    rows.push(['الفترة السابقة من', r.prevRange.from], ['الفترة السابقة إلى', r.prevRange.to],
      ['إيرادات الفترة السابقة', dec(r.pIncome)], ['مصروفات الفترة السابقة', dec(r.pExpense)]);
  }
  const section = (title, list, prevMap) => {
    rows.push([], [title], ['الاسم', 'المبلغ', 'النسبة %', 'عدد العمليات', ...(prevMap ? ['الفترة السابقة'] : [])]);
    list.forEach((x) => rows.push([x.name, dec(x.sum), x.pct === null ? '' : x.pct, x.count, ...(prevMap ? [dec(prevMap.get(x.key) || 0)] : [])]));
  };
  section('المصروفات حسب التصنيف', r.byCat, r.prevCat);
  section('الدخل حسب المصدر', r.bySource, r.prevSource);
  rows.push([], ['الدخل والمصروفات حسب الفترة الزمنية'], ['الشريحة', 'من', 'إلى', 'الدخل', 'المصروفات', 'الصافي']);
  r.flow.forEach((b) => rows.push([b.label, b.from, b.to, dec(b.income), dec(b.expense), dec(b.income - b.expense)]));
  if (r.aptByPhase.length) section('مصروفات الشقة حسب المرحلة', r.aptByPhase, null);
  rows.push([], ['رصيد المدخرات في نهاية كل شريحة'], ['الشريحة', 'الرصيد']);
  r.bks.forEach((b, i) => rows.push([b.label, dec(r.savings[i])]));
  downloadText(`my-finance-summary_${r.range.from}_${r.range.to}.csv`, toCSV(rows));
  toast('تم تنزيل ملف الملخص');
}

/* ---------- الأحداث ---------- */

function setKind(kind) {
  if (kind === state.kind) return;
  const anchor = state.range.from;
  state.kind = kind;
  if (kind !== 'custom') state.range = rangeFor(kind, anchor);
  draw();
}

function onClick(e) {
  const kindBtn = e.target.closest('[data-kind]');
  const shiftBtn = e.target.closest('[data-shift]');
  const exp = e.target.closest('[data-export]');
  if (kindBtn) setKind(kindBtn.dataset.kind);
  else if (shiftBtn) { state.range = shiftRange(state.kind, state.range, Number(shiftBtn.dataset.shift) * -1); draw(); }
  else if (exp) (exp.dataset.export === 'tx' ? exportTransactions : exportSummary)();
}

function onChange(e) {
  const t = e.target;
  if (t.matches('[data-compare]')) { state.compare = t.checked; draw(); return; }
  if (t.matches('[data-anchor]')) {
    let anchor = t.value;
    if (!anchor) return;
    if (state.kind === 'month') anchor = `${anchor}-01`;
    if (state.kind === 'year') anchor = `${anchor}-01-01`;
    state.range = rangeFor(state.kind, anchor);
    draw();
    return;
  }
  if (t.matches('[data-custom]')) {
    const from = host.querySelector('[data-custom="from"]').value;
    const to = host.querySelector('[data-custom="to"]').value;
    if (!from || !to) return;
    if (from > to) { toast('تاريخ البداية بعد تاريخ النهاية', 'error'); return; }
    state.range = { from, to };
    draw();
  }
}

export const reportsPage = {
  id: 'reports',
  title: 'التقارير',
  navLabel: 'التقارير',
  icon: 'reports',
  group: 'analysis',

  render() {
    return '<div class="page" data-page="reports"><div class="page-loading" role="status">جارٍ التحميل…</div></div>';
  },

  async mount(view, isAlive) {
    host = $('.page', view);
    alive = isAlive;
    await load();
    if (!alive()) return;
    host.addEventListener('click', onClick);
    host.addEventListener('change', onChange);
    draw();
  },
};
