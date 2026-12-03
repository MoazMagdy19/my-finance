/* ==========================================================================
   charts.js — رسوم SVG بسيطة بدون أي مكتبة خارجية
   الألوان من متغيرات CSS (تتبدل مع الوضع الفاتح/الداكن تلقائيًا).
   كل رسم يحمل role="img" ووصفًا نصيًا، وكل عنصر فيه <title> بقيمته.
   المحور الزمني من اليسار لليمين دائمًا (أرقام وتواريخ لاتينية).
   ========================================================================== */

import { esc, formatAmount } from './utils.js';

const fmtK = (p) => {
  if (p >= 1e6) return `${+(p / 1e6).toFixed(2)}M`;
  if (p >= 1e3) return `${+(p / 1e3).toFixed(1)}k`;
  return String(p);
};

/** سلم محور رأسي "جميل": يُعيد خطواته بالجنيه */
export function niceScale(maxMinor, parts = 4) {
  const maxP = Math.max(0, maxMinor) / 100;
  if (maxP === 0) return { max: 1, step: 0.25, ticks: [0, 0.25, 0.5, 0.75, 1] };
  const raw = maxP / parts;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const ticks = [];
  for (let v = 0; v < maxP + step * 0.999; v += step) ticks.push(+v.toFixed(6));
  return { max: ticks[ticks.length - 1], step, ticks };
}

/* أبعاد الرسم: على الهاتف نستخدم مساحة أضيق حتى لا تتقلص النصوص إلى حجم غير مقروء */
let W = 640;
let H = 250;
const PAD = { l: 46, r: 10, t: 12, b: 28 };
let plotW = W - PAD.l - PAD.r;
let plotH = H - PAD.t - PAD.b;
function setDims() {
  const narrow = typeof window !== 'undefined' && window.innerWidth < 768;
  W = narrow ? 360 : 640;
  H = narrow ? 230 : 250;
  plotW = W - PAD.l - PAD.r;
  plotH = H - PAD.t - PAD.b;
}

function axes(scale, labels, every) {
  const y = (v) => PAD.t + plotH - (v / scale.max) * plotH;
  const grid = scale.ticks.map((v) => `
    <line class="ch-grid" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(v)}" y2="${y(v)}"/>
    <text class="ch-tick" x="${PAD.l - 6}" y="${y(v) + 4}" text-anchor="end">${fmtK(v)}</text>`).join('');
  const n = labels.length;
  const band = plotW / n;
  const xl = labels.map((l, i) => (i % every === 0
    ? `<text class="ch-tick" x="${PAD.l + band * (i + 0.5)}" y="${H - 8}" text-anchor="middle">${esc(l)}</text>` : '')).join('');
  return { y, grid, xl, band };
}

const everyN = (n) => Math.max(1, Math.ceil(n / (W < 400 ? 5 : 9)));

/** أعمدة مزدوجة: دخل مقابل مصروف. items: [{label, income, expense}] (بالقروش) */
export function flowChart(items, ariaLabel = 'الدخل مقابل المصروفات') {
  setDims();
  const scale = niceScale(Math.max(...items.map((i) => Math.max(i.income, i.expense)), 0));
  const { y, grid, xl, band } = axes(scale, items.map((i) => i.label), everyN(items.length));
  const bw = Math.max(2.5, Math.min(18, band * 0.36));
  const base = y(0);
  const bars = items.map((it, i) => {
    const cx = PAD.l + band * (i + 0.5);
    const hi = Math.max(0, base - y(it.income / 100));
    const he = Math.max(0, base - y(it.expense / 100));
    return `<g><title>${esc(it.label)} — دخل ${formatAmount(it.income)} ج.م، مصروف ${formatAmount(it.expense)} ج.م</title>
      <rect class="ch-income" x="${cx - bw - 1}" y="${base - hi}" width="${bw}" height="${hi}" rx="2"/>
      <rect class="ch-expense" x="${cx + 1}" y="${base - he}" width="${bw}" height="${he}" rx="2"/></g>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(ariaLabel)}" direction="ltr">${grid}${bars}${xl}</svg>`;
}

/** خط بمساحة: قيم بالقروش لكل تسمية */
export function lineChart(labels, values, ariaLabel = 'تطور القيمة') {
  setDims();
  const scale = niceScale(Math.max(...values, 0));
  const { y, grid, xl, band } = axes(scale, labels, everyN(labels.length));
  const pts = values.map((v, i) => [PAD.l + band * (i + 0.5), y(v / 100)]);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${y(0)} L${pts[0][0].toFixed(1)},${y(0)} Z`;
  const dots = pts.map((p, i) => `<circle class="ch-dot" cx="${p[0]}" cy="${p[1]}" r="3.5"><title>${esc(labels[i])} — ${formatAmount(values[i])} ج.م</title></circle>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(ariaLabel)}" direction="ltr">${grid}<path class="ch-area" d="${area}"/><path class="ch-line" d="${line}"/>${dots}${xl}</svg>`;
}

/** حلقة (Donut): items [{name, sum}] — الألوان من --c1..--c8 */
export function donutChart(items, { centerTop = '', centerBottom = '' } = {}, ariaLabel = 'التوزيع') {
  const total = items.reduce((a, i) => a + i.sum, 0) || 1;
  const R = 70;
  const C = 2 * Math.PI * R;
  let acc = 0;
  const segs = items.map((it, i) => {
    const len = (it.sum / total) * C;
    const gap = items.length > 1 ? Math.min(2.5, len * 0.2) : 0;
    const el = `<circle class="ch-seg s${(i % 8) + 1}" cx="100" cy="100" r="${R}" fill="none" stroke-width="26"
      stroke-dasharray="${Math.max(0, len - gap).toFixed(2)} ${(C - Math.max(0, len - gap)).toFixed(2)}"
      stroke-dashoffset="${(-acc).toFixed(2)}" transform="rotate(-90 100 100)"><title>${esc(it.name)} — ${formatAmount(it.sum)} ج.م</title></circle>`;
    acc += len;
    return el;
  }).join('');
  return `<svg class="donut" viewBox="0 0 200 200" role="img" aria-label="${esc(ariaLabel)}" direction="ltr">
    ${segs}
    <text class="ch-center-top" x="100" y="97" text-anchor="middle">${esc(centerTop)}</text>
    <text class="ch-center-bottom" x="100" y="116" text-anchor="middle">${esc(centerBottom)}</text></svg>`;
}

/** يجمع ما بعد أول max عنصر تحت "أخرى" للحفاظ على وضوح الرسم */
export function topWithOthers(rows, max = 7) {
  if (rows.length <= max) return rows;
  const head = rows.slice(0, max - 1);
  const rest = rows.slice(max - 1);
  const sum = rest.reduce((a, r) => a + r.sum, 0);
  const total = rows.reduce((a, r) => a + r.sum, 0);
  return [...head, { key: '__others', name: 'أخرى', sum, count: rest.reduce((a, r) => a + r.count, 0), pct: total ? Math.round((sum * 1000) / total) / 10 : null }];
}

/** مفتاح الرسم: الاسم + القيمة + النسبة (حتى لا يعتمد المعنى على اللون وحده) */
export function legendHTML(rows, valueHTML) {
  return `<div class="legend">${rows.map((r) => `
    <div class="legend-row"><span class="sw"></span><span class="legend-name">${esc(r.name)}</span>
      <span class="legend-val">${valueHTML(r.sum)}</span><span class="legend-pct">${r.pct === null ? '' : `<span class="num">${r.pct}%</span>`}</span></div>`).join('')}</div>`;
}
