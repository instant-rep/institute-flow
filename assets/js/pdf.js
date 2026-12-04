// PDF exports made in the browser with jsPDF.
// ---------- PDF export (made in the browser with jsPDF) ----------
// Company details printed on receipts and reports. The owner changes them in Settings > Company;
// these are only the starting values (the live app loads the saved ones).
const COMPANY_START = {
  name: 'SEEYAM',
  tagline: 'IT training, certification and placement',
  address: 'First floor, Neela Arcade, No. 7, 200 Feet Radial Rd, Thoraipakkam, Chennai, Tamil Nadu 600097',
  gstin: '19AARFT5704B1Z2'
};
let COMPANY = {...COMPANY_START, gst: COMPANY_START.gstin};
function applyCompany(c) {
  if (c && c.name && c.gstin) COMPANY = {name: c.name, tagline: c.tagline || '', address: c.address || '', gst: c.gstin};
}
// GSTIN: 2-digit state code, 10-character PAN, entity number, Z, check character.
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const cleanGstin = v => String(v || '').replace(/\s/g, '').toUpperCase();
// A branch's own GSTIN, else the company's.
const branchGst = id => ((branchById(id) || {}).gstin) || COMPANY.gst;
// A receipt keeps the GSTIN it was issued with, so later changes never alter it.
const receiptGst = (s, p) => p.gstin || branchGst(payAt(s, p));
// Reports: the picked branch's GSTIN (or the only branch of a one-branch login),
// else the company's for all branches.
const reportBranch = () => curBranch || (branchList().length === 1 ? branchList()[0].id : '');
const reportGst = () => reportBranch() ? branchGst(reportBranch()) : COMPANY.gst;
// The address beside that GSTIN: the branch's own, else the company's.
const branchAddr = id => ((branchById(id) || {}).address) || COMPANY.address;
const reportAddr = () => reportBranch() ? branchAddr(reportBranch()) : COMPANY.address;
const PDF_LIBS = ['https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js',
                  'https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js'];
let pdfReady = null;
function loadPdfLib() {
  if (!pdfReady) pdfReady = PDF_LIBS.reduce((p, src) => p.then(() => new Promise((ok, fail) => {
    const sc = document.createElement('script'); sc.src = src; sc.onload = ok;
    sc.onerror = () => fail(new Error('load')); document.head.appendChild(sc);
  })), Promise.resolve()).catch(e => { pdfReady = null; throw e; });
  return pdfReady;
}
// The PDF's built-in fonts have no ₹ sign, so amounts are written as Rs.
const rs = n => (Number(n) < 0 ? '-Rs. ' : 'Rs. ') + Math.abs(Number(n)).toLocaleString('en-IN');
const BRAND_ORANGE = [245, 99, 0], INK = [15, 27, 45], MUTED = [102, 114, 139];

