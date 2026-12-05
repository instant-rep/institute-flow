// Installment schedules, demo seed data and fee status calculations.
function makeSchedule(total, terms, interval, joined) {
  const each = Math.floor(total / terms), list = [];
  for (let i = 0; i < terms; i++) {
    list.push({term: i + 1, due: addMonths(joined, i * interval), amount: i === terms - 1 ? total - each * (terms - 1) : each});
  }
  return list;
}
function joinCell(s) {
  return showDate(s.joined) + (s.joined > today() ? '<span class="sub">Starts soon</span>' : '');
}
function newStudent(name, phone, course, total, terms, interval, joined, branch) {
  return {id: 'STU-' + String(db.nextId++).padStart(4, '0'), name, phone, course, total, joined, branch: branch || 1,
          status: 'Active', leftDate: null, leftReason: null, deactivatedBy: null,
          schedule: makeSchedule(total, terms, interval, joined), payments: []};
}
// The student's branch on a day: the branch they left in their first move after it.
function branchOnDay(s, day) {
  const m = (s.moves || []).find(x => x.on > day);
  return m ? m.from : s.branch;
}
function pay(s, amount, mode, date, by, at) {
  const b = branchById(at || s.branch);
  if (!b) { s.payments.push({date, receipt: 'R-' + db.nextReceipt++, mode, amount, by: by || 'seed'}); return; }
  b.next = b.next || 1001;
  s.payments.push({date, receipt: b.code + '-' + b.next++, mode, amount, by: by || 'seed', at: b.id, rev: branchOnDay(s, date), gstin: b.gstin || COMPANY.gst});
}
function seed() {
  db = {nextId: 1, nextReceipt: 1001, students: [], branches: DEFAULT_BRANCHES(), company: {...COMPANY_START}};
  const t = today();
  const a = newStudent('Ravi Kumar', '98765 43210', 'Full Stack Development', 60000, 4, 2, addMonths(t, -5));
  pay(a, 15000, 'UPI', a.joined); pay(a, 15000, 'Cash', addMonths(a.joined, 2));
  const b = newStudent('Anitha S', '98411 22334', 'Data Analytics', 45000, 3, 1, addMonths(t, -3), 2);
  pay(b, 15000, 'UPI', b.joined); pay(b, 15000, 'UPI', addMonths(b.joined, 1)); pay(b, 15000, 'Card', addMonths(b.joined, 2));
  const c = newStudent('Suresh M', '97890 55667', 'Full Stack Development', 60000, 4, 3, addMonths(t, -7));
  pay(c, 15000, 'Cash', c.joined);
  const d = newStudent('Meena R', '99620 11880', 'Digital Marketing', 30000, 2, 2, addMonths(t, -6));
  pay(d, 15000, 'UPI', d.joined);
  d.status = 'Left'; d.leftDate = addMonths(t, -3); d.leftReason = 'Shifted to another city'; d.deactivatedBy = 'manager';
  const e = newStudent('Karthik V', '90030 77412', 'Data Analytics', 45000, 3, 1, addDays(t, -10), 2);
  pay(e, 15000, 'UPI', e.joined);
  db.students.push(a, b, c, d, e);
  demoBatches(); b.batch = 1; e.batch = 1;
  demoEnquiries();
  save();
}
// A sample trainer and batch for the demo.
function demoBatches() {
  db.trainers = [{id: 1, name: 'Arun T', phone: '98400 11223', email: '', skills: 'Python, SQL, Power BI', active: true}];
  db.batches = [{id: 1, name: 'Data Analytics evening', branch: 2, course: 'Data Analytics', trainer: 1, timing: 'Mon to Fri, 6 to 8 PM', start_date: null, seats: 20, active: true}];
}
// Sample enquiries for the demo.
function demoEnquiries() {
  const t = today(), n = (note, d, by) => ({note, follow: d, at: addDays(t, -2) + 'T10:00:00', by});
  db.enquiries = [
    {id: 1, name: 'Priya S', phone: '98400 55123', email: '', course: 'Data Analytics', branch: 1, source: 'Walk-in', status: 'Follow-up', follow: t,
     student: null, by: 'staff', created: addDays(t, -2), notes: [n('Wants a weekend batch. Will decide after talking to parents.', t, 'staff')]},
    {id: 2, name: 'Arjun K', phone: '90031 22456', email: 'arjun.k@gmail.com', course: 'Full Stack Development', branch: 1, source: 'Instagram/Facebook', status: 'New',
     follow: addDays(t, 3), student: null, by: 'manager', created: t, notes: []},
    {id: 3, name: 'Divya R', phone: '97899 01234', email: '', course: '', branch: 2, source: 'Phone call', status: 'Not interested', follow: null,
     student: null, by: 'manager', created: addDays(t, -9), notes: [n('Fees too high for now.', null, 'manager')]}];
}
// Demo data saved before branches existed: everyone goes to the first branch.
function upgradeDemo() {
  if (db && !db.trainers) { demoBatches(); save(); }
  if (db && !db.enquiries) { demoEnquiries(); save(); }
  // Course list (like the live courses table), built from the courses already in use.
  if (db && !db.courses) {
    const fees = {'Full Stack Development': 60000, 'Data Analytics': 45000, 'Digital Marketing': 30000};
    db.courses = [...new Set(Object.keys(fees).concat(db.students.map(s => s.course)))].sort()
      .map((name, i) => ({id: i + 1, name, default_fee: fees[name] || null, active: true}));
    save();
  }
  // Company details and GSTIN on each receipt (like migration 006 on the live database).
  if (db && !db.company) {
    db.company = {...COMPANY_START};
    db.students.forEach(s => s.payments.forEach(p => { p.gstin = p.gstin || COMPANY_START.gstin; }));
    save();
  }
  if (db) applyCompany(db.company);
  if (!db || db.branches) return;
  db.branches = DEFAULT_BRANCHES();
  db.students.forEach(s => { if (!s.branch) s.branch = 1; });
  save();
}
function save() { repCache = null; if (!LIVE) localStorage.setItem(KEY, JSON.stringify(db)); }

