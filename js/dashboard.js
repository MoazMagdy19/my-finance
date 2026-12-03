/* ==========================================================================
   dashboard.js — لوحة التحكم
   كل الأرقام تُحسب من البيانات المسجلة عبر dashboardSummary (finance.js).
   الفترة المختارة تؤثر في: دخل/مصروفات/صافي الفترة، الرسوم، التصنيفات، المقارنة.
   أما "المتاح" و"المدخرات" و"إجمالي الدخل منذ البداية" فأرقام شاملة لا تتأثر بالفترة.
   ========================================================================== */

import { $, esc, moneyHTML, emptyState } from './utils.js';
import { transactionsDb, accountsDb, categoriesDb } from './database.js';
import { dashboardSummary, DASH_PERIODS } from './finance.js';
import { txRowHTML } from './transactions-view.js';
import { flowChart, donutChart, legendHTML, topWithOthers } from './charts.js';
import { safeStorage } from './utils.js';

const PERIOD_KEY = 'myfinance.dashPeriod';
const netTone = (n) => (n > 0 ? 'tone-income' : n < 0 ? 'tone-expense' : '');

/** نص نسبة التغير مقابل الفترة السابقة */
function changeText(pct, goodWhenUp) {
  if (pct === null) return '<span class="tone-muted">لا توجد بيانات للمقارنة</span>';
  if (pct === 0) return '<span class="tone-muted">بدون تغيير</span>';
  const up = pct > 0;
  return `<span class="num ${up === goodWhenUp ? 'tone-income' : 'tone-expense'}">${up ? '+' : '-'}${Math.abs(pct)}%</span>`;
}

