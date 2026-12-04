// Payment receipt: download, print, email.
// ---------- Payment receipt: download, print, email ----------
function inWords(n) {
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
             'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = x => x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? ' ' + a[x % 10] : '');
  const three = x => (x >= 100 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') + two(x % 100);
  const words = x => {
    if (!x) return 'Zero';
    const parts = [], cr = Math.floor(x / 1e7), lk = Math.floor(x / 1e5) % 100, th = Math.floor(x / 1e3) % 100, rest = x % 1000;
    if (cr) parts.push(words(cr) + ' Crore'); if (lk) parts.push(two(lk) + ' Lakh');
    if (th) parts.push(two(th) + ' Thousand'); if (rest) parts.push(three(rest));
    return parts.join(' ');
  };
  const rupees = Math.floor(r2(n)), paise = Math.round((r2(n) - rupees) * 100);
  return 'Rupees ' + words(rupees) + (paise ? ' and ' + two(paise) + ' Paise' : '') + ' Only';
}
function receiptData(id, receipt) {
  const s = db.students.find(x => x.id === id);
  const i = s.payments.findIndex(p => p.receipt === receipt);
  const p = s.payments[i], paidTill = r2(s.payments.slice(0, i + 1).filter(q => !q.cancelled).reduce((x, q) => x + Number(q.amount), 0));
  return {s, p, paidTill, balAfter: r2(s.total - paidTill)};
}
function buildReceipt(doc, id, receipt) {
  const {s, p, paidTill, balAfter} = receiptData(id, receipt), W = doc.internal.pageSize.getWidth(), M = 14;
  let y = pdfHeader(doc, p.cancelled ? 'Cancelled receipt' : 'Payment receipt', 'Receipt no. ' + p.receipt, atAddress(s, p), receiptGst(s, p));
  if (p.cancelled) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    const lines = doc.splitTextToSize(cancelNote(p) + ' This receipt does not count towards the fee.', W - 2 * M - 45), h = 8 + lines.length * 4;
    doc.setFillColor(253, 236, 236); doc.setDrawColor(...RED); doc.setLineWidth(0.4);
    doc.roundedRect(M, y - 2, W - 2 * M, h, 2.5, 2.5, 'FD');
    doc.setTextColor(...INK); doc.text(lines, M + 35, y + 4);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...RED); doc.text('CANCELLED', M + 5, y + 4.5);
    doc.setFont('helvetica', 'normal'); y += h + 4;
  }
  // Received from / receipt details
  doc.setFontSize(7.5); doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal');
  doc.text('Received from', M, y); doc.text('Receipt details', W / 2 + 4, y);
  doc.setTextColor(...INK); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(s.name, M, y + 6);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
  const left = ['Student ID: ' + s.id, s.phone ? 'Phone: ' + s.phone : '', s.email ? 'Email: ' + s.email : '', 'Course: ' + s.course,
                bName(s) ? 'Branch: ' + bName(s) : ''].filter(Boolean);
  left.forEach((t, k) => doc.text(doc.splitTextToSize(t, W / 2 - 20)[0], M, y + 11.5 + k * 5));
  const right = [['Receipt no.', p.receipt], ['Payment date', showDate(p.date)], ['Payment mode', p.mode], ['Paid at', atName(s, p) || '-'],
                 ['Received by', !p.by || p.by === 'seed' ? '-' : p.by]];
  right.forEach(([k, v], j) => { doc.setTextColor(...MUTED); doc.text(k, W / 2 + 4, y + 6 + j * 5.5);
    doc.setTextColor(...INK); doc.setFont('helvetica', 'bold'); doc.text(String(v), W - M, y + 6 + j * 5.5, {align: 'right'}); doc.setFont('helvetica', 'normal'); });
  y += 12 + Math.max(left.length * 5, right.length * 5.5);
  // Amount box
  doc.setFillColor(255, 244, 235); doc.setDrawColor(...BRAND_ORANGE); doc.setLineWidth(0.4);
  doc.roundedRect(M, y, W - 2 * M, 22, 2.5, 2.5, 'FD');
  doc.setFontSize(8); doc.setTextColor(...MUTED); doc.text('Amount received', M + 5, y + 7);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.setTextColor(...GREEN); doc.text(rs(p.amount), M + 5, y + 16);
  doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5); doc.setTextColor(...INK);
  doc.text(doc.splitTextToSize(inWords(p.amount), 100), W - M - 5, y + 10, {align: 'right'});
  y += 30;
  doc.setFont('helvetica', 'normal');
  doc.autoTable({...tableStyle, startY: y,
    head: [['#', 'Description', 'Amount']],
    body: [['1', 'Course fee - ' + s.course + '\n' + s.id + ' | ' + p.mode + ' payment on ' + showDate(p.date), rs(p.amount)]],
    foot: [['', 'Total received', rs(p.amount)]],
    columnStyles: {0: {cellWidth: 10}, 2: {halign: 'right', cellWidth: 40}},
    didParseCell: d => { if (d.column.index === 2) d.cell.styles.halign = 'right'; }});
  y = doc.lastAutoTable.finalY + 8;
  if (p.cancelled) { pdfFooters(doc, 'receipt', receiptGst(s, p)); return 'Seeyam-receipt-' + p.receipt + '-cancelled.pdf'; }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.text('Fee summary', M, y);
  const nd = nextDue(s);
  y = summaryBoxes(doc, y + 3, [['Total fee', rs(s.total)], ['Paid till this receipt', rs(paidTill), GREEN],
    ['Balance after this', rs(balAfter), balAfter > 0 ? RED : GREEN], ['Next due', balAfter > 0 && nd ? showDate(nd.due) : '-']]);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED);
  doc.text('Thank you for your payment. Please keep this receipt for your records.', M, y + 2);
  doc.text('This is a computer-generated receipt and does not need a signature.', M, y + 7);
  pdfFooters(doc, 'receipt', receiptGst(s, p));
  return 'Seeyam-receipt-' + p.receipt + '-' + s.name.replace(/[^A-Za-z0-9]+/g, '-') + '.pdf';
}
async function receiptPdf(id, receipt, btn) {
  const label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Preparing...'; }
  try {
    await loadPdfLib();
    const doc = new window.jspdf.jsPDF({unit: 'mm', format: 'a4'});
    const name = buildReceipt(doc, id, receipt);
    return {doc, name};
  } finally { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
}
function receiptMsg(t, ok) { const e = $('rmsg'); if (e) { e.textContent = t; e.className = ok ? 'hint ok' : 'err'; } }
async function downloadReceipt(id, receipt, btn) {
  try { const {doc, name} = await receiptPdf(id, receipt, btn); doc.save(name); }
  catch (e) { receiptMsg('Could not create the PDF. Check your internet connection and try again.'); }
}
async function printReceipt(id, receipt, btn) {
  try {
    const {doc} = await receiptPdf(id, receipt, btn);
    doc.autoPrint();
    const old = $('printframe'); if (old) old.remove();
    const f = document.createElement('iframe'); f.id = 'printframe';
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    f.src = doc.output('bloburl'); document.body.appendChild(f);
    f.onload = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { window.open(f.src); } };
  } catch (e) { receiptMsg('Could not create the PDF. Check your internet connection and try again.'); }
}
async function emailReceipt(id, receipt, btn) {
  const to = $('rto').value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) { receiptMsg('Enter a valid email address.'); return; }
  if (!LIVE) { receiptMsg('Email works in the live app, not in this demo. Use Download or Print here.'); return; }
  receiptMsg('', true);
  try {
    const {doc} = await receiptPdf(id, receipt, btn);
    btn.disabled = true; btn.textContent = 'Sending...';
    const b64 = doc.output('datauristring').split(',')[1];
    await api('/receipts/email', {receipt_no: receipt, to, pdf_base64: b64});
    receiptMsg('Receipt sent to ' + to + '.', true);
  } catch (e) { receiptMsg(e.message === 'load' ? 'Could not create the PDF. Check your internet connection.' : e.message); }
  finally { btn.disabled = false; btn.textContent = 'Send'; }
}
// WhatsApp: on phones the PDF itself is shared (pick WhatsApp, then the student).
// Where a browser can't share files, the PDF downloads and WhatsApp opens with the receipt as text.
function receiptText(s, p, balAfter) {
  const b = branchById(payAt(s, p)) || {};
  return `Dear ${s.name},\n\nWe have received ${fmt(p.amount)} (${p.mode}) on ${showDate(p.date)} towards your ${s.course} fee.`
    + `\nReceipt no.: ${p.receipt}\nBalance after this payment: ${fmt(balAfter)}\n\nThank you.\n${COMPANY.name}${b.name ? ' ' + b.name : ''}`;
}
async function whatsappReceipt(id, receipt, btn) {
  const {s, p, balAfter} = receiptData(id, receipt), text = receiptText(s, p, balAfter);
  receiptMsg('', true);
  let doc, name;
  btn.disabled = true;
  try { ({doc, name} = await receiptPdf(id, receipt)); }
  catch (e) { receiptMsg('Could not create the PDF. Check your internet connection and try again.'); return; }
  finally { btn.disabled = false; }
  const file = new File([doc.output('blob')], name, {type: 'application/pdf'});
  if (navigator.canShare && navigator.canShare({files: [file]})) {
    try { await navigator.share({files: [file], text}); return; }
    catch (e) { if (e.name === 'AbortError') return; }  // cancelled, or sharing failed: fall back below
  }
  doc.save(name);
  const ph = waPhone(s.phone);
  window.open('https://wa.me/' + ph + '?text=' + encodeURIComponent(text), '_blank', 'noopener');
  receiptMsg('The receipt PDF has downloaded. Attach it in the WhatsApp chat that opened' + (ph ? '' : ' (pick the student there)') + '.', true);
}
const cancelNote = p => 'Cancelled' + (p.cancelled_on ? ' on ' + showDate(p.cancelled_on) : '') + (p.cancelled_by ? ' by ' + p.cancelled_by : '') + (p.cancel_reason ? '. Reason: ' + p.cancel_reason + '.' : '.');
function receiptModal(id, receipt, justSaved) {
  loadPdfLib().catch(() => {});  // ready before a tap, so phones allow sharing the file
  const {s, p} = receiptData(id, receipt);
  closeModal();
  const m = document.createElement('div');
  m.className = 'overlay'; m.id = 'modal';
  m.onclick = e => { if (e.target === m) closeModal(); };
  const mailOff = LIVE && LIVE.email === false;
  m.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mt">
    ${justSaved ? '<div class="savedtick">✓ Payment saved</div>' : ''}
    <h2 id="mt">Receipt ${esc(p.receipt)}</h2>
    <div class="muted">${esc(s.name)} · ${fmt(p.amount)} · ${esc(p.mode)} · ${showDate(p.date)}</div>
    ${p.cancelled ? `<div class="hint bad" style="margin-top:14px"><b>${esc(cancelNote(p))}</b> It doesn't count towards the fee.</div>` : ''}
    <div class="rbtns">
      <button onclick="downloadReceipt('${s.id}','${p.receipt}',this)">Download PDF</button>
      <button onclick="printReceipt('${s.id}','${p.receipt}',this)">Print</button>
      ${p.cancelled ? '' : `<button class="wa" style="grid-column:1/-1" onclick="whatsappReceipt('${s.id}','${p.receipt}',this)">${WA_ICON}Send on WhatsApp</button>`}
    </div>
    ${p.cancelled ? '' : `<div class="f"><label>Email receipt to</label>
      <div style="display:flex;gap:8px"><input id="rto" type="email" placeholder="student@gmail.com" value="${esc(s.email || '')}">
      <button class="primary" ${mailOff ? 'disabled' : ''} onclick="emailReceipt('${s.id}','${p.receipt}',this)">Send</button></div>
      ${mailOff ? '<span class="help">Email isn\'t set up yet. The owner needs to add the mailbox settings in Vercel.</span>' : ''}</div>`}
    <div id="rmsg"></div>
    <div class="actions">${canCancelPay(s, p) ? `<button class="danger" style="margin-right:auto" onclick="cancelPayModal('${s.id}','${p.receipt}')">Cancel receipt</button>` : ''}<button onclick="closeModal()">Done</button></div>
  </div>`;
  document.body.appendChild(m);
  document.addEventListener('keydown', escClose);
}
