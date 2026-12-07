// Shared helpers for Coach KJ Tennis Pro. All dates are Hawaii time.
export const HST = 'Pacific/Honolulu';
export const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DOW_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const WEEKDAY_HOURS = ['07:00', '08:00', '09:00', '10:00', '15:00', '16:00', '17:00', '18:00'];

export const DEFAULT_SETTINGS = {
  venmoHandle: 'kingsley-johnson',
  checkName: '',
  location: '',
  hoursText: '',
  coachPhone: '',
  bio: 'Private, semi-private, junior and group lessons for every age and level. Bring your racket and we’ll take it from there.',
  lessonTypes: [
    { id: 'private', name: 'Private lesson', minutes: 60 },
    { id: 'semi', name: 'Semi-private', minutes: 60 },
    { id: 'junior', name: 'Junior lesson', minutes: 45 },
    { id: 'clinic', name: 'Group clinic', minutes: 90 }
  ],
  availability: {
    '1': WEEKDAY_HOURS, '2': WEEKDAY_HOURS, '3': WEEKDAY_HOURS,
    '4': WEEKDAY_HOURS, '5': WEEKDAY_HOURS, '6': ['07:00', '08:00', '09:00', '10:00'], '0': ['08:00', '09:00', '10:00']
  },
  blockedDays: [],
  baseRate: 100, // dollars per hour; a lesson's price follows its length
  // Thank-you text offered when KJ marks a lesson taken ({first} = their first name).
  thankYou: true,
  thankYouText: 'Thanks for the great lesson today, {first}! See you next time. – Coach KJ',
  // Late-cancel charges: "less than N hours before the lesson → charge P%". Earlier than all of them is free.
  cancelPolicy: [{ hours: 2, pct: 100 }, { hours: 24, pct: 50 }],
  // Weather cancels have their own rules (rain is hard to predict in Hawaii). Empty = weather is always free.
  weatherPolicy: []
};

export function withDefaults(s) {
  const src = s || {};
  const out = { ...DEFAULT_SETTINGS, ...src };
  if (!Array.isArray(out.lessonTypes) || !out.lessonTypes.length) out.lessonTypes = DEFAULT_SETTINGS.lessonTypes;
  out.availability = { ...DEFAULT_SETTINGS.availability, ...(src.availability || {}) };
  if (!Array.isArray(out.blockedDays)) out.blockedDays = [];
  if (!Array.isArray(out.cancelPolicy)) out.cancelPolicy = DEFAULT_SETTINGS.cancelPolicy;
  if (!Array.isArray(out.weatherPolicy)) out.weatherPolicy = [];
  out.baseRate = Number(out.baseRate) > 0 ? Number(out.baseRate) : DEFAULT_SETTINGS.baseRate;
  return out;
}

