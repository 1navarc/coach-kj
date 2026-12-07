// Coach backend: Who paid, Schedule, Customers, Settings.
import { getApi, isDemo } from './data.js';
import {
  esc, barHTML, ICON, lessonById, todayStr, addDays, dowOf, weekStart, fmtDate, fmtTime, money, firstName, initials,
  smsHref, linkUrl, copyText, toast, venmoHandle, DOW, DOW_LONG, fmtStamp, eventText, withBalances, hoursUntil, blockTimes, endTime,
  REASONS, REASON_LABEL, categoryOf, reasonText, feePctOf, feeOf, noticeOf, fmtNotice, policyFor, weatherText, monthRange, monthStart, addMonths, monthBill, billLines, billText, venmoHref,
  priceFor, policyOf, feePctAt, policyText, chargeOf, daysInMonth, DEMO_QS, demoBanner
} from './common.js';

const app = document.getElementById('app');
const sheetRoot = document.getElementById('sheet');
const st = {
  phase: 'loading', user: null, tab: 'paid', week: weekStart(todayStr()), day: todayStr(), filter: 'all', search: '',
  marking: null, stats: { month: monthStart(todayStr()), all: false, data: null, key: '' }, schedView: savedView(), schedMonth: monthStart(todayStr()), monthBookings: [], bill: { month: monthStart(todayStr()), data: null, open: {}, marking: null }, settings: null, customers: [], bookings: [], unpaid: [], slots: [], links: {}, packages: [], draft: null, dirty: false, err: ''
};
let api;
const subs = {};
const METHOD = { venmo: 'Venmo', cash: 'Cash', check: 'Check', package: 'Package' };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const creditsOf = c => Math.max(0, Number(((c && st.links[c.token]) || {}).credits) || 0);
// Account credit in dollars (+ lowers their bill, − is an extra charge). Kept on their link so they can see it too.
const moneyOf = c => Number(((c && st.links[c.token]) || {}).moneyCredit) || 0;
const priceOf = (c, minutes) => priceFor(c.rate, minutes);
const HOURS = Array.from({ length: 15 }, (_, i) => `${String(i + 6).padStart(2, '0')}:00`);

init();

async function init() {
  try { api = await getApi(); } catch (e) { console.error(e); st.phase = 'error'; return render(); }
  api.onAuth(async user => {
    st.user = user;
    stopData();
    if (!user) { st.phase = 'signin'; return render(); }
    try {
      const role = await api.ownerStatus(user);
      st.phase = role === 'coach' ? 'ready' : role === 'unclaimed' ? 'claim' : 'denied';
      if (st.phase === 'ready') startData();
    } catch (e) { console.error(e); st.phase = 'error'; }
    render();
  });
}

// ---------- data ----------
function fail(e) { console.error(e); st.err = 'Lost connection to the database. Pull down to refresh.'; render(); }
function startData() {
  subs.settings = api.watchSettings(s => {
    st.settings = s;
    if (!st.dirty) st.draft = draftFrom(s);
    render();
  }, fail);
  subs.customers = api.watchCustomers(c => { st.customers = c; render(); }, fail);
  subs.unpaid = api.watchUnpaid(b => { st.unpaid = b; render(); }, fail);
  subs.links = api.watchLinks(l => { st.links = Object.fromEntries(l.map(x => [x.id, x])); render(); }, fail);
  // Bring any older bookings into the 15-minute schedule (runs quietly, once per visit).
  api.syncDays().catch(e => console.error('sync', e));
  subWeek();
}
// Day or Month view on Schedule, remembered on this device (if the browser allows).
function savedView() { try { return localStorage.getItem('kj-sched-view') === 'month' ? 'month' : 'day'; } catch { return 'day'; } }
function subMonth() {
  if (subs.month) subs.month();
  const [from, to] = monthRange(st.schedMonth);
  subs.month = api.watchBookings(from, to, b => { st.monthBookings = b; render(); }, fail);
}
function subWeek() {
  ['bookings', 'slots', 'packages'].forEach(k => { if (subs[k]) subs[k](); });
  const from = st.week, to = addDays(st.week, 6);
  subs.bookings = api.watchBookings(from, to, b => { st.bookings = b; render(); }, fail);
  subs.slots = api.watchSlots(from, to, s => { st.slots = s; render(); }, fail);
  subs.packages = api.watchPackages(from, to, p => { st.packages = p; render(); }, fail);
}
function stopData() { Object.values(subs).forEach(fn => { try { fn && fn(); } catch { /* ignore */ } }); Object.keys(subs).forEach(k => delete subs[k]); }

function draftFrom(s) {
  return {
    venmoHandle: s.venmoHandle ? '@' + venmoHandle(s.venmoHandle) : '', checkName: s.checkName || '', location: s.location || '',
    hoursText: s.hoursText || '', coachPhone: s.coachPhone || '', bio: s.bio || '', baseRate: String(s.baseRate || 100),
    cancelPolicy: policyOf(s).map(r => ({ hours: String(r.hours), pct: String(r.pct) })),
    weatherPolicy: policyFor(s, 'weather').map(r => ({ hours: String(r.hours), pct: String(r.pct) })),
    thankYou: s.thankYou !== false, thankYouText: s.thankYouText || '',
    availability: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [String(d), (s.availability[String(d)] || []).slice().sort()])),
    lessonTypes: s.lessonTypes.map(l => ({ ...l }))
  };
}

const byDateTime = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);
const custById = () => Object.fromEntries(st.customers.map(c => [c.id, c]));
const nameOf = (b, map) => (map[b.customerId] && map[b.customerId].name) || b.name || 'Customer';

// ---------- shared pieces ----------
function weekNav() {
  const label = `${fmtDate(st.week, 'md')} – ${fmtDate(addDays(st.week, 6), 'md')}`;
  const isThis = st.week === weekStart(todayStr());
  return `<div class="weeknav">
    <button class="navbtn" data-act="week" data-n="-1" aria-label="Previous week">${ICON.back}</button>
    <span class="wk">${esc(label)}${isThis ? '<br><span class="small muted">This week</span>' : ''}</span>
    <button class="navbtn" data-act="week" data-n="1" aria-label="Next week">${ICON.next}</button>
  </div>${isThis ? '' : '<button class="link-btn" data-act="thisWeek">Jump to this week</button>'}`;
}
function payTag(b) {
  if (b.cancelled && b.status !== 'paid' && b.paidMethod !== 'package') return `<span class="tag tag-owed">${ICON.clock}Late cancel · ${esc(feePctOf(b))}%</span>`;
  if (b.status === 'paid' && b.paidMethod === 'package') return `<span class="tag tag-gold">${ICON.check}Package lesson</span>`;
  if (b.status === 'paid') return `<span class="tag tag-paid">${ICON.check}Paid ${esc(fmtDate(b.paidOn || b.date))} · ${esc(METHOD[b.paidMethod] || 'Paid')}</span>`;
  const t = b.method === 'cash' ? 'Cash at lesson' : b.method === 'check' ? 'Check at lesson' : b.method === 'bill' ? 'On monthly bill' : 'Not paid';
  return `<span class="tag tag-owed">${ICON.clock}${t}</span>`;
}

// ---------- Who paid ----------
function payRow(b, map) {
  const c = map[b.customerId];
  const line = `${b.lessonName || 'Lesson'} · ${fmtDate(b.date)} · ${fmtTime(b.time)} · ${b.cancelled ? `late cancel ${feePctOf(b)}%: ${money(chargeOf(b))}` : money(b.rate)}`;
  let actions = '';
  if (b.status === 'paid' && b.paidMethod === 'package') {
    actions = `<span class="small muted">Prepaid with a package${c ? ` · ${esc(plural(creditsOf(c), 'lesson'))} left` : ''}</span>`;
  } else if (b.status === 'paid') {
    actions = `<div class="row between"><span class="small muted">${b.paidAt ? `Marked paid ${esc(fmtStamp(b.paidAt))}` : b.paidMethod === 'venmo' ? 'Check Venmo shows it' : 'Recorded'}</span>
      <button class="btn btn-line btn-sm btn-auto" data-act="unpay" data-id="${esc(b.id)}">Undo</button></div>`;
  } else if (st.marking === b.id) {
    actions = `<div class="picker"><span class="small" style="font-weight:600">Paid how? (dated today, ${esc(fmtDate(todayStr()))})</span>
      <div class="grid3">${['venmo', 'cash', 'check'].map(m => `<button class="btn btn-line btn-sm" style="color:var(--blue);border-color:var(--blue)" data-act="paid" data-m="${m}" data-id="${esc(b.id)}">${METHOD[m]}</button>`).join('')}</div>
      <button class="link-btn" data-act="cancelMark">Cancel</button></div>`;
  } else {
    const remind = c && c.phone
      ? `<a class="btn btn-line btn-sm" href="${esc(smsHref(c.phone, `Hi ${firstName(c.name)}! Friendly reminder from Coach KJ: ${money(b.rate)} for your ${fmtDate(b.date, 'md')} lesson.${st.settings.venmoHandle ? ` Venmo @${venmoHandle(st.settings.venmoHandle)},` : ''} cash or check all work. Thank you!`))}">Text reminder</a>`
      : `<button class="btn btn-line btn-sm" disabled title="Add their mobile number in Customers">No phone saved</button>`;
    actions = `<div class="grid2"><button class="btn btn-navy btn-sm" data-act="mark" data-id="${esc(b.id)}">Mark paid</button>${remind}</div>`;
  }
  return `<article class="item"><div class="stack-sm"><div class="item-top"><span class="name">${esc(nameOf(b, map))}</span>${payTag(b)}</div>
    <span class="small muted">${esc(line)}</span></div>${actions}</article>`;
}
function paidTab() {
  const map = custById();
  const billable = b => !(b.cancelled && !feePctOf(b)); // a free cancel isn't owed or collected
  const wk = st.bookings.filter(billable).sort(byDateTime);
  const paid = wk.filter(b => b.status === 'paid'), owed = wk.filter(b => b.status !== 'paid');
  const sum = a => Math.round(a.reduce((t, b) => t + chargeOf(b), 0) * 100) / 100;
  const shown = st.filter === 'all' ? wk : st.filter === 'paid' ? paid : owed;
  const older = st.unpaid.filter(b => b.date < st.week && billable(b)).sort(byDateTime);
  const pkgs = st.packages.slice().sort((a, b) => String(a.paidOn).localeCompare(String(b.paidOn)));
  const cashPaid = paid.filter(b => b.paidMethod !== 'package');
  const collected = sum(cashPaid) + pkgs.reduce((t, p) => t + (Number(p.amount) || 0), 0);
  const pkgRows = st.filter === 'owed' ? '' : pkgs.map(p => `<article class="item pkg"><div class="stack-sm"><div class="item-top"><span class="name">${esc(p.name || 'Customer')}</span>
      <span class="tag tag-paid">${ICON.check}Paid ${esc(fmtDate(p.paidOn))} · ${esc(METHOD[p.method] || '')}</span></div>
      <span class="small muted">${esc(Number(p.size) || 0)}-lesson package · ${esc(money(p.amount))}</span></div>
      <div class="row between"><span class="small muted">${p.createdAt ? `Added ${esc(fmtStamp(p.createdAt))}` : 'Lessons added to their balance'}</span>
      <button class="btn btn-line btn-sm btn-auto" data-act="rmPkg" data-pid="${esc(p.id)}">Undo</button></div></article>`).join('');
  const seg = [['all', 'All'], ['paid', 'Paid'], ['owed', 'Unpaid']].map(([k, l]) => `<button aria-pressed="${st.filter === k}" data-act="filter" data-f="${k}">${l}</button>`).join('');
  return `<main class="main">
  <h1 class="title">Who paid</h1>
  ${weekNav()}
  <div class="tiles">
    <div class="tile paid"><span class="small" style="font-weight:600">Collected</span><b>${money(collected)}</b><span class="small">${plural(cashPaid.length, 'lesson')}${pkgs.length ? ` + ${plural(pkgs.length, 'package')}` : ' paid'}</span></div>
    <div class="tile owed"><span class="small" style="font-weight:600">Still owed</span><b>${money(sum(owed))}</b><span class="small">${owed.length} unpaid</span></div>
  </div>
  <div class="seg" role="group" aria-label="Filter lessons">${seg}</div>
  ${pkgRows ? `<h2 class="label">Packages sold</h2><div class="list">${pkgRows}</div><h2 class="label">Lessons</h2>` : ''}
  <div class="list">${shown.length ? shown.map(b => payRow(b, map)).join('') : `<p class="empty">${wk.length ? 'Nothing here for this filter.' : 'No lessons booked this week yet.'}</p>`}</div>
  ${older.length ? `<h2 class="label" style="margin-top:6px">Still owed from earlier weeks</h2><div class="list">${older.map(b => payRow(b, map)).join('')}</div>` : ''}
  <button class="btn btn-line" data-act="activity">${ICON.clock}Activity log: everything, time-stamped</button>
</main>`;
}

