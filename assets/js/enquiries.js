// Enquiries: walk-in and phone enquiries, follow-up notes, enroll from an enquiry, the dashboard list and the report.
const SOURCES = ['Walk-in', 'Phone call', 'WhatsApp', 'Instagram/Facebook', 'Google', 'Referral', 'Other'];
// Enquiries of the branches this login works at (the live server already sends only those).
const enqList = () => ((db && db.enquiries) || []).filter(q => LIVE || branchList().some(b => b.id === q.branch));
const visibleEnq = () => enqList().filter(q => !curBranch || q.branch === Number(curBranch));
const enqById = id => enqList().find(q => q.id === Number(id)) || null;
const isOpenEnq = q => q.status === 'New' || q.status === 'Follow-up';
const isDueEnq = q => isOpenEnq(q) && !!q.follow && q.follow <= today();
const dueEnqCount = () => visibleEnq().filter(isDueEnq).length;
// The orange count on the Enquiries menu button.
function refreshEnqBadge() {
  const btn = [...document.querySelectorAll('nav button')].find(x => x.textContent.includes('Enquiries')), n = dueEnqCount();
  if (!btn) return;
  const old = btn.querySelector('.nbadge');
  if (old) old.remove();
  if (n) btn.insertAdjacentHTML('beforeend', `<em class="nbadge">${n}</em>`);
}
const ENQ_TAG = {'New': 'qnew', 'Follow-up': 'qfol', 'Joined': 'Active', 'Not interested': 'Left'};
const enqTag = q => `<span class="tag ${ENQ_TAG[q.status]}">${esc(q.status)}</span>`;
const enqBranch = q => (branchById(q.branch) || {}).name || '';
const phoneKey = p => String(p || '').replace(/\D/g, '').slice(-10);
function followText(q) {
  if (!isOpenEnq(q) || !q.follow) return '-';
  if (q.follow < today()) return `<span class="neg">${showDate(q.follow)}</span>`;
  return q.follow === today() ? '<b>Today</b>' : showDate(q.follow);
}

// ---------- Enquiries tab ----------
let qFilter = null;
function showEnquiries() {
  setHead('Enquiries', 'Walk-in and phone enquiries. Follow them up, and enroll the ones who join.', true);
  if (!qFilter) qFilter = dueEnqCount() ? 'due' : 'open';
  $('app').innerHTML = `
  <div class="card">
    <div class="head" style="margin-bottom:14px"><h2 style="margin:0">All enquiries</h2>
      <button class="primary sm" onclick="enquiryModal()">+ Add enquiry</button></div>
    <div class="chips" id="qchips"></div>
    <div class="sfilters b3">
      <div><label>Search</label><input id="qq" placeholder="Name, phone or course" oninput="drawEnquiries()"></div>
      <div><label>Course</label><select id="qc" onchange="drawEnquiries()"><option value="">All courses</option>
        ${[...new Set(visibleEnq().map(q => q.course).filter(Boolean))].sort().map(c => `<option>${esc(c)}</option>`).join('')}</select></div>
      <div><label>Source</label><select id="qs" onchange="drawEnquiries()"><option value="">All sources</option>
        ${SOURCES.map(s => `<option>${esc(s)}</option>`).join('')}</select></div>
    </div>
    <div class="tablewrap stable"><table>
      <thead><tr><th>Name</th><th>Course</th><th class="hm">Source</th><th>Status</th><th>Next follow-up</th><th class="n"></th></tr></thead>
      <tbody id="qrows"></tbody></table></div>
    <div class="scards" id="qcards"></div>
  </div>`;
  drawEnquiries();
}
function setQFilter(f) { qFilter = f; drawEnquiries(); }
function enqActions(q) {
  return `<div class="rowact">${isOpenEnq(q) ? `<button class="sm" onclick="event.stopPropagation();callEnq(${q.id})">Call</button>
    ${waPhone(q.phone) ? `<button class="sm wa" title="Open WhatsApp with a message" onclick="event.stopPropagation();waEnq(${q.id})">${WA_ICON}<span>WhatsApp</span></button>` : ''}
    <button class="sm" onclick="event.stopPropagation();noteModal(${q.id})">Add note</button>` : `<button class="sm" onclick="event.stopPropagation();enqDetail(${q.id})">Open</button>`}</div>`;
}
function drawEnquiries() {
  const t = $('qq').value.trim().toLowerCase(), c = $('qc').value, src = $('qs').value;
  const base = visibleEnq().filter(q => (!c || q.course === c) && (!src || q.source === src) &&
    (!t || [q.name, q.phone, q.course, q.email].join(' ').toLowerCase().includes(t)));
  const groups = [['due', 'Follow-up due', isDueEnq], ['open', 'Open', isOpenEnq], ['joined', 'Joined', q => q.status === 'Joined'],
                  ['lost', 'Not interested', q => q.status === 'Not interested'], ['all', 'All', () => true]];
  $('qchips').innerHTML = groups.map(([k, l, f]) =>
    `<button class="chip ${qFilter === k ? 'on' : ''}" onclick="setQFilter('${k}')">${l} <b>${base.filter(f).length}</b></button>`).join('');
  const list = base.filter(groups.find(g => g[0] === qFilter)[2])
    .sort((a, b) => isOpenEnq(a) && isOpenEnq(b) ? String(a.follow || '9').localeCompare(String(b.follow || '9')) : b.id - a.id);
  const sub = q => esc(q.phone) + (multiBranch() ? ' · ' + esc(enqBranch(q)) : '');
  const empty = {due: 'No follow-ups due today.', open: 'No open enquiries.', joined: 'No enquiries have joined yet.', lost: 'Nothing here.', all: 'No enquiries yet. Add one when someone walks in or calls.'}[qFilter];
  $('qrows').innerHTML = list.map(q => `
    <tr class="click" onclick="enqDetail(${q.id})">
      <td class="wrap">${esc(q.name)}<span class="sub">${sub(q)}</span></td>
      <td class="wrap">${esc(q.course || 'Not decided')}</td><td class="hm">${esc(q.source)}</td>
      <td>${enqTag(q)}</td><td>${followText(q)}</td><td class="n">${enqActions(q)}</td></tr>`).join('')
    || `<tr><td colspan="6" class="empty">${empty}</td></tr>`;
  $('qcards').innerHTML = list.map(q => `
    <div class="scard" onclick="enqDetail(${q.id})">
      <div class="top"><div><b style="font-weight:600">${esc(q.name)}</b><span class="sub">${sub(q)}</span></div>${enqTag(q)}</div>
      <div class="meta"><div><small>Course</small>${esc(q.course || 'Not decided')}</div><div><small>Source</small>${esc(q.source)}</div>
        <div><small>Next follow-up</small>${followText(q)}</div><div><small>Added</small>${showDate(q.created)}</div></div>
      ${enqActions(q)}
    </div>`).join('') || `<div class="empty">${empty}</div>`;
}