// ----- prices and the cancellation policy -----
// Price of one lesson from an hourly rate, to the cent.
export function priceFor(hourly, minutes) { return Math.round((Number(hourly) || 0) * (Number(minutes) || 60) / 60 * 100) / 100; }
// Policy tiers, shortest window first (the same order the database rules check them in).
export function policyOf(s) {
  return (s.cancelPolicy || []).map(r => ({ hours: Math.round(Number(r.hours)) || 0, pct: Math.min(100, Math.max(0, Math.round(Number(r.pct)) || 0)) }))
    .filter(r => r.hours > 0).sort((a, b) => a.hours - b.hours).slice(0, 3);
}
// The rules for a cancel reason: weather uses the weather rules, everything else the normal ones.
export function policyFor(s, category) { return category === 'weather' ? policyOf({ cancelPolicy: s.weatherPolicy || [] }) : policyOf(s); }
export function weatherText(s) {
  const charged = policyOf({ cancelPolicy: s.weatherPolicy || [] }).filter(r => r.pct > 0);
  if (!charged.length) return 'Weather cancellations are always free.';
  return 'Weather: ' + charged.slice().reverse().map(r => `less than ${r.hours} hours ${r.pct === 100 ? 'full price' : r.pct + '%'}`).join(', ') + ', otherwise free.';
}
export function feePctAt(policy, hoursLeft) { for (const r of policy) if (hoursLeft < r.hours) return r.pct; return 0; }
// Hours before a lesson after which cancelling or moving costs something (0 = always free).
export function freeUntil(policy) { const charged = policy.filter(r => r.pct > 0); return charged.length ? charged[charged.length - 1].hours : 0; }
export function policyText(policy) {
  const charged = policy.filter(r => r.pct > 0);
  if (!charged.length) return 'Cancel or move free anytime before your lesson.';
  const parts = [`Free to cancel or move up to ${charged[charged.length - 1].hours} hours before.`];
  charged.slice().reverse().forEach(r => parts.push(`Less than ${r.hours} hours: ${r.pct === 100 ? 'full price' : r.pct + '% charge'}.`));
  return parts.join(' ');
}
// What a lesson costs: its price, or the late-cancel share of it if it was cancelled with a fee.
export function chargeOf(b) { return b.cancelled ? feeOf(b) : Number(b.rate) || 0; }

// ----- cancellations -----
// Every cancel keeps the lesson, marked cancelled, with: reasonCategory, reasonNote, cancelledAt, cancelledBy,
// noticeHours, feePercent and feeAmount. Older records used cancelPct/cancelReason, or only an activity-log entry.
export const REASONS = [['weather', 'Weather'], ['travel', 'Travel'], ['sick', 'Sick'], ['conflict', 'Schedule conflict'], ['other', 'Other']];
export const REASON_LABEL = Object.fromEntries(REASONS);
// Older free-text reasons, sorted into today's categories when read (old data is never rewritten).
export function textCategory(t) {
  const x = String(t || '').toLowerCase();
  if (/\b(sick|ill|illness)\b/.test(x)) return 'sick';
  if (/rain|weather|storm|wind/.test(x)) return 'weather';
  if (/travel|trip|away|vacation/.test(x)) return 'travel';
  return 'other';
}
export function categoryOf(x) {
  if (REASON_LABEL[x.reasonCategory]) return x.reasonCategory;
  return textCategory([x.cancelReason, x.reason, x.reasonNote, x.note].filter(Boolean).join(' '));
}
export function reasonText(x) {
  const cat = categoryOf(x), note = x.reasonNote || x.note || '';
  return REASON_LABEL[cat] + (note ? `: ${note}` : '');
}
export function feePctOf(b) { return Number(b.feePercent ?? b.cancelPct ?? b.pct) || 0; }
export function feeOf(b) {
  if (b.feeAmount != null) return Number(b.feeAmount) || 0;
  return (b.paidMethod === 'package' || b.method === 'package') ? 0 : Math.round((Number(b.rate) || 0) * feePctOf(b)) / 100;
}
// Hours of notice: cancel time to lesson start (negative = after it started). null when unknown.
export function noticeOf(x) {
  if (x.noticeHours != null) return Number(x.noticeHours);
  const at = tsDate(x.cancelledAt || x.at);
  return at && x.date && x.time ? (startAtDate(x.date, x.time) - at) / 3600000 : null;
}
export function fmtNotice(h) {
  if (h == null || isNaN(h)) return '–';
  if (h < 0) return 'after start';
  if (h < 48) return `${Math.round(h)} hr${Math.round(h) === 1 ? '' : 's'}`;
  const d = Math.round(h / 24 * 10) / 10;
  return `${d} days`;
}

export function lessonById(settings, id) {
  return settings.lessonTypes.find(l => l.id === id) || settings.lessonTypes[0];
}

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function nowParts() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: HST, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date());
  return Object.fromEntries(parts.map(p => [p.type, p.value]));
}
export function todayStr() { const p = nowParts(); return `${p.year}-${p.month}-${p.day}`; }
export function nowHM() { const p = nowParts(); return `${p.hour}:${p.minute}`; }

