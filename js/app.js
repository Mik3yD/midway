import { DIETS, distanceKm, findMidpoint, groupNeeds, rankPlaces, cleanPerson, cleanPlan, cleanInvite, encode, decode, upsertPerson, formatDistance, cleanUrl, mergeGuests, votersFor, driveUrls } from './core.js';
import { searchPlaces, findRestaurants } from './services.js';
import * as live from './live.js';
import * as google from './google.js';

const $ = (sel, root = document) => root.querySelector(sel);
const PAGE = 8;
const STORE = 'midway.plans';
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join('');
const unit = /-(US|GB|LR|MM)$/i.test(navigator.language) ? 'mi' : 'km';
const dist = (km) => formatDistance(km, unit);

// Builds elements with textContent only, so nothing from a link or the map can inject markup.
function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.filter((k) => k != null && k !== false));
  return node;
}

// Live updates redraw parts of the page, so put the keyboard back where it was.
function keepFocus(draw) {
  const id = document.activeElement?.id;
  draw();
  if (id && document.activeElement?.id !== id) document.getElementById(id)?.focus({ preventScroll: true });
}

/* ---------- storage ---------- */
const blank = () => ({ id: newId(), name: '', date: '', time: '', mode: 'fair', live: false, people: [] });
function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE));
    const plans = (raw?.plans || []).map(cleanPlan).filter(Boolean);
    if (plans.length) return { plans, current: plans.some((p) => p.id === raw.current) ? raw.current : plans[0].id };
  } catch { /* unreadable or blocked storage: start fresh */ }
  const p = blank();
  return { plans: [p], current: p.id };
}
let store = load();
const plan = () => store.plans.find((p) => p.id === store.current);
function save() {
  try { localStorage.setItem(STORE, JSON.stringify(store)); } catch { toast('This browser is blocking storage, so the plan won’t be saved.'); }
}

/* ---------- toast, sharing ---------- */
let toastTimer;
function toast(message, action) {
  const box = $('#toast');
  box.replaceChildren(el('span', {}, message));
  if (action) box.append(el('button', { type: 'button', class: 'link', onclick: () => { box.hidden = true; action.run(); } }, action.label));
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 7000);
}
async function copy(value, done) {
  try { await navigator.clipboard.writeText(value); toast(done); } catch { window.prompt('Copy this:', value); }
}
async function share(data, done) {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share(data); return; } catch (err) { if (err.name === 'AbortError') return; }
  }
  await copy([data.text, data.url].filter(Boolean).join('\n'), done);
}
const pageUrl = () => location.href.split('#')[0];
const whenText = ({ date, time }) => {
  if (!date && !time) return '';
  const d = new Date(`${date || '2000-01-01'}T${time || '12:00'}`);
  return [date && d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }), time && d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })].filter(Boolean).join(' at ');
};

