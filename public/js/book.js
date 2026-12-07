// Customer booking flow for a personal link: /c/<token>
import { getApi, isDemo } from './data.js';
import {
  esc, heroHTML, barHTML, ICON, parseDate, lessonById, todayStr, nowHM, addDays, dowOf, monthStart, addMonths, daysInMonth,
  fmtDate, fmtTime, endTime, slotKey, money, smsHref, venmoHref, venmoHandle, icsText, icsMany, downloadFile, hoursUntil,
  fmtStamp, eventText, withBalances, blockTimes, REASONS, monthRange, monthBill, billLines,
  priceFor, policyOf, policyFor, weatherText, feePctAt, freeUntil, policyText, chargeOf, demoBanner
} from './common.js';

const app = document.getElementById('app');
const token = decodeURIComponent((location.pathname.match(/\/c\/([^/?#]+)/) || [])[1] || new URLSearchParams(location.search).get('t') || '');
const st = {
  step: 'loading', settings: null, link: null, lesson: null, lessons: [], history: [], showAll: false, month: null, date: null, time: null, method: 'bill', cancelReason: '', cancelNote: '', billMonth: null, viewing: null, picks: [], lastPick: null, booked: [], failed: [],
  taken: new Set(), owners: {}, loaded: new Set(), planMonth: null, planSkip: new Set(), planLoading: false, weeklyDraft: [], progress: '', planError: false, payBack: null, busy: false, error: '', flash: '', moving: null, cancelling: null, lastMethod: null
};
let api;

init();
// A phone's Back button can show this page as it was left (old skips, old lessons). Load it fresh instead.
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

async function init() {
  try {
    api = await getApi();
    const [settings, link] = await Promise.all([api.getSettings(), token ? api.getLink(token) : null]);
    st.settings = settings;
    if (!link) { st.step = 'badlink'; return render(); }
    st.link = link;
    st.lesson = lessonById(settings, link.lessonTypeId);
    await refreshMine();
    st.planSkip = loadSkips();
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
// Lessons picked so far (booking several at once), and the 15-minute blocks they hold.
const pickedAt = (ds, t) => st.picks.some(p => p.date === ds && p.time === t);
const chosen = () => st.picks.filter(p => !p.skip).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
function heldBlocks() {
  const held = new Set();
  if (!st.moving) st.picks.forEach(p => blockTimes(p.time, lessonMinutes()).forEach(b => held.add(slotKey(p.date, b))));
  return held;
}
function times(ds) {
  const today = todayStr(), held = heldBlocks();
  if (ds < today || ds > addDays(today, 60)) return null;
  const hours = new Set(st.settings.blockedDays.includes(ds) ? [] : (st.settings.availability[String(dowOf(ds))] || []).map(h => h.slice(0, 2)));
  const out = [];
  if (!hours.size) return out;
  const mins = lessonMinutes(), now = nowHM();
  [...hours].sort().forEach(h => ['00', '15', '30', '45'].forEach(q => {
    const t = `${h}:${q}`;
    if (ds === today && t <= now) return;
    out.hasHours = true; // still time left that day (so a full day shows as "fully booked", a finished one doesn't)
    if (!st.moving && pickedAt(ds, t)) out.push({ t, picked: true });
    else if (blockTimes(t, mins).every(b => hours.has(b.slice(0, 2)) && !isTaken(ds, b) && !held.has(slotKey(ds, b)))) out.push({ t, taken: false });
  }));
  return out;
}
function hasOpening(ds) { const l = times(ds); return !!(l && l.length); }

async function loadMonth(m) {
  st.month = m;
  await loadSlots(m);
}

async function startPicking(target) {
  st.step = 'pick'; st.error = ''; st.busy = true; st.date = null; st.time = null; render(); window.scrollTo(0, 0);
  try {
    st.taken = new Set(); st.owners = {}; st.loaded = new Set();
    const today = todayStr(), startM = target && target > monthStart(today) ? target : monthStart(today);
    await loadMonth(startM);
    const from = startM > today ? startM : today;
    for (let d = from; d.slice(0, 7) === startM.slice(0, 7) && d <= addDays(today, 60); d = addDays(d, 1)) if (hasOpening(d)) { st.date = d; break; }
    if (!st.date && !target) { await loadMonth(addMonths(today, 1)); for (let i = 0; i <= 31; i++) { const d = addDays(st.month, i); if (hasOpening(d)) { st.date = d; break; } } }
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

// ---------- monthly schedule ----------
// The customer's usual weekly lessons (links/{token}.weekly). Each month they fill in as lessons to book,
// with the total and one Venmo payment. Any lesson can be skipped (−), and + adds more.
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekly = () => (Array.isArray(st.link.weekly) ? st.link.weekly : []).filter(x => x && DAYS[x.dow] && /^\d\d:\d\d$/.test(x.time || ''));
function weeklyText(list) {
  return list.map(x => `${DAYS[x.dow]}s · ${timeRange({ time: x.time, minutes: st.lesson.minutes })}`).join(' and ');
}
function dayHours(ds) {
  return new Set(st.settings.blockedDays.includes(ds) ? [] : (st.settings.availability[String(dowOf(ds))] || []).map(h => h.slice(0, 2)));
}
// Open for this customer: inside KJ's teaching hours, not booked or blocked, and not overlapping another planned lesson.
function fitsOpen(ds, t, mins, held) {
  const hours = dayHours(ds);
  return hours.size > 0 && blockTimes(t, mins).every(b => hours.has(b.slice(0, 2)) && !st.taken.has(slotKey(ds, b)) && !held.has(slotKey(ds, b)));
}
// Start times that fit on a weekday, for the schedule editor.
function startTimes(dow) {
  const hours = new Set((st.settings.availability[String(dow)] || []).map(h => h.slice(0, 2)));
  const mins = Number(st.lesson.minutes) || 60, out = [];
  [...hours].sort().forEach(h => ['00', '15', '30', '45'].forEach(q => {
    const t = `${h}:${q}`;
    if (blockTimes(t, mins).every(b => hours.has(b.slice(0, 2)))) out.push(t);
  }));
  return out;
}
async function loadSlots(m) {
  const slots = await api.getSlots(m, addDays(m, daysInMonth(m) - 1));
  slots.forEach(s => { const k = slotKey(s.date, s.time); st.taken.add(k); if (s.bookingId) st.owners[k] = s.bookingId; });
  st.loaded.add(m);
}
function ensurePlanSlots(m) {
  if (st.loaded.has(m) || st.planLoading) return;
  st.planLoading = true;
  loadSlots(m).catch(e => { console.error(e); st.loaded.add(m); st.planError = true; })
    .finally(() => { st.planLoading = false; if (st.step === 'home') render(); });
}
// Every usual lesson left in month m, each marked: book, skip (customer took it off), booked (already theirs),
// full (KJ isn't free then) or later (too far ahead to book yet).
function planItems(m) {
  const today = todayStr(), mins = Number(st.lesson.minutes) || 60, held = new Set(), out = [];
  weekly().forEach(x => {
    let d = addDays(m, (x.dow - dowOf(m) + 7) % 7);
    for (; d.slice(0, 7) === m.slice(0, 7); d = addDays(d, 7)) if (hoursUntil(d, x.time) > 0) out.push({ date: d, time: x.time });
  });
  out.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  return out.map(p => {
    const mine = st.lessons.find(l => !l.cancelled && l.date === p.date && l.time === p.time);
    if (mine) return { ...p, state: 'booked' };
    if (p.date > addDays(today, 60)) return { ...p, state: 'later' };
    if (!fitsOpen(p.date, p.time, mins, held)) return { ...p, state: 'full' };
    if (st.planSkip.has(p.date + ' ' + p.time)) return { ...p, state: 'skip' };
    blockTimes(p.time, mins).forEach(b => held.add(slotKey(p.date, b)));
    return { ...p, state: 'book' };
  });
}
const SKIP_KEY = `kj-skips-${token}${isDemo ? '-demo' : ''}`;
function loadSkips() {
  try {
    const today = todayStr();
    return new Set((JSON.parse(localStorage.getItem(SKIP_KEY) || '[]') || []).filter(k => typeof k === 'string' && k.slice(0, 10) >= today));
  } catch { return new Set(); }
}
function saveSkips() { try { localStorage.setItem(SKIP_KEY, JSON.stringify([...st.planSkip])); } catch { /* this browser won't keep it */ } }
const planMonths = () => { const cur = monthStart(todayStr()); return [cur, addMonths(cur, 1)]; };

function planHTML() {
  const w = weekly();
  if (!w.length) return `<section class="card plan" aria-labelledby="plan-h">
    <h2 class="h3" id="plan-h">Monthly schedule</h2>
    <p class="muted">Play the same time every week? Set it once. Each month your lessons fill in with the total, ready to pay in Venmo.</p>
    <button class="btn btn-ball" data-act="editWeekly">${ICON.cal}Set my monthly schedule</button>
  </section>`;
  const [cur, next] = planMonths();
  if (!st.planMonth) st.planMonth = planItems(cur).some(i => i.state !== 'booked') ? cur : next;
  const m = st.planMonth, mName = fmtDate(m, 'month').split(' ')[0];
  ensurePlanSlots(m);
  const loading = !st.loaded.has(m);
  const items = loading ? [] : planItems(m), toBook = items.filter(i => i.state === 'book');
  const each = price(), total = each * toBook.length;
  const row = i => {
    const when = `<span class="grow"><b>${esc(fmtDate(i.date))}</b> · ${esc(timeRange({ time: i.time, minutes: st.lesson.minutes }))}</span>`;
    const key = esc(i.date + ' ' + i.time), label = esc(`${fmtDate(i.date)} ${fmtTime(i.time)}`);
    if (i.state === 'book') return `<li>${when}<span class="pp">${esc(money(each))}</span><button class="pm" data-act="planSkip" data-k="${key}" aria-label="Skip ${label}">−</button></li>`;
    if (i.state === 'skip') return `<li class="off">${when}<span class="pp">Skipped</span><button class="pm plus" data-act="planSkip" data-k="${key}" aria-label="Add ${label} back">+</button></li>`;
    if (i.state === 'booked') return `<li class="done">${when}<span class="lstat paid">${ICON.check}Booked</span></li>`;
    if (i.state === 'full') return `<li class="off">${when}<span class="pp">KJ isn’t free</span></li>`;
    return `<li class="off">${when}<span class="pp">Opens later</span></li>`;
  };
  const method = toBook.length && credits() >= toBook.length ? 'package' : venmoHandle(st.settings.venmoHandle) ? 'venmo' : 'bill';
  const cta = method === 'package' ? `Book with ${plural(toBook.length, 'package lesson')}`
    : method === 'venmo' ? `Book & pay ${money(total)} in Venmo` : `Book ${plural(toBook.length, 'lesson')} · add to my bill`;
  return `<section class="card plan" aria-labelledby="plan-h">
    <div class="row between"><h2 class="h3" id="plan-h">Monthly schedule</h2><button class="link-btn" style="padding:4px 0" data-act="editWeekly">Change</button></div>
    <p class="small muted" style="margin-top:-6px">${esc(weeklyText(w))}</p>
    <div class="seg two" role="group" aria-label="Month">${[cur, next].map(x => `<button aria-pressed="${x === m}" data-act="planMonth" data-m="${x}">${esc(fmtDate(x, 'month').split(' ')[0])}</button>`).join('')}</div>
    ${st.error && st.step === 'home' ? `<p class="error" role="alert">${esc(st.error)}</p>` : ''}
    ${loading ? '<p class="loading" style="padding:16px">Checking KJ’s schedule…</p>'
      : items.length ? `<ul class="picklist planlist">${items.map(row).join('')}</ul>` : `<p class="muted">No more ${esc(DAYS[w[0].dow])}s left in ${esc(mName)}.</p>`}
    ${loading ? '' : `<button class="addone" data-act="planAdd">${ICON.plus}Add a lesson</button>`}
    ${toBook.length ? `<div class="divider"></div>
      <div class="kv total"><span>${esc(mName)} · ${esc(plural(toBook.length, 'lesson'))}</span><span>${esc(money(total))}</span></div>
      <button class="btn ${method === 'venmo' ? 'btn-blue' : 'btn-ball'}" data-act="planPay">${esc(cta)} ${ICON.arrow}</button>
      <p class="small muted center">Next you’ll check the lessons and how to pay. Nothing is booked until you confirm.</p>`
      : !loading && items.some(i => i.state === 'booked') ? `<p class="notice">${ICON.check}${esc(mName)} is booked.${m === cur ? ' Tap ' + esc(fmtDate(next, 'month').split(' ')[0]) + ' to plan ahead.' : ''}</p>` : ''}
  </section>`;
}

function scheduleScreen() {
  const d = st.weeklyDraft;
  const days = DAYS.map((n, i) => [i, n]).filter(([i]) => startTimes(i).length);
  const rows = d.map((x, i) => `<div class="wkrow">
      <div class="field"><label for="wk-d-${i}">Day</label><select id="wk-d-${i}" data-wk="${i}" data-f="dow">${days.map(([v, n]) => `<option value="${v}" ${v === x.dow ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="field"><label for="wk-t-${i}">Time</label><select id="wk-t-${i}" data-wk="${i}" data-f="time">${startTimes(x.dow).map(t => `<option value="${t}" ${t === x.time ? 'selected' : ''}>${esc(fmtTime(t))}</option>`).join('')}</select></div>
      <button class="mini" data-act="wkRemove" data-i="${i}" aria-label="Remove ${esc(DAYS[x.dow])}">✕</button></div>`).join('');
  return `${barHTML({ back: { act: 'home', label: 'Back' } })}
<main class="main">
  <div class="stack-sm"><p class="label">Monthly schedule</p><h1 class="title">Your usual lessons</h1>
    <p class="muted">Pick the day and time you play each week. Every month they fill in for you with the total to pay. You can still skip or add lessons any month.</p></div>
  ${st.error ? `<p class="error" role="alert">${esc(st.error)}</p>` : ''}
  <section class="card">
    ${rows || '<p class="muted">No days yet.</p>'}
    ${d.length < 3 ? `<button class="addone" data-act="wkAdd">${ICON.plus}Add ${d.length ? 'another day' : 'a day'}</button>` : ''}
    <p class="small muted">${esc(st.lesson.name)} · ${esc(st.lesson.minutes)} min · ${esc(money(price()))} each</p>
  </section>
  <button class="btn btn-ball" data-act="saveWeekly" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Saving…' : 'Save my schedule'}</button>
  ${weekly().length ? '<button class="link-btn" data-act="clearWeekly">Clear my schedule</button>' : ''}
</main>`;
}
function newWeeklyRow() {
  const used = new Set(st.weeklyDraft.map(x => x.dow));
  const dow = [2, 4, 1, 3, 5, 6, 0].find(i => !used.has(i) && startTimes(i).length) ?? [0, 1, 2, 3, 4, 5, 6].find(i => startTimes(i).length);
  const prev = st.weeklyDraft[st.weeklyDraft.length - 1], ts = startTimes(dow);
  return { dow, time: prev && ts.includes(prev.time) ? prev.time : ts.find(t => t >= '16:00') || ts[0] };
}
async function saveWeekly(list) {
  st.busy = true; st.error = ''; render();
  try {
    const clean = list.map(x => ({ dow: Number(x.dow), time: x.time }));
    await api.setWeekly(token, clean);
    st.link.weekly = clean;
    st.planMonth = null; st.planSkip = new Set(); saveSkips();
    st.busy = false; st.flash = clean.length ? 'Saved. Your lessons fill in every month.' : 'Your monthly schedule is cleared.'; go('home');
  } catch (e) {
    console.error(e); st.busy = false; st.error = 'Couldn’t save your schedule. Please try again.'; render();
  }
}

// ---------- screens ----------
function homeScreen() {
  const s = st.settings, list = upcoming();
  return `${heroHTML('', { slim: true })}
<main class="main">
  ${st.flash ? `<p class="notice" role="status">${ICON.check}${esc(st.flash)}</p>` : ''}
  <h1 class="title">Hi ${esc(st.link.firstName)}</h1>
  ${planHTML()}
  ${balanceHTML()}
  <section class="card" aria-labelledby="lessons-h" style="gap:4px">
    <div class="row between"><h2 class="h3" id="lessons-h">Your lessons</h2>${list.length ? `<span class="small muted">${esc(plural(list.length, 'lesson'))} booked</span>` : ''}</div>
    ${list.length ? lessonListHTML(list) : '<p class="muted" style="padding:8px 0">No lessons booked yet.</p>'}
    ${list.length ? '<p class="small muted" style="padding-top:6px">Tap a lesson to move it, cancel it, or add it to your calendar.</p>' : ''}
  </section>
  <button class="btn ${weekly().length ? 'btn-line' : 'btn-ball'}" data-act="start">Book ${weekly().length ? 'a single' : 'a'} lesson ${ICON.arrow}</button>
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

// Weekly repeats of the last time picked, for the rest of that month: same weekday, same time, still open.
function weeklyMore() {
  const lp = st.lastPick;
  if (!lp || st.moving || !st.month || lp.date.slice(0, 7) !== st.month.slice(0, 7)) return [];
  const out = [];
  for (let d = addDays(lp.date, 7); d.slice(0, 7) === lp.date.slice(0, 7); d = addDays(d, 7)) {
    const list = times(d);
    if (list && list.some(x => x.t === lp.time && !x.picked)) out.push(d);
  }
  return out;
}
const MAX_PICKS = 12;

function pickScreen() {
  const m = st.month || monthStart(todayStr());
  const first = dowOf(m), n = daysInMonth(m);
  const canPrev = m > monthStart(todayStr());
  const canNext = m < monthStart(addDays(todayStr(), 60));
  const mv = st.moving;
  let cells = '';
  for (let i = 0; i < first; i++) cells += '<div class="day" aria-hidden="true"></div>';
  for (let d = 1; d <= n; d++) {
    const ds = addDays(m, d - 1);
    const list = times(ds);
    const open = !!(list && list.length);
    const full = !!(list && list.hasHours && !open);
    const np = mv ? 0 : st.picks.filter(p => p.date === ds).length;
    const pk = np ? ' class="picked"' : '', pkText = np ? `, ${plural(np, 'lesson')} picked` : '';
    if (ds === st.date) cells += `<div class="day"><button${pk} aria-pressed="true" aria-label="${esc(fmtDate(ds, 'long'))}, selected${pkText}">${d}<span class="dot"></span></button></div>`;
    else if (open) cells += `<div class="day"><button${pk} aria-pressed="false" data-act="day" data-d="${ds}" aria-label="${esc(fmtDate(ds, 'long'))}, has openings${pkText}">${d}<span class="dot"></span></button></div>`;
    else cells += `<div class="day"><span class="off${full ? ' full' : ''}" ${full ? `aria-label="${esc(fmtDate(ds, 'long'))}, fully booked"` : ''}>${d}</span></div>`;
  }
  const list = st.date ? (times(st.date) || []) : [];
  const slots = list.map(x => mv
    ? `<button class="slot" aria-pressed="${x.t === st.time}" data-act="time" data-t="${x.t}">${esc(fmtTime(x.t))}</button>`
    : x.picked
      ? `<button class="slot" aria-pressed="true" data-act="time" data-t="${x.t}" aria-label="${esc(fmtTime(x.t))}, picked. Tap to remove.">✓ ${esc(fmtTime(x.t))}</button>`
      : `<button class="slot" aria-pressed="false" data-act="time" data-t="${x.t}">${esc(fmtTime(x.t))}</button>`).join('');
  const head = `${barHTML({ back: { act: 'home', label: 'Back' } })}
<main class="main">
  <div class="stack-sm"><p class="label">${mv ? 'Move your lesson' : 'Step 1 of 2'}</p><h1 class="title">${mv ? 'Pick a new day and time' : 'Pick your lessons'}</h1>
    <p class="muted">${mv ? `Now: ${esc(fmtDate(mv.date))} · ${esc(fmtTime(mv.time))}` : 'Tap a time to add it. Add one lesson or plan out the whole month.'}</p></div>
  ${st.error ? `<p class="error" role="alert">${esc(st.error)}</p>` : ''}
  <section class="card" style="gap:8px">
    <div class="row between"><h2 class="h3">${esc(fmtDate(m, 'month'))}</h2>
      <div class="row" style="gap:4px">
        <button class="navbtn" data-act="month" data-n="-1" aria-label="Previous month" ${canPrev ? '' : 'disabled style="opacity:.35"'}>${ICON.back}</button>
        <button class="navbtn" data-act="month" data-n="1" aria-label="Next month" ${canNext ? '' : 'disabled style="opacity:.35"'}>${ICON.next}</button>
      </div></div>
    <div class="cal">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(x => `<span class="dow" aria-hidden="true">${x}</span>`).join('')}${st.busy ? '' : cells}</div>
    ${st.busy ? '<p class="loading" style="padding:30px">Loading open times…</p>' : ''}
    <div class="legend"><span><span class="dot" style="width:6px;height:6px;border-radius:3px;background:var(--ball)"></span>Openings</span>${mv ? '' : '<span><span class="ring"></span>Picked</span>'}<span><span style="text-decoration:line-through">13</span>Fully booked</span></div>
  </section>
  ${st.date && !st.busy ? `<section class="stack">
    <h2 class="label">Times on ${esc(fmtDate(st.date))}</h2>
    ${slots ? `<div class="slots q">${slots}</div>` : '<p class="empty">No times this day.</p>'}
  </section>` : ''}
  ${!st.busy && !st.date ? `<p class="empty">No open times right now. ${textKJ('Text KJ', 'link-btn')}</p>` : ''}`;

  if (mv) {
    const ready = st.date && st.time;
    return `${head}
  <section class="card">
    <div class="stack-sm"><p class="label">New time</p><p class="h3">${esc(mv.lessonName)} · ${esc(mv.minutes)} min</p>
      <p class="muted">${ready ? `${esc(fmtDate(st.date))} · ${esc(fmtTime(st.time))}–${esc(fmtTime(endTime(st.time, lessonMinutes())))}` : 'Pick a day and time'}</p></div>
    <button class="btn btn-ball" data-act="toMove" ${ready ? '' : 'disabled'}>Review the move ${ICON.arrow}</button>
  </section>
</main>`;
  }

  const more = weeklyMore(), lp = st.lastPick;
  const repeat = more.length && st.picks.length < MAX_PICKS
    ? `<button class="btn btn-line" data-act="repeat">${ICON.cal}Add every ${esc(fmtDate(lp.date, 'long').split(',')[0])} at ${esc(fmtTime(lp.time))} this month (+${more.length})</button>` : '';
  const picks = chosen(), each = price(), total = each * picks.length;
  return `${head}
  ${repeat}
  <section class="card" aria-labelledby="picks-h" style="gap:4px">
    <div class="row between"><h2 class="h3" id="picks-h">Lessons to book</h2>${picks.length ? `<span class="small muted">${esc(st.lesson.name)} · ${esc(st.lesson.minutes)} min</span>` : ''}</div>
    ${picks.length ? `<ul class="picklist">${picks.map(p => `<li><span class="grow"><b>${esc(fmtDate(p.date))}</b> · ${esc(timeRange({ time: p.time, minutes: lessonMinutes() }))}</span>
        <span class="pp">${esc(money(each))}</span>
        <button class="mini" data-act="unpick" data-d="${p.date}" data-t="${p.time}" aria-label="Remove ${esc(fmtDate(p.date))} ${esc(fmtTime(p.time))}">✕</button></li>`).join('')}</ul>
      <div class="kv total"><span>Total · ${esc(plural(picks.length, 'lesson'))}</span><span>${esc(money(total))}</span></div>`
      : '<p class="muted" style="padding:6px 0">Nothing yet. Tap a time above to add it.</p>'}
  </section>
  ${picks.length ? `<div class="pickbar"><span class="grow"><b>${esc(plural(picks.length, 'lesson'))}</b><span>${esc(money(total))}</span></span>
    <button class="btn btn-ball" data-act="toPay">Review &amp; pay ${ICON.arrow}</button></div>` : ''}
</main>`;
}

function payScreen() {
  const s = st.settings, c = credits(), each = price();
  const all = st.picks.slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const picks = chosen(), n = picks.length, total = money(each * n), handle = venmoHandle(s.venmoHandle);
  const pkgOk = c >= n && n > 0;
  const opt = (id, title, sub, badge, cls = '', off = false) => `<button class="option" aria-pressed="${st.method === id}" data-act="method" data-m="${id}" ${off ? 'disabled style="opacity:.5"' : ''}>
    <span class="radio"></span><span class="grow"><span class="t">${title}</span><span class="s">${sub}</span></span><span class="badge ${cls}">${badge}</span></button>`;
  const lessonsWord = n === 1 ? 'lesson' : `${n} lessons`;
  const cta = !n ? 'Pick at least one lesson'
    : st.method === 'package' ? `Book with ${plural(n, 'package lesson')}`
    : st.method === 'venmo' ? `Book & pay ${total} in Venmo`
    : st.method === 'bill' ? `Book ${lessonsWord} · add to my bill` : `Book ${lessonsWord}, pay at the lesson${n === 1 ? '' : 's'}`;
  const note = st.method === 'package' ? `Nothing to pay today. You'll have ${plural(c - n, 'package lesson')} left.`
    : st.method === 'venmo' ? `Next you’ll open Venmo with ${total} and the lesson dates filled in.`
    : st.method === 'bill' ? 'Nothing to pay today. KJ sends one bill for the month, and you can see it on your page.'
    : `Your spot${n === 1 ? ' is' : 's are'} held. Bring ${money(each)} to each lesson. KJ marks it paid when you hand it over.`;
  return `${barHTML({ back: st.payBack === 'home' ? { act: 'home', label: 'Back to my page' } : { act: 'pick', label: 'Back to times' } })}
<main class="main">
  <div class="stack-sm"><p class="label">${st.payBack === 'home' ? `${esc(fmtDate(st.month || picks[0]?.date || todayStr(), 'month').split(' ')[0])} lessons` : 'Step 2 of 2'}</p><h1 class="title">Review and pay</h1></div>
  ${st.error ? `<p class="error" role="alert">${esc(st.error)}</p>` : ''}
  <section class="card" style="gap:6px" aria-labelledby="rev-h">
    <div class="row between"><h2 class="h3" id="rev-h">Your lessons</h2><span class="small muted">${esc(st.lesson.name)} · ${esc(st.lesson.minutes)} min</span></div>
    <ul class="picklist">${all.map(p => `<li><button class="checkline" role="checkbox" aria-checked="${!p.skip}" data-act="skip" data-d="${p.date}" data-t="${p.time}">
        <span class="box" aria-hidden="true">${p.skip ? '' : ICON.check}</span>
        <span class="grow"><b>${esc(fmtDate(p.date))}</b> · ${esc(timeRange({ time: p.time, minutes: lessonMinutes() }))}</span>
        <span class="pp">${p.skip ? '–' : esc(money(each))}</span></button></li>`).join('')}</ul>
    <button class="addone" data-act="addMore">${ICON.plus}Add more lessons</button>
    <div class="divider"></div>
    <div class="kv total"><span>Total · ${esc(plural(n, 'lesson'))}</span><span>${esc(total)}</span></div>
    <p class="small muted" style="text-align:right">${esc(st.lesson.minutes)} min at ${esc(money(st.link.rate))}/hour = ${esc(money(each))} each</p>
  </section>
  <section class="stack">
    <h2 class="label">How do you want to pay?</h2>
    ${handle ? opt('venmo', 'Venmo now', `Pay ${esc(total)} now · @${esc(handle)}`, 'Pay now', 'ball') : ''}
    ${c ? opt('package', 'Package lessons', pkgOk ? `${plural(c, 'lesson')} left · already paid` : `You have ${plural(c, 'lesson')} left. Pick ${c} or fewer to use them.`, 'Prepaid', '', !pkgOk) : ''}
    ${opt('bill', 'Monthly bill', 'Add to my bill · pay once for the month', 'Later')}
    ${opt('cash', 'Cash', 'Pay at each lesson', 'At lesson')}
    ${opt('check', 'Check', `Payable to ${esc(s.checkName || 'Coach KJ')}`, 'At lesson')}
  </section>
  ${balanceCard()}
  <section class="stack-sm" style="gap:8px">
    <button class="btn ${st.method === 'venmo' ? 'btn-blue' : 'btn-ball'}" data-act="confirm" ${st.busy || !n ? 'disabled' : ''}>${st.busy ? `Booking… ${st.progress || ''}` : esc(cta)}</button>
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

// After booking: what was booked, and one Venmo link for the total when paying now.
function venmoNote(list) {
  const days = list.map(p => fmtDate(p.date, 'md')).join(', ');
  const note = `Coach KJ – ${list.length === 1 ? st.lesson.name : plural(list.length, 'lesson')} ${days}`;
  return note.length > 280 ? note.slice(0, 277) + '…' : note;
}
function doneScreen() {
  const s = st.settings, m = st.lastMethod, list = st.booked, n = list.length, each = price(), total = money(each * n);
  let payPart = '';
  if (m === 'package') {
    payPart = `<p>Paid with your package. <b>${esc(plural(credits(), 'package lesson'))} left.</b></p>`;
  } else if (m === 'bill') {
    payPart = `<p>Added to your <b>monthly bill</b>. Nothing to pay today.</p><p class="small muted">KJ sends one bill for the month. You can see it, and pay it, from your page anytime.</p>`;
  } else if (m === 'venmo') {
    payPart = `<div class="kv total"><span>Total</span><span>${esc(total)}</span></div>
      <a class="btn btn-ball" href="${esc(venmoHref(s.venmoHandle, each * n, venmoNote(list)))}">Pay ${esc(total)} in Venmo</a>
      <p class="small muted">Sends to @${esc(venmoHandle(s.venmoHandle))} with your lesson dates in the note. KJ confirms it and marks you paid.</p>`;
  } else if (m === 'cash') {
    payPart = `<p>Bring <b>${esc(money(each))}</b> in cash to ${n === 1 ? 'your lesson' : 'each lesson'}.</p>`;
  } else {
    payPart = `<p>Bring a check for <b>${esc(money(each))}</b> to ${n === 1 ? 'your lesson' : 'each lesson'}, payable to ${esc(s.checkName || 'Coach KJ')}.</p>`;
  }
  return `${barHTML({})}
<main class="main">
  <section class="card dark center" style="align-items:center;gap:12px;padding:26px 20px">
    <svg class="check" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="30" fill="#C9A35B"/><path d="M19 33l9 9 17-19" stroke="#0F2A22" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <h1 class="brand" style="font-size:42px;line-height:1">You’re booked</h1>
    <p style="font-weight:600">${n === 1 ? `${esc(fmtDate(list[0].date))} · ${esc(fmtTime(list[0].time))} with Coach KJ` : `${esc(plural(n, 'lesson'))} with Coach KJ`}</p>
    <p class="muted small">${esc(st.lesson.name)} · ${esc(st.lesson.minutes)} min${s.location ? ' · ' + esc(s.location) : ''}</p>
  </section>
  ${st.failed.length ? `<p class="error" role="alert">${esc(st.failed.map(p => `${fmtDate(p.date)} · ${fmtTime(p.time)}`).join(', '))} ${st.failed.length === 1 ? 'was' : 'were'} just taken, so ${st.failed.length === 1 ? 'it wasn’t' : 'they weren’t'} booked.</p>` : ''}
  ${n > 1 ? `<section class="card" style="gap:4px"><h2 class="h3">Your new lessons</h2><ul class="picklist">${list.map(p => `<li><span class="grow"><b>${esc(fmtDate(p.date))}</b> · ${esc(timeRange({ time: p.time, minutes: lessonMinutes() }))}</span><span class="pp">${m === 'package' ? 'Package' : esc(money(each))}</span></li>`).join('')}</ul></section>` : ''}
  <section class="card">${payPart}</section>
  <button class="btn btn-line" data-act="ics">${ICON.cal}Add ${n === 1 ? 'it' : 'them'} to my calendar</button>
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
    case 'schedule': html = scheduleScreen(); break;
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
app.addEventListener('change', e => {
  const i = e.target.dataset.wk, x = i != null && st.weeklyDraft[i];
  if (!x) return;
  if (e.target.dataset.f === 'dow') { x.dow = Number(e.target.value); const ts = startTimes(x.dow); if (!ts.includes(x.time)) x.time = ts[0]; }
  else x.time = e.target.value;
  render();
});

app.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const act = el.dataset.act;
  if (el.tagName === 'A' && el.getAttribute('href') === '#') e.preventDefault();
  const lesson = el.dataset.id ? st.lessons.find(l => l.id === el.dataset.id) : null;
  if (act === 'start') { st.moving = null; st.flash = ''; st.picks = []; st.lastPick = null; st.method = null; startPicking(); }
  else if (act === 'home') { e.preventDefault(); st.moving = null; st.cancelling = null; go('home'); }
  else if (act === 'open' && lesson) { e.preventDefault(); st.moving = null; st.cancelling = null; st.viewing = lesson.id; go('lesson'); }
  else if (act === 'bill' || act === 'history') { st.showAll = false; go(act); }
  // monthly schedule
  else if (act === 'planMonth') { st.planMonth = el.dataset.m; st.error = ''; render(); }
  else if (act === 'planSkip') { const k = el.dataset.k; if (st.planSkip.has(k)) st.planSkip.delete(k); else st.planSkip.add(k); saveSkips(); render(); }
  else if (act === 'planPay' || act === 'planAdd') {
    const items = planItems(st.planMonth).filter(i => i.state === 'book').map(({ date, time }) => ({ date, time }));
    st.moving = null; st.flash = ''; st.error = ''; st.picks = items; st.lastPick = null; st.method = null;
    if (act === 'planAdd') { st.payBack = null; return startPicking(st.planMonth); }
    if (!items.length) return;
    // Review first: the lessons with checkboxes, the total and how to pay. Booking happens only on that screen.
    st.method = defaultMethod(); st.month = st.planMonth; st.date = items[0].date; st.payBack = 'home'; go('pay');
  }
  else if (act === 'addMore') { st.payBack = null; const f = chosen()[0] || st.picks[0]; startPicking(f ? monthStart(f.date) : undefined); }
  else if (act === 'editWeekly') { st.weeklyDraft = weekly().map(x => ({ ...x })); if (!st.weeklyDraft.length) st.weeklyDraft.push(newWeeklyRow()); go('schedule'); }
  else if (act === 'wkAdd') { if (st.weeklyDraft.length < 3) st.weeklyDraft.push(newWeeklyRow()); render(); }
  else if (act === 'wkRemove') { st.weeklyDraft.splice(Number(el.dataset.i), 1); render(); }
  else if (act === 'saveWeekly') { if (!st.weeklyDraft.length) { st.error = 'Add a day first, or tap Clear my schedule.'; return render(); } saveWeekly(st.weeklyDraft); }
  else if (act === 'clearWeekly') saveWeekly([]);
  else if (act === 'pick') { e.preventDefault(); go('pick'); }
  else if (act === 'day') { st.date = el.dataset.d; st.time = null; render(); }
  else if (act === 'time') {
    const t = el.dataset.t;
    if (st.moving) { st.time = t; return render(); }
    const i = st.picks.findIndex(p => p.date === st.date && p.time === t);
    if (i >= 0) { st.picks.splice(i, 1); if (st.lastPick && st.lastPick.date === st.date && st.lastPick.time === t) st.lastPick = null; }
    else if (st.picks.length >= MAX_PICKS) st.error = `You can book up to ${MAX_PICKS} lessons at a time.`;
    else { st.picks.push({ date: st.date, time: t }); st.lastPick = { date: st.date, time: t }; st.error = ''; }
    render();
  }
  else if (act === 'unpick') { st.picks = st.picks.filter(p => !(p.date === el.dataset.d && p.time === el.dataset.t)); if (st.lastPick && st.lastPick.date === el.dataset.d && st.lastPick.time === el.dataset.t) st.lastPick = null; render(); }
  else if (act === 'repeat') { const lp = st.lastPick; weeklyMore().slice(0, MAX_PICKS - st.picks.length).forEach(d => st.picks.push({ date: d, time: lp.time })); st.lastPick = null; render(); }
  else if (act === 'skip') {
    const p = st.picks.find(x => x.date === el.dataset.d && x.time === el.dataset.t);
    if (p) p.skip = !p.skip;
    if (st.method === 'package' && credits() < chosen().length) st.method = defaultMethod();
    render();
  }
  else if (act === 'month') {
    st.busy = true; render();
    try { await loadMonth(addMonths(st.month, Number(el.dataset.n))); } catch (err) { st.error = 'Could not load that month.'; }
    st.busy = false; render();
  }
  else if (act === 'toPay') {
    if (!chosen().length) return;
    st.payBack = null;
    if (!st.method || (st.method === 'package' && credits() < chosen().length)) st.method = defaultMethod();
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
  else if (act === 'ics') downloadFile('coach-kj-lessons.ics', icsMany(st.booked.map(p => icsEvent(st.lesson.name, p.date, p.time, st.lesson.minutes))), 'text/calendar');
  else if (act === 'icsLesson' && lesson) saveIcs(lesson.lessonName, lesson.date, lesson.time, lesson.minutes);
});

function icsEvent(name, date, time, minutes) {
  return { title: `Tennis with Coach KJ (${name})`, date, time, minutes, location: st.settings.location, description: `Your lessons: ${location.href.split('#')[0]}` };
}
function saveIcs(name, date, time, minutes) { downloadFile('coach-kj-lesson.ics', icsText(icsEvent(name, date, time, minutes)), 'text/calendar'); }
// Package if it covers every lesson, else Venmo now (pay the total), else the monthly bill.
function defaultMethod() {
  const n = chosen().length;
  return n && credits() >= n ? 'package' : venmoHandle(st.settings.venmoHandle) ? 'venmo' : 'bill';
}

async function retakeTime(message) {
  st.time = null;
  await startPicking();
  st.error = message;
  render();
}

async function confirmBooking() {
  const list = chosen();
  if (st.busy || !list.length) return;
  if (st.method === 'package' && credits() < list.length) { st.error = `You have ${plural(credits(), 'package lesson')} left. Remove some lessons or pick another way to pay.`; return render(); }
  st.busy = true; st.error = ''; render();
  const booked = [], failed = [];
  let otherError = false;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    st.progress = list.length > 1 ? `${i + 1} of ${list.length}` : ''; render();
    try {
      await api.bookAsCustomer(token, st.link, { date: p.date, time: p.time, lessonTypeId: st.lesson.id, lessonName: st.lesson.name, minutes: Number(st.lesson.minutes) || 60, method: st.method });
      booked.push(p);
    } catch (e) {
      console.error(e); failed.push(p);
      if (!(e && (e.code === 'permission-denied' || e.code === 'already-exists'))) otherError = true;
    }
  }
  st.busy = false; st.progress = '';
  if (!booked.length) {
    if (otherError) { st.error = 'Something went wrong booking. Please try again, or text KJ.'; return render(); }
    st.picks = st.picks.filter(p => !failed.includes(p));
    return retakeTime(failed.length === 1 ? 'Sorry, that time was just taken. Please pick another.' : 'Sorry, those times were just taken. Please pick others.');
  }
  st.booked = booked; st.failed = failed; st.lastMethod = st.method; st.picks = []; st.lastPick = null;
  await refreshMine();
  go('done');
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
