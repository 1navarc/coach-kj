// Customer booking flow for a personal link: /c/<token>
import { getApi, isDemo } from './data.js';
import {
  esc, heroHTML, barHTML, ICON, parseDate, lessonById, todayStr, nowHM, addDays, dowOf, monthStart, addMonths, daysInMonth,
  fmtDate, fmtTime, endTime, slotKey, money, smsHref, venmoHref, venmoHandle, icsText, downloadFile, hoursUntil,
  fmtStamp, eventText, withBalances, blockTimes, REASONS, monthRange, monthBill, billLines,
  priceFor, policyOf, policyFor, weatherText, feePctAt, freeUntil, policyText, chargeOf, demoBanner
} from './common.js';

const app = document.getElementById('app');
const token = decodeURIComponent((location.pathname.match(/\/c\/([^/?#]+)/) || [])[1] || new URLSearchParams(location.search).get('t') || '');
const st = {
  step: 'loading', settings: null, link: null, lesson: null, lessons: [], history: [], showAll: false, month: null, date: null, time: null, method: 'bill', cancelReason: '', cancelNote: '', billMonth: null, viewing: null,
  taken: new Set(), owners: {}, busy: false, error: '', flash: '', moving: null, cancelling: null, lastMethod: null
};
let api;

init();

async function init() {
  try {
    api = await getApi();
    const [settings, link] = await Promise.all([api.getSettings(), token ? api.getLink(token) : null]);
    st.settings = settings;
    if (!link) { st.step = 'badlink'; return render(); }
    st.link = link;
    st.lesson = lessonById(settings, link.lessonTypeId);
    await refreshMine();
    st.step = 'home';
  } catch (e) {
    console.error(e);
    st.step = 'error';
  }
  render();
}

async function refreshMine() {
  try {
    const [link, lessons, history] = await Promise.all([api.getLink(token), api.getMyLessons(token), api.getMyHistory(token).catch(() => [])]);
    if (link) st.link = link;
    st.lessons = lessons;
    st.history = history;
  } catch (e) { console.error(e); }
}

// "Your bill": one month's lessons, cancellations and credit, with one Venmo payment for the total.
function billCard(force) {
  const today = todayStr();
  if (!st.billMonth) {
    // Start on the earliest month that still has something due, else this month.
    const owed = st.lessons.filter(l => l.status !== 'paid' && l.method !== 'package').map(l => l.date).sort()[0];
    st.billMonth = monthRange(owed && owed < today ? owed : today)[0];
  }
  const [from, to] = monthRange(st.billMonth);
  const inMonth = x => x.date >= from && x.date <= to;
  const bill = monthBill(st.lessons.filter(inMonth), oldCancels().filter(inMonth), st.link.moneyCredit);
  const label = fmtDate(st.billMonth, 'month');
  if (!force && !bill.items.length && !bill.cancels.length && st.billMonth === monthRange(today)[0] && !bill.credit) return '';
  const lines = billLines(bill).map(t => `<li>${esc(t)}</li>`).join('');
  const s = st.settings, handle = venmoHandle(s.venmoHandle);
  const pay = bill.due && handle ? `<a class="btn btn-blue" href="${esc(venmoHref(s.venmoHandle, bill.due, `Coach KJ – ${label} lessons`))}">Pay ${esc(money(bill.due))} in Venmo</a>
    <p class="small muted center">Or cash or check. KJ marks your bill paid when it arrives.</p>` : '';
  return `<section class="card" aria-labelledby="bill-h">
    <div class="row between"><h2 class="h3" id="bill-h">Your bill · ${esc(label)}</h2>
      <div class="row" style="gap:4px"><button class="navbtn" data-act="billMonth" data-n="-1" aria-label="Previous month">${ICON.back}</button>
      <button class="navbtn" data-act="billMonth" data-n="1" aria-label="Next month">${ICON.next}</button></div></div>
    ${lines ? `<ul class="billlist">${lines}</ul>` : '<p class="small muted">No lessons this month.</p>'}
    <div class="divider"></div>
    ${bill.paid ? `<div class="kv"><span>Already paid</span><span>${esc(money(bill.paid))}</span></div>` : ''}
    ${bill.credit > 0 ? `<div class="kv"><span>Credit on your account</span><span>−${esc(money(bill.credit))}</span></div>` : ''}
    ${bill.credit < 0 ? `<div class="kv"><span>Extra charge</span><span>${esc(money(-bill.credit))}</span></div>` : ''}
    <div class="kv" style="align-items:baseline"><span style="color:var(--ink);font-weight:700;font-size:17px">Total due</span><span style="font-size:20px;font-weight:700">${esc(money(bill.due))}</span></div>
    ${pay}${!bill.due && bill.items.length ? `<p class="notice">${ICON.check}Paid in full. Thank you!</p>` : ''}
  </section>`;
}

// "Your account": every credit, debit and payment on this link, newest first, with date and time.
function accountCard(force) {
  if (!force && !st.history.length && !credits()) return '';
  const rows = withBalances(st.history, credits());
  const shown = st.showAll ? rows : rows.slice(0, 6);
  const line = e => {
    const amt = e.delta ? `<span class="amt ${e.delta > 0 ? 'plus' : 'minus'}">${e.delta > 0 ? '+' : '−'}${Math.abs(e.delta)}</span><span class="bal">${esc(e.balance + ' left')}</span>`
      : e.type === 'paid' ? `<span class="amt paid">${esc(money(e.rate))}</span><span class="bal">paid</span>` : e.type === 'bill_paid' ? `<span class="amt paid">${esc(money(e.amount))}</span><span class="bal">paid</span>` : e.type === 'adjustment' ? `<span class="amt ${Number(e.amount) >= 0 ? 'plus' : 'minus'}">${esc(money(Math.abs(e.amount)))}</span><span class="bal">${Number(e.amount) >= 0 ? 'credit' : 'charge'}</span>` : e.type === 'cancelled' && e.credit ? `<span class="amt plus">${esc(money(e.credit))}</span><span class="bal">credit</span>` : '';
    return `<li class="led"><div class="grow stack-sm"><span class="lt">${esc(eventText(e))}</span>
      <span class="small muted">${esc(fmtStamp(e.at))}${e.by === 'coach' ? ' · by Coach KJ' : ''}</span></div>${amt ? `<div class="led-amt">${amt}</div>` : ''}</li>`;
  };
  return `<section class="card" aria-labelledby="acct-h">
    <div class="row between"><h2 class="h3" id="acct-h">Your account</h2>${credits() || rows.some(e => e.delta) ? `<span class="tag tag-gold">${esc(plural(credits(), 'package lesson'))} left</span>` : ''}</div>
    <p class="small muted">Every package lesson added (+) or used (−), and every payment, with the date and time.</p>
    ${rows.length ? `<ul class="ledger">${shown.map(line).join('')}</ul>` : '<p class="empty">Nothing yet.</p>'}
    ${rows.length > 6 ? `<button class="link-btn" data-act="allHist">${st.showAll ? 'Show less' : `Show all ${rows.length}`}</button>` : ''}
  </section>`;
}
// Cancellations that only exist in the activity log (from before cancelled lessons were kept on the record).
const oldCancels = () => { const ids = new Set(st.lessons.map(l => l.id)); return st.history.filter(e => e.type === 'cancelled' && !ids.has(e.bookingId)); };
const credits = () => Math.max(0, Number(st.link && st.link.credits) || 0);
const policy = () => policyOf(st.settings);
const price = () => priceFor(st.link.rate, st.lesson.minutes);
// Percent charged if this lesson were cancelled right now, per KJ's policy.
// (Weather has its own rules; with no reason picked yet, the normal rules apply.)
const feeNow = (l, category) => feePctAt(policyFor(st.settings, category), hoursUntil(l.date, l.time));
const upcoming = () => st.lessons.filter(l => !l.cancelled && l.date >= todayStr() && hoursUntil(l.date, l.time) > -1).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// ---------- availability ----------
// Lessons can start every 15 minutes inside KJ's teaching hours, as long as the whole
// lesson fits in those hours and doesn't overlap anything already booked or blocked.
const lessonMinutes = () => Number(st.moving ? st.moving.minutes : st.lesson.minutes) || 60;
function isTaken(ds, t) { const k = slotKey(ds, t); return st.taken.has(k) && !(st.moving && st.owners[k] === st.moving.id); }
function times(ds) {
  const today = todayStr();
  if (ds < today || ds > addDays(today, 60)) return null;
  const hours = new Set(st.settings.blockedDays.includes(ds) ? [] : (st.settings.availability[String(dowOf(ds))] || []).map(h => h.slice(0, 2)));
  const out = [];
  if (!hours.size) return out;
  const mins = lessonMinutes(), now = nowHM();
  [...hours].sort().forEach(h => ['00', '15', '30', '45'].forEach(q => {
    const t = `${h}:${q}`;
    if (ds === today && t <= now) return;
    out.hasHours = true; // still time left that day (so a full day shows as "fully booked", a finished one doesn't)
    if (blockTimes(t, mins).every(b => hours.has(b.slice(0, 2)) && !isTaken(ds, b))) out.push({ t, taken: false });
  }));
  return out;
}
function hasOpening(ds) { const l = times(ds); return !!(l && l.length); }

async function loadMonth(m) {
  st.month = m;
  const to = addDays(m, daysInMonth(m) - 1);
  const slots = await api.getSlots(m, to);
  slots.forEach(s => { const k = slotKey(s.date, s.time); st.taken.add(k); if (s.bookingId) st.owners[k] = s.bookingId; });
}

async function startPicking() {
  st.step = 'pick'; st.error = ''; st.busy = true; st.date = null; st.time = null; render(); window.scrollTo(0, 0);
  try {
    st.taken = new Set(); st.owners = {};
    const today = todayStr();
    await loadMonth(monthStart(today));
    for (let i = 0; i <= 60; i++) { const d = addDays(today, i); if (d.slice(0, 7) !== st.month.slice(0, 7)) break; if (hasOpening(d)) { st.date = d; break; } }
    if (!st.date) { await loadMonth(addMonths(today, 1)); for (let i = 0; i <= 31; i++) { const d = addDays(st.month, i); if (hasOpening(d)) { st.date = d; break; } } }
  } catch (e) { console.error(e); st.error = 'Could not load open times. Check your connection and try again.'; }
  st.busy = false; render();
}

// ---------- pieces ----------
function textKJ(label = 'Questions? Text KJ', cls = 'btn btn-light', body = 'Hi KJ, ') {
  const p = st.settings && st.settings.coachPhone;
  return p ? `<a class="${cls}" href="${esc(smsHref(p, body))}">${ICON.msg}${esc(label)}</a>` : '';
}
const isPkgLesson = l => l.method === 'package' || l.paidMethod === 'package';
// "4:00–5:00 PM", or "11:30 AM–12:30 PM" when it crosses noon.
function timeRange(l) {
  const a = fmtTime(l.time), b = fmtTime(endTime(l.time, l.minutes));
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`;
}
function dayWord(ds) { const t = todayStr(); return ds === t ? 'Today' : ds === addDays(t, 1) ? 'Tomorrow' : ''; }
// How a lesson is being paid, as [style, words].
function lessonStatus(l) {
  if (isPkgLesson(l)) return ['pkg', 'Package lesson'];
  if (l.status === 'paid') return ['paid', `Paid · ${money(l.rate)}`];
  const how = l.method === 'cash' ? 'Cash at lesson' : l.method === 'check' ? 'Check at lesson' : l.method === 'venmo' ? 'Venmo due' : 'On your monthly bill';
  return [l.method === 'venmo' ? 'owed' : 'bill', `${how} · ${money(l.rate)}`];
}

// Their balance right now: lessons through today, late-cancel fees, and lessons they chose to Venmo up front,
// less any account credit. Upcoming lessons on the monthly bill are listed separately, not counted yet.
function balanceNow() {
  const today = todayStr();
  const counted = st.lessons.filter(l => l.date <= today || l.cancelled || l.method === 'venmo');
  const bill = monthBill(counted, [], st.link.moneyCredit);
  const ahead = upcoming().filter(l => l.date > today && l.method !== 'venmo' && !isPkgLesson(l) && l.status !== 'paid');
  return { due: bill.due, creditLeft: Math.max(0, bill.credit - bill.unpaid), aheadCount: ahead.length, aheadSum: ahead.reduce((t, l) => t + (Number(l.rate) || 0), 0) };
}

function balanceHTML() {
  const b = balanceNow(), c = credits(), handle = st.settings.venmoHandle;
  const big = b.due ? money(b.due) : b.creditLeft ? money(b.creditLeft) : '$0';
  const note = b.due ? 'Due now' : b.creditLeft ? 'Credit on your account' : 'All paid up. Thank you!';
  const pay = b.due && handle ? `<a class="btn btn-ball" href="${esc(venmoHref(handle, b.due, `Coach KJ – lessons through ${fmtDate(todayStr(), 'md')}`))}">Pay ${esc(money(b.due))} in Venmo</a>
    <p class="small muted">Or pay cash or check. KJ marks it paid when it arrives.</p>` : '';
  return `<section class="card dark balance" aria-labelledby="bal-h">
    <h2 class="label" id="bal-h">Your balance</h2>
    <p class="bal-amt">${esc(big)}</p>
    <p class="bal-note">${esc(note)}</p>
    ${c || b.aheadCount ? `<div class="bal-rows">
      ${c ? `<div class="kv"><span>Package lessons left</span><span>${c}</span></div>` : ''}
      ${b.aheadCount ? `<div class="kv"><span>Not counted yet: ${esc(plural(b.aheadCount, 'upcoming lesson'))}</span><span>${esc(money(b.aheadSum))}</span></div>` : ''}
    </div>` : ''}
    ${pay}
    <button class="link-btn bal-link" data-act="bill">See my bill</button>
  </section>`;
}

function lessonListHTML(list) {
  const today = todayStr();
  let lastMonth = '';
  const rows = list.map(l => {
    const d = parseDate(l.date), part = o => d.toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
    const month = fmtDate(l.date, 'month');
    const head = list.length > 1 && month !== lastMonth && (lastMonth || l.date.slice(0, 7) !== today.slice(0, 7)) ? `<li class="lmonth">${esc(month.split(' ')[0])}</li>` : '';
    lastMonth = month;
    const [cls, words] = lessonStatus(l), word = dayWord(l.date);
    return `${head}<li><button class="lrow" data-act="open" data-id="${esc(l.id)}" aria-label="${esc(`${fmtDate(l.date, 'long')}, ${timeRange(l)}. ${words}. Open to move or cancel.`)}">
      <span class="dtile${l.date === today ? ' today' : ''}" aria-hidden="true"><small>${esc(part({ month: 'short' }))}</small><b>${esc(part({ day: 'numeric' }))}</b><small>${esc(part({ weekday: 'short' }))}</small></span>
      <span class="grow" aria-hidden="true">${word ? `<span class="lday">${word}</span>` : ''}<span class="lt">${esc(timeRange(l))}</span>
        <span class="small muted">${esc(l.lessonName)} · ${esc(l.minutes)} min</span>
        <span class="lstat ${cls}">${esc(words)}</span></span>
      <span class="chev" aria-hidden="true">${ICON.next}</span></button></li>`;
  }).join('');
  return `<ul class="llist">${rows}</ul>`;
}

// What they can do with one lesson: pay, move, cancel, add to calendar.
function lessonActions(l) {
  const left = hoursUntil(l.date, l.time), pct = feeNow(l);
  if (left <= 0) return '';
  const canCancel = l.status !== 'paid' || isPkgLesson(l);
  const cancelBtn = canCancel ? `<button class="btn btn-line" data-act="cancel" data-id="${esc(l.id)}">${pct ? `Cancel (${pct}% fee)` : 'Cancel'}</button>`
    : (textKJ('Text KJ to cancel', 'btn btn-line', `Hi KJ, I need to cancel my ${fmtDate(l.date, 'md')} lesson.`) || '<p class="small muted">It’s paid, so text KJ to cancel.</p>');
  if (!pct) return `<div class="grid2"><button class="btn btn-line" data-act="move" data-id="${esc(l.id)}">Move</button>${cancelBtn}</div>`;
  return `<div class="grid2">${textKJ('Text KJ to move', 'btn btn-line', `Hi KJ, can I move my ${fmtDate(l.date, 'md')} lesson?`) || '<span></span>'}${cancelBtn}</div>
    <p class="small muted">Moving online is free only up to ${freeUntil(policy())} hours before.</p>`;
}

// ---------- screens ----------
function homeScreen() {
  const s = st.settings, list = upcoming();
  return `${heroHTML('', { slim: true })}
<main class="main">
  ${st.flash ? `<p class="notice" role="status">${ICON.check}${esc(st.flash)}</p>` : ''}
  <h1 class="title">Hi ${esc(st.link.firstName)}</h1>
  ${balanceHTML()}
  <section class="card" aria-labelledby="lessons-h" style="gap:4px">
    <div class="row between"><h2 class="h3" id="lessons-h">Your lessons</h2>${list.length ? `<span class="small muted">${esc(plural(list.length, 'lesson'))} booked</span>` : ''}</div>
    ${list.length ? lessonListHTML(list) : '<p class="muted" style="padding:8px 0">No lessons booked yet.</p>'}
    ${list.length ? '<p class="small muted" style="padding-top:6px">Tap a lesson to move it, cancel it, or add it to your calendar.</p>' : ''}
  </section>
  <button class="btn btn-ball" data-act="start">Book a lesson ${ICON.arrow}</button>
  ${textKJ() ? `<div class="grid2">
    <button class="btn btn-line btn-sm" data-act="history">${ICON.bill}Account history</button>
    ${textKJ('Text KJ', 'btn btn-line btn-sm')}
  </div>` : `<button class="btn btn-line btn-sm" data-act="history">${ICON.bill}Account history</button>`}
  ${s.location || s.hoursText ? `<div class="row where" style="align-items:flex-start"><span style="color:var(--gold-ink)">${ICON.pin}</span>
    <div class="stack-sm">${s.location ? `<p style="font-weight:600">${esc(s.location)}</p>` : ''}${s.hoursText ? `<p class="muted small">${esc(s.hoursText)}</p>` : ''}</div></div>` : ''}
</main>`;
}

function lessonScreen() {
  const l = st.lessons.find(x => x.id === st.viewing), s = st.settings;
  const [cls, words] = lessonStatus(l), word = dayWord(l.date);
  const pay = l.status !== 'paid' && l.method === 'venmo' && s.venmoHandle
    ? `<a class="btn btn-blue" href="${esc(venmoHref(s.venmoHandle, l.rate, `Coach KJ – ${l.lessonName} ${fmtDate(l.date, 'md')} ${fmtTime(l.time)}`))}">Pay ${esc(money(l.rate))} in Venmo</a>` : '';
  return `${barHTML({ back: { act: 'home', label: 'Back to my lessons' } })}
<main class="main">
  <div class="stack-sm"><p class="label">${word ? `${word}’s lesson` : 'Your lesson'}</p><h1 class="title">${esc(fmtDate(l.date, 'long'))}</h1>
    <p class="lt-big">${esc(timeRange(l))}</p></div>
  <section class="card" style="gap:10px">
    <div class="kv"><span>Lesson</span><span>${esc(l.lessonName)} · ${esc(l.minutes)} min</span></div>
    ${s.location ? `<div class="kv"><span>Where</span><span>${esc(s.location)}</span></div>` : ''}
    <div class="kv"><span>Payment</span><span class="lstat ${cls}">${esc(words)}</span></div>
  </section>
  ${pay}
  ${lessonActions(l)}
  <button class="btn btn-line" data-act="icsLesson" data-id="${esc(l.id)}">${ICON.cal}Add to my calendar</button>
  <p class="small muted center" style="margin-top:-8px">Your phone will remind you the day before and 1 hour before.</p>
  <p class="small muted">${esc(policyText(policy()))} ${esc(weatherText(s))}</p>
</main>`;
}

function billScreen() {
  return `${barHTML({ back: { act: 'home', label: 'Back' } })}
<main class="main">
  ${billCard(true)}
  <button class="btn btn-line" data-act="history">${ICON.bill}Every payment and credit</button>
</main>`;
}

function historyScreen() {
  return `${barHTML({ back: { act: 'home', label: 'Back' } })}
<main class="main">${accountCard(true)}</main>`;
}

function pickScreen() {
  const m = st.month || monthStart(todayStr());
  const first = dowOf(m), n = daysInMonth(m);
  const canPrev = m > monthStart(todayStr());
  const canNext = m < monthStart(addDays(todayStr(), 60));
  let cells = '';
  for (let i = 0; i < first; i++) cells += '<div class="day" aria-hidden="true"></div>';
  for (let d = 1; d <= n; d++) {
    const ds = addDays(m, d - 1);
    const list = times(ds);
    const open = !!(list && list.length);
    const full = !!(list && list.hasHours && !open);
    if (ds === st.date) cells += `<div class="day"><button aria-pressed="true" aria-label="${esc(fmtDate(ds, 'long'))}, selected">${d}<span class="dot"></span></button></div>`;
    else if (open) cells += `<div class="day"><button aria-pressed="false" data-act="day" data-d="${ds}" aria-label="${esc(fmtDate(ds, 'long'))}, has openings">${d}<span class="dot"></span></button></div>`;
    else cells += `<div class="day"><span class="off${full ? ' full' : ''}" ${full ? `aria-label="${esc(fmtDate(ds, 'long'))}, fully booked"` : ''}>${d}</span></div>`;
  }
  const list = st.date ? (times(st.date) || []) : [];
  const slots = list.map(x => x.taken
    ? `<button class="slot" disabled aria-label="${esc(fmtTime(x.t))}, taken">${esc(fmtTime(x.t))}</button>`
    : `<button class="slot" aria-pressed="${x.t === st.time}" data-act="time" data-t="${x.t}">${esc(fmtTime(x.t))}</button>`).join('');
  const ready = st.date && st.time;
  const mv = st.moving;
  return `${barHTML({ back: { act: 'home', label: 'Back' } })}
<main class="main">
  <div class="stack-sm"><p class="label">${mv ? 'Move your lesson' : 'Step 1 of 2'}</p><h1 class="title">${mv ? 'Pick a new day and time' : 'Pick a day and time'}</h1>
    ${mv ? `<p class="muted">Now: ${esc(fmtDate(mv.date))} · ${esc(fmtTime(mv.time))}</p>` : ''}</div>
  ${st.error ? `<p class="error" role="alert">${esc(st.error)}</p>` : ''}
  <section class="card" style="gap:8px">
    <div class="row between"><h2 class="h3">${esc(fmtDate(m, 'month'))}</h2>
      <div class="row" style="gap:4px">
        <button class="navbtn" data-act="month" data-n="-1" aria-label="Previous month" ${canPrev ? '' : 'disabled style="opacity:.35"'}>${ICON.back}</button>
        <button class="navbtn" data-act="month" data-n="1" aria-label="Next month" ${canNext ? '' : 'disabled style="opacity:.35"'}>${ICON.next}</button>
      </div></div>
    <div class="cal">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(x => `<span class="dow" aria-hidden="true">${x}</span>`).join('')}${st.busy ? '' : cells}</div>
    ${st.busy ? '<p class="loading" style="padding:30px">Loading open times…</p>' : ''}
    <div class="legend"><span><span class="dot" style="width:6px;height:6px;border-radius:3px;background:var(--ball)"></span>Openings</span><span><span style="text-decoration:line-through">13</span>Fully booked</span></div>
  </section>
  ${st.date && !st.busy ? `<section class="stack">
    <h2 class="label">Times on ${esc(fmtDate(st.date))}</h2>
    ${slots ? `<div class="slots q">${slots}</div>` : '<p class="empty">No times this day.</p>'}
  </section>` : ''}
  ${!st.busy && !st.date ? `<p class="empty">No open times right now. ${textKJ('Text KJ', 'link-btn')}</p>` : ''}
  <section class="card">
    <div class="stack-sm"><p class="label">${mv ? 'New time' : 'Your lesson'}</p><p class="h3">${esc(mv ? mv.lessonName : st.lesson.name)} · ${esc(mv ? mv.minutes : st.lesson.minutes)} min</p>
      <p class="muted">${ready ? `${esc(fmtDate(st.date))} · ${esc(fmtTime(st.time))}–${esc(fmtTime(endTime(st.time, lessonMinutes())))}` : 'Pick a day and time'}</p></div>
    <button class="btn btn-ball" data-act="${mv ? 'toMove' : 'toPay'}" ${ready ? '' : 'disabled'}>${mv ? 'Review the move' : 'Continue to payment'} ${ICON.arrow}</button>
  </section>
</main>`;
}

function payScreen() {
  const s = st.settings, rate = money(price()), c = credits();
  const opt = (id, title, sub, badge, cls = '') => `<button class="option" aria-pressed="${st.method === id}" data-act="method" data-m="${id}">
    <span class="radio"></span><span class="grow"><span class="t">${title}</span><span class="s">${sub}</span></span><span class="badge ${cls}">${badge}</span></button>`;
  const handle = venmoHandle(s.venmoHandle);
  const monthName = fmtDate(st.date, 'month').split(' ')[0];
  const cta = st.method === 'package' ? 'Book with a package lesson' : st.method === 'venmo' ? `Book & pay ${rate} with Venmo`
    : st.method === 'bill' ? `Book · add to my ${monthName} bill` : 'Book now, pay at lesson';
  const note = st.method === 'package' ? `Nothing to pay today. You'll have ${plural(c - 1, 'package lesson')} left.`
    : st.method === 'venmo' ? 'Next you’ll open Venmo with the amount and lesson date filled in.'
    : st.method === 'bill' ? 'Nothing to pay today. KJ sends one bill for the month, and you can see it on this page.'
    : 'Your spot is held. KJ marks it paid when you hand it over.';
  return `${barHTML({ back: { act: 'pick', label: 'Back to times' } })}
<main class="main">
  <div class="stack-sm"><p class="label">Step 2 of 2</p><h1 class="title">Pay and you're booked</h1></div>
  ${st.error ? `<p class="error" role="alert">${esc(st.error)}</p>` : ''}
  <section class="card" style="gap:10px">
    <div class="kv"><span>Lesson</span><span>${esc(st.lesson.name)} · ${esc(st.lesson.minutes)} min</span></div>
    <div class="kv"><span>When</span><span>${esc(fmtDate(st.date))} · ${esc(fmtTime(st.time))}–${esc(fmtTime(endTime(st.time, st.lesson.minutes)))}</span></div>
    ${s.location ? `<div class="kv"><span>Where</span><span>${esc(s.location)}</span></div>` : ''}
    <div class="divider"></div>
    <div class="kv" style="align-items:baseline"><span style="color:var(--ink);font-weight:700;font-size:17px">Price</span><span style="font-size:20px;font-weight:700">${rate}</span></div>
    <p class="small muted" style="text-align:right;margin-top:-6px">${esc(st.lesson.minutes)} min at ${esc(money(st.link.rate))}/hour</p>
  </section>
  ${balanceCard()}
  <section class="stack">
    <h2 class="label">How do you want to pay?</h2>
    ${c ? opt('package', 'Package lesson', `${plural(c, 'lesson')} left · already paid`, 'Prepaid', 'ball') : ''}
    ${opt('bill', 'Monthly bill', `Add to my ${esc(monthName)} bill · pay once for the month`, c ? 'Monthly' : 'Usual', c ? '' : 'ball')}
    ${handle ? opt('venmo', 'Venmo now', `Pay this lesson now · @${esc(handle)}`, 'Pay now') : ''}
    ${opt('cash', 'Cash', 'Pay at your lesson', 'At lesson')}
    ${opt('check', 'Check', `Payable to ${esc(s.checkName || 'Coach KJ')}`, 'At lesson')}
  </section>
  <section class="stack-sm" style="gap:8px">
    <button class="btn ${st.method === 'venmo' ? 'btn-blue' : 'btn-ball'}" data-act="confirm" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Booking…' : esc(cta)}</button>
    <p class="small muted center">${esc(note)}</p>
  </section>
  ${!c ? `<p class="center small muted">Coming often? ${textKJ('Ask KJ about a lesson package', 'link-btn', 'Hi KJ, I’m interested in a lesson package.') || 'Ask KJ about a lesson package.'}</p>` : ''}
  <p class="center small muted">${esc(policyText(policy()))}</p>
</main>`;
}

// Their balance while booking: package lessons, account credit, and what this month's bill comes to so far.
function balanceCard() {
  const c = credits(), mc = Number(st.link.moneyCredit) || 0;
  const [from, to] = monthRange(st.date || todayStr());
  const inMonth = x => x.date >= from && x.date <= to;
  const bill = monthBill(st.lessons.filter(inMonth), oldCancels().filter(inMonth), mc);
  const monthName = fmtDate(from, 'month').split(' ')[0];
  return `<section class="card" style="gap:10px" aria-labelledby="bal-h">
    <h2 class="h3" id="bal-h">Your balance</h2>
    ${c ? `<div class="kv"><span>Package lessons</span><span>${esc(plural(c, 'lesson'))} left</span></div>` : ''}
    <div class="kv"><span>Account credit</span><span style="color:${mc > 0 ? 'var(--paid)' : mc < 0 ? 'var(--owed)' : 'inherit'}">${mc > 0 ? esc(money(mc)) : mc < 0 ? `${esc(money(-mc))} extra charge` : '$0'}</span></div>
    <div class="kv"><span>${esc(monthName)} bill so far</span><span>${esc(money(bill.due))} due</span></div>
    <p class="small muted">${mc > 0 ? 'Your credit comes off your monthly bill automatically.' : 'Credits from cancellations or adjustments show here and come off your bill.'}</p>
  </section>`;
}

function moveConfirmScreen() {
  const mv = st.moving;
  return `${barHTML({ back: { act: 'pick', label: 'Back to times' } })}
<main class="main">
  <div class="stack-sm"><p class="label">Move your lesson</p><h1 class="title">Move it to this time?</h1></div>
  ${st.error ? `<p class="error" role="alert">${esc(st.error)}</p>` : ''}
  <section class="card" style="gap:10px">
    <div class="kv"><span>From</span><span style="text-decoration:line-through;color:var(--muted)">${esc(fmtDate(mv.date))} · ${esc(fmtTime(mv.time))}</span></div>
    <div class="kv"><span>To</span><span>${esc(fmtDate(st.date))} · ${esc(fmtTime(st.time))}</span></div>
    <div class="kv"><span>Payment</span><span>${mv.status === 'paid' ? 'Stays paid' : 'Same as before'}</span></div>
  </section>
  <button class="btn btn-ball" data-act="doMove" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Moving…' : 'Move my lesson'}</button>
  <button class="link-btn" data-act="home">Keep the original time</button>
</main>`;
}

function cancelConfirmScreen() {
  const l = st.cancelling;
  return `${barHTML({ back: { act: 'open', id: l.id, label: 'Back to this lesson' } })}
<main class="main">
  <div class="stack-sm"><p class="label">Cancel a lesson</p><h1 class="title">Cancel this lesson?</h1></div>
  ${st.error ? `<p class="error" role="alert">${esc(st.error)}</p>` : ''}
  <section class="card" style="gap:10px">
    <div class="kv"><span>When</span><span>${esc(fmtDate(l.date))} · ${esc(fmtTime(l.time))}</span></div>
    <div class="kv"><span>Lesson</span><span>${esc(l.lessonName)}</span></div>
    ${feeNow(l, st.cancelReason) ? `<div class="divider"></div><div class="kv"><span>Late-cancel charge</span><span>${feeNow(l, st.cancelReason)}% · ${l.paidMethod === 'package' ? 'uses your package lesson' : esc(money(chargeOf({ ...l, cancelled: true, feePercent: feeNow(l, st.cancelReason) })))}</span></div>
      <p class="small muted">${esc(policyText(policy()))} ${esc(weatherText(st.settings))}${l.paidMethod === 'package' ? '' : ' The charge goes on your bill.'}</p>`
      : `<p class="small muted">Free to cancel${st.cancelReason === 'weather' && feeNow(l) ? ' for weather' : ''}. ${l.paidMethod === 'package' ? 'Your package lesson goes back to you.' : 'It comes off your bill.'}</p>`}
  </section>
  <section class="stack"><h2 class="label">Reason</h2>
    <div class="chips" role="group" aria-label="Reason for cancelling">${REASONS.map(([k, r]) => `<button class="chip" aria-pressed="${st.cancelReason === k}" data-act="reason" data-r="${k}">${esc(r)}</button>`).join('')}</div>
    ${st.cancelReason === 'other' ? `<div class="field"><label for="cancel-note">What's up? (optional)</label><input id="cancel-note" maxlength="100" autocomplete="off" value="${esc(st.cancelNote)}"></div>` : ''}</section>
  <button class="btn btn-red" data-act="doCancel" ${st.busy || !st.cancelReason ? 'disabled' : ''}>${st.busy ? 'Cancelling…' : st.cancelReason ? 'Yes, cancel it' : 'Pick a reason to cancel'}</button>
  <button class="link-btn" data-act="open" data-id="${esc(l.id)}">Keep my lesson</button>
</main>`;
}

function doneScreen() {
  const s = st.settings, rate = money(price()), m = st.lastMethod;
  const when = `${fmtDate(st.date)} · ${fmtTime(st.time)}`;
  let payPart = '';
  if (m === 'package') {
    payPart = `<p>Paid with your package. <b>${esc(plural(credits(), 'package lesson'))} left.</b></p>`;
  } else if (m === 'bill') {
    payPart = `<p>Added to your <b>${esc(fmtDate(st.date, 'month').split(' ')[0])} bill</b>. Nothing to pay today.</p><p class="small muted">KJ sends one bill for the month. You can see it, and pay it, from this page anytime.</p>`;
  } else if (m === 'venmo') {
    const href = venmoHref(s.venmoHandle, price(), `Coach KJ – ${st.lesson.name} ${fmtDate(st.date, 'md')} ${fmtTime(st.time)}`);
    payPart = `<a class="btn btn-ball" href="${esc(href)}">Open Venmo · pay ${rate}</a><p class="small muted">Sends to @${esc(venmoHandle(s.venmoHandle))}. KJ confirms it and marks you paid.</p>`;
  } else if (m === 'cash') {
    payPart = `<p>Bring <b>${rate}</b> in cash to your lesson.</p>`;
  } else {
    payPart = `<p>Bring a check for <b>${rate}</b>, payable to ${esc(s.checkName || 'Coach KJ')}.</p>`;
  }
  return `${barHTML({})}
<main class="main">
  <section class="card dark center" style="align-items:center;gap:12px;padding:26px 20px">
    <svg class="check" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="30" fill="#C9A35B"/><path d="M19 33l9 9 17-19" stroke="#0F2A22" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <h1 class="brand" style="font-size:42px;line-height:1">You’re booked</h1>
    <p style="font-weight:600">${esc(when)} with Coach KJ</p>
    <p class="muted small">${esc(st.lesson.name)} · ${esc(st.lesson.minutes)} min${s.location ? ' · ' + esc(s.location) : ''}</p>
  </section>
  <section class="card">${payPart}</section>
  <button class="btn btn-line" data-act="ics">${ICON.cal}Add to my calendar</button>
  <p class="center small muted" style="margin-top:-8px">Your phone will remind you the day before and 1 hour before.</p>
  <button class="btn btn-line" data-act="home">See my lessons</button>
  <p class="center small muted">${esc(policyText(policy()))}</p>
</main>`;
}

function render() {
  let html;
  switch (st.step) {
    case 'home': html = homeScreen(); break;
    case 'lesson': html = st.lessons.some(l => l.id === st.viewing) ? lessonScreen() : homeScreen(); break;
    case 'bill': html = billScreen(); break;
    case 'history': html = historyScreen(); break;
    case 'pick': html = pickScreen(); break;
    case 'pay': html = payScreen(); break;
    case 'moveConfirm': html = moveConfirmScreen(); break;
    case 'cancelConfirm': html = cancelConfirmScreen(); break;
    case 'done': html = doneScreen(); break;
    case 'badlink': html = `${heroHTML('Tennis lessons')}<main class="main"><section class="card"><h1 class="h2">This booking link isn't working</h1>
      <p class="muted">Ask Coach KJ to text you a fresh link.</p>${textKJ('Text KJ', 'btn btn-ball')}</section></main>`; break;
    case 'error': html = `${barHTML({})}<main class="main"><section class="card"><h1 class="h2">Couldn't load the page</h1>
      <p class="muted">Check your connection and try again.</p><button class="btn btn-ball" onclick="location.reload()">Try again</button></section></main>`; break;
    default: html = '<p class="loading">Loading…</p>';
  }
  app.innerHTML = (isDemo ? demoBanner('Practice mode — sample data, saved only in this browser') : '') + html;
}

function go(step) { st.step = step; st.error = ''; if (step !== 'home') st.flash = ''; render(); window.scrollTo(0, 0); }

app.addEventListener('input', e => { if (e.target.id === 'cancel-note') st.cancelNote = e.target.value; });

app.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const act = el.dataset.act;
  if (el.tagName === 'A' && el.getAttribute('href') === '#') e.preventDefault();
  const lesson = el.dataset.id ? st.lessons.find(l => l.id === el.dataset.id) : null;
  if (act === 'start') { st.moving = null; st.flash = ''; startPicking(); }
  else if (act === 'home') { e.preventDefault(); st.moving = null; st.cancelling = null; go('home'); }
  else if (act === 'open' && lesson) { e.preventDefault(); st.moving = null; st.cancelling = null; st.viewing = lesson.id; go('lesson'); }
  else if (act === 'bill' || act === 'history') { st.showAll = false; go(act); }
  else if (act === 'pick') { e.preventDefault(); go('pick'); }
  else if (act === 'day') { st.date = el.dataset.d; st.time = null; render(); }
  else if (act === 'time') { st.time = el.dataset.t; render(); }
  else if (act === 'month') {
    st.busy = true; render();
    try { await loadMonth(addMonths(st.month, Number(el.dataset.n))); } catch (err) { st.error = 'Could not load that month.'; }
    st.busy = false; render();
  }
  else if (act === 'toPay') {
    if (!st.date || !st.time) return;
    if (credits() > 0) st.method = 'package';
    else if (st.method === 'package') st.method = 'bill';
    go('pay');
  }
  else if (act === 'toMove') { if (st.date && st.time) go('moveConfirm'); }
  else if (act === 'method') { st.method = el.dataset.m; render(); }
  else if (act === 'confirm') confirmBooking();
  else if (act === 'move' && lesson) { st.moving = lesson; st.flash = ''; startPicking(); }
  else if (act === 'cancel' && lesson) { st.cancelling = lesson; st.cancelReason = ''; st.cancelNote = ''; go('cancelConfirm'); }
  else if (act === 'allHist') { st.showAll = !st.showAll; render(); }
  else if (act === 'doMove') doMove();
  else if (act === 'reason') { st.cancelReason = el.dataset.r; render(); }
  else if (act === 'billMonth') { st.billMonth = addMonths(st.billMonth, Number(el.dataset.n)); render(); }
  else if (act === 'doCancel') doCancel();
  else if (act === 'ics') saveIcs(st.lesson.name, st.date, st.time, st.lesson.minutes);
  else if (act === 'icsLesson' && lesson) saveIcs(lesson.lessonName, lesson.date, lesson.time, lesson.minutes);
});

function saveIcs(name, date, time, minutes) {
  downloadFile('coach-kj-lesson.ics', icsText({ title: `Tennis with Coach KJ (${name})`, date, time, minutes,
    location: st.settings.location, description: `Your lessons: ${location.href.split('#')[0]}` }), 'text/calendar');
}

async function retakeTime(message) {
  st.time = null;
  await startPicking();
  st.error = message;
  render();
}

async function confirmBooking() {
  if (st.busy) return;
  st.busy = true; st.error = ''; render();
  try {
    await api.bookAsCustomer(token, st.link, { date: st.date, time: st.time, lessonTypeId: st.lesson.id, lessonName: st.lesson.name, minutes: Number(st.lesson.minutes) || 60, method: st.method });
    st.lastMethod = st.method;
    await refreshMine();
    st.busy = false; go('done');
  } catch (e) {
    console.error(e);
    st.busy = false;
    if (e && (e.code === 'permission-denied' || e.code === 'already-exists')) await retakeTime('Sorry, that time was just taken. Please pick another.');
    else { st.error = 'Something went wrong booking your lesson. Please try again, or text KJ.'; render(); }
  }
}

async function doMove() {
  if (st.busy || !st.moving) return;
  st.busy = true; st.error = ''; render();
  try {
    await api.moveLesson(token, st.link, st.moving, st.date, st.time);
    const msg = `Moved to ${fmtDate(st.date)} · ${fmtTime(st.time)}.`;
    st.moving = null; await refreshMine();
    st.busy = false; st.flash = msg; go('home');
  } catch (e) {
    console.error(e);
    st.busy = false;
    if (e && e.code === 'permission-denied') {
      if (feeNow(st.moving)) { st.error = `Moving online is free only up to ${freeUntil(policy())} hours before. Please text KJ to move it.`; render(); }
      else { st.step = 'pick'; await retakeTime('Sorry, that time was just taken. Please pick another.'); }
    } else { st.error = 'Couldn’t move your lesson. Please try again, or text KJ.'; render(); }
  }
}

async function doCancel() {
  if (st.busy || !st.cancelling) return;
  st.busy = true; st.error = ''; render();
  try {
    const l = st.cancelling, pct = feeNow(l, st.cancelReason);
    await api.cancelLesson(token, st.link, l, { category: st.cancelReason, note: st.cancelReason === 'other' ? st.cancelNote.trim() : '', pct });
    st.cancelling = null; await refreshMine();
    st.busy = false; st.flash = `Your ${fmtDate(l.date)} lesson is cancelled.`; go('home');
  } catch (e) {
    console.error(e);
    st.busy = false;
    st.error = e && e.code === 'permission-denied' ? 'This lesson can’t be cancelled online anymore. Please text KJ.' : 'Couldn’t cancel. Please try again, or text KJ.';
    render();
  }
}
