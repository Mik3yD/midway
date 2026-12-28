// Pure logic: no DOM, no network. Everything here is covered by test/core.test.js.

export const DIETS = [
  { id: 'vegetarian', label: 'Vegetarian', tags: ['diet:vegetarian', 'diet:vegan'],
    cuisines: ['vegetarian', 'vegan', 'indian', 'thai', 'ethiopian', 'lebanese', 'mediterranean', 'middle_eastern', 'falafel', 'italian', 'pizza', 'mexican', 'salad', 'greek', 'vietnamese'] },
  { id: 'vegan', label: 'Vegan', tags: ['diet:vegan'],
    cuisines: ['vegan', 'indian', 'ethiopian', 'lebanese', 'falafel', 'thai', 'salad', 'middle_eastern'] },
  { id: 'halal', label: 'Halal', tags: ['diet:halal'],
    cuisines: ['halal', 'pakistani', 'afghan', 'turkish', 'lebanese', 'arab', 'persian', 'kebab', 'shawarma', 'bangladeshi', 'moroccan', 'middle_eastern', 'syrian'] },
  { id: 'kosher', label: 'Kosher', tags: ['diet:kosher'], cuisines: ['kosher', 'jewish'] },
  { id: 'gluten_free', label: 'Gluten-free', tags: ['diet:gluten_free'],
    cuisines: ['mexican', 'thai', 'vietnamese', 'indian', 'steak_house', 'salad'] },
  { id: 'dairy_free', label: 'Dairy-free', tags: ['diet:dairy_free', 'diet:lactose_free', 'diet:vegan'],
    cuisines: ['vegan', 'thai', 'vietnamese', 'chinese', 'japanese', 'korean', 'sushi'] },
  // Open map data does not record allergens, so this one is never marked as met.
  { id: 'nut_allergy', label: 'Nut allergy', tags: [], cuisines: [], allergy: true },
];

const DIET_IDS = new Set(DIETS.map((d) => d.id));
const YES = new Set(['yes', 'only', 'designated', 'limited']);
const KID_CUISINES = ['pizza', 'burger', 'diner', 'american', 'italian', 'pasta', 'chicken', 'breakfast', 'pancake', 'ice_cream', 'mexican', 'family'];
const GROUP_CUISINES = ['chinese', 'korean', 'dim_sum', 'buffet', 'barbecue', 'pizza', 'italian', 'indian', 'ethiopian', 'tapas', 'american', 'hotpot', 'hot_pot'];
const RAD = Math.PI / 180;
const EARTH_KM = 6371;

export function distanceKm(a, b) {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Flatten to local kilometres around the group, so ordinary geometry works.
function project(points) {
  const lat0 = points.reduce((s, p) => s + p.lat, 0) / points.length;
  const lon0 = points[0].lon;
  const kx = EARTH_KM * RAD * Math.cos(lat0 * RAD);
  const ky = EARTH_KM * RAD;
  const wrap = (d) => ((d + 540) % 360) - 180;
  return {
    xy: points.map((p) => ({ x: wrap(p.lon - lon0) * kx, y: (p.lat - lat0) * ky, w: p.weight || 1 })),
    back: ({ x, y }) => ({ lat: lat0 + y / ky, lon: wrap(lon0 + x / kx) }),
  };
}

const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const farthest = (c, pts) => Math.max(...pts.map((p) => gap(c, p)));

function circumcentre(a, b, c) {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-9) return null;
  const [A, B, C] = [a, b, c].map((p) => p.x * p.x + p.y * p.y);
  return {
    x: (A * (b.y - c.y) + B * (c.y - a.y) + C * (a.y - b.y)) / d,
    y: (A * (c.x - b.x) + B * (a.x - c.x) + C * (b.x - a.x)) / d,
  };
}

// The point whose farthest member is as near as possible (smallest enclosing circle).
function fairest(pts) {
  let best = { x: pts[0].x, y: pts[0].y };
  let bestR = farthest(best, pts);
  const consider = (c) => {
    if (!c) return;
    const r = farthest(c, pts);
    if (r < bestR - 1e-9) { best = c; bestR = r; }
  };
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      consider({ x: (pts[i].x + pts[j].x) / 2, y: (pts[i].y + pts[j].y) / 2 });
      for (let k = j + 1; k < pts.length; k++) consider(circumcentre(pts[i], pts[j], pts[k]));
    }
  }
  return best;
}