// ---------- Schedule ----------
const viewSeg = () => `<div class="seg two" role="group" aria-label="Schedule view">${[['day', 'Day'], ['month', 'Month']].map(([k, l]) =>
  `<button aria-pressed="${st.schedView === k}" data-act="schedView" data-v="${k}">${l}</button>`).join('')}</div>`;

function monthView() {
  const s = st.settings, map = custById(), today = todayStr(), m = st.schedMonth;
  if (!subs.month || st.monthFor !== m) { st.monthFor = m; subMonth(); }
  const n = daysInMonth(m), first = dowOf(m);
  const live = st.monthBookings.filter(b => !b.cancelled && b.date >= m && b.date <= addDays(m, n - 1));
  let cells = '';
  for (let i = 0; i < first; i++) cells += '<div class="mday empty" aria-hidden="true"></div>';
  for (let d = 1; d <= n; d++) {
    const ds = addDays(m, d - 1), list = live.filter(b => b.date === ds).sort(byDateTime);
    const teaches = (s.availability[String(dowOf(ds))] || []).length && !s.blockedDays.includes(ds);
    const items = list.slice(0, 4).map(b => `<span class="mitem">${esc(fmtTime(b.time).replace(':00', '').replace(' ', '').toLowerCase())} ${esc(firstName(nameOf(b, map)))}</span>`).join('')
      + (list.length > 4 ? `<span class="mitem muted">+${list.length - 4} more</span>` : '');
    cells += `<button class="mday${ds === today ? ' today' : ''}${ds < today ? ' past' : ''}${s.blockedDays.includes(ds) ? ' blocked' : ''}${teaches ? '' : ' off'}" data-act="openDay" data-d="${ds}"
      aria-label="${esc(fmtDate(ds, 'long'))}, ${plural(list.length, 'lesson')}"><span class="mnum">${d}</span>
      ${list.length ? `<span class="mcount">${list.length}</span><span class="mlist">${items}</span>` : ''}</button>`;
  }
  const isThis = m === monthStart(today);
  return `<main class="main">
  <div class="row between"><h1 class="title">Schedule</h1><button class="btn btn-ball btn-sm btn-auto" data-act="add">${ICON.plus}Add lesson</button></div>
  ${viewSeg()}
  <div class="weeknav"><button class="navbtn" data-act="schedMonth" data-n="-1" aria-label="Previous month">${ICON.back}</button>
    <span class="wk">${esc(fmtDate(m, 'month'))}${isThis ? '<br><span class="small muted">This month</span>' : ''}</span>
    <button class="navbtn" data-act="schedMonth" data-n="1" aria-label="Next month">${ICON.next}</button></div>
  <p class="small muted">${esc(plural(live.length, 'lesson'))} this month · tap a day to see it hour by hour.</p>
  <div class="mgrid">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => `<span class="mdow">${x}</span>`).join('')}${cells}</div>
</main>`;
}

function schedTab() {
  if (st.schedView === 'month') return monthView();
  const s = st.settings, map = custById(), today = todayStr();
  const days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(st.week, i));
  if (!days.includes(st.day)) st.day = days.includes(today) ? today : days[0];
  const strip = days.map(d => {
    const n = st.bookings.filter(b => b.date === d && !b.cancelled).length;
    return `<button aria-pressed="${d === st.day}" data-act="day" data-d="${d}" aria-label="${esc(fmtDate(d, 'long'))}, ${n} lesson${n === 1 ? '' : 's'}">
      <span class="wd">${DOW[dowOf(d)]}</span><span class="wn">${Number(d.slice(8))}</span><span class="wc" aria-hidden="true">${'•'.repeat(Math.min(n, 4))}</span></button>`;
  }).join('');
  const dayB = st.bookings.filter(b => b.date === st.day && !b.cancelled).sort(byDateTime);
  const blocked = new Set(st.slots.filter(x => x.date === st.day && x.blocked).map(x => x.time));
  const busy = new Set(dayB.flatMap(b => blockTimes(b.time, b.minutes)));
  const dayBlocked = s.blockedDays.includes(st.day);
  const avail = (s.availability[String(dowOf(st.day))] || []).map(h => h.slice(0, 2) + ':00');
  const timesAll = [...new Set([...avail, ...dayB.map(b => b.time), ...[...blocked].filter(t => t.endsWith(':00'))])].sort();
  const rows = timesAll.map(t => {
    const bs = dayB.filter(b => b.time === t);
    let body, label = t;
    if (bs.length) {
      body = bs.map(b => `<div class="booked"><div class="stack-sm"><span class="who">${esc(nameOf(b, map))}</span>
        <span class="what">${esc(fmtTime(b.time))}–${esc(fmtTime(endTime(b.time, b.minutes)))} · ${esc(b.lessonName || 'Lesson')} · ${esc(money(b.rate))}${b.createdBy === 'customer' ? ' · booked online' : ''}</span>
        ${b.createdAt ? `<span class="what" style="font-size:12px">Booked ${esc(fmtStamp(b.createdAt))}${b.movedAt ? ` · moved ${esc(fmtStamp(b.movedAt))}` : ''}</span>` : ''}</div>
        <div class="row between">${payTag(b)}<button class="btn btn-line btn-sm btn-auto" data-act="cancelBk" data-id="${esc(b.id)}">Cancel</button></div>
        ${takenRow(b, map)}</div>`).join('')
        + `<button class="link-btn" style="align-self:flex-start;padding:4px 0" data-act="add" data-t="${t}">+ Add another player</button>`;
    } else if (blocked.has(t)) {
      body = `<div class="row" style="gap:8px"><span class="blockedrow">Blocked off</span><button class="mini" data-act="unblock" data-t="${t}">Unblock</button></div>`;
    } else if (dayBlocked) {
      body = `<span class="blockedrow">Day blocked</span>`;
    } else {
      const quarters = blockTimes(t, 60);
      const free = quarters.filter(q => !busy.has(q) && !blocked.has(q));
      if (!free.length) return '';
      if (free.length === 4) {
        body = `<div class="row" style="gap:8px"><button class="open" data-act="add" data-t="${t}">${ICON.plus}Open — add</button>
          <button class="mini" data-act="block" data-t="${t}" aria-label="Block ${esc(fmtTime(t))}">Block</button></div>`;
      } else {
        // Part of this hour is taken by a lesson: show the open stretch, e.g. 10:30–11:00.
        const start = free[0], i = quarters.indexOf(start);
        let j = i; while (j + 1 < 4 && free.includes(quarters[j + 1])) j++;
        const end = endTime(quarters[j], 15);
        label = start;
        body = `<button class="open" data-act="add" data-t="${start}">${ICON.plus}Open ${esc(fmtTime(start))}–${esc(fmtTime(end))} — add</button>`;
      }
    }
    return `<div class="ag-row"><span class="ag-time">${esc(fmtTime(label))}</span><div class="ag-body">${body}</div></div>`;
  }).join('');
  const n = dayB.length;
  return `<main class="main">
  <div class="row between"><h1 class="title">Schedule</h1><button class="btn btn-ball btn-sm btn-auto" data-act="add">${ICON.plus}Add lesson</button></div>
  ${viewSeg()}
  <button class="btn btn-navy" data-act="reminders">${ICON.msg}Text tomorrow's reminders</button>
  ${weekNav()}
  <div class="week">${strip}</div>
  <div class="row between"><p class="h3">${esc(fmtDate(st.day))}${st.day === today ? ' (today)' : ''} · ${n} lesson${n === 1 ? '' : 's'}</p>
    <div class="row" style="gap:6px">${n ? `<button class="mini" data-act="rainOut">Rain out</button>` : ''}
    <button class="mini" data-act="${dayBlocked ? 'unblockDay' : 'blockDay'}">${dayBlocked ? 'Unblock day' : 'Block day'}</button></div></div>
  ${dayBlocked ? '<p class="error" style="background:var(--soft);color:var(--muted)">This day is blocked off. Customers can’t book it.</p>' : ''}
  <div class="agenda">${rows || `<p class="empty">No lesson hours set for ${DOW_LONG[dowOf(st.day)]}s. Add hours in Settings, or tap Add lesson.</p>`}</div>
  <p class="center small muted">Customers' online bookings show up here on their own.</p>
</main>`;
}

