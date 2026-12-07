/* Core browser utilities: DOM builder, API client, record cache, formatting, dialogs. */
'use strict';

/* ---------- DOM ---------- */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'readOnly') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  const add = c => {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}

/* ---------- formatting ---------- */
const U = {
  num: Shared.num,
  today() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); },
  monthStart() { return U.today().slice(0, 8) + '01'; },
  fmtDate(s) { if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return s || ''; const [y, m, d] = s.slice(0, 10).split('-'); return d + '-' + m + '-' + y; },
  fmtMonth(s) { const m = /^(\d{4})-(\d{2})$/.exec(s || ''); return m ? ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m[2] - 1] + ' ' + m[1] : s || ''; },
  fmtDateTime(s) { const d = new Date(s); return isNaN(d) ? s || '' : U.fmtDate(U.isoDay(d)) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); },
  isoDay(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); },
  money(n) { return (+n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
  rupee(n) { return '₹ ' + U.money(n); },
  compact(n) {
    n = +n || 0; const a = Math.abs(n);
    if (a >= 1e7) return '₹ ' + (n / 1e7).toFixed(2) + ' Cr';
    if (a >= 1e5) return '₹ ' + (n / 1e5).toFixed(2) + ' L';
    return '₹ ' + Math.round(n).toLocaleString('en-IN');
  },
  qty(n) { return (+n || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 }); },
  int(n) { return Math.round(+n || 0).toLocaleString('en-IN'); },
  pct(n) { return (+n || 0).toFixed(2) + '%'; },
  fmt(type, v) {
    if (v === '' || v === null || v === undefined) return '';
    switch (type) {
      case 'money': return U.money(v);
      case 'qty': return U.qty(v);
      case 'int': return U.int(v);
      case 'pct': return U.pct(v);
      case 'date': return U.fmtDate(v);
      case 'month': return U.fmtMonth(v);
      case 'datetime': return U.fmtDateTime(v);
      default: return String(v);
    }
  },
  debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; },
  parseHash() {
    const raw = location.hash.replace(/^#\/?/, '');
    const [path, qs] = raw.split('?');
    return { parts: path.split('/').filter(Boolean), query: Object.fromEntries(new URLSearchParams(qs || '')) };
  },
  qs(obj) { const p = new URLSearchParams(); for (const [k, v] of Object.entries(obj || {})) if (v !== '' && v !== undefined && v !== null && v !== false) p.set(k, v); const s = p.toString(); return s ? '?' + s : ''; },
  download(name, text, type) {
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: type || 'text/plain' })), download: name });
    document.body.appendChild(a); a.click(); a.remove();
  },
};

/* ---------- sign-in storage ---------- */
// Each browser tab keeps its OWN sign-in (sessionStorage). Shared storage (localStorage) let an admin
// signing in on one tab silently turn every other tab into admin on its next reload.
const SESSION_KEYS = ['erp_token', 'erp_user', 'erp_perms', 'erp_admin'];
const Sess = {
  get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* private mode: sign-in lasts until reload */ } },
  clear() { for (const k of SESSION_KEYS) { try { sessionStorage.removeItem(k); } catch (e) { /* ignore */ } } },
};
// Remove any sign-in left in shared storage by older versions so it can never be picked up again.
try { for (const k of SESSION_KEYS) localStorage.removeItem(k); } catch (e) { /* ignore */ }

