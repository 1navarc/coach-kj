// Data layer. Uses Firebase when firebase-config.js is filled in,
// otherwise (or with ?demo in the URL) a demo store kept in this browser.
// Every change also writes a time-stamped entry to the activity log (history),
// and entries about a customer are copied to their own link so they can see them.
import { firebaseConfig } from './firebase-config.js';
import { withDefaults, slotKey, makeToken, firstName, todayStr, addDays, weekStart, startAtDate, mirrorOf, CUSTOMER_EVENTS } from './common.js';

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
    status: b.method === 'package' ? 'paid' : 'unpaid', slotId: slotKey(b.date, b.time), ...extra
  };
  if (b.method === 'package') { booking.paidOn = todayStr(); booking.paidMethod = 'package'; }
  return booking;
}
// The activity-log entry for something that happened to a lesson.
function lessonEvent(type, by, bk, extra = {}) {
  return clean({ type, by, customerId: bk.customerId, name: bk.name, token: bk.token || undefined, bookingId: bk.id,
    date: bk.date, time: bk.time, method: bk.method, lessonName: bk.lessonName, rate: Number(bk.rate) || 0, ...extra });
}

async function fireApi() {
  const [appMod, fs, authMod] = await Promise.all([
    import(SDK + 'firebase-app.js'), import(SDK + 'firebase-firestore.js'), import(SDK + 'firebase-auth.js')
  ]);
  const { doc, getDoc, setDoc, collection, query, where, orderBy, limit, onSnapshot, writeBatch, serverTimestamp, getDocs, increment } = fs;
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
  async function freeSlotIfMine(batch, slotId, bookingId, others = []) {
    const s = await getDoc(doc(db, 'slots', slotId));
    if (s.exists() && s.data().bookingId === bookingId) {
      if (others.length) batch.update(doc(db, 'slots', slotId), { bookingId: others[0].id });
      else batch.delete(doc(db, 'slots', slotId));
    }
  }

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
    async getMyLessons(token) {
      if (!TOKEN_RE.test(token || '')) return [];
      return rows(await getDocs(collection(db, 'links', token, 'lessons')));
    },
    async getMyHistory(token) {
      if (!TOKEN_RE.test(token || '')) return [];
      return rows(await getDocs(collection(db, 'links', token, 'history')));
    },
    async getSlots(from, to) { return rows(await getDocs(range('slots', from, to))); },
    async bookAsCustomer(token, link, b) {
      const ref = doc(collection(db, 'bookings'));
      const extra = { startAt: startAtDate(b.date, b.time), createdAt: serverTimestamp(), createdBy: 'customer' };
      if (b.method === 'package') extra.paidAt = serverTimestamp();
      const booking = newBooking({ ...b, token, customerId: link.customerId, name: link.firstName, rate: link.rate }, extra);
      const batch = writeBatch(db);
      batch.set(ref, booking);
      batch.set(doc(db, 'slots', booking.slotId), { date: b.date, time: b.time, bookingId: ref.id });
      batch.set(mirrorRef(token, ref.id), mirrorOf(booking));
      if (b.method === 'package') batch.update(doc(db, 'links', token), { credits: increment(-1), lastCreditBooking: ref.id });
      log(batch, lessonEvent('booked', 'customer', { ...booking, id: ref.id }));
      await batch.commit();
      return ref.id;
    },
    async moveLesson(token, link, lesson, date, time) {
      const batch = writeBatch(db);
      const slotId = slotKey(date, time);
      batch.update(doc(db, 'bookings', lesson.id), { date, time, slotId, startAt: startAtDate(date, time), movedAt: serverTimestamp() });
      batch.set(doc(db, 'slots', slotId), { date, time, bookingId: lesson.id });
      await freeSlotIfMine(batch, slotKey(lesson.date, lesson.time), lesson.id);
      batch.update(mirrorRef(token, lesson.id), { date, time });
      log(batch, lessonEvent('moved', 'customer', { ...lesson, token, customerId: link.customerId, name: link.firstName },
        { date, time, fromDate: lesson.date, fromTime: lesson.time }));
      await batch.commit();
    },
    async cancelLesson(token, link, lesson) {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'bookings', lesson.id));
      await freeSlotIfMine(batch, slotKey(lesson.date, lesson.time), lesson.id);
      batch.delete(mirrorRef(token, lesson.id));
      if (lesson.paidMethod === 'package') batch.update(doc(db, 'links', token), { credits: increment(1), lastCreditBooking: lesson.id });
      log(batch, lessonEvent('cancelled', 'customer', { ...lesson, token, customerId: link.customerId, name: link.firstName }));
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
    watchSlots(from, to, cb, err) { return onSnapshot(range('slots', from, to), s => cb(rows(s)), err); },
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
      const s = await getDoc(doc(db, 'slots', booking.slotId));
      if (!s.exists() || s.data().blocked) batch.set(doc(db, 'slots', booking.slotId), { date: b.date, time: b.time, bookingId: ref.id });
      if (b.token) batch.set(mirrorRef(b.token, ref.id), mirrorOf(booking));
      if (b.method === 'package' && b.token) batch.update(doc(db, 'links', b.token), { credits: increment(-1), lastCreditBooking: ref.id });
      log(batch, lessonEvent('booked', 'coach', { ...booking, id: ref.id }));
      await batch.commit();
    },
    async cancelBooking(bk, others) {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'bookings', bk.id));
      await freeSlotIfMine(batch, bk.slotId || slotKey(bk.date, bk.time), bk.id, others);
      if (bk.token) {
        batch.delete(mirrorRef(bk.token, bk.id));
        if (bk.paidMethod === 'package') batch.update(doc(db, 'links', bk.token), { credits: increment(1), lastCreditBooking: bk.id });
      }
      log(batch, lessonEvent('cancelled', 'coach', bk, { method: bk.paidMethod === 'package' ? 'package' : bk.method }));
      await batch.commit();
    },
    async blockSlot(date, time) {
      const batch = writeBatch(db);
      batch.set(doc(db, 'slots', slotKey(date, time)), { date, time, blocked: true });
      log(batch, { type: 'blocked', by: 'coach', date, time });
      await batch.commit();
    },
    async unblockSlot(date, time) {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'slots', slotKey(date, time)));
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
  const KEY = 'coachkj-demo-v3';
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

  return {
    demo: true,
    async getSettings() { return withDefaults(load().settings.main); },
    watchSettings(cb) { return listen(() => cb(withDefaults(load().settings.main))); },
    async saveSettings(data, ev) { const st = fresh(); st.settings.main = { ...st.settings.main, ...data }; log(st, { by: 'coach', ...(ev || { type: 'settings_saved' }) }); notify(); },
    async getLink(token) { return fresh().links[token] || null; },
    async getMyLessons(token) { return Object.entries(load().lessons[token] || {}).map(([id, v]) => ({ id, ...v })); },
    async getMyHistory(token) { return list('history').filter(e => e.token === token && CUSTOMER_EVENTS.includes(e.type)); },
    async getSlots(from, to) { return list('slots').filter(inRange(from, to)); },
    async bookAsCustomer(token, link, b) {
      const st = fresh(); const sid = slotKey(b.date, b.time);
      if (st.slots[sid]) throw denied();
      if (b.method === 'package' && !((st.links[token].credits || 0) > 0)) throw denied();
      const id = newId();
      const extra = { createdBy: 'customer', createdAt: now() };
      if (b.method === 'package') extra.paidAt = now();
      const booking = newBooking({ ...b, token, customerId: link.customerId, name: link.firstName, rate: link.rate }, extra);
      st.bookings[id] = booking;
      st.slots[sid] = { date: b.date, time: b.time, bookingId: id };
      mirrors(st, token)[id] = mirrorOf(booking);
      if (b.method === 'package') st.links[token].credits -= 1;
      log(st, lessonEvent('booked', 'customer', { ...booking, id }));
      notify(); return id;
    },
    async moveLesson(token, link, lesson, date, time) {
      const st = fresh(); const sid = slotKey(date, time);
      if (st.slots[sid]) throw denied();
      const bk = st.bookings[lesson.id]; if (!bk) throw denied();
      freeSlot(st, slotKey(lesson.date, lesson.time), lesson.id);
      Object.assign(bk, { date, time, slotId: sid, movedAt: now() });
      st.slots[sid] = { date, time, bookingId: lesson.id };
      Object.assign(mirrors(st, token)[lesson.id], { date, time });
      log(st, lessonEvent('moved', 'customer', { ...lesson, token, customerId: link.customerId, name: link.firstName },
        { date, time, fromDate: lesson.date, fromTime: lesson.time }));
      notify();
    },
    async cancelLesson(token, link, lesson) {
      const st = fresh();
      delete st.bookings[lesson.id];
      freeSlot(st, slotKey(lesson.date, lesson.time), lesson.id);
      delete mirrors(st, token)[lesson.id];
      if (lesson.paidMethod === 'package') st.links[token].credits = (st.links[token].credits || 0) + 1;
      log(st, lessonEvent('cancelled', 'customer', { ...lesson, token, customerId: link.customerId, name: link.firstName }));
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
      if (!st.slots[booking.slotId] || st.slots[booking.slotId].blocked) st.slots[booking.slotId] = { date: b.date, time: b.time, bookingId: id };
      if (b.token) mirrors(st, b.token)[id] = mirrorOf(booking);
      if (b.method === 'package' && b.token && st.links[b.token]) st.links[b.token].credits = (st.links[b.token].credits || 0) - 1;
      log(st, lessonEvent('booked', 'coach', { ...booking, id }));
      notify();
    },
    async cancelBooking(bk, others) {
      const st = fresh(); delete st.bookings[bk.id];
      freeSlot(st, bk.slotId || slotKey(bk.date, bk.time), bk.id, others);
      if (bk.token) {
        delete mirrors(st, bk.token)[bk.id];
        if (bk.paidMethod === 'package' && st.links[bk.token]) st.links[bk.token].credits = (st.links[bk.token].credits || 0) + 1;
      }
      log(st, lessonEvent('cancelled', 'coach', bk, { method: bk.paidMethod === 'package' ? 'package' : bk.method }));
      notify();
    },
    async blockSlot(date, time) { const st = fresh(); st.slots[slotKey(date, time)] = { date, time, blocked: true }; log(st, { type: 'blocked', by: 'coach', date, time }); notify(); },
    async unblockSlot(date, time) { const st = fresh(); delete st.slots[slotKey(date, time)]; log(st, { type: 'unblocked', by: 'coach', date, time }); notify(); },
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

function seed() {
  const st = { settings: { main: { location: 'Demo court · your location here', hoursText: 'Mon–Sat, mornings and afternoons', coachPhone: '' } },
    customers: {}, links: {}, lessons: {}, bookings: {}, slots: {}, packages: {}, history: {} };
  const ago = h => new Date(Date.now() - h * 3600000).toISOString();
  let n = 0;
  const log = (e, h) => { st.history['h' + (n++)] = { ...e, at: ago(h) }; };
  const people = [
    ['Maya Lee', 'private', 75, 'demo-maya-0001', 0], ['Jordan Brooks', 'semi', 45, 'demo-jordan-01', 0],
    ['Leo Martinez', 'junior', 50, 'demo-leo-00001', 0], ['Ava Kim', 'private', 80, 'demo-ava-00001', 5]
  ];
  people.forEach(([name, type, rate, token, credits], i) => {
    const id = 'c' + i;
    st.customers[id] = { name, phone: `(808) 555-01${10 + i}`, lessonTypeId: type, rate, token };
    st.links[token] = { customerId: id, firstName: firstName(name), lessonTypeId: type, rate, credits };
    log({ type: 'customer_added', by: 'coach', customerId: id, name, token, rate }, 200 - i);
  });
  const today = todayStr(), ws = weekStart(today);
  st.packages.p0 = { customerId: 'c3', token: 'demo-ava-00001', name: 'Ava Kim', size: 6, amount: 450, method: 'venmo', paidOn: addDays(ws, 1) > today ? today : addDays(ws, 1), createdAt: ago(60) };
  log({ type: 'package_added', by: 'coach', customerId: 'c3', name: 'Ava Kim', token: 'demo-ava-00001', packageId: 'p0', size: 6, amount: 450, method: 'venmo' }, 60);
  const names = { private: 'Private lesson', semi: 'Semi-private', junior: 'Junior lesson' };
  const add = (cid, date, time, method, paid, h) => {
    const c = st.customers[cid]; const id = 'b' + Object.keys(st.bookings).length;
    const b = { token: c.token, customerId: cid, name: firstName(c.name), lessonTypeId: c.lessonTypeId, lessonName: names[c.lessonTypeId],
      minutes: c.lessonTypeId === 'junior' ? 45 : 60, date, time, rate: c.rate, method, status: paid ? 'paid' : 'unpaid',
      paidOn: paid ? today : null, paidMethod: paid ? method : null, paidAt: paid ? ago(h - 1) : null, slotId: slotKey(date, time),
      createdBy: 'customer', createdAt: ago(h) };
    st.bookings[id] = b;
    st.slots[b.slotId] = { date, time, bookingId: id };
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
  return st;
}
