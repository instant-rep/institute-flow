// Reports tab: tabs and the all-students report.
let reportView = 'students';
const reportTabs = () => `<div class="chips noprint">
    ${[['students', 'Students'], ['transactions', 'Transactions'], ...(canSeeDashboard() ? Object.entries(REPORTS).map(([k, r]) => [k, r.name]) : [])]
      .map(([k, l]) => `<button class="chip ${reportView === k ? 'on' : ''}" onclick="reportView='${k}';showList()">${l}</button>`).join('')}</div>`;
function showList() {
  if (reportView === 'transactions') return showTransactions();
  if (REPORTS[reportView]) { if (canSeeDashboard()) return showBranchReport(); reportView = 'students'; }
  setHead('Reports', 'All students, fees paid and balance. Click a student for the full report.', true);
  $('app').innerHTML = `${reportTabs()}
  <div class="card">
    <div class="head" style="margin-bottom:16px"><h2 style="margin:0">All students report</h2>
      <div class="noprint" style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="primary" id="pdfbtn" onclick="exportReportPdf()">Export PDF</button>
        <button onclick="exportCsv()">Export CSV</button></div></div>
    <div class="filters noprint">
      <div><label>Search</label><input id="q" placeholder="Name or course" oninput="drawRows()"></div>
      <div><label>Status</label><select id="st" onchange="drawRows()">
        <option value="Active">Active</option><option value="Left">Left</option><option value="All">All</option></select></div>
      <div><label>Fees</label><select id="pf" onchange="drawRows()">
        <option value="all">All</option><option value="pending">Balance pending</option></select></div>
    </div>
    <div class="tablewrap"><table>
      <thead><tr><th>Student</th><th class="hm">Course</th><th>Status</th><th class="n hm">Total fee</th><th class="n">Paid</th><th class="n">Balance</th><th class="hm">Next due</th></tr></thead>
      <tbody id="rows"></tbody><tfoot id="foot"></tfoot></table></div>
  </div>`;
  drawRows();
}
function filtered() {
  const q = ($('q').value || '').toLowerCase(), st = $('st').value, pf = $('pf').value;
  return visible().filter(s =>
    (st === 'All' || s.status === st) &&
    (!q || (s.name + s.course).toLowerCase().includes(q)) &&
    (pf === 'all' || balanceOf(s) > 0));
}
function drawRows() {
  const list = filtered(); let T = 0, Pd = 0, B = 0;
  $('rows').innerHTML = list.map(s => {
    T += s.total; Pd += paidOf(s); B += balanceOf(s);
    const nd = nextDue(s), bal = balanceOf(s);
    return `<tr class="click" onclick="showDetail('${s.id}')">
      <td class="wrap">${esc(s.name)}<span class="sub">${s.id}${multiBranch() ? ' · ' + esc(bCode(s)) : ''}<span class="mo"> · ${esc(s.course)}</span></span></td><td class="hm">${esc(s.course)}</td>
      <td><span class="tag ${s.status}">${s.status}</span></td>
      <td class="n hm">${fmt(s.total)}</td><td class="n">${fmt(paidOf(s))}</td>
      <td class="n ${bal > 0 ? 'neg' : 'pos'}">${fmt(bal)}</td>
      <td class="hm">${nd ? showDate(nd.due) : '-'}</td></tr>`;
  }).join('') || '<tr><td colspan="7" class="empty">No students match these filters.</td></tr>';
  $('foot').innerHTML = `<tr><td>Total (${list.length})</td><td class="hm"></td><td></td>
    <td class="n hm">${fmt(T)}</td><td class="n">${fmt(Pd)}</td><td class="n">${fmt(B)}</td><td class="hm"></td></tr>`;
}
function exportCsv() {
  const rows = [['ID','Name','Phone','Email','Branch','Course','Status','Total','Paid','Balance']];
  filtered().forEach(s => rows.push([s.id, s.name, s.phone, s.email || '', bName(s), s.course, s.status, s.total, paidOf(s), balanceOf(s)]));
  const csv = rows.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], {type: 'text/csv'}));
  a.download = 'students-fee-report.csv'; a.click();
}