/* ---------- API ---------- */
const API = {
  token: Sess.get('erp_token') || '',
  user: JSON.parse(Sess.get('erp_user') || 'null'),
  perms: JSON.parse(Sess.get('erp_perms') || '{}'),
  isAdmin: Sess.get('erp_admin') === '1',
  fresh: false,
  onAuthLost: null,
  // The host stops the app when nobody has used it for a while and starts it again on the next
  // request, so that request can be slow or, now and then, fail. A note appears after 1.5 s, reads
  // are retried, and a 503 (the host answering for the app, so nothing was saved) is retried for
  // saves too. Hosting cuts requests off at 120 s, so we stop waiting before that.
  async call(method, url, body) {
    const done = Busy.start();
    try { return await API.send(method, url, body); } finally { done(); }
  },
  async send(method, url, body) {
    const read = method === 'GET';
    const pause = n => new Promise(r => setTimeout(r, 1500 * n));
    let res;
    for (let attempt = 1; ; attempt++) {
      try {
        res = await fetch(url, {
          method,
          headers: Object.assign({ 'Content-Type': 'application/json' }, API.token ? { Authorization: 'Bearer ' + API.token } : {}),
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout ? AbortSignal.timeout(read ? 60e3 : 110e3) : undefined,
        });
      } catch (e) {
        if (read && attempt < 4) { await pause(attempt); continue; }
        if (e && e.name === 'TimeoutError') throw new Error(read ? 'The server took too long to answer. Please try again.' : 'The server took too long to answer. Open the list to check whether it was saved before trying again.');
        throw new Error(read ? 'Cannot reach the server. Check the internet connection and try again.' : 'Cannot reach the server. Open the list to check whether it was saved before trying again.');
      }
      if (attempt < 4 && (res.status === 503 || (read && (res.status === 502 || res.status === 504)))) { await pause(attempt); continue; }
      break;
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (res.status === 401 && url !== '/api/login') { API.setSession('', null); if (API.onAuthLost) API.onAuthLost(); }
    if (!res.ok) {
      const hostTrouble = res.status >= 502 && res.status <= 504;
      throw new Error((data && data.error) || (!hostTrouble ? 'Request failed (' + res.status + ')'
        : read ? 'The server is not answering right now (it may be starting up). Please try again in a moment.'
          : 'The server did not answer properly. Open the list to check whether it was saved before trying again.'));
    }
    return data;
  },
  get: url => API.call('GET', url),
  post: (url, b) => API.call('POST', url, b),
  put: (url, b) => API.call('PUT', url, b),
  del: url => API.call('DELETE', url),
  setSession(token, user, perms, isAdmin) {
    API.token = token; API.user = user; API.perms = perms || {}; API.isAdmin = !!isAdmin;
    if (token) {
      Sess.set('erp_token', token); Sess.set('erp_user', JSON.stringify(user));
      Sess.set('erp_perms', JSON.stringify(API.perms)); Sess.set('erp_admin', API.isAdmin ? '1' : '0');
    } else Sess.clear();
  },
  report: (name, q) => API.get('/api/report/' + name + U.qs(q)),
};

/* ---------- "waiting for the server" note (shown while any request takes over 1.5 s) ---------- */
const Busy = {
  n: 0, el: null,
  start() {
    let shown = false;
    const t = setTimeout(() => { shown = true; Busy.n++; Busy.paint(); }, 1500);
    return () => { clearTimeout(t); if (shown) { Busy.n--; Busy.paint(); } };
  },
  paint() {
    if (!Busy.el) Busy.el = h('div', { class: 'busy', role: 'status' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), 'Waiting for the server… if nobody has used the ERP for a while it is starting up, which can take a few seconds.');
    if (Busy.n > 0 && !Busy.el.isConnected) document.body.appendChild(Busy.el);
    else if (Busy.n <= 0 && Busy.el.isConnected) Busy.el.remove();
  },
};

/* ---------- record cache (masters + documents) ---------- */
const Cache = {
  data: {},
  settings: null,
  async get(col) {
    // A department login may not see every collection; treat that as an empty list.
    if (!this.data[col]) { try { this.data[col] = await API.get('/api/' + col); } catch (e) { if (!API.token) throw e; this.data[col] = []; } }
    return this.data[col];
  },
  async load(cols) { await Promise.all([...new Set(cols)].map(c => this.get(c))); },
  async getSettings(force) { if (!this.settings || force) this.settings = await API.get('/api/settings'); return this.settings; },
  invalidate(col) { if (col) delete this.data[col]; else this.data = {}; },
  list(col) { return this.data[col] || []; },
  byId(col, id) { return (this.data[col] || []).find(r => r.id === id); },
};

/* ---------- permissions (the server enforces the same rules) ---------- */
const Perm = {
  can(area, level) {
    if (API.isAdmin) return true;
    if (!area) return true;
    if (area === 'admin') return false;
    return Shared.levelAtLeast(API.perms[area], level || 'view');
  },
  report(name) { return Perm.can(Shared.REPORT_AREA[name], 'view'); },
  // Can the user open a nav target ("schemaKey", "#/report/x", "#/settings")?
  target(t) {
    if (!t.startsWith('#')) { const s = SCHEMAS[t]; return !!s && Perm.can(s.area, 'view'); }
    const m = /^#\/report\/([^?]+)/.exec(t);
    if (m) return Perm.report(m[1]);
    if (t === '#/reports') return Object.keys(REPORTS).some(Perm.report);
    return true;
  },
};

/* ---------- dialogs & toasts ---------- */
function toast(msg, type) {
  const el = h('div', { class: 'toast ' + (type || 'ok'), role: type === 'err' ? 'alert' : 'status' }, msg);
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.classList.add('out'), type === 'err' ? 6000 : 3000);
  setTimeout(() => el.remove(), type === 'err' ? 6500 : 3500);
}