function pdfHeader(doc, title, sub, address, gst) {
  const W = doc.internal.pageSize.getWidth(), M = 14;
  doc.addImage(LION, 'PNG', M, 12, 20, 20);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.setTextColor(...BRAND_ORANGE);
  doc.text(COMPANY.name, M + 25, 18.5);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED);
  doc.text(COMPANY.tagline, M + 25, 23);
  const addr = doc.splitTextToSize(address || reportAddr(), 100);
  doc.setTextColor(...INK); doc.text(addr, M + 25, 27.5);
  const y = 27.5 + addr.length * 3.6;
  doc.setFont('helvetica', 'bold'); doc.text('GSTIN: ' + (gst || reportGst()), M + 25, y);
  doc.setFontSize(13); doc.text(title, W - M, 18.5, {align: 'right'});
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED);
  const now = new Date();
  doc.text('Generated ' + showDate(now) + ', ' + now.toLocaleTimeString('en-IN', {hour: '2-digit', minute: '2-digit'}), W - M, 23.5, {align: 'right'});
  if (sub) doc.text(doc.splitTextToSize(sub, 70), W - M, 27.5, {align: 'right'});
  doc.setDrawColor(...BRAND_ORANGE); doc.setLineWidth(0.6); doc.line(M, y + 4, W - M, y + 4);
  doc.setTextColor(...INK);
  return y + 11;
}
function pdfFooters(doc, what, gst) {
  const n = doc.internal.getNumberOfPages(), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); doc.setFontSize(7.5); doc.setTextColor(...MUTED);
    doc.setDrawColor(228, 232, 240); doc.setLineWidth(0.2); doc.line(14, H - 13, W - 14, H - 13);
    doc.text(COMPANY.name + '  |  GSTIN ' + (gst || reportGst()) + '  |  This is a computer-generated ' + (what || 'report') + '.', 14, H - 8.5);
    doc.text('Page ' + i + ' of ' + n, W - 14, H - 8.5, {align: 'right'});
  }
}
const tableStyle = {
  theme: 'grid', margin: {left: 14, right: 14, bottom: 18},
  styles: {font: 'helvetica', fontSize: 8.5, cellPadding: 2.2, textColor: INK, lineColor: [228, 232, 240], lineWidth: 0.2},
  headStyles: {fillColor: INK, textColor: 255, fontStyle: 'bold', fontSize: 8},
  footStyles: {fillColor: [244, 246, 251], textColor: INK, fontStyle: 'bold'},
  alternateRowStyles: {fillColor: [250, 251, 253]}
};
function summaryBoxes(doc, y, items) {
  const W = doc.internal.pageSize.getWidth(), gap = 4, w = (W - 28 - gap * (items.length - 1)) / items.length;
  items.forEach(([label, value, color], i) => {
    const x = 14 + i * (w + gap);
    doc.setFillColor(244, 246, 251); doc.roundedRect(x, y, w, 15, 2, 2, 'F');
    doc.setFillColor(...(color || INK)); doc.rect(x, y, 1.2, 15, 'F');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...MUTED); doc.text(label, x + 4, y + 5.5);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...(color || INK)); doc.text(String(value), x + 4, y + 11.5);
  });
  doc.setTextColor(...INK);
  return y + 21;
}
async function withPdf(make) {
  const b = $('pdfbtn'), label = b ? b.textContent : '';
  if (b) { b.disabled = true; b.textContent = 'Preparing PDF...'; }
  try { await loadPdfLib(); make(new window.jspdf.jsPDF({unit: 'mm', format: 'a4'})); }
  catch (e) { alert('Could not create the PDF. Check your internet connection and try again.'); }
  finally { if (b) { b.disabled = false; b.textContent = label; } }
}
const RED = [192, 50, 42], GREEN = [20, 128, 74];

function exportReportPdf() {
  const list = filtered(), st = $('st').value, pf = $('pf').value, q = $('q').value.trim();
  const sub = (curBranchName() ? 'Branch: ' + curBranchName() + '  |  ' : '') + 'Status: ' + st + '  |  Fees: ' + (pf === 'all' ? 'All' : 'Balance pending') + (q ? '  |  Search: ' + q : '');
  withPdf(doc => {
    let y = pdfHeader(doc, 'All students report', sub);
    const T = list.reduce((x, s) => x + s.total, 0), P = list.reduce((x, s) => x + paidOf(s), 0);
    y = summaryBoxes(doc, y, [['Students', list.length], ['Total fee', rs(T)], ['Collected', rs(P), GREEN], ['Balance', rs(T - P), RED]]);
    doc.autoTable({...tableStyle, startY: y,
      head: [['ID', 'Student', 'Course', 'Status', 'Total fee', 'Paid', 'Balance', 'Next due']],
      body: list.map(s => { const nd = nextDue(s); return [s.id + (multiBranch() ? '\n' + bCode(s) : ''), s.name + (s.phone ? '\n' + s.phone : ''), s.course, s.status,
        rs(s.total), rs(paidOf(s)), rs(balanceOf(s)), nd ? showDate(nd.due) : '-']; }),
      foot: [['', 'Total (' + list.length + ')', '', '', rs(T), rs(P), rs(T - P), '']],
      columnStyles: {0: {cellWidth: 18}, 4: {halign: 'right'}, 5: {halign: 'right'}, 6: {halign: 'right'}, 7: {cellWidth: 22}},
      didParseCell: d => {
        if ([4, 5, 6].includes(d.column.index)) d.cell.styles.halign = 'right';
        if (d.section === 'body' && d.column.index === 6) d.cell.styles.textColor = balanceOf(list[d.row.index]) > 0 ? RED : GREEN;
      }});
    if (!list.length) doc.text('No students match these filters.', 14, doc.lastAutoTable.finalY + 8);
    pdfFooters(doc);
    doc.save('Seeyam-students-report-' + today() + '.pdf');
  });
}

