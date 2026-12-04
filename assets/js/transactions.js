// Reports > Transactions.
// ---------- Transactions: every payment with its receipt number ----------
function allPayments() {
  const out = [];
  visible().forEach(s => s.payments.forEach(p => out.push({s, p})));
  return out.sort((a, b) => (b.p.date > a.p.date ? 1 : b.p.date < a.p.date ? -1 : String(b.p.receipt).localeCompare(String(a.p.receipt), 'en', {numeric: true})));
}
function showTransactions() {
  setHead('Reports', 'Every payment received, newest first, with its receipt number.', true);
  const modes = ['UPI', 'Cash', 'Card', 'Bank transfer'];
  $('app').innerHTML = `${reportTabs()}
  <div class="card">
    <div class="head" style="margin-bottom:16px"><h2 style="margin:0">Transactions</h2>
      <div class="noprint" style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="primary" id="pdfbtn" onclick="exportTxPdf()">Export PDF</button>
        <button onclick="exportTxCsv()">Export CSV</button></div></div>
    <div class="filters tx noprint">
      <div><label>Search</label><input id="tq" placeholder="Name, student ID or receipt no." oninput="drawTx()"></div>
      <div><label>From</label><input id="tfrom" type="date" onchange="drawTx()"></div>
      <div><label>To</label><input id="tto" type="date" onchange="drawTx()"></div>
      <div><label>Mode</label><select id="tmode" onchange="drawTx()"><option value="">All</option>${modes.map(m => `<option>${m}</option>`).join('')}</select></div>
    </div>
    <div class="tablewrap"><table>
      <thead><tr><th>Date</th><th>Receipt no.</th><th>Student</th><th class="hm">Mode</th><th class="hm">Received by</th><th class="n">Amount</th><th class="noprint hm"></th></tr></thead>
      <tbody id="txrows"></tbody><tfoot id="txfoot"></tfoot></table></div>
    <div class="muted" id="txmodes" style="margin-top:12px"></div>
  </div>`;
  drawTx();
}
function txFiltered() {
  const q = ($('tq').value || '').trim().toLowerCase(), from = $('tfrom').value, to = $('tto').value, mode = $('tmode').value;
  return allPayments().filter(({s, p}) =>
    (!q || (s.name + ' ' + s.id + ' ' + p.receipt).toLowerCase().includes(q)) &&
    (!from || p.date >= from) && (!to || p.date <= to) && (!mode || p.mode === mode));
}
function txSub() {
  const from = $('tfrom').value, to = $('tto').value, mode = $('tmode').value, q = $('tq').value.trim();
  return [curBranchName() ? 'Branch: ' + curBranchName() : '', from || to ? 'Dates: ' + (from ? showDate(from) : 'start') + ' to ' + (to ? showDate(to) : 'today') : 'All dates',
          'Mode: ' + (mode || 'All'), q ? 'Search: ' + q : ''].filter(Boolean).join('  |  ');
}
function drawTx() {
  const list = txFiltered(), total = r2(list.reduce((x, o) => x + Number(o.p.amount), 0)), byMode = {};
  list.forEach(o => byMode[o.p.mode] = r2((byMode[o.p.mode] || 0) + Number(o.p.amount)));
  $('txrows').innerHTML = list.map(({s, p}) => `<tr class="click" onclick="matchMedia('(max-width:600px)').matches ? receiptModal('${s.id}','${p.receipt}') : showDetail('${s.id}')">
      <td>${showDate(p.date)}</td><td><b>${esc(p.receipt)}</b></td>
      <td class="wrap">${esc(s.name)}<span class="sub">${s.id}${multiBranch() ? ' · ' + esc(bCode(s)) : ''} · ${esc(s.course)}<span class="mo"> · ${esc(p.mode)}</span></span></td>
      <td class="hm">${esc(p.mode)}</td><td class="hm">${!p.by || p.by === 'seed' ? '-' : esc(p.by)}${payAt(s, p) !== s.branch ? `<span class="sub">at ${esc(atName(s, p))}</span>` : ''}</td>
      <td class="n">${fmt(p.amount)}</td>
      <td class="n noprint hm"><button class="sm" onclick="event.stopPropagation();receiptModal('${s.id}','${p.receipt}')">Receipt</button></td></tr>`).join('')
    || '<tr><td colspan="7" class="empty">No payments match these filters.</td></tr>';
  $('txfoot').innerHTML = `<tr><td colspan="2">Total (${list.length})</td><td></td><td class="hm"></td><td class="hm"></td><td class="n">${fmt(total)}</td><td class="noprint hm"></td></tr>`;
  $('txmodes').textContent = Object.keys(byMode).length ? 'By mode: ' + Object.entries(byMode).map(([m, v]) => m + ' ' + fmt(v)).join('  ·  ') : '';
}
function exportTxCsv() {
  const rows = [['Date', 'Receipt no', 'Student ID', 'Name', 'Branch', 'Course', 'Mode', 'Paid at', 'Received by', 'Amount']];
  txFiltered().forEach(({s, p}) => rows.push([p.date, p.receipt, s.id, s.name, bName(s), s.course, p.mode, atName(s, p), !p.by || p.by === 'seed' ? '' : p.by, p.amount]));
  const csv = rows.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], {type: 'text/csv'}));
  a.download = 'transactions-' + today() + '.csv'; a.click();
}
function exportTxPdf() {
  const list = txFiltered(), sub = txSub();
  withPdf(doc => {
    let y = pdfHeader(doc, 'Transactions report', sub);
    const total = r2(list.reduce((x, o) => x + Number(o.p.amount), 0)), byMode = {};
    list.forEach(o => byMode[o.p.mode] = r2((byMode[o.p.mode] || 0) + Number(o.p.amount)));
    const boxes = [['Payments', list.length], ['Total received', rs(total), GREEN]];
    Object.entries(byMode).forEach(([m, v]) => boxes.push([m, rs(v)]));
    y = summaryBoxes(doc, y, boxes);
    doc.autoTable({...tableStyle, startY: y,
      head: [['Date', 'Receipt no.', 'Student', 'Course', 'Mode', 'Received by / at', 'Amount']],
      body: list.map(({s, p}) => [showDate(p.date), p.receipt, s.name + '\n' + s.id + (multiBranch() ? ' | ' + bCode(s) : ''), s.course, p.mode, (!p.by || p.by === 'seed' ? '-' : p.by) + (multiBranch() || payAt(s, p) !== s.branch ? '\n' + atName(s, p) : ''), rs(p.amount)]),
      foot: [['Total (' + list.length + ')', '', '', '', '', '', rs(total)]],
      columnStyles: {0: {cellWidth: 22}, 1: {cellWidth: 20}, 6: {halign: 'right'}},
      didParseCell: d => { if (d.column.index === 6) d.cell.styles.halign = 'right'; }});
    if (!list.length) doc.text('No payments match these filters.', 14, doc.lastAutoTable.finalY + 8);
    pdfFooters(doc);
    doc.save('Seeyam-transactions-' + today() + '.pdf');
  });
}
