// Data layer. Uses Firebase when firebase-config.js is filled in,
// otherwise (or with ?demo in the URL) a demo store kept in this browser.
// Every change also writes a time-stamped entry to the activity log (history),
// and entries about a customer are copied to their own link so they can see them.
import { firebaseConfig } from './firebase-config.js';
import { withDefaults, priceFor, blockKeys, flatDays, REASON_LABEL, hoursUntil, slotKey, blockIds, blockTimes, makeToken, firstName, todayStr, addDays, weekStart, startAtDate, mirrorOf, CUSTOMER_EVENTS } from './common.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
export const isDemo = !firebaseConfig.projectId || new URLSearchParams(location.search).has('demo');

let apiPromise;
export function getApi() {
  if (!apiPromise) apiPromise = isDemo ? Promise.resolve(demoApi()) : fireApi();
  return apiPromise;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{8,64}$/;
const clean = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

function newBooking(b, extra) {
  const booking = {
    token: b.token || '', customerId: b.customerId, name: b.name, lessonTypeId: b.lessonTypeId, lessonName: b.lessonName,
    minutes: Number(b.minutes) || 60, date: b.date, time: b.time, rate: Number(b.rate) || 0, method: b.method,
    status: b.method === 'package' ? 'paid' : 'unpaid', blocks: blockKeys(b.time, Number(b.minutes) || 60), ...extra
  };
  if (b.method === 'package') { booking.paidOn = todayStr(); booking.paidMethod = 'package'; }
  return booking;
}
// Which 15-minute blocks of a day change when a booking is added, moved or cancelled.
// day = that day's blocks {'0830': bookingId | 'blocked'}; only blocks this booking holds are released.
function blockChanges(day, oldKeys, newKeys, bid) {
  return { add: newKeys.filter(k => !oldKeys.includes(k)), remove: oldKeys.filter(k => !newKeys.includes(k) && day[k] === bid) };
}
const lessonKeys = l => l.blocks || blockKeys(l.time, l.minutes);
// What a cancel writes onto the lesson. The lesson is kept (marked cancelled) so bills and stats can see it.
// opts: category (weather/travel/sick/conflict/other), note, pct (late-cancel percent from the policy).
function cancelData(lesson, opts, by, stamp) {
  const pct = Number(opts.pct) || 0, pkg = lesson.paidMethod === 'package' || lesson.method === 'package';
  return { cancelled: true, reasonCategory: opts.category || 'other', reasonNote: String(opts.note || '').slice(0, 100),
    cancelledAt: stamp, cancelledBy: by, noticeHours: Math.round(hoursUntil(lesson.date, lesson.time) * 10) / 10,
    feePercent: pct, feeAmount: pkg ? 0 : Math.round((Number(lesson.rate) || 0) * pct) / 100, blocks: [] };
}
const reasonLabelOf = o => (REASON_LABEL[o.category] || 'Other') + (o.note ? `: ${String(o.note).slice(0, 100)}` : '');
// The activity-log entry for something that happened to a lesson.
function lessonEvent(type, by, bk, extra = {}) {
  return clean({ type, by, customerId: bk.customerId, name: bk.name, token: bk.token || undefined, bookingId: bk.id,
    date: bk.date, time: bk.time, method: bk.method, lessonName: bk.lessonName, rate: Number(bk.rate) || 0, ...extra });
}

async function fireApi() {
  const [appMod, fs, authMod] = await Promise.all([
    import(SDK + 'firebase-app.js'), import(SDK + 'firebase-firestore.js'), import(SDK + 'firebase-auth.js')
  ]);
  const { doc, getDoc, setDoc, collection, query, where, orderBy, limit, onSnapshot, writeBatch, serverTimestamp, getDocs, increment, deleteField } = fs;
  const app = appMod.initializeApp(firebaseConfig);
  const db = fs.getFirestore(app);
  let auth;
  const getAuth = () => auth || (auth = authMod.getAuth(app));
  // 'estimate' shows a just-written time stamp right away instead of blank.
  const rows = snap => snap.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }));
  const range = (col, from, to, field = 'date') => query(collection(db, col), where(field, '>=', from), where(field, '<=', to));
  const mirrorRef = (token, id) => doc(db, 'links', token, 'lessons', id);
  function log(batch, e) {
    const ref = doc(collection(db, 'history'));
    const data = { ...clean(e), at: serverTimestamp() };
    batch.set(ref, data);
    if (e.token && CUSTOMER_EVENTS.includes(e.type)) batch.set(doc(db, 'links', e.token, 'history', ref.id), data);
  }
  // Each day has one schedule record: days/{date} = {date, blocks: {'0830': bookingId | 'blocked'}, lastBooking}.
  const dayRef = date => doc(db, 'days', date);
  async function readDay(date) { const s = await getDoc(dayRef(date)); return (s.exists() && s.data().blocks) || {}; }
  function writeDay(batch, date, set, remove, bid) {
    if (!Object.keys(set).length && !remove.length) return;
    const blocks = { ...set };
    remove.forEach(k => { blocks[k] = deleteField(); });
    batch.set(dayRef(date), { date, blocks, lastBooking: bid }, { merge: true });
  }
  const own = (keys, bid) => Object.fromEntries(keys.map(k => [k, bid]));

  return {
    async getSettings() { const s = await getDoc(doc(db, 'settings', 'main')); return withDefaults(s.exists() ? s.data() : {}); },
    watchSettings(cb, err) { return onSnapshot(doc(db, 'settings', 'main'), s => cb(withDefaults(s.exists() ? s.data() : {})), err); },
    async saveSettings(data, ev) {
      const batch = writeBatch(db);
      batch.set(doc(db, 'settings', 'main'), data, { merge: true });
      log(batch, { by: 'coach', ...(ev || { type: 'settings_saved' }) });
      await batch.commit();
    },

    // ----- customer (no login: the link token is the key) -----
    async getLink(token) {
      if (!TOKEN_RE.test(token || '')) return null;
      const s = await getDoc(doc(db, 'links', token));
      return s.exists() ? s.data() : null;
    },
    // The customer's usual weekly lessons (up to 3 day + start time pairs), used to fill in each month.
    async setWeekly(token, weekly) { await fs.updateDoc(doc(db, 'links', token), { weekly }); },
    async getMyLessons(token) {
      if (!TOKEN_RE.test(token || '')) return [];
      return rows(await getDocs(collection(db, 'links', token, 'lessons')));
    },
    async getMyHistory(token) {
      if (!TOKEN_RE.test(token || '')) return [];
      return rows(await getDocs(collection(db, 'links', token, 'history')));
    },
    async getSlots(from, to) { return flatDays(rows(await getDocs(range('days', from, to)))); },
    async bookAsCustomer(token, link, b) {
      const ref = doc(collection(db, 'bookings'));
      const extra = { startAt: startAtDate(b.date, b.time), createdAt: serverTimestamp(), createdBy: 'customer', hourly: Number(link.rate) || 0 };
      if (b.method === 'package') extra.paidAt = serverTimestamp();
      const booking = newBooking({ ...b, token, customerId: link.customerId, name: link.firstName, rate: priceFor(link.rate, b.minutes) }, extra);
      const batch = writeBatch(db);
      batch.set(ref, booking);
      writeDay(batch, b.date, own(booking.blocks, ref.id), [], ref.id);
      batch.set(mirrorRef(token, ref.id), mirrorOf(booking));
      if (b.method === 'package') batch.update(doc(db, 'links', token), { credits: increment(-1), lastCreditBooking: ref.id });
      log(batch, lessonEvent('booked', 'customer', { ...booking, id: ref.id }));
      await batch.commit();
      return ref.id;
    },
    async moveLesson(token, link, lesson, date, time) {
      const batch = writeBatch(db);
      const oldKeys = lessonKeys(lesson), newKeys = blockKeys(time, lesson.minutes);
      batch.update(doc(db, 'bookings', lesson.id), { date, time, blocks: newKeys, startAt: startAtDate(date, time), movedAt: serverTimestamp() });
      const oldDay = await readDay(lesson.date);
      if (lesson.date === date) {
        const c = blockChanges(oldDay, oldKeys, newKeys, lesson.id);
        writeDay(batch, date, own(c.add, lesson.id), c.remove, lesson.id);
      } else {
        writeDay(batch, lesson.date, {}, oldKeys.filter(k => oldDay[k] === lesson.id), lesson.id);
        writeDay(batch, date, own(newKeys, lesson.id), [], lesson.id);
      }
      batch.update(mirrorRef(token, lesson.id), { date, time });
      log(batch, lessonEvent('moved', 'customer', { ...lesson, token, customerId: link.customerId, name: link.firstName },
        { date, time, fromDate: lesson.date, fromTime: lesson.time }));
      await batch.commit();
    },
    // Customer cancel (free or late). The lesson stays, marked cancelled; its time opens back up.
    // A free cancel of a package lesson gives the lesson back; a late one uses it up.
    async cancelLesson(token, link, lesson, opts) {
      const batch = writeBatch(db), pct = Number(opts.pct) || 0;
      const data = cancelData(lesson, opts, 'customer', serverTimestamp());
      batch.update(doc(db, 'bookings', lesson.id), data);
      const day = await readDay(lesson.date);
      writeDay(batch, lesson.date, {}, lessonKeys(lesson).filter(k => day[k] === lesson.id), lesson.id);
      batch.update(mirrorRef(token, lesson.id), { cancelled: true, feePercent: pct, reasonCategory: data.reasonCategory, reasonNote: data.reasonNote });
      if (lesson.paidMethod === 'package' && !pct) batch.update(doc(db, 'links', token), { credits: increment(1), lastCreditBooking: lesson.id });
      log(batch, lessonEvent('cancelled', 'customer', { ...lesson, token, customerId: link.customerId, name: link.firstName },
        { reason: reasonLabelOf(opts), reasonCategory: data.reasonCategory, pct: pct || undefined }));
      await batch.commit();
    },

    // ----- coach -----
    onAuth(cb) { return authMod.onAuthStateChanged(getAuth(), u => cb(u ? { uid: u.uid, email: u.email || '', name: u.displayName || '' } : null)); },
    async signIn() {
      const provider = new authMod.GoogleAuthProvider();
      try { await authMod.signInWithPopup(getAuth(), provider); }
      catch (e) {
        if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) await authMod.signInWithRedirect(getAuth(), provider);
        else throw e;
      }
    },
    signOut() { return authMod.signOut(getAuth()); },
    async ownerStatus(user) {
      const s = await getDoc(doc(db, 'admin', 'owner'));
      if (!s.exists()) return 'unclaimed';
      return s.data().uid === user.uid ? 'coach' : 'other';
    },
    claim(user) { return setDoc(doc(db, 'admin', 'owner'), { uid: user.uid, email: user.email || '', claimedAt: serverTimestamp() }); },

    watchBookings(from, to, cb, err) { return onSnapshot(range('bookings', from, to), s => cb(rows(s)), err); },
    async getBookings(from, to) { return rows(await getDocs(range('bookings', from, to))); },
    async getCustomerBookings(customerId) { return rows(await getDocs(query(collection(db, 'bookings'), where('customerId', '==', customerId)))); },
    watchUnpaid(cb, err) { return onSnapshot(query(collection(db, 'bookings'), where('status', '==', 'unpaid')), s => cb(rows(s)), err); },
    watchSlots(from, to, cb, err) { return onSnapshot(range('days', from, to), s => cb(flatDays(rows(s))), err); },
    // One-time tidy-up: give older bookings their 15-minute blocks and move old 'slots' into the day records.
    async syncDays() {
      const today = todayStr();
      const [bks, days, old] = await Promise.all([getDocs(range('bookings', today, addDays(today, 400))), getDocs(range('days', today, addDays(today, 400))), getDocs(collection(db, 'slots'))]);
      const dayMap = Object.fromEntries(rows(days).map(d => [d.date, { ...(d.blocks || {}) }]));
      const batch = writeBatch(db); let n = 0;
      const touched = new Set();
      rows(bks).filter(b => !b.cancelled).forEach(b => {
        const keys = lessonKeys(b);
        if (!b.blocks) { batch.update(doc(db, 'bookings', b.id), { blocks: keys }); n++; }
        const d = dayMap[b.date] = dayMap[b.date] || {};
        keys.forEach(k => { if (!d[k] || d[k] === 'blocked') { d[k] = b.id; touched.add(b.date); } });
      });
      rows(old).forEach(sl => {
        if (sl.blocked && sl.date >= today) { const d = dayMap[sl.date] = dayMap[sl.date] || {}; const k = sl.time.replace(':', ''); if (!d[k]) { d[k] = 'blocked'; touched.add(sl.date); } }
        batch.delete(doc(db, 'slots', sl.id)); n++;
      });
      touched.forEach(date => { batch.set(dayRef(date), { date, blocks: dayMap[date], lastBooking: 'sync' }, { merge: true }); n++; });
      if (n) await batch.commit();
      return n;
    },
    watchLinks(cb, err) { return onSnapshot(collection(db, 'links'), s => cb(rows(s)), err); },
    watchPackages(from, to, cb, err) { return onSnapshot(range('packages', from, to, 'paidOn'), s => cb(rows(s)), err); },
    async getHistory(n = 200) { return rows(await getDocs(query(collection(db, 'history'), orderBy('at', 'desc'), limit(n)))); },
    async getCustomerHistory(customerId) { return rows(await getDocs(query(collection(db, 'history'), where('customerId', '==', customerId)))); },
    async setPaid(bk, method) {
      const data = { status: 'paid', paidOn: todayStr(), paidMethod: method, paidAt: serverTimestamp() };
      const batch = writeBatch(db);
      batch.update(doc(db, 'bookings', bk.id), data);
      if (bk.token) batch.set(mirrorRef(bk.token, bk.id), mirrorOf({ ...bk, ...data }));
      log(batch, lessonEvent('paid', 'coach', bk, { method }));
      await batch.commit();
    },
    async setUnpaid(bk) {
      const data = { status: 'unpaid', paidOn: null, paidMethod: null, paidAt: null };
      const batch = writeBatch(db);
      batch.update(doc(db, 'bookings', bk.id), data);
      if (bk.token) batch.set(mirrorRef(bk.token, bk.id), mirrorOf({ ...bk, ...data }));
      log(batch, lessonEvent('unpaid', 'coach', bk, { method: bk.paidMethod || bk.method }));
      await batch.commit();
    },
    async addBookingAsCoach(b) {
      const ref = doc(collection(db, 'bookings'));
      const extra = { startAt: startAtDate(b.date, b.time), createdAt: serverTimestamp(), createdBy: 'coach' };
      if (b.method === 'package') extra.paidAt = serverTimestamp();
      const booking = newBooking(b, extra);
      const batch = writeBatch(db);
      batch.set(ref, booking);
      const day = await readDay(b.date);
      // You can put a second player in the same time (semi-private, groups): blocks someone already holds stay theirs.
      writeDay(batch, b.date, own(booking.blocks.filter(k => !day[k] || day[k] === 'blocked'), ref.id), [], ref.id);
      if (b.token) batch.set(mirrorRef(b.token, ref.id), mirrorOf(booking));
      if (b.method === 'package' && b.token) batch.update(doc(db, 'links', b.token), { credits: increment(-1), lastCreditBooking: ref.id });
      log(batch, lessonEvent('booked', 'coach', { ...booking, id: ref.id }));
      await batch.commit();
    },
    // Coach cancel. opts: category, note, pct (late-cancel fee, 0 = free), credit (dollars back on their account
    // when a paid lesson is cancelled). The lesson stays, marked cancelled.
    async cancelBooking(bk, others, opts = {}) {
      const batch = writeBatch(db), pct = Number(opts.pct) || 0, credit = Number(opts.credit) || 0;
      const data = { ...cancelData(bk, opts, 'coach', serverTimestamp()), ...(credit ? { creditGiven: credit } : {}) };
      batch.update(doc(db, 'bookings', bk.id), data);
      if (bk.token) {
        batch.set(mirrorRef(bk.token, bk.id), mirrorOf({ ...bk, ...data }));
        if (bk.paidMethod === 'package' && !pct) batch.update(doc(db, 'links', bk.token), { credits: increment(1), lastCreditBooking: bk.id });
      }
      const day = await readDay(bk.date), mine = lessonKeys(bk).filter(k => day[k] === bk.id);
      if (others.length) writeDay(batch, bk.date, own(mine, others[0].id), [], bk.id);
      else writeDay(batch, bk.date, {}, mine, bk.id);
      if (credit && bk.token) batch.update(doc(db, 'links', bk.token), { moneyCredit: increment(credit) });
      log(batch, lessonEvent('cancelled', 'coach', bk, { method: bk.paidMethod === 'package' ? 'package' : bk.method,
        reason: reasonLabelOf(opts), reasonCategory: data.reasonCategory, credit: credit || undefined, pct: pct || undefined }));
      await batch.commit();
    },
    // A credit (+, lowers their bill) or extra charge (−) on a customer's account.
    async adjustCredit(c, amount, reason) {
      const batch = writeBatch(db);
      if (c.token) batch.update(doc(db, 'links', c.token), { moneyCredit: increment(amount) });
      log(batch, { type: 'adjustment', by: 'coach', customerId: c.id, name: c.name, token: c.token || undefined, amount, reason });
      await batch.commit();
    },
    // Mark a whole month paid: every unpaid lesson in it, using up account credit (or clearing extra charges).
    async payMonth(c, bill, method, month, monthLabel) {
      const batch = writeBatch(db), today = todayStr();
      bill.unpaidLessons.forEach(l => {
        const data = { status: 'paid', paidOn: today, paidMethod: method, paidAt: serverTimestamp() };
        batch.update(doc(db, 'bookings', l.id), data);
        if (l.token) batch.set(mirrorRef(l.token, l.id), mirrorOf({ ...l, ...data }));
      });
      if (bill.creditUsed) {
        if (c.token) batch.update(doc(db, 'links', c.token), { moneyCredit: increment(-bill.creditUsed) });
      }
      log(batch, { type: 'bill_paid', by: 'coach', customerId: c.id, name: c.name, token: c.token || undefined, month, monthLabel,
        amount: bill.due, method, creditUsed: bill.creditUsed > 0 ? bill.creditUsed : undefined, lessons: bill.unpaidLessons.length });
      await batch.commit();
    },
    async getHistoryRange(from, to) { return rows(await getDocs(range('history', from, to))); },
    // Mark a lesson as taken (or undo it), time-stamped.
    async markTaken(bk, taken) {
      const batch = writeBatch(db);
      batch.update(doc(db, 'bookings', bk.id), taken ? { taken: true, takenAt: serverTimestamp() } : { taken: false, takenAt: null });
      log(batch, lessonEvent(taken ? 'taken' : 'untaken', 'coach', bk));
      await batch.commit();
    },
    // Block or unblock a whole hour (its four 15-minute blocks), never touching a booked block.
    async blockSlot(date, time) {
      const batch = writeBatch(db), day = await readDay(date);
      writeDay(batch, date, Object.fromEntries(blockKeys(time, 60).filter(k => !day[k]).map(k => [k, 'blocked'])), [], 'coach');
      log(batch, { type: 'blocked', by: 'coach', date, time });
      await batch.commit();
    },
    async unblockSlot(date, time) {
      const batch = writeBatch(db), day = await readDay(date);
      writeDay(batch, date, {}, blockKeys(time, 60).filter(k => day[k] === 'blocked'), 'coach');
      log(batch, { type: 'unblocked', by: 'coach', date, time });
      await batch.commit();
    },

    watchCustomers(cb, err) { return onSnapshot(collection(db, 'customers'), s => cb(rows(s)), err); },
    async saveCustomer(c, prev) {
      const isNew = !c.id;
      const id = c.id || doc(collection(db, 'customers')).id;
      const token = c.token || makeToken();
      const data = { name: c.name, phone: c.phone || '', lessonTypeId: c.lessonTypeId, rate: Number(c.rate) || 0, token };
      const batch = writeBatch(db);
      batch.set(doc(db, 'customers', id), data);
      const link = { customerId: id, firstName: firstName(c.name), lessonTypeId: c.lessonTypeId, rate: data.rate };
      batch.set(doc(db, 'links', token), isNew || !c.token ? { ...link, credits: 0 } : link, { merge: true });
      const base = { by: 'coach', customerId: id, name: c.name, token };
      if (isNew) log(batch, { ...base, type: 'customer_added', rate: data.rate });
      else if (prev && Number(prev.rate) !== data.rate) log(batch, { ...base, type: 'rate_changed', fromRate: Number(prev.rate) || 0, rate: data.rate });
      else log(batch, { ...base, type: 'customer_updated' });
      await batch.commit();
      return { id, ...data };
    },
    async deleteCustomer(c) {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'customers', c.id));
      if (c.token) batch.delete(doc(db, 'links', c.token));
      log(batch, { type: 'customer_deleted', by: 'coach', customerId: c.id, name: c.name });
      await batch.commit();
    },
    async addPackage(c, p) {
      const batch = writeBatch(db);
      const ref = doc(collection(db, 'packages'));
      batch.set(ref, { customerId: c.id, token: c.token, name: c.name, size: p.size, amount: p.amount,
        method: p.method, paidOn: todayStr(), createdAt: serverTimestamp() });
      batch.update(doc(db, 'links', c.token), { credits: increment(p.size) });
      log(batch, { type: 'package_added', by: 'coach', customerId: c.id, name: c.name, token: c.token, packageId: ref.id,
        size: p.size, amount: p.amount, method: p.method });
      await batch.commit();
    },
    async removePackage(p) {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'packages', p.id));
      if (p.token) batch.update(doc(db, 'links', p.token), { credits: increment(-p.size) });
      log(batch, { type: 'package_removed', by: 'coach', customerId: p.customerId, name: p.name, token: p.token || undefined,
        packageId: p.id, size: p.size, amount: p.amount, method: p.method });
      await batch.commit();
    }
  };
}