// ---------- Bills (one bill per customer per month) ----------
const moneyTag = c => !moneyOf(c) ? '' : moneyOf(c) > 0
  ? `<span class="tag tag-paid">${esc(money(moneyOf(c)))} credit</span>` : `<span class="tag tag-owed">${esc(money(-moneyOf(c)))} extra charge</span>`;
async function loadBills() {
  const b = st.bill, month = b.month;
  if (b.loading === month) return;
  b.loading = month;
  try {
    const [from, to] = monthRange(month);
    const [bookings, events] = await Promise.all([api.getBookings(from, to), api.getHistoryRange(from, to)]);
    const ids = new Set(bookings.map(x => x.id));
    if (b.month === month) b.data = { month, bookings, cancels: events.filter(e => e.type === 'cancelled' && !ids.has(e.bookingId)) };
  } catch (e) { console.error(e); toast('Couldn’t load bills. Check your connection.'); }
  b.loading = null;
  render();
}
function billRows() {
  const d = st.bill.data;
  return st.customers.slice().sort((a, b) => a.name.localeCompare(b.name)).map(c => ({
    c, bill: monthBill(d.bookings.filter(x => x.customerId === c.id), d.cancels.filter(e => e.customerId === c.id), moneyOf(c))
  })).filter(r => r.bill.items.length || r.bill.cancels.length || r.bill.credit);
}
function billsTab() {
  const b = st.bill, label = fmtDate(b.month, 'month'), monthName = label.split(' ')[0];
  const nav = `<div class="weeknav"><button class="navbtn" data-act="billMonth" data-n="-1" aria-label="Previous month">${ICON.back}</button>
    <span class="wk">${esc(label)}${b.month === monthStart(todayStr()) ? '<br><span class="small muted">This month</span>' : ''}</span>
    <button class="navbtn" data-act="billMonth" data-n="1" aria-label="Next month">${ICON.next}</button></div>`;
  if (!b.data || b.data.month !== b.month) { loadBills(); return `<main class="main"><h1 class="title">Bills</h1>${nav}<p class="loading">Loading bills…</p></main>`; }
  const rows = billRows();
  const tot = k => rows.reduce((t, r) => t + r.bill[k], 0);
  const handle = venmoHandle(st.settings.venmoHandle);
  const cards = rows.map(({ c, bill }) => {
    const open = b.open[c.id];
    const status = bill.due ? `<span class="tag tag-owed">Owes ${esc(money(bill.due))}</span>`
      : `<span class="tag tag-paid">${ICON.check}${bill.unpaid > 0 ? 'Covered by credit' : bill.billed ? 'Paid in full' : 'Nothing due'}</span>`;
    const n = bill.items.filter(l => !l.cancelled).length, nc = bill.cancels.length + bill.lateCancels.length + bill.freeCancels.length;
    const summary = `${plural(n, 'lesson')} · ${money(bill.billed)} billed${bill.paid ? ` · ${money(bill.paid)} paid` : ''}${nc ? ` · ${nc} cancelled` : ''}`;
    const text = billText(firstName(c.name), monthName, bill, { venmo: bill.due && handle ? venmoHref(handle, bill.due, `Coach KJ – ${label} lessons`) : '', link: c.token ? linkUrl(c.token) : '' });
    const marking = b.marking === c.id ? `<div class="picker"><span class="small" style="font-weight:600">Mark ${esc(monthName)} paid · ${esc(money(bill.due))}${bill.creditUsed > 0 ? ` (uses ${esc(money(bill.creditUsed))} credit)` : ''}. Paid how?</span>
      <div class="grid3">${['venmo', 'cash', 'check'].map(m => `<button class="btn btn-line btn-sm" style="color:var(--blue);border-color:var(--blue)" data-act="payMonth" data-m="${m}" data-cid="${esc(c.id)}">${METHOD[m]}</button>`).join('')}</div>
      <button class="link-btn" data-act="billCancelMark">Cancel</button></div>` : '';
    return `<article class="item"><div class="item-top"><span class="name">${esc(c.name)}</span>${status}</div>
      <span class="small muted">${esc(summary)}</span>${moneyTag(c) ? `<span>${moneyTag(c)}</span>` : ''}
      ${open ? `<ul class="billlist">${billLines(bill).map(t => `<li>${esc(t)}</li>`).join('')}</ul>
        ${bill.cancels.map(x => `<span class="small muted">${esc(fmtDate(x.date, 'md'))} cancelled ${esc(fmtStamp(x.at))} · ${x.by === 'customer' ? `by ${esc(x.name || 'customer')}` : 'by you'}</span>`).join('')}
        ${bill.lateCancels.concat(bill.freeCancels).map(l => `<span class="small muted">${esc(fmtDate(l.date, 'md'))} ${feePctOf(l) ? 'late cancel' : 'cancelled'} ${esc(fmtStamp(l.cancelledAt))} · ${l.cancelledBy === 'customer' ? `by ${esc(l.name || 'customer')}` : 'by you'} · ${esc(fmtNotice(noticeOf(l)))} notice</span>`).join('')}` : ''}
      ${marking || `<div class="grid2">
        ${c.phone ? `<a class="btn btn-navy btn-sm" href="${esc(smsHref(c.phone, text))}">${ICON.msg}Text bill</a>` : `<button class="btn btn-line btn-sm" disabled>No phone saved</button>`}
        ${bill.unpaidLessons.length || bill.credit < 0 ? `<button class="btn btn-line btn-sm" data-act="billMark" data-cid="${esc(c.id)}">Mark ${esc(monthName)} paid</button>` : `<button class="btn btn-line btn-sm" data-act="copyBill" data-cid="${esc(c.id)}">${ICON.copy}Copy bill</button>`}
      </div>`}
      <div class="row between"><button class="link-btn" style="padding:4px 0" data-act="billOpen" data-cid="${esc(c.id)}">${open ? 'Hide details' : 'Show details'}</button>
        <button class="link-btn" style="padding:4px 0" data-act="adjust" data-cid="${esc(c.id)}">Adjust: credit or charge</button></div>
    </article>`;
  }).join('');
  return `<main class="main">
  <h1 class="title">Bills</h1>
  ${nav}
  <div class="tiles">
    <div class="tile paid"><span class="small" style="font-weight:600">Paid</span><b>${money(tot('paid'))}</b><span class="small">of ${money(tot('billed'))} billed</span></div>
    <div class="tile owed"><span class="small" style="font-weight:600">Still due</span><b>${money(tot('due'))}</b><span class="small">${rows.filter(r => r.bill.due).length} to collect</span></div>
  </div>
  <div class="list">${cards || '<p class="empty">No lessons this month yet.</p>'}</div>
  <p class="center small muted">One bill per customer for the month. Cancelled lessons aren't charged and show with their reason. Tap Text bill to send it.</p>
</main>`;
}

function cancelSheet(bk, others) {
  const name = nameOf(bk, custById()), pkg = bk.paidMethod === 'package', paidMoney = bk.status === 'paid' && !pkg;
  const hoursLeft = hoursUntil(bk.date, bk.time);
  // The fee depends on the reason: weather has its own rules.
  const pctFor = cat => feePctAt(policyFor(st.settings, cat), hoursLeft);
  const feeFor = cat => chargeOf({ ...bk, cancelled: true, feePercent: pctFor(cat) });
  const when = hoursLeft > 0 ? `${hoursLeft < 1 ? 'less than an hour' : plural(Math.floor(hoursLeft), 'hour')} before` : 'after it started';
  const feeLabel = cat => `Charge the late-cancel fee: ${pctFor(cat)}%${pkg ? ' (uses their package lesson)' : ` · ${money(feeFor(cat))}`}`;
  openSheet(`<h2 class="h2">Cancel ${esc(firstName(name))}'s lesson?</h2>
    <p class="muted">${esc(fmtDate(bk.date))} · ${esc(fmtTime(bk.time))}. The time opens back up${pkg ? ' and their package lesson goes back to them' : ''}.</p>
    <fieldset class="field" style="border:0;padding:0;margin:0"><legend style="font-size:14px;font-weight:600;margin-bottom:8px">Reason</legend>
      <div class="chips">${REASONS.map(([k, r]) => `<label class="chip"><input type="radio" name="reason" value="${k}" class="sr">${esc(r)}</label>`).join('')}</div></fieldset>
    <div class="field" data-notefield hidden><label for="x-note">What happened? (optional)</label><input id="x-note" name="note" maxlength="100" autocomplete="off"></div>
    <label class="checkrow" data-feerow ${pctFor('') ? '' : 'hidden'}><input type="checkbox" name="fee"><span><b data-feelabel>${esc(feeLabel(''))}</b><br>
      <span class="small muted">Cancelling ${esc(when)}. ${esc(policyText(policyOf(st.settings)))} ${esc(weatherText(st.settings))}</span></span></label>
    ${paidMoney ? `<label class="checkrow"><input type="checkbox" name="credit" checked><span>They already paid ${esc(money(bk.rate))}. Credit <span data-credit>${esc(money(bk.rate))}</span> to their account (it comes off their next bill).</span></label>` : ''}
    <p class="small muted">It shows on their bill with this reason and today’s date and time.</p>
    <p class="error" data-err hidden></p>
    <button type="submit" class="btn btn-red">Cancel lesson</button>
    <button type="button" class="link-btn" data-act="closeSheet">Keep it</button>`, async form => {
    const picked = form.querySelector('[name=reason]:checked');
    if (!picked) { const e = form.querySelector('[data-err]'); e.textContent = 'Pick a reason.'; e.hidden = false; form.querySelector('[type=submit]').disabled = false; return; }
    const cat = picked.value, pct = pctFor(cat), charge = !!(pct && form.fee.checked);
    const credit = paidMoney && form.credit && form.credit.checked ? Math.round(((Number(bk.rate) || 0) - (charge ? feeFor(cat) : 0)) * 100) / 100 : 0;
    await api.cancelBooking(bk, others, { category: cat, note: cat === 'other' ? form.note.value.trim() : '', credit, pct: charge ? pct : 0 });
    closeSheet(); st.bill.data = null; toast(charge ? `Cancelled · ${pct}% late-cancel fee on their bill.` : 'Lesson cancelled.');
  }, (form, e) => {
    // Weather uses the weather rules (free by default); other reasons start with the fee ticked (you can untick it).
    const picked = form.querySelector('[name=reason]:checked'), cat = picked ? picked.value : '';
    if (e.target.name === 'reason') {
      const pct = pctFor(cat);
      form.querySelector('[data-feerow]').hidden = !pct;
      form.querySelector('[data-feelabel]').textContent = feeLabel(cat);
      form.fee.checked = !!pct && cat !== 'weather';
      form.querySelector('[data-notefield]').hidden = cat !== 'other';
    }
    const out = form.querySelector('[data-credit]');
    if (out) out.textContent = money((Number(bk.rate) || 0) - (pctFor(cat) && form.fee.checked ? feeFor(cat) : 0));
  });
}