export function parseDate(ds) { const [y, m, d] = ds.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); }
export function dateStr(dt) { return dt.toISOString().slice(0, 10); }
export function addDays(ds, n) { const d = parseDate(ds); d.setUTCDate(d.getUTCDate() + n); return dateStr(d); }
export function dowOf(ds) { return parseDate(ds).getUTCDay(); }
export function weekStart(ds) { return addDays(ds, -dowOf(ds)); }
export function monthStart(ds) { return ds.slice(0, 8) + '01'; }
export function addMonths(ds, n) { const d = parseDate(monthStart(ds)); d.setUTCMonth(d.getUTCMonth() + n); return dateStr(d); }
export function daysInMonth(ds) { const d = parseDate(monthStart(ds)); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); }

export function fmtDate(ds, style = 'short') {
  const opts = style === 'long' ? { weekday: 'long', month: 'long', day: 'numeric' }
    : style === 'month' ? { month: 'long', year: 'numeric' }
    : style === 'md' ? { month: 'short', day: 'numeric' }
    : { weekday: 'short', month: 'short', day: 'numeric' };
  return parseDate(ds).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
}
export function fmtTime(hm) {
  let [h, m] = hm.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${ap}`;
}
export function endTime(hm, minutes) {
  const [h, m] = hm.split(':').map(Number);
  const t = h * 60 + m + (Number(minutes) || 60);
  return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
export function slotKey(date, time) { return `${date}_${time.replace(':', '')}`; }
// Lessons start on any quarter hour. A lesson holds every 15-minute block it covers, so two lessons can't overlap.
export function blockTimes(time, minutes) {
  const [h, m] = time.split(':').map(Number);
  const start = h * 60 + m, n = Math.max(1, Math.ceil((Number(minutes) || 60) / 15));
  return Array.from({ length: n }, (_, i) => { const t = start + i * 15; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; });
}
export function blockIds(date, time, minutes) { return blockTimes(time, minutes).map(t => slotKey(date, t)); }
// The same blocks as keys in a day's schedule record, e.g. ['0830', '0845', ...].
export function blockKeys(time, minutes) { return blockTimes(time, minutes).map(t => t.replace(':', '')); }
// A day's schedule record {date, blocks: {'0830': bookingId | 'blocked'}} as a flat list of taken 15-minute blocks.
export function flatDays(days) {
  const out = [];
  days.forEach(d => Object.entries(d.blocks || {}).forEach(([k, v]) => out.push({
    date: d.date, time: `${k.slice(0, 2)}:${k.slice(2)}`, ...(v === 'blocked' ? { blocked: true } : { bookingId: v })
  })));
  return out;
}
// The real moment a lesson starts (Hawaii is UTC-10 all year).
export function startAtDate(date, time) {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, h + 10, mi));
}
export function hoursUntil(date, time) { return (startAtDate(date, time).getTime() - Date.now()) / 3600000; }
// What a customer may see about one of their own lessons.
export function mirrorOf(b) {
  return { date: b.date, time: b.time, lessonName: b.lessonName || 'Lesson', minutes: Number(b.minutes) || 60, rate: Number(b.rate) || 0,
    method: b.method || 'venmo', status: b.status || 'unpaid', paidOn: b.paidOn || null, paidMethod: b.paidMethod || null,
    ...(b.cancelled ? { cancelled: true, feePercent: feePctOf(b), reasonCategory: categoryOf(b), reasonNote: b.reasonNote || '' } : {}) };
}

// ----- time stamps and the activity log -----
export function tsDate(v) { return v && typeof v.toDate === 'function' ? v.toDate() : v ? new Date(v) : null; }
export function fmtStamp(v) {
  const d = tsDate(v);
  if (!d || isNaN(d)) return '';
  return d.toLocaleString('en-US', { timeZone: HST, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
// Event types a customer also sees on their own link.
export const CUSTOMER_EVENTS = ['booked', 'moved', 'cancelled', 'paid', 'unpaid', 'package_added', 'package_removed', 'adjustment', 'bill_paid', 'taken', 'untaken'];

const PAY = { venmo: 'Venmo', cash: 'cash', check: 'check', package: 'package', bill: 'monthly bill' };
// Change to the package-lesson balance caused by one event.
export function creditDelta(e) {
  if (e.type === 'package_added') return Number(e.size) || 0;
  if (e.type === 'package_removed') return -(Number(e.size) || 0);
  if (e.type === 'booked' && e.method === 'package') return -1;
  if (e.type === 'cancelled' && e.method === 'package' && !e.pct) return 1; // a late cancel uses the lesson up
  return 0;
}
// Newest first, with the package balance after each credit or debit (works back from today's balance).
export function withBalances(events, current) {
  const list = events.slice().sort((a, b) => (tsDate(b.at) || 0) - (tsDate(a.at) || 0));
  let bal = Number(current) || 0;
  return list.map(e => { const d = creditDelta(e); const row = { ...e, delta: d, balance: d ? bal : null }; bal -= d; return row; });
}
export function eventText(e) {
  const when = (d, t) => d ? `${fmtDate(d)} · ${t ? fmtTime(t) : ''}`.replace(/ · $/, '') : '';
  const lesson = when(e.date, e.time);
  switch (e.type) {
    case 'booked': return `Booked ${lesson}` + (e.method === 'package' ? ' · used 1 package lesson' : e.method ? ` · paying by ${PAY[e.method] || e.method}` : '');
    case 'moved': return `Moved ${when(e.fromDate, e.fromTime)} → ${lesson}`;
    case 'cancelled': return `Cancelled ${lesson}` + (e.reason ? ` (${e.reason}${e.note ? ': ' + e.note : ''})` : '')
      + (e.pct ? ` · late cancel, ${e.pct}% charged${e.method === 'package' ? ' (package lesson used)' : ''}` : e.method === 'package' ? ' · package lesson returned' : '')
      + (e.credit ? ` · ${money(e.credit)} credited` : '');
    case 'adjustment': return (Number(e.amount) >= 0 ? `Credit ${money(e.amount)}` : `Extra charge ${money(-e.amount)}`) + (e.reason ? ` · ${e.reason}` : '');
    case 'bill_paid': return `Paid ${e.monthLabel || 'monthly'} bill · ${money(e.amount)} by ${PAY[e.method] || e.method}` + (e.creditUsed ? ` (+ ${money(e.creditUsed)} credit used)` : '');
    case 'paid': return `Paid ${money(e.rate)} by ${PAY[e.method] || e.method} for ${lesson}`;
    case 'unpaid': return `Payment undone for ${lesson}`;
    case 'taken': return `Lesson taken: ${lesson}`;
    case 'untaken': return `"Taken" mark removed: ${lesson}`;
    case 'package_added': return `Bought a ${e.size}-lesson package · ${money(e.amount)} by ${PAY[e.method] || e.method}`;
    case 'package_removed': return `${e.size}-lesson package removed`;
    case 'customer_added': return `Added as a customer at ${money(e.rate)} a lesson`;
    case 'rate_changed': return `Rate changed from ${money(e.fromRate)} to ${money(e.rate)}`;
    case 'customer_updated': return 'Customer details updated';
    case 'customer_deleted': return 'Customer deleted';
    case 'blocked': return `Blocked off ${lesson}`;
    case 'unblocked': return `Unblocked ${lesson}`;
    case 'day_blocked': return `Blocked off all of ${fmtDate(e.date)}`;
    case 'day_unblocked': return `Unblocked ${fmtDate(e.date)}`;
    case 'settings_saved': return 'Settings saved';
    default: return e.type;
  }
}

// ----- monthly bills -----
export function monthRange(ds) { const m = monthStart(ds); return [m, addDays(m, daysInMonth(m) - 1)]; }
const isPkg = l => l.paidMethod === 'package' || l.method === 'package';
const sumRate = a => Math.round(a.reduce((t, l) => t + chargeOf(l), 0) * 100) / 100;
const freeCancel = l => l.cancelled && !feePctOf(l);
// One customer's bill for a month: lessons dated in the month, 'cancelled' log entries dated in the month,
// and their account credit (+ lowers the bill, − is an extra charge).
export function monthBill(lessons, cancels, moneyCredit) {
  const byDT = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);
  const items = lessons.slice().sort(byDT);
  const charged = items.filter(l => !isPkg(l) && !freeCancel(l));
  const billed = sumRate(charged), paid = sumRate(charged.filter(l => l.status === 'paid'));
  const unpaid = billed - paid, credit = Number(moneyCredit) || 0;
  // Late cancels stay on the bill as their own (charged) lesson line, so only free cancellations are listed separately.
  // cancels = older activity-log-only cancellations (no lesson record left); today's cancels are lesson records in items.
  return { items, charged, unpaidLessons: charged.filter(l => l.status !== 'paid'), cancels: cancels.filter(c => !c.pct).sort(byDT),
    lateCancels: items.filter(l => l.cancelled && feePctOf(l)), freeCancels: items.filter(freeCancel),
    billed, paid, unpaid, credit, due: Math.max(0, unpaid - credit), creditUsed: credit > 0 ? Math.min(credit, unpaid) : credit };
}
export function billLines(bill) {
  const lines = bill.items.map(l => !l.cancelled
    ? `${fmtDate(l.date)}, ${fmtTime(l.time)} — ${isPkg(l) ? 'package lesson' : money(l.rate) + (l.status === 'paid' ? ' (paid)' : '')}`
    : feePctOf(l)
      ? `${fmtDate(l.date)}, ${fmtTime(l.time)} — late cancel (${reasonText(l)}), ${feePctOf(l)}%: ${isPkg(l) ? 'package lesson used' : money(chargeOf(l)) + (l.status === 'paid' ? ' (paid)' : '')}`
      : `${fmtDate(l.date)}, ${fmtTime(l.time)} — cancelled (${reasonText(l)}), no charge`);
  bill.cancels.forEach(c => lines.push(`${fmtDate(c.date)} — cancelled (${reasonText(c)}), no charge${c.credit ? `; ${money(c.credit)} credited` : ''}`));
  return lines;
}
export function billText(first, monthLabel, bill, { venmo, link } = {}) {
  const parts = [`Hi ${first}! Here's your ${monthLabel} tennis bill from Coach KJ:`, ...billLines(bill)];
  if (bill.paid) parts.push(`Already paid: ${money(bill.paid)}`);
  if (bill.credit > 0) parts.push(bill.unpaid ? `Credit applied: −${money(Math.min(bill.credit, bill.unpaid))}` : `Credit on your account: ${money(bill.credit)}`);
  if (bill.credit < 0) parts.push(`Extra charge: ${money(-bill.credit)}`);
  parts.push(bill.due ? `Total due: ${money(bill.due)}` : 'Nothing due. Thank you!');
  if (bill.due && venmo) parts.push(`Venmo: ${venmo}`);
  if (bill.due) parts.push('Cash or check work too.');
  if (link) parts.push(`Your lessons and bill: ${link}`);
  return parts.join('\n');
}