// ---------- Demo store (this browser only) ----------
function demoApi() {
  const KEY = 'coachkj-demo-v7';
  let mem = null;
  const load = () => {
    if (mem) return mem;
    try { const raw = localStorage.getItem(KEY); if (raw) mem = JSON.parse(raw); } catch { mem = null; }
    if (!mem) mem = seed();
    return mem;
  };
  const fresh = () => { mem = null; return load(); };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch { /* memory only */ } };
  const listeners = new Set();
  const notify = () => { save(); listeners.forEach(fn => fn()); };
  const listen = fn => { listeners.add(fn); setTimeout(fn, 0); return () => listeners.delete(fn); };
  const list = col => Object.entries(load()[col] || {}).map(([id, v]) => ({ id, ...v }));
  const inRange = (from, to, f = 'date') => r => r[f] >= from && r[f] <= to;
  const newId = () => makeToken(20);
  const now = () => new Date().toISOString();
  const user = { uid: 'demo', email: 'demo@coachkj', name: 'Coach KJ' };
  const denied = () => { const e = new Error('denied'); e.code = 'permission-denied'; return e; };
  const mirrors = (st, token) => (st.lessons[token] = st.lessons[token] || {});
  const log = (st, e) => { st.history[newId()] = { ...clean(e), at: now() }; };
  const freeSlot = (st, sid, bid, others = []) => {
    if (st.slots[sid] && st.slots[sid].bookingId === bid) { if (others.length) st.slots[sid].bookingId = others[0].id; else delete st.slots[sid]; }
  };
  const takenBy = (st, date, time, minutes, bid) => blockIds(date, time, minutes).some(id => st.slots[id] && st.slots[id].bookingId !== bid);
  const claim = (st, date, time, minutes, bid, coach) => blockTimes(time, minutes).forEach(t => {
    const id = slotKey(date, t);
    if (!st.slots[id] || st.slots[id].bookingId === bid || (coach && st.slots[id].blocked)) st.slots[id] = { date, time: t, bookingId: bid };
  });

  return {
    demo: true,
    async getSettings() { return withDefaults(load().settings.main); },
    watchSettings(cb) { return listen(() => cb(withDefaults(load().settings.main))); },
    async saveSettings(data, ev) { const st = fresh(); st.settings.main = { ...st.settings.main, ...data }; log(st, { by: 'coach', ...(ev || { type: 'settings_saved' }) }); notify(); },
    async getLink(token) { return fresh().links[token] || null; },
    async setWeekly(token, weekly) { const st = fresh(); if (!st.links[token]) throw denied(); st.links[token].weekly = weekly; notify(); },
    async getMyLessons(token) { return Object.entries(load().lessons[token] || {}).map(([id, v]) => ({ id, ...v })); },
    async getMyHistory(token) { return list('history').filter(e => e.token === token && CUSTOMER_EVENTS.includes(e.type)); },
    async getSlots(from, to) { return list('slots').filter(inRange(from, to)); },
    async bookAsCustomer(token, link, b) {
      const st = fresh();
      if (takenBy(st, b.date, b.time, b.minutes, null)) throw denied();
      if (b.method === 'package' && !((st.links[token].credits || 0) > 0)) throw denied();
      const id = newId();
      const extra = { createdBy: 'customer', createdAt: now(), hourly: Number(link.rate) || 0 };
      if (b.method === 'package') extra.paidAt = now();
      const booking = newBooking({ ...b, token, customerId: link.customerId, name: link.firstName, rate: priceFor(link.rate, b.minutes) }, extra);
      st.bookings[id] = booking;
      claim(st, b.date, b.time, booking.minutes, id);
      mirrors(st, token)[id] = mirrorOf(booking);
      if (b.method === 'package') st.links[token].credits -= 1;
      log(st, lessonEvent('booked', 'customer', { ...booking, id }));
      notify(); return id;
    },
    async moveLesson(token, link, lesson, date, time) {
      const st = fresh();
      if (takenBy(st, date, time, lesson.minutes, lesson.id)) throw denied();
      const bk = st.bookings[lesson.id]; if (!bk) throw denied();
      const newIds = blockIds(date, time, lesson.minutes);
      blockIds(lesson.date, lesson.time, lesson.minutes).forEach(id => { if (!newIds.includes(id)) freeSlot(st, id, lesson.id); });
      Object.assign(bk, { date, time, slotId: newIds[0], slotIds: newIds, movedAt: now() });
      claim(st, date, time, lesson.minutes, lesson.id);
      Object.assign(mirrors(st, token)[lesson.id], { date, time });
      log(st, lessonEvent('moved', 'customer', { ...lesson, token, customerId: link.customerId, name: link.firstName },
        { date, time, fromDate: lesson.date, fromTime: lesson.time }));
      notify();
    },
    async cancelLesson(token, link, lesson, opts) {
      const st = fresh(); const bk = st.bookings[lesson.id]; if (!bk || bk.cancelled) throw denied();
      const pct = Number(opts.pct) || 0, data = cancelData(lesson, opts, 'customer', now());
      Object.assign(bk, data);
      blockIds(lesson.date, lesson.time, lesson.minutes).forEach(id => freeSlot(st, id, lesson.id));
      Object.assign(mirrors(st, token)[lesson.id], { cancelled: true, feePercent: pct, reasonCategory: data.reasonCategory, reasonNote: data.reasonNote });
      if (lesson.paidMethod === 'package' && !pct) st.links[token].credits = (st.links[token].credits || 0) + 1;
      log(st, lessonEvent('cancelled', 'customer', { ...lesson, token, customerId: link.customerId, name: link.firstName },
        { reason: reasonLabelOf(opts), reasonCategory: data.reasonCategory, pct: pct || undefined }));
      notify();
    },
    onAuth(cb) { setTimeout(() => cb(user), 0); return () => {}; },
    async signIn() {}, async signOut() {},
    async ownerStatus() { return 'coach'; }, async claim() {},
    watchBookings(from, to, cb) { return listen(() => cb(list('bookings').filter(inRange(from, to)))); },
    async getBookings(from, to) { return list('bookings').filter(inRange(from, to)); },
    async getCustomerBookings(customerId) { return list('bookings').filter(b => b.customerId === customerId); },
    watchUnpaid(cb) { return listen(() => cb(list('bookings').filter(b => b.status === 'unpaid'))); },
    watchSlots(from, to, cb) { return listen(() => cb(list('slots').filter(inRange(from, to)))); },
    async syncDays() { return 0; },
    watchLinks(cb) { return listen(() => cb(list('links'))); },
    watchPackages(from, to, cb) { return listen(() => cb(list('packages').filter(inRange(from, to, 'paidOn')))); },
    async getHistory(n = 200) { return list('history').sort((a, b) => b.at.localeCompare(a.at)).slice(0, n); },
    async getCustomerHistory(customerId) { return list('history').filter(e => e.customerId === customerId); },
    async setPaid(bk, method) {
      const st = fresh(); const data = { status: 'paid', paidOn: todayStr(), paidMethod: method, paidAt: now() };
      st.bookings[bk.id] = { ...st.bookings[bk.id], ...data };
      if (bk.token) mirrors(st, bk.token)[bk.id] = mirrorOf(st.bookings[bk.id]);
      log(st, lessonEvent('paid', 'coach', bk, { method }));
      notify();
    },
    async setUnpaid(bk) {
      const st = fresh(); const data = { status: 'unpaid', paidOn: null, paidMethod: null, paidAt: null };
      st.bookings[bk.id] = { ...st.bookings[bk.id], ...data };
      if (bk.token) mirrors(st, bk.token)[bk.id] = mirrorOf(st.bookings[bk.id]);
      log(st, lessonEvent('unpaid', 'coach', bk, { method: bk.paidMethod || bk.method }));
      notify();
    },
    async addBookingAsCoach(b) {
      const st = fresh(); const id = newId();
      const extra = { createdBy: 'coach', createdAt: now() };
      if (b.method === 'package') extra.paidAt = now();
      const booking = newBooking(b, extra);
      st.bookings[id] = booking;
      claim(st, b.date, b.time, booking.minutes, id, true);
      if (b.token) mirrors(st, b.token)[id] = mirrorOf(booking);
      if (b.method === 'package' && b.token && st.links[b.token]) st.links[b.token].credits = (st.links[b.token].credits || 0) - 1;
      log(st, lessonEvent('booked', 'coach', { ...booking, id }));
      notify();
    },
    async cancelBooking(bk, others, opts = {}) {
      const st = fresh(), pct = Number(opts.pct) || 0, credit = Number(opts.credit) || 0;
      if (credit && bk.token && st.links[bk.token]) st.links[bk.token].moneyCredit = (st.links[bk.token].moneyCredit || 0) + credit;
      const data = { ...cancelData(bk, opts, 'coach', now()), ...(credit ? { creditGiven: credit } : {}) };
      Object.assign(st.bookings[bk.id], data);
      (bk.slotIds || blockIds(bk.date, bk.time, bk.minutes)).forEach(id => freeSlot(st, id, bk.id, others));
      if (bk.token) {
        mirrors(st, bk.token)[bk.id] = mirrorOf(st.bookings[bk.id]);
        if (bk.paidMethod === 'package' && !pct && st.links[bk.token]) st.links[bk.token].credits = (st.links[bk.token].credits || 0) + 1;
      }
      log(st, lessonEvent('cancelled', 'coach', bk, { method: bk.paidMethod === 'package' ? 'package' : bk.method,
        reason: reasonLabelOf(opts), reasonCategory: data.reasonCategory, credit: credit || undefined, pct: pct || undefined }));
      notify();
    },
    async adjustCredit(c, amount, reason) {
      const st = fresh();
      if (c.token && st.links[c.token]) st.links[c.token].moneyCredit = (st.links[c.token].moneyCredit || 0) + amount;
      log(st, { type: 'adjustment', by: 'coach', customerId: c.id, name: c.name, token: c.token, amount, reason });
      notify();
    },
    async payMonth(c, bill, method, month, monthLabel) {
      const st = fresh(), today = todayStr();
      bill.unpaidLessons.forEach(l => {
        const data = { status: 'paid', paidOn: today, paidMethod: method, paidAt: now() };
        st.bookings[l.id] = { ...st.bookings[l.id], ...data };
        if (l.token) mirrors(st, l.token)[l.id] = mirrorOf(st.bookings[l.id]);
      });
      if (bill.creditUsed) { if (c.token && st.links[c.token]) st.links[c.token].moneyCredit = (st.links[c.token].moneyCredit || 0) - bill.creditUsed; }
      log(st, { type: 'bill_paid', by: 'coach', customerId: c.id, name: c.name, token: c.token, month, monthLabel, amount: bill.due, method,
        creditUsed: bill.creditUsed > 0 ? bill.creditUsed : undefined, lessons: bill.unpaidLessons.length });
      notify();
    },
    async getHistoryRange(from, to) { return list('history').filter(e => e.date && e.date >= from && e.date <= to); },
    async markTaken(bk, taken) {
      const st = fresh(); Object.assign(st.bookings[bk.id], taken ? { taken: true, takenAt: now() } : { taken: false, takenAt: null });
      log(st, lessonEvent(taken ? 'taken' : 'untaken', 'coach', bk)); notify();
    },
    async blockSlot(date, time) {
      const st = fresh();
      blockTimes(time, 60).forEach(t => { const id = slotKey(date, t); if (!st.slots[id]) st.slots[id] = { date, time: t, blocked: true }; });
      log(st, { type: 'blocked', by: 'coach', date, time }); notify();
    },
    async unblockSlot(date, time) {
      const st = fresh();
      blockTimes(time, 60).forEach(t => { const id = slotKey(date, t); if (st.slots[id] && st.slots[id].blocked) delete st.slots[id]; });
      log(st, { type: 'unblocked', by: 'coach', date, time }); notify();
    },
    watchCustomers(cb) { return listen(() => cb(list('customers'))); },
    async saveCustomer(c, prev) {
      const st = fresh(); const isNew = !c.id; const id = c.id || newId(); const token = c.token || makeToken();
      const data = { name: c.name, phone: c.phone || '', lessonTypeId: c.lessonTypeId, rate: Number(c.rate) || 0, token };
      st.customers[id] = data;
      st.links[token] = { credits: 0, ...(st.links[token] || {}), customerId: id, firstName: firstName(c.name), lessonTypeId: c.lessonTypeId, rate: data.rate };
      const base = { by: 'coach', customerId: id, name: c.name, token };
      if (isNew) log(st, { ...base, type: 'customer_added', rate: data.rate });
      else if (prev && Number(prev.rate) !== data.rate) log(st, { ...base, type: 'rate_changed', fromRate: Number(prev.rate) || 0, rate: data.rate });
      else log(st, { ...base, type: 'customer_updated' });
      notify(); return { id, ...data };
    },
    async deleteCustomer(c) {
      const st = fresh(); delete st.customers[c.id]; if (c.token) delete st.links[c.token];
      log(st, { type: 'customer_deleted', by: 'coach', customerId: c.id, name: c.name });
      notify();
    },
    async addPackage(c, p) {
      const st = fresh(); const pid = newId();
      st.packages[pid] = { customerId: c.id, token: c.token, name: c.name, size: p.size, amount: p.amount, method: p.method, paidOn: todayStr(), createdAt: now() };
      st.links[c.token].credits = (st.links[c.token].credits || 0) + p.size;
      log(st, { type: 'package_added', by: 'coach', customerId: c.id, name: c.name, token: c.token, packageId: pid, size: p.size, amount: p.amount, method: p.method });
      notify();
    },
    async removePackage(p) {
      const st = fresh(); delete st.packages[p.id];
      if (p.token && st.links[p.token]) st.links[p.token].credits = (st.links[p.token].credits || 0) - p.size;
      log(st, { type: 'package_removed', by: 'coach', customerId: p.customerId, name: p.name, token: p.token, packageId: p.id, size: p.size, amount: p.amount, method: p.method });
      notify();
    }
  };
}