async function rainOut() {
  const dayB = st.bookings.filter(b => b.date === st.day && !b.cancelled).sort(byDateTime), map = custById();
  if (!dayB.length || !(await ask(`Rain out ${fmtDate(st.day)}? This cancels all ${plural(dayB.length, 'lesson')} with the reason "Weather". No one is charged, and anyone who already paid gets it credited.`, 'Cancel for rain', true))) return;
  for (const b of dayB) {
    const paidMoney = b.status === 'paid' && b.paidMethod !== 'package';
    await api.cancelBooking(b, [], { category: 'weather', credit: paidMoney ? Number(b.rate) || 0 : 0 });
  }
  st.bill.data = null;
  const rows = dayB.map(b => {
    const c = map[b.customerId], first = firstName((c && c.name) || b.name || '');
    const body = `Hi ${first}! Rain cancellation: your tennis lesson with Coach KJ on ${fmtDate(b.date)} at ${fmtTime(b.time)} is cancelled. No charge${b.status === 'paid' && b.paidMethod !== 'package' ? ', and it’s credited to your account' : b.paidMethod === 'package' ? ', and your package lesson is back' : ''}.${c && c.token ? ` Book a new time: ${linkUrl(c.token)}` : ''}`;
    return `<div class="item"><div class="item-top"><span class="name">${esc((c && c.name) || b.name || 'Customer')}</span><span class="small muted">${esc(fmtTime(b.time))}</span></div>
      ${c && c.phone ? `<a class="btn btn-navy btn-sm remind" href="${esc(smsHref(c.phone, body))}" data-remind="1">${ICON.msg}Text ${esc(first)}</a>` : '<button type="button" class="btn btn-line btn-sm" disabled>No phone saved</button>'}</div>`;
  }).join('');
  openSheet(`<h2 class="h2">Rained out</h2><p class="muted">${esc(plural(dayB.length, 'lesson'))} on ${esc(fmtDate(st.day))} cancelled. Let everyone know. Each button opens Messages with the text written.</p>
    <div class="list">${rows}</div><button type="submit" class="btn btn-line">Done</button>`, async () => closeSheet());
}

function adjustSheet(c) {
  openSheet(`<h2 class="h2">Adjust ${esc(firstName(c.name))}'s bill</h2>
    <p class="muted">Account now: ${moneyOf(c) ? (moneyOf(c) > 0 ? `${esc(money(moneyOf(c)))} credit` : `${esc(money(-moneyOf(c)))} extra charge`) : 'nothing'}.</p>
    <div class="grid2">
      <div class="field"><label for="j-kind">Type</label><select id="j-kind" name="kind"><option value="1">Credit (lowers bill)</option><option value="-1">Extra charge</option></select></div>
      <div class="field"><label for="j-amt">Amount ($)</label><input id="j-amt" name="amount" inputmode="decimal" required placeholder="75"></div>
    </div>
    <div class="field"><label for="j-why">Reason</label><input id="j-why" name="reason" required autocomplete="off" placeholder="e.g. Rain Dec 16, already paid"></div>
    <p class="error" data-err hidden></p>
    <button type="submit" class="btn btn-ball">Save adjustment</button>
    <button type="button" class="link-btn" data-act="closeSheet">Cancel</button>`, async form => {
    const amt = Number(String(form.amount.value).replace(/[$,\s]/g, '')), why = form.reason.value.trim();
    const err = form.querySelector('[data-err]');
    if (!(amt > 0) || !why) { err.textContent = !(amt > 0) ? 'Enter an amount, like 75.' : 'Add a reason.'; err.hidden = false; form.querySelector('[type=submit]').disabled = false; return; }
    await api.adjustCredit(c, Number(form.kind.value) * amt, why);
    closeSheet(); st.bill.data = null; toast('Adjustment saved.');
  });
}

// "Taken" button on a lesson (today or earlier). With thank-you texts on, the button also opens Messages with the note written.
function takenRow(b, map) {
  if (b.taken) return `<div class="row between"><span class="tag tag-paid">${ICON.check}Taken${b.takenAt ? ' · ' + esc(fmtStamp(b.takenAt)) : ''}</span>
    <button class="link-btn" style="padding:4px 0" data-act="untake" data-id="${esc(b.id)}">Undo</button></div>`;
  if (b.date > todayStr()) return '';
  const c = map[b.customerId], s = st.settings;
  const thanks = s.thankYou !== false && c && c.phone && s.thankYouText
    ? smsHref(c.phone, s.thankYouText.replace(/\{first\}/g, firstName(c.name))) : '';
  return thanks
    ? `<a class="btn btn-navy btn-sm" href="${esc(thanks)}" data-act="taken" data-id="${esc(b.id)}">${ICON.check}Taken · text thanks</a>`
    : `<button class="btn btn-navy btn-sm" data-act="taken" data-id="${esc(b.id)}">${ICON.check}Mark taken</button>`;
}

// ---------- Stats (worked out on this page from the coach's own lessons and activity log) ----------
async function loadStats() {
  const S = st.stats, key = S.all ? 'all' : S.month;
  if (S.loading === key) return;
  S.loading = key;
  try {
    const [from, to] = S.all ? ['2000-01-01', '2100-12-31'] : monthRange(S.month);
    const [bookings, events] = await Promise.all([api.getBookings(from, to), api.getHistoryRange(from, to)]);
    const ids = new Set(bookings.map(b => b.id));
    if ((S.all ? 'all' : S.month) === key) S.data = { key, bookings, oldCancels: events.filter(e => e.type === 'cancelled' && e.bookingId && !ids.has(e.bookingId)) };
  } catch (e) { console.error(e); toast('Couldn’t load stats. Check your connection.'); }
  S.loading = null;
  render();
}
// One record per lesson booked in the period, cancelled or not. Older cancels that only live in the log are included.
function statRecords() {
  const d = st.stats.data;
  const fromBookings = d.bookings.map(b => ({
    customerId: b.customerId, name: b.name, rate: Number(b.rate) || 0, cancelled: !!b.cancelled, taken: !!b.taken,
    fee: b.cancelled ? feeOf(b) : 0, category: b.cancelled ? categoryOf(b) : null, notice: b.cancelled ? noticeOf(b) : null
  }));
  const fromLog = d.oldCancels.map(e => ({
    customerId: e.customerId, name: e.name, rate: Number(e.rate) || 0, cancelled: true, taken: false,
    fee: 0, category: categoryOf(e), notice: noticeOf(e)
  }));
  return fromBookings.concat(fromLog);
}
const sumOf = (a, f) => Math.round(a.reduce((t, x) => t + f(x), 0) * 100) / 100;
const avgOf = a => { const v = a.filter(x => x != null && !isNaN(x)); return v.length ? v.reduce((t, x) => t + x, 0) / v.length : null; };
const pctOf = (n, d) => d ? Math.round(n / d * 100) : 0;
function topReason(list) {
  const counts = {}; list.forEach(r => { counts[r.category] = (counts[r.category] || 0) + 1; });
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best ? REASON_LABEL[best[0]] : '–';
}
function statsTab() {
  const S = st.stats, key = S.all ? 'all' : S.month;
  const label = S.all ? 'All time' : fmtDate(S.month, 'month');
  const nav = `<div class="row" style="gap:8px;flex-wrap:wrap">
    <div class="weeknav grow" style="min-width:260px"><button class="navbtn" data-act="statsMonth" data-n="-1" aria-label="Previous month" ${S.all ? 'disabled style="opacity:.35"' : ''}>${ICON.back}</button>
      <span class="wk">${esc(label)}${!S.all && S.month === monthStart(todayStr()) ? '<br><span class="small muted">This month</span>' : ''}</span>
      <button class="navbtn" data-act="statsMonth" data-n="1" aria-label="Next month" ${S.all ? 'disabled style="opacity:.35"' : ''}>${ICON.next}</button></div>
    <button class="chip" aria-pressed="${S.all}" data-act="statsAll">All time</button></div>`;
  if (!S.data || S.data.key !== key) { loadStats(); return `<main class="main"><h1 class="title">Stats</h1>${nav}<p class="loading">Working out your stats…</p></main>`; }
  const recs = statRecords(), canc = recs.filter(r => r.cancelled), taken = recs.filter(r => r.taken);
  if (!recs.length) return `<main class="main"><h1 class="title">Stats</h1>${nav}<p class="empty">No lessons ${S.all ? 'yet' : 'in ' + esc(label)}. Stats show up once lessons are booked.</p></main>`;
  const lost = sumOf(canc, r => r.rate - r.fee), fees = sumOf(canc, r => r.fee), notice = avgOf(canc.map(r => r.notice));
  const tiles = `<div class="stat-tiles">
    <div class="stat"><span class="small">Booked</span><b>${recs.length}</b><span class="small muted">${esc(money(sumOf(recs, r => r.rate)))}</span></div>
    <div class="stat"><span class="small">Taken</span><b>${taken.length}</b><span class="small muted">${esc(money(sumOf(taken, r => r.rate)))}</span></div>
    <div class="stat"><span class="small">Cancelled</span><b>${canc.length}</b><span class="small muted">${pctOf(canc.length, recs.length)}% of booked · ${esc(money(lost))} lost</span></div>
    <div class="stat"><span class="small">Late-cancel fees</span><b>${esc(money(fees))}</b><span class="small muted">charged</span></div>
    <div class="stat"><span class="small">Average notice</span><b>${esc(canc.length ? fmtNotice(notice) : '–')}</b><span class="small muted">before cancelling</span></div>
  </div>`;
  const reasons = REASONS.map(([k, l]) => { const n = canc.filter(r => r.category === k).length; return { l, n }; });
  const bars = canc.length ? `<ul class="bars">${reasons.map(r => `<li><span class="bar-l">${esc(r.l)}</span><span class="sbar"><span style="width:${pctOf(r.n, canc.length)}%"></span></span><span class="bar-n">${r.n} · ${pctOf(r.n, canc.length)}%</span></li>`).join('')}</ul>`
    : '<p class="empty">No cancellations. Nice!</p>';
  const buckets = [['Under 2 hrs', h => h < 2], ['2–24 hrs', h => h >= 2 && h < 24], ['1–3 days', h => h >= 24 && h < 72], ['3+ days', h => h >= 72]]
    .map(([l, f]) => ({ l, n: canc.filter(r => r.notice != null && f(r.notice)).length }));
  const noticeBox = canc.length ? `<div class="buckets">${buckets.map(b => `<div class="bucket"><b>${b.n}</b><span class="small muted">${esc(b.l)}</span></div>`).join('')}</div>`
    : '<p class="empty">No cancellations to measure.</p>';
  // Who cancels most
  const map = custById(), people = {};
  recs.forEach(r => { const p = people[r.customerId] = people[r.customerId] || { id: r.customerId, name: (map[r.customerId] && map[r.customerId].name) || r.name || 'Customer', gone: !map[r.customerId], recs: [] }; p.recs.push(r); });
  const rows = Object.values(people).map(p => {
    const c = p.recs.filter(r => r.cancelled);
    return { ...p, booked: p.recs.length, cancelled: c.length, pct: pctOf(c.length, p.recs.length), notice: avgOf(c.map(r => r.notice)), reason: topReason(c) };
  }).sort((a, b) => b.cancelled - a.cancelled || b.pct - a.pct || a.name.localeCompare(b.name));
  const table = `<div class="tablewrap"><table class="stats-table"><thead><tr><th>Customer</th><th>Booked</th><th>Cancelled</th><th>Cancel %</th><th>Avg notice</th><th>Top reason</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${r.gone ? `${esc(r.name)} <span class="small muted">(deleted)</span>` : `<button class="link-btn" style="padding:0" data-act="editCust" data-id="${esc(r.id)}">${esc(r.name)}</button>`}</td>
      <td>${r.booked}</td><td>${r.cancelled}</td><td>${r.pct}%</td><td>${esc(r.cancelled ? fmtNotice(r.notice) : '–')}</td><td>${esc(r.cancelled ? r.reason : '–')}</td></tr>`).join('')}
    </tbody></table></div>`;
  return `<main class="main">
  <h1 class="title">Stats</h1>
  ${nav}
  ${tiles}
  <section class="card"><h2 class="h3">Cancellations by reason</h2>${bars}</section>
  <section class="card"><h2 class="h3">Notice given</h2>${noticeBox}</section>
  <section class="card"><h2 class="h3">Who cancels most</h2>${rows.some(r => r.cancelled) ? '' : '<p class="small muted">No one cancelled in this period.</p>'}${table}</section>
  <p class="center small muted">Booked counts every lesson scheduled in the period, including ones later cancelled. Lost = price of cancelled lessons minus any late-cancel fee.</p>
