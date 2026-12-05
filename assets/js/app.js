// Sign-in, the live API, loading data, navigation and the page frame.
function setHead(title, sub, picker) {
  $('ph').innerHTML = `<div class="pagehead"><div><h1>${esc(title)}</h1><p>${esc(sub)}</p></div>${picker ? branchPicker() : ''}</div>`;
}

async function login() {
  const u = $('lu').value.trim(), p = $('lp').value;
  if (LIVE) {
    if (!u || !p) { $('lerr').textContent = 'Enter your email and password.'; return; }
    const b = $('lbtn'); b.disabled = true; b.textContent = 'Signing in...';
    try {
      const r = await fetch(LIVE.supabase_url + '/auth/v1/token?grant_type=password', {method: 'POST',
        headers: {apikey: LIVE.anon_key, 'Content-Type': 'application/json'}, body: JSON.stringify({email: u, password: p})});
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        const raw = j.error_description || j.msg || j.message || j.error || '';
        const why = raw.toLowerCase(), code = (j.error_code || j.error || '').toLowerCase();
        throw new Error(why.includes('confirm') ? 'This email is not confirmed yet. Ask the owner to confirm it in Supabase.'
          : r.status === 429 ? 'Too many tries. Wait a minute and try again.'
          : (code === 'invalid_credentials' || code === 'invalid_grant' || why.includes('invalid login')) ? 'Wrong email or password.'
          : 'Sign-in failed (' + r.status + '): ' + (raw || 'no reason given') + '. Send this message to your admin.');
      }
      setAuth(await r.json());
      await startLive();
    } catch (e) { $('lerr').textContent = e.message || 'Could not sign in. Try again.'; b.disabled = false; b.textContent = 'Sign in'; }
    return;
  }
  const k = u.toLowerCase();
  if (!USERS[k] || USERS[k].pass !== p) { $('lerr').textContent = 'Wrong username or password.'; return; }
  if (USERS[k].off) { $('lerr').textContent = 'This login has been turned off. Ask the owner.'; return; }
  me = {name: k, role: USERS[k].role, branches: USERS[k].branches || [1]}; sessionStorage.setItem('fee_user', k);
  tab = canSeeDashboard() ? 'dashboard' : 'enroll';
  render();
}
function logout(msg) {
  sessionStorage.removeItem('fee_user'); sessionStorage.removeItem('fee_auth');
  me = null; auth = null; if (LIVE) db = {students: [], courses: []};
  render(); if (msg && $('lerr')) $('lerr').textContent = msg;
}

