// Data layer. Uses Firebase when firebase-config.js is filled in,
// otherwise (or with ?demo in the URL) a demo store kept in this browser.
import { firebaseConfig } from './firebase-config.js';
import { withDefaults, slotKey, makeToken, firstName, todayStr, addDays, weekStart, startAtDate, mirrorOf } from './common.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
export const isDemo = !firebaseConfig.projectId || new URLSearchParams(location.search).has('demo');

let apiPromise;
export function getApi() {
  if (!apiPromise) apiPromise = isDemo ? Promise.resolve(demoApi()) : fireApi();
  return apiPromise;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{8,64}$/;

function newBooking(b, extra) {
  const booking = {
    token: b.token || '', customerId: b.customerId, name: b.name, lessonTypeId: b.lessonTypeId, lessonName: b.lessonName,
    minutes: Number(b.minutes) || 60, date: b.date, time: b.time, rate: Number(b.rate) || 0, method: b.method,
    status: b.method === 'package' ? 'paid' : 'unpaid', slotId: slotKey(b.date, b.time), ...extra
  };
  if (b.method === 'package') { booking.paidOn = todayStr(); booking.paidMethod = 'package'; }
  return booking;
}

async function fireApi() {
  const [appMod, fs, authMod] = await Promise.all([
    import(SDK + 'firebase-app.js'), import(SDK + 'firebase-firestore.js'), import(SDK + 'firebase-auth.js')
  ]);
  const { doc, getDoc, setDoc, deleteDoc, collection, query, where, onSnapshot, writeBatch, serverTimestamp, getDocs, increment } = fs;
  const app = appMod.initializeApp(firebaseConfig);
  const db = fs.getFirestore(app);
  let auth;
  const getAuth = () => auth || (auth = authMod.getAuth(app));
  const rows = snap => snap.docs.map(d => ({ id: d.id, ...d.data() }));
  const range = (col, from, to, field = 'date') => query(collection(db, col), where(field, '>=', from), where(field, '<=', to));
  const mirrorRef = (token, id) => doc(db, 'links', token, 'lessons', id);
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
    saveSettings(data) { return setDoc(doc(db, 'settings', 'main'), data, { merge: true }); },

    // ----- customer -----
    async getLink(token) {
      if (!TOKEN_RE.test(token || '')) return null;
      const s = await getDoc(doc(db, 'links', token));
      return s.exists() ? s.data() : null;
    },
    async getMyLessons(token) {
      if (!TOKEN_RE.test(token || '')) return [];
      return rows(await getDocs(collection(db, 'links', token, 'lessons')));
    },
    async getSlots(from, to) { return rows(await getDocs(range('slots', from, to))); },
    async bookAsCustomer(token, link, b) {
      const ref = doc(collection(db, 'bookings'));
      const booking = newBooking({ ...b, token, customerId: link.customerId, name: link.firstName, rate: link.rate },
        { startAt: startAtDate(b.date, b.time), createdAt: serverTimestamp(), createdBy: 'customer' });
      const batch = writeBatch(db);
      batch.set(ref, booking);
      batch.set(doc(db, 'slots', booking.slotId), { date: b.date, time: b.time, bookingId: ref.id });
      batch.set(mirrorRef(token, ref.id), mirrorOf(booking));
      if (b.method === 'package') batch.update(doc(db, 'links', token), { credits: increment(-1), lastCreditBooking: ref.id });
      await batch.commit();
      return ref.id;
    },
    async moveLesson(token, lesson, date, time) {
      const batch = writeBatch(db);
      const slotId = slotKey(date, time);
      batch.update(doc(db, 'bookings', lesson.id), { date, time, slotId, startAt: startAtDate(date, time), movedAt: serverTimestamp() });
      batch.set(doc(db, 'slots', slotId), { date, time, bookingId: lesson.id });
      await freeSlotIfMine(batch, slotKey(lesson.date, lesson.time), lesson.id);
      batch.update(mirrorRef(token, lesson.id), { date, time });
      await batch.commit();
    },
    async cancelLesson(token, lesson) {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'bookings', lesson.id));
      await freeSlotIfMine(batch, slotKey(lesson.date, lesson.time), lesson.id);
      batch.delete(mirrorRef(token, lesson.id));
      if (lesson.paidMethod === 'package') batch.update(doc(db, 'links', token), { credits: increment(1), lastCreditBooking: lesson.id });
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
    watchUnpaid(cb, err) { return onSnapshot(query(collection(db, 'bookings'), where('status', '==', 'unpaid')), s => cb(rows(s)), err); },
    watchSlots(from, to, cb, err) { return onSnapshot(range('slots', from, to), s => cb(rows(s)), err); },
    watchLinks(cb, err) { return onSnapshot(collection(db, 'links'), s => cb(rows(s)), err); },
    watchPackages(from, to, cb, err) { return onSnapshot(range('packages', from, to, 'paidOn'), s => cb(rows(s)), err); },
    async updateBooking(bk, data) {
      const batch = writeBatch(db);
      batch.update(doc(db, 'bookings', bk.id), data);
      if (bk.token) batch.set(mirrorRef(bk.token, bk.id), mirrorOf({ ...bk, ...data }));
      await batch.commit();
    },
    async addBookingAsCoach(b) {
      const ref = doc(collection(db, 'bookings'));
      const booking = newBooking(b, { startAt: startAtDate(b.date, b.time), createdAt: serverTimestamp(), createdBy: 'coach' });
      const batch = writeBatch(db);
      batch.set(ref, booking);
      const s = await getDoc(doc(db, 'slots', booking.slotId));
      if (!s.exists() || s.data().blocked) batch.set(doc(db, 'slots', booking.slotId), { date: b.date, time: b.time, bookingId: ref.id });
      if (b.token) batch.set(mirrorRef(b.token, ref.id), mirrorOf(booking));
      if (b.method === 'package' && b.token) batch.update(doc(db, 'links', b.token), { credits: increment(-1), lastCreditBooking: ref.id });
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
      await batch.commit();
    },
    blockSlot(date, time) { return setDoc(doc(db, 'slots', slotKey(date, time)), { date, time, blocked: true }); },
    unblockSlot(date, time) { return deleteDoc(doc(db, 'slots', slotKey(date, time))); },

    watchCustomers(cb, err) { return onSnapshot(collection(db, 'customers'), s => cb(rows(s)), err); },
    async saveCustomer(c) {
      const isNew = !c.id;
      const id = c.id || doc(collection(db, 'customers')).id;
      const token = c.token || makeToken();
      const data = { name: c.name, phone: c.phone || '', lessonTypeId: c.lessonTypeId, rate: Number(c.rate) || 0, token };
      const batch = writeBatch(db);
      batch.set(doc(db, 'customers', id), data);
      const link = { customerId: id, firstName: firstName(c.name), lessonTypeId: c.lessonTypeId, rate: data.rate };
      batch.set(doc(db, 'links', token), isNew || !c.token ? { ...link, credits: 0 } : link, { merge: true });
      await batch.commit();
      return { id, ...data };
    },
    async deleteCustomer(c) {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'customers', c.id));
      if (c.token) batch.delete(doc(db, 'links', c.token));
      await batch.commit();
    },
    async addPackage(c, p) {
      const batch = writeBatch(db);
      batch.set(doc(collection(db, 'packages')), { customerId: c.id, token: c.token, name: c.name, size: p.size, amount: p.amount,
        method: p.method, paidOn: todayStr(), createdAt: serverTimestamp() });
      batch.update(doc(db, 'links', c.token), { credits: increment(p.size) });
      await batch.commit();
    },
    async removePackage(p) {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'packages', p.id));
      if (p.token) batch.update(doc(db, 'links', p.token), { credits: increment(-p.size) });
      await batch.commit();
    }
  };
}