/* ---------- person form, shared by the host and the invite page ---------- */
let formCount = 0;
function personForm({ person, near, saveLabel, onSave, onCancel }) {
  const form = $('#person-form').content.firstElementChild.cloneNode(true);
  const n = ++formCount;
  const f = form.elements;
  let place = person?.place || null;
  form.querySelectorAll('.field').forEach((field, i) => {
    $('label', field).htmlFor = $('input', field).id = `f${n}-${i}`;
    const err = $('.error', field);
    if (err) { err.id = `f${n}-${i}-e`; $('input', field).setAttribute('aria-describedby', err.id); }
  });
  $('[data-diets]', form).append(...DIETS.map((d) => {
    const box = el('input', { type: 'checkbox', name: 'diet', value: d.id });
    box.checked = !!person?.diets.includes(d.id);
    return el('label', { class: 'pill' }, box, el('span', {}, d.label));
  }));
  if (person) {
    f.name.value = person.name; f.place.value = person.place.label;
    f.adults.value = person.adults; f.kids.value = person.kids;
    f.highchair.checked = person.highchair; f.stepFree.checked = person.stepFree;
  }
  $('[type=submit]', form).textContent = saveLabel;
  const cancel = $('[data-cancel]', form);
  if (onCancel) cancel.onclick = onCancel; else cancel.remove();

  const setError = (input, message) => {
    const p = $('.error', input.closest('.field'));
    p.textContent = message; p.hidden = !message;
    input.setAttribute('aria-invalid', String(!!message));
  };

  f.name.addEventListener('input', () => { if (f.name.value.trim()) setError(f.name, ''); });

  const list = $('.options', form);
  list.id = `f${n}-list`; f.place.setAttribute('aria-controls', list.id);
  let options = []; let active = -1; let timer; let request;
  const close = () => { list.hidden = true; active = -1; f.place.setAttribute('aria-expanded', 'false'); f.place.removeAttribute('aria-activedescendant'); };
  const stop = () => { clearTimeout(timer); request?.abort(); };
  const choose = (o) => { stop(); place = o; f.place.value = o.label; setError(f.place, ''); close(); };
  const mark = (i) => {
    active = i;
    [...list.children].forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
    if (i >= 0) { f.place.setAttribute('aria-activedescendant', list.children[i].id); list.children[i].scrollIntoView({ block: 'nearest' }); }
  };
  const show = (rows) => { list.replaceChildren(...rows); list.hidden = false; f.place.setAttribute('aria-expanded', 'true'); };
  const note = (t) => { options = []; show([el('li', { class: 'note', role: 'option', 'aria-disabled': 'true' }, t)]); };
  f.place.addEventListener('input', () => {
    place = null; stop(); setError(f.place, '');
    const q = f.place.value.trim();
    if (q.length < 3) return close();
    timer = setTimeout(async () => {
      const mine = request = new AbortController();
      try {
        const found = await searchPlaces(q, near, mine.signal);
        if (mine.signal.aborted) return;
        if (!found.length) return note('No match. Try adding the city.');
        options = found; active = -1;
        show(found.map((o, i) => el('li', { id: `f${n}-o${i}`, role: 'option', 'aria-selected': 'false', onpointerdown: (e) => { e.preventDefault(); choose(o); } }, o.label)));
      } catch { if (!mine.signal.aborted) note('Place search isn’t responding. Try again in a moment.'); }
    }, 350);
  });
  f.place.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'Escape') close();
    if (!options.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); mark((active + 1) % options.length); }
    if (e.key === 'ArrowUp') { e.preventDefault(); mark((active - 1 + options.length) % options.length); }
    if (e.key === 'Enter') { e.preventDefault(); choose(options[Math.max(active, 0)]); }
  });
  f.place.addEventListener('blur', close);

  const locate = $('[data-locate]', form);
  locate.onclick = () => {
    if (!navigator.geolocation) return setError(f.place, 'This browser can’t share a location. Type one instead.');
    locate.textContent = 'Finding you…';
    const reset = () => { locate.textContent = 'Use my current location'; };
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => { reset(); choose({ label: 'Current location', lat: coords.latitude, lon: coords.longitude }); },
      () => { reset(); setError(f.place, 'Couldn’t get your location. Type one instead.'); },
      { timeout: 10000 },
    );
  };

  form.onsubmit = (e) => {
    e.preventDefault();
    const name = f.name.value.trim();
    setError(f.name, name ? '' : 'Add a name.');
    setError(f.place, place ? '' : f.place.value.trim() ? 'Pick a match from the list.' : 'Add a starting point.');
    const bad = $('[aria-invalid=true]', form);
    if (bad) return bad.focus();
    onSave(cleanPerson({
      id: person?.id || newId(), name,
      // About 100 m of precision is plenty for a midpoint and keeps exact homes out of links.
      place: { label: place.label, lat: +place.lat.toFixed(3), lon: +place.lon.toFixed(3) },
      adults: f.adults.value, kids: f.kids.value,
      diets: [...form.querySelectorAll('[name=diet]:checked')].map((b) => b.value),
      highchair: f.highchair.checked, stepFree: f.stepFree.checked,
    }));
  };
  return form;
}

/* ---------- map ---------- */
let map; let layer; let markers = new Map();
function pin(kind, label, size) {
  return L.divIcon({ className: '', html: el('div', { class: `pin pin-${kind}`, style: `inline-size:${size}px;block-size:${size}px` }, label), iconSize: [size, size] });
}
function drawMap(fit = true) {
  if (!window.L) return;
  if (!map) {
    map = L.map('map', { scrollWheelZoom: false }).setView([30, 0], 2);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
    layer = L.layerGroup().addTo(map);
  }
  layer.clearLayers(); markers = new Map();
  const { people } = plan();
  if (!people.length) { map.setView([30, 0], 2); return; }
  const at = people.map((p) => [p.place.lat, p.place.lon]);
  const mid = midpoint();
  if (people.length > 1) {
    at.forEach((a) => L.polyline([a, [mid.lat, mid.lon]], { className: 'spoke', interactive: false }).addTo(layer));
    L.marker([mid.lat, mid.lon], { icon: pin('mid', '', 20), title: 'The middle', alt: 'The middle' }).addTo(layer);
  }
  people.forEach((p, i) => L.marker(at[i], { icon: pin('person', p.name[0].toUpperCase(), 32), title: p.name, alt: p.name }).addTo(layer));
  if (search.state === 'full') search.ranked.slice(0, search.shown).forEach((r, i) => {
    const m = L.marker([r.lat, r.lon], { icon: pin(r.id === (plan().live && room?.plan ? room.plan.pick : search.picked) ? 'place on' : 'place', String(i + 1), 28), title: r.name, alt: `${i + 1}. ${r.name}`, zIndexOffset: 500 - i }).addTo(layer);
    m.on('click', () => { const row = document.getElementById(`place-${i}`); row?.scrollIntoView({ block: 'center' }); row?.focus(); });
    markers.set(r.id, m);
  });
  if (fit) map.fitBounds(L.latLngBounds(at).pad(0.15), { maxZoom: 14 });
}
const midpoint = () => findMidpoint(plan().people.map((p) => ({ ...p.place, weight: p.adults + p.kids })), plan().mode);