// ---------- one enquiry ----------
function enqDetail(id) {
  const q = enqById(id), open = isOpenEnq(q);
  const row = (k, v) => `<div><small>${k}</small>${v}</div>`;
  openModal(`<div class="head" style="margin-bottom:6px"><h2 style="margin:0">${esc(q.name)}</h2>${enqTag(q)}</div>
    <div class="qinfo">
      ${row('Phone', esc(q.phone))}${row('Email', esc(q.email || '-'))}
      ${row('Course', esc(q.course || 'Not decided'))}${row('Source', esc(q.source))}
      ${multiBranch() ? row('Branch', esc(enqBranch(q))) : ''}${row('Added', showDate(q.created) + (q.by ? ' by ' + esc(q.by) : ''))}
      ${open ? row('Next follow-up', followText(q)) : ''}${q.student ? row('Student', `<a href="#" onclick="closeModal();tab='students';render();showDetail('${q.student}');return false">${esc(q.student)}</a>`) : ''}
    </div>
    <h3 style="margin:18px 0 8px;font-size:14px">History</h3>
    <div class="qhist">${(q.notes || []).slice().reverse().map(n => `<div><small>${showDate(iso(new Date(n.at)))}${n.by ? ' · ' + esc(n.by) : ''}</small>
      ${esc(n.note)}${n.follow ? `<span class="sub">Next follow-up: ${showDate(n.follow)}</span>` : ''}</div>`).join('') || '<div class="muted">No notes yet.</div>'}</div>
    <div class="actions" style="flex-wrap:wrap">
      <button onclick="closeModal()">Close</button>
      ${q.status !== 'Joined' ? `<button onclick="enquiryModal(${q.id})">Edit</button>` : ''}
      ${open ? `<button onclick="callEnq(${q.id})">Call</button>
        ${waPhone(q.phone) ? `<button class="wa" onclick="waEnq(${q.id})">${WA_ICON}<span>WhatsApp</span></button>` : ''}
        <button onclick="noteModal(${q.id})">Add note</button>
        <button class="primary" onclick="startEnroll(${q.id})">Enroll</button>` : ''}
    </div>`);
}
function callEnq(id) { location.href = 'tel:' + String(enqById(id).phone).replace(/[^\d+]/g, ''); }
function waEnqMessage(q) {
  const b = branchById(q.branch) || {}, place = COMPANY.name + (b.name ? ' ' + b.name : '');
  return `Hello ${q.name},\n\nThank you for your interest${q.course ? ' in our ' + q.course + ' course' : ''} at ${place}.`
    + ` We'd be happy to help you choose a batch and timing that suits you.`
    + (b.phone ? ` Call us on ${b.phone}, or reply here.` : ' Reply here with any questions.') + `\n\nThank you.`;
}
function waEnq(id) {
  const q = enqById(id);
  window.open('https://wa.me/' + waPhone(q.phone) + '?text=' + encodeURIComponent(waEnqMessage(q)), '_blank', 'noopener');
}