// ---------- Demo store (this browser only) ----------
function demoApi() {
  const KEY = 'coachkj-demo-v2';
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
  const user = { uid: 'demo', email: 'demo@coachkj', name: 'Coach KJ' };
  const denied = () => { const e = new Error('denied'); e.code = 'permission-denied'; return e; };
  const mirrors = (st, token) => (st.lessons[token] = st.lessons[token] || {});
  const freeSlot = (st, sid, bid, others = []) => {
    if (st.slots[sid] && st.slots[sid].bookingId === bid) { if (others.length) st.slots[sid].bookingId = others[0].id; else delete st.slots[sid]; }
  };

  return {
    demo: true,
    async getSettings() { return withDefaults(load().settings.main); },
    watchSettings(cb) { return listen(() => cb(withDefaults(load().settings.main))); },
    async saveSettings(data) { load().settings.main = { ...load().settings.main, ...data }; notify(); },
    async getLink(token) { return fresh().links[token] || null; },
    async getMyLessons(token) { return Object.entries(load().lessons[token] || {}).map(([id, v]) => ({ id, ...v })); },
    async getSlots(from, to) { return list('slots').filter(inRange(from, to)); },
    async bookAsCustomer(token, link, b) {
      const st = fresh(); const sid = slotKey(b.date, b.time);
      if (st.slots[sid]) throw denied();
      if (b.method === 'package' && !((st.links[token].credits || 0) > 0)) throw denied();
      const id = newId();
      const booking = newBooking({ ...b, token, customerId: link.customerId, name: link.firstName, rate: link.rate }, { createdBy: 'customer' });
      st.bookings[id] = booking;
      st.slots[sid] = { date: b.date, time: b.time, bookingId: id };
      mirrors(st, token)[id] = mirrorOf(booking);
      if (b.method === 'package') st.links[token].credits -= 1;
      notify(); return id;
    },
    async moveLesson(token, lesson, date, time) {
      const st = fresh(); const sid = slotKey(date, time);
      if (st.slots[sid]) throw denied();
      const bk = st.bookings[lesson.id]; if (!bk) throw denied();
      freeSlot(st, slotKey(lesson.date, lesson.time), lesson.id);
      Object.assign(bk, { date, time, slotId: sid });
      st.slots[sid] = { date, time, bookingId: lesson.id };
      Object.assign(mirrors(st, token)[lesson.id], { date, time });
      notify();
    },
    async cancelLesson(token, lesson) {
      const st = fresh();
      delete st.bookings[lesson.id];
      freeSlot(st, slotKey(lesson.date, lesson.time), lesson.id);
      delete mirrors(st, token)[lesson.id];
      if (lesson.paidMethod === 'package') st.links[token].credits = (st.links[token].credits || 0) + 1;
      notify();
    },
    onAuth(cb) { setTimeout(() => cb(user), 0); return () => {}; },
    async signIn() {}, async signOut() {},
    async ownerStatus() { return 'coach'; }, async claim() {},
    watchBookings(from, to, cb) { return listen(() => cb(list('bookings').filter(inRange(from, to)))); },
    async getBookings(from, to) { return list('bookings').filter(inRange(from, to)); },
    watchUnpaid(cb) { return listen(() => cb(list('bookings').filter(b => b.status === 'unpaid'))); },
    watchSlots(from, to, cb) { return listen(() => cb(list('slots').filter(inRange(from, to)))); },
    watchLinks(cb) { return listen(() => cb(list('links'))); },
    watchPackages(from, to, cb) { return listen(() => cb(list('packages').filter(inRange(from, to, 'paidOn')))); },
    async updateBooking(bk, data) {
      const st = fresh(); st.bookings[bk.id] = { ...st.bookings[bk.id], ...data };
      if (bk.token) mirrors(st, bk.token)[bk.id] = mirrorOf(st.bookings[bk.id]);
      notify();
    },
    async addBookingAsCoach(b) {
      const st = fresh(); const id = newId();
      const booking = newBooking(b, { createdBy: 'coach' });
      st.bookings[id] = booking;
      if (!st.slots[booking.slotId] || st.slots[booking.slotId].blocked) st.slots[booking.slotId] = { date: b.date, time: b.time, bookingId: id };
      if (b.token) mirrors(st, b.token)[id] = mirrorOf(booking);
      if (b.method === 'package' && b.token && st.links[b.token]) st.links[b.token].credits = (st.links[b.token].credits || 0) - 1;
      notify();
    },
    async cancelBooking(bk, others) {
      const st = fresh(); delete st.bookings[bk.id];
      freeSlot(st, bk.slotId || slotKey(bk.date, bk.time), bk.id, others);
      if (bk.token) {
        delete mirrors(st, bk.token)[bk.id];
        if (bk.paidMethod === 'package' && st.links[bk.token]) st.links[bk.token].credits = (st.links[bk.token].credits || 0) + 1;
      }
      notify();
    },
    async blockSlot(date, time) { fresh().slots[slotKey(date, time)] = { date, time, blocked: true }; notify(); },
    async unblockSlot(date, time) { delete fresh().slots[slotKey(date, time)]; notify(); },
    watchCustomers(cb) { return listen(() => cb(list('customers'))); },
    async saveCustomer(c) {
      const st = fresh(); const id = c.id || newId(); const token = c.token || makeToken();
      const data = { name: c.name, phone: c.phone || '', lessonTypeId: c.lessonTypeId, rate: Number(c.rate) || 0, token };
      st.customers[id] = data;
      st.links[token] = { credits: 0, ...(st.links[token] || {}), customerId: id, firstName: firstName(c.name), lessonTypeId: c.lessonTypeId, rate: data.rate };
      notify(); return { id, ...data };
    },
    async deleteCustomer(c) { const st = fresh(); delete st.customers[c.id]; if (c.token) delete st.links[c.token]; notify(); },
    async addPackage(c, p) {
      const st = fresh();
      st.packages[newId()] = { customerId: c.id, token: c.token, name: c.name, size: p.size, amount: p.amount, method: p.method, paidOn: todayStr() };
      st.links[c.token].credits = (st.links[c.token].credits || 0) + p.size;
      notify();
    },
    async removePackage(p) {
      const st = fresh(); delete st.packages[p.id];
      if (p.token && st.links[p.token]) st.links[p.token].credits = (st.links[p.token].credits || 0) - p.size;
      notify();
    }
  };
}