</main>`;
}

// ---------- Customers ----------
function custTab() {
  const q = st.search.trim().toLowerCase();
  const list = st.customers.filter(c => !q || c.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  const rows = list.map(c => {
    const l = lessonById(st.settings, c.lessonTypeId);
    const body = `Hi ${firstName(c.name)}! Here's your booking link for Coach KJ Tennis Pro: ${linkUrl(c.token)} Pick a time and pay right from your phone.`;
    return `<article class="item"><div class="cust"><span class="avatar" aria-hidden="true">${esc(initials(c.name))}</span>
      <div class="grow stack-sm"><span class="name">${esc(c.name)}</span><span class="small muted">${esc(l.name)}${c.phone ? ' · ' + esc(c.phone) : ''}</span>
        ${creditsOf(c) || moneyOf(c) ? `<span class="row" style="gap:6px;flex-wrap:wrap">${creditsOf(c) ? `<span class="tag tag-gold">${esc(plural(creditsOf(c), 'package lesson'))} left</span>` : ''}${moneyTag(c)}</span>` : ''}</div>
      <div class="rate"><b>${esc(money(c.rate))}</b><span>per hour</span></div></div>
      <div class="custbtns"><a class="btn btn-navy btn-sm" href="${esc(smsHref(c.phone, body))}">${ICON.msg}Text link</a>
      <button class="btn btn-line btn-sm" data-act="copyLink" data-id="${esc(c.id)}">${ICON.copy}Copy</button>
      <button class="btn btn-line btn-sm" data-act="editCust" data-id="${esc(c.id)}">Edit</button></div></article>`;
  }).join('');
  return `<main class="main">
  <div class="row between"><h1 class="title">Customers</h1><button class="btn btn-ball btn-sm btn-auto" data-act="newCust">${ICON.plus}Add</button></div>
  <p class="muted">Each person gets their own link with their rate built in.</p>
  ${st.customers.length > 4 ? `<div class="field"><label class="sr" for="cust-search">Search customers</label><input id="cust-search" type="search" placeholder="Search by name" value="${esc(st.search)}" data-in="search"></div>` : ''}
  <div class="list">${rows || (st.customers.length ? '<p class="empty">No one matches that search.</p>' : '<p class="empty">No customers yet. Tap Add to set up your first player and their rate.</p>')}</div>
</main>`;
}

// ---------- Settings ----------
function setTab() {
  const d = st.draft;
  const f = (key, label, extra = '', hint = '') => `<div class="field"><label for="set-${key}">${label}</label>
    <input id="set-${key}" value="${esc(d[key])}" data-bind="${key}" ${extra}>${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
  const avail = [1, 2, 3, 4, 5, 6, 0].map(day => `<div class="stack-sm" style="gap:6px"><span class="small" style="font-weight:700">${DOW_LONG[day]}</span>
    <div class="hours">${HOURS.map(h => { const on = d.availability[String(day)].includes(h); const lab = fmtTime(h).replace(':00', '').replace(' ', '').toLowerCase();
      return `<button class="chip" aria-pressed="${on}" data-act="hour" data-day="${day}" data-h="${h}" aria-label="${DOW_LONG[day]} ${fmtTime(h)}">${lab}</button>`; }).join('')}</div></div>`).join('');
  const types = d.lessonTypes.map((l, i) => `<div class="row" style="gap:8px;align-items:flex-end">
    <div class="field grow"><label for="lt-n-${i}">Lesson</label><input id="lt-n-${i}" value="${esc(l.name)}" data-lt="${i}" data-k="name"></div>
    <div class="field" style="width:88px"><label for="lt-m-${i}">Minutes</label><input id="lt-m-${i}" inputmode="numeric" value="${esc(l.minutes)}" data-lt="${i}" data-k="minutes"></div>
    <button class="mini" data-act="rmType" data-i="${i}" aria-label="Remove ${esc(l.name)}" ${d.lessonTypes.length < 2 ? 'disabled' : ''}>✕</button></div>`).join('');
  return `<main class="main">
  <h1 class="title">Settings</h1>
  <section class="card">
    <h2 class="h3">Payments and contact</h2>
    ${f('venmoHandle', 'Your Venmo', 'autocapitalize="off" autocomplete="off" placeholder="@your-venmo"')}
    ${f('checkName', 'Checks payable to', 'placeholder="Your name"')}
    ${f('coachPhone', 'Your mobile', 'type="tel" placeholder="(808) 555-0123"', 'For the "Text KJ" buttons customers see')}
    ${f('location', 'Court location', 'placeholder="Court name and address"')}
    ${f('hoursText', 'Hours (shown to customers)', 'placeholder="Mon–Sat, 7–11 AM and 3–7 PM"')}
    <div class="field"><label for="set-bio">About you (next to your photo)</label>
      <textarea id="set-bio" data-bind="bio" rows="3" placeholder="A line or two about your lessons">${esc(d.bio)}</textarea></div>
  </section>
  <section class="card">
    <div class="stack-sm"><h2 class="h3">When customers can book</h2><p class="small muted">Tap the hours you teach each day. Customers can start a lesson every 15 minutes inside these hours, as long as it ends in time.</p></div>
    ${avail}
  </section>
  <section class="card">
    <div class="stack-sm"><h2 class="h3">Rates</h2><p class="small muted">Prices follow lesson length: 45 min is ¾ of the hourly rate, 2 hours is double. New customers start at this rate; you can change anyone's rate in Customers.</p></div>
    <div class="field" style="max-width:220px"><label for="set-baseRate">Base rate per hour ($)</label><input id="set-baseRate" data-bind="baseRate" inputmode="decimal" value="${esc(d.baseRate)}"></div>
  </section>
  <section class="card">
    <div class="stack-sm"><h2 class="h3">Cancellation policy</h2><p class="small muted">Cancelling (or moving) earlier than every rule is free. Customers see this before they cancel, and the charge goes on their bill. When you cancel, you choose whether to charge it.</p></div>
    ${policyRows(d, 'cancelPolicy')}
    <p class="small" style="font-weight:600">${esc(policyText(policyOf({ cancelPolicy: d.cancelPolicy })))}</p>
  </section>
  <section class="card">
    <div class="stack-sm"><h2 class="h3">Weather cancellations</h2><p class="small muted">Rain is hard to predict, so cancels with the reason "Weather" (and Rain out) use these rules instead. No rules means weather cancels are always free.</p></div>
    ${policyRows(d, 'weatherPolicy')}
    <p class="small" style="font-weight:600">${esc(weatherText({ weatherPolicy: d.weatherPolicy }))}</p>
  </section>
  <section class="card">
    <div class="stack-sm"><h2 class="h3">After a lesson</h2><p class="small muted">In Schedule, tap Taken on a lesson to mark it done (time-stamped). With this on, it also opens Messages with a thank-you note ready to send.</p></div>
    <label class="checkrow"><input type="checkbox" data-bindcheck="thankYou" ${d.thankYou ? 'checked' : ''}><span>Offer a thank-you text when I mark a lesson taken</span></label>
    <div class="field"><label for="set-thankYouText">Thank-you message ({first} becomes their first name)</label>
      <textarea id="set-thankYouText" data-bind="thankYouText" rows="2">${esc(d.thankYouText)}</textarea></div>
  </section>
  <section class="card">
    <h2 class="h3">Lesson types</h2>
    ${types}
    <button class="btn btn-line btn-sm" data-act="addType">${ICON.plus}Add a lesson type</button>
  </section>
  <button class="btn btn-ball savebar" data-act="saveSettings" ${st.dirty ? '' : 'disabled'}>${st.dirty ? 'Save changes' : 'All changes saved'}</button>
  <section class="card">
    <h2 class="h3">Your site</h2>
    <p class="small muted">Public page anyone can open:</p>
    <p style="word-break:break-all;font-weight:600">${esc(location.origin)}/</p>
    <button class="btn btn-line btn-sm" data-act="copySite">${ICON.copy}Copy site link</button>
  </section>
  <section class="card">
    <p class="small muted">Signed in as ${esc(st.user ? st.user.email : '')}</p>
    <button class="btn btn-line btn-sm" data-act="signOut">Sign out</button>
  </section>
</main>`;
}

// Rule rows for a cancellation policy in Settings ("less than N hours → charge P%").
function policyRows(d, key) {
  const list = d[key];
  return (list.map((r, i) => `<div class="row" style="gap:8px;align-items:flex-end;flex-wrap:wrap">
      <div class="field" style="width:120px"><label for="${key}-h-${i}">Less than (hours)</label><input id="${key}-h-${i}" inputmode="numeric" value="${esc(r.hours)}" data-pol="${i}" data-list="${key}" data-k="hours"></div>
      <div class="field" style="width:120px"><label for="${key}-p-${i}">Charge (%)</label><input id="${key}-p-${i}" inputmode="numeric" value="${esc(r.pct)}" data-pol="${i}" data-list="${key}" data-k="pct"></div>
      <button class="mini" data-act="rmRule" data-list="${key}" data-i="${i}" aria-label="Remove rule">✕</button></div>`).join('')
    || `<p class="small muted">No rules: ${key === 'weatherPolicy' ? 'weather cancels are' : 'cancelling is'} always free.</p>`)
    + (list.length < 3 ? `<button class="btn btn-line btn-sm" data-act="addRule" data-list="${key}">${ICON.plus}Add a rule</button>` : '');
}

// ---------- page ----------
function tabsHTML() {
  const t = (id, icon, label) => `<button data-act="tab" data-tab="${id}" ${st.tab === id ? 'aria-current="page"' : ''}>${icon}${label}</button>`;
  return `<nav class="tabs" aria-label="Coach sections">${t('paid', ICON.cash, 'Who paid')}${t('bills', ICON.bill, 'Bills')}${t('sched', ICON.cal, 'Schedule')}${t('stats', ICON.chart, 'Stats')}${t('cust', ICON.people, 'Customers')}${t('set', ICON.gear, 'Settings')}</nav>`;
}
function gate(title, body, button) {
  return `${barHTML({ sub: 'Coach backend' })}<main class="main"><section class="card"><h1 class="h2">${title}</h1>${body}${button}</section>
    ${isDemo ? '' : '<a class="btn btn-line" href="/test">Open the test drive (no sign-in)</a>'}
    <a class="link-btn center" href="/${DEMO_QS}">Go to the customer site</a></main>`;
}
function render() {
  const a = document.activeElement;
  const focusId = a && a.id, selStart = a && a.selectionStart;
  let html = isDemo ? demoBanner('Practice mode — sample data, saved only in this browser') : '';
  if (st.phase === 'loading') html += '<p class="loading">Loading…</p>';
  else if (st.phase === 'signin') html += gate('Coach sign in', '<p class="muted">Sign in with your Google account to see who paid, your schedule and your customers.</p>', '<button class="btn btn-ball" data-act="signIn">Sign in with Google</button>');
  else if (st.phase === 'claim') html += gate('Set up your coach account', `<p class="muted">You're the first to sign in. Make <b>${esc(st.user.email)}</b> the coach account? Only this Google account will be able to open the backend.</p>`, '<button class="btn btn-ball" data-act="claim">Yes, I’m the coach</button><button class="btn btn-line btn-sm" data-act="signOut">Use a different account</button>');
  else if (st.phase === 'denied') html += gate('Not the coach account', `<p class="muted">${esc(st.user.email)} can't open the coach backend.</p>`, '<button class="btn btn-line" data-act="signOut">Sign out</button>');
  else if (st.phase === 'error') html += gate('Something went wrong', '<p class="muted">Couldn’t connect. Check your connection and reload.</p>', '<button class="btn btn-ball" onclick="location.reload()">Reload</button>');
  else if (!st.settings) html += `${barHTML({ sub: 'Coach backend' })}<p class="loading">Loading your data…</p>`;
  else {
    const body = st.tab === 'paid' ? paidTab() : st.tab === 'bills' ? billsTab() : st.tab === 'sched' ? schedTab() : st.tab === 'stats' ? statsTab() : st.tab === 'cust' ? custTab() : setTab();
    html += `${barHTML({ sub: 'Coach backend' })}${st.err ? `<p class="error" role="alert" style="margin:12px 16px 0">${esc(st.err)}</p>` : ''}${body}${tabsHTML()}`;
  }
  app.innerHTML = html;
  if (focusId) {
    const el = document.getElementById(focusId);
    if (el) { el.focus(); try { if (selStart != null) el.setSelectionRange(selStart, selStart); } catch { /* not a text input */ } }
  }
}

