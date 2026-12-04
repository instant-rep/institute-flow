// Payments tab.
function showPayments(sel) {
  setHead('Payments', 'Record a fee payment. It is applied to the earliest unpaid term first.', true);
  const list = visible().filter(s => s.status === 'Active' && balanceOf(s) > 0);
  if (!sel || !list.some(s => s.id === sel)) sel = list[0] && list[0].id;
  const msg = lastMsg; lastMsg = '';
  $('app').innerHTML = `
  ${msg ? `<div class="card notice">${esc(msg)}</div>` : ''}
  <div class="card"><h2>Record payment</h2>
  ${list.length ? `
    <div style="max-width:520px;margin-bottom:20px"><label>Student</label>
      <select id="ps" onchange="showPayments(this.value)">
      ${list.map(s => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)} (${s.id}${multiBranch() ? ', ' + esc(bCode(s)) : ''}), balance ${fmt(balanceOf(s))}</option>`).join('')}
      </select></div>
    <div id="pbox"></div>`
  : '<div class="empty">No active students with a balance.</div>'}
  </div>
  ${isOwner() ? '' : `<div class="card noprint"><h2>Student from another branch?</h2>
    <p class="muted" style="margin:-6px 0 14px">Find them by student ID or full phone number to take their payment here.</p>
    <div class="bar"><div><label>Student ID or phone</label><input id="fq" placeholder="e.g. STU-0012 or 98765 43210" onkeydown="if(event.key==='Enter')findOther()"></div>
      <button onclick="findOther()">Find</button></div>
    <div class="err" id="ferr"></div><div id="fres"></div></div>`}`;
  if (list.length) drawPayBox(sel);
}
async function findOther() {
  const q = $('fq').value.trim(), err = $('ferr'); err.textContent = ''; $('fres').innerHTML = '';
  const digits = q.replace(/\D/g, '');
  if (!digits) { err.textContent = 'Enter the student ID (like STU-0012) or their full phone number.'; return; }
  let found;
  if (LIVE) {
    try { found = await api('/students/lookup?q=' + encodeURIComponent(q)); } catch (e) { err.textContent = e.message; return; }
    found.forEach(x => {
      if (!db.students.some(y => y.sid === x.sid)) { x.guest = true; db.students.push(x); if (!guestIds.includes(x.sid)) guestIds.push(x.sid); }
    });
    found = found.map(x => db.students.find(y => y.sid === x.sid));
  } else {
    found = db.students.filter(s => digits.length >= 8 ? s.phone.replace(/\D/g, '').endsWith(digits.slice(-10)) : Number(s.id.slice(4)) === Number(digits));
  }
  if (!found.length) { err.textContent = 'No student found with that ID or phone number.'; return; }
  $('fres').innerHTML = `<div class="tablewrap" style="margin-top:12px"><table><tbody>${found.map(s => `
    <tr class="click" onclick="showDetail('${s.id}')"><td class="wrap">${esc(s.name)}<span class="sub">${s.id} · ${esc(bName(s))} branch · ${esc(s.course)}</span></td>
      <td class="n ${balanceOf(s) > 0 ? 'neg' : 'pos'}">${fmt(balanceOf(s))}</td>
      <td class="n"><button class="sm primary" onclick="event.stopPropagation();showDetail('${s.id}')">Open</button></td></tr>`).join('')}</tbody></table></div>`;
}
function drawPayBox(id) {
  const s = db.students.find(x => x.id === id), rows = termRows(s), nd = nextDue(s);
  $('pbox').innerHTML = `
  <div class="metrics">
    <div class="metric m-blue"><small>Total fee</small><b>${fmt(s.total)}</b></div>
    <div class="metric m-green"><small>Paid so far</small><b class="pos">${fmt(paidOf(s))}</b></div>
    <div class="metric m-red"><small>Balance</small><b class="neg">${fmt(balanceOf(s))}</b></div>
    <div class="metric m-gold"><small>Next term</small><b>${nd ? 'Term ' + nd.term : '-'}</b></div>
  </div>
  <div class="tablewrap" style="margin-bottom:22px"><table>
    <thead><tr><th>Term</th><th>Due date</th><th class="n hm">Amount</th><th class="n">Still to pay</th><th>Status</th></tr></thead><tbody>
    ${rows.map(t => `<tr><td>${t.term}</td><td>${showDate(t.due)}</td><td class="n hm">${fmt(t.amount)}</td>
      <td class="n">${t.status === 'Paid' ? '-' : fmt(t.remaining)}</td><td><span class="tag ${t.status}">${t.status}</span></td></tr>`).join('')}
    </tbody></table></div>
  <div class="bar">
    <div><label>Amount (₹)</label><input id="amt" type="number" min="1" value="${r2(nd ? nd.remaining : balanceOf(s))}"></div>
    <div><label>Mode</label><select id="mode"><option>UPI</option><option>Cash</option><option>Card</option><option>Bank transfer</option></select></div>
    <div><label>Payment date</label><input id="pdate" type="date" value="${today()}"></div>
    ${payAtField(s)}
    <button class="primary" onclick="savePayment('${s.id}')">Save payment</button>
  </div>
  <div class="err" id="err"></div>`;
}
function savePayment(id) {
  const s = db.students.find(x => x.id === id), amt = Number($('amt').value), date = $('pdate').value;
  if (!(amt > 0)) { $('err').textContent = 'Enter an amount greater than 0.'; return; }
  if (amt > balanceOf(s)) { $('err').textContent = 'Amount is more than the balance of ' + fmt(balanceOf(s)) + '.'; return; }
  if (!date) { $('err').textContent = 'Choose a payment date.'; return; }
  if (LIVE) {
    liveSave(event.target, $('err'), () => api('/payments', {enrollment_id: s.eid, amount: amt, mode: $('mode').value, paid_date: date, paid_at_branch_id: payAtValue()}))
      .then(r => { const n = db.students.find(x => x.id === id);
        lastMsg = 'Payment of ' + fmt(amt) + ' saved for ' + s.name + '. Receipt ' + r.receipt_no + '. Balance now ' + fmt(balanceOf(n)) + '.';
        showPayments(id); receiptModal(id, r.receipt_no, true); }, () => {});
    return;
  }
  pay(s, amt, $('mode').value, date, me.name, payAtValue()); save();
  const rno = s.payments[s.payments.length - 1].receipt;
  lastMsg = 'Payment of ' + fmt(amt) + ' saved for ' + s.name + '. Receipt ' + rno + '. Balance now ' + fmt(balanceOf(s)) + '.';
  showPayments(id); receiptModal(id, rno, true);
}