// ---------- add or edit ----------
const enqBranches = () => branchList().filter(b => b.active);
function enquiryModal(id) {
  const q = id ? enqById(id) : null, list = enqBranches();
  if (q && !list.some(b => b.id === q.branch) && branchById(q.branch)) list.push(branchById(q.branch));
  const pick = q ? q.branch : list.some(b => String(b.id) === String(curBranch)) ? Number(curBranch) : list.length === 1 ? list[0].id : '';
  openModal(`<h2>${q ? 'Edit enquiry' : 'Add an enquiry'}</h2>
    <div class="muted">${q ? '' : 'Someone walked in, called or messaged about a course.'}</div>
    <div class="f"><label>Name</label><input id="qn" value="${esc(q ? q.name : '')}" placeholder="e.g. Priya S"></div>
    <div class="fgrid" style="margin-top:14px">
      <div class="s3"><label>Phone</label><input id="qp" type="tel" value="${esc(q ? q.phone : '')}" placeholder="e.g. 98765 43210"></div>
      <div class="s3"><label>Email (optional)</label><input id="qe" type="email" value="${esc(q ? q.email : '')}"></div></div>
    <div class="f"><label>Course they asked about</label><select id="qco"><option value="">Not decided yet</option>
      ${courseNames().map(c => `<option ${q && q.course === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
    ${list.length > 1 ? `<div class="f"><label>Branch</label><select id="qb"><option value="">Choose branch</option>
      ${list.map(b => `<option value="${b.id}" ${b.id === pick ? 'selected' : ''}>${esc(b.name)} (${esc(b.code)})</option>`).join('')}</select></div>` : ''}
    <div class="fgrid" style="margin-top:14px">
      <div class="s3"><label>How they came</label><select id="qsrc">${SOURCES.map(s => `<option ${(q ? q.source : 'Walk-in') === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
      <div class="s3"><label>Next follow-up</label><input id="qf" type="date" min="${today()}" value="${q ? (q.follow || '') : addDays(today(), 1)}"></div></div>
    ${q ? `<div class="f"><label>Status</label><select id="qst">${['New', 'Follow-up', 'Not interested'].map(s => `<option ${q.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>`
        : `<div class="f"><label>Note (optional)</label><textarea id="qnote" placeholder="e.g. Wants a weekend batch, will decide after talking to parents"></textarea></div>`}
    <div class="err" id="qerr"></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="saveEnquiry(${q ? q.id : 0})">${q ? 'Save' : 'Add enquiry'}</button></div>`);
  $('qn').focus();
}
async function saveEnquiry(id) {
  const err = $('qerr'), list = enqBranches();
  const body = {name: $('qn').value.trim(), phone: $('qp').value.trim(), email: $('qe').value.trim(), course: $('qco').value,
    branch: $('qb') ? Number($('qb').value) : (id ? enqById(id).branch : (list[0] || {}).id), source: $('qsrc').value, follow: $('qf').value || null};
  if (body.name.length < 2) { err.textContent = 'Enter their name.'; return; }
  if (phoneKey(body.phone).length < 10) { err.textContent = 'Enter a phone number with at least 10 digits.'; return; }
  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) { err.textContent = 'Enter a valid email address.'; return; }
  if (!body.branch) { err.textContent = list.length ? 'Choose the branch.' : 'Your login isn\'t linked to a branch yet. Ask the owner.'; return; }
  const status = id ? $('qst').value : 'New', note = id ? '' : $('qnote').value.trim();
  if (body.follow && body.follow < today() && (!id || body.follow !== enqById(id).follow)) { err.textContent = 'The follow-up date can\'t be in the past.'; return; }
  const dup = enqList().find(x => x.id !== id && isOpenEnq(x) && phoneKey(x.phone) === phoneKey(body.phone));
  if (dup && (!id || status !== 'Not interested')) { err.textContent = `This number already has an open enquiry: ${dup.name}, ${showDate(dup.created)}. Add a note to that one instead.`; return; }
  if (LIVE) {
    const c = db.courses.find(x => x.name === body.course);
    const send = {name: body.name, phone: body.phone, email: body.email || null, course_id: c ? c.id : null, branch_id: body.branch,
                  source: body.source, next_follow_up: body.follow, ...(id ? {status} : {note: note || null})};
    try { await liveSave(event.target, err, () => id ? api('/enquiries/' + id, send, 'PUT') : api('/enquiries', send)); } catch (e) { return; }
  } else {
    db.enquiries = db.enquiries || [];
    if (id) Object.assign(enqById(id), body, {status, follow: status === 'Not interested' ? null : body.follow});
    else db.enquiries.push({id: Math.max(0, ...db.enquiries.map(x => x.id)) + 1, ...body, status: 'New', student: null, by: me.name, created: today(),
      notes: note ? [{note, follow: body.follow, at: new Date().toISOString(), by: me.name}] : []});
    save();
  }
  closeModal();
  if (!id) qFilter = null;
  if (tab === 'enquiries') { showEnquiries(); refreshEnqBadge(); } else render();
  if (id) enqDetail(id);
}

// ---------- follow-up note ----------
function noteModal(id) {
  const q = enqById(id);
  openModal(`<h2>Follow-up for ${esc(q.name)}</h2>
    <div class="muted">${esc(q.phone)}${q.course ? ' · ' + esc(q.course) : ''}</div>
    <div class="f"><label>What happened</label><textarea id="nn" placeholder="e.g. Called, will visit on Saturday with a parent"></textarea></div>
    <div class="f"><label>Next step</label><select id="no" onchange="$('nfw').style.display=this.value==='Follow-up'?'':'none'">
      <option value="Follow-up">Follow up again</option><option value="Not interested">Not interested, close it</option></select></div>
    <div class="f" id="nfw"><label>Next follow-up date</label><input id="nf" type="date" min="${today()}" value="${addDays(today(), 2)}"></div>
    <div class="err" id="nerr"></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="saveNote(${q.id})">Save</button></div>`);
  $('nn').focus();
}
async function saveNote(id) {
  const note = $('nn').value.trim(), outcome = $('no').value, follow = outcome === 'Follow-up' ? $('nf').value : null, err = $('nerr');
  if (!note) { err.textContent = 'Write what happened.'; return; }
  if (outcome === 'Follow-up' && !follow) { err.textContent = 'Pick the next follow-up date.'; return; }
  if (follow && follow < today()) { err.textContent = 'The follow-up date can\'t be in the past.'; return; }
  if (LIVE) {
    try { await liveSave(event.target, err, () => api('/enquiries/' + id + '/notes', {note, outcome, next_follow_up: follow})); } catch (e) { return; }
  } else {
    const q = enqById(id);
    q.notes = (q.notes || []).concat({note, follow, at: new Date().toISOString(), by: me.name});
    q.status = outcome; q.follow = follow; save();
  }
  closeModal();
  if (tab === 'enquiries') { drawEnquiries(); refreshEnqBadge(); } else render();
}

// ---------- enroll from an enquiry ----------
let enrollFrom = null;
function startEnroll(id) { closeModal(); tab = 'enroll'; render(); enrollFrom = id; prefillFromEnquiry(); window.scrollTo(0, 0); }
function prefillFromEnquiry() {
  const q = enrollFrom && enqById(enrollFrom);
  if (!q || !$('n')) return;
  $('n').value = q.name; $('sphone').value = q.phone; $('em').value = q.email || '';
  if (q.course) $('co').value = q.course;
  if ($('eb')) $('eb').value = String(q.branch);
  if (q.course && LIVE) { const c = db.courses.find(x => x.name === q.course); if (c && c.default_fee && !$('tf').value) $('tf').value = Number(c.default_fee); }
  $('enqnote').innerHTML = `<div class="hint" style="margin-bottom:14px">Enrolling <b>${esc(q.name)}</b> from their enquiry. Saving marks the enquiry as Joined.
    <a href="#" onclick="enrollFrom=null;showAdd();return false">Start blank instead</a></div>`;
  fillEnrollBatches(); drawPreview();
}
// Demo mode: the enquiry became this student.
function markEnquiryJoined(studentId) {
  const q = enrollFrom && enqById(enrollFrom);
  if (q) { q.status = 'Joined'; q.student = studentId; q.follow = null; }
  enrollFrom = null;
}

// ---------- dashboard ----------
function enquiryDueCard() {
  const due = visibleEnq().filter(isDueEnq).sort((a, b) => a.follow < b.follow ? -1 : 1), open = visibleEnq().filter(isOpenEnq).length;
  return `<div class="card" style="margin-bottom:18px"><div class="head" style="margin-bottom:10px"><h2 style="margin:0">Enquiry follow-ups due</h2>
      <button class="sm" onclick="qFilter='open';go('enquiries')">All open enquiries (${open})</button></div>
    <div class="tablewrap"><table>
      <thead><tr><th>Name</th><th class="hm">Course</th><th>Follow-up</th><th class="n noprint"></th></tr></thead><tbody>
      ${due.slice(0, 8).map(q => `<tr class="click" onclick="enqDetail(${q.id})"><td class="wrap">${esc(q.name)}<span class="sub">${esc(q.phone)}${multiBranch() ? ' · ' + esc(enqBranch(q)) : ''}</span></td>
        <td class="hm wrap">${esc(q.course || 'Not decided')}</td><td>${followText(q)}</td><td class="n noprint">${enqActions(q)}</td></tr>`).join('')
        || '<tr><td colspan="4" class="empty">No enquiry follow-ups due today.</td></tr>'}
      ${due.length > 8 ? `<tr><td colspan="4" class="empty"><a href="#" onclick="qFilter='due';go('enquiries');return false">See all ${due.length}</a></td></tr>` : ''}
      </tbody></table></div></div>`;
}

// ---------- Reports > Enquiries ----------
function enquiryReport(sc) {
  const all = enqList().filter(q => sc.has(q.branch) && inRange(q.created));
  const joined = all.filter(q => q.status === 'Joined'), rate = l => l.length ? Math.round(l.filter(q => q.status === 'Joined').length * 100 / l.length) + '%' : '-';
  const group = key => {
    const m = {};
    all.forEach(q => { (m[key(q)] = m[key(q)] || []).push(q); });
    return Object.entries(m).sort((a, b) => b[1].length - a[1].length).map(([k, l]) => [k, String(l.length), String(l.filter(q => q.status === 'Joined').length),
      String(l.filter(isOpenEnq).length), String(l.filter(q => q.status === 'Not interested').length), rate(l)]);
  };
  const cols = h => [{h}, {h: 'Enquiries', n: true}, {h: 'Joined', n: true}, {h: 'Open', n: true}, {h: 'Not interested', n: true}, {h: 'Joined %', n: true}];
  const foot = ['Total', String(all.length), String(joined.length), String(all.filter(isOpenEnq).length), String(all.filter(q => q.status === 'Not interested').length), rate(all)];
  const tables = [{title: 'By source', cols: cols('Source'), rows: group(q => q.source), foot, empty: 'No enquiries in this period.',
                   note: 'Enquiries added in the period chosen, and what has happened to them so far.'}];
  if (sc.brs.length > 1) tables.push({title: 'By branch', cols: cols('Branch'), rows: group(enqBranch), foot, empty: 'No enquiries in this period.'});
  tables.push({title: 'By course', cols: cols('Course'), rows: group(q => q.course || 'Not decided'), empty: 'No enquiries in this period.'},
              {title: 'By person who added them', cols: cols('Added by'), rows: group(q => q.by || '-'), empty: 'No enquiries in this period.'},
              {title: 'Enquiries', cols: [{h: 'Added'}, {h: 'Name'}, {h: 'Course', hm: true}, {h: 'Source', hm: true}, {h: 'Status'}, {h: 'Added by', hm: true}],
               rows: all.slice().sort((a, b) => a.created < b.created ? 1 : -1).map(q => [showDate(q.created), {t: q.name, s: q.phone}, q.course || 'Not decided', q.source,
                 q.status + (q.student ? ' (' + q.student + ')' : ''), q.by || '-']), empty: 'No enquiries in this period.'});
  return {
    boxes: [['Enquiries', String(all.length), 'm-blue'], ['Joined', String(joined.length), 'm-green'],
            ['Joined %', rate(all), 'm-gold'], ['Still open', String(all.filter(isOpenEnq).length), 'm-red']],
    tables
  };
}
REPORTS.enquiries = {name: 'Enquiries', title: 'Enquiries and how many joined', make: enquiryReport,
  sub: 'Enquiries added in the period, by source, branch, course and the person who added them.'};