// The point with the least combined travel, counting each party by its size.
function leastTravel(pts) {
  const cost = (c) => pts.reduce((s, p) => s + p.w * gap(c, p), 0);
  const total = pts.reduce((s, p) => s + p.w, 0);
  let c = {
    x: pts.reduce((s, p) => s + p.x * p.w, 0) / total,
    y: pts.reduce((s, p) => s + p.y * p.w, 0) / total,
  };
  for (let i = 0; i < 300; i++) {
    let x = 0; let y = 0; let w = 0;
    for (const p of pts) {
      const k = p.w / Math.max(gap(c, p), 1e-6);
      x += p.x * k; y += p.y * k; w += k;
    }
    c = { x: x / w, y: y / w };
  }
  // The answer can sit exactly on a member, where the iteration only gets close.
  return pts.reduce((best, p) => (cost(p) <= cost(best) ? { x: p.x, y: p.y } : best), c);
}

export function findMidpoint(points, mode = 'fair') {
  if (!points.length) return null;
  const { xy, back } = project(points);
  return back(mode === 'total' ? leastTravel(xy) : fairest(xy));
}

export function groupNeeds(people) {
  const diets = new Map();
  for (const p of people) for (const d of p.diets) diets.set(d, [...(diets.get(d) || []), p.name]);
  const adults = people.reduce((s, p) => s + p.adults, 0);
  const kids = people.reduce((s, p) => s + p.kids, 0);
  return {
    adults, kids, size: adults + kids,
    diets: DIETS.filter((d) => diets.has(d.id)).map((d) => ({ ...d, who: diets.get(d.id) })),
    highchair: people.some((p) => p.highchair),
    stepFree: people.some((p) => p.stepFree),
  };
}

const cuisinesOf = (tags) => (tags.cuisine || '').toLowerCase().split(/[;,]/).map((c) => c.trim().replace(/\s+/g, '_')).filter(Boolean);
const overlaps = (a, b) => a.some((x) => b.includes(x));

// Each check is { label, status, note }.
// yes: the map data says so. likely: a guess from cuisine or type. ask: unknown. no: ruled out.
export function checkPlace(tags, needs) {
  const cuisines = cuisinesOf(tags);
  const checks = [];

  for (const d of needs.diets) {
    const own = tags[`diet:${d.id}`];
    if (d.allergy) checks.push({ label: d.label, status: 'ask', note: 'always check with the restaurant' });
    else if (d.tags.some((t) => YES.has(tags[t]))) {
      const limited = own === 'limited';
      checks.push({ label: d.label, status: limited ? 'likely' : 'yes', note: limited ? 'limited options' : 'listed' });
    } else if (own === 'no') checks.push({ label: d.label, status: 'no', note: 'listed as not available' });
    else if (overlaps(cuisines, d.cuisines)) checks.push({ label: d.label, status: 'likely', note: 'common for this cuisine, not confirmed' });
    else checks.push({ label: d.label, status: 'ask', note: 'not listed' });
  }

  if (needs.size >= 6) {
    const label = `Group of ${needs.size}`;
    const capacity = Number.parseInt(tags.capacity, 10);
    if (capacity && capacity < needs.size) checks.push({ label, status: 'no', note: `seats ${capacity}` });
    else if (capacity >= needs.size * 3) checks.push({ label, status: 'yes', note: `seats ${capacity}` });
    else if (['yes', 'recommended', 'required'].includes(tags.reservation)) checks.push({ label, status: 'likely', note: 'takes reservations' });
    else if (tags.amenity === 'restaurant' && overlaps(cuisines, GROUP_CUISINES)) checks.push({ label, status: 'likely', note: 'group-friendly cuisine, call to book' });
    else checks.push({ label, status: 'ask', note: 'call to check for space' });
  }

  if (needs.kids > 0) {
    const label = needs.kids === 1 ? '1 kid' : `${needs.kids} kids`;
    if (Number.parseInt(tags.min_age, 10) >= 16) checks.push({ label, status: 'no', note: `ages ${Number.parseInt(tags.min_age, 10)} and up` });
    else if (tags.kids_area === 'yes' || tags.highchair === 'yes' || YES.has(tags['diet:children'])) checks.push({ label, status: 'yes', note: tags.kids_area === 'yes' ? 'has a play area' : 'set up for kids' });
    else if (tags.amenity !== 'pub' && (tags.amenity === 'fast_food' || overlaps(cuisines, KID_CUISINES))) checks.push({ label, status: 'likely', note: 'kid-friendly type of place' });
    else checks.push({ label, status: 'ask', note: 'not listed' });
  }

  if (needs.highchair) {
    const has = tags.highchair === 'yes' || Number.parseInt(tags.highchair, 10) > 0;
    checks.push({ label: 'High chair', status: has ? 'yes' : tags.highchair === 'no' ? 'no' : 'ask', note: has ? 'listed' : tags.highchair === 'no' ? 'listed as not available' : 'not listed' });
  }
  if (needs.stepFree) {
    const w = tags.wheelchair;
    checks.push({ label: 'Step-free access',
      status: w === 'yes' || w === 'designated' ? 'yes' : w === 'limited' ? 'likely' : w === 'no' ? 'no' : 'ask',
      note: w === 'yes' || w === 'designated' ? 'listed' : w === 'limited' ? 'partial access' : w === 'no' ? 'listed as not accessible' : 'not listed' });
  }
  return checks;
}

