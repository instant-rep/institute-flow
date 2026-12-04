// Corrections: cancel a wrong receipt, give a discount, refund or settle a student who left (owner and managers).
const MODES = ['UPI', 'Cash', 'Card', 'Bank transfer'];
const canCancelPay = (s, p) => canDeactivate() && !isGuest(s) && !p.cancelled && !s.settled;
const canDiscount = s => canDeactivate() && !isGuest(s) && s.status === 'Active' && balanceOf(s) > 0;
const canRefund = s => canDeactivate() && !isGuest(s) && s.status === 'Left' && !s.settled;

// Back to wherever the change was made from: the transactions list or the profile.
function afterAdjust(id) {
  closeModal();
  if ($('txrows')) drawTx(); else showDetail(id);
}

// ---------- cancel a wrong receipt ----------
function cancelPayModal(id, receipt) {
  const s = db.students.find(x => x.id === id), p = s.payments.find(q => q.receipt === receipt);
  openModal(`<h2 id="mt">Cancel receipt ${esc(p.receipt)}?</h2>
    <div class="muted">${esc(s.name)} · ${fmt(p.amount)} · ${esc(p.mode)} · ${showDate(p.date)}</div>
    <div class="hint">The receipt stays in the records marked <b>Cancelled</b>, and its ${fmt(p.amount)} comes off the amount paid, so the balance goes back up by that much. This can't be undone. If the money was really received, record the correct payment again after this.</div>
    <div class="f"><label>Reason</label><input id="cr" placeholder="e.g. wrong amount entered, entered twice, cheque bounced"></div>
    <div class="err" id="cerr"></div>
    <div class="actions"><button onclick="receiptModal('${s.id}','${p.receipt}')">Back</button>
      <button class="primary" style="background:var(--bad);border-color:var(--bad);box-shadow:none" onclick="confirmCancelPay('${s.id}','${p.receipt}')">Cancel receipt</button></div>`);
  $('cr').focus();
}
function confirmCancelPay(id, receipt) {
  const s = db.students.find(x => x.id === id), p = s.payments.find(q => q.receipt === receipt), reason = $('cr').value.trim();
  if (reason.length < 3) { $('cerr').textContent = 'Write why this receipt is being cancelled.'; return; }
  if (LIVE) {
    liveSave(event.target, $('cerr'), () => api('/payments/' + encodeURIComponent(receipt) + '/cancel', {reason}))
      .then(() => afterAdjust(id), () => {});
    return;
  }
  Object.assign(p, {cancelled: true, cancelled_on: today(), cancelled_by: me.name, cancel_reason: reason});
  save(); afterAdjust(id);
}

// ---------- discount after enrollment ----------
function discountModal(id) {
  const s = db.students.find(x => x.id === id), bal = r2(balanceOf(s));
  openModal(`<h2 id="mt">Give ${esc(s.name)} a discount</h2>
    <div class="muted">Balance now ${fmt(bal)}. The discount comes off the unpaid installments, starting from the last one. Payments already made don't change.</div>
    ${Number(s.discount) ? `<div class="hint">Already given: ${fmt(s.discount)}${s.discountReason ? ' (' + esc(s.discountReason) + ')' : ''}.</div>` : ''}
    <div class="f"><label>Discount (₹)</label><input id="da" type="number" min="1" max="${bal}" placeholder="e.g. 2000"></div>
    <div class="f"><label>Reason</label><input id="dre" placeholder="e.g. merit, sibling, festival offer"></div>
    <div class="err" id="derr"></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="confirmDiscount('${s.id}')">Give discount</button></div>`);
  $('da').focus();
}
function confirmDiscount(id) {
  const s = db.students.find(x => x.id === id), amt = r2(Number($('da').value)), reason = $('dre').value.trim(), bal = r2(balanceOf(s));
  if (!(amt > 0)) { $('derr').textContent = 'Enter the discount amount.'; return; }
  if (amt > bal) { $('derr').textContent = 'The discount can\'t be more than the balance of ' + fmt(bal) + '.'; return; }
  if (reason.length < 2) { $('derr').textContent = 'Enter the reason for the discount.'; return; }
  if (LIVE) {
    liveSave(event.target, $('derr'), () => api('/enrollments/' + s.eid + '/discount', {amount: amt, reason}))
      .then(() => afterAdjust(id), () => {});
    return;
  }
  // Same as the server: trim the unpaid part of the installments from the last one back.
  const paid = paidOf(s); let cum = 0, cut = amt;
  const open = s.schedule.map(t => { const start = cum; cum += t.amount; return Math.max(0, Math.min(t.amount, cum - Math.max(paid, start))); });
  for (let i = s.schedule.length - 1; i >= 0 && cut > 0; i--) {
    const take = Math.min(cut, open[i]); cut = r2(cut - take); s.schedule[i].amount = r2(s.schedule[i].amount - take);
  }
  s.schedule = s.schedule.filter(t => t.amount > 0);
  s.total = r2(s.total - amt); s.discount = r2(Number(s.discount || 0) + amt);
  s.discountReason = s.discountReason ? s.discountReason + '; ' + reason : reason;
  save(); afterAdjust(id);
}

// ---------- refund or settle a student who left ----------
function refundModal(id) {
  const s = db.students.find(x => x.id === id), paid = r2(paidOf(s)), owed = r2(s.total - paid);
  openModal(`<h2 id="mt">Close ${esc(s.name)}'s account</h2>
    <div class="muted">Left on ${showDate(s.leftDate)}. Paid ${fmt(paid)}${owed > 0 ? ', unpaid ' + fmt(owed) : ''}.</div>
    <div class="hint">Enter what you are giving back, or 0 if nothing.${owed > 0 ? ' The unpaid ' + fmt(owed) + ' will be written off and no longer shown as pending recovery.' : ''} The refund is taken off ${esc(bName(s))}'s revenue. After this the student can't be reactivated; enroll them again if they come back.</div>
    <div class="bar" style="margin-top:14px">
      <div><label>Refund (₹)</label><input id="ra" type="number" min="0" max="${paid}" value="0"></div>
      <div><label>Mode</label><select id="rm">${MODES.map(m => `<option>${m}</option>`).join('')}</select></div>
      <div><label>Date</label><input id="rd" type="date" value="${today()}" max="${today()}"></div>
    </div>
    <div class="f"><label>Note (optional)</label><input id="rr" placeholder="e.g. left in the first week, 10% kept for admission"></div>
    <div class="err" id="rerr"></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="confirmRefund('${s.id}')">Close account</button></div>`);
  $('ra').select();
}
function confirmRefund(id) {
  const s = db.students.find(x => x.id === id), amt = r2(Number($('ra').value || 0)), mode = $('rm').value, d = $('rd').value, reason = $('rr').value.trim();
  const paid = r2(paidOf(s));
  if (!(amt >= 0)) { $('rerr').textContent = 'Enter the refund amount, or 0.'; return; }
  if (amt > paid) { $('rerr').textContent = 'The refund can\'t be more than the ' + fmt(paid) + ' they paid.'; return; }
  if (!d || d > today()) { $('rerr').textContent = 'Choose the refund date (not in the future).'; return; }
  if (LIVE) {
    liveSave(event.target, $('rerr'), () => api('/enrollments/' + s.eid + '/refund', {amount: amt, mode, refund_date: d, reason: reason || null}))
      .then(() => afterAdjust(id), () => {});
    return;
  }
  s.refunds = s.refunds || [];
  if (amt > 0) s.refunds.push({date: d, amount: amt, mode, reason, by: me.name, rev: branchOnDay(s, d)});
  s.settled = d; save(); afterAdjust(id);
}
