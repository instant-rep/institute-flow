// Reports > Branches, Managers, Staff, Transfers, and the dashboard branch comparison.
// ---------- Branch, manager, staff and transfer reports ----------
// Revenue counts to the student's branch on the day they paid (rev); "at" is where the money was taken.
let repPeriod = 'month', repFrom = '', repTo = '', repCache = null, repSeq = 0;
const fyStart = d => { const x = P(d); return (x.getMonth() >= 3 ? x.getFullYear() : x.getFullYear() - 1) + '-04-01'; };
function periodDates(k) {
  const t = today(), m1 = t.slice(0, 8) + '01';
  if (k === 'month') return [m1, t];
  if (k === 'last') { const a = addMonths(m1, -1); return [a, addDays(m1, -1)]; }
  if (k === 'fy') return [fyStart(t), t];
  if (k === 'lfy') { const a = fyStart(t); return [addMonths(a, -12), addDays(a, -1)]; }
  if (k === 'all') return ['', ''];
  return [repFrom, repTo];
}
[repFrom, repTo] = periodDates(repPeriod);
function setPeriod(k) {
  repPeriod = k;
  if (k !== 'custom') [repFrom, repTo] = periodDates(k);
  showList();
}
function setRange() { repPeriod = 'custom'; repFrom = $('rfrom').value; repTo = $('rto').value; showList(); }
const periodText = () => repFrom || repTo ? (repFrom ? showDate(repFrom) : 'Start') + ' to ' + (repTo ? showDate(repTo) : showDate(today())) : 'All dates';
const inRange = (d, f = repFrom, t = repTo) => (!f || d >= f) && (!t || d <= t);
const repBranchName = (d, id) => ((d.branches.find(b => b.id === id) || branchById(id) || {}).name) || 'Branch ' + id;
const repBranchCode = (d, id) => ((d.branches.find(b => b.id === id) || branchById(id) || {}).code) || '';
const sum = (list, f = x => x.amount) => r2(list.reduce((x, o) => x + Number(f(o)), 0));

// The same rows the server sends, built from this browser's demo data.
function demoBranchData(from, to) {
  const brs = branchList(), ids = brs.map(b => b.id), has = id => ids.includes(id), out = {payments: [], joins: [], transfers: [], tenures: [], standing: []};
  out.branches = brs.map(b => ({id: b.id, name: b.name, code: b.code, active: b.active}));
  db.students.forEach(s => {
    const first = (s.moves || [])[0], jb = first ? first.from : s.branch;
    moneyIn(s).forEach(p => {
      const rev = p.rev || branchOnDay(s, p.date), at = p.at || s.branch, by = p.by && p.by !== 'seed' ? p.by : '';
      if (inRange(p.date, from, to) && (has(rev) || has(at)))
        out.payments.push({date: p.date, receipt: p.receipt, amount: p.amount, mode: p.mode, rev, at, by_id: by, by,
          by_role: by && USERS[by] ? USERS[by].role.toLowerCase() : '', student: s.id, name: s.name, course: s.course});
    });
    if (inRange(s.joined, from, to) && has(jb)) out.joins.push({student: s.id, name: s.name, date: s.joined, branch: jb, fee: s.total});
    (s.moves || []).forEach(m => { if (inRange(m.on, from, to) && (has(m.from) || has(m.to)))
      out.transfers.push({date: m.on, student: s.id, name: s.name, from: m.from, to: m.to, reason: m.reason || '', by: m.by || ''}); });
  });
  Object.entries(USERS).forEach(([k, u]) => (u.branches || []).forEach(b => { if (has(b) && u.role !== 'Owner')
    out.tenures.push({user_id: k, name: k, role: u.role.toLowerCase(), active: !u.off, branch: b, from: '2000-01-01', to: null}); }));
  brs.forEach(b => {
    const act = db.students.filter(s => s.branch === b.id && s.status === 'Active');
    if (act.length) out.standing.push({branch: b.id, students: act.length, fee: sum(act, s => s.total), paid: sum(act, paidOf), outstanding: sum(act, balanceOf)});
  });
  out.payments.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  return out;
}
async function branchData() {
  const key = repFrom + '|' + repTo;
  if (repCache && repCache.key === key) return repCache.data;
  const data = LIVE ? await api('/reports/branches?' + new URLSearchParams({...(repFrom ? {date_from: repFrom} : {}), ...(repTo ? {date_to: repTo} : {})}))
                    : demoBranchData(repFrom, repTo);
  ['payments', 'joins', 'standing'].forEach(k => data[k].forEach(x => ['amount', 'fee', 'paid', 'outstanding'].forEach(f => { if (f in x) x[f] = Number(x[f]); })));
  repCache = {key, data};
  return data;
}
// Narrow to the branch picked in the header switcher.
function repScope(d) {
  const sel = curBranch ? Number(curBranch) : null, brs = d.branches.filter(b => !sel || b.id === sel), ids = brs.map(b => b.id), has = id => ids.includes(id);
  return {d, brs, has, pays: d.payments.filter(p => has(p.rev) || has(p.at)), joins: d.joins.filter(j => has(j.branch)),
          tenures: d.tenures.filter(t => has(t.branch)), transfers: d.transfers.filter(t => has(t.from) || has(t.to)), standing: d.standing.filter(x => has(x.branch))};
}

