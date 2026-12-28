import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../js/core.js';

const at = (lat, lon, extra = {}) => ({ lat, lon, ...extra });
const person = (name, lat, lon, extra = {}) => ({ id: `id-${name}-x`, name, place: { label: name, lat, lon }, adults: 1, kids: 0, diets: [], highchair: false, stepFree: false, ...extra });
const near = (a, b, km = 0.05) => assert.ok(c.distanceKm(a, b) < km, `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);

test('two people meet exactly halfway', () => near(c.findMidpoint([at(41.8, -87.6), at(41.9, -87.8)]), at(41.85, -87.7)));
test('one person, or everyone in one spot', () => {
  near(c.findMidpoint([at(10, 10)]), at(10, 10));
  near(c.findMidpoint([at(10, 10), at(10, 10), at(10, 10)], 'total'), at(10, 10));
});
test('fair mode ignores clustering; total mode follows the crowd', () => {
  const pts = [at(0, 0), at(0, 0.001), at(0.001, 0), at(0, 1)];
  near(c.findMidpoint(pts), at(0, 0.5), 0.2);
  near(c.findMidpoint(pts, 'total'), at(0, 0), 0.5);
});
test('fair point beats a grid search on the longest trip', () => {
  const pts = [at(41.88, -87.63), at(42.05, -87.68), at(41.79, -87.59), at(41.89, -87.94)];
  const worst = (m) => Math.max(...pts.map((p) => c.distanceKm(m, p)));
  const mine = worst(c.findMidpoint(pts));
  for (let i = 0; i <= 60; i++) for (let j = 0; j <= 60; j++) assert.ok(mine <= worst(at(41.75 + i * 0.006, -88 + j * 0.008)) + 0.05);
});
test('total mode weighs by party size', () => near(c.findMidpoint([at(0, 0, { weight: 5 }), at(0, 1, { weight: 1 })], 'total'), at(0, 0), 0.2));
test('works across the date line', () => assert.ok(Math.abs(c.findMidpoint([at(0, 179), at(0, -179)]).lon) > 179.9));

test('needs add up over the group', () => {
  const n = c.groupNeeds([person('A', 0, 0, { adults: 2, kids: 3, diets: ['vegan'] }), person('B', 0, 0, { diets: ['vegan', 'halal'], stepFree: true })]);
  assert.equal(n.size, 6); assert.equal(n.kids, 3); assert.equal(n.stepFree, true);
  assert.deepEqual(n.diets.map((d) => [d.id, d.who]), [['vegan', ['A', 'B']], ['halal', ['B']]]);
});
test('only map data counts as confirmed', () => {
  const n = c.groupNeeds([person('A', 0, 0, { diets: ['vegetarian', 'nut_allergy'] })]);
  const s = (tags) => c.checkPlace(tags, n).map((x) => x.status);
  assert.deepEqual(s({ 'diet:vegan': 'yes' }), ['yes', 'ask']);
  assert.deepEqual(s({ cuisine: 'indian;curry' }), ['likely', 'ask']);
  assert.deepEqual(s({ cuisine: 'steak_house' }), ['ask', 'ask']);
  assert.deepEqual(s({ 'diet:vegetarian': 'no', cuisine: 'indian' }), ['no', 'ask']);
});
test('places that cannot work are dropped and counted; a match beats a slightly nearer unknown', () => {
  const people = [person('A', 0, 0, { diets: ['halal'] }), person('B', 0, 0.2)];
  const places = [
    { id: 1, name: 'No', lat: 0, lon: 0.1, tags: { amenity: 'restaurant', 'diet:halal': 'no' } },
    { id: 2, name: 'Unknown', lat: 0, lon: 0.1, tags: { amenity: 'restaurant' } },
    { id: 3, name: 'Match', lat: 0, lon: 0.105, tags: { amenity: 'restaurant', 'diet:halal': 'yes' } },
  ];
  const r = c.rankPlaces(places, people, c.groupNeeds(people));
  assert.equal(r.ruledOut, 1); assert.deepEqual(r.ranked.map((p) => p.name), ['Match', 'Unknown']);
});
test('links survive a round trip, and bad ones are refused', () => {
  const p = person('Zoë 🍜', 1.5, 2.5, { id: 'abc-12345', diets: ['vegan'] });
  assert.deepEqual(c.cleanPerson(c.decode(c.encode(p))), p);
  assert.equal(c.decode('%%%'), null); assert.equal(c.cleanPerson(null), null); assert.equal(c.cleanPlan({ id: 'x' }), null);
  assert.equal(c.cleanPerson({ ...p, place: { lat: null, lon: 3 } }), null);
  const odd = c.cleanPerson({ ...p, adults: 1e9, kids: -4, diets: ['vegan', 'x', 'vegan'], evil: 1 });
  assert.equal(odd.adults, 50); assert.equal(odd.kids, 0); assert.deepEqual(odd.diets, ['vegan']); assert.ok(!('evil' in odd));
});
test('a second reply from the same person replaces the first', () => {
  const a = person('A', 0, 0);
  assert.equal(c.upsertPerson([a], { ...a, kids: 2 }).length, 1);
  assert.equal(c.upsertPerson([a], { ...a, kids: 2 })[0].kids, 2);
});

test('shared data is rebuilt safely', () => {
  const place = { id: 'node/1', name: 'Cafe', lat: 1, lon: 2, web: 'javascript:alert(1)', phone: '+1 (2) 3', secret: 1, checks: [{ label: 'Vegan', status: 'yes', note: 'listed' }, { status: 'constructor' }] };
  const s = c.cleanShared({ host: 'h', name: 'Lunch', places: [place, { id: 'x' }], pick: 'gone' });
  assert.equal(s.places.length, 1); assert.equal(s.pick, null); assert.equal(s.places[0].web, ''); assert.equal(s.places[0].phone, '+123');
  assert.equal(s.places[0].checks.length, 1); assert.ok(!('secret' in s.places[0]));
  assert.equal(c.cleanShared({ places: [place], pick: 'node/1' }).pick, 'node/1');
  assert.deepEqual(c.cleanMember({ id: 'u', name: 'A', votes: ['a', 'a', 3] }).votes, ['a']);
});
test('online guests replace their old entry and leave typed-in people alone', () => {
  const host = person('A', 0, 0); const g = person('B', 0, 0);
  const once = c.mergeGuests([host], [g]);
  assert.deepEqual(once.map((p) => !!p.remote), [false, true]);
  assert.equal(c.mergeGuests(once, [{ ...g, kids: 3 }])[1].kids, 3);
  assert.deepEqual(c.mergeGuests(once, []), [host]);
  const saved = c.cleanPlan({ id: 'abc-12345', live: true, people: once });
  assert.equal(saved.live, true); assert.equal(saved.people[1].remote, true);
});

test('the box around a place reaches the asked distance each way', () => {
  for (const spot of [at(43.65, -79.38), at(-33.87, 151.21), at(0, 0)]) {
    const b = c.boxAround(spot, 0.2);
    for (const edge of [at(b.north, spot.lon), at(b.south, spot.lon), at(spot.lat, b.east), at(spot.lat, b.west)]) assert.ok(Math.abs(c.distanceKm(spot, edge) - 0.2) < 0.002);
  }
});

test('driving links carry the exact spot to both apps', () => {
  const links = c.driveUrls(at(43.65, -79.38));
  const [g, w] = [new URL(links.google), new URL(links.waze)];
  assert.equal(g.searchParams.get('destination'), '43.65,-79.38');
  assert.equal(g.searchParams.get('travelmode'), 'driving');
  assert.equal(w.searchParams.get('ll'), '43.65,-79.38');
  assert.equal(w.searchParams.get('navigate'), 'yes');
});
