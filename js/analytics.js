/* analytics.js — التوقعات المالية (المرحلة 8). تقديرات من بياناتك السابقة وليست أرقامًا مؤكدة. */

import { $, esc, moneyHTML, emptyState, formatDate, monthLabel } from './utils.js';
import { accountsDb, transactionsDb, goalsDb, phasesDb, getSetting } from './database.js';
import { forecast } from './forecast.js';
import { lineChart } from './charts.js';

const tone = (n) => (n > 0 ? 'tone-income' : n < 0 ? 'tone-expense' : '');

function html(f, deduct) {
  if (!f.ok) {
    return `<section class="panel">${emptyState({ iconName: 'forecast', title: 'البيانات غير كافية للتوقع',
      text: 'يحتاج التوقع إلى شهر مكتمل واحد على الأقل بعد الشهر الذي بدأت فيه التسجيل (لأنه غالبًا ناقص). سجّل عملياتك وعُد لاحقًا.', page: true })}</section>`;
  }
  const me = f.monthEnd;
  const chartOk = f.series.every((v) => v >= 0);
  return `
    <p class="notice" role="note"><strong>هذه تقديرات وليست أرقامًا مؤكدة.</strong> تُبنى على متوسط ${f.n === 1 ? 'شهر مكتمل واحد' : `${f.n} أشهر مكتملة`} سابقة، وتفترض أن دخلك ومصروفاتك ستستمر بنفس المتوسط. أي تغيير في ظروفك يغيّر النتيجة.</p>

    <label class="check fc-toggle"><input type="checkbox" id="fc-apt" ${deduct ? 'checked' : ''}> استبعد مصروفات الشقة من المتوسط واخصم المتبقي من ميزانيتها مرة واحدة</label>

    <div class="grid backup-grid">
      <section class="panel"><div class="panel-head"><h2 class="panel-title">المتوسطات الشهرية</h2><span class="panel-note">تقدير</span></div>
        <div class="panel-body"><dl class="ledger">
          <div class="ledger-row"><dt>متوسط الدخل</dt><dd class="tone-income">${moneyHTML(f.avgIncome)}</dd></div>
          <div class="ledger-row"><dt>متوسط المصروفات</dt><dd class="tone-expense">${moneyHTML(f.avgExpense)}</dd></div>
          <div class="ledger-row"><dt>متوسط الادخار الشهري (الصافي)</dt><dd class="${tone(f.avgNet)}">${moneyHTML(f.avgNet, { signed: true })}</dd></div>
        </dl>
        <table class="cmp"><thead><tr><th>الشهر</th><th>الدخل</th><th>المصروفات</th></tr></thead><tbody>
          ${f.rows.map((r) => `<tr><th>${esc(monthLabel(r.from.slice(0, 7)))}</th><td>${moneyHTML(r.income)}</td><td>${moneyHTML(r.expense)}</td></tr>`).join('')}
        </tbody></table>
        <p class="field-hint">الشهر الذي بدأت فيه التسجيل لا يُحتسب لأنه غالبًا ناقص.</p></div></section>

      <section class="panel"><div class="panel-head"><h2 class="panel-title">الرصيد المتاح المتوقع</h2><span class="panel-note">تقدير</span></div>
        <div class="panel-body"><dl class="ledger">
          <div class="ledger-row"><dt>الرصيد المتاح الآن</dt><dd>${moneyHTML(f.available)}</dd></div>
          <div class="ledger-row"><dt>نهاية هذا الشهر</dt><dd class="${tone(me.balance)}">${moneyHTML(me.balance)}</dd></div>
          ${f.projections.map((p) => `<div class="ledger-row"><dt>بعد ${p.months === 12 ? 'سنة' : `${p.months} أشهر`}</dt><dd class="${tone(p.balance)}">${moneyHTML(p.balance)}</dd></div>`).join('')}
        </dl>
        <p class="field-hint">نهاية الشهر = المتاح الآن + ما تبقّى من متوسط الدخل − ما تبقّى من متوسط المصروفات (لا يقل أي منهما عن صفر).</p>
        ${deduct ? `<p class="field-hint">المتبقي من ميزانية الشقة المخصوم: ${moneyHTML(f.aptRemaining)}</p>` : ''}
        ${chartOk ? lineChart(f.series.map((_, k) => `+${k}`), f.series, 'الرصيد المتاح المتوقع خلال 12 شهرًا') + '<p class="field-hint">المحور الأفقي: عدد الأشهر من اليوم.</p>' : '<p class="field-hint">لا يُرسم المنحنى لأن الرصيد المتوقع يصبح سالبًا في إحدى النقاط.</p>'}
        </div></section>
    </div>

    <section class="panel"><div class="panel-head"><h2 class="panel-title">الوصول إلى أهداف الادخار</h2><span class="panel-note">تقدير</span></div>
      <div class="panel-body">${f.goalRows.length ? `<ul class="bars">${f.goalRows.map((g) => `
        <li class="bar-row"><div class="bar-line"><span class="bar-label">${esc(g.goal.name)}</span><span class="bar-value">${moneyHTML(g.current)} من ${moneyHTML(g.goal.target)}</span></div>
        <p class="field-hint">${g.achieved ? 'تم الوصول إلى الهدف.'
          : g.eta ? `بمتوسط إيداع صافٍ ${(g.avgNet / 100).toLocaleString('en-US')} ج.م شهريًا، يُتوقع الوصول خلال ${g.eta.months} شهرًا تقريبًا (حوالي ${esc(formatDate(g.eta.date))}).`
          : 'لا يمكن التقدير: لا توجد إيداعات صافية موجبة في الأشهر المعتمدة.'}</p></li>`).join('')}</ul>`
        : emptyState({ iconName: 'savings', title: 'لا توجد أهداف ادخار', text: 'أنشئ هدفًا من صفحة المدخرات ليظهر تقدير الوصول إليه.' })}</div></section>`;
}

export const analyticsPage = {
  id: 'forecast',
  title: 'التوقعات المالية',
  navLabel: 'التوقعات',
  icon: 'forecast',
  group: 'analysis',

  render() {
    return '<div class="page" data-page="forecast"><div class="page-loading" role="status">جارٍ التحميل…</div></div>';
  },

  async mount(view, alive) {
    const host = $('.page', view);
    const [accounts, transactions, goals, phases, info] = await Promise.all([
      accountsDb.list(), transactionsDb.list(), goalsDb.list(), phasesDb.list(), getSetting('apartment', { totalBudget: 0 }),
    ]);
    if (!alive()) return;
    let deduct = false;
    const draw = () => {
      host.innerHTML = html(forecast({ accounts, transactions, goals, info: info || { totalBudget: 0 }, phases, deductApartment: deduct }), deduct);
      const cb = $('#fc-apt', host);
      if (cb) cb.addEventListener('change', () => { deduct = cb.checked; draw(); $('#fc-apt', host).focus({ preventScroll: true }); });
    };
    draw();
  },
};
