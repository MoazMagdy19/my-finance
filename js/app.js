/* ==========================================================================
   app.js — نقطة البداية: التنقل (Router)، بناء القوائم، الوضع الفاتح/الداكن
   ========================================================================== */

import { $, $$, esc, icon, safeStorage, formatLongDate } from './utils.js';
import { initDatabase, DbError } from './database.js';
import { dashboardPage } from './dashboard.js';
import { incomePage } from './income.js';
import { expensesPage } from './expenses.js';
import { apartmentPage } from './apartment.js';
import { savingsPage } from './savings.js';
import { accountsPage } from './accounts.js';
import { reportsPage } from './reports.js';
import { analyticsPage } from './analytics.js';
import { backupPage, maybeShowReminder } from './backup.js';

const APP_NAME = 'My Finance';
const THEME_KEY = 'myfinance.theme';

const PAGES = [
  dashboardPage, incomePage, expensesPage, apartmentPage, savingsPage,
  accountsPage, reportsPage, analyticsPage, backupPage,
];

const GROUPS = [
  { id: 'main', label: 'عام' },
  { id: 'flow', label: 'الحركة المالية' },
  { id: 'analysis', label: 'التحليل' },
  { id: 'system', label: 'النظام' },
];

/** الأقسام الظاهرة في التنقل السفلي؛ الباقي داخل "المزيد" */
const BOTTOM_IDS = ['dashboard', 'income', 'expenses', 'apartment'];

const pageById = new Map(PAGES.map((p) => [p.id, p]));
const DEFAULT_ROUTE = 'dashboard';

/* ---------- بناء القوائم ---------- */

function navLink(page, extraClass = '') {
  return `<a class="nav-link ${extraClass}" href="#/${page.id}" data-route="${page.id}" title="${esc(page.title)}">
    ${icon(page.icon)}<span>${esc(page.navLabel)}</span></a>`;
}

function buildSidebar() {
  const html = GROUPS.map((g) => {
    const items = PAGES.filter((p) => p.group === g.id);
    if (!items.length) return '';
    return `<p class="nav-group-label" aria-hidden="true">${esc(g.label)}</p>${items.map((p) => navLink(p)).join('')}`;
  }).join('');
  $('#side-nav').innerHTML = html;
}

function buildBottomNav() {
  const items = BOTTOM_IDS.map((id) => {
    const p = pageById.get(id);
    return `<a class="bn-item" href="#/${p.id}" data-route="${p.id}">
      <span class="bn-pill">${icon(p.icon)}</span><span>${esc(p.navLabel)}</span></a>`;
  }).join('');
  const more = `<button type="button" class="bn-item" id="more-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="more-sheet">
      <span class="bn-pill">${icon('more')}</span><span>المزيد</span></button>`;
  $('#bottom-nav').innerHTML = items + more;
}

function buildSheet() {
  const rest = PAGES.filter((p) => !BOTTOM_IDS.includes(p.id));
  $('#sheet-nav').innerHTML = rest.map((p) => navLink(p)).join('');
}

/* ---------- الوضع الفاتح / الداكن ---------- */

const metaTheme = () => document.querySelector('meta[name="theme-color"]');
const THEME_COLORS = { light: '#eef0f3', dark: '#111519' };