const POINTS = { yes: 1, likely: 0.6, ask: 0.2, no: 0 };

export function rankPlaces(places, people, needs, mode = 'fair') {
  const kept = [];
  let ruledOut = 0;
  for (const place of places) {
    const checks = checkPlace(place.tags, needs);
    if (checks.some((c) => c.status === 'no')) { ruledOut++; continue; }
    const trips = people.map((p) => ({ name: p.name, km: distanceKm(p.place, place), weight: p.adults + p.kids }));
    const longest = trips.reduce((a, b) => (b.km > a.km ? b : a));
    const shortest = trips.reduce((a, b) => (b.km < a.km ? b : a));
    const heads = trips.reduce((s, t) => s + t.weight, 0) || 1;
    const average = trips.reduce((s, t) => s + t.km * t.weight, 0) / heads;
    kept.push({ ...place, checks, trips, longest, shortest, travel: mode === 'total' ? average : longest.km });
  }
  if (!kept.length) return { ranked: [], ruledOut };
  const least = Math.min(...kept.map((p) => p.travel));
  for (const p of kept) {
    // Halves for each extra 25% of travel, with a 1 km floor so close-by groups are not over-penalised.
    const travel = 0.5 ** ((p.travel - least) / Math.max(least * 0.25, 1));
    const fit = p.checks.length ? p.checks.reduce((s, c) => s + POINTS[c.status], 0) / p.checks.length : 1;
    let type = p.tags.amenity === 'restaurant' ? 1 : p.tags.amenity === 'fast_food' ? 0.4 : 0.65;
    if (needs.size >= 8 && p.tags.amenity !== 'restaurant') type *= 0.5;
    const detail = ['opening_hours', 'website', 'phone'].filter((k) => p.tags[k] || p.tags[`contact:${k}`]).length / 3;
    p.score = travel * 0.4 + fit * 0.4 + type * 0.15 + detail * 0.05;
  }
  kept.sort((a, b) => b.score - a.score || a.travel - b.travel);
  return { ranked: kept, ruledOut };
}

// ---- Data arriving from links or storage is untrusted: rebuild it field by field. ----
const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const count = (v, min, max) => Math.min(max, Math.max(min, Math.round(Number(v)) || 0));
const idOf = (v) => (/^[a-z0-9-]{6,40}$/i.test(v) ? v : null);

