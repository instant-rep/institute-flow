// Trainers and batches: the lists in Settings, the batch picker on Enroll and the profile, and the Batches report.
// ---------- lookups ----------
// Trainers are shared by every branch. Batches belong to one branch and one course.
const trainerList = () => (db && db.trainers) || [];
const trainerById = id => trainerList().find(t => t.id === Number(id)) || null;
const batchById = id => ((db && db.batches) || []).find(b => b.id === Number(id)) || null;
// Batches of the branches this login works at (the live server already sends only those).
const batchList = () => ((db && db.batches) || []).filter(b => LIVE || branchList().some(x => x.id === b.branch));
const batchesFor = (branch, course) => batchList().filter(b => b.active && b.branch === Number(branch) && b.course === course);
const batchStudents = b => db.students.filter(s => s.batch === b.id && s.status === 'Active');
const trainerOf = b => (trainerById(b.trainer) || {}).name || b.trainer_name || '';
const seatsText = b => batchStudents(b).length + (b.seats ? ' / ' + b.seats : '');
// Courses offered now (Settings > Courses). Turned-off ones stay on old students but aren't offered.
const activeCourses = () => ((db && db.courses) || []).filter(c => c.active !== false);
const courseNames = () => activeCourses().map(c => c.name).sort();
const courseByName = n => ((db && db.courses) || []).find(c => c.name.toLowerCase() === String(n).trim().toLowerCase()) || null;
// "Batch: Morning A · Mon to Fri, 7 to 9 AM · Trainer Arun T"
function batchText(s) {
  const b = batchById(s.batch);
  if (!b) return '';
  return 'Batch: ' + [b.name, b.timing, trainerOf(b) ? 'Trainer ' + trainerOf(b) : ''].filter(Boolean).join(' · ');
}