export function money(n) { const v = Math.round((Number(n) || 0) * 100) / 100; return '$' + (Number.isInteger(v) ? v : v.toFixed(2)); }
export function firstName(name) { return String(name || '').trim().split(/\s+/)[0] || ''; }
export function initials(name) {
  const p = String(name || '').trim().split(/\s+/).filter(Boolean);
  return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}
export function normPhone(p) {
  const d = String(p || '').replace(/[^\d+]/g, '');
  if (/^\d{10}$/.test(d)) return '+1' + d;
  if (/^1\d{10}$/.test(d)) return '+' + d;
  return d;
}
export function smsHref(phone, body) { return `sms:${normPhone(phone)}?&body=${encodeURIComponent(body)}`; }
export function venmoHandle(h) { return String(h || '').trim().replace(/^@/, ''); }
export function venmoHref(handle, amount, note) {
  return `https://venmo.com/${encodeURIComponent(venmoHandle(handle))}?txn=pay&amount=${encodeURIComponent(Number(amount) || '')}&note=${encodeURIComponent(note)}`;
}
export function makeToken(n = 16) {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), x => a[x % a.length]).join('');
}
// Practice mode (?demo, from coachkj.net/test): sample data kept in this browser only. Links keep it on.
export const DEMO_QS = new URLSearchParams(location.search).has('demo') ? '?demo' : '';
export const demoBanner = text => `<p class="demo">${text} · <a href="/test">Test menu</a></p>`;
export function linkUrl(token) { return `${location.origin}/c/${token}${DEMO_QS}`; }

