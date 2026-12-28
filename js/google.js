// Google's ready-made place cards (Places UI Kit), loaded only when someone asks for one.
// Google's terms allow these next to a non-Google map, but not its other Places data. Never save or share what they show.
import { googleKey } from './config.js';
import { boxAround } from './core.js';

const local = location.hostname === 'localhost' && await import('./google-key.local.js').catch(() => null);
const key = (local && local.googleKey) || googleKey;
export const available = !!key;

const NEARBY_KM = 0.2;
const WAIT_MS = 20000;
const $ = (id) => document.getElementById(id);
const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);

let loading;
function loadGoogle() {
  loading ??= new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Google Maps did not load'));
    setTimeout(fail, WAIT_MS);
    if (window.google?.maps?.importLibrary) { resolve(); return; }
    window.midwayGoogleReady = resolve;
    const params = new URLSearchParams({ key, v: 'weekly', loading: 'async', libraries: 'places', callback: 'midwayGoogleReady' });
    document.head.append(make('script', { async: true, onerror: fail, src: `https://maps.googleapis.com/maps/api/js?${params}` }));
  }).then(() => window.google.maps.importLibrary('places'));
  loading.catch(() => { loading = undefined; });
  return loading;
}

const settled = (node) => new Promise((resolve, reject) => {
  node.addEventListener('gmp-load', resolve, { once: true });
  node.addEventListener('gmp-error', () => reject(new Error('Google refused the request')), { once: true });
  setTimeout(() => reject(new Error('Google took too long')), WAIT_MS);
});

// One card per place, kept until the page reloads so that reopening it costs nothing.
const cards = new Map();
let current; let opener;
const watching = (card) => card === current && $('google-card').open;

function paint(card) {
  if (card !== current) return;
  $('google-status').textContent = card.status;
  if (card.list) card.list.hidden = card.view !== 'list';
  if (card.details) card.details.hidden = card.view !== 'details';
  $('google-others').hidden = card.view !== 'details' || card.list.places.length < 2;
}
function drop(card, status) {
  cards.delete(card.id); card.slot.replaceChildren();
  Object.assign(card, { list: null, details: null, view: '', status });
  paint(card);
}

async function showDetails(card, placeId) {
  if (card.placeId !== placeId) {
    card.details?.remove();
    card.placeId = placeId;
    const details = card.details = make('gmp-place-details');
    details.append(make('gmp-place-details-place-request', { place: placeId }), make('gmp-place-all-content'));
    const ready = settled(details);
    card.slot.append(details);
    Object.assign(card, { view: 'details', status: 'Loading Google’s details…' }); paint(card);
    await ready;
    if (card.placeId !== placeId) return; // they chose another one meanwhile
  }
  Object.assign(card, { view: 'details', status: '' }); paint(card);
}

async function fill(card, place) {
  const failed = () => drop(card, 'Google’s details didn’t load. Close this and try again in a moment.');
  try {
    await loadGoogle();
    if (!watching(card)) { drop(card, ''); return; }
    const list = make('gmp-place-search', { selectable: true });
    list.append(make('gmp-place-text-search-request', { textQuery: place.name, locationRestriction: boxAround(place, NEARBY_KM), maxResultCount: 4 }), make('gmp-place-all-content'));
    const ready = settled(list);
    card.list = list; card.view = 'list'; card.slot.append(list);
    await ready;
    if (!list.places.length) { card.view = ''; card.status = 'Google has no match for this place.'; paint(card); return; }
    list.addEventListener('gmp-select', (e) => showDetails(card, e.place.id).catch(failed));
    // Closed already, so don't spend a second request.
    if (!watching(card)) { drop(card, ''); return; }
    await showDetails(card, list.places[0].id);
  } catch { failed(); }
}

export function open(place, openerId) {
  opener = openerId;
  let card = cards.get(place.id);
  const isNew = !card;
  if (isNew) {
    card = { id: place.id, slot: make('div'), view: '', status: 'Finding this place on Google…' };
    cards.set(place.id, card);
    $('google-slots').append(card.slot);
  }
  current = card;
  $('google-title').textContent = place.name;
  for (const slot of $('google-slots').children) slot.hidden = slot !== card.slot;
  paint(card);
  $('google-card').showModal();
  if (isNew) fill(card, place);
}

// The list behind may have been redrawn, so find the button again.
const refocus = () => $(opener)?.focus({ preventScroll: true });
const shut = () => { $('google-card').close(); refocus(); };
$('google-close').onclick = shut;
$('google-others').onclick = () => { current.view = 'list'; current.status = 'Choose the right one.'; paint(current); };
$('google-card').addEventListener('click', (e) => { if (e.target === e.currentTarget) shut(); });
// Covers the Escape key.
$('google-card').addEventListener('close', () => { if (!$('google-card').open) refocus(); });