function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function applyTheme(theme, { persist = false } = {}) {
  document.documentElement.setAttribute('data-theme', theme);
  const meta = metaTheme();
  if (meta) meta.setAttribute('content', THEME_COLORS[theme]);
  const btn = $('#theme-toggle');
  if (btn) {
    btn.setAttribute('aria-label', theme === 'dark' ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن');
    btn.setAttribute('title', theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن');
  }
  if (persist) safeStorage.set(THEME_KEY, theme);
}

function initTheme() {
  applyTheme(currentTheme());
  $('#theme-toggle').addEventListener('click', () => {
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', { persist: true });
  });
  // إن لم يختر المستخدم وضعًا بنفسه، نتبع إعداد الجهاز
  const mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
  if (mq && mq.addEventListener) {
    mq.addEventListener('change', (e) => {
      if (!safeStorage.get(THEME_KEY)) applyTheme(e.matches ? 'dark' : 'light');
    });
  }
}

/* ---------- ورقة "المزيد" (الموبايل) ---------- */

const sheet = () => $('#more-sheet');
let lastFocus = null;

function openSheet() {
  const el = sheet();
  lastFocus = document.activeElement;
  el.classList.add('is-open');
  el.setAttribute('aria-hidden', 'false');
  $('#more-btn').setAttribute('aria-expanded', 'true');
  const first = $('.nav-link', el) || $('.icon-btn', el);
  if (first) first.focus({ preventScroll: true });
}

function closeSheet({ restoreFocus = true } = {}) {
  const el = sheet();
  if (!el.classList.contains('is-open')) return;
  el.classList.remove('is-open');
  el.setAttribute('aria-hidden', 'true');
  $('#more-btn').setAttribute('aria-expanded', 'false');
  if (restoreFocus && lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
}

function initSheet() {
  $('#more-btn').addEventListener('click', () => {
    sheet().classList.contains('is-open') ? closeSheet() : openSheet();
  });
  $$('[data-close-sheet]', sheet()).forEach((el) => el.addEventListener('click', () => closeSheet()));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
  // عند الانتقال إلى شاشة كبيرة تُغلق الورقة تلقائيًا
  window.matchMedia('(min-width: 768px)').addEventListener('change', (e) => { if (e.matches) closeSheet({ restoreFocus: false }); });
}

/* ---------- التوجيه ---------- */

function routeFromHash() {
  const m = location.hash.match(/^#\/([\w-]+)/);
  const id = m ? m[1] : DEFAULT_ROUTE;
  return pageById.has(id) ? id : DEFAULT_ROUTE;
}

let currentId = null;
let renderToken = 0;

function render(id, { focus = true } = {}) {
  const page = pageById.get(id);
  const view = $('#view');

  const token = ++renderToken;
  view.innerHTML = page.render();
  view.classList.remove('is-entering');
  void view.offsetWidth; // إعادة تشغيل حركة الدخول
  view.classList.add('is-entering');

  $('#page-title').textContent = page.title;
  document.title = `${page.title} – ${APP_NAME}`;

  const overflowActive = !BOTTOM_IDS.includes(id);
  $$('[data-route]').forEach((a) => {
    if (a.dataset.route === id) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const moreBtn = $('#more-btn');
  if (overflowActive) moreBtn.setAttribute('aria-current', 'page');
  else moreBtn.removeAttribute('aria-current');

  closeSheet({ restoreFocus: false });
  if (focus && currentId !== null) {
    view.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }
  currentId = id;

  // الأقسام التي تحمّل بياناتها من القاعدة: mount(view, isAlive) غير متزامنة
  if (page.mount) {
    const alive = () => token === renderToken;
    Promise.resolve(page.mount(view, alive)).catch((err) => {
      console.error(err);
      if (alive()) {
        view.innerHTML = '<p class="page-error" role="alert">تعذّر تحميل هذا القسم. أعد تحميل الصفحة، وإن تكرر الأمر فقد يكون التخزين المحلي غير متاح.</p>';
      }
    });
  }
}

function onRouteChange() {
  const id = routeFromHash();
  if (!location.hash || location.hash !== `#/${id}`) {
    history.replaceState(null, '', `#/${id}`);
  }
  if (id !== currentId) render(id);
}

/* ---------- التشغيل ---------- */

function init() {
  const dateEl = document.createElement('span');
  dateEl.className = 'topbar-date';
  dateEl.textContent = formatLongDate();
  $('.topbar-actions').before(dateEl);

  buildSidebar();
  buildBottomNav();
  buildSheet();
  initTheme();
  initSheet();

  window.addEventListener('hashchange', onRouteChange);
  const id = routeFromHash();
  if (location.hash !== `#/${id}`) history.replaceState(null, '', `#/${id}`);
  render(id, { focus: false });
}

init();

/* ---------- قاعدة البيانات ---------- */

function showFatal(message) {
  const bar = document.createElement('div');
  bar.setAttribute('role', 'alert');
  bar.className = 'fatal-bar';
  bar.textContent = message;
  document.body.prepend(bar);
}

initDatabase().then(() => maybeShowReminder()).catch((err) => {
  console.error(err);
  showFatal(err instanceof DbError ? err.message : 'تعذّر تشغيل التخزين المحلي، لن تُحفظ بياناتك على هذا الجهاز.');
});
