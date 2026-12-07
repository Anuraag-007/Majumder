/* App shell: login, sidebar, router. */
'use strict';

const app = document.getElementById('app');
let mainEl = null, navEl = null, routeSeq = 0, navSearchEl = null, navFilter = null;

function renderLogin(message) {
  mainEl = null;
  const f = { username: '', password: '' };
  const err = h('p', { class: 'login-err', role: 'alert' }, message || '');
  const btn = h('button', { class: 'btn primary block', type: 'submit' }, 'Sign in');
  // Password box with an eye button to show / hide what is typed.
  const pwInput = h('input', { type: 'password', autocomplete: 'current-password', required: true, oninput: e => { f.password = e.target.value; } });
  const eyeBtn = h('button', { type: 'button', class: 'pw-eye', title: 'Show password', 'aria-label': 'Show password', 'aria-pressed': 'false', onclick: e => {
    e.preventDefault();
    const show = pwInput.type === 'password';
    pwInput.type = show ? 'text' : 'password';
    eyeBtn.replaceChildren(icon(show ? 'eyeOff' : 'eye', 18));
    const tip = show ? 'Hide password' : 'Show password';
    eyeBtn.title = tip; eyeBtn.setAttribute('aria-label', tip); eyeBtn.setAttribute('aria-pressed', String(show));
    pwInput.focus();
  } }, icon('eye', 18));
  app.replaceChildren(Theme.button('login-theme'), h('div', { class: 'login' },
    h('form', { class: 'login-card', onsubmit: async e => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true;
      try {
        FullScreen.enter(); // signing in is a click, so the browser allows full screen now
        const r = await API.post('/api/login', f);
        API.setSession(r.token, r.user, r.perms, r.isAdmin);
        API.fresh = true;
        Cache.invalidate();
        if (!location.hash || location.hash === '#/') location.hash = '#/dashboard';
        route();
      } catch (ex) { err.textContent = ex.message; }
      finally { btn.disabled = false; }
    } },
    h('div', { class: 'brand big' }, h('span', { class: 'logo' }, 'MH'), h('div', null, h('b', null, 'Majumdaar Hosiery'), h('small', null, 'ERP'))),
    h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Username'), h('input', { autocomplete: 'username', required: true, oninput: e => { f.username = e.target.value; } })),
    h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Password'), h('div', { class: 'pw-wrap' }, pwInput, eyeBtn)),
    err, btn,
    h('p', { class: 'muted small' }, 'First time? Sign in with admin / admin123 and change the password in Settings.'))));
  const u = app.querySelector('input'); if (u) u.focus();
}

function navTarget(t) { return t.startsWith('#') ? t : '#/list/' + t; }

// Single-key "go to" shortcuts for the most-used screens; the letter is shown in the sidebar, e.g. "Knitting (k)".
const GOTO = [['d', '#/dashboard'], ['g', 'grn'], ['b', 'purchaseBills'], ['k', 'knitting'], ['y', 'dyeing'],
  ['f', 'finishing'], ['o', 'salesOrders'], ['i', 'invoices'], ['r', 'receipts'], ['p', 'payments'], ['a', 'agencyPayments'], ['m', 'items']];
const GOTO_KEY = {}, GOTO_BY_KEY = {};
for (const [k, t] of GOTO) { GOTO_KEY[t] = k; GOTO_BY_KEY[k] = t; }