/* ---------- host screen ---------- */
let search = { state: 'empty' };
let running;
function resetSearch() { running?.abort(); search = { state: 'empty' }; }

const partyText = (p) => [`${p.adults} ${p.adults === 1 ? 'adult' : 'adults'}`, p.kids && `${p.kids} ${p.kids === 1 ? 'kid' : 'kids'}`, ...DIETS.filter((d) => p.diets.includes(d.id)).map((d) => d.label.toLowerCase()), p.highchair && 'high chair', p.stepFree && 'step-free access'].filter(Boolean).join(', ');

function render({ fit = true } = {}) {
  const p = plan();
  for (const k of ['name', 'date', 'time']) { const i = $(`#plan-${k}`); if (i.value !== p[k]) i.value = p[k]; }
  $(`[name=mode][value=${p.mode}]`).checked = true;
  const sw = $('#plan-switch');
  sw.hidden = store.plans.length < 2;
  sw.replaceChildren(...store.plans.map((x) => el('option', { value: x.id, selected: x.id === p.id }, x.name || `Untitled, ${x.people.length} coming`)));
  $('#people').replaceChildren(...p.people.map((x) => el('li', {},
    el('span', { class: 'initial', 'aria-hidden': 'true' }, x.name[0].toUpperCase()),
    el('div', {}, el('b', {}, x.name), el('p', {}, x.place.label), el('p', {}, partyText(x)), x.remote && el('p', {}, 'Joined from the link')),
    el('div', { class: 'acts' },
      !x.remote && el('button', { type: 'button', class: 'link', 'aria-label': `Edit ${x.name}`, onclick: () => openForm(x) }, 'Edit'),
      el('button', { type: 'button', class: 'link', 'aria-label': `Remove ${x.name}`, onclick: () => removePerson(x) }, 'Remove')))));
  const need = 2 - p.people.length;
  $('#find-hint').textContent = need > 0 ? `Add ${need === 2 ? 'at least two people' : 'one more person'} to find the middle.`
    : { loading: 'Looking around the middle…', full: `${search.ranked?.length} places found.`, error: 'The restaurant search didn’t respond.' }[search.state] || '';
  $('#invite-hint').textContent = p.live ? 'This plan is live. Friends who open the link show up here on their own.'
    : live.available ? 'Friends open the link, add their own details and vote on places. Only you see where they’re coming from.'
      : 'Friends open the invite link, fill in their own details and send you a reply link. Open it in this browser to add them.';
  $('#stop-sharing').hidden = !p.live;
  $('.reply').hidden = live.available;
  renderResults();
  drawMap(fit);
  syncRoom();
}

function changed(opts) { resetSearch(); save(); render(opts); }

function openForm(person) {
  const slot = $('#person-slot');
  const people = plan().people;
  const close = () => { slot.replaceChildren(); $('#people-actions').hidden = false; $('#add-person').focus(); };
  const form = personForm({
    person, near: people[0]?.place, saveLabel: person ? 'Save changes' : 'Add to group', onCancel: close,
    onSave: (x) => { plan().people = upsertPerson(plan().people, x); close(); changed(); },
  });
  slot.replaceChildren(form);
  $('#people-actions').hidden = true;
  form.elements.name.focus();
}
function closeForm() { $('#person-slot').replaceChildren(); $('#people-actions').hidden = false; }

async function removePerson(x) {
  if (x.remote && plan().live) {
    if (!window.confirm(`Remove ${x.name}? They can rejoin with the link.`)) return;
    try { await live.remove(plan().id, x.id); toast(`${x.name} removed.`); } catch { toast('Couldn’t remove them. Check your connection and try again.'); }
    return;
  }
  const target = plan(); const before = target.people;
  target.people = before.filter((p) => p.id !== x.id);
  changed();
  toast(`${x.name} removed.`, { label: 'Undo', run: () => { target.people = before; changed(); } });
}