export function icsText({ title, date, time, minutes, location, description }) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const start = new Date(Date.UTC(y, mo - 1, d, h + 10, mi)); // Hawaii is UTC-10 all year
  const end = new Date(start.getTime() + (Number(minutes) || 60) * 60000);
  const f = dt => dt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const e = s => String(s || '').replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Coach KJ Tennis Pro//EN', 'BEGIN:VEVENT',
    `UID:${date}-${time.replace(':', '')}-${makeToken(8)}@coachkj`, `DTSTAMP:${f(new Date())}`,
    `DTSTART:${f(start)}`, `DTEND:${f(end)}`, `SUMMARY:${e(title)}`,
    location ? `LOCATION:${e(location)}` : '', description ? `DESCRIPTION:${e(description)}` : '',
    // Phone reminders: the day before, and 1 hour before.
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${e('Tomorrow: ' + title)}`, 'TRIGGER:-P1D', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${e('In 1 hour: ' + title)}`, 'TRIGGER:-PT1H', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
}
// Several lessons in one calendar file (each keeps its own reminders).
export function icsMany(list) {
  const events = list.map(x => 'BEGIN:VEVENT' + icsText(x).split('BEGIN:VEVENT')[1].split('END:VCALENDAR')[0].replace(/\s+$/, ''));
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Coach KJ Tennis Pro//EN', ...events, 'END:VCALENDAR'].join('\r\n');
}
export function downloadFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