export function cleanPlace(v) {
  const lat = Number(v?.lat); const lon = Number(v?.lon);
  if (v?.lat == null || v?.lon == null || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return null;
  return { label: text(v.label, 140) || 'Pinned spot', lat, lon };
}

export function cleanPerson(v) {
  const place = cleanPlace(v?.place);
  const name = text(v?.name, 40);
  const id = idOf(v?.id);
  if (!place || !name || !id) return null;
  return {
    id, name, place,
    adults: count(v.adults, 1, 50), kids: count(v.kids, 0, 50),
    diets: Array.isArray(v.diets) ? [...new Set(v.diets)].filter((d) => DIET_IDS.has(d)) : [],
    highchair: v.highchair === true, stepFree: v.stepFree === true,
  };
}

// A saved plan also remembers which people joined online themselves.
const cleanSaved = (v) => { const p = cleanPerson(v); return p && v.remote === true ? { ...p, remote: true } : p; };

export function cleanInvite(v) {
  const id = idOf(v?.id);
  if (!id) return null;
  return {
    id, name: text(v.name, 60),
    date: /^\d{4}-\d\d-\d\d$/.test(v.date) ? v.date : '',
    time: /^\d\d:\d\d$/.test(v.time) ? v.time : '',
  };
}

export function cleanPlan(v) {
  const base = cleanInvite(v);
  if (!base) return null;
  return {
    ...base, mode: v.mode === 'total' ? 'total' : 'fair', live: v.live === true,
    people: (Array.isArray(v.people) ? v.people : []).map(cleanSaved).filter(Boolean).slice(0, 30),
  };
}

export function cleanUrl(v) {
  try { const u = new URL(v); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; }
}

// A shortlisted place as the whole group sees it: nobody's name or starting point is included.
export function cleanShortlisted(v) {
  const spot = cleanPlace(v);
  const id = text(v?.id, 40); const name = text(v?.name, 120);
  if (!spot || !id || !name) return null;
  return {
    id, name, lat: spot.lat, lon: spot.lon,
    kind: text(v.kind, 120), address: text(v.address, 160), hours: text(v.hours, 200),
    web: cleanUrl(v.web), phone: text(v.phone, 30).replace(/[^\d+]/g, ''),
    far: Math.max(0, Number(v.far) || 0),
    checks: (Array.isArray(v.checks) ? v.checks : []).slice(0, 12)
      .filter((c) => c && Object.hasOwn(POINTS, c.status))
      .map((c) => ({ label: text(c.label, 40), status: c.status, note: text(c.note, 80) })),
  };
}

export function cleanShared(v) {
  const places = (Array.isArray(v?.places) ? v.places : []).slice(0, 9).map(cleanShortlisted).filter(Boolean);
  const { name, date, time } = cleanInvite({ ...v, id: 'shared-plan' });
  return { host: text(v?.host, 128), name, date, time, places, pick: places.some((p) => p.id === v.pick) ? v.pick : null };
}

export function cleanMember(v) {
  const name = text(v?.name, 40);
  if (!name) return null;
  return { id: String(v.id), name, votes: [...new Set((Array.isArray(v.votes) ? v.votes : []).filter((x) => typeof x === 'string'))].slice(0, 9) };
}

export const votersFor = (placeId, members) => members.filter((m) => m.votes.includes(placeId)).map((m) => m.name);

// Swap in the latest online guests while leaving the people the host typed in alone.
export function mergeGuests(people, guests) {
  const mine = people.filter((p) => !p.remote);
  return [...mine, ...guests.filter((g) => !mine.some((p) => p.id === g.id)).map((g) => ({ ...g, remote: true }))].slice(0, 30);
}

export function encode(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decode(str) {
  try {
    const raw = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))));
  } catch { return null; }
}

export function upsertPerson(people, person) {
  const i = people.findIndex((p) => p.id === person.id);
  return i < 0 ? [...people, person] : people.map((p, n) => (n === i ? person : p));
}

export function formatDistance(km, unit) {
  const v = unit === 'mi' ? km * 0.621371 : km;
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${unit}`;
}

// Plain links that open driving directions from wherever the person is. No key needed.
export function driveUrls({ lat, lon }) {
  const spot = `${lat},${lon}`;
  return {
    google: `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', destination: spot, travelmode: 'driving' })}`,
    waze: `https://waze.com/ul?${new URLSearchParams({ ll: spot, navigate: 'yes' })}`,
  };
}

// A square reaching km in each direction, in the shape Google expects.
export function boxAround({ lat, lon }, km) {
  const up = km / 111.32;
  const across = up / Math.max(Math.cos(lat * Math.PI / 180), 0.01);
  return { south: lat - up, north: lat + up, west: lon - across, east: lon + across };
}
