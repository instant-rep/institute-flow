// Students tab.
// ---------- Students tab ----------
let sFilter = 'Active';
function showStudents() {
  setHead('Students', 'Every student in one place. Open a profile, or deactivate and reactivate from here.', true);
  $('app').innerHTML = `
  <div class="card">
    <div class="head" style="margin-bottom:14px"><h2 style="margin:0">All students</h2>
      <button class="primary sm" onclick="go('enroll')">+ Enroll student</button></div>
    <div class="chips" id="chips"></div>
    <div class="sfilters" ${batchList().length ? 'style="grid-template-columns:minmax(220px,2fr) 1fr 1fr"' : ''}>
      <div><label>Search</label><input id="sq" placeholder="Name, ID, phone or course" oninput="drawStudents()"></div>
      <div><label>Course</label><select id="sc" onchange="drawStudents()"><option value="">All courses</option>
        ${[...new Set(visible().map(s => s.course))].sort().map(c => `<option>${esc(c)}</option>`).join('')}</select></div>
      ${batchList().length ? `<div><label>Batch</label><select id="sbf" onchange="drawStudents()"><option value="">All batches</option><option value="none">Not in a batch</option>
        ${batchList().filter(b => !curBranch || b.branch === Number(curBranch)).map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></div>` : ''}
    </div>
    <div class="tablewrap stable"><table>
      <thead><tr><th>Student</th><th>Phone</th><th>Course</th><th>Joining date</th><th>Status</th><th class="n">Balance</th><th class="n">Actions</th></tr></thead>
      <tbody id="srows"></tbody></table></div>
    <div class="scards" id="scards"></div>
  </div>`;
  drawStudents();
}
function setSFilter(f) { sFilter = f; drawStudents(); }
function drawStudents() {
  const q = $('sq').value.trim().toLowerCase(), c = $('sc').value, bf = $('sbf') ? $('sbf').value : '';
  const base = visible().filter(s => (!c || s.course === c) &&
    (!bf || (bf === 'none' ? !batchById(s.batch) : s.batch === Number(bf))) &&
    (!q || [s.name, s.id, s.phone, s.course].join(' ').toLowerCase().includes(q)));
  const groups = [['Active', 'Active', s => s.status === 'Active'], ['Left', 'Left', s => s.status === 'Left'],
                  ['Pending', 'Balance pending', s => s.status === 'Active' && balanceOf(s) > 0], ['All', 'All', () => true]];
  $('chips').innerHTML = groups.map(([k, l, f]) =>
    `<button class="chip ${sFilter === k ? 'on' : ''}" onclick="setSFilter('${k}')">${l} <b>${base.filter(f).length}</b></button>`).join('');
  const list = base.filter(groups.find(g => g[0] === sFilter)[2]);
  const acts = s => `<div class="rowact"><button class="sm" onclick="event.stopPropagation();showDetail('${s.id}')">Profile</button>
    ${canDeactivate() ? (s.status === 'Left'
      ? `<button class="sm" onclick="event.stopPropagation();reactivate('${s.id}')">Reactivate</button>`
      : `<button class="sm danger" onclick="event.stopPropagation();deactivate('${s.id}')">Deactivate</button>`) : ''}</div>`;
  const bal = s => `<span class="${balanceOf(s) > 0 ? 'neg' : 'pos'}">${fmt(balanceOf(s))}</span>`;
  const sub = s => (s.status === 'Left' ? `Left ${showDate(s.leftDate)}` : s.id) + (multiBranch() ? ' · ' + esc(bCode(s)) : '')
    + ((s.moves || []).length ? ' · Shifted' : '') + (batchById(s.batch) ? ' · ' + esc(batchById(s.batch).name) : '');
  $('srows').innerHTML = list.map(s => `
    <tr class="click" onclick="showDetail('${s.id}')">
      <td><div class="who-cell"><div class="mini ${s.status === 'Left' ? 'off' : ''}">${esc(s.name[0].toUpperCase())}</div>
        <div>${esc(s.name)}<span class="sub">${sub(s)}</span></div></div></td>
      <td>${esc(s.phone || '-')}</td><td>${esc(s.course)}</td><td>${joinCell(s)}</td>
      <td><span class="tag ${s.status}">${s.status}</span></td><td class="n">${bal(s)}</td><td>${acts(s)}</td></tr>`).join('')
    || '<tr><td colspan="7" class="empty">No students match.</td></tr>';
  $('scards').innerHTML = list.map(s => `
    <div class="scard">
      <div class="top"><div class="who-cell"><div class="mini ${s.status === 'Left' ? 'off' : ''}">${esc(s.name[0].toUpperCase())}</div>
        <div><b style="font-weight:600">${esc(s.name)}</b><span class="sub">${sub(s)}</span></div></div>
        <span class="tag ${s.status}">${s.status}</span></div>
      <div class="meta"><div><small>Course</small>${esc(s.course)}</div><div><small>${multiBranch() ? 'Branch' : 'Phone'}</small>${multiBranch() ? esc(bName(s)) : esc(s.phone || '-')}</div>
        <div><small>Joining date</small>${joinCell(s)}</div><div><small>Balance</small>${bal(s)}</div></div>
      ${acts(s)}
    </div>`).join('') || '<div class="empty">No students match.</div>';
}
