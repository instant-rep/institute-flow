// WhatsApp fee reminders: opens WhatsApp with the message written, from the user's own number.
// ---------- WhatsApp reminders ----------
// Indian numbers: 10 digits get 91 in front; 0 or +91 prefixes are handled. Anything else is left out.
function waPhone(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '0') d = d.slice(1);
  if (d.length === 10) d = '91' + d;
  return d.length >= 11 && d.length <= 15 ? d : '';
}
// What is owed now: overdue terms first, else the next term due.
function waDue(s) {
  const rows = termRows(s), od = rows.filter(t => t.status === 'Overdue');
  if (od.length) return {amt: od.reduce((x, t) => x + t.remaining, 0), date: od[0].due, overdue: true};
  const nd = rows.find(t => t.status !== 'Paid');
  return nd ? {amt: nd.remaining, date: nd.due, overdue: false} : null;
}
function waMessage(s) {
  const due = waDue(s), b = branchById(s.branch) || {}, place = COMPANY.name + (b.name ? ' ' + b.name : '');
  const when = due.overdue ? `was due on ${showDate(due.date)} and is now overdue` : `is due on ${showDate(due.date)}`;
  return `Dear ${s.name},\n\nThis is a reminder from ${place}. Your ${s.course} fee of ${fmt(r2(due.amt))} ${when}.`
    + ` Your total balance is ${fmt(r2(balanceOf(s)))}.\n\nYou can pay by UPI, cash or card at the branch.`
    + (b.phone ? ` For any questions, call ${b.phone}.` : '') + `\n\nIf you have already paid, please ignore this message. Thank you.`;
}
// Reminders sent from this browser today, so the same student isn't messaged twice.
const waToday = () => { try { const m = JSON.parse(localStorage.getItem('fee_wa_sent') || '{}'); return m.day === today() ? m.ids : []; } catch (e) { return []; } };
function waMark(id) {
  try { localStorage.setItem('fee_wa_sent', JSON.stringify({day: today(), ids: [...new Set([...waToday(), id])]})); } catch (e) {}
}
const canWa = s => s.status === 'Active' && balanceOf(s) > 0 && !!waPhone(s.phone) && !!waDue(s);
function waButton(s, small) {
  if (!canWa(s)) return '';
  const sent = waToday().includes(s.id);
  return `<button class="${small ? 'sm ' : ''}wa${sent ? ' sent' : ''}" title="${sent ? 'Reminder already sent today from this browser' : 'Open WhatsApp with a fee reminder'}"
    onclick="event.stopPropagation();sendWa('${s.id}', this)">${WA_ICON}<span>${sent ? 'Sent today' : small ? 'Remind' : 'WhatsApp reminder'}</span></button>`;
}
function sendWa(id, btn) {
  const s = db.students.find(x => x.id === id);
  window.open('https://wa.me/' + waPhone(s.phone) + '?text=' + encodeURIComponent(waMessage(s)), '_blank', 'noopener');
  waMark(id);
  if (btn) { btn.classList.add('sent'); btn.querySelector('span').textContent = 'Sent today'; }
}
const WA_ICON = '<svg class="i" viewBox="0 0 24 24"><path d="M3.5 20.5l1.3-4.2A8.5 8.5 0 1 1 8 19.4z"/><path d="M9 8.5c0 3.5 2.9 6.5 6.5 6.5l1-1.6-2-1-1 .9c-1.2-.5-2.3-1.6-2.8-2.8l.9-1-1-2z"/></svg>';
