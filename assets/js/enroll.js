// Enroll tab.
function showAdd() {
  setHead('Enroll student', 'Add a new student and set up the fee installments.');
  const courses = courseNames();
  $('app').innerHTML = `
  <div class="split">
    <div class="card">
      <div id="enqnote"></div>
      <div class="fgrid">
        <div class="sec">Student details</div>
        <div class="s2"><label>Student name</label><input id="n" placeholder="e.g. Ravi Kumar"></div>
        <div class="s2"><label>Phone</label><input id="sphone" type="tel" placeholder="e.g. 98765 43210"></div>
        <div class="s2"><label>Email (Gmail)</label><input id="em" type="email" placeholder="e.g. ravi@gmail.com"></div>
        ${enrollBranchField()}
        <div class="sec">Course and fees</div>
        <div class="s2"><label>Course</label><input id="co" list="courses" placeholder="Choose or type a course" oninput="fillEnrollBatches();fillCourseFee()">
          <datalist id="courses">${courses.map(c => `<option value="${esc(c)}">`).join('')}</datalist></div>
        <div class="s2"><label>Total fee (₹)</label><input id="tf" type="number" min="1" placeholder="e.g. 60000" oninput="drawPreview()"></div>
        <div class="s2"><label>Discount (₹, optional)</label><input id="dc" type="number" min="0" placeholder="0" oninput="drawPreview()"><span class="help">Comes off the total fee</span></div>
        <div class="s2"><label>Discount reason</label><input id="dcr" placeholder="e.g. sibling, early payment"></div>
        <div class="s2"><label>Batch (optional)</label><select id="eba"></select></div>
        <div class="s2"><label>Installments</label><input id="nt" type="number" min="1" max="24" value="4" oninput="drawPreview()"><span class="help">How many parts the fee is split into</span></div>
        <div class="s2"><label>Months between</label><select id="iv" onchange="drawPreview()"><option value="1" selected>Every 1 month</option><option value="2">Every 2 months</option><option value="3">Every 3 months</option></select><span class="help">Gap between two due dates</span></div>
        <div class="s2"><label>Joining date</label><input id="jd" type="date" value="${today()}" onchange="drawPreview()"><span class="help">Can be a future date. First installment is due on this date</span></div>
      </div>
      <div class="err" id="err"></div>
      <div class="actions"><button class="primary" onclick="saveStudent()">Save student</button><button onclick="enrollFrom=null;showAdd()">Clear</button></div>
    </div>
    <div class="card prevcard"><h2>Installment preview</h2><div id="prev"></div></div>
  </div>`;
  drawPreview(); fillEnrollBatches();
}
// Branches a new student can join: active ones this login works at.
const enrollBranches = () => branchList().filter(b => b.active);
// Picking a course fills in its usual fee when the fee box is empty.
function fillCourseFee() {
  const c = courseByName($('co').value);
  if (c && c.default_fee && !$('tf').value) { $('tf').value = Number(c.default_fee); drawPreview(); }
}
function enrollBranchField() {
  const list = enrollBranches();
  if (list.length <= 1) return list.length ? `<div class="s2"><label>Branch</label><input value="${esc(list[0].name)}" disabled></div>` : '';
  const pick = list.some(b => String(b.id) === String(curBranch)) ? String(curBranch) : '';
  return `<div class="s2"><label>Branch</label><select id="eb" onchange="fillEnrollBatches()"><option value="">Choose branch</option>
    ${list.map(b => `<option value="${b.id}" ${String(b.id) === pick ? 'selected' : ''}>${esc(b.name)} (${esc(b.code)})</option>`).join('')}</select></div>`;
}
function enrollBranchValue() {
  const list = enrollBranches();
  if (list.length === 1) return list[0].id;
  return $('eb') && $('eb').value ? Number($('eb').value) : null;
}
const enrollDiscount = () => r2(Number($('dc').value) || 0);
function drawPreview() {
  const total = r2(Number($('tf').value) - enrollDiscount()), terms = Number($('nt').value), iv = Number($('iv').value), jd = $('jd').value;
  if (!(total > 0) || !(terms >= 1) || terms > 24 || !jd) {
    $('prev').innerHTML = '<div class="empty">Enter the total fee and installments to see the schedule.</div>'; return;
  }
  const sc = makeSchedule(total, terms, iv, jd);
  $('prev').innerHTML = `
    ${enrollDiscount() ? `<div class="muted" style="margin-bottom:10px">Fee after discount: <b>${fmt(total)}</b> (${fmt(Number($('tf').value))} less ${fmt(enrollDiscount())})</div>` : ''}
    <div class="prevtop"><div><small>Per installment</small><b>${fmt(sc[0].amount)}</b></div>
      <div><small>Last due</small><b>${showDate(sc[sc.length - 1].due)}</b></div></div>
    <div class="tablewrap"><table><thead><tr><th>Term</th><th>Due date</th><th class="n">Amount</th></tr></thead><tbody>
    ${sc.map(t => `<tr><td>${t.term}</td><td>${showDate(t.due)}</td><td class="n">${fmt(t.amount)}</td></tr>`).join('')}
    </tbody></table></div>`;
}
function saveStudent() {
  const name = $('n').value.trim(), course = $('co').value.trim(), total = Number($('tf').value),
        terms = Number($('nt').value), jd = $('jd').value;
  if (!name) { $('err').textContent = 'Enter the student name.'; return; }
  if (!course) { $('err').textContent = 'Enter the course.'; return; }
  if (!(total > 0)) { $('err').textContent = 'Enter the total fee.'; return; }
  const discount = enrollDiscount(), dreason = $('dcr').value.trim();
  if (discount < 0 || discount >= total) { $('err').textContent = 'The discount must be less than the total fee.'; return; }
  if (discount && !dreason) { $('err').textContent = 'Enter the reason for the discount.'; return; }
  if (!(terms >= 1) || terms > 24 || !jd) { $('err').textContent = 'Check the installments and joining date.'; return; }
  const email = $('em').value.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $('err').textContent = 'Enter a valid email address.'; return; }
  const branch = enrollBranchValue(), batch = $('eba').value ? Number($('eba').value) : null;
  if (!branch) { $('err').textContent = enrollBranches().length ? 'Choose the branch.' : 'Your login isn\'t linked to a branch yet. Ask the owner.'; return; }
  if (LIVE) {
    const btn = event.target;
    liveSave(btn, $('err'), async () => {
      let c = courseByName(course);
      if (c && !c.active) throw new Error(c.name + ' is turned off. Turn it on in Settings > Courses, or pick another course.');
      if (!c) {
        if (!canDeactivate()) throw new Error('That course is not in the list. Ask the owner or a manager to add it.');
        c = await api('/courses', {name: course, default_fee: total});
      }
      return api('/enroll', {name, phone: $('sphone').value.trim() || null, email: email || null, course_id: c.id,
        total_fee: total, discount, discount_reason: discount ? dreason : null, installments: terms, months_between: Number($('iv').value), start_date: jd, branch_id: branch, batch_id: batch, enquiry_id: enrollFrom});
    }).then(r => { enrollFrom = null; tab = 'students'; render(); showDetail('STU-' + String(r.student_id).padStart(4, '0')); }, () => {});
    return;
  }
  const known = courseByName(course);
  if (known && !known.active) { $('err').textContent = known.name + ' is turned off. Turn it on in Settings > Courses, or pick another course.'; return; }
  if (!known && !canDeactivate()) { $('err').textContent = 'That course is not in the list. Ask the owner or a manager to add it.'; return; }
  if (!known) db.courses.push({id: Math.max(0, ...db.courses.map(c => c.id)) + 1, name: course, default_fee: total, active: true});
  const s = newStudent(name, $('sphone').value.trim(), known ? known.name : course, r2(total - discount), terms, Number($('iv').value), jd, branch);
  if (discount) { s.discount = discount; s.discountReason = dreason; }
  s.email = email; s.batch = batch; db.students.push(s); markEnquiryJoined(s.id); save(); tab = 'students'; render(); showDetail(s.id);
}