// A report is a few summary numbers and one or more tables. Cells: text, numbers, {a: amount}, or {t: text, s: second line}.
const cellHtml = c => c == null ? '' : typeof c === 'object' ? ('a' in c ? fmt(c.a) : esc(c.t) + (c.s ? `<span class="sub">${esc(c.s)}</span>` : '')) : esc(c);
const cellPdf = c => c == null ? '' : typeof c === 'object' ? ('a' in c ? rs(c.a) : c.t + (c.s ? '\n' + c.s : '')) : String(c);
const cellCsv = c => c == null ? '' : typeof c === 'object' ? ('a' in c ? c.a : c.t + (c.s ? ' (' + c.s + ')' : '')) : c;
const REPORTS = {
  branches: {name: 'Branches', title: 'Branch-wise revenue', make: branchReport},
  managers: {name: 'Managers', title: 'Manager-wise performance', make: managerReport},
  staff: {name: 'Staff', title: 'Staff-wise collections', make: staffReport},
  transfers: {name: 'Transfers', title: 'Branch transfers', make: transferReport},
  batches: {name: 'Batches', title: 'Batch-wise students and fees', make: batchReport}
};
async function showBranchReport() {
  const R = REPORTS[reportView];
  setHead('Reports', R.sub || 'Revenue counts to the student\'s branch on the day they paid, wherever the money was taken.', true);
  const presets = [['month', 'This month'], ['last', 'Last month'], ['fy', 'This financial year'], ['lfy', 'Last financial year'], ['all', 'All time'], ['custom', 'Custom']];
  $('app').innerHTML = `${reportTabs()}
  <div class="card">
    <div class="head" style="margin-bottom:16px"><h2 style="margin:0">${R.title}</h2>
      <div class="noprint" style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="primary" id="pdfbtn" onclick="exportRepPdf()">Export PDF</button>
        <button onclick="exportRepCsv()">Export CSV</button></div></div>
    <div class="filters tx noprint">
      <div><label>Period</label><select id="rper" onchange="setPeriod(this.value)">${presets.map(([k, l]) => `<option value="${k}" ${k === repPeriod ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div><label>From</label><input id="rfrom" type="date" value="${repFrom}" onchange="setRange()"></div>
      <div><label>To</label><input id="rto" type="date" value="${repTo}" onchange="setRange()"></div>
    </div>
    <div id="rbody"><div class="empty">Loading...</div></div>
  </div>`;
  const seq = ++repSeq;
  let d;
  try { d = await branchData(); } catch (e) { if (seq === repSeq) $('rbody').innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
  if (seq !== repSeq || !$('rbody')) return;
  const r = R.make(repScope(d));
  lastRep = r;
  $('rbody').innerHTML = `<div class="metrics">${r.boxes.map(([l, v, c]) => `<div class="metric ${c || ''}"><small>${esc(l)}</small><b>${typeof v === 'object' ? fmt(v.a) : esc(v)}</b></div>`).join('')}</div>
    ${r.tables.map(t => `${t.title ? `<h2 style="margin:22px 0 4px">${esc(t.title)}</h2>` : ''}${t.note ? `<div class="muted" style="margin-bottom:10px">${esc(t.note)}</div>` : ''}
    <div class="tablewrap"><table><thead><tr>${t.cols.map(c => `<th class="${c.n ? 'n' : ''} ${c.hm ? 'hm' : ''}">${esc(c.h)}</th>`).join('')}</tr></thead>
      <tbody>${t.rows.map(row => `<tr>${row.map((c, i) => `<td class="${t.cols[i].n ? 'n' : 'wrap'} ${t.cols[i].hm ? 'hm' : ''}">${cellHtml(c)}</td>`).join('')}</tr>`).join('')
        || `<tr><td colspan="${t.cols.length}" class="empty">${esc(t.empty || 'Nothing in this period.')}</td></tr>`}</tbody>
      ${t.foot && t.rows.length ? `<tfoot><tr>${t.foot.map((c, i) => `<td class="${t.cols[i].n ? 'n' : ''} ${t.cols[i].hm ? 'hm' : ''}">${cellHtml(c)}</td>`).join('')}</tr></tfoot>` : ''}
    </table></div>`).join('')}`;
}
let lastRep = null;
const repSub = () => [curBranchName() ? 'Branch: ' + curBranchName() : '', 'Period: ' + periodText()].filter(Boolean).join('  |  ');
function exportRepCsv() {
  if (!lastRep) return;
  const lines = [];
  lastRep.tables.forEach((t, i) => {
    if (i) lines.push([]);
    if (t.title) lines.push([t.title]);
    lines.push(t.cols.map(c => c.h));
    t.rows.forEach(r => lines.push(r.map(cellCsv)));
    if (t.foot && t.rows.length) lines.push(t.foot.map(cellCsv));
  });
  const csv = lines.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], {type: 'text/csv'}));
  a.download = reportView + '-report-' + today() + '.csv'; a.click();
}
function exportRepPdf() {
  const r = lastRep, R = REPORTS[reportView];
  if (!r) return;
  withPdf(doc => {
    let y = pdfHeader(doc, R.title, repSub());
    const colors = {'m-green': GREEN, 'm-red': RED};
    y = summaryBoxes(doc, y, r.boxes.slice(0, 4).map(([l, v, c]) => [l, typeof v === 'object' ? rs(v.a) : v, colors[c]]));
    r.tables.forEach(t => {
      if (t.title) { doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.text(t.title, 14, y + 2); y += 5; }
      const right = {}; t.cols.forEach((c, i) => { if (c.n) right[i] = {halign: 'right'}; });
      doc.autoTable({...tableStyle, startY: y, head: [t.cols.map(c => c.h)],
        body: t.rows.length ? t.rows.map(row => row.map(cellPdf)) : [[t.empty || 'Nothing in this period.', ...t.cols.slice(1).map(() => '')]],
        foot: t.foot && t.rows.length ? [t.foot.map(cellPdf)] : undefined, columnStyles: right,
        didParseCell: d => { if (t.cols[d.column.index] && t.cols[d.column.index].n) d.cell.styles.halign = 'right'; }});
      y = doc.lastAutoTable.finalY + 9;
      if (t.note) { doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MUTED);
        const lines = doc.splitTextToSize(t.note, doc.internal.pageSize.getWidth() - 28); doc.text(lines, 14, y - 4); doc.setTextColor(...INK); y += lines.length * 3.4; }
    });
    pdfFooters(doc);
    doc.save('Seeyam-' + reportView + '-report-' + today() + '.pdf');
  });
}
const pct = (a, b) => b ? Math.round(a * 100 / b) + '%' : '-';

function branchReport(x) {
  const {d, brs, pays, joins, standing} = x;
  const rows = brs.map(b => {
    const rev = pays.filter(p => p.rev === b.id), at = pays.filter(p => p.at === b.id), st = standing.find(s => s.branch === b.id) || {students: 0, fee: 0, paid: 0, outstanding: 0};
    return {b, rev: sum(rev), n: rev.filter(p => !isRefund(p)).length, refunds: -sum(rev.filter(isRefund)), at: sum(at.filter(p => !isRefund(p))), joins: joins.filter(j => j.branch === b.id).length, st};
  }).sort((a, c) => c.rev - a.rev);
  const tot = k => rows.reduce((s, r) => s + r[k], 0), totSt = k => r2(rows.reduce((s, r) => s + Number(r.st[k]), 0));
  const cross = {};
  pays.filter(p => p.at !== p.rev && x.has(p.rev) || p.at !== p.rev && x.has(p.at)).forEach(p => {
    const k = p.at + '>' + p.rev, c = cross[k] = cross[k] || {at: p.at, rev: p.rev, n: 0, amt: 0}; c.n++; c.amt = r2(c.amt + p.amount); });
  const cr = Object.values(cross).sort((a, b) => b.amt - a.amt);
  const total = r2(tot('rev')), refunded = r2(tot('refunds'));
  return {
    boxes: [['Revenue', {a: total}, 'm-green'], ['Payments', String(tot('n')), 'm-blue'], ['New students', String(tot('joins')), 'm-gold'], ['Outstanding today', {a: totSt('outstanding')}, 'm-red']]
      .concat(refunded ? [['Refunds given', {a: refunded}, 'm-red']] : []),
    tables: [{
      cols: [{h: 'Branch'}, {h: 'Revenue', n: 1}, {h: 'Share', n: 1, hm: 1}, {h: 'Payments', n: 1, hm: 1}, {h: 'Taken at branch', n: 1, hm: 1}, {h: 'New students', n: 1}, {h: 'Active students', n: 1, hm: 1}, {h: 'Outstanding today', n: 1}, {h: 'Collection rate', n: 1, hm: 1}],
      rows: rows.map(r => [{t: r.b.name, s: r.b.code + (r.b.active ? '' : ', off')}, {a: r.rev}, pct(r.rev, total), r.n, {a: r.at}, r.joins, r.st.students, {a: Number(r.st.outstanding)}, pct(Number(r.st.paid), Number(r.st.fee))]),
      foot: ['Total', {a: total}, total ? '100%' : '-', tot('n'), {a: r2(tot('at'))}, tot('joins'), totSt('students'), {a: totSt('outstanding')}, pct(totSt('paid'), totSt('fee'))],
      note: 'Revenue: payments that count to the branch, less refunds. Cancelled receipts are left out. Taken at branch: money received at the branch, including for other branches\' students. Active students, outstanding and collection rate are as of today.'
    }, {
      title: 'Paid at another branch', cols: [{h: 'Taken at'}, {h: 'Counts to'}, {h: 'Payments', n: 1}, {h: 'Amount', n: 1}],
      rows: cr.map(c => [repBranchName(d, c.at), repBranchName(d, c.rev), c.n, {a: c.amt}]),
      foot: ['Total', '', cr.reduce((s, c) => s + c.n, 0), {a: sum(cr, c => c.amt)}], empty: 'Every payment in this period was taken at the student\'s own branch.'
    }]
  };
}

function managerReport(x) {
  const {d, pays, joins, tenures} = x, end = repTo || today();
  const mgr = tenures.filter(t => t.role === 'manager'), people = {};
  const detail = mgr.map(t => {
    const f = !repFrom || t.from > repFrom ? t.from : repFrom, to = !t.to || t.to > end ? end : t.to;
    const rev = d.payments.filter(p => p.rev === t.branch && p.date >= f && p.date <= to), js = joins.filter(j => j.branch === t.branch && j.date >= f && j.date <= to);
    const p = people[t.user_id] = people[t.user_id] || {name: t.name, active: t.active, br: [], rev: 0, n: 0, joins: 0, fee: 0};
    p.br.push(repBranchCode(d, t.branch) + (t.to ? ' (till ' + showDate(t.to) + ')' : '')); p.rev = r2(p.rev + sum(rev)); p.n += rev.filter(q => !isRefund(q)).length; p.joins += js.length; p.fee = r2(p.fee + sum(js, j => j.fee));
    return {t, f, to, rev: sum(rev), n: rev.filter(q => !isRefund(q)).length, joins: js.length};
  });
  const list = Object.entries(people).map(([id, p]) => ({...p, own: sum(pays.filter(q => q.by_id === id && !isRefund(q)))})).sort((a, b) => b.rev - a.rev);
  return {
    boxes: [['Managers', String(list.length), 'm-blue'], ['Revenue under them', {a: sum(list, p => p.rev)}, 'm-green'], ['New students', String(list.reduce((s, p) => s + p.joins, 0)), 'm-gold']],
    tables: [{
      cols: [{h: 'Manager'}, {h: 'Branches'}, {h: 'Revenue', n: 1}, {h: 'Payments', n: 1, hm: 1}, {h: 'New students', n: 1}, {h: 'Fees booked', n: 1, hm: 1}, {h: 'Taken personally', n: 1, hm: 1}],
      rows: list.map(p => [{t: p.name, s: p.active ? '' : 'Login off'}, p.br.join(', '), {a: p.rev}, p.n, p.joins, {a: p.fee}, {a: p.own}]),
      empty: 'No managers were linked to these branches in this period.',
      note: 'A manager gets the revenue and new students of each branch only for the days they ran it. If two managers share a branch, both are credited. Fees booked = total course fee of the new students.'
    }, {
      title: 'Branch by branch', cols: [{h: 'Manager'}, {h: 'Branch'}, {h: 'From'}, {h: 'To'}, {h: 'Revenue', n: 1}, {h: 'New students', n: 1}],
      rows: detail.sort((a, b) => a.t.name.localeCompare(b.t.name) || (a.f < b.f ? -1 : 1)).map(r => [r.t.name, repBranchName(d, r.t.branch), r.t.from > '2000-01-01' ? showDate(r.f) : (repFrom ? showDate(r.f) : 'Start'), r.t.to ? showDate(r.to) : 'Now', {a: r.rev}, r.joins])
    }]
  };
}

function staffReport(x) {
  const {d, pays, has} = x, people = {};
  pays.filter(p => has(p.at) && !isRefund(p)).forEach(p => {
    const k = p.by_id || '-', s = people[k] = people[k] || {name: p.by || 'Not recorded', role: p.by_role, n: 0, amt: 0, other: 0, at: new Set(), last: '', modes: {}};
    s.n++; s.amt = r2(s.amt + p.amount); if (p.rev !== p.at) s.other = r2(s.other + p.amount);
    s.at.add(repBranchCode(d, p.at)); if (p.date > s.last) s.last = p.date; s.modes[p.mode] = r2((s.modes[p.mode] || 0) + p.amount);
  });
  const list = Object.values(people).sort((a, b) => b.amt - a.amt), total = sum(list, s => s.amt);
  const role = r => r ? r[0].toUpperCase() + r.slice(1) : '';
  return {
    boxes: [['Collected', {a: total}, 'm-green'], ['Payments', String(list.reduce((s, p) => s + p.n, 0)), 'm-blue'], ['People', String(list.filter(s => s.name !== 'Not recorded').length), 'm-gold']],
    tables: [{
      cols: [{h: 'Received by'}, {h: 'Taken at', hm: 1}, {h: 'Payments', n: 1}, {h: 'Amount', n: 1}, {h: 'For other branches', n: 1, hm: 1}, {h: 'By mode', hm: 1}, {h: 'Last payment', hm: 1}],
      rows: list.map(s => [{t: s.name, s: role(s.role)}, [...s.at].join(', '), s.n, {a: s.amt}, {a: s.other}, Object.entries(s.modes).map(([m, v]) => m + ' ' + fmt(v)).join(', '), showDate(s.last)]),
      foot: ['Total', '', list.reduce((s, p) => s + p.n, 0), {a: total}, {a: sum(list, s => s.other)}, '', ''],
      note: 'Money received at these branches, by the person who recorded it. For other branches = payments taken here for students of another branch.'
    }]
  };
}

function transferReport(x) {
  const {d, brs, transfers} = x;
  const counts = brs.map(b => ({b, inn: transfers.filter(t => t.to === b.id).length, out: transfers.filter(t => t.from === b.id).length}));
  return {
    boxes: [['Transfers', String(transfers.length), 'm-blue']],
    tables: [{
      cols: [{h: 'Date'}, {h: 'Student'}, {h: 'From'}, {h: 'To'}, {h: 'Reason', hm: 1}, {h: 'By', hm: 1}],
      rows: transfers.slice().reverse().map(t => [showDate(t.date), {t: t.name, s: t.student}, repBranchName(d, t.from), repBranchName(d, t.to), t.reason || '-', t.by || '-']),
      empty: 'No students moved branch in this period.'
    }, {
      title: 'Moves per branch', cols: [{h: 'Branch'}, {h: 'Moved in', n: 1}, {h: 'Moved out', n: 1}, {h: 'Net', n: 1}],
      rows: transfers.length ? counts.map(c => [c.b.name, c.inn, c.out, (c.inn - c.out > 0 ? '+' : '') + (c.inn - c.out)]) : []
    }]
  };
}

// Dashboard: one row per branch when "All branches" is picked.
function branchCompare() {
  if (!multiBranch() || curBranch) return '';
  const m1 = today().slice(0, 8) + '01', brs = branchList();
  const rows = brs.map(b => {
    let month = 0, all = 0;
    db.students.forEach(s => moneyIn(s).forEach(p => { if ((p.rev || branchOnDay(s, p.date)) === b.id) { all += Number(p.amount); if (p.date >= m1) month += Number(p.amount); } }));
    const act = db.students.filter(s => s.branch === b.id && s.status === 'Active'), fee = act.reduce((x, s) => x + s.total, 0), paid = act.reduce((x, s) => x + paidOf(s), 0);
    return {b, month: r2(month), all: r2(all), n: act.length, out: r2(fee - paid), rate: fee ? Math.round(paid * 100 / fee) : 0};
  }).filter(r => r.b.active || r.n || r.all).sort((a, b) => b.month - a.month || b.all - a.all);
  const max = Math.max(1, ...rows.map(r => r.month));
  return `<div class="card" style="margin-bottom:18px"><div class="head" style="margin-bottom:10px"><h2 style="margin:0">Branch comparison</h2>
    ${canSeeDashboard() ? `<button class="sm noprint" onclick="reportView='branches';go('reports')">Branch report</button>` : ''}</div><div class="tablewrap"><table>
    <thead><tr><th>Branch</th><th class="n">Active students</th><th>This month</th><th class="n hm">Total revenue</th><th class="n">Outstanding</th><th class="n hm">Collection rate</th></tr></thead><tbody>
    ${rows.map(r => `<tr class="click" onclick="setBranch('${r.b.id}')"><td>${esc(r.b.name)}<span class="sub">${esc(r.b.code)}</span></td><td class="n">${r.n}</td>
      <td class="wrap"><div class="prog"><i style="width:${Math.round(r.month * 100 / max)}%"></i></div><span class="muted">${fmt(r.month)}</span></td>
      <td class="n hm">${fmt(r.all)}</td><td class="n neg">${fmt(r.out)}</td><td class="n hm">${r.rate}%</td></tr>`).join('')}
    </tbody></table></div></div>`;
}
