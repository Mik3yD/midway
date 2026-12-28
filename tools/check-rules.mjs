// Checks firestore.rules against the Firebase emulator. See README, "Test the access rules".
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, getDocs, collection, serverTimestamp, writeBatch } from 'firebase/firestore';

const env = await initializeTestEnvironment({ projectId: 'demo-midway-rules', firestore: { rules: readFileSync(process.argv[2] || 'firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
await env.clearFirestore();
const ID = 'abcdef0123456789ab';
const [host, ana, bob] = ['host', 'ana', 'bob'].map((u) => env.authenticatedContext(u).firestore());
const out = env.unauthenticatedContext().firestore();
const plan = (h) => ({ host: h, name: 'Lunch', date: '', time: '', places: [], pick: null, created: serverTimestamp() });
const person = (id) => ({ id, name: id, place: { label: 'Home', lat: 1, lon: 2 }, adults: 1, kids: 0, diets: [], highchair: false, stepFree: false });
const at = (db, ...p) => doc(db, 'plans', ID, ...p);

const checks = {
  'cannot join a plan that does not exist': () => no(setDoc(at(ana, 'people', 'ana'), person('ana'))),
  'cannot create a plan in someone else’s name': () => no(setDoc(at(ana), plan('host'))),
  'signed-out visitors cannot create': () => no(setDoc(at(out), plan('host'))),
  'host creates': () => ok(setDoc(at(host), plan('host'))),
  'guest with the link reads the plan': () => ok(getDoc(at(ana))),
  'signed-out visitors cannot read': () => no(getDoc(at(out))),
  'nobody can list plans': () => no(getDocs(collection(ana, 'plans'))),
  'guest cannot change the plan': () => no(updateDoc(at(ana), { pick: 'x' })),
  'guest cannot take over as host': () => no(setDoc(at(ana), plan('ana'))),
  'host updates': () => ok(updateDoc(at(host), { name: 'Dinner' })),
  'host cannot add stray fields': () => no(updateDoc(at(host), { extra: 1 })),
  'guest joins': () => ok(setDoc(at(ana, 'people', 'ana'), person('ana'))),
  'guest joins members': () => ok(setDoc(at(ana, 'members', 'ana'), { name: 'Ana', votes: [] })),
  'bob joins': () => ok(setDoc(at(bob, 'members', 'bob'), { name: 'Bob', votes: ['node/1'] })),
  'guest reads own details': () => ok(getDoc(at(ana, 'people', 'ana'))),
  'guest cannot read another’s details': () => no(getDoc(at(bob, 'people', 'ana'))),
  'guest cannot list details': () => no(getDocs(collection(bob, 'plans', ID, 'people'))),
  'host lists details': () => ok(getDocs(collection(host, 'plans', ID, 'people'))),
  'guest sees names and votes': () => ok(getDocs(collection(bob, 'plans', ID, 'members'))),
  'guest cannot vote as someone else': () => no(setDoc(at(bob, 'members', 'ana'), { name: 'Ana', votes: ['x'] })),
  'host cannot vote as someone else': () => no(setDoc(at(host, 'members', 'ana'), { name: 'Ana', votes: ['x'] })),
  'oversized details refused': () => no(setDoc(at(ana, 'people', 'ana'), { ...person('ana'), name: 'x'.repeat(41) })),
  'guest cannot remove another': () => no(deleteDoc(at(bob, 'members', 'ana'))),
  'guest cannot delete the plan': () => no(deleteDoc(at(ana))),
  'guest leaves': () => ok(deleteDoc(at(bob, 'members', 'bob'))),
  'host ends the plan in one go': () => { const b = writeBatch(host); b.delete(at(host, 'people', 'ana')); b.delete(at(host, 'members', 'ana')); b.delete(at(host)); return ok(b.commit()); },
};
let failed = 0;
for (const [name, run] of Object.entries(checks)) {
  try { await run(); console.log('pass', name); } catch (e) { failed++; console.log('FAIL', name, e.message); }
}
await env.cleanup();
console.log(failed ? `${failed} failed` : `all ${Object.keys(checks).length} passed`);
process.exit(failed ? 1 : 0);