function buildShell() {
  navEl = h('nav', { class: 'nav', 'aria-label': 'Modules' });
  const openKey = 'erp_nav_open';
  let open = {};
  try { open = JSON.parse(localStorage.getItem(openKey) || '{}'); } catch (e) { open = {}; }
  for (const g of NAV) {
    if (g.href === '#/reports' && !Perm.target('#/reports')) continue;
    if (g.href) { const a = h('a', { class: 'nav-top', href: g.href, 'data-match': g.href }, icon(g.icon), h('span', null, g.href === '#/dashboard' && !Perm.can('dashboard') ? 'Home' : g.t)); if (GOTO_KEY[g.href]) a.appendChild(h('span', { class: 'nav-key' }, '(Alt+' + GOTO_KEY[g.href].toUpperCase() + ')')); navEl.appendChild(a); continue; }
    if (g.kids && !g.kids.some(([, t]) => Perm.target(t))) continue;
    const kids = g.kids.filter(([, t]) => Perm.target(t));
    const list = h('div', { class: 'nav-kids' }, kids.map(([label, t]) => { const a = h('a', { href: navTarget(t), 'data-match': navTarget(t) }, label); if (GOTO_KEY[t]) a.appendChild(h('span', { class: 'nav-key' }, '(Alt+' + GOTO_KEY[t].toUpperCase() + ')')); return a; }));
    const grp = h('div', { class: 'nav-group' + (open[g.t] ? ' open' : '') },
      h('button', { class: 'nav-top', 'aria-expanded': String(!!open[g.t]), onclick: e => {
        grp.classList.toggle('open'); open[g.t] = grp.classList.contains('open'); e.currentTarget.setAttribute('aria-expanded', String(open[g.t]));
        try { localStorage.setItem(openKey, JSON.stringify(open)); } catch (x) { /* ignore */ }
      } }, icon(g.icon), h('span', null, g.t), h('span', { class: 'caret' }, icon('chevron', 14))),
      list);
    navEl.appendChild(grp);
  }
  // Live menu search: filter the sidebar as you type (there are many pages to hunt through).
  const noMatch = h('div', { class: 'nav-empty', hidden: true }, 'No menu item matches.');
  navEl.appendChild(noMatch);
  function filterNav(raw) {
    const q = (raw || '').trim().toLowerCase(), searching = !!q;
    navEl.classList.toggle('searching', searching);
    let shown = 0;
    for (const el of navEl.children) {
      if (!(el.tagName === 'A' && el.classList.contains('nav-top'))) continue;
      const m = !searching || el.textContent.toLowerCase().includes(q);
      el.classList.toggle('nav-hide', !m); if (m) shown++;
    }
    for (const grp of navEl.querySelectorAll('.nav-group')) {
      const span = grp.querySelector('.nav-top span'), title = span ? span.textContent : '';
      const titleMatch = searching && title.toLowerCase().includes(q);
      let any = false;
      for (const a of grp.querySelectorAll('.nav-kids a')) {
        const m = !searching || titleMatch || a.textContent.toLowerCase().includes(q);
        a.classList.toggle('nav-hide', !m); if (m) any = true;
      }
      const show = !searching || titleMatch || any;
      grp.classList.toggle('nav-hide', !show); if (show) shown++;
      const expand = searching ? show : !!open[title];
      grp.classList.toggle('open', expand);
      const btn = grp.querySelector('.nav-top'); if (btn) btn.setAttribute('aria-expanded', String(expand));
    }
    noMatch.hidden = !(searching && shown === 0);
  }
  navFilter = filterNav;
  navSearchEl = h('input', { class: 'nav-search', type: 'search', placeholder: 'Search menu…  ( / )', title: 'Press / or Ctrl+K to search, ? for all shortcuts', 'aria-label': 'Search the menu', autocomplete: 'off',
    oninput: e => filterNav(e.target.value), onkeydown: e => { if (e.key === 'Escape') { e.target.value = ''; filterNav(''); } } });
  mainEl = h('main', { id: 'main', tabindex: -1 });
  const side = h('aside', { class: 'side' },
    h('a', { class: 'brand', href: '#/dashboard' }, h('span', { class: 'logo' }, 'MH'), h('div', null, h('b', null, 'Majumdaar Hosiery'), h('small', null, 'ERP'))),
    navSearchEl,
    navEl,
    h('div', { class: 'side-foot' },
      h('div', { class: 'who' }, h('b', null, API.user.name || API.user.username), h('small', null, API.user.roleName || API.user.role)),
      h('div', { class: 'foot-btns' },
        h('button', { class: 'icon-btn light', title: 'Keyboard shortcuts (press ?)', 'aria-label': 'Keyboard shortcuts', onclick: () => showShortcuts() }, '?'),
        FullScreen.button('light'),
        Theme.button('light'),
        h('button', { class: 'icon-btn light', title: 'Sign out', 'aria-label': 'Sign out', onclick: async () => { try { await API.post('/api/logout'); } catch (e) { /* ignore */ } API.setSession('', null); renderLogin(); } }, icon('logout')))));
  const top = h('header', { class: 'topbar' },
    h('button', { class: 'icon-btn', 'aria-label': 'Menu', onclick: () => document.body.classList.toggle('nav-open') }, icon('menu')),
    h('b', null, 'Majumdaar Hosiery ERP'));
  app.replaceChildren(h('div', { class: 'shell' }, side, h('div', { class: 'content' }, top, mainEl)), h('div', { class: 'scrim', onclick: () => document.body.classList.remove('nav-open') }));
}