async function find() {
  const p = plan();
  if (p.people.length < 2) { if (!$('.person-form')) openForm(); return; }
  running?.abort();
  const mine = running = new AbortController();
  const mid = midpoint();
  search = { state: 'loading' };
  render({ fit: false });
  $('.stage').scrollIntoView();
  try {
    const { places, radius } = await findRestaurants(mid, Math.max(...p.people.map((x) => distanceKm(x.place, mid))), mine.signal);
    if (mine.signal.aborted) return;
    const needs = groupNeeds(p.people);
    search = { state: 'full', ...rankPlaces(places, p.people, needs, p.mode), needs, radius, shown: PAGE, picked: null };
    if (p.live) push({ places: search.ranked.slice(0, PAGE).map(viewOf), pick: null });
  } catch {
    if (mine.signal.aborted) return;
    search = { state: 'error' };
  }
  render();
  $('#results-title')?.focus({ preventScroll: true });
}

const kindOf = (t) => {
  const type = { restaurant: 'Restaurant', cafe: 'Café', fast_food: 'Quick service', pub: 'Pub' }[t.amenity];
  const food = (t.cuisine || '').split(/[;,]/).map((c) => c.trim().replace(/_/g, ' ')).filter(Boolean).slice(0, 3).join(', ');
  return food ? `${type}, ${food}` : type;
};
const addressOf = (t) => [[t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' '), t['addr:city']].filter(Boolean).join(', ');
const phoneOf = (t) => (t.phone || t['contact:phone'] || '').split(';')[0].replace(/[^\d+]/g, '');
const mapsUrl = (v) => `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: `${v.name} ${v.address || `${v.lat},${v.lon}`}` })}`;
const driveLinks = (v, cls) => Object.entries({ google: 'Google Maps', waze: 'Waze' }).map(([app, label]) =>
  el('a', { class: cls, href: driveUrls(v)[app], target: '_blank', rel: 'noopener noreferrer', 'aria-label': `Driving directions to ${v.name} in ${label}` }, label));
// The facts about a place, with nothing about who is travelling. This is also what gets shared online.
const viewOf = (r) => ({
  id: r.id, name: r.name.slice(0, 120), lat: r.lat, lon: r.lon, kind: kindOf(r.tags).slice(0, 120), address: addressOf(r.tags).slice(0, 160),
  hours: (r.tags.opening_hours || '').slice(0, 200), web: cleanUrl(r.tags.website || r.tags['contact:website']), phone: phoneOf(r.tags).slice(0, 30),
  far: r.longest.km, checks: r.checks,
});
const STATUS = { yes: 'Listed', likely: 'Likely', ask: 'Ask' };

function tripText(r) {
  return dist(r.longest.km) === dist(r.shortest.km) ? `About ${dist(r.longest.km)} for everyone`
    : `${dist(r.shortest.km)} for ${r.shortest.name}, up to ${dist(r.longest.km)} for ${r.longest.name}`;
}