function seed() {
  const st = { settings: { main: { location: 'Demo court · your location here', hoursText: 'Mon–Sat, mornings and afternoons', coachPhone: '' } },
    customers: {}, links: {}, lessons: {}, bookings: {}, slots: {}, packages: {} };
  const people = [
    ['Maya Lee', 'private', 75, 'demo-maya-0001', 0], ['Jordan Brooks', 'semi', 45, 'demo-jordan-01', 0],
    ['Leo Martinez', 'junior', 50, 'demo-leo-00001', 0], ['Ava Kim', 'private', 80, 'demo-ava-00001', 5]
  ];
  people.forEach(([name, type, rate, token, credits], i) => {
    const id = 'c' + i;
    st.customers[id] = { name, phone: `(808) 555-01${10 + i}`, lessonTypeId: type, rate, token };
    st.links[token] = { customerId: id, firstName: firstName(name), lessonTypeId: type, rate, credits };
  });
  const today = todayStr(), ws = weekStart(today);
  st.packages.p0 = { customerId: 'c3', token: 'demo-ava-00001', name: 'Ava Kim', size: 6, amount: 450, method: 'venmo', paidOn: addDays(ws, 1) };
  const names = { private: 'Private lesson', semi: 'Semi-private', junior: 'Junior lesson' };
  const add = (cid, date, time, method, paid) => {
    const c = st.customers[cid]; const id = 'b' + Object.keys(st.bookings).length;
    const b = { token: c.token, customerId: cid, name: firstName(c.name), lessonTypeId: c.lessonTypeId, lessonName: names[c.lessonTypeId],
      minutes: c.lessonTypeId === 'junior' ? 45 : 60, date, time, rate: c.rate, method, status: paid ? 'paid' : 'unpaid',
      paidOn: paid ? date : null, paidMethod: paid ? method : null, slotId: slotKey(date, time), createdBy: 'customer' };
    st.bookings[id] = b;
    st.slots[b.slotId] = { date, time, bookingId: id };
    (st.lessons[c.token] = st.lessons[c.token] || {})[id] = mirrorOf(b);
  };
  add('c1', addDays(today, 1), '07:00', 'cash', false);
  add('c3', addDays(ws, 1), '08:00', 'package', true);
  add('c1', addDays(ws, 2), '15:00', 'venmo', true);
  add('c0', addDays(ws, 2), '16:00', 'venmo', false);
  add('c2', addDays(ws, 3), '17:00', 'cash', false);
  add('c0', addDays(today, 1) > addDays(ws, 2) ? addDays(today, 3) : addDays(today, 4), '09:00', 'venmo', false);
  return st;
}