// ---------- sheets ----------
function closeSheet() {
  const onClose = sheetRoot._onClose;
  sheetRoot._onClose = null;
  sheetRoot.innerHTML = '';
  if (onClose) onClose();
}
// In-page yes/no (phones and embedded previews don't always show confirm()).
function ask(message, okLabel, danger) {
  return new Promise(resolve => {
    openSheet(`<p class="h3">${esc(message)}</p>
      <button type="submit" class="btn ${danger ? 'btn-red' : 'btn-ball'}">${esc(okLabel)}</button>
      <button type="button" class="link-btn" data-act="closeSheet">Never mind</button>`,
    async () => { sheetRoot._onClose = null; closeSheet(); resolve(true); });
    sheetRoot._onClose = () => resolve(false);
  });
}
function openSheet(html, onSubmit, onChange) {
  sheetRoot._onClose = null;
  sheetRoot.innerHTML = `<div class="sheet-bg" data-close="1"><form class="sheet" role="dialog" aria-modal="true" novalidate>${html}</form></div>`;
  const form = sheetRoot.querySelector('form');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    if (btn) btn.disabled = true;
    try { await onSubmit(form); } catch (err) { console.error(err); toast('Couldn’t save. Try again.'); if (btn) btn.disabled = false; }
  });
  if (onChange) form.addEventListener('change', e => onChange(form, e));
  const first = form.querySelector('input,select');
  if (first) setTimeout(() => first.focus(), 50);
}
sheetRoot.addEventListener('click', e => {
  if (e.target.dataset.close || e.target.closest('[data-act=closeSheet]')) { e.preventDefault(); closeSheet(); return; }
  const r = e.target.closest('[data-remind]');
  if (r) setTimeout(() => { r.dataset.sent = '1'; r.innerHTML = `${ICON.check}Opened in Messages`; }, 300);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && sheetRoot.innerHTML) closeSheet(); });

function lessonOptions(selected) {
  return st.settings.lessonTypes.map(l => `<option value="${esc(l.id)}" ${l.id === selected ? 'selected' : ''}>${esc(l.name)} (${esc(l.minutes)} min)</option>`).join('');
}

function customerSheet(c) {
  const isNew = !c;
  c = c || { name: '', phone: '', lessonTypeId: st.settings.lessonTypes[0].id, rate: st.settings.baseRate };
  openSheet(`<h2 class="h2">${isNew ? 'Add a customer' : 'Edit ' + esc(c.name)}</h2>
    <div class="field"><label for="c-name">Name</label><input id="c-name" name="name" required autocomplete="off" value="${esc(c.name)}" placeholder="First and last name"></div>
    <div class="field"><label for="c-phone">Mobile</label><input id="c-phone" name="phone" type="tel" value="${esc(c.phone)}" placeholder="For texting their link"></div>
    <div class="grid2">
      <div class="field"><label for="c-type">Lesson</label><select id="c-type" name="lessonTypeId">${lessonOptions(c.lessonTypeId)}</select></div>
      <div class="field"><label for="c-rate">Rate per hour ($)</label><input id="c-rate" name="rate" inputmode="decimal" required value="${esc(c.rate)}" placeholder="${esc(st.settings.baseRate)}"></div>
    </div>
    <p class="error" data-err hidden></p>
    <button type="submit" class="btn btn-ball">${isNew ? 'Save customer' : 'Save changes'}</button>
    ${isNew ? '' : `<div class="card" style="gap:8px;padding:14px"><div class="row between"><span class="h3">Lesson package</span>
      <span class="tag ${creditsOf(c) ? 'tag-gold' : 'tag-info'}">${esc(plural(creditsOf(c), 'lesson'))} left</span></div>
      <p class="small muted" data-pkgline>They paid up front for several lessons. Each booking uses one.</p>
      <button type="button" class="btn btn-line btn-sm" data-act="addPkg">${ICON.plus}Add a package</button></div>
    <div class="card" style="gap:8px;padding:14px"><span class="h3">History</span>
      <p class="small muted">Everything for ${esc(firstName(c.name))}, with date and time. ${esc(firstName(c.name))} sees the lesson, payment and package lines on their own link.</p>
      <div data-hist><p class="small muted">Loading…</p></div></div>`}
    ${isNew ? '' : '<button type="button" class="btn btn-red btn-sm" data-act="delCust">Delete customer</button>'}
    <button type="button" class="link-btn" data-act="closeSheet">Cancel</button>`, async form => {
    const name = form.name.value.trim(), rate = Number(String(form.rate.value).replace(/[$,\s]/g, ''));
    const err = form.querySelector('[data-err]');
    if (!name || !(rate > 0)) { err.textContent = !name ? 'Add their name.' : 'Add their rate, like 75.'; err.hidden = false; form.querySelector('[type=submit]').disabled = false; return; }
    await api.saveCustomer({ id: c.id, token: c.token, name, phone: form.phone.value.trim(), lessonTypeId: form.lessonTypeId.value, rate }, isNew ? null : c);
    closeSheet();
    toast(isNew ? `${firstName(name)} added. Tap Text link to send it.` : 'Saved.');
  });
  if (!isNew) {
    loadCustomerHistory(c);
    sheetRoot.querySelector('[data-act=addPkg]').addEventListener('click', e => { e.stopPropagation(); packageSheet(c); });
    sheetRoot.querySelector('[data-act=delCust]').addEventListener('click', async e => {
      e.stopPropagation();
      if (!(await ask(`Delete ${c.name}? Their booking link will stop working. Past lessons stay in Who paid.`, 'Delete customer', true))) return;
      try { await api.deleteCustomer(c); toast('Customer deleted.'); } catch (err) { console.error(err); toast('Couldn’t delete. Try again.'); }
    });
  }
}

// One activity-log line. withName adds the customer's name (for the whole-business log).
function historyRow(e, withName) {
  const who = e.by === 'customer' ? `by ${e.name || 'customer'} (online)` : 'by you';
  const amt = e.delta ? `<div class="led-amt"><span class="amt ${e.delta > 0 ? 'plus' : 'minus'}">${e.delta > 0 ? '+' : '−'}${Math.abs(e.delta)}</span>${e.balance != null ? `<span class="bal">${esc(e.balance + ' left')}</span>` : ''}</div>`
    : e.type === 'paid' ? `<div class="led-amt"><span class="amt paid">${esc(money(e.rate))}</span><span class="bal">paid</span></div>` : e.type === 'bill_paid' ? `<div class="led-amt"><span class="amt paid">${esc(money(e.amount))}</span><span class="bal">paid</span></div>` : e.type === 'adjustment' ? `<div class="led-amt"><span class="amt ${Number(e.amount) >= 0 ? 'plus' : 'minus'}">${esc(money(Math.abs(e.amount)))}</span><span class="bal">${Number(e.amount) >= 0 ? 'credit' : 'charge'}</span></div>` : e.type === 'cancelled' && e.credit ? `<div class="led-amt"><span class="amt plus">${esc(money(e.credit))}</span><span class="bal">credit</span></div>` : '';
  return `<li class="led"><div class="grow stack-sm"><span class="lt">${withName && e.name ? `<b>${esc(e.name)}</b> · ` : ''}${esc(eventText(e))}</span>
    <span class="small muted">${esc(fmtStamp(e.at))} · ${esc(who)}</span></div>${amt}</li>`;
}