const monthStartOf = ds => ds.slice(0, 8) + '01';
function seed() {
  const st = { settings: { main: { location: 'Demo court · your location here', hoursText: 'Mon–Sat, mornings and afternoons', coachPhone: '' } },
    customers: {}, links: {}, lessons: {}, bookings: {}, slots: {}, packages: {}, history: {} };
  const ago = h => new Date(Date.now() - h * 3600000).toISOString();
  let n = 0;
  const log = (e, h) => { st.history['h' + (n++)] = { ...e, at: ago(h) }; };
  const people = [
    ['Maya Lee', 'private', 100, 'demo-maya-0001', 0], ['Jordan Brooks', 'semi', 60, 'demo-jordan-01', 0],
    ['Leo Martinez', 'junior', 80, 'demo-leo-00001', 0], ['Ava Kim', 'private', 100, 'demo-ava-00001', 5]
  ];
  people.forEach(([name, type, rate, token, credits], i) => {
    const id = 'c' + i;
    st.customers[id] = { name, phone: `(808) 555-01${10 + i}`, lessonTypeId: type, rate, token };
    st.links[token] = { customerId: id, firstName: firstName(name), lessonTypeId: type, rate, credits };
    if (token === 'demo-maya-0001') st.links[token].weekly = [{ dow: 2, time: '16:00' }];
    log({ type: 'customer_added', by: 'coach', customerId: id, name, token, rate }, 200 - i);
  });
  const today = todayStr(), ws = weekStart(today);
  st.packages.p0 = { customerId: 'c3', token: 'demo-ava-00001', name: 'Ava Kim', size: 6, amount: 450, method: 'venmo', paidOn: addDays(ws, 1) > today ? today : addDays(ws, 1), createdAt: ago(60) };
  log({ type: 'package_added', by: 'coach', customerId: 'c3', name: 'Ava Kim', token: 'demo-ava-00001', packageId: 'p0', size: 6, amount: 450, method: 'venmo' }, 60);
  const names = { private: 'Private lesson', semi: 'Semi-private', junior: 'Junior lesson' };
  const add = (cid, date, time, method, paid, h) => {
    const c = st.customers[cid]; const id = 'b' + Object.keys(st.bookings).length;
    const b = { token: c.token, customerId: cid, name: firstName(c.name), lessonTypeId: c.lessonTypeId, lessonName: names[c.lessonTypeId],
      minutes: c.lessonTypeId === 'junior' ? 45 : 60, date, time, rate: priceFor(c.rate, c.lessonTypeId === 'junior' ? 45 : 60), hourly: c.rate, method, status: paid ? 'paid' : 'unpaid',
      paidOn: paid ? today : null, paidMethod: paid ? method : null, paidAt: paid ? ago(h - 1) : null, slotId: slotKey(date, time),
      createdBy: 'customer', createdAt: ago(h) };
    b.slotIds = blockIds(date, time, b.minutes);
    st.bookings[id] = b;
    blockTimes(time, b.minutes).forEach(t => { st.slots[slotKey(date, t)] = { date, time: t, bookingId: id }; });
    (st.lessons[c.token] = st.lessons[c.token] || {})[id] = mirrorOf(b);
    log(lessonEvent('booked', 'customer', { ...b, id }), h);
    if (paid && method !== 'package') log(lessonEvent('paid', 'coach', { ...b, id }, { method }), h - 1);
  };
  add('c1', addDays(today, 1), '07:00', 'cash', false, 30);
  add('c3', addDays(ws, 1), '08:00', 'package', true, 50);
  add('c1', addDays(ws, 2), '15:00', 'venmo', true, 40);
  add('c0', addDays(ws, 2), '16:00', 'venmo', false, 20);
  add('c2', addDays(ws, 3), '17:00', 'cash', false, 10);
  add('c0', addDays(today, 1) > addDays(ws, 2) ? addDays(today, 3) : addDays(today, 4), '09:00', 'venmo', false, 5);
  // Some cancelled lessons this month, kept on the record, so Stats has something to show.
  const cancelSeed = (cid, date, time, extra) => {
    add(cid, date, time, 'bill', false, 72);
    const id = 'b' + (Object.keys(st.bookings).length - 1), b = st.bookings[id];
    Object.assign(b, { cancelled: true, blocks: [], ...extra });
    Object.keys(st.slots).forEach(k => { if (st.slots[k].bookingId === id) delete st.slots[k]; });
    st.lessons[b.token][id] = mirrorOf(b);
    log(lessonEvent('cancelled', extra.cancelledBy, { ...b, id }, { reason: extra.reasonCategory, reasonCategory: extra.reasonCategory, pct: extra.feePercent || undefined }), 48);
  };
  const m1 = monthStartOf(today);
  cancelSeed('c0', addDays(m1, 1), '16:00', { reasonCategory: 'sick', reasonNote: '', cancelledAt: ago(80), cancelledBy: 'customer', noticeHours: 30, feePercent: 0, feeAmount: 0 });
  cancelSeed('c1', addDays(m1, 2), '15:00', { reasonCategory: 'travel', reasonNote: '', cancelledAt: ago(60), cancelledBy: 'customer', noticeHours: 5, feePercent: 50, feeAmount: 30 });
  cancelSeed('c2', addDays(m1, 3), '17:00', { reasonCategory: 'weather', reasonNote: '', cancelledAt: ago(56), cancelledBy: 'coach', noticeHours: 1.5, feePercent: 0, feeAmount: 0 });
  cancelSeed('c1', addDays(m1, 4), '15:00', { reasonCategory: 'conflict', reasonNote: '', cancelledAt: ago(40), cancelledBy: 'customer', noticeHours: 80, feePercent: 0, feeAmount: 0 });
  // An older-style cancel that only exists in the activity log, with a free-text reason ("Rain / weather" → Weather).
  log({ type: 'cancelled', by: 'coach', customerId: 'c0', name: 'Maya', token: 'demo-maya-0001', bookingId: 'gone1', date: m1, time: '08:00',
    method: 'venmo', lessonName: 'Private lesson', rate: 100, reason: 'Rain / weather' }, 120);
  return st;
}