function html(s, ctx) {
  const noun = DASH_PERIODS[s.period].noun;
  const top = s.topCategories;
  const hasFlow = s.periodIncome + s.periodExpense > 0;
  const donutRows = topWithOthers(s.categoryBreakdown, 7);

  const topHTML = top.length
    ? `<ul class="bars">${top.map((c) => `
        <li class="bar-row">
          <div class="bar-line"><span class="bar-label">${esc(c.name)}</span><span class="bar-value">${moneyHTML(c.sum)}</span></div>
          <div class="bar-track"><div class="bar-fill expense" style="width:${Math.max(2, Math.round((c.sum / top[0].sum) * 100))}%"></div></div>
        </li>`).join('')}</ul>`
    : emptyState({ iconName: 'list', title: 'لا توجد مصروفات في هذه الفترة', text: 'يُحتسب الترتيب من مصروفاتك الفعلية.' });

  return `
    <div class="dash-period">
      <div class="seg" role="group" aria-label="الفترة الزمنية">
        ${Object.entries(DASH_PERIODS).map(([id, p]) => `<button type="button" data-period="${id}" aria-pressed="${id === s.period}">${esc(p.label)}</button>`).join('')}
      </div>
    </div>

    <section class="panel balance" aria-label="ملخص الرصيد">
      <div class="balance-main">
        <p class="eyebrow">إجمالي الأموال المتاحة</p>
        <p class="balance-figure">${moneyHTML(s.available)}</p>
        <p class="balance-hint">أرصدة الحسابات النشطة، دون حسابات المدخرات</p>
      </div>
      <div class="balance-stats">
        <div class="stat">
          <p class="stat-label"><span class="stat-dot income"></span>دخل ${esc(noun)}</p>
          <p class="stat-value tone-income">${moneyHTML(s.periodIncome)}</p>
        </div>
        <div class="stat">
          <p class="stat-label"><span class="stat-dot expense"></span>مصروفات ${esc(noun)}</p>
          <p class="stat-value tone-expense">${moneyHTML(s.periodExpense)}</p>
        </div>
        <div class="stat">
          <p class="stat-label"><span class="stat-dot"></span>صافي التدفق</p>
          <p class="stat-value ${netTone(s.netFlow)}">${moneyHTML(s.netFlow, { signed: true })}</p>
        </div>
      </div>
    </section>

    <div class="grid grid-charts">
      <section class="panel" aria-labelledby="t-flow">
        <div class="panel-head"><h2 class="panel-title" id="t-flow">الدخل مقابل المصروفات</h2><span class="panel-note">${esc(DASH_PERIODS[s.period].label)}</span></div>
        <div class="panel-body">
          ${hasFlow
            ? `<div class="legend-inline"><span class="li-income"><i></i>الدخل</span><span class="li-expense"><i></i>المصروفات</span></div>${flowChart(s.flow)}`
            : emptyState({ iconName: 'chart', title: 'لا توجد عمليات في هذه الفترة', text: 'سيظهر الرسم عند تسجيل دخل أو مصروفات ضمنها.' })}
        </div>
      </section>
      <section class="panel" aria-labelledby="t-cats">
        <div class="panel-head"><h2 class="panel-title" id="t-cats">توزيع المصروفات</h2><span class="panel-note">حسب التصنيف</span></div>
        <div class="panel-body">
          ${donutRows.length
            ? `${donutChart(donutRows, { centerTop: '', centerBottom: '' }, 'توزيع المصروفات حسب التصنيف')}${legendHTML(donutRows, (v) => moneyHTML(v))}`
            : emptyState({ iconName: 'pie', title: 'لا توجد مصروفات', text: 'ستظهر هنا نسبة كل تصنيف من مصروفات الفترة.' })}
        </div>
      </section>
    </div>

    <div class="grid grid-lower">
      <section class="panel" aria-labelledby="t-recent">
        <div class="panel-head"><h2 class="panel-title" id="t-recent">آخر العمليات</h2></div>
        <div class="panel-body">
          ${s.recent.length
            ? `<ul class="tx-list">${s.recent.map((t) => txRowHTML(t, ctx)).join('')}</ul>`
            : emptyState({ iconName: 'list', title: 'لا توجد عمليات مسجلة', text: 'ستظهر أحدث عملياتك المالية هنا.' })}
        </div>
      </section>

      <div class="stack">
        <section class="panel" aria-labelledby="t-summary">
          <div class="panel-head"><h2 class="panel-title" id="t-summary">ملخص مالي سريع</h2></div>
          <div class="panel-body">
            <dl class="ledger">
              <div class="ledger-row"><dt>إجمالي المدخرات</dt><dd>${moneyHTML(s.savings)}</dd></div>
              <div class="ledger-row"><dt>مصروفات الشقة</dt><dd>${moneyHTML(s.apartment)}</dd></div>
              <div class="ledger-row"><dt>إجمالي الدخل منذ البداية</dt><dd>${moneyHTML(s.lifetimeIncome)}</dd></div>
            </dl>
          </div>
        </section>
        <section class="panel" aria-labelledby="t-top">
          <div class="panel-head"><h2 class="panel-title" id="t-top">أكثر التصنيفات استهلاكًا</h2></div>
          <div class="panel-body">${topHTML}</div>
        </section>
        <section class="panel" aria-labelledby="t-cmp">
          <div class="panel-head"><h2 class="panel-title" id="t-cmp">مقارنة بالفترة السابقة</h2></div>
          <div class="panel-body">
            ${s.prevRange ? `<dl class="ledger">
              <div class="ledger-row"><dt>الدخل</dt><dd>${changeText(s.incomeChange, true)}</dd></div>
              <div class="ledger-row"><dt>المصروفات</dt><dd>${changeText(s.expenseChange, false)}</dd></div>
            </dl>` : '<p class="field-hint">لا ينطبق على عرض «الكل».</p>'}
          </div>
        </section>
      </div>
    </div>`;
}

export const dashboardPage = {
  id: 'dashboard',
  title: 'لوحة التحكم',
  navLabel: 'الرئيسية',
  icon: 'dashboard',
  group: 'main',

  render() {
    return '<div class="page" data-page="dashboard"><div class="page-loading" role="status">جارٍ التحميل…</div></div>';
  },

  async mount(view, alive) {
    const host = $('.page', view);
    const [accounts, transactions, categories] = await Promise.all([
      accountsDb.list(), transactionsDb.list(), categoriesDb.list(),
    ]);
    if (!alive()) return;
    const ctx = {
      accById: new Map(accounts.map((a) => [a.id, a])),
      catById: new Map(categories.map((c) => [c.id, c])),
    };
    let period = safeStorage.get(PERIOD_KEY, 'month');
    if (!DASH_PERIODS[period]) period = 'month';

    const draw = () => {
      host.innerHTML = html(dashboardSummary({ accounts, transactions, categories, period }), ctx);
    };
    host.addEventListener('click', (e) => {
      const b = e.target.closest('[data-period]');
      if (!b) return;
      period = b.dataset.period;
      safeStorage.set(PERIOD_KEY, period);
      draw();
      host.querySelector(`[data-period="${period}"]`).focus({ preventScroll: true });
    });
    draw();
  },
};
