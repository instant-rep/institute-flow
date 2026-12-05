// Settings tab: my password, logins and branches.
// ---------- Settings: my password, staff logins ----------
const ROLE_LABEL = {owner: 'Owner', manager: 'Manager', staff: 'Staff'};
const canManageUsers = () => me && (me.role === 'Owner' || me.role === 'Manager');
function randomPassword() {
  const c = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789', a = new Uint32Array(10);
  crypto.getRandomValues(a); return [...a].map(x => c[x % c.length]).join('');
}
let usersCache = [];
async function fetchUsers() {
  if (LIVE) usersCache = await api('/users');
  else {
    usersCache = Object.entries(USERS).map(([k, u]) => ({id: k, name: k, email: '', role: u.role.toLowerCase(), active: !u.off,
      branches: u.role === 'Owner' ? [] : (u.branches || [1])}));
    if (!isOwner()) usersCache = usersCache.filter(u => u.id === me.name || u.branches.some(b => me.branches.includes(b)));
  }
  return usersCache;
}
function showSettings() {
  setHead('Settings', 'Change your password' + (canManageUsers() ? ' and manage who can sign in.' : '.'));
  const roles = me.role === 'Owner' ? ['staff', 'manager', 'owner'] : ['staff'];
  $('app').innerHTML = `
  <div class="two" style="margin-bottom:18px;align-items:start">
    <div class="card"><h2>My account</h2>
      <div class="who-cell" style="margin-bottom:18px"><div class="mini" style="width:44px;height:44px;font-size:16px">${esc(me.name[0].toUpperCase())}</div>
        <div><b style="font-weight:600">${esc(me.name)}</b><span class="sub">${me.role}${me.email ? ' · ' + esc(me.email) : ''}</span><span class="sub">${isOwner() ? 'Works at all branches' : 'Works at ' + esc(myBranchText())}</span></div></div>
      <div class="sec" style="margin-bottom:14px">Change password</div>
      <div class="f"><label>Current password</label><input id="cp0" type="password" autocomplete="current-password"></div>
      <div class="f" style="margin-top:12px"><label>New password</label><input id="cp1" type="password" autocomplete="new-password" placeholder="At least 8 characters"></div>
      <div class="f" style="margin-top:12px"><label>Confirm new password</label><input id="cp2" type="password" autocomplete="new-password"></div>
      <div class="err" id="cperr"></div>
      <div class="actions" style="margin-top:8px"><button class="primary" onclick="changeMyPassword()">Update password</button></div>
    </div>
    ${canManageUsers() ? `
    <div class="card"><h2>Add a login</h2>
      <p class="muted" style="margin:-6px 0 14px">${me.role === 'Owner' ? 'Staff can enroll students and record payments. Managers can also see the dashboard and deactivate students.' : 'You can add staff logins. Only the owner can add managers.'}</p>
      <div class="fgrid">
        <div class="s3"><label>Full name</label><input id="nu_name" placeholder="e.g. Priya S"></div>
        <div class="s3"><label>${LIVE ? 'Email' : 'Username'}</label><input id="nu_email" ${LIVE ? 'type="email" placeholder="e.g. priya@gmail.com"' : 'placeholder="e.g. priya"'}></div>
        <div class="s3"><label>Role</label><select id="nu_role" onchange="newLoginRole(this.value)">${roles.map(r => `<option value="${r}">${ROLE_LABEL[r]}</option>`).join('')}</select></div>
        <div class="s3"><label>Temporary password</label><div style="display:flex;gap:8px"><input id="nu_pass" value="${randomPassword()}" style="font-family:ui-monospace,Menlo,monospace"><button type="button" onclick="$('nu_pass').value=randomPassword()" title="New random password">New</button></div></div>
      </div>
      <div class="f" id="nu_bwrap"><label>Works at</label><div id="nu_bpick">${branchChecks('nu_b', assignable().length === 1 ? [assignable()[0].id] : curBranch ? [Number(curBranch)] : [], roles[0] === 'manager')}</div>
        <span class="help">Staff need a branch. A manager can look after more than one, or none yet: pick them later in Branches, Edit. Owners see every branch.</span></div>
      <span class="help">Share the ${LIVE ? 'email' : 'username'} and temporary password with them. They can change it here after signing in.</span>
      <div class="err" id="nuerr"></div>
      <div class="actions" style="margin-top:8px"><button class="primary" onclick="addLogin()">Add login</button></div>
    </div>` : ''}
  </div>
  ${isOwner() ? companyCard() : ''}
  ${isOwner() ? `<div class="card" style="margin-bottom:18px"><div class="head" style="margin-bottom:12px"><h2 style="margin:0">Branches</h2>
      <button class="primary sm" onclick="branchModal()">+ Add branch</button></div>
    <div id="blist"></div></div>` : ''}
  ${isOwner() ? `<div class="card" style="margin-bottom:18px"><div class="head" style="margin-bottom:6px"><h2 style="margin:0">Backup</h2>
      <button class="primary sm" onclick="downloadBackup(this)">Download backup</button></div>
    <p class="muted" style="margin:0">Saves every record (students, fees, payments, receipts, refunds, branches, batches, logins' names and roles) to one file. Download it once a week and keep it in Google Drive or a pen drive. Passwords are never included.</p>
    <div id="bkmsg"></div></div>` : ''}
  ${canManageUsers() ? courseCard() : ''}
  ${canManageUsers() ? batchCards() : ''}
  ${canManageUsers() ? `<div class="card"><div class="head" style="margin-bottom:12px"><h2 style="margin:0">Who can sign in</h2></div>
    <div id="ulist"><div class="empty">Loading...</div></div></div>` : ''}`;
  if (isOwner()) drawBranches();
  if (canManageUsers()) { drawCourses(); drawBatches(); drawTrainers(); drawUsers(); }
}
async function drawUsers() {
  try { await fetchUsers(); } catch (e) { if ($('ulist')) $('ulist').innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
  if (!$('ulist')) return;  // left Settings while the list was loading
  const mine = u => (LIVE ? u.id === me.id : u.id === me.name);
  const may = u => me.role === 'Owner' || u.role === 'staff';
  $('ulist').innerHTML = `<div class="tablewrap"><table>
    <thead><tr><th>Name</th><th>Role</th><th>Branches</th><th>Status</th>${LIVE ? '<th class="hm">Last sign-in</th>' : ''}<th class="n">Actions</th></tr></thead><tbody>
    ${usersCache.map(u => `<tr>
      <td class="wrap"><div class="who-cell"><div class="mini ${u.active ? '' : 'off'}">${esc((u.name || '?')[0].toUpperCase())}</div>
        <div>${esc(u.name)}${mine(u) ? ' <span class="muted">(you)</span>' : ''}<span class="sub">${esc(u.email || '')}</span></div></div></td>
      <td>${ROLE_LABEL[u.role]}</td>
      <td class="wrap">${u.role === 'owner' ? '<span class="muted">All branches</span>'
        : (u.branches || []).length ? u.branches.map(id => `<span class="code" title="${esc((branchById(id) || {}).name || '')}">${esc((branchById(id) || {}).code || '?')}</span>`).join(' ')
        : '<span class="neg">None</span>'}</td>
      <td><span class="tag ${u.active ? 'Active' : 'Left'}">${u.active ? 'Active' : 'Turned off'}</span></td>
      ${LIVE ? `<td class="hm">${u.last_sign_in ? showDate(u.last_sign_in.slice(0, 10)) : 'Never'}</td>` : ''}
      <td><div class="rowact">${!mine(u) && may(u) ? `
        ${u.role !== 'owner' ? `<button class="sm" onclick="loginBranches('${esc(u.id)}')">Branches</button>` : ''}
        <button class="sm" onclick="resetLogin('${esc(u.id)}')">Reset password</button>
        ${u.active ? `<button class="sm danger" onclick="setLoginActive('${esc(u.id)}', false, event)">Turn off</button>`
                   : `<button class="sm" onclick="setLoginActive('${esc(u.id)}', true, event)">Turn on</button>`}` : ''}</div></td>
    </tr>`).join('')}
    </tbody></table></div>`;
}
async function changeMyPassword() {
  const p0 = $('cp0').value, p1 = $('cp1').value, p2 = $('cp2').value, err = $('cperr'), btn = event.target;
  err.textContent = ''; err.style.color = '';
  if (!p0) { err.textContent = 'Enter your current password.'; return; }
  if (p1.length < 8) { err.textContent = 'The new password needs at least 8 characters.'; return; }
  if (p1 !== p2) { err.textContent = 'The two new passwords don\'t match.'; return; }
  if (p1 === p0) { err.textContent = 'The new password is the same as the current one.'; return; }
  if (!LIVE) {
    if (USERS[me.name].pass !== p0) { err.textContent = 'Your current password is wrong.'; return; }
    USERS[me.name].pass = p1; saveDemoUsers();
  } else {
    btn.disabled = true; btn.textContent = 'Saving...';
    try {
      const h = {apikey: LIVE.anon_key, 'Content-Type': 'application/json'};
      const chk = await fetch(LIVE.supabase_url + '/auth/v1/token?grant_type=password', {method: 'POST', headers: h, body: JSON.stringify({email: me.email, password: p0})});
      if (!chk.ok) throw new Error('Your current password is wrong.');
      setAuth(await chk.json());
      const r = await fetch(LIVE.supabase_url + '/auth/v1/user', {method: 'PUT', headers: Object.assign({Authorization: 'Bearer ' + auth.access_token}, h), body: JSON.stringify({password: p1})});
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.msg || j.message || 'Could not change the password. Try a stronger one.'); }
    } catch (e) { err.textContent = e.message; return; }
    finally { btn.disabled = false; btn.textContent = 'Update password'; }
  }
  ['cp0', 'cp1', 'cp2'].forEach(k => $(k).value = '');
  err.style.color = 'var(--ok)'; err.textContent = 'Password updated. Use the new one next time you sign in.';
}
async function addLogin() {
  const name = $('nu_name').value.trim(), email = $('nu_email').value.trim().toLowerCase(), role = $('nu_role').value, pass = $('nu_pass').value, err = $('nuerr'), btn = event.target;
  err.textContent = ''; err.style.color = '';
  if (name.length < 2) { err.textContent = 'Enter their full name.'; return; }
  if (LIVE && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { err.textContent = 'Enter a valid email address.'; return; }
  if (!LIVE && !/^[a-z0-9._-]{3,}$/.test(email)) { err.textContent = 'Username: at least 3 letters or numbers, no spaces.'; return; }
  if (pass.length < 8) { err.textContent = 'The password needs at least 8 characters.'; return; }
  const branch_ids = role === 'owner' ? [] : checked('nu_b');
  if (role === 'staff' && !branch_ids.length) { err.textContent = 'Tick the branch they work at.'; return; }
  if (!LIVE) {
    if (USERS[email]) { err.textContent = 'That username is taken.'; return; }
    USERS[email] = {pass, role: ROLE_LABEL[role], branches: branch_ids}; saveDemoUsers();
  } else {
    btn.disabled = true; btn.textContent = 'Adding...';
    try { await api('/users', {full_name: name, email, password: pass, role, branch_ids}); }
    catch (e) { err.textContent = e.message; return; }
    finally { btn.disabled = false; btn.textContent = 'Add login'; }
  }
  $('nu_name').value = ''; $('nu_email').value = ''; $('nu_pass').value = randomPassword();
  err.style.color = 'var(--ok)';
  err.textContent = `Login added for ${name}. Share these with them: ${LIVE ? 'email' : 'username'} ${email}, password ${pass}`;
  drawUsers();
}
function resetLogin(id) {
  const u = usersCache.find(x => x.id === id), pass = randomPassword();
  closeModal();
  const m = document.createElement('div');
  m.className = 'overlay'; m.id = 'modal';
  m.onclick = e => { if (e.target === m) closeModal(); };
  m.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
    <h2>Reset password for ${esc(u.name)}?</h2>
    <div class="muted">Give them this new password. Their old one stops working.</div>
    <div class="f"><label>New password</label><div style="display:flex;gap:8px"><input id="rp" value="${pass}" style="font-family:ui-monospace,Menlo,monospace"><button type="button" onclick="$('rp').value=randomPassword()">New</button></div></div>
    <div class="err" id="rperr"></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="confirmReset('${esc(id)}')">Reset password</button></div></div>`;
  document.body.appendChild(m);
  document.addEventListener('keydown', escClose);
}
async function confirmReset(id) {
  const p = $('rp').value, err = $('rperr'), btn = event.target;
  if (p.length < 8) { err.textContent = 'The password needs at least 8 characters.'; return; }
  if (!LIVE) { USERS[id].pass = p; saveDemoUsers(); }
  else {
    btn.disabled = true; btn.textContent = 'Saving...';
    try { await api('/users/' + id + '/password', {password: p}); }
    catch (e) { err.textContent = e.message; btn.disabled = false; btn.textContent = 'Reset password'; return; }
  }
  const u = usersCache.find(x => x.id === id);
  $('modal').querySelector('.modal').innerHTML = `<h2>Password reset</h2>
    <div class="muted" style="margin-bottom:14px">Share this with ${esc(u.name)}:</div>
    <div class="hint" style="font-size:15px;color:var(--text)">${esc(u.email || u.id)}<br><b style="font-family:ui-monospace,Menlo,monospace">${esc(p)}</b></div>
    <div class="actions"><button class="primary" onclick="closeModal()">Done</button></div>`;
}
async function setLoginActive(id, on, ev) {
  if (!LIVE) { USERS[id].off = !on; saveDemoUsers(); drawUsers(); return; }
  const btn = ev.target; btn.disabled = true;
  try { await api('/users/' + id + '/active?active=' + on, {}); drawUsers(); }
  catch (e) { btn.disabled = false; alert(e.message); }
}

// Branches the signed-in person can link a login to: every active branch for the owner,
// their own branches for a manager.
const assignable = () => branchList().filter(b => b.active);
function newLoginRole(role) {
  $('nu_bwrap').style.display = role === 'owner' ? 'none' : '';
  $('nu_bpick').innerHTML = branchChecks('nu_b', checked('nu_b').slice(0, role === 'manager' ? 99 : 1), role === 'manager');
}
// Branch picker: a dropdown with a search box. Managers can tick several branches;
// staff and single-choice pickers get one.
function branchChecks(prefix, on, multi = true) {
  const list = assignable();
  if (!list.length) return '<div class="muted">No branches yet.</div>';
  const type = multi ? 'checkbox' : 'radio';
  return `<div class="msel" id="${prefix}_box" data-multi="${multi ? 1 : 0}">
    <button type="button" class="msel-btn" onclick="toggleMsel('${prefix}')"><span id="${prefix}_sum"></span><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6"/></svg></button>
    <div class="msel-panel" id="${prefix}_panel" hidden>
      ${list.length > 5 ? `<input class="msel-q" placeholder="Search branches" oninput="filterMsel('${prefix}', this.value)">` : ''}
      <div class="msel-list">${list.map(b => `<label data-q="${esc((b.name + ' ' + b.code).toLowerCase())}"><input type="${type}" name="${prefix}" class="${prefix}" value="${b.id}" ${on.includes(b.id) ? 'checked' : ''} onchange="mselChanged('${prefix}')">${esc(b.name)} <span class="code">${esc(b.code)}</span></label>`).join('')}</div>
    </div></div>`;
}
function mselSummary(prefix) {
  const el = $(prefix + '_sum'); if (!el) return;
  const names = checked(prefix).map(id => (branchById(id) || {}).name || '');
  el.textContent = !names.length ? ($(prefix + '_box').dataset.multi === '1' ? 'Choose branches' : 'Choose a branch')
    : names.length <= 2 ? names.join(', ') : names.length + ' branches';
  el.classList.toggle('muted', !names.length);
}
function toggleMsel(prefix) {
  const p = $(prefix + '_panel'); p.hidden = !p.hidden;
  if (!p.hidden) { const q = p.querySelector('.msel-q'); if (q) q.focus(); }
}
function filterMsel(prefix, q) {
  q = q.trim().toLowerCase();
  $(prefix + '_panel').querySelectorAll('label').forEach(l => { l.hidden = q && !l.dataset.q.includes(q); });
}
function mselChanged(prefix) {
  mselSummary(prefix);
  if ($(prefix + '_box').dataset.multi !== '1') $(prefix + '_panel').hidden = true;
}
// Fill in the button text once a picker is on the page, and close an open one on an outside click.
new MutationObserver(() => document.querySelectorAll('.msel').forEach(m => { if (!m.dataset.ready) { m.dataset.ready = 1; mselSummary(m.id.slice(0, -4)); } }))
  .observe(document.documentElement, {childList: true, subtree: true});
document.addEventListener('click', e => document.querySelectorAll('.msel-panel:not([hidden])').forEach(p => { if (!p.parentNode.contains(e.target)) p.hidden = true; }));
const checked = prefix => [...document.querySelectorAll('input.' + prefix + ':checked')].map(x => Number(x.value));
function drawBranches() {
  const list = db.branches || [];
  const count = b => LIVE ? b.active_students : db.students.filter(s => s.branch === b.id && s.status === 'Active').length;
  const managers = b => LIVE ? b.managers : Object.entries(USERS).filter(([k, u]) => u.role === 'Manager' && !u.off && (u.branches || [1]).includes(b.id)).map(([k]) => k).join(', ');
  $('blist').innerHTML = `<div class="tablewrap"><table>
    <thead><tr><th>Branch</th><th class="hm">Address</th><th>Manager</th><th class="n">Active students</th><th>Status</th><th class="n"></th></tr></thead><tbody>
    ${list.map(b => `<tr>
      <td class="wrap"><b style="font-weight:600">${esc(b.name)}</b> <span class="code">${esc(b.code)}</span>${b.phone ? `<span class="sub">${esc(b.phone)}</span>` : ''}</td>
      <td class="hm wrap"><span class="muted">${esc(b.address || '-')}</span><span class="sub">GSTIN ${esc(b.gstin || COMPANY.gst)}${b.gstin ? '' : ' (company)'}</span></td>
      <td class="wrap">${esc(managers(b) || '-')}</td><td class="n">${count(b)}</td>
      <td><span class="tag ${b.active ? 'Active' : 'Left'}">${b.active ? 'Active' : 'Turned off'}</span></td>
      <td class="n"><button class="sm" onclick="branchModal(${b.id})">Edit</button></td></tr>`).join('')
      || '<tr><td colspan="6" class="empty">No branches yet.</td></tr>'}
    </tbody></table></div>`;
}
function openModal(html) {
  closeModal();
  const m = document.createElement('div');
  m.className = 'overlay'; m.id = 'modal';
  m.onclick = e => { if (e.target === m) closeModal(); };
  m.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(m);
  document.addEventListener('keydown', escClose);
}
// Manager logins, and who runs a branch now (live: from the server; demo: the demo logins).
const managerLogins = () => usersCache.filter(u => u.role === 'manager' && u.active);
const branchManagerIds = b => !b ? [] : LIVE ? (b.manager_ids || [])
  : Object.entries(USERS).filter(([k, u]) => u.role === 'Manager' && !u.off && (u.branches || []).includes(b.id)).map(([k]) => k);
function managerField(b) {
  const list = managerLogins(), cur = branchManagerIds(b)[0] || '';
  if (!list.length) return `<div class="f"><label>Manager</label><span class="help">No manager logins yet. You can add the branch now, then add the manager under Logins and pick their branch there (or come back to Edit).</span></div>`;
  return `<div class="f"><label>Manager</label><select id="bm"><option value="">${cur ? 'Choose the branch manager' : 'Assign later'}</option>
    ${list.map(u => `<option value="${esc(u.id)}" ${u.id === cur ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>
    ${b && cur ? '<span class="help">Changing the manager starts the new one from today. The previous manager keeps their history in reports.</span>' : ''}</div>`;
}
async function branchModal(id) {
  const b = id ? branchById(id) : null;
  if (!usersCache.length) try { await fetchUsers(); } catch (e) {}
  openModal(`<h2>${b ? 'Edit ' + esc(b.name) : 'Add a branch'}</h2>
    <div class="muted">${b ? 'The branch code stays the same because receipts carry it.' : 'The code is 2 to 5 letters and starts this branch\'s receipt numbers, for example THR-1001. It can\'t be changed later.'}</div>
    <div class="f"><label>Branch name</label><input id="bn" value="${esc(b ? b.name : '')}" placeholder="e.g. Velachery"></div>
    <div class="f"><label>Code</label><input id="bc" value="${esc(b ? b.code : '')}" ${b ? 'disabled' : ''} maxlength="5" placeholder="e.g. VEL" style="text-transform:uppercase"></div>
    <div class="f"><label>Address</label><textarea id="ba" placeholder="Shown on this branch's receipts">${esc(b ? b.address : '')}</textarea></div>
    <div class="f"><label>Phone (optional)</label><input id="bp" type="tel" value="${esc(b ? b.phone : '')}"></div>
    <div class="f"><label>GSTIN</label><input id="bg" value="${esc(b ? b.gstin || '' : COMPANY.gst)}" maxlength="15" placeholder="Blank: company GSTIN ${esc(COMPANY.gst)}" style="text-transform:uppercase">
      <span class="help">Printed on receipts this branch issues. Leave blank to use the company GSTIN. Receipts already issued keep the GSTIN they were issued with.</span></div>
    ${managerField(b)}
    ${b ? `<div class="f"><label>Status</label><select id="bs"><option value="1" ${b.active ? 'selected' : ''}>Active</option><option value="0" ${b.active ? '' : 'selected'}>Turned off (no new students)</option></select></div>` : ''}
    <div class="err" id="berr"></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="saveBranch(${b ? b.id : 0})">${b ? 'Save' : 'Add branch'}</button></div>`);
  $('bn').focus();
}
async function saveBranch(id) {
  const name = $('bn').value.trim(), code = $('bc').value.trim().toUpperCase(), address = $('ba').value.trim(), phone = $('bp').value.trim(),
        gstin = cleanGstin($('bg').value), active = id ? $('bs').value === '1' : true, err = $('berr'), btn = event.target;
  if (name.length < 2) { err.textContent = 'Enter the branch name.'; return; }
  if (!id && !/^[A-Z]{2,5}$/.test(code)) { err.textContent = 'The code needs 2 to 5 letters, for example VEL.'; return; }
  if (gstin && !GSTIN_RE.test(gstin)) { err.textContent = 'A GSTIN has 15 characters, like 33ABCDE1234F1Z5. Check it, or leave it blank to use the company GSTIN.'; return; }
  const list = db.branches || [];
  if (list.some(b => b.id !== id && b.name.toLowerCase() === name.toLowerCase())) { err.textContent = 'A branch with that name already exists.'; return; }
  if (!id && list.some(b => b.code === code)) { err.textContent = 'The code ' + code + ' is already used.'; return; }
  if (id && !active && !list.some(b => b.id !== id && b.active)) { err.textContent = 'Keep at least one branch turned on.'; return; }
  const manager_id = $('bm') ? $('bm').value : '';
  if (id && $('bm') && !manager_id && branchManagerIds(list.find(b => b.id === id)).length) { err.textContent = 'Choose the branch manager.'; return; }
  if (LIVE) {
    try { await liveSave(btn, err, () => id ? api('/branches/' + id, {name, address, phone, gstin, active, manager_id}, 'PUT') : api('/branches', {name, code, address, phone, gstin, manager_id})); }
    catch (e) { return; }
  } else {
    if (id) Object.assign(branchById(id), {name, address, phone, gstin, active});
    else list.push({id: Math.max(0, ...list.map(b => b.id)) + 1, name, code, address, phone, gstin, active: true});
    db.branches = list; save();
    const bid = id || list[list.length - 1].id;
    if (manager_id) {
      Object.entries(USERS).forEach(([k, u]) => { if (u.role === 'Manager' && k !== manager_id && (u.branches || []).includes(bid)) u.branches = u.branches.filter(x => x !== bid); });
      const m = USERS[manager_id]; m.branches = [...new Set([...(m.branches || []), bid])].sort(); saveDemoUsers();
    }
  }
  closeModal(); showSettings();
}
function loginBranches(id) {
  const u = usersCache.find(x => x.id === id);
  const mineOnly = !isOwner(), others = (u.branches || []).filter(b => !assignable().some(a => a.id === b));
  openModal(`<h2>Branches for ${esc(u.name)}</h2>
    <div class="muted">${ROLE_LABEL[u.role]} · ${u.role === 'manager' ? 'Tick every branch they manage.' : 'Pick the branch they work at.'}
      Past branches stay in their history for reports.</div>
    <div class="f">${branchChecks('lb', u.branches || [], u.role === 'manager')}</div>
    ${mineOnly && others.length ? `<span class="help">They also work at ${others.map(b => esc((branchById(b) || {}).name || '')).join(', ')}, which you don't manage. That stays as it is.</span>` : ''}
    <div class="err" id="lberr"></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="saveLoginBranches('${esc(id)}')">Save</button></div>`);
}
async function saveLoginBranches(id) {
  const ids = checked('lb'), err = $('lberr'), btn = event.target, u = usersCache.find(x => x.id === id);
  const keep = (u.branches || []).filter(b => !assignable().some(a => a.id === b));
  if (!ids.length && !keep.length) { err.textContent = 'Keep at least one branch. To stop someone signing in, turn their login off.'; return; }
  if (LIVE) {
    btn.disabled = true; btn.textContent = 'Saving...';
    try { await api('/users/' + id + '/branches', {branch_ids: ids}, 'PUT'); }
    catch (e) { err.textContent = e.message; btn.disabled = false; btn.textContent = 'Save'; return; }
  } else { USERS[id].branches = [...new Set([...ids, ...keep])].sort(); saveDemoUsers(); }
  closeModal(); drawUsers(); if (isOwner()) drawBranches();
}

// Owner: company name, address and default GSTIN for receipts and reports.
function companyCard() {
  const c = COMPANY;
  return `<div class="card" style="margin-bottom:18px"><div class="head" style="margin-bottom:6px"><h2 style="margin:0">Company</h2></div>
    <p class="muted" style="margin:0 0 4px">Printed on every receipt and report. A branch with its own GSTIN uses that instead (see Branches). Receipts already issued keep the GSTIN they were issued with.</p>
    <div class="bar" style="margin-top:10px">
      <div><label>Company name</label><input id="cn" value="${esc(c.name)}"></div>
      <div><label>GSTIN</label><input id="cg" value="${esc(c.gst)}" maxlength="15" style="text-transform:uppercase"></div>
    </div>
    <div class="f"><label>Tagline (optional)</label><input id="ct" value="${esc(c.tagline)}"></div>
    <div class="f"><label>Address</label><textarea id="ca">${esc(c.address)}</textarea></div>
    <div class="err" id="cerr2"></div><div id="cmsg"></div>
    <div class="actions" style="margin-top:10px"><button class="primary" onclick="saveCompany(this)">Save company details</button></div></div>`;
}
async function saveCompany(btn) {
  const name = $('cn').value.trim(), tagline = $('ct').value.trim(), address = $('ca').value.trim(), gstin = cleanGstin($('cg').value), err = $('cerr2');
  err.textContent = ''; $('cmsg').textContent = '';
  if (name.length < 2) { err.textContent = 'Enter the company name.'; return; }
  if (address.length < 5) { err.textContent = 'Enter the company address.'; return; }
  if (!GSTIN_RE.test(gstin)) { err.textContent = 'A GSTIN has 15 characters, like 33ABCDE1234F1Z5. Check it and try again.'; return; }
  const c = {name, tagline, address, gstin};
  if (LIVE) { try { await liveSave(btn, err, () => api('/company', c, 'PUT')); } catch (e) { return; } }
  else { db.company = c; applyCompany(c); save(); }
  showSettings();
  $('cmsg').className = 'hint ok'; $('cmsg').textContent = 'Saved. New receipts and reports use these details.';
}

// Owner: every record in one JSON file, kept outside the app in case anything goes wrong.
async function downloadBackup(btn) {
  const msg = $('bkmsg'), label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Preparing...'; msg.className = ''; msg.textContent = '';
  try {
    const data = LIVE ? await api('/backup')
      : {app: 'SEEYAM fee manager (demo)', made_at: new Date().toISOString(), tables: db};
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], {type: 'application/json'}));
    a.download = 'seeyam-backup-' + today() + '.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    const n = data.counts ? data.counts.students + ' students, ' + data.counts.payments + ' payments' : (db.students || []).length + ' students';
    msg.className = 'hint ok'; msg.textContent = 'Backup downloaded (' + n + '). Keep the file somewhere safe.';
  } catch (e) { msg.className = 'err'; msg.textContent = e.message; }
  finally { btn.disabled = false; btn.textContent = label; }
}