// ---------- live mode: Supabase login + FastAPI backend ----------
function setAuth(a) { auth = {access_token: a.access_token, refresh_token: a.refresh_token}; sessionStorage.setItem('fee_auth', JSON.stringify(auth)); }
async function refreshAuth() {
  const r = await fetch(LIVE.supabase_url + '/auth/v1/token?grant_type=refresh_token', {method: 'POST',
    headers: {apikey: LIVE.anon_key, 'Content-Type': 'application/json'}, body: JSON.stringify({refresh_token: auth.refresh_token})});
  if (!r.ok) return false;
  setAuth(await r.json()); return true;
}
async function api(path, body, method) {
  const go = () => fetch('/api' + path, {method: method || (body ? 'POST' : 'GET'),
    headers: Object.assign({Authorization: 'Bearer ' + (auth && auth.access_token)}, body ? {'Content-Type': 'application/json'} : {}),
    body: body ? JSON.stringify(body) : undefined});
  let r = await go();
  if (r.status === 401 && auth && await refreshAuth()) r = await go();
  if (r.status === 401) { logout('Your session expired. Sign in again.'); throw new Error('Your session expired. Sign in again.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const d = data.detail;
    throw new Error(typeof d === 'string' ? d : Array.isArray(d) ? d.map(x => String(x.msg).replace(/^Value error, /, '')).join(', ') : 'Something went wrong. Try again.');
  }
  return data;
}
// Students of other branches looked up to take a payment ("guests") are kept across reloads.
let guestIds = [];
async function loadData() {
  repCache = null;
  db = await api('/bootstrap');
  applyCompany(db.company);
  for (const sid of guestIds) {
    if (db.students.some(x => x.sid === sid)) continue;
    try { (await api('/students/lookup?q=' + sid)).forEach(x => { x.guest = true; db.students.push(x); }); } catch (e) {}
  }
}
async function startLive() {
  const u = await api('/me');
  me = {id: u.id, name: u.name, role: u.role[0].toUpperCase() + u.role.slice(1), branches: u.branches || []};
  try {
    const r = await fetch(LIVE.supabase_url + '/auth/v1/user', {headers: {apikey: LIVE.anon_key, Authorization: 'Bearer ' + auth.access_token}});
    if (r.ok) me.email = (await r.json()).email;
  } catch (e) {}
  await loadData();
  tab = canSeeDashboard() ? 'dashboard' : 'students';
  render();
}
// Runs a save in live mode: shows "Saving..." on the button, reloads data, shows any error.
async function liveSave(btn, errEl, fn) {
  const label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
  try { const out = await fn(); await loadData(); return out; }
  catch (e) { if (errEl) errEl.textContent = e.message; throw e; }
  finally { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
}
async function init() {
  if (location.protocol !== 'file:') try {
    const r = await fetch('/api/config', {cache: 'no-store'});
    const c = r.ok ? await r.json() : null;
    if (c && c.live) LIVE = c;
  } catch (e) { /* opened as a file or no backend: demo mode */ }
  if (!LIVE) { if (!db) seed(); upgradeDemo(); render(); return; }
  // The server is set up but its code failed to load: show why on the login page.
  if (LIVE.server_error) { me = null; db = {students: [], courses: []}; render(); $('lerr').textContent = 'The server could not start: ' + LIVE.server_error; return; }
  me = null; db = {students: [], courses: []};
  auth = JSON.parse(sessionStorage.getItem('fee_auth') || 'null');
  if (!auth) { render(); return; }
  $('app').innerHTML = '<div class="empty" style="padding:80px 0">Loading...</div>';
  try { await startLive(); } catch (e) { logout(e.message); }
}

function render() {
  document.body.classList.toggle('auth', !me);
  if (!me) {
    $('top').innerHTML = ''; $('ph').innerHTML = '';
    $('app').innerHTML = `
    <div class="auth-grid">
      <section class="auth-art">
        <div class="auth-brand">${LOGO(64)}<div><b>${BRAND.name}</b><small>${BRAND.sub}</small></div></div>
        <div>
          <h2>${BRAND.tagline}</h2>
          <ul>
            <li>${TICK}Term-wise installments with automatic due dates</li>
            <li>${TICK}Instant receipts and a date-wise payment history</li>
            <li>${TICK}Student-wise and all-students fee reports</li>
          </ul>
        </div>
        <small>&copy; ${new Date().getFullYear()} SEEYAM</small>
      </section>
      <section class="auth-form">
        <div class="auth-card">
          <h1>Welcome back</h1>
          <div class="muted" style="margin-bottom:26px">Sign in to SEEYAM fee manager</div>
          <label>${LIVE ? 'Email' : 'Username'}</label><input id="lu" ${LIVE ? 'type="email" autocomplete="email"' : 'autocomplete="username"'} onkeydown="if(event.key==='Enter')$('lp').focus()">
          <div style="height:16px"></div>
          <label>Password</label><input id="lp" type="password" autocomplete="current-password" onkeydown="if(event.key==='Enter')login()">
          <div class="err" id="lerr"></div>
          <button class="primary" id="lbtn" style="width:100%;margin-top:6px" onclick="login()">Sign in</button>
          ${LIVE ? '' : '<div class="hint">Demo logins: owner / owner123, manager / manager123, staff / staff123. This demo saves data only in this browser.</div>'}
        </div>
      </section>
    </div>`;
    return;
  }
  const tabs = [];
  if (canSeeDashboard()) tabs.push(['dashboard', 'Dashboard']);
  tabs.push(['students', 'Students'], ['enquiries', 'Enquiries'], ['enroll', 'Enroll'], ['payments', 'Payments'], ['reports', 'Reports'], ['settings', 'Settings']);
  $('top').innerHTML = `
    <div class="brand">${LOGO(40)}<b>${BRAND.name}</b></div>
    <nav>${tabs.map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" onclick="go('${k}')">${ICONS[k]}${l}${k === 'enquiries' && dueEnqCount() ? `<em class="nbadge">${dueEnqCount()}</em>` : ''}</button>`).join('')}</nav>
    <div class="who"><div class="u"><div class="avatar" title="Sign out" onclick="if(matchMedia('(max-width:600px)').matches)openAccount()">${esc(me.name[0].toUpperCase())}</div><div><b>${esc(me.name)}</b><small>${me.role}</small><small class="wb" title="${esc(myBranchText())}">${esc(myBranchText())}</small></div></div>
      <button onclick="logout()">Sign out</button></div>`;
  if (tab === 'dashboard' && canSeeDashboard()) showDashboard();
  else if (tab === 'students') showStudents();
  else if (tab === 'enquiries') showEnquiries();
  else if (tab === 'settings') showSettings();
  else if (tab === 'enroll') showAdd();
  else if (tab === 'payments') showPayments();
  else showList();
}
function go(t) { enrollFrom = null; tab = t; render(); window.scrollTo(0, 0); }
// On phones the avatar opens a small sheet with the account and Sign out.
function openAccount() {
  closeModal();
  const m = document.createElement('div');
  m.className = 'overlay'; m.id = 'modal';
  m.onclick = e => { if (e.target === m) closeModal(); };
  m.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:18px">
      <div class="avatar" style="background:var(--brand);color:#fff;width:44px;height:44px">${esc(me.name[0].toUpperCase())}</div>
      <div><b style="font-size:16px">${esc(me.name)}</b><div class="muted">${me.role} · ${esc(myBranchText())}</div></div></div>
    <div class="actions" style="margin-top:0"><button onclick="closeModal()">Close</button>
      <button class="primary" onclick="closeModal();logout()">Sign out</button></div></div>`;
  document.body.appendChild(m);
  document.addEventListener('keydown', escClose);
}