function exportStudentPdf(id) {
  const s = db.students.find(x => x.id === id), nd = nextDue(s), bal = balanceOf(s), left = s.status === 'Left';
  withPdf(doc => {
    let y = pdfHeader(doc, 'Student fee report', s.id + '  |  ' + s.course, branchAddr(s.branch), branchGst(s.branch));
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.text(s.name, 14, y + 1);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MUTED);
    const info = [s.id, s.phone, s.email, (s.joined > today() ? 'Joins ' : 'Joined ') + showDate(s.joined), bName(s) ? 'Branch: ' + bName(s) : '', 'Status: ' + s.status].filter(Boolean).join('   |   ');
    doc.text(info, 14, y + 7);
    y += 12;
    if (left) { doc.text('Left on ' + showDate(s.leftDate) + ': ' + (s.leftReason || '') + ' (by ' + s.deactivatedBy + ')', 14, y); y += 6; }
    if (moveText(s)) { const t = doc.splitTextToSize(moveText(s), 180); doc.text(t, 14, y); y += t.length * 4.5 + 1.5; }
    if (Number(s.discount)) { doc.text('Discount given: ' + rs(s.discount) + (s.discountReason ? ' (' + s.discountReason + ')' : '') + '. Total fee is after the discount.', 14, y); y += 6; }
    if (s.settled) { doc.text('Account closed on ' + showDate(s.settled) + (refundedOf(s) ? '. Refunded ' + rs(refundedOf(s)) : '') + (writtenOff(s) ? '. Written off ' + rs(writtenOff(s)) : '') + '.', 14, y); y += 6; }
    doc.setTextColor(...INK);
    y = summaryBoxes(doc, y + 1, [['Total fee', rs(s.total)], ['Paid', rs(paidOf(s)), GREEN],
      [left ? 'Unpaid (recovery)' : 'Balance', rs(bal), bal > 0 ? RED : GREEN], ['Next due', nd ? showDate(nd.due) : '-']]);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.text('Installment schedule', 14, y); 
    doc.autoTable({...tableStyle, startY: y + 3,
      head: [['Term', 'Due date', 'Amount', 'Still to pay', 'Status']],
      body: termRows(s).map(t => [t.term, showDate(t.due), rs(t.amount), t.status === 'Paid' ? '-' : rs(t.remaining), t.status]),
      columnStyles: {2: {halign: 'right'}, 3: {halign: 'right'}},
      didParseCell: d => { if ([2, 3].includes(d.column.index)) d.cell.styles.halign = 'right';
        if (d.section === 'body' && d.column.index === 4) {
        const v = d.cell.raw; d.cell.styles.fontStyle = 'bold';
        d.cell.styles.textColor = v === 'Paid' ? GREEN : v === 'Overdue' ? RED : v === 'Due' || v === 'Partial' ? [152, 96, 10] : MUTED; } }});
    y = doc.lastAutoTable.finalY + 9;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(...INK); doc.text('Payment history', 14, y);
    const hist = s.payments.map(p => ({p, row: [showDate(p.date), p.receipt + (p.cancelled ? '\nCANCELLED: ' + (p.cancel_reason || '') : ''), p.mode,
                   (!p.by || p.by === 'seed' ? '-' : p.by) + (atName(s, p) ? '\n' + atName(s, p) : ''), p.cancelled ? '(' + rs(p.amount) + ')' : rs(p.amount)]}))
      .concat((s.refunds || []).map(f => ({f, row: [showDate(f.date), 'Refund' + (f.reason ? '\n' + f.reason : ''), f.mode, f.by || '-', '-' + rs(f.amount)]})));
    doc.autoTable({...tableStyle, startY: y + 3,
      head: [['Date', 'Receipt', 'Mode', 'Received by / at', 'Amount']],
      body: hist.length ? hist.map(h => h.row) : [[{content: 'No payments yet.', colSpan: 5, styles: {halign: 'center', textColor: MUTED}}]],
      foot: hist.length ? [['', '', '', 'Total paid', rs(paidOf(s))]].concat(refundedOf(s) ? [['', '', '', 'Refunded', '-' + rs(refundedOf(s))]] : []) : undefined,
      columnStyles: {4: {halign: 'right'}},
      didParseCell: d => { if (d.column.index === 4) d.cell.styles.halign = 'right';
        const h = d.section === 'body' && hist[d.row.index];
        if (h && (h.f || h.p.cancelled)) d.cell.styles.textColor = h.f ? RED : [150, 150, 150]; }});
    pdfFooters(doc, 'report', branchGst(s.branch));
    doc.save('Seeyam-' + s.id + '-' + s.name.replace(/[^A-Za-z0-9]+/g, '-') + '.pdf');
  });
}