function modal(title, body, buttons) {
  return new Promise(resolve => {
    const close = v => { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') close(null); };
    const back = h('div', { class: 'modal-back', onclick: e => { if (e.target === back) close(null); } },
      h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('h3', null, title),
        h('div', { class: 'modal-body' }, body),
        h('div', { class: 'modal-actions' }, (buttons || [{ label: 'OK', value: true, primary: true }]).map(b =>
          h('button', { class: 'btn ' + (b.primary ? 'primary' : b.danger ? 'danger' : ''), onclick: () => close(b.value) }, b.label)))));
    document.body.appendChild(back);
    document.addEventListener('keydown', onKey);
    const f = back.querySelector('.modal-actions .primary, .modal-actions .danger');
    if (f) f.focus();
  });
}
const confirmBox = (msg, okLabel, danger) => modal('Please confirm', h('p', null, msg), [{ label: 'Cancel', value: false }, { label: okLabel || 'OK', value: true, primary: !danger, danger: !!danger }]);
// Asks for a line of text. Resolves to the text, or null when cancelled.
const promptBox = async (title, value) => {
  const inp = h('input', { type: 'text', value: value || '', 'aria-label': title, style: { width: '100%' } });
  return (await modal(title, inp, [{ label: 'Cancel', value: false }, { label: 'OK', value: true, primary: true }])) ? inp.value.trim() : null;
};

