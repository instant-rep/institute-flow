// Student profile, deactivate, reactivate and branch transfer.
function showDetail(id) {
  const s = db.students.find(x => x.id === id), bal = balanceOf(s), nd = nextDue(s), rows = termRows(s);
  const left = s.status === 'Left';
  setHead('Student report', s.id + ' · ' + s.course);
  $('app').innerHTML = `
  <div class="card">
    <div class="head">
      <div style="display:flex;align-items:center;gap:14px">
        <div class="avatar" style="background:var(--brand);color:#fff;width:48px;height:48px;font-size:18px">${esc(s.name[0].toUpperCase())}</div>
        <div><div style="font-size:19px;font-weight:650">${esc(s.name)} <span class="tag ${s.status}" style="vertical-align:2px">${s.status}</span></div>
          <div class="muted">${esc(s.phone)}${s.email ? ' · ' + esc(s.email) : ''} · ${s.joined > today() ? 'Joins' : 'Joined'} ${showDate(s.joined)}${bName(s) ? ' · ' + esc(bName(s)) + ' branch' : ''}</div>
          ${left ? `<div class="muted">Left on ${showDate(s.leftDate)}: ${esc(s.leftReason)} (by ${esc(s.deactivatedBy)})</div>` : ''}
          ${moveText(s) ? `<div class="muted">${esc(moveText(s))}</div>` : ''}
          ${batchText(s) ? `<div class="muted">${esc(batchText(s))}</div>` : ''}
          ${s.settled ? `<div class="muted">Account closed on ${showDate(s.settled)}${refundedOf(s) ? ': refunded ' + fmt(refundedOf(s)) : ''}${writtenOff(s) ? (refundedOf(s) ? ', ' : ': ') + fmt(writtenOff(s)) + ' written off' : ''}.</div>` : ''}</div>
      </div>
      <div class="noprint" style="display:flex;gap:8px;flex-wrap:wrap">
        <button onclick="go(tab)">Back</button>
        <button id="pdfbtn" onclick="exportStudentPdf('${s.id}')">Download PDF</button>
        ${waButton(s)}
        ${canDiscount(s) ? `<button onclick="discountModal('${s.id}')">Give discount</button>` : ''}
        ${canRefund(s) ? `<button onclick="refundModal('${s.id}')">Refund / close account</button>` : ''}
        ${canPickBatch(s) ? `<button onclick="batchPick('${s.id}')">${s.batch ? 'Change batch' : 'Add to batch'}</button>` : ''}
        ${canDeactivate() && !isGuest(s) && !left && moveTargets(s).length ? `<button onclick="transferModal('${s.id}')">Transfer branch</button>` : ''}
        ${canDeactivate() && !isGuest(s) ? (left ? (refundedOf(s) ? '' : `<button onclick="reactivate('${s.id}')">Reactivate</button>`)
                                  : `<button class="danger" onclick="deactivate('${s.id}')">Deactivate</button>`) : ''}
      </div>
    </div>
  </div>
  <div class="metrics">
    <div class="metric m-blue"><small>Total fee</small><b>${fmt(s.total)}</b>${Number(s.discount) ? `<span class="sub" title="${esc(s.discountReason || '')}">after ${fmt(s.discount)} discount${s.discountReason ? ': ' + esc(s.discountReason) : ''}</span>` : ''}</div>
    <div class="metric m-green"><small>Paid</small><b class="pos">${fmt(paidOf(s))}</b></div>
    <div class="metric m-red"><small>${s.settled ? 'Balance (account closed)' : left ? 'Unpaid (pending recovery)' : 'Balance'}</small><b class="${bal > 0 ? 'neg' : 'pos'}">${fmt(bal)}</b></div>
    <div class="metric m-gold"><small>Next due</small><b>${nd ? showDate(nd.due) : '-'}</b></div>
  </div>
  <div class="two" style="margin-bottom:18px">
    <div class="card"><h2>Installment schedule</h2><div class="tablewrap"><table>
      <thead><tr><th>Term</th><th>Due date</th><th class="n">Amount</th><th>Status</th></tr></thead><tbody>
      ${rows.map(t => `<tr><td>${t.term}</td><td>${showDate(t.due)}</td><td class="n">${fmt(t.amount)}</td>
        <td><span class="tag ${t.status}">${t.status}</span></td></tr>`).join('')}
      </tbody></table></div></div>
    <div class="card"><h2>Payment history</h2><div class="tablewrap"><table>
      <thead><tr><th>Date</th><th>Receipt</th><th class="hm">Mode</th>${multiBranch() || isGuest(s) ? '<th class="hm">Paid at</th>' : ''}<th class="n">Amount</th><th class="noprint"></th></tr></thead><tbody>
      ${s.payments.map(p => `<tr${p.cancelled ? ` class="void" title="${esc(cancelNote(p))}"` : ''}><td>${showDate(p.date)}</td><td>${p.receipt}${p.cancelled ? '<span class="sub neg">Cancelled</span>' : ''}</td><td class="hm">${p.mode}</td>${multiBranch() || isGuest(s) ? `<td class="hm">${esc(atName(s, p))}</td>` : ''}<td class="n amt">${fmt(p.amount)}</td>
        <td class="n noprint"><button class="sm" onclick="receiptModal('${s.id}','${p.receipt}')">Receipt</button></td></tr>`).join('')}
      ${(s.refunds || []).map(f => `<tr title="${esc(f.reason || '')}"><td>${showDate(f.date)}</td><td><b class="neg">Refund</b></td><td class="hm">${esc(f.mode)}</td>${multiBranch() || isGuest(s) ? '<td class="hm"></td>' : ''}<td class="n neg">-${fmt(f.amount)}</td><td class="noprint"></td></tr>`).join('')}
      ${s.payments.length || (s.refunds || []).length ? '' : '<tr><td colspan="6" class="empty">No payments yet.</td></tr>'}
      </tbody></table></div></div>
  </div>
  ${left || bal <= 0 ? '' : `
  <div class="card noprint"><h2>Record payment</h2>
    ${isGuest(s) ? `<div class="hint" style="margin:-4px 0 14px">${esc(s.name)} studies at <b>${esc(bName(s))}</b>. You can take their payment here; it counts towards ${esc(bName(s))}'s revenue and your branch's receipt book.</div>` : ''}
    <div class="bar">
      <div><label>Amount (₹)</label><input id="amt" type="number" min="1" value="${r2(nd ? nd.remaining : bal)}"></div>
      <div><label>Mode</label><select id="mode"><option>UPI</option><option>Cash</option><option>Card</option><option>Bank transfer</option></select></div>
      <div><label>Payment date</label><input id="pdate" type="date" value="${today()}"></div>
      ${payAtField(s)}
      <button class="primary" onclick="addPayment('${s.id}')">Save payment</button>
    </div><div class="err" id="err"></div></div>`}`;
}
function addPayment(id) {
  const s = db.students.find(x => x.id === id), amt = Number($('amt').value), date = $('pdate').value;
  if (!(amt > 0)) { $('err').textContent = 'Enter an amount greater than 0.'; return; }
  if (amt > balanceOf(s)) { $('err').textContent = 'Amount is more than the balance of ' + fmt(balanceOf(s)) + '.'; return; }
  if (!date) { $('err').textContent = 'Choose a payment date.'; return; }
  if (LIVE) {
    liveSave(event.target, $('err'), () => api('/payments', {enrollment_id: s.eid, amount: amt, mode: $('mode').value, paid_date: date, paid_at_branch_id: payAtValue()}))
      .then(r => { showDetail(id); receiptModal(id, r.receipt_no, true); }, () => {});
    return;
  }
  pay(s, amt, $('mode').value, date, me.name, payAtValue()); save(); showDetail(id);
  receiptModal(id, s.payments[s.payments.length - 1].receipt, true);
}
// Deactivate asks for a reason in an in-page form, so it works from the Students tab and the profile page.
function afterStatusChange(id) {
  if (tab === 'students' && $('srows')) drawStudents(); else showDetail(id);
}
function transferModal(id) {
  const s = db.students.find(x => x.id === id), list = moveTargets(s);
  openModal(`<h2 id="mt">Move ${esc(s.name)} to another branch</h2>
    <div class="muted">Now at ${esc(bName(s))}. The balance and installments move with them. Payments made before the move date keep counting for ${esc(bName(s))}, and their receipts don't change.</div>
    <div class="f"><label>New branch</label><select id="tb">${list.map(b => `<option value="${b.id}">${esc(b.name)} (${esc(b.code)})</option>`).join('')}</select></div>
    <div class="f"><label>Moved on</label><input id="td" type="date" value="${today()}" max="${today()}" min="${(s.moves || []).length ? s.moves[s.moves.length - 1].on : s.joined}"></div>
    <div class="f"><label>Reason (optional)</label><input id="tr" placeholder="e.g. moved house, batch timing"></div>
    <div class="err" id="terr"></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button><button class="primary" onclick="confirmTransfer('${s.id}')">Move student</button></div>`);
}
function confirmTransfer(id) {
  const s = db.students.find(x => x.id === id), to = Number($('tb').value), d = $('td').value, reason = $('tr').value.trim(), err = $('terr');
  const floor = (s.moves || []).length ? s.moves[s.moves.length - 1].on : s.joined;
  if (!d) { err.textContent = 'Choose the date of the move.'; return; }
  if (d > today()) { err.textContent = 'The move date can\'t be in the future.'; return; }
  if (d < floor) { err.textContent = 'The move date can\'t be before ' + showDate(floor) + '.'; return; }
  const after = () => {
    closeModal();
    const still = db.students.find(x => x.id === id);
    if (still && !isGuest(still)) showDetail(id);
    else { lastMsg = ''; tab = 'students'; render(); }
  };
  if (LIVE) {
    liveSave(event.target, err, () => api('/students/' + s.sid + '/transfer', {to_branch_id: to, moved_on: d, reason: reason || null}))
      .then(after, () => {});
    return;
  }
  s.moves = s.moves || [];
  s.moves.push({from: s.branch, to, on: d, reason, by: me.name});
  s.payments.forEach(p => { if (p.date > d && (p.rev || s.branch) === s.branch) p.rev = to; else if (!p.rev) p.rev = s.branch; });
  s.branch = to; save(); after();
}
function deactivate(id) {
  if (!canDeactivate()) return;
  const s = db.students.find(x => x.id === id), bal = balanceOf(s);
  closeModal();
  const m = document.createElement('div');
  m.className = 'overlay'; m.id = 'modal';
  m.onclick = e => { if (e.target === m) closeModal(); };
  m.innerHTML = `
  <div class="modal" role="dialog" aria-modal="true" aria-labelledby="mt">
    <h2 id="mt">Deactivate ${esc(s.name)}?</h2>
    <div class="muted">${s.id} · ${esc(s.course)}. Their record and payment history are kept, and you can reactivate them later.</div>
    ${bal > 0 ? `<div class="hint" style="margin-top:14px">Unpaid balance of <b class="neg">${fmt(bal)}</b> will be shown as pending recovery.</div>` : ''}
    <div class="f"><label>Reason</label><select id="dr">
      <option>Discontinued the course</option><option>Relocated</option><option>Fee issues</option>
      <option>Joined another institute</option><option>Course completed</option><option value="">Other</option></select></div>
    <div class="f"><label>Note (optional)</label><textarea id="dn" placeholder="Anything to remember about this student"></textarea></div>
    <div class="f"><label>Left on</label><input id="dd" type="date" value="${today()}" max="${today()}"></div>
    <div class="err" id="derr"></div>
    <div class="actions"><button onclick="closeModal()">Cancel</button>
      <button class="primary" style="background:var(--bad);border-color:var(--bad);box-shadow:none" onclick="confirmDeactivate('${s.id}')">Deactivate</button></div>
  </div>`;
  document.body.appendChild(m);
  document.addEventListener('keydown', escClose);
  $('dr').focus();
}
function escClose(e) { if (e.key === 'Escape') closeModal(); }
function closeModal() { const m = $('modal'); if (m) m.remove(); document.removeEventListener('keydown', escClose); }
function confirmDeactivate(id) {
  const s = db.students.find(x => x.id === id), r = $('dr').value, note = $('dn').value.trim(), d = $('dd').value;
  if (!r && !note) { $('derr').textContent = 'Write a short note for the reason.'; return; }
  if (!d) { $('derr').textContent = 'Choose the date the student left.'; return; }
  const reason = [r, note].filter(Boolean).join(': ');
  if (LIVE) {
    liveSave(event.target, $('derr'), () => api('/students/' + s.sid + '/deactivate', {reason, left_on: d}))
      .then(() => { closeModal(); afterStatusChange(id); }, () => {});
    return;
  }
  s.status = 'Left'; s.leftDate = d; s.leftReason = reason; s.deactivatedBy = me.name;
  save(); closeModal(); afterStatusChange(id);
}
function reactivate(id) {
  if (!canDeactivate()) return;
  const s = db.students.find(x => x.id === id);
  if (LIVE) {
    liveSave(event.target, null, () => api('/students/' + s.sid + '/reactivate', {}))
      .then(() => afterStatusChange(id), e => alert(e.message));
    return;
  }
  if (refundedOf(s)) { alert('This student was refunded when they left. Enroll them again as a new admission instead.'); return; }
  s.status = 'Active'; s.leftDate = null; s.leftReason = null; s.deactivatedBy = null; s.settled = null; save(); afterStatusChange(id);
}