// Cancelled receipts stay in the records but never count. A settled account (student left, refunded or
// written off) owes nothing more.
const validPays = s => s.payments.filter(p => !p.cancelled);
const paidOf = s => validPays(s).reduce((x, p) => x + Number(p.amount), 0);
const refundedOf = s => (s.refunds || []).reduce((x, f) => x + Number(f.amount), 0);
const balanceOf = s => s.settled ? 0 : s.total - paidOf(s);
const writtenOff = s => s.settled ? Math.max(0, r2(s.total - paidOf(s))) : 0;
const isRefund = p => p.mode === 'Refund';
// Money in and out: valid payments, and refunds as negative amounts.
const moneyIn = s => validPays(s).concat((s.refunds || []).map(f => ({date: f.date, receipt: 'Refund', mode: 'Refund',
  amount: -Number(f.amount), rev: f.rev || s.branch, at: f.rev || s.branch, by: f.by})));

function termRows(s) {
  const paid = paidOf(s); let cum = 0;
  return s.schedule.map(t => {
    const prev = cum; cum += t.amount; let st;
    if (paid >= cum) st = 'Paid';
    else if (s.status === 'Left') st = 'Cancelled';
    else if (t.due < today()) st = 'Overdue';
    else if (paid > prev) st = 'Partial';
    else if (t.due <= addDays(today(), 15)) st = 'Due';
    else st = 'Upcoming';
    return {...t, status: st, remaining: Math.min(t.amount, cum - paid)};
  });
}
function nextDue(s) {
  if (s.status === 'Left') return null;
  return termRows(s).find(t => t.status !== 'Paid') || null;
}