// v is a view from viewOf. votes is { names, mine, cast } on live plans; pick and shareIt are for the host.
function placeRow(v, i, { trip, picked, votes, pick, shareIt }) {
  return el('li', { class: `place-row${picked ? ' picked' : ''}`, id: `place-${i}`, tabindex: '-1' },
    el('span', { class: 'rank' }, String(i + 1)),
    el('div', { class: 'about' },
      el('h3', {}, v.name),
      el('p', {}, v.kind),
      el('p', { class: 'trip' }, trip),
      v.address && el('p', {}, v.address),
      v.hours && el('p', {}, `Hours: ${v.hours}`)),
    el('ul', { class: 'checks' }, ...v.checks.map((c) => el('li', {}, el('span', { class: `tag tag-${c.status}` }, STATUS[c.status]), el('span', {}, `${c.label}: ${c.note}`)))),
    votes && el('p', { class: 'votes' }, votes.names.length ? `${votes.names.length} ${votes.names.length === 1 ? 'vote' : 'votes'}: ${votes.names.join(', ')}` : 'No votes yet'),
    el('div', { class: 'row' },
      votes && el('button', { type: 'button', class: 'btn', id: `vote-${i}`, 'aria-pressed': String(votes.mine), 'aria-label': `Vote for ${v.name}`, onclick: votes.cast }, votes.mine ? 'Voted' : 'Vote'),
      picked && shareIt && el('button', { type: 'button', class: 'btn btn-ink', id: `pick-${i}`, onclick: shareIt }, 'Share with the group'),
      !picked && pick && el('button', { type: 'button', class: 'btn', id: `pick-${i}`, 'aria-label': `Pick ${v.name}`, onclick: pick }, 'Pick this one'),
      el('a', { class: 'btn', href: mapsUrl(v), target: '_blank', rel: 'noopener', 'aria-label': `Open ${v.name} in Google Maps` }, 'Open in Maps'),
      google.available && el('button', { type: 'button', class: 'btn', id: `google-${i}`, 'aria-label': `See Google details for ${v.name}`, 'aria-haspopup': 'dialog', onclick: () => google.open(v, `google-${i}`) }, 'See Google details'),
      v.web && el('a', { class: 'btn', href: v.web, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${v.name} website` }, 'Website'),
      v.phone && el('a', { class: 'btn', href: `tel:${v.phone}`, 'aria-label': `Call ${v.name}` }, 'Call')),
    el('p', { class: 'drive' }, 'Driving directions:', ...driveLinks(v)));
}

function hostRow(v, i, trip) {
  const shared = plan().live && room?.plan;
  const picked = v.id === (shared ? shared.pick : search.picked);
  return placeRow(v, i, {
    trip, picked, shareIt: () => sharePick(v),
    votes: shared && shared.places.some((x) => x.id === v.id) && ballot(plan().id, room, v.id, 'Host'),
    pick: () => {
      search.picked = v.id;
      if (shared) push({ pick: v.id, places: shared.places.some((x) => x.id === v.id) ? shared.places : [...shared.places.slice(0, 8), v] });
      keepFocus(() => { drawMap(false); renderResults(); });
    },
  });
}

function ballot(id, { uid, members }, placeId, fallbackName) {
  const me = members.find((m) => m.id === uid);
  const mine = !!me?.votes.includes(placeId);
  return { names: votersFor(placeId, members), mine, cast: async () => {
    const votes = mine ? me.votes.filter((x) => x !== placeId) : [...(me?.votes || []), placeId];
    // Drop votes for places that have since left the shortlist.
    const current = (joined || room)?.plan?.places.map((x) => x.id) || [];
    try { await live.vote(id, me?.name || fallbackName, votes.filter((x) => current.includes(x))); } catch { toast('Your vote didn’t go through. Try again.'); }
  } };
}

function sharePick(v) {
  const p = plan();
  const text = [`${p.name || 'We’re meeting'}: ${v.name}`, whenText(p), v.address].filter(Boolean).join('\n');
  share({ text, url: mapsUrl(v) }, 'Details copied. Paste them in your group chat.');
}

/* ---------- live plan, host side ---------- */
let room = null; // the latest online state of the current plan
let joined = null; // the same, when this page is a guest's
let stopWatching = null; let watching = null;

function push(fields) {
  live.update(plan().id, fields).catch(() => toast('The shared plan couldn’t be updated. Check your connection.'));
}

function syncRoom() {
  const p = plan(); const id = p.live && live.available ? p.id : null;
  if (id === watching) return;
  stopWatching?.(); stopWatching = null; room = null; watching = id;
  if (!id) return;
  stopWatching = live.watch(id, true, (next) => {
    if (plan().id !== id) return;
    if (!next.plan) { watching = null; stopWatching?.(); room = null; plan().live = false; save(); render({ fit: false }); return; }
    room = next;
    const before = plan().people;
    const people = mergeGuests(before, next.people);
    if (JSON.stringify(people) === JSON.stringify(before)) { keepFocus(() => { renderResults(); drawMap(false); }); return; }
    const added = people.filter((x) => !before.some((y) => y.id === x.id));
    const wasLoading = search.state === 'loading';
    plan().people = people;
    keepFocus(() => changed());
    if (added.length) toast(`${added.map((x) => x.name).join(', ')} joined.`);
    if (wasLoading) find();
  }, () => toast('Lost touch with the shared plan. Reload the page to reconnect.'));
}

async function goLive() {
  const p = plan();
  p.live = true; save();
  try {
    await live.publish(p.id, p);
    if (search.state === 'full') await live.update(p.id, { places: search.ranked.slice(0, PAGE).map(viewOf), pick: null });
    if (plan().id === p.id) { watching = null; render({ fit: false }); }
  } catch {
    p.live = false; save(); render({ fit: false });
    toast('The shared plan couldn’t be created, so that link won’t work yet. Check your connection and copy it again.');
  }
}

async function stopSharing() {
  if (!window.confirm('Stop sharing? This deletes the online copy, including votes. Your own copy stays in this browser.')) return;
  const p = plan();
  try { await live.end(p.id); } catch { toast('Couldn’t stop sharing. Check your connection and try again.'); return; }
  p.live = false; p.people = p.people.map(({ remote, ...x }) => x);
  // A new id means the old link can't be revived by accident.
  p.id = store.current = newId();
  save(); render({ fit: false }); toast('Sharing stopped. The old link no longer works.');
}

function renderResults() {
  const box = $('#results');
  const title = (t) => el('h2', { id: 'results-title', tabindex: '-1' }, t);
  if (search.state === 'loading') {
    box.replaceChildren(title('Looking around the middle…'), el('p', { class: 'hint' }, 'This can take up to a minute when the map service is busy.'), ...[1, 2, 3].map(() => el('div', { class: 'skeleton', 'aria-hidden': 'true' })));
  } else if (search.state === 'error') {
    box.replaceChildren(el('div', { class: 'empty' }, title('The restaurant search didn’t respond'), el('p', {}, 'It’s a free shared service and gets busy. Your group is saved, so try again in a minute.'), el('button', { type: 'button', class: 'btn', onclick: find }, 'Try again')));
  } else if (search.state === 'full') {
    const { ranked, ruledOut, shown, needs, radius } = search;
    const dropped = ruledOut ? `${ruledOut} left out because ${ruledOut === 1 ? 'its listing rules' : 'their listings rule'} out something you need.` : '';
    if (!ranked.length) {
      box.replaceChildren(el('div', { class: 'empty' }, title('Nothing fits near the middle'), el('p', {}, `Searched ${dist(radius / 1000)} around it. ${dropped} Try the other kind of middle, or adjust someone’s starting point.`)));
      return;
    }
    const kids = needs.kids ? ` including ${needs.kids} ${needs.kids === 1 ? 'kid' : 'kids'}` : '';
    box.replaceChildren(
      el('div', { class: 'results-head' }, el('div', {}, title(`Best places for ${needs.size}${kids}`), el('p', {}, `${ranked.length} within ${dist(radius / 1000)} of the middle, in straight-line distance. ${dropped}`)),
        el('button', { type: 'button', class: 'btn', onclick: (e) => {
          const close = e.target.textContent === 'Zoom to places';
          const spots = close ? [...markers.values()].map((m) => m.getLatLng()) : plan().people.map((x) => [x.place.lat, x.place.lon]);
          map?.fitBounds(L.latLngBounds(spots).pad(0.15), { maxZoom: 16 });
          e.target.textContent = close ? 'Show everyone' : 'Zoom to places';
          if (matchMedia('(max-width: 60rem)').matches) $('#map').scrollIntoView();
        } }, 'Zoom to places')),
      el('ol', { class: 'places' }, ...ranked.slice(0, shown).map((x, i) => hostRow(viewOf(x), i, tripText(x)))),
      ...(ranked.length > shown ? [el('button', { type: 'button', class: 'btn', id: 'show-more', onclick: () => { search.shown += PAGE; render({ fit: false }); $(`#place-${shown}`)?.focus(); } }, 'Show more')] : []));
  } else if (plan().live && room?.plan?.places.length) {
    box.replaceChildren(
      el('div', { class: 'results-head' }, el('div', {}, title('The group’s shortlist'), el('p', {}, 'If who’s coming has changed, choose Find places for a fresh list. That clears the current pick.'))),
      el('ol', { class: 'places' }, ...room.plan.places.map((v, i) => hostRow(v, i, `Up to ${dist(v.far)} for the farthest person`))));
  } else if (plan().people.length < 2) {
    box.replaceChildren(el('div', { class: 'empty' }, title('Your shortlist goes here'), el('p', {}, 'Add at least two people and where they’re coming from. The map draws everyone’s line to the middle as you go.'), plan().people.length === 0 && el('button', { type: 'button', class: 'btn', onclick: example }, 'Try an example')));
  } else {
    box.replaceChildren(el('div', { class: 'empty' }, title('The middle is marked in yellow'), el('p', {}, 'Choose Find places to see what’s around it.')));
  }
}

function example() {
  const who = (name, label, lat, lon, more) => cleanPerson({ id: newId(), name, place: { label, lat, lon }, adults: 1, kids: 0, diets: [], ...more });
  Object.assign(plan(), { name: plan().name || 'Example lunch', people: [
    who('Priya', 'Evanston, Illinois', 42.045, -87.688, { adults: 2, kids: 2, diets: ['vegetarian'] }),
    who('Marcus', 'Hyde Park, Chicago', 41.794, -87.594, { diets: ['gluten_free'] }),
    who('Lena', 'Oak Park, Illinois', 41.885, -87.785, { adults: 2, kids: 1, highchair: true }),
  ] });
  changed();
}

/* ---------- links: #join=<invite>, #reply=<plan id + person> ---------- */
function acceptReply(data) {
  const person = cleanPerson(data?.person);
  const target = person && store.plans.find((p) => p.id === data.plan);
  if (!person) { toast('That reply link looks incomplete. Ask them to send it again.'); return false; }
  if (!target) { toast('That reply is for a plan saved in a different browser or device.'); return false; }
  target.people = upsertPerson(target.people, person).slice(0, 30);
  store.current = target.id;
  closeForm(); changed();
  toast(`${person.name} is in.`);
  return true;
}

function showJoin(invite) {
  const box = $('#join');
  $('#host').hidden = true; $('#host-actions').hidden = true; box.hidden = false;
  const when = whenText(invite);
  const intro = [el('h1', { tabindex: '-1' }, invite.name ? `Join ${invite.name}` : 'Join the group'), when && el('p', { class: 'lead' }, when)];
  const edit = (person) => {
    box.replaceChildren(...intro.filter(Boolean), el('p', {}, 'Say where you’re coming from and what you need. Your answers go only to whoever you send the reply link to.'),
      personForm({ person, saveLabel: 'Make my reply', onSave: done }));
  };
  const done = (person) => {
    const url = `${pageUrl()}#reply=${encode({ plan: invite.id, person })}`;
    box.replaceChildren(el('h1', { tabindex: '-1' }, 'One last step'), el('p', { class: 'lead' }, 'Send your reply link to whoever invited you. They won’t see your answers until you do.'),
      el('div', { class: 'row' }, el('button', { type: 'button', class: 'btn btn-primary', onclick: () => share({ text: `${person.name}’s reply for ${invite.name || 'Midway'}`, url }, 'Reply link copied. Paste it in a message to your host.') }, 'Send my reply'), el('button', { type: 'button', class: 'btn', onclick: () => edit(person) }, 'Change my answers')),
      el('p', { class: 'hint' }, 'Anyone with the link can read your answers, so send it only to your host.'));
    $('h1', box).focus();
  };
  edit();
}

function showLive(id) {
  const box = $('#join');
  $('#host').hidden = true; $('#host-actions').hidden = true; box.hidden = false;
  let mode = 'loading'; let gone = false;
  const message = (title, body, ...more) => { mode = 'message'; box.replaceChildren(el('h1', { tabindex: '-1' }, title), el('p', { class: 'lead' }, body), ...more); };
  message('Opening the plan…', 'One moment.');
  const head = (p) => [el('h1', { tabindex: '-1' }, p.name || 'Your group plan'), whenText(p) && el('p', { class: 'lead' }, whenText(p))].filter(Boolean);

  const showForm = (person) => {
    mode = 'form';
    const form = personForm({
      person, saveLabel: person ? 'Save changes' : 'Join the plan', onCancel: person && (() => { mode = 'view'; draw(); }),
      onSave: async (x) => {
        const button = $('[type=submit]', form); button.disabled = true;
        const me = joined.members.find((m) => m.id === joined.uid);
        try { await live.join(id, x, me?.votes || []); if (gone) return; mode = 'view'; draw(); $('h1', box)?.focus(); } catch { button.disabled = false; toast('Couldn’t save that. Check your connection and try again.'); }
      },
    });
    box.classList.remove('wide-join');
    box.replaceChildren(...head(joined.plan), el('p', {}, 'Say where you’re coming from and what you need. Only the host sees those details. Everyone with the link sees your name and votes, and the group’s combined needs.'), form);
  };

  const draw = () => {
    const { plan: p, people, members } = joined;
    const me = people[0];
    if (!me) { if (mode !== 'form') showForm(); return; }
    const pick = p.places.find((x) => x.id === p.pick);
    const names = members.map((m) => m.name);
    box.classList.add('wide-join');
    box.replaceChildren(...head(p),
      pick && el('div', { class: 'picked-note' }, el('h2', {}, `You’re meeting at ${pick.name}`), pick.address && el('p', {}, pick.address), el('a', { class: 'btn btn-ink', href: mapsUrl(pick), target: '_blank', rel: 'noopener' }, 'Open in Maps'), el('p', { class: 'drive' }, 'Driving directions:', ...driveLinks(pick))) || '',
      el('p', {}, `Joined so far: ${names.join(', ')}`),
      el('div', { class: 'row' },
        el('button', { type: 'button', class: 'btn', id: 'change-mine', onclick: () => showForm(me) }, 'Change my details'),
        el('button', { type: 'button', class: 'btn', id: 'leave', onclick: async () => {
          if (!window.confirm('Leave this plan? Your details and votes will be deleted.')) return;
          gone = true;
          try { await live.remove(id); stop(); message('You’ve left the plan', 'Your details and votes are deleted. Open the link again to rejoin.'); } catch { gone = false; toast('Couldn’t leave. Check your connection and try again.'); }
        } }, 'Leave plan')),
      ...(p.places.length
        ? [el('h2', {}, 'Vote for the places you like'), el('ol', { class: 'places' }, ...p.places.map((v, i) => placeRow(v, i, { trip: `${dist(distanceKm(me.place, v))} from you`, picked: v.id === p.pick, votes: ballot(id, joined, v.id, me.name) })))]
        : [el('div', { class: 'empty' }, el('h2', {}, 'No places yet'), el('p', {}, 'You’re in. When the host finds places, they’ll show up here for you to vote on.'))]));
  };

  const stop = live.watch(id, false, (next) => {
    if (gone) return;
    if (!next.plan) { stop(); message('This plan isn’t available', 'The host may have stopped sharing it. Ask them for a new link.'); return; }
    const first = !joined; joined = next;
    if (mode === 'form' && !first) return; // never wipe out a half-filled form
    if (mode !== 'form') mode = 'view';
    keepFocus(draw);
  }, () => { if (!joined) message('Couldn’t open the plan', 'Check your connection, then reload this page.'); else toast('Lost touch with the plan. Reload the page to reconnect.'); });
}

function route() {
  const [key, value] = [location.hash.slice(1, location.hash.indexOf('=')), location.hash.slice(location.hash.indexOf('=') + 1)];
  if (key === 'plan') {
    const invite = cleanInvite({ id: value });
    const own = invite && store.plans.find((p) => p.id === invite.id);
    if (invite && !own && live.available) { showLive(invite.id); return; }
    history.replaceState(null, '', pageUrl());
    if (own) { store.current = own.id; changed(); } else toast('That plan link doesn’t work. Ask for a new one.');
    return;
  }
  if (key !== 'join' && key !== 'reply') return;
  if (key === 'reply') { history.replaceState(null, '', pageUrl()); acceptReply(decode(value)); return; }
  const invite = cleanInvite(decode(value));
  if (invite) showJoin(invite);
  else { history.replaceState(null, '', pageUrl()); toast('That invite link looks incomplete. Ask for a new one.'); }
}

/* ---------- wiring ---------- */
for (const k of ['name', 'date', 'time']) $(`#plan-${k}`).addEventListener('change', (e) => { plan()[k] = e.target.value.trim(); save();
  if (plan().live) push({ [k]: plan()[k] });
  render({ fit: false });
});
document.querySelectorAll('[name=mode]').forEach((r) => r.addEventListener('change', () => { plan().mode = r.value; const again = search.state === 'full'; changed({ fit: false }); if (again) find(); }));
$('#stop-sharing').onclick = stopSharing;
$('#add-person').onclick = () => openForm();
$('#find').onclick = find;
$('#new-plan').onclick = () => {
  if (!plan().people.length && !plan().name) { $('#plan-name').focus(); return; }
  const p = blank(); store.plans.unshift(p); store.current = p.id; closeForm(); changed(); $('#plan-name').focus();
};
$('#plan-switch').onchange = (e) => { store.current = e.target.value; closeForm(); changed(); };
$('#invite').onclick = () => {
  const { id, name, date, time } = plan(); save();
  if (live.available) {
    // Copy first: browsers only allow it straight after the tap. The plan goes online in the background.
    share({ text: `${name ? `${name}: ` : ''}say where you’re coming from and vote on places`, url: `${pageUrl()}#plan=${id}` }, 'Link copied. Paste it in your group chat.');
    if (!plan().live) goLive();
    return;
  }
  share({ text: `${name ? `${name}: ` : ''}add where you’re coming from and what you need`, url: `${pageUrl()}#join=${encode({ id, name, date, time })}` }, 'Invite copied. Paste it in your group chat.');
};
$('#paste-form').onsubmit = (e) => {
  e.preventDefault();
  const input = $('#paste'); const token = input.value.match(/#reply=([\w-]+)/)?.[1];
  if (!token) { toast('That isn’t a Midway reply link.'); input.focus(); return; }
  if (acceptReply(decode(token))) input.value = '';
};
window.addEventListener('storage', (e) => { if (e.key === STORE) { store = load(); resetSearch(); render(); } });
window.addEventListener('hashchange', () => (location.hash ? route() : location.reload()));

render();
route();