/* ---------- theme (dark by default, remembered per browser) ---------- */
const Theme = {
  current() { return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'; },
  toggle() {
    const next = Theme.current() === 'dark' ? 'light' : 'dark';
    if (next === 'light') document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme;
    try { localStorage.setItem('erp_theme', next); } catch (e) { /* ignore */ }
  },
  button(extraClass) {
    const moon = icon('moon'); moon.classList.add('ic-moon');
    const sun = icon('sun'); sun.classList.add('ic-sun');
    return h('button', { class: 'icon-btn theme-toggle ' + (extraClass || ''), type: 'button', title: 'Switch light / dark', 'aria-label': 'Switch between light and dark theme', onclick: Theme.toggle }, moon, sun);
  },
};

/* ---------- full screen (Esc returns to normal - the browser handles that key) ---------- */
const FullScreen = {
  supported: () => !!document.documentElement.requestFullscreen,
  on: () => !!document.fullscreenElement,
  enter() {
    if (!FullScreen.supported() || FullScreen.on()) return;
    document.documentElement.requestFullscreen({ navigationUI: 'hide' })
      .then(() => toast('Full screen. Press Esc to return to normal view.'))
      .catch(() => { /* browser refused (no click yet) - the button still works */ });
  },
  exit() { if (FullScreen.on()) document.exitFullscreen().catch(() => {}); },
  toggle() { FullScreen.on() ? FullScreen.exit() : FullScreen.enter(); },
  // Button that shows expand / shrink depending on the current state.
  button(extraClass, withLabel) {
    const b = h('button', { class: (withLabel ? 'chip fs-chip ' : 'icon-btn ') + (extraClass || ''), type: 'button', onclick: FullScreen.toggle });
    const paint = () => {
      const on = FullScreen.on();
      b.title = on ? 'Exit full screen (Esc)' : 'Full screen';
      b.setAttribute('aria-label', b.title);
      b.replaceChildren(icon(on ? 'shrink' : 'expand', withLabel ? 14 : 18), withLabel ? (on ? 'Exit full screen' : 'Full screen') : '');
    };
    paint();
    document.addEventListener('fullscreenchange', () => { if (b.isConnected) paint(); });
    return FullScreen.supported() ? b : null;
  },
};

/* ---------- icons (simple stroke icons) ---------- */
const ICONS = {
  screen: 'M3 4h18v12H3z M9 20h6 M12 16v4',
  mic: 'M12 3a3 3 0 0 1 3 3v4a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z M5 10a7 7 0 0 0 14 0 M12 17v4',
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  db: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  cart: 'M3 4h2l2.4 11h10.2L20 7H6.2M9 20a1 1 0 1 0 0-.01M17 20a1 1 0 1 0 0-.01',
  box: 'M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5l9 4.5 9-4.5M12 12v9',
  factory: 'M3 21V10l6 3.5V10l6 3.5V6h2l1 1.5h1l1-1.5h1V21zM7 17h2M12 17h2M17 17h1',
  trash: 'M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3',
  calc: 'M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01',
  tag: 'M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9zM8 8h.01',
  users: 'M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.15a3.5 3.5 0 0 1 0 6.7',
  rupee: 'M6 4h12M6 9h12M13.5 20 7 13h2.5a4.5 4.5 0 0 0 0-9',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  shield: 'M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6zM9 12l2 2 4-4',
  plus: 'M12 5v14M5 12h14',
  print: 'M7 9V3h10v6M7 18H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M7 14h10v7H7z',
  down: 'M12 4v12m0 0-5-5m5 5 5-5M5 20h14',
  x: 'M6 6l12 12M18 6 6 18',
  menu: 'M4 6h16M4 12h16M4 18h16',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  back: 'M15 18l-6-6 6-6',
  logout: 'M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h10',
  chevron: 'M9 6l6 6-6 6',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16v-5M12 8h.01',
  truck: 'M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a1.5 1.5 0 1 0 0-.01M17 19a1.5 1.5 0 1 0 0-.01',
  drop: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z',
  roll: 'M4 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M7 4h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H7M7 10v8a3 3 0 0 0 0 0',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  shrink: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  yarn: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5 8c4 1 10 1 14 0M4 13c5 1 11 1 16 0M7 18.5c3 .7 7 .7 10 0',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeOff: 'M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3.2 3.9M6.6 6.6C3.8 8.4 2 12 2 12s3.5 6 10 6a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2',
};
function icon(name, size) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size || 18); svg.setAttribute('height', size || 18);
  svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true'); svg.classList.add('ic');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICONS[name] || ICONS.box);
  svg.appendChild(p);
  return svg;
}

