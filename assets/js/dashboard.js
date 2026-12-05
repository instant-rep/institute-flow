// Dashboard tab.
function showDashboard() {
  setHead('Dashboard', (curBranchName() ? curBranchName() + ' · ' : '') + 'Fee collection overview · ' + new Date().toLocaleDateString('en-GB', {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'}), true);
  const mine = visible(), act = mine.filter(s => s.status === 'Active'), left = mine.filter(s => s.status === 'Left');
  const fee = act.reduce((x, s) => x + s.total, 0), got = act.reduce((x, s) => x + paidOf(s), 0), out = fee - got;
  const rate = fee ? Math.round(got * 100 / fee) : 0;
  const recover = left.reduce((x, s) => x + balanceOf(s), 0);

  const overdue = [], soon = [];
  act.forEach(s => {
    const rows = termRows(s), od = rows.filter(t => t.status === 'Overdue'), du = rows.filter(t => t.status === 'Due');
    if (od.length) overdue.push({s, amt: od.reduce((x, t) => x + t.remaining, 0), since: od[0].due});
    if (du.length) soon.push({s, amt: du[0].remaining, due: du[0].due});
  });
  overdue.sort((a, b) => b.amt - a.amt); soon.sort((a, b) => a.due < b.due ? -1 : 1);

  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i);
    const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    months.push({key, label: MONTHS[d.getMonth()], sum: 0});
  }
  mine.forEach(s => moneyIn(s).forEach(p => { const m = months.find(x => x.key === p.date.slice(0, 7)); if (m) m.sum += Number(p.amount); }));
  const max = Math.max(1, ...months.map(m => m.sum));

  const courses = {};
  act.forEach(s => { const c = courses[s.course] = courses[s.course] || {n: 0, fee: 0, got: 0}; c.n++; c.fee += s.total; c.got += paidOf(s); });

  $('app').innerHTML = `
  <div class="metrics">
    <div class="metric m-blue"><small>Active students</small><b>${act.length}</b></div>
    <div class="metric m-green"><small>Collected</small><b class="pos">${fmt(got)}</b></div>
    <div class="metric m-red"><small>Outstanding</small><b class="neg">${fmt(out)}</b></div>
    <div class="metric m-gold"><small>Collection rate</small><b>${rate}%</b></div>
  </div>
  ${branchCompare()}
  ${enquiryDueCard()}
  <div class="two" style="margin-bottom:18px">
    <div class="card"><h2>Collections, last 6 months</h2>
      <div class="chart">${months.map(m => `<div><em>${m.sum ? fmt(m.sum) : ''}</em><span style="height:${Math.round(m.sum * 100 / max)}%"></span>${m.label}</div>`).join('')}</div></div>
    <div class="card"><h2>Course-wise collection</h2><div class="tablewrap"><table>
      <thead><tr><th>Course</th><th class="n">Students</th><th>Collected</th></tr></thead><tbody>
      ${Object.entries(courses).map(([k, c]) => `<tr><td>${esc(k)}</td><td class="n">${c.n}</td>
        <td class="wrap"><div class="prog"><i style="width:${Math.round(c.got * 100 / c.fee)}%"></i></div><span class="muted">${fmt(c.got)} of ${fmt(c.fee)}</span></td></tr>`).join('')
        || '<tr><td colspan="3" class="empty">No active students.</td></tr>'}
      </tbody></table></div></div>
  </div>
  <div class="two" style="margin-bottom:18px">
    <div class="card"><h2>Overdue payments</h2><div class="tablewrap"><table>
      <thead><tr><th>Student</th><th>Overdue since</th><th class="n">Amount</th><th class="n noprint"></th></tr></thead><tbody>
      ${overdue.map(o => `<tr class="click" onclick="showDetail('${o.s.id}')"><td class="wrap">${esc(o.s.name)}<span class="sub">${esc(o.s.course)}</span></td>
        <td>${showDate(o.since)}</td><td class="n neg">${fmt(o.amt)}</td><td class="n noprint">${waButton(o.s, true)}</td></tr>`).join('')
        || '<tr><td colspan="4" class="empty">No overdue payments.</td></tr>'}
      </tbody></table></div></div>
    <div class="card"><h2>Due in the next 15 days</h2><div class="tablewrap"><table>
      <thead><tr><th>Student</th><th>Due date</th><th class="n">Amount</th><th class="n noprint"></th></tr></thead><tbody>
      ${soon.map(o => `<tr class="click" onclick="showDetail('${o.s.id}')"><td class="wrap">${esc(o.s.name)}<span class="sub">${esc(o.s.course)}</span></td>
        <td>${showDate(o.due)}</td><td class="n">${fmt(o.amt)}</td><td class="n noprint">${waButton(o.s, true)}</td></tr>`).join('')
        || '<tr><td colspan="4" class="empty">Nothing due in the next 15 days.</td></tr>'}
      </tbody></table></div></div>
  </div>
  <div class="card"><span class="muted">Students who left: <b>${left.length}</b> &nbsp;·&nbsp; Unpaid by them (pending recovery): <b>${fmt(recover)}</b></span></div>`;
}