async function loadCustomerHistory(c) {
  const box = sheetRoot.querySelector('[data-hist]'), pkg = sheetRoot.querySelector('[data-pkgline]');
  try {
    const [events, bookings] = await Promise.all([api.getCustomerHistory(c.id), api.getCustomerBookings(c.id)]);
    const used = bookings.filter(b => b.paidMethod === 'package' && !(b.cancelled && !feePctOf(b))); // a free cancel gave the lesson back
    const taken = used.filter(b => hoursUntil(b.date, b.time) < 0).length;
    if (pkg && (creditsOf(c) || used.length)) pkg.innerHTML = `<b>${esc(plural(creditsOf(c), 'lesson'))} left to book</b> · ${used.length - taken} booked ahead · ${taken} taken`;
    // Only credit changes recorded in the log can be shown line by line; the balance itself always comes from their link.
    const rows = withBalances(events, creditsOf(c));
    if (box) box.innerHTML = rows.length ? `<ul class="ledger">${rows.map(e => historyRow(e, false)).join('')}</ul>` : '<p class="small muted">Nothing recorded yet.</p>';
  } catch (err) { console.error(err); if (box) box.innerHTML = '<p class="small muted">Couldn’t load history. Check your connection.</p>'; }
}

async function activitySheet() {
  openSheet(`<h2 class="h2">Activity log</h2>
    <p class="muted">Every booking, move, cancel, payment, package and change, newest first, with date and time. Entries can't be edited or deleted.</p>
    <div data-act-list><p class="small muted">Loading…</p></div>
    <button type="submit" class="btn btn-line">Done</button>`, async () => closeSheet());
  const box = sheetRoot.querySelector('[data-act-list]');
  try {
    const events = await api.getHistory(300);
    if (box) box.innerHTML = events.length ? `<ul class="ledger">${withBalances(events, 0).map(e => historyRow({ ...e, balance: null }, true)).join('')}</ul>`
      : '<p class="empty">Nothing recorded yet.</p>';
  } catch (err) { console.error(err); if (box) box.innerHTML = '<p class="small muted">Couldn’t load the log. Check your connection.</p>'; }
}

function packageSheet(c) {
  const rate = priceOf(c, lessonById(st.settings, c.lessonTypeId).minutes); // price of one of their usual lessons
  openSheet(`<h2 class="h2">Package for ${esc(firstName(c.name))}</h2>
    <p class="muted">Record a package they paid for. The lessons go on their balance, and their link lets them book with them.</p>
    <div class="grid2">
      <div class="field"><label for="p-size">Lessons</label><input id="p-size" name="size" inputmode="numeric" required value="6"></div>
      <div class="field"><label for="p-amount">Price paid ($)</label><input id="p-amount" name="amount" inputmode="decimal" required value="${esc(Math.round(rate * 6 * 100) / 100)}"></div>
    </div>
    <div class="field"><label for="p-method">Paid by</label><select id="p-method" name="method"><option value="venmo">Venmo</option><option value="cash">Cash</option><option value="check">Check</option></select></div>
    <p class="small muted">Shows in Who paid as paid today, ${esc(fmtDate(todayStr()))}.</p>
    <p class="error" data-err hidden></p>
    <button type="submit" class="btn btn-ball">Add package</button>
    <button type="button" class="link-btn" data-act="closeSheet">Cancel</button>`, async form => {
    const size = Math.round(Number(form.size.value)), amount = Number(String(form.amount.value).replace(/[$,\s]/g, ''));
    const err = form.querySelector('[data-err]');
    if (!(size >= 1 && size <= 50) || !(amount >= 0)) { err.textContent = 'Check the number of lessons and the price.'; err.hidden = false; form.querySelector('[type=submit]').disabled = false; return; }
    const had = creditsOf(c);
    await api.addPackage(c, { size, amount, method: form.method.value });
    closeSheet();
    toast(`${firstName(c.name)} now has ${plural(had + size, 'package lesson')}.`);
  }, (form, e) => {
    if (e.target.name === 'size') { const n = Math.round(Number(form.size.value)); if (n > 0) form.amount.value = Math.round(rate * n * 100) / 100; }
  });
}

async function remindersSheet() {
  const tmr = addDays(todayStr(), 1);
  const list = (await api.getBookings(tmr, tmr)).filter(b => !b.cancelled).sort(byDateTime);
  const map = custById(), s = st.settings;
  const rows = list.map(b => {
    const c = map[b.customerId], first = firstName((c && c.name) || b.name || '');
    const token = (c && c.token) || b.token;
    const owes = b.status !== 'paid' ? ` Your lesson is ${money(b.rate)}${s.venmoHandle ? ` (Venmo @${venmoHandle(s.venmoHandle)}, cash or check)` : ''}.` : '';
    const body = `Hi ${first}! Reminder: tennis with Coach KJ tomorrow, ${fmtDate(tmr)} at ${fmtTime(b.time)}${s.location ? ` at ${s.location}` : ''}.${owes} See you on the court!${token ? ` Your lessons: ${linkUrl(token)}` : ''}`;
    const btn = c && c.phone
      ? `<a class="btn btn-navy btn-sm remind" href="${esc(smsHref(c.phone, body))}" data-remind="1">${ICON.msg}Text ${esc(first)}</a>`
      : `<button type="button" class="btn btn-line btn-sm" disabled>No phone saved</button>`;
    return `<div class="item"><div class="item-top"><span class="name">${esc((c && c.name) || b.name || 'Customer')}</span><span class="small muted">${esc(fmtTime(b.time))}</span></div>${btn}</div>`;
  }).join('');
  openSheet(`<h2 class="h2">Tomorrow's reminders</h2>
    <p class="muted">${esc(fmtDate(tmr))} · ${esc(plural(list.length, 'lesson'))}${list.length ? '. Tap each one: Messages opens with the reminder written. Just hit send.' : ''}</p>
    ${rows ? `<div class="list">${rows}</div>` : '<p class="empty">No lessons tomorrow.</p>'}
    <button type="submit" class="btn btn-line">Done</button>`, async () => closeSheet());
}

function methodOptions(c) {
  const n = creditsOf(c);
  return `${n ? `<option value="package">Package (${n} left)</option>` : ''}<option value="bill">Monthly bill</option><option value="venmo">Venmo</option><option value="cash">Cash</option><option value="check">Check</option>`;
}

function addLessonSheet(time) {
  const custs = st.customers.slice().sort((a, b) => a.name.localeCompare(b.name));
  if (!custs.length) {
    openSheet(`<h2 class="h2">Add a customer first</h2><p class="muted">Lessons are booked for a customer, so add them (and their rate) first.</p>
      <button type="submit" class="btn btn-ball">Go to Customers</button><button type="button" class="link-btn" data-act="closeSheet">Cancel</button>`,
    async () => { closeSheet(); st.tab = 'cust'; render(); customerSheet(null); });
    return;
  }
  const c0 = custs[0];
  openSheet(`<h2 class="h2">Add a lesson</h2>
    <div class="field"><label for="a-cust">Customer</label><select id="a-cust" name="customerId">${custs.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div>
    <div class="grid2">
      <div class="field"><label for="a-date">Date</label><input id="a-date" name="date" type="date" required value="${esc(st.day)}"></div>
      <div class="field"><label for="a-time">Time</label><input id="a-time" name="time" type="time" required step="900" value="${esc(time || '09:00')}"></div>
    </div>
    <div class="field"><label for="a-type">Lesson</label><select id="a-type" name="lessonTypeId">${lessonOptions(c0.lessonTypeId)}</select></div>
    <div class="grid2">
      <div class="field"><label for="a-min">Length (minutes)</label><input id="a-min" name="minutes" inputmode="numeric" required value="${esc(lessonById(st.settings, c0.lessonTypeId).minutes)}"></div>
      <div class="field"><label for="a-rate">Price ($)</label><input id="a-rate" name="rate" inputmode="decimal" required value="${esc(priceOf(c0, lessonById(st.settings, c0.lessonTypeId).minutes))}"></div>
    </div>
    <p class="small muted" data-ends></p>
    <div class="grid2">
      <div class="field"><label for="a-method">Paying by</label><select id="a-method" name="method">${methodOptions(c0)}</select></div>
      <div class="field"><label for="a-rep">Repeat</label><select id="a-rep" name="repeat"><option value="1">Just this once</option>
        <option value="4">Weekly · 4 weeks</option><option value="8">Weekly · 8 weeks</option><option value="12">Weekly · 12 weeks</option></select></div>
    </div>
    <button type="submit" class="btn btn-ball">Add to schedule</button>
    <button type="button" class="link-btn" data-act="closeSheet">Cancel</button>`, async form => {
    const c = custs.find(x => x.id === form.customerId.value);
    const l = lessonById(st.settings, form.lessonTypeId.value);
    const date = form.date.value, t = form.time.value, rate = Number(String(form.rate.value).replace(/[$,\s]/g, ''));
    const minutes = Math.round(Number(form.minutes.value)), weeks = Number(form.repeat.value) || 1, method = form.method.value;
    const retry = msg => { toast(msg); form.querySelector('[type=submit]').disabled = false; };
    if (!date || !t || !(rate >= 0)) return retry('Check the date, time and rate.');
    if (!(minutes >= 15 && minutes <= 240)) return retry('Length should be 15 to 240 minutes.');
    if (method === 'package' && weeks > creditsOf(c)) return retry(`${firstName(c.name)} only has ${plural(creditsOf(c), 'package lesson')} left.`);
    for (let i = 0; i < weeks; i++) {
      await api.addBookingAsCoach({ token: c.token || '', customerId: c.id, name: firstName(c.name), lessonTypeId: l.id, lessonName: l.name,
        minutes, date: addDays(date, 7 * i), time: t.slice(0, 5), rate, method });
    }
    closeSheet();
    st.day = date;
    if (weekStart(date) !== st.week) { st.week = weekStart(date); subWeek(); }
    st.tab = 'sched'; render();
    toast(weeks > 1 ? `Added ${weeks} weekly lessons, ${fmtTime(t.slice(0, 5))}–${fmtTime(endTime(t.slice(0, 5), minutes))}.` : 'Lesson added.');
  }, (form, e) => {
    if (e.target.name === 'customerId') {
      const c = custs.find(x => x.id === form.customerId.value);
      if (c) { form.lessonTypeId.value = c.lessonTypeId; form.method.innerHTML = methodOptions(c); form.minutes.value = lessonById(st.settings, c.lessonTypeId).minutes; }
    }
    if (e.target.name === 'lessonTypeId') form.minutes.value = lessonById(st.settings, form.lessonTypeId.value).minutes;
    // Price follows the customer's hourly rate and the length, unless you type your own.
    if (['customerId', 'lessonTypeId', 'minutes'].includes(e.target.name)) {
      const c = custs.find(x => x.id === form.customerId.value), mm = Math.round(Number(form.minutes.value));
      if (c && mm > 0) form.rate.value = priceOf(c, mm);
    }
    const ends = form.querySelector('[data-ends]'), m = Math.round(Number(form.minutes.value));
    if (ends && form.time.value && m > 0) ends.textContent = `${fmtTime(form.time.value.slice(0, 5))} to ${fmtTime(endTime(form.time.value.slice(0, 5), m))}`;
  });
  const f = sheetRoot.querySelector('form');
  f.dispatchEvent(new Event('change'));
}