/* ------------------------------------------------------------------ */
/* Searchable dropdowns                                                */
/* ------------------------------------------------------------------ */
// Every dropdown on every page is a box you can type in: the list shows the choices containing all the
// words typed, in any order. Arrow keys move, Enter or Tab picks, Esc goes back. The <select> stays
// underneath, hidden, and holds the value, so forms, filters and their change handlers work as before.
// A select can opt out with data-plain (the permission table does: four fixed levels, colour-coded).
const Combo = (() => {
  const VALUE = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  const INDEX = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');
  const MAX = 300; // choices drawn at once; typing narrows the rest
  let seq = 0, open = null; // the combo whose list is showing

  function enhance(sel) {
    if (sel.dataset.combo || sel.multiple || sel.size > 1 || 'plain' in sel.dataset || sel.classList.contains('perm-sel')) return;
    sel.dataset.combo = '1';
    const wrap = document.createElement('div');
    wrap.className = 'combo';
    const input = document.createElement('input');
    Object.assign(input, { type: 'text', className: 'combo-input', autocomplete: 'off', spellcheck: false });
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-expanded', 'false');
    const lab = sel.closest('label'), cap = lab && lab.firstElementChild !== sel && !lab.firstElementChild.contains(sel) ? lab.firstElementChild.textContent : '';
    input.setAttribute('aria-label', sel.getAttribute('aria-label') || cap);
    // forms find the field that had the focus by its path after redrawing
    if (sel.dataset.path) input.dataset.path = sel.dataset.path;
    const focused = document.activeElement === sel; // moving the select below loses its focus
    sel.before(wrap);
    wrap.append(sel, input); // the select first: code looking for "select, input" still finds it
    sel.tabIndex = -1; sel.setAttribute('aria-hidden', 'true');
    const c = { sel, input, list: null, items: [], hi: 0, typed: false };
    // the box shows the chosen option, except while you are typing in it
    c.show = () => {
      input.disabled = sel.disabled;
      if (open === c && document.activeElement === input) return;
      const o = sel.options[INDEX.get.call(sel)];
      input.value = o ? o.textContent : ''; input.title = input.value;
    };
    // values set by code (form refresh, filters) show at once
    Object.defineProperty(sel, 'value', { configurable: true, get() { return VALUE.get.call(this); }, set(v) { VALUE.set.call(this, v); c.show(); } });
    Object.defineProperty(sel, 'selectedIndex', { configurable: true, get() { return INDEX.get.call(this); }, set(v) { INDEX.set.call(this, v); c.show(); } });
    sel.addEventListener('change', c.show);
    sel.addEventListener('focus', () => input.focus());
    input.addEventListener('mousedown', () => { if (open === c) close(); else setTimeout(() => list(c, ''), 0); });
    input.addEventListener('focus', () => { c.typed = false; input.select(); });
    input.addEventListener('input', () => { c.typed = true; list(c, input.value); });
    input.addEventListener('keydown', e => key(c, e));
    input.addEventListener('blur', () => { if (open === c) close(); c.show(); });
    c.show();
    sel._combo = c;
    if (focused) input.focus();
  }

  function list(c, q) {
    if (c.sel.disabled) return;
    if (open && open !== c) close();
    if (!c.list) {
      c.list = document.createElement('div');
      c.list.className = 'combo-list'; c.list.id = 'combo-' + (++seq); c.list.setAttribute('role', 'listbox');
      c.list.addEventListener('mousedown', e => e.preventDefault()); // keep the focus in the box
      c.list.addEventListener('click', e => { const it = e.target.closest('[data-n]'); if (it) pick(c, +it.dataset.n); });
      c.input.setAttribute('aria-controls', c.list.id);
    }
    const terms = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    const cur = INDEX.get.call(c.sel);
    c.items = [...c.sel.options].map((o, i) => ({ o, i, t: o.textContent }))
      .filter(x => !x.o.disabled && (!terms.length || (x.o.value !== '' && terms.every(t => x.t.toLowerCase().includes(t)))));
    // a select with data-free also offers what was typed as a new value (e.g. "New lot: MH-55")
    const typed = String(q || '').trim().replace(/\s+/g, ' ').toUpperCase();
    if (c.sel.dataset.free && typed && ![...c.sel.options].some(o => o.value.toUpperCase() === typed))
      c.items.push({ o: null, i: -1, t: c.sel.dataset.free + ': ' + typed, add: typed });
    c.hi = terms.length ? 0 : Math.max(0, c.items.findIndex(x => x.i === cur));
    const rows = c.items.slice(0, MAX).map((x, n) => {
      const d = document.createElement('div');
      d.className = 'combo-opt' + (x.i === cur ? ' sel' : '');
      d.dataset.n = n; d.id = c.list.id + '-' + n; d.setAttribute('role', 'option'); d.setAttribute('aria-selected', String(x.i === cur));
      d.append(...mark(x.t, terms));
      return d;
    });
    const note = t => { const d = document.createElement('div'); d.className = 'combo-note'; d.textContent = t; return d; };
    if (!c.items.length) rows.push(note('Nothing matches "' + q.trim() + '"'));
    else if (c.items.length > MAX) rows.push(note((c.items.length - MAX) + ' more: type more to narrow down'));
    c.list.replaceChildren(...rows);
    if (!c.list.isConnected) document.body.appendChild(c.list);
    open = c; c.input.setAttribute('aria-expanded', 'true');
    place(c); light(c);
  }
  // the typed words in bold
  function mark(text, terms) {
    if (!terms.length) return [text];
    const low = text.toLowerCase(), hit = new Array(text.length).fill(false);
    for (const t of terms) for (let i = low.indexOf(t); i >= 0; i = low.indexOf(t, i + 1)) hit.fill(true, i, i + t.length);
    const out = [];
    for (let i = 0; i < text.length;) {
      let j = i; while (j < text.length && hit[j] === hit[i]) j++;
      const s = text.slice(i, j);
      if (hit[i]) { const b = document.createElement('b'); b.textContent = s; out.push(b); } else out.push(s);
      i = j;
    }
    return out;
  }
  function light(c) {
    const els = c.list.querySelectorAll('.combo-opt');
    els.forEach((el, n) => el.classList.toggle('hi', n === c.hi));
    const el = els[c.hi];
    if (el) { c.input.setAttribute('aria-activedescendant', el.id); el.scrollIntoView({ block: 'nearest' }); } else c.input.removeAttribute('aria-activedescendant');
  }
  function place(c) {
    const r = c.input.getBoundingClientRect(), l = c.list;
    const w = Math.min(Math.max(r.width, 240), innerWidth - 8);
    l.style.minWidth = Math.min(r.width, innerWidth - 8) + 'px'; l.style.maxWidth = Math.max(w, Math.min(520, innerWidth - 8)) + 'px';
    l.style.left = Math.max(4, Math.min(r.left, innerWidth - w - 4)) + 'px';
    const below = innerHeight - r.bottom - 8, need = Math.min(320, l.scrollHeight);
    if (below < need && r.top > below) { l.style.top = ''; l.style.bottom = (innerHeight - r.top + 2) + 'px'; l.style.maxHeight = Math.min(320, r.top - 8) + 'px'; }
    else { l.style.bottom = ''; l.style.top = (r.bottom + 2) + 'px'; l.style.maxHeight = Math.min(320, Math.max(120, below)) + 'px'; }
  }
  function close() {
    const c = open; if (!c) return;
    open = null;
    if (c.list) c.list.remove();
    c.input.setAttribute('aria-expanded', 'false'); c.input.removeAttribute('aria-activedescendant');
  }
  function pick(c, n) {
    const x = c.items[n];
    close();
    if (!x) return c.show();
    if (x.add) { c.sel.add(new Option(x.add, x.add)); x.i = c.sel.options.length - 1; }
    const changed = INDEX.get.call(c.sel) !== x.i;
    INDEX.set.call(c.sel, x.i);
    c.typed = false; c.show();
    if (changed) c.sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function key(c, e) {
    const isOpen = open === c;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) return list(c, '');
      c.hi = Math.max(0, Math.min(Math.min(c.items.length, MAX) - 1, c.hi + (e.key === 'ArrowDown' ? 1 : -1))); light(c);
    } else if (e.key === 'Enter') {
      if (isOpen) { e.preventDefault(); pick(c, c.hi); }
    } else if (e.key === 'Escape') {
      if (isOpen) { e.preventDefault(); e.stopPropagation(); close(); c.typed = false; c.show(); c.input.select(); }
    } else if (e.key === 'Tab') {
      if (isOpen && c.typed && c.items.length) pick(c, c.hi); else close();
    }
  }

  // every select already on the page, and every one added later
  const scan = root => { if (root.tagName === 'SELECT') enhance(root); else if (root.querySelectorAll) root.querySelectorAll('select').forEach(enhance); };
  new MutationObserver(muts => {
    for (const m of muts) {
      if (m.type === 'attributes') { if (m.target._combo) m.target._combo.show(); continue; }
      m.addedNodes.forEach(scan);
    }
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  if (document.body) scan(document.body);
  addEventListener('resize', () => { if (open) place(open); });
  document.addEventListener('scroll', e => { if (open && !open.list.contains(e.target)) place(open); }, true);
  return { enhance };
})();
