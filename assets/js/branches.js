// Branch helpers: which branches a login sees, the switcher, where a payment was made.
// ---------- branches ----------
// Owners see every branch; managers and staff see the branches they work at.
// In the live app the server already sends only those; the demo filters here.
const DEFAULT_BRANCHES = () => [
  {id: 1, name: 'Thoraipakkam', code: 'THR', address: COMPANY.address, phone: '', active: true},
  {id: 2, name: 'Velachery', code: 'VEL', address: '12, Velachery Main Rd, Velachery, Chennai, Tamil Nadu 600042', phone: '', active: true}];
const isOwner = () => me && me.role === 'Owner';
function branchList() {
  const all = (db && db.branches) || [];
  return LIVE || isOwner() ? all : all.filter(b => ((me && me.branches) || []).includes(b.id));
}
// Where this login works: "All branches" for the owner, else their branch names.
function myBranchText() {
  if (!me) return '';
  if (isOwner()) return 'All branches';
  const names = (me.branches || []).map(id => (branchById(id) || {}).name).filter(Boolean);
  return names.length ? names.join(', ') : 'No branch yet';
}
const branchById = id => ((db && db.branches) || []).find(b => b.id === Number(id))
  || ((db && db.all_branches) || []).find(b => b.id === Number(id)) || null;
// Branch moves: "Joined Velachery 04 Sep 2026 · Shifted to Thoraipakkam 15 Nov 2026 (by Ravi, moved house)".
function moveText(s) {
  const mv = s.moves || [];
  if (!mv.length) return '';
  const nm = (id, n) => n || (branchById(id) || {}).name || '';
  return 'Joined ' + nm(mv[0].from, mv[0].from_name) + ' ' + showDate(s.joined) + mv.map(m => ' · Shifted to ' + nm(m.to, m.to_name) + ' ' + showDate(m.on)
    + (m.by || m.reason ? ' (' + [m.by && m.by !== 'seed' ? 'by ' + m.by : '', m.reason].filter(Boolean).join(', ') + ')' : '')).join('');
}
// Branches a student can be moved to: every active branch except their current one.
const moveTargets = s => (LIVE ? (db.all_branches || []) : (db.branches || [])).filter(b => b.active && b.id !== s.branch);
const bName = s => (branchById(s.branch) || {}).name || s.branchName || '';
const bCode = s => (branchById(s.branch) || {}).code || s.branchCode || '';
// Where a payment was made (older demo payments: the student's own branch).
// A student of a branch this login doesn't work at, opened to take a payment.
const isGuest = s => !branchList().some(b => b.id === s.branch);
const payAt = (s, p) => p.at || s.branch;
const atName = (s, p) => p.at_name || (branchById(payAt(s, p)) || {}).name || '';
const atCode = (s, p) => p.at_code || (branchById(payAt(s, p)) || {}).code || '';
const atAddress = (s, p) => p.at_address || (branchById(payAt(s, p)) || {}).address || COMPANY.address;
// Branches that can take a payment: active ones this login works at.
const payBranches = () => branchList().filter(b => b.active);
function payAtField(s) {
  const list = payBranches();
  if (list.length <= 1) return '';
  const pick = list.some(b => String(b.id) === String(curBranch)) ? Number(curBranch)
             : list.some(b => b.id === s.branch) ? s.branch : list[0].id;
  return `<div><label>Received at</label><select id="pat">${list.map(b => `<option value="${b.id}" ${b.id === pick ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>`;
}
const payAtValue = () => $('pat') ? Number($('pat').value) : (payBranches()[0] || {}).id;
const multiBranch = () => branchList().length > 1;
let curBranch = sessionStorage.getItem('fee_branch') || '';
function setBranch(v) { curBranch = v; sessionStorage.setItem('fee_branch', v); render(); }
// Students this login can see, narrowed by the branch switcher.
function visible() {
  const ids = branchList().map(b => b.id);
  return db.students.filter(s => ids.includes(s.branch) && (!curBranch || s.branch === Number(curBranch)));
}
const curBranchName = () => curBranch && branchById(curBranch) ? branchById(curBranch).name : (multiBranch() ? 'All branches' : '');
function branchPicker() {
  if (!multiBranch()) return '';
  if (curBranch && !branchList().some(b => b.id === Number(curBranch))) curBranch = '';
  return `<div class="bpick noprint"><label for="bsel">Branch</label><select id="bsel" onchange="setBranch(this.value)">
    <option value="">All branches</option>
    ${branchList().map(b => `<option value="${b.id}" ${String(b.id) === String(curBranch) ? 'selected' : ''}>${esc(b.name)} (${esc(b.code)})${b.active ? '' : ', off'}</option>`).join('')}
  </select></div>`;
}
