import { DIETS, distanceKm, findMidpoint, groupNeeds, rankPlaces, cleanPerson, cleanPlan, cleanInvite, encode, decode, upsertPerson, formatDistance } from './core.js';
import { searchPlaces, findRestaurants } from './services.js';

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

/* ---------- storage ---------- */
const blank = () => ({ id: newId(), name: '', date: '', time: '', mode: 'fair', people: [] });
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
    const m = L.marker([r.lat, r.lon], { icon: pin(r.id === search.picked ? 'place on' : 'place', String(i + 1), 28), title: r.name, alt: `${i + 1}. ${r.name}`, zIndexOffset: 500 - i }).addTo(layer);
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
    el('div', {}, el('b', {}, x.name), el('p', {}, x.place.label), el('p', {}, partyText(x))),
    el('div', { class: 'acts' },
      el('button', { type: 'button', class: 'link', 'aria-label': `Edit ${x.name}`, onclick: () => openForm(x) }, 'Edit'),
      el('button', { type: 'button', class: 'link', 'aria-label': `Remove ${x.name}`, onclick: () => removePerson(x) }, 'Remove')))));
  const need = 2 - p.people.length;
  $('#find-hint').textContent = need > 0 ? `Add ${need === 2 ? 'at least two people' : 'one more person'} to find the middle.` : '';
  renderResults();
  drawMap(fit);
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

function removePerson(x) {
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
function webOf(t) {
  try { const u = new URL(t.website || t['contact:website']); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; }
}
const phoneOf = (t) => (t.phone || t['contact:phone'] || '').split(';')[0].replace(/[^\d+]/g, '');
const mapsUrl = (r) => `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: [r.name, addressOf(r.tags) || `${r.lat},${r.lon}`].join(' ') })}`;
const STATUS = { yes: 'Listed', likely: 'Likely', ask: 'Ask' };

function placeRow(r, i) {
  const picked = r.id === search.picked;
  const web = webOf(r.tags); const phone = phoneOf(r.tags); const address = addressOf(r.tags);
  const same = dist(r.longest.km) === dist(r.shortest.km);
  return el('li', { class: `place-row${picked ? ' picked' : ''}`, id: `place-${i}`, tabindex: '-1' },
    el('span', { class: 'rank' }, String(i + 1)),
    el('div', { class: 'about' },
      el('h3', {}, r.name),
      el('p', {}, kindOf(r.tags)),
      el('p', { class: 'trip' }, same ? `About ${dist(r.longest.km)} for everyone` : `${dist(r.shortest.km)} for ${r.shortest.name}, up to ${dist(r.longest.km)} for ${r.longest.name}`),
      address && el('p', {}, address),
      r.tags.opening_hours && el('p', {}, `Hours: ${r.tags.opening_hours}`)),
    el('ul', { class: 'checks' }, ...r.checks.map((c) => el('li', {}, el('span', { class: `tag tag-${c.status}` }, STATUS[c.status]), el('span', {}, `${c.label}: ${c.note}`)))),
    el('div', { class: 'row' },
      picked
        ? el('button', { type: 'button', class: 'btn btn-ink', onclick: () => sharePick(r) }, 'Share with the group')
        : el('button', { type: 'button', class: 'btn', 'aria-label': `Pick ${r.name}`, onclick: () => { search.picked = r.id; drawMap(false); renderResults(); $(`#place-${i} .btn`).focus({ preventScroll: true }); } }, 'Pick this one'),
      el('a', { class: 'btn', href: mapsUrl(r), target: '_blank', rel: 'noopener', 'aria-label': `Open ${r.name} in Google Maps` }, 'Open in Maps'),
      web && el('a', { class: 'btn', href: web, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${r.name} website` }, 'Website'),
      phone && el('a', { class: 'btn', href: `tel:${phone}`, 'aria-label': `Call ${r.name}` }, 'Call')));
}

function sharePick(r) {
  const p = plan(); const when = whenText(p);
  const text = [`${p.name || 'We’re meeting'}: ${r.name}`, when, addressOf(r.tags)].filter(Boolean).join('\n');
  share({ text, url: mapsUrl(r) }, 'Details copied. Paste them in your group chat.');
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
      el('ol', { class: 'places' }, ...ranked.slice(0, shown).map(placeRow)),
      ...(ranked.length > shown ? [el('button', { type: 'button', class: 'btn', onclick: () => { search.shown += PAGE; render({ fit: false }); $(`#place-${shown}`)?.focus(); } }, 'Show more')] : []));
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

function route() {
  const [key, value] = [location.hash.slice(1, location.hash.indexOf('=')), location.hash.slice(location.hash.indexOf('=') + 1)];
  if (key !== 'join' && key !== 'reply') return;
  if (key === 'reply') { history.replaceState(null, '', pageUrl()); acceptReply(decode(value)); return; }
  const invite = cleanInvite(decode(value));
  if (invite) showJoin(invite);
  else { history.replaceState(null, '', pageUrl()); toast('That invite link looks incomplete. Ask for a new one.'); }
}

/* ---------- wiring ---------- */
for (const k of ['name', 'date', 'time']) $(`#plan-${k}`).addEventListener('change', (e) => { plan()[k] = e.target.value.trim(); save(); render({ fit: false }); });
document.querySelectorAll('[name=mode]').forEach((r) => r.addEventListener('change', () => { plan().mode = r.value; const again = search.state === 'full'; changed({ fit: false }); if (again) find(); }));
$('#add-person').onclick = () => openForm();
$('#find').onclick = find;
$('#new-plan').onclick = () => {
  if (!plan().people.length && !plan().name) { $('#plan-name').focus(); return; }
  const p = blank(); store.plans.unshift(p); store.current = p.id; closeForm(); changed(); $('#plan-name').focus();
};
$('#plan-switch').onchange = (e) => { store.current = e.target.value; closeForm(); changed(); };
$('#invite').onclick = () => {
  const { id, name, date, time } = plan(); save();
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
