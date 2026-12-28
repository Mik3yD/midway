// Live plans on Firebase. Loaded from the CDN only when a plan is actually shared.
import { firebaseConfig } from './config.js';
import { cleanPerson, cleanShared, cleanMember } from './core.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1';
// Local testing only: http://localhost:8000/?emulator uses the Firebase emulators.
const emulated = location.hostname === 'localhost' && new URLSearchParams(location.search).has('emulator');
const config = emulated ? { projectId: 'demo-midway', apiKey: 'demo' } : firebaseConfig;

export const available = !!config;

let session;
function connect() {
  session ??= (async () => {
    const [app, auth, fs] = await Promise.all(['app', 'auth', 'firestore'].map((m) => import(`${SDK}/firebase-${m}.js`)));
    const a = app.initializeApp(config);
    const authn = auth.getAuth(a); const db = fs.getFirestore(a);
    if (emulated) {
      auth.connectAuthEmulator(authn, 'http://127.0.0.1:9099', { disableWarnings: true });
      fs.connectFirestoreEmulator(db, '127.0.0.1', 8080);
    }
    await authn.authStateReady();
    const user = authn.currentUser || (await auth.signInAnonymously(authn)).user;
    return { fs, db, uid: user.uid };
  })();
  session.catch(() => { session = undefined; });
  return session;
}

export const myId = async () => (await connect()).uid;

// Creates the shared plan, or updates its details if it is already there.
export async function publish(id, { name, date, time }) {
  const { fs, db, uid } = await connect();
  const ref = fs.doc(db, 'plans', id);
  if ((await fs.getDoc(ref)).exists()) return fs.updateDoc(ref, { name, date, time });
  return fs.setDoc(ref, { host: uid, name, date, time, places: [], pick: null, created: fs.serverTimestamp() });
}

export async function update(id, fields) {
  const { fs, db } = await connect();
  return fs.updateDoc(fs.doc(db, 'plans', id), fields);
}

// Calls back with { uid, plan, members, people }. plan is null once the plan is gone.
// people holds everyone for the host, and only your own entry for a guest.
export function watch(id, isHost, onChange, onError) {
  const stops = []; let stopped = false;
  const state = { uid: null, plan: undefined, members: undefined, people: undefined };
  const emit = () => { if (!stopped && state.plan !== undefined && (state.plan === null || (state.members && state.people))) onChange({ ...state }); };
  const fail = (err) => { if (!stopped) onError(err); };
  connect().then(({ fs, db, uid }) => {
    if (stopped) return;
    state.uid = uid;
    const clean = (snap, fn) => snap.docs.map((d) => fn({ ...d.data(), id: d.id })).filter(Boolean);
    const people = fs.collection(db, 'plans', id, 'people');
    stops.push(
      fs.onSnapshot(fs.doc(db, 'plans', id), (d) => { state.plan = d.exists() ? cleanShared(d.data()) : null; emit(); }, fail),
      fs.onSnapshot(fs.collection(db, 'plans', id, 'members'), (s) => { state.members = clean(s, cleanMember); emit(); }, fail),
      isHost
        ? fs.onSnapshot(people, (s) => { state.people = clean(s, cleanPerson); emit(); }, fail)
        : fs.onSnapshot(fs.doc(people, uid), (d) => { state.people = d.exists() ? [cleanPerson({ ...d.data(), id: uid })].filter(Boolean) : []; emit(); }, fail),
    );
  }).catch(fail);
  return () => { stopped = true; stops.forEach((s) => s()); };
}

export async function join(id, person, votes) {
  const { fs, db, uid } = await connect();
  const batch = fs.writeBatch(db);
  batch.set(fs.doc(db, 'plans', id, 'people', uid), { ...person, id: uid });
  batch.set(fs.doc(db, 'plans', id, 'members', uid), { name: person.name, votes });
  return batch.commit();
}

export async function vote(id, name, votes) {
  const { fs, db, uid } = await connect();
  return fs.setDoc(fs.doc(db, 'plans', id, 'members', uid), { name, votes });
}

export async function remove(id, who) {
  const { fs, db, uid } = await connect();
  const batch = fs.writeBatch(db);
  for (const part of ['people', 'members']) batch.delete(fs.doc(db, 'plans', id, part, who || uid));
  return batch.commit();
}

// Deletes everything stored online for the plan.
export async function end(id) {
  const { fs, db } = await connect();
  const parts = await Promise.all(['people', 'members'].map((p) => fs.getDocs(fs.collection(db, 'plans', id, p))));
  const batch = fs.writeBatch(db);
  parts.flatMap((s) => s.docs).slice(0, 499).forEach((d) => batch.delete(d.ref));
  batch.delete(fs.doc(db, 'plans', id));
  return batch.commit();
}
