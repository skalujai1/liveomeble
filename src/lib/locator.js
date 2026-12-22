// Wyszukiwarka najbliższych sklepów partnerskich Liveo.
//
// Czysty moduł ESM bez zależności (Node i przeglądarka).
// Główna metoda: kod pocztowy wpisany przez klienta → położenie miejscowości z tego kodu (src/data/kody-pocztowe.json,
// GeoNames, w przeglądarce plik okręgu /data/kody/NN.json) → sklepy posortowane po odległości w linii prostej.
// Zapasowo (kodu nie ma w bazie): najbliższy kod z tymi samymi trzema pierwszymi cyframi, potem środek okręgu
// pocztowego (2 pierwsze cyfry, src/data/postcodes.json). Lokalizacja z IP może co najwyżej podpowiedzieć kod,
// a geolokalizacja przeglądarki (za zgodą) daje dokładny punkt { lat, lng }.

const EARTH_KM = 6371.0088;

/**
 * "35060" | "35-060" | " 35 060 " | "35–060" | 35060 → "35-060"; wszystko inne → null.
 */
export function normalizePostcode(input) {
  if (typeof input === 'number') {
    return Number.isInteger(input) && input >= 0 && input <= 99999 ? normalizePostcode(String(input).padStart(5, '0')) : null;
  }
  if (typeof input !== 'string') return null;
  const s = input.replace(/[\s   ]/g, '');
  // myślnik (albo półpauza, pauza, minus) tylko między 2. a 3. cyfrą
  const m = /^(\d{2})[-‐-―−]?(\d{3})$/.exec(s);
  return m ? `${m[1]}-${m[2]}` : null;
}

/**
 * Kod pocztowy → { lat, lng, region, prefix, precision } albo null.
 * `postcodes` to zawartość postcodes.json ({ precision, prefixes: { "35": {...} } })
 * albo sama mapa prefiksów.
 */
export function lookupPostcode(code, postcodes) {
  const norm = normalizePostcode(code);
  if (!norm || !postcodes) return null;
  const map = postcodes.prefixes || postcodes;
  const prefix = norm.slice(0, 2);
  const hit = map[prefix];
  if (!hit || !Number.isFinite(hit.lat) || !Number.isFinite(hit.lng)) return null;
  return { lat: hit.lat, lng: hit.lng, region: hit.region, prefix, precision: postcodes.precision || 'prefix-2' };
}

const plain = s => String(s).toLocaleLowerCase('pl').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Nazwa miasta → położenie: „Rzeszów”, „rzeszow”, „bielsko biała”; początek nazwy (od 4 liter) tylko wtedy, gdy pasuje
 * do jednego miasta. `list`: miejscowości (/data/miasta.json) albo salony (kilka wpisów miasta = ich środek).
 * @param {string} text
 * @param {{ city: string, lat: number, lng: number }[]} list
 * @returns {{ lat: number, lng: number, city: string } | null}
 */
export function lookupCity(text, list) {
  const q = plain(text);
  if (q.length < 2 || !Array.isArray(list)) return null;
  const cities = new Map();
  for (const s of list) {
    if (!s.city || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
    const e = cities.get(s.city) ?? { key: plain(s.city), city: s.city, lat: 0, lng: 0, n: 0 };
    e.lat += s.lat; e.lng += s.lng; e.n++;
    cities.set(s.city, e);
  }
  const all = [...cities.values()], near = q.length < 4 ? [] : all.filter(c => c.key.startsWith(q));
  const hit = all.find(c => c.key === q) ?? (near.length === 1 ? near[0] : null);
  return hit ? { lat: hit.lat / hit.n, lng: hit.lng / hit.n, city: hit.city } : null;
}

/**
 * Dokładne położenie kodu z pliku okręgu ({ kody: { "130": [lat, lng, "Miejscowość"] } }: klucz to trzy ostatnie
 * cyfry kodu). Kodu nie ma w bazie: najbliższy numerycznie kod z tymi samymi trzema pierwszymi cyframi (ten sam urząd
 * pocztowy), a gdy i takiego nie ma: null (wtedy środek okręgu z lookupPostcode).
 * @returns {{ lat: number, lng: number, place: string, precision: 'code' | 'prefix-3' } | null}
 */
export function lookupPostcodeExact(code, shard) {
  const norm = normalizePostcode(code);
  const map = shard && typeof shard === 'object' ? shard.kody || shard : null;
  if (!norm || !map) return null;
  const rest = norm.slice(3);
  const ok = v => Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[1]);
  if (ok(map[rest])) return { lat: map[rest][0], lng: map[rest][1], place: map[rest][2] || '', precision: 'code' };
  const n = Number(rest);
  let best = null;
  for (const [k, v] of Object.entries(map)) {
    if (k[0] !== rest[0] || !ok(v)) continue;
    const d = Math.abs(Number(k) - n);
    if (!best || d < best.d) best = { d, v };
  }
  return best ? { lat: best.v[0], lng: best.v[1], place: best.v[2] || '', precision: 'prefix-3' } : null;
}

const rad = d => (d * Math.PI) / 180;

/** Odległość po ortodromie w km między { lat, lng } a { lat, lng }. */
export function haversineKm(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

const validPoint = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

/**
 * Najbliższe sklepy partnerskie.
 * @param {object[]} resellers
 * @param {{lat:number,lng:number}} point
 * @param {object} [o]
 * @param {string} [o.collection] slug kolekcji (np. "olmo") — sklep musi mieć ją w ofercie
 * @param {number} [o.limit=5]
 * @param {number} [o.maxKm] pomiń sklepy dalej niż maxKm
 * @returns {object[]} kopie rekordów z polem distanceKm (0,1 km), od najbliższego
 */
export function nearestResellers(resellers, point, { collection, limit = 5, maxKm } = {}) {
  if (!Array.isArray(resellers) || !validPoint(point)) return [];
  const want = collection ? String(collection).trim().toLowerCase() : null;
  const out = [];
  for (const r of resellers) {
    if (!validPoint(r)) continue;
    if (want && !(r.collections || []).some(c => String(c).toLowerCase() === want)) continue;
    const d = haversineKm(point, r);
    if (maxKm != null && d > maxKm) continue;
    out.push({ ...r, distanceKm: Math.round(d * 10) / 10 });
  }
  out.sort((a, b) => a.distanceKm - b.distanceKm || String(a.name).localeCompare(String(b.name), 'pl'));
  return limit == null ? out : out.slice(0, Math.max(0, limit));
}