let toastTimer;
export function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; }
    t.remove(); return ok;
  }
}

const S = (d, extra = '') => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;
export const ICON = {
  back: S('<path d="M15 5l-7 7 7 7"/>'),
  bill: S('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>'),
  chart: S('<path d="M4 20V11M10 20V5M16 20v-8M21 20H3"/>'),
  rain: S('<path d="M7 15a4 4 0 0 1 .5-8A5.5 5.5 0 0 1 18 8.5a3.5 3.5 0 0 1-1 6.5H7z"/><path d="M9 18l-1 2M13 18l-1 2M17 18l-1 2"/>'),
  next: S('<path d="M9 5l7 7-7 7"/>'),
  arrow: S('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  check: S('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 'stroke-width="3"'),
  clock: S('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  pin: S('<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
  msg: S('<path d="M21 12c0 4.4-4 8-9 8-1.4 0-2.7-.3-3.9-.8L3 20.5l1.4-4.2C3.5 15 3 13.6 3 12c0-4.4 4-8 9-8s9 3.6 9 8z"/>'),
  copy: S('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>'),
  plus: S('<path d="M12 5v14M5 12h14"/>', 'stroke-width="2.4"'),
  cash: S('<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>'),
  cal: S('<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
  people: S('<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="17" cy="9" r="2.5"/><path d="M15.5 14.2c.5-.1 1-.2 1.5-.2 2.2 0 3.8 1.5 4.3 4.5"/>'),
  gear: S('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  ball: '<svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="13" fill="#C9A35B"/><path d="M5 6 Q 13 15 5 24 M25 6 Q 17 15 25 24" stroke="#fff" stroke-width="2" fill="none"/></svg>'
};

export function heroSVG() {
  return `<svg viewBox="0 0 390 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
<defs><clipPath id="kjBall"><circle cx="318" cy="66" r="40"/></clipPath></defs>
<polygon points="125,60 265,60 470,330 -80,330" fill="#143866"/>
<g stroke="#fff" stroke-opacity=".32" stroke-width="2" fill="none">
<line x1="125" y1="60" x2="265" y2="60"/><line x1="125" y1="60" x2="-80" y2="330"/><line x1="265" y1="60" x2="470" y2="330"/>
<line x1="148" y1="60" x2="-20" y2="330"/><line x1="242" y1="60" x2="410" y2="330"/>
<line x1="137" y1="78" x2="253" y2="78"/><line x1="83" y1="165" x2="307" y2="165"/><line x1="195" y1="78" x2="195" y2="165"/></g>
<rect x="92" y="86" width="206" height="14" fill="#fff" fill-opacity=".08"/>
<path d="M92 86H298M92 86V101M298 86V101" stroke="#fff" stroke-opacity=".85" stroke-width="2.5"/>
<g stroke="#D9F24B" stroke-linecap="round"><line x1="282" y1="92" x2="190" y2="152" stroke-width="7" stroke-opacity=".55"/>
<line x1="292" y1="104" x2="226" y2="150" stroke-width="4" stroke-opacity=".35"/><line x1="276" y1="78" x2="168" y2="128" stroke-width="3" stroke-opacity=".3"/></g>
<circle cx="318" cy="66" r="40" fill="#D9F24B"/>
<g clip-path="url(#kjBall)" stroke="#fff" stroke-width="4" fill="none" stroke-opacity=".92"><path d="M286 34Q314 66 286 98"/><path d="M350 34Q322 66 350 98"/></g>
<rect x="0" y="150" width="390" height="150" fill="#0B1F3A" fill-opacity=".68"/></svg>`;
}

const IMG = '/img/';

export function heroHTML(kicker, { slim } = {}) {
  return `<header class="hero hero-photo${slim ? ' hero-slim' : ''}">
<img src="${IMG}hero.jpg" width="900" height="1200" alt="Coach KJ on the court with his racket and a cart of tennis balls" fetchpriority="high">
<div class="hero-shade" aria-hidden="true"></div>
<div class="hero-text">${kicker ? `<p class="hero-kicker">${esc(kicker)}</p>` : ''}<${slim ? 'p' : 'h1'} class="hero-name">COACH KJ</${slim ? 'p' : 'h1'}><p class="hero-sub">TENNIS PRO</p></div></header>`;
}

export function coachCardHTML(settings, extra = '') {
  return `<section class="card coachcard">
<div class="coachrow"><img class="headshot" src="${IMG}kj.jpg" width="96" height="96" alt="Coach KJ smiling in his white bucket hat">
<div class="stack-sm"><p class="label">Your coach</p><h2 class="h2">Coach KJ</h2></div></div>
${settings.bio ? `<p class="muted">${esc(settings.bio)}</p>` : ''}${extra}</section>`;
}

export function barHTML({ back, sub } = {}) {
  return `<header class="bar">${back ? `<a class="iconbtn" href="${esc(back.href || '#')}" ${back.act ? `data-act="${esc(back.act)}"` : ''} ${back.id ? `data-id="${esc(back.id)}"` : ''} aria-label="${esc(back.label || 'Back')}">${ICON.back}</a>` : ''}
<img class="bar-avatar" src="${IMG}kj.jpg" width="40" height="40" alt="">
<div class="logo"><b>COACH KJ</b><small>${esc(sub || 'Tennis Pro')}</small></div></header>`;
}