// ---------- Settings: batches and trainers ----------
function batchCards() {
  return `<div class="card" style="margin-bottom:18px"><div class="head" style="margin-bottom:12px"><h2 style="margin:0">Batches</h2>
      <button class="primary sm" onclick="batchModal()">+ Add batch</button></div>
    <div id="batlist"></div></div>
  <div class="card" style="margin-bottom:18px"><div class="head" style="margin-bottom:12px"><h2 style="margin:0">Trainers</h2>
      <button class="primary sm" onclick="trainerModal()">+ Add trainer</button></div>
    <div id="trlist"></div></div>`;
}
function drawBatches() {
  const list = batchList(), many = multiBranch();
  $('batlist').innerHTML = `<div class="tablewrap"><table>
    <thead><tr><th>Batch</th>${many ? '<th class="hm">Branch</th>' : ''}<th>Course</th><th class="hm">Trainer</th><th class="n">Students</th><th>Status</th><th class="n"></th></tr></thead><tbody>
    ${list.map(b => `<tr>
      <td class="wrap"><b style="font-weight:600">${esc(b.name)}</b>${b.timing ? `<span class="sub">${esc(b.timing)}</span>` : ''}</td>
      ${many ? `<td class="hm">${esc((branchById(b.branch) || {}).name || '')}</td>` : ''}
      <td class="wrap">${esc(b.course)}</td><td class="hm wrap">${esc(trainerOf(b) || '-')}</td>
      <td class="n">${seatsText(b)}</td>
      <td><span class="tag ${b.active ? 'Active' : 'Left'}">${b.active ? 'Running' : 'Closed'}</span></td>
      <td class="n"><button class="sm" onclick="batchModal(${b.id})">Edit</button></td></tr>`).join('')
      || `<tr><td colspan="${many ? 7 : 6}" class="empty">No batches yet. Add one, then put students in it from Enroll or their profile.</td></tr>`}
    </tbody></table></div>`;
}
function drawTrainers() {
  const list = trainerList(), running = t => batchList().filter(b => b.active && b.trainer === t.id);
  $('trlist').innerHTML = `<div class="tablewrap"><table>
    <thead><tr><th>Trainer</th><th class="hm">Phone</th><th>Batches</th><th>Status</th><th class="n"></th></tr></thead><tbody>
    ${list.map(t => `<tr>
      <td class="wrap"><b style="font-weight:600">${esc(t.name)}</b>${t.skills ? `<span class="sub">${esc(t.skills)}</span>` : ''}</td>
      <td class="hm">${esc(t.phone || '-')}</td>
      <td class="wrap">${esc(running(t).map(b => b.name).join(', ') || '-')}</td>
      <td><span class="tag ${t.active ? 'Active' : 'Left'}">${t.active ? 'Active' : 'Turned off'}</span></td>
      <td class="n"><button class="sm" onclick="trainerModal(${t.id})">Edit</button></td></tr>`).join('')
      || '<tr><td colspan="5" class="empty">No trainers yet.</td></tr>'}
    </tbody></table></div>`;
}
function trainerModal(id) {
  const t = id ? trainerById(id) : null;
  openModal(`<h2>${t ? 'Edit ' + esc(t.name) : 'Add a trainer'}</h2>
    <div class="muted">Trainers can teach at any branch. Pick them when you add a batch.</div>
    <div class="f"><label>Name</label><input id="tn" value="${esc(t ? t.name : '')}" placeholder="e.g. Arun T"></div>
    <div class="f"><label>Phone (optional)</label><input id="tp" type="tel" value="${esc(t ? t.phone : '')}"></div>
    <div class="f"><label>Email (optional)</label><input id="te" type="email" value="${esc(t ? t.email : '')}"></div>
    <div class="f"><label>Teaches (optional)</label><input id="tk" value="${esc(t ? t.skills : '')}" placeholder="e.g. Python, SQL, Power BI"></div>
    ${t ? `<div class="f"><label>Status</label><select id="ts"><option value="1" ${t.active ? 'selected' : ''}>Active</option><option value="0" ${t.active ? '' : 'selected'}>Turned off (left the institute)</option></select></div>` : ''}
    <div class="err" id="terr"></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="saveTrainer(${t ? t.id : 0})">${t ? 'Save' : 'Add trainer'}</button></div>`);
  $('tn').focus();
}
async function saveTrainer(id) {
  const body = {name: $('tn').value.trim(), phone: $('tp').value.trim(), email: $('te').value.trim(), skills: $('tk').value.trim(),
                active: id ? $('ts').value === '1' : true}, err = $('terr');
  if (body.name.length < 2) { err.textContent = 'Enter the trainer\'s name.'; return; }
  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) { err.textContent = 'Enter a valid email address.'; return; }
  if (trainerList().some(t => t.id !== id && t.name.toLowerCase() === body.name.toLowerCase())) { err.textContent = 'A trainer with that name already exists.'; return; }
  if (LIVE) {
    try { await liveSave(event.target, err, () => id ? api('/trainers/' + id, body, 'PUT') : api('/trainers', body)); } catch (e) { return; }
  } else {
    db.trainers = trainerList();
    if (id) Object.assign(trainerById(id), body);
    else db.trainers.push({id: Math.max(0, ...db.trainers.map(t => t.id)) + 1, ...body});
    save();
  }
  closeModal(); showSettings();
}
function batchModal(id) {
  const b = id ? batchById(id) : null, n = b ? batchStudents(b).length : 0;
  const branches = branchList().filter(x => x.active || (b && x.id === b.branch));
  const pickBranch = b ? b.branch : branches.some(x => String(x.id) === String(curBranch)) ? Number(curBranch) : branches.length === 1 ? branches[0].id : '';
  const trainers = trainerList().filter(t => t.active || (b && t.id === b.trainer));
  const locked = b && n ? 'disabled' : '';
  openModal(`<h2>${b ? 'Edit ' + esc(b.name) : 'Add a batch'}</h2>
    <div class="muted">A batch is a group of students of one course at one branch, with a timing and a trainer.</div>
    <div class="f"><label>Batch name</label><input id="atn" value="${esc(b ? b.name : '')}" placeholder="e.g. Data Analytics, weekday morning"></div>
    <div class="f"><label>Branch</label><select id="atb" ${locked}><option value="">Choose branch</option>
      ${branches.map(x => `<option value="${x.id}" ${x.id === pickBranch ? 'selected' : ''}>${esc(x.name)} (${esc(x.code)})</option>`).join('')}</select></div>
    <div class="f"><label>Course</label><select id="atc" ${locked}><option value="">Choose course</option>
      ${courseNames().map(c => `<option ${b && b.course === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      ${locked ? `<span class="help">${n} student${n === 1 ? ' is' : 's are'} in this batch, so the branch and course stay the same.</span>` : ''}</div>
    <div class="f"><label>Trainer</label><select id="att"><option value="">${trainers.length ? 'No trainer yet' : 'No trainers yet: add one under Trainers'}</option>
      ${trainers.map(t => `<option value="${t.id}" ${b && b.trainer === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
    <div class="f"><label>Timing (optional)</label><input id="ati" value="${esc(b ? b.timing : '')}" placeholder="e.g. Mon to Fri, 7 to 9 AM"></div>
    <div class="fgrid" style="margin-top:14px">
      <div class="s3"><label>Start date (optional)</label><input id="atd" type="date" value="${b && b.start_date ? b.start_date : ''}"></div>
      <div class="s3"><label>Seats (optional)</label><input id="ats" type="number" min="1" value="${b && b.seats ? b.seats : ''}" placeholder="e.g. 20"></div></div>
    ${b ? `<div class="f"><label>Status</label><select id="atx"><option value="1" ${b.active ? 'selected' : ''}>Running</option><option value="0" ${b.active ? '' : 'selected'}>Closed (no new students)</option></select></div>` : ''}
    <div class="err" id="aterr"></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="saveBatch(${b ? b.id : 0})">${b ? 'Save' : 'Add batch'}</button></div>`);
  $('atn').focus();
}
async function saveBatch(id) {
  const name = $('atn').value.trim(), branch = Number($('atb').value), course = $('atc').value, err = $('aterr');
  const trainer = $('att').value ? Number($('att').value) : null, timing = $('ati').value.trim(), start_date = $('atd').value || null;
  const seats = $('ats').value ? Number($('ats').value) : null, active = id ? $('atx').value === '1' : true;
  if (name.length < 2) { err.textContent = 'Enter the batch name.'; return; }
  if (!branch) { err.textContent = 'Choose the branch.'; return; }
  if (!course) { err.textContent = 'Choose the course.'; return; }
  if (seats !== null && !(seats >= 1)) { err.textContent = 'Seats must be 1 or more.'; return; }
  if (batchList().some(b => b.id !== id && b.branch === branch && b.name.toLowerCase() === name.toLowerCase())) { err.textContent = 'This branch already has a batch with that name.'; return; }
  if (LIVE) {
    const c = db.courses.find(x => x.name === course);
    const body = {name, branch_id: branch, course_id: c.id, trainer_id: trainer, timing, start_date, seats, active};
    try { await liveSave(event.target, err, () => id ? api('/batches/' + id, body, 'PUT') : api('/batches', body)); } catch (e) { return; }
  } else {
    db.batches = (db.batches || []);
    const row = {name, branch, course, trainer, timing, start_date, seats, active};
    if (id) Object.assign(batchById(id), row);
    else db.batches.push({id: Math.max(0, ...db.batches.map(b => b.id)) + 1, ...row});
    save();
  }
  closeModal(); showSettings();
}

// ---------- a student's batch ----------
const canPickBatch = s => s.status === 'Active' && !isGuest(s) && (s.batch || batchesFor(s.branch, s.course).length);
function batchOptions(list, cur, none) {
  return `<option value="">${esc(none)}</option>` + list.map(b => `<option value="${b.id}" ${b.id === cur ? 'selected' : ''}>${esc(b.name)}${b.timing ? ' · ' + esc(b.timing) : ''}${b.seats && batchStudents(b).length >= b.seats && b.id !== cur ? ' (full)' : ''}</option>`).join('');
}
function batchPick(id) {
  const s = db.students.find(x => x.id === id), list = batchesFor(s.branch, s.course);
  const cur = batchById(s.batch);
  if (cur && !list.includes(cur)) list.unshift(cur);
  openModal(`<h2>Batch for ${esc(s.name)}</h2>
    <div class="muted">${esc(s.course)} batches at ${esc(bName(s))}.</div>
    <div class="f"><label>Batch</label><select id="sbat">${batchOptions(list, s.batch, 'Not in a batch')}</select></div>
    <div class="err" id="sberr"></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="saveBatchPick('${s.id}')">Save</button></div>`);
}
async function saveBatchPick(id) {
  const s = db.students.find(x => x.id === id), v = $('sbat').value ? Number($('sbat').value) : null, b = batchById(v);
  if (b && b.seats && v !== s.batch && batchStudents(b).length >= b.seats) { $('sberr').textContent = b.name + ' is full (' + b.seats + ' seats). Raise the seats in Settings first.'; return; }
  if (LIVE) {
    try { await liveSave(event.target, $('sberr'), () => api('/enrollments/' + s.eid + '/batch', {batch_id: v}, 'PUT')); } catch (e) { return; }
  } else { s.batch = v; save(); }
  closeModal(); showDetail(id);
}
// Enroll form: batches of the chosen branch and course.
function fillEnrollBatches() {
  const el = $('eba'); if (!el) return;
  const list = batchesFor(enrollBranchValue(), $('co').value.trim()), keep = Number(el.value) || null;
  el.innerHTML = batchOptions(list, list.some(b => b.id === keep) ? keep : null, list.length ? 'No batch yet' : 'No batches for this course yet');
  el.disabled = !list.length;
}

// ---------- Reports > Batches ----------
function batchReport(sc) {
  const list = batchList().filter(b => sc.has(b.branch)), inPeriod = s => moneyIn(s).filter(p => inRange(p.date));
  const inScope = db.students.filter(s => sc.has(s.branch) && s.status === 'Active');
  const rows = list.map(b => {
    const all = db.students.filter(s => s.batch === b.id), act = all.filter(s => s.status === 'Active');
    return {b, act, collected: sum(all.flatMap(inPeriod)), outstanding: sum(act, balanceOf)};
  });
  const byTrainer = {};
  rows.forEach(r => { const k = trainerOf(r.b) || 'No trainer'; const t = byTrainer[k] = byTrainer[k] || {batches: 0, students: 0, collected: 0};
    t.batches += r.b.active ? 1 : 0; t.students += r.act.length; t.collected = r2(t.collected + r.collected); });
  const unbatched = inScope.filter(s => !batchById(s.batch));
  return {
    boxes: [['Running batches', String(list.filter(b => b.active).length), 'm-blue'], ['Students in a batch', String(inScope.length - unbatched.length), 'm-green'],
            ['Not in a batch', String(unbatched.length), 'm-red'], ['Collected from batches', {a: sum(rows, r => r.collected)}, 'm-gold']],
    tables: [
      {cols: [{h: 'Batch'}, {h: 'Branch', hm: true}, {h: 'Course'}, {h: 'Trainer', hm: true}, {h: 'Students', n: true}, {h: 'Collected', n: true}, {h: 'Outstanding', n: true}],
       rows: rows.map(r => [{t: r.b.name, s: [r.b.timing, r.b.active ? '' : 'Closed'].filter(Boolean).join(' · ')}, (branchById(r.b.branch) || {}).name || '',
         r.b.course, trainerOf(r.b) || '-', seatsText(r.b), {a: r.collected}, {a: r.outstanding}]),
       foot: ['Total', '', '', '', String(sum(rows, r => r.act.length)), {a: sum(rows, r => r.collected)}, {a: sum(rows, r => r.outstanding)}],
       empty: 'No batches yet. Add them in Settings.', note: 'Students and outstanding are as of today. Collected is for the period chosen.'},
      {title: 'Trainers', cols: [{h: 'Trainer'}, {h: 'Running batches', n: true}, {h: 'Students', n: true}, {h: 'Collected', n: true}],
       rows: Object.entries(byTrainer).sort((a, b) => b[1].collected - a[1].collected).map(([k, t]) => [k, String(t.batches), String(t.students), {a: t.collected}]),
       empty: 'No batches yet.'},
      {title: 'Students not in a batch', cols: [{h: 'Student'}, {h: 'Branch', hm: true}, {h: 'Course'}, {h: 'Joining date', hm: true}],
       rows: unbatched.map(s => [{t: s.name, s: s.id}, bName(s), s.course, showDate(s.joined)]), empty: 'Every active student is in a batch.'}
    ]
  };
}

// ---------- Settings: courses ----------
function courseCard() {
  return `<div class="card" style="margin-bottom:18px"><div class="head" style="margin-bottom:12px"><h2 style="margin:0">Courses</h2>
      <button class="primary sm" onclick="courseModal()">+ Add course</button></div>
    <p class="muted" style="margin:-4px 0 12px">Offered on Enroll, Enquiries and Batches. The usual fee fills in the fee on Enroll; you can still change it for each student.</p>
    <div id="colist"></div></div>`;
}
const courseStudents = c => db.students.filter(s => s.course === c.name && s.status === 'Active').length;
function drawCourses() {
  const el = $('colist'); if (!el) return;
  const list = ((db && db.courses) || []).slice().sort((a, b) => (b.active !== false) - (a.active !== false) || a.name.localeCompare(b.name));
  el.innerHTML = `<div class="tablewrap"><table>
    <thead><tr><th>Course</th><th class="n">Usual fee</th><th class="n hm">Active students</th><th>Status</th><th class="n"></th></tr></thead><tbody>
    ${list.map(c => `<tr><td class="wrap"><b style="font-weight:600">${esc(c.name)}</b></td>
      <td class="n">${c.default_fee ? fmt(c.default_fee) : '-'}</td><td class="n hm">${courseStudents(c)}</td>
      <td><span class="tag ${c.active !== false ? 'Active' : 'Left'}">${c.active !== false ? 'Offered' : 'Turned off'}</span></td>
      <td class="n"><button class="sm" onclick="courseModal(${c.id})">Edit</button></td></tr>`).join('')
      || '<tr><td colspan="5" class="empty">No courses yet. Add the courses you teach.</td></tr>'}
    </tbody></table></div>`;
}
function courseModal(id) {
  const c = id ? ((db && db.courses) || []).find(x => x.id === id) : null, n = c ? courseStudents(c) : 0;
  openModal(`<h2>${c ? 'Edit ' + esc(c.name) : 'Add a course'}</h2>
    <div class="muted">${c && n ? `${n} active student${n === 1 ? ' is' : 's are'} on this course. A new name shows on their profiles and reports too; their fees don't change.` : 'For example Data Analytics, Python, Tally.'}</div>
    <div class="f"><label>Course name</label><input id="crn" value="${esc(c ? c.name : '')}" placeholder="e.g. Power BI"></div>
    <div class="f"><label>Usual fee (₹, optional)</label><input id="crf" type="number" min="1" value="${c && c.default_fee ? Number(c.default_fee) : ''}" placeholder="e.g. 25000"></div>
    ${c ? `<div class="f"><label>Status</label><select id="crs"><option value="1" ${c.active !== false ? 'selected' : ''}>Offered</option><option value="0" ${c.active !== false ? '' : 'selected'}>Turned off (no new students)</option></select></div>` : ''}
    <div class="err" id="crerr"></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="saveCourse(${c ? c.id : 0})">${c ? 'Save' : 'Add course'}</button></div>`);
  $('crn').focus();
}
async function saveCourse(id) {
  const name = $('crn').value.trim().replace(/\s+/g, ' '), fee = $('crf').value ? Number($('crf').value) : null, err = $('crerr');
  const active = id ? $('crs').value === '1' : true;
  if (name.length < 2) { err.textContent = 'Enter the course name.'; return; }
  if (fee !== null && !(fee > 0)) { err.textContent = 'The usual fee must be more than 0, or leave it empty.'; return; }
  const same = courseByName(name);
  if (same && same.id !== id) { err.textContent = 'Another course already has that name.'; return; }
  const body = {name, default_fee: fee, active};
  if (LIVE) {
    try { await liveSave(event.target, err, () => id ? api('/courses/' + id, body, 'PUT') : api('/courses', body)); } catch (e) { return; }
  } else {
    const c = id ? db.courses.find(x => x.id === id) : null;
    if (c) {
      const old = c.name;
      Object.assign(c, body);
      // A course's students show its current name, as they do in live mode.
      db.students.forEach(s => { if (s.course === old) s.course = name; });
      (db.batches || []).forEach(b => { if (b.course === old) b.course = name; });
      (db.enquiries || []).forEach(q => { if (q.course === old) q.course = name; });
    } else db.courses.push({id: Math.max(0, ...db.courses.map(x => x.id)) + 1, ...body});
    save();
  }
  closeModal(); showSettings();
}