function highlightNav() {
  if (navSearchEl && navSearchEl.value) { navSearchEl.value = ''; if (navFilter) navFilter(''); }
  const hash = location.hash || '#/dashboard';
  const path = hash.split('?')[0];
  const { parts } = U.parseHash();
  let best = null;
  for (const a of navEl.querySelectorAll('a[data-match]')) {
    const m = a.dataset.match;
    let score = 0;
    if (m === hash) score = 3;
    else if (m.split('?')[0] === path) score = 2;
    else if (parts[0] === 'edit' && m === '#/list/' + parts[1]) score = 2;
    a.classList.remove('active');
    if (score && (!best || score > best.score)) best = { a, score };
  }
  if (!best) return '';
  {
    best.a.classList.add('active');
    const grp = best.a.closest('.nav-group');
    if (grp && !grp.classList.contains('open')) { grp.classList.add('open'); grp.querySelector('.nav-top').setAttribute('aria-expanded', 'true'); }
  }
  // The colour of the active menu box (same rotation as the CSS nth-child rules), as a theme-aware variable.
  const kids = best.a.closest('.nav-kids');
  if (kids) return 'var(--edge-' + (([...kids.children].indexOf(best.a) + 1) % 7 + 1) + ')';
  const top = best.a.closest('.nav > *');
  return 'var(--edge-' + ([...navEl.children].indexOf(top) % 7 + 1) + ')';
}

