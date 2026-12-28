// The only file that talks to outside services. All are free and need no key.
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
// Widen the search until there is a real choice.
const WIDER_M = [6000, 12000, 25000];
const ENOUGH = 30;

export async function searchPlaces(query, near, signal) {
  const params = new URLSearchParams({ q: query, limit: '6', lang: 'en' });
  if (near) { params.set('lat', near.lat.toFixed(1)); params.set('lon', near.lon.toFixed(1)); }
  const res = await fetch(`https://photon.komoot.io/api/?${params}`, { signal });
  if (!res.ok) throw new Error(`Place search failed (${res.status})`);
  const seen = new Set();
  return (await res.json()).features.flatMap(({ properties: p, geometry: g }) => {
    const street = [p.housenumber, p.street].filter(Boolean).join(' ');
    const parts = [p.name, street, p.district, p.city, p.state, p.country].filter(Boolean);
    const label = [...new Set(parts)].join(', ');
    if (!label || seen.has(label)) return [];
    seen.add(label);
    return [{ label, lat: g.coordinates[1], lon: g.coordinates[0] }];
  });
}

async function overpass(query, signal) {
  let last;
  for (const url of OVERPASS) {
    try {
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }), signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) });
      if (!res.ok) throw new Error(`Restaurant search failed (${res.status})`);
      const json = await res.json();
      // Overpass reports its own timeouts inside a 200 response.
      if (/error|timed out/i.test(json.remark || '')) throw new Error(json.remark);
      return json.elements;
    } catch (err) {
      if (signal.aborted) throw err;
      last = err;
    }
  }
  throw last;
}

export async function findRestaurants(mid, longestKm, signal) {
  let places = [];
  // A group that is already travelling far will not mind a slightly bigger circle.
  const first = Math.round(Math.min(3000, Math.max(1500, longestKm * 120)));
  for (const radius of [first, ...WIDER_M]) {
    const around = `around:${radius},${mid.lat.toFixed(5)},${mid.lon.toFixed(5)}`;
    const found = await overpass(`[out:json][timeout:25];nwr["amenity"~"^(restaurant|cafe|fast_food|pub)$"]["name"](${around});out center tags 2500;`, signal);
    places = found.flatMap((e) => {
      const lat = e.lat ?? e.center?.lat; const lon = e.lon ?? e.center?.lon;
      return lat == null ? [] : [{ id: `${e.type}/${e.id}`, name: e.tags.name, lat, lon, tags: e.tags }];
    });
    if (places.length >= ENOUGH) return { places, radius };
  }
  return { places, radius: WIDER_M.at(-1) };
}