// ---------- events ----------
app.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.in === 'search') { st.search = el.value; render(); return; }
  if (el.dataset.bind) { st.draft[el.dataset.bind] = el.value; markDirty(); return; }
  if (el.dataset.bindcheck) { st.draft[el.dataset.bindcheck] = el.checked; markDirty(); return; }
  if (el.dataset.pol != null) { st.draft[el.dataset.list][Number(el.dataset.pol)][el.dataset.k] = el.value.replace(/\D/g, ''); markDirty(); return; }
  if (el.dataset.lt != null) {
    const l = st.draft.lessonTypes[Number(el.dataset.lt)];
    l[el.dataset.k] = el.dataset.k === 'minutes' ? el.value.replace(/\D/g, '') : el.value;
    markDirty();
  }
});
function markDirty() {
  if (st.dirty) return;
  st.dirty = true;
  const btn = app.querySelector('[data-act=saveSettings]');
  if (btn) { btn.disabled = false; btn.textContent = 'Save changes'; }
}

app.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const act = el.dataset.act, id = el.dataset.id;
  const bk = id ? (st.bookings.find(b => b.id === id) || st.unpaid.find(b => b.id === id)) : null;
  try {
    switch (act) {
      case 'signIn': await api.signIn(); break;
      case 'signOut': await api.signOut(); break;
      case 'claim': await api.claim(st.user); st.phase = 'ready'; startData(); render(); break;
      case 'tab':
        if (st.tab === 'set' && st.dirty && el.dataset.tab !== 'set' && !(await ask('You have unsaved settings. Leave without saving?', 'Discard changes', true))) return;
        if (st.tab === 'set' && el.dataset.tab !== 'set' && st.dirty) { st.dirty = false; st.draft = draftFrom(st.settings); }
        st.tab = el.dataset.tab; st.marking = null; render(); window.scrollTo(0, 0); break;
      case 'week': st.week = addDays(st.week, 7 * Number(el.dataset.n)); st.day = st.week; st.marking = null; subWeek(); render(); break;
      case 'thisWeek': st.week = weekStart(todayStr()); st.day = todayStr(); subWeek(); render(); break;
      case 'filter': st.filter = el.dataset.f; render(); break;
      case 'mark': st.marking = id; render(); break;
      case 'cancelMark': st.marking = null; render(); break;
      case 'paid': if (!bk) return; st.marking = null; await api.setPaid(bk, el.dataset.m); toast(`Marked paid · ${METHOD[el.dataset.m]}`); break;
      case 'unpay': if (!bk) return; await api.setUnpaid(bk); toast('Back to unpaid.'); break;
      case 'rmPkg': {
        const p = st.packages.find(x => x.id === el.dataset.pid);
        if (!p || !(await ask(`Remove ${p.name}'s ${p.size}-lesson package? This takes ${plural(Number(p.size) || 0, 'lesson')} off their balance.`, 'Remove package', true))) return;
        await api.removePackage(p); toast('Package removed.'); break;
      }
      case 'reminders': await remindersSheet(); break;
      case 'rainOut': await rainOut(); break;
      case 'statsMonth': st.stats.month = addMonths(st.stats.month, Number(el.dataset.n)); render(); break;
      case 'statsAll': st.stats.all = !st.stats.all; render(); break;
      case 'schedView': st.schedView = el.dataset.v; try { localStorage.setItem('kj-sched-view', st.schedView); } catch { /* fine */ } render(); break;
      case 'schedMonth': st.schedMonth = addMonths(st.schedMonth, Number(el.dataset.n)); render(); break;
      case 'openDay': st.day = el.dataset.d; if (weekStart(st.day) !== st.week) { st.week = weekStart(st.day); subWeek(); } st.schedView = 'day'; render(); window.scrollTo(0, 0); break;
      case 'taken': if (!bk) return; await api.markTaken(bk, true); toast(`Marked taken · ${fmtTime(bk.time)} ${nameOf(bk, custById())}`); break;
      case 'untake': if (!bk) return; await api.markTaken(bk, false); toast('Taken mark removed.'); break;
      case 'billMonth': st.bill.month = addMonths(st.bill.month, Number(el.dataset.n)); st.bill.marking = null; render(); break;
      case 'billOpen': st.bill.open[el.dataset.cid] = !st.bill.open[el.dataset.cid]; render(); break;
      case 'billMark': st.bill.marking = el.dataset.cid; render(); break;
      case 'billCancelMark': st.bill.marking = null; render(); break;
      case 'adjust': { const c = st.customers.find(x => x.id === el.dataset.cid); if (c) adjustSheet(c); break; }
      case 'copyBill': case 'payMonth': {
        const r = st.bill.data && billRows().find(x => x.c.id === el.dataset.cid);
        if (!r) return;
        const label = fmtDate(st.bill.month, 'month');
        if (act === 'copyBill') { toast((await copyText(billText(firstName(r.c.name), label.split(' ')[0], r.bill, { link: r.c.token ? linkUrl(r.c.token) : '' }))) ? 'Bill copied.' : 'Couldn’t copy.'); break; }
        st.bill.marking = null;
        await api.payMonth(r.c, r.bill, el.dataset.m, st.bill.month.slice(0, 7), label);
        st.bill.data = null; toast(`${firstName(r.c.name)}'s ${label.split(' ')[0]} bill marked paid · ${METHOD[el.dataset.m]}`); break;
      }
      case 'day': st.day = el.dataset.d; render(); break;
      case 'add': addLessonSheet(el.dataset.t); break;
      case 'block': await api.blockSlot(st.day, el.dataset.t); break;
      case 'unblock': await api.unblockSlot(st.day, el.dataset.t); break;
      case 'blockDay': await api.saveSettings({ blockedDays: [...new Set([...st.settings.blockedDays, st.day])] }, { type: 'day_blocked', date: st.day }); toast('Day blocked off.'); break;
      case 'unblockDay': await api.saveSettings({ blockedDays: st.settings.blockedDays.filter(d => d !== st.day) }, { type: 'day_unblocked', date: st.day }); break;
      case 'activity': await activitySheet(); break;
      case 'cancelBk': {
        if (!bk) return;
        const others = st.bookings.filter(b => b.id !== bk.id && b.date === bk.date && b.time === bk.time);
        cancelSheet(bk, others); break;
      }
      case 'newCust': customerSheet(null); break;
      case 'editCust': customerSheet(st.customers.find(c => c.id === id)); break;
      case 'copyLink': { const c = st.customers.find(x => x.id === id); toast((await copyText(linkUrl(c.token))) ? `Copied ${firstName(c.name)}'s link.` : 'Couldn’t copy.'); break; }
      case 'copySite': toast((await copyText(location.origin + '/')) ? 'Site link copied.' : 'Couldn’t copy.'); break;
      case 'hour': {
        const list = st.draft.availability[el.dataset.day];
        const h = el.dataset.h, i = list.indexOf(h);
        if (i >= 0) list.splice(i, 1); else { list.push(h); list.sort(); }
        markDirty(); el.setAttribute('aria-pressed', String(i < 0)); break;
      }
      case 'addRule': st.draft[el.dataset.list].push(el.dataset.list === 'weatherPolicy' ? { hours: '2', pct: '50' } : { hours: '48', pct: '25' }); markDirty(); render(); break;
      case 'rmRule': st.draft[el.dataset.list].splice(Number(el.dataset.i), 1); markDirty(); render(); break;
      case 'addType': st.draft.lessonTypes.push({ id: 'type-' + Date.now().toString(36), name: '', minutes: 60 }); markDirty(); render(); break;
      case 'rmType': st.draft.lessonTypes.splice(Number(el.dataset.i), 1); markDirty(); render(); break;
      case 'saveSettings': await saveSettings(); break;
    }
  } catch (err) {
    console.error(err);
    toast(act === 'signIn' ? 'Sign-in didn’t finish. Try again.' : 'That didn’t save. Check your connection and try again.');
  }
});

async function saveSettings() {
  const d = st.draft;
  const types = d.lessonTypes.map(l => ({ id: l.id, name: String(l.name).trim(), minutes: Number(l.minutes) || 60 })).filter(l => l.name);
  if (!types.length) { toast('Keep at least one lesson type.'); return; }
  const baseRate = Number(String(d.baseRate).replace(/[$,\s]/g, ''));
  if (!(baseRate > 0)) { toast('Set a base rate, like 100.'); return; }
  const cancelPolicy = policyOf({ cancelPolicy: d.cancelPolicy }), weatherPolicy = policyOf({ cancelPolicy: d.weatherPolicy });
  await api.saveSettings({
    venmoHandle: venmoHandle(d.venmoHandle), checkName: d.checkName.trim(), location: d.location.trim(), hoursText: d.hoursText.trim(),
    coachPhone: d.coachPhone.trim(), bio: d.bio.trim(), availability: d.availability, lessonTypes: types, baseRate, cancelPolicy, weatherPolicy,
    thankYou: !!d.thankYou, thankYouText: String(d.thankYouText || '').trim()
  });
  st.dirty = false; st.draft = draftFrom({ ...st.settings, venmoHandle: venmoHandle(d.venmoHandle), checkName: d.checkName, location: d.location, hoursText: d.hoursText, coachPhone: d.coachPhone, bio: d.bio, availability: d.availability, lessonTypes: types, baseRate, cancelPolicy, weatherPolicy, thankYou: !!d.thankYou, thankYouText: d.thankYouText });
  render(); toast('Settings saved.');
}