async function route() {
  if (!API.token || !API.user) return renderLogin();
  if (!API.fresh) { // pick up role changes made by the admin since the last visit
    try { const me = await API.get('/api/me'); API.setSession(API.token, me.user, me.perms, me.isAdmin); API.fresh = true; mainEl = null; }
    catch (e) { return; }
  }
  if (!mainEl || !mainEl.isConnected) buildShell();
  document.body.classList.remove('nav-open');
  const seq = ++routeSeq;
  const { parts, query } = U.parseHash();
  const view = h('div', { class: 'view' }, h('p', { class: 'muted loading' }, 'Loading…'));
  mainEl.replaceChildren(view);
  mainEl.scrollTop = 0;
  const edge = highlightNav();
  // Screens opened from the menu take the colour of their menu box; the dashboard keeps its mixed colours.
  const themed = !!edge && ['list', 'edit', 'report', 'settings', 'approvals'].includes(parts[0]);
  mainEl.classList.toggle('themed', themed);
  if (themed) mainEl.style.setProperty('--page-edge', edge); else mainEl.style.removeProperty('--page-edge');
  const target = h('div');
  // Pages pass optional sections as null; the native append would print "null".
  target.append = (...kids) => Element.prototype.append.apply(target, kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  try {
    switch (parts[0] || 'dashboard') {
      case 'dashboard': await renderDashboard(target, query); break;
      case 'list': await renderList(target, parts[1], query); break;
      case 'edit': await renderForm(target, parts[1], parts[2] || 'new', query); break;
      case 'approvals': await renderApprovals(target); break;
      case 'report': await renderReport(target, parts[1], query); break;
      case 'reports': renderReportsHub(target); break;
      case 'support': RemoteSupport.render(target); break;
      case 'settings': await renderSettings(target); break;
      default: renderNotFound(target);
    }
  } catch (e) {
    if (!API.token) return;
    target.replaceChildren(h('div', { class: 'banner err' }, e.message));
  }
  if (seq !== routeSeq) return; // a newer navigation took over
  view.replaceChildren(...target.childNodes);
  if (parts[0] === 'edit' && parts[2] === 'new') { const f = view.querySelector('.form input:not([type=checkbox]), .form select, .form textarea'); if (f) f.focus(); }
  document.title = ((view.querySelector('h1') || {}).textContent || 'ERP') + ' · Majumdaar Hosiery';
}

/* ---------- keyboard shortcuts ---------- */
function focusMenuSearch() {
  if (!navSearchEl) return;
  document.body.classList.add('nav-open'); // so it is visible on a phone too
  navSearchEl.focus(); navSearchEl.select();
}
const GOTO_LABEL = { d: 'Dashboard (home)', g: 'GRN', b: 'Purchase Bills', k: 'Knitting', y: 'Dyeing / Colouring', f: 'Finishing',
  o: 'Sales Orders', i: 'Invoices', r: 'Receipts', p: 'Supplier Payments', a: 'Agency Payments', m: 'Items' };
const SHORTCUTS = [
  ['/  or  Ctrl+K', 'Search the menu'],
  ['+  or  Alt+N', 'New entry on the current page'],
  ['Ctrl + S', 'Save the open form'],
  ['Esc', 'Close a dialog, or clear the menu search'],
  ['?', 'Show this help'],
].concat(GOTO.map(([k]) => ['Alt + ' + k.toUpperCase(), GOTO_LABEL[k]]));
function showShortcuts() {
  const body = h('div', { class: 'shortcuts' },
    h('p', { class: 'muted sc-note' }, 'Alt + letter works anywhere, even while you are typing in a box. When you are not typing, the letter alone works too.'),
    SHORTCUTS.map(([k, d]) => h('div', { class: 'sc-row' }, h('kbd', null, k), h('span', null, d))));
  modal('Keyboard shortcuts', body);
}
function isTyping(el) {
  if (!el) return false;
  const t = el.tagName;
  return t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT' || el.isContentEditable;
}
// The letter of a key press: the key itself on Latin layouts, else the physical key (Hindi layout, Alt on a Mac).
const letterOf = e => /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : /^Key[A-Z]$/.test(e.code || '') ? e.code.slice(3).toLowerCase() : '';
// Go to another screen by keyboard; a form with unsaved changes asks first (Stay is the default).
async function goTo(hash) {
  if (document.querySelector('#main .form[data-dirty]')) {
    const leave = await modal('Unsaved changes', h('p', null, 'This form has changes that are not saved yet. Leave without saving them?'),
      [{ label: 'Stay on this page', value: false, primary: true }, { label: 'Leave without saving', value: true, danger: true }]);
    if (!leave) return;
  }
  location.hash = hash;
}
// The same check for clicked links (sidebar, logo, the form's back link, guidance chips ...). Ctrl/Shift-click
// (open in a new tab) is left to the browser, since it does not leave this page.
document.addEventListener('click', e => {
  if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest && e.target.closest('a[href^="#/"]');
  if (!a || a.target === '_blank' || !document.querySelector('#main .form[data-dirty]')) return;
  const href = a.getAttribute('href');
  if (href === location.hash) return;
  e.preventDefault();
  goTo(href);
}, true);
function newEntry() {
  const nb = document.querySelector('#main a.btn.primary[href*="/edit/"]');
  if (!nb || !/\/new$/.test(nb.getAttribute('href') || '')) return false;
  location.hash = nb.getAttribute('href');
  return true;
}
document.addEventListener('keydown', e => {
  if (!API.token || !API.user || document.querySelector('.modal-back')) return; // signed in, and no dialog open
  if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); focusMenuSearch(); return; }
  if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { // save the open form from anywhere on the page
    e.preventDefault();
    const sb = document.querySelector('#main button[data-save]:not([disabled])');
    if (sb) sb.click();
    return;
  }
  // Alt + letter: the same keys, working anywhere, even while typing in a box. (Alt+Shift is left alone:
  // on Windows it switches the keyboard language.)
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    const k = letterOf(e);
    if (k === 'n') { if (newEntry()) e.preventDefault(); return; }
    const t = GOTO_BY_KEY[k];
    if (t && Perm.target(t)) { e.preventDefault(); goTo(navTarget(t)); }
    return;
  }
  if (isTyping(e.target) || e.altKey || e.ctrlKey || e.metaKey) return;  // the rest are plain single keys
  if (e.key === '/') { e.preventDefault(); focusMenuSearch(); return; }
  if (e.key === '?') { e.preventDefault(); showShortcuts(); return; }
  if (e.key === 'n' || e.key === 'N' || e.key === '+') { if (newEntry()) e.preventDefault(); return; } // new entry
  const g = GOTO_BY_KEY[letterOf(e)]; // single-key "go to" a screen
  if (g && Perm.target(g)) { e.preventDefault(); goTo(navTarget(g)); }
});

API.onAuthLost = () => renderLogin('Your session has ended. Please sign in again.');
window.addEventListener('hashchange', route);
if (!location.hash) history.replaceState(null, '', '#/dashboard');
route();
