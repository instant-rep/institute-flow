// Reports > Transactions.
// ---------- Transactions: every payment with its receipt number ----------
function allPayments() {
  const out = [];
  visible().forEach(s => {
    s.payments.forEach(p => out.push({s, p}));
    (s.refunds || []).forEach(f => out.push({s, p: {date: f.date, receipt: 'Refund', mode: f.mode, amount: -Number(f.amount), by: f.by, refund: true, reason: f.reason}}));
  });
  return out.sort((a, b) => (b.p.date > a.p.date ? 1 : b.p.date < a.p.date ? -1 : String(b.p.receipt).localeCompare(String(a.p.receipt), 'en', {numeric: true})));
}
function showTransactions() {
  setHead('Reports', 'Every payment received and refund given, newest first. Cancelled receipts are listed but not counted.', true);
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
      <div><label>Mode</label><select id="tmode" onchange="drawTx()"><option value="">All</option>${modes.map(m => `<option>${m}</option>`).join('')}<option value="refund">Refunds</option><option value="cancelled">Cancelled receipts</option></select></div>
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
    (!from || p.date >= from) && (!to || p.date <= to) &&
    (mode === 'refund' ? p.refund : mode === 'cancelled' ? p.cancelled : !mode || p.mode === mode && !p.refund));
}
function txSub() {
  const from = $('tfrom').value, to = $('tto').value, mode = $('tmode').value, q = $('tq').value.trim();
  return [curBranchName() ? 'Branch: ' + curBranchName() : '', from || to ? 'Dates: ' + (from ? showDate(from) : 'start') + ' to ' + (to ? showDate(to) : 'today') : 'All dates',
          'Mode: ' + ($('tmode').selectedOptions[0] || {}).text, q ? 'Search: ' + q : ''].filter(Boolean).join('  |  ');
}
// Totals leave out cancelled receipts; refunds count as money going out.
function txTotals(list) {
  const live = list.filter(o => !o.p.cancelled), byMode = {};
  live.forEach(o => { const k = o.p.refund ? 'Refunds' : o.p.mode; byMode[k] = r2((byMode[k] || 0) + Number(o.p.amount)); });
  return {live, total: r2(live.reduce((x, o) => x + Number(o.p.amount), 0)), byMode};
}
function drawTx() {
  const list = txFiltered(), {total, byMode} = txTotals(list);
  $('txrows').innerHTML = list.map(({s, p}) => `<tr class="click${p.cancelled ? ' void' : ''}" onclick="${p.refund ? `showDetail('${s.id}')` : `matchMedia('(max-width:600px)').matches ? receiptModal('${s.id}','${p.receipt}') : showDetail('${s.id}')`}">
      <td>${showDate(p.date)}</td><td>${p.refund ? '<b class="neg">Refund</b>' : `<b>${esc(p.receipt)}</b>`}${p.cancelled ? '<span class="sub neg">Cancelled</span>' : ''}</td>
      <td class="wrap">${esc(s.name)}<span class="sub">${s.id}${multiBranch() ? ' · ' + esc(bCode(s)) : ''} · ${esc(s.course)}<span class="mo"> · ${esc(p.mode)}</span></span></td>
      <td class="hm">${esc(p.mode)}</td><td class="hm">${!p.by || p.by === 'seed' ? '-' : esc(p.by)}${payAt(s, p) !== s.branch ? `<span class="sub">at ${esc(atName(s, p))}</span>` : ''}</td>
      <td class="n amt${p.refund ? ' neg' : ''}">${fmt(p.amount)}</td>
      <td class="n noprint hm">${p.refund ? '' : `<button class="sm" onclick="event.stopPropagation();receiptModal('${s.id}','${p.receipt}')">Receipt</button>`}</td></tr>`).join('')
    || '<tr><td colspan="7" class="empty">No payments match these filters.</td></tr>';
  $('txfoot').innerHTML = `<tr><td colspan="2">Total (${list.filter(o => !o.p.cancelled).length})</td><td></td><td class="hm"></td><td class="hm"></td><td class="n">${fmt(total)}</td><td class="noprint hm"></td></tr>`;
  $('txmodes').textContent = Object.keys(byMode).length ? 'By mode: ' + Object.entries(byMode).map(([m, v]) => m + ' ' + fmt(v)).join('  ·  ') : '';
}
function exportTxCsv() {
  const rows = [['Date', 'Receipt no', 'Student ID', 'Name', 'Branch', 'Course', 'Mode', 'Paid at', 'Received by', 'Amount', 'Status']];
  txFiltered().forEach(({s, p}) => rows.push([p.date, p.receipt, s.id, s.name, bName(s), s.course, p.mode, p.refund ? '' : atName(s, p), !p.by || p.by === 'seed' ? '' : p.by, p.amount,
    p.cancelled ? 'Cancelled: ' + (p.cancel_reason || '') : p.refund ? 'Refund' + (p.reason ? ': ' + p.reason : '') : '']));
  const csv = rows.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], {type: 'text/csv'}));
  a.download = 'transactions-' + today() + '.csv'; a.click();
}
function exportTxPdf() {
  const list = txFiltered(), sub = txSub();
  withPdf(doc => {
    let y = pdfHeader(doc, 'Transactions report', sub);
    const {live, total, byMode} = txTotals(list);
    const boxes = [['Payments', live.filter(o => !o.p.refund).length], [byMode.Refunds ? 'Net received' : 'Total received', rs(total), GREEN]];
    Object.entries(byMode).forEach(([m, v]) => boxes.push([m, rs(v)]));
    y = summaryBoxes(doc, y, boxes);
    doc.autoTable({...tableStyle, startY: y,
      head: [['Date', 'Receipt no.', 'Student', 'Course', 'Mode', 'Received by / at', 'Amount']],
      body: list.map(({s, p}) => [showDate(p.date), p.receipt + (p.cancelled ? '\nCANCELLED' : ''), s.name + '\n' + s.id + (multiBranch() ? ' | ' + bCode(s) : ''), s.course, p.mode, (!p.by || p.by === 'seed' ? '-' : p.by) + (!p.refund && (multiBranch() || payAt(s, p) !== s.branch) ? '\n' + atName(s, p) : ''), p.cancelled ? '(' + rs(p.amount) + ')' : rs(p.amount)]),
      foot: [['Total (' + live.length + ')', '', '', '', '', '', rs(total)]],
      columnStyles: {0: {cellWidth: 22}, 1: {cellWidth: 20}, 6: {halign: 'right'}},
      didParseCell: d => { if (d.column.index === 6) d.cell.styles.halign = 'right';
        if (d.section === 'body' && (list[d.row.index].p.cancelled || list[d.row.index].p.refund)) d.cell.styles.textColor = list[d.row.index].p.refund ? RED : [150, 150, 150]; }});
    if (!list.length) doc.text('No payments match these filters.', 14, doc.lastAutoTable.finalY + 8);
    pdfFooters(doc);
    doc.save('Seeyam-transactions-' + today() + '.pdf');
  });
}
