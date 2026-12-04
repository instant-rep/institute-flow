// Small helpers (dates, money, escaping) and the app state.
const LOGO = (size = 40) => `<span class="logo" style="width:${size}px;height:${size}px"><img src="${LION}" alt="${BRAND.name} logo"></span>`;
const TICK = '<svg class="i" viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>';
(function () {
  document.title = 'SEEYAM · Fee manager';
  const f = document.createElement('link'); f.rel = 'icon'; f.type = 'image/png';
  f.href = LION;
  document.head.appendChild(f);
})();
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => (Number(n) < 0 ? '-₹' : '₹') + Math.abs(Number(n)).toLocaleString('en-IN');
const r2 = n => Math.round(Number(n) * 100) / 100;
const P = d => typeof d === 'string' ? new Date(d + 'T00:00:00') : new Date(d);
const iso = d => { const x = P(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
const today = () => iso(new Date());
const addDays = (d, n) => { const x = P(d); x.setDate(x.getDate() + n); return iso(x); };
const addMonths = (d, m) => { const x = P(d); x.setMonth(x.getMonth() + m); return iso(x); };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const showDate = d => { const x = P(d); return String(x.getDate()).padStart(2, '0') + '\u00a0' + MONTHS[x.getMonth()] + '\u00a0' + x.getFullYear(); };  // no-break spaces: a date stays on one line

let db = JSON.parse(localStorage.getItem(KEY) || 'null');
// me = the signed-in person {name, role}. In demo mode the logins are the fixed USERS above;
// once Supabase is set up (LIVE), logins come from Supabase Auth and data from /api.
let me = null, LIVE = null, auth = null;
const demoUser = sessionStorage.getItem('fee_user');
if (demoUser && USERS[demoUser]) me = {name: demoUser, role: USERS[demoUser].role, branches: USERS[demoUser].branches || [1]};
let tab = 'dashboard';
let lastMsg = '';

const canSeeDashboard = () => me && me.role !== 'Staff';
const canDeactivate = () => me && me.role !== 'Staff';
