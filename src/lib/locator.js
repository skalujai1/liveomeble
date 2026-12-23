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
 * Kod z tekstu wpisanego przez klienta: sam („35060”) albo przed miastem („35-060 Rzeszów”, „35 060 Rzeszów”) → "35-060"
 * albo null. Przed miastem musi mieć myślnik albo spację, inaczej „10115 Berlin” to okolice Olsztyna; w środku tekstu się nie
 * liczy („łóżko 90 200” to wymiary). `foreign` (strona w innym języku): pięć cyfr bez myślnika to kod niemiecki albo hiszpański.
 */
export function postcodeIn(text, foreign = false) {
  const m = /^\s*(\d{2}\s?[-\u2010-\u2015\u2212\s]\s?\d{3})(?!\d)/.exec(String(text));
  return m ? normalizePostcode(m[1]) : foreign ? null : normalizePostcode(text);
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

// Niemieckie, angielskie i hiszpańskie nazwy polskich miast (po plain).
const FOREIGN = new Map(Object.entries({
  Warszawa: 'warschau warsaw varsovia', Kraków: 'krakau cracow cracovia', Wrocław: 'breslau breslavia', Poznań: 'posen posnania',
  Gdańsk: 'danzig', Gdynia: 'gdingen', Sopot: 'zoppot', Szczecin: 'stettin', Łódź: 'lodsch', Katowice: 'kattowitz', Gliwice: 'gleiwitz',
  Bytom: 'beuthen', Opole: 'oppeln', Częstochowa: 'tschenstochau', Olsztyn: 'allenstein', Bydgoszcz: 'bromberg', Toruń: 'thorn',
  Elbląg: 'elbing', Malbork: 'marienburg', Słupsk: 'stolp', Koszalin: 'koslin', Kołobrzeg: 'kolberg', Świnoujście: 'swinemunde swinemuende',
  Międzyzdroje: 'misdroy', 'Zielona Góra': 'grunberg', Legnica: 'liegnitz', 'Jelenia Góra': 'hirschberg', Karpacz: 'krummhubel',
  'Szklarska Poręba': 'schreiberhau',
}).flatMap(([city, names]) => names.split(' ').map(n => [n, city])));

/** „Warschau”, „Danzig”, „Cracovia” → polska nazwa miasta; każdy inny tekst bez zmian. */
export const polishCity = text => FOREIGN.get(plain(text)) ?? text;

/** Dalej niż tyle od salonów miejscowość z bazy kodów to inna miejscowość o tej samej nazwie. */
const SAME_TOWN_KM = 12;

/**
 * Nazwa miasta → położenie: „Rzeszów”, „rzeszow”, „Rzeszów, podkarpackie”, „Gorzów Wlkp.”, „Danzig”. Kolejność: miasto
 * z salonem, większe miasto z bazy kodów (Opole to nie Opole Lubelskie), miasto o takim początku nazwy („Gorzów”, od 4 liter),
 * potem reszta miejscowości. Kilka miast o tym początku nazwy bez wyraźnie największego = null (trzeba podać kod).
 * @param {string} text
 * @param {{ city: string, lat: number, lng: number }[]} stores salony: kilka w mieście = ich środek
 * @param {{ city: string, lat: number, lng: number, codes?: number }[]} [places] miejscowości (/data/miasta.json); codes tylko przy miastach
 * @returns {{ lat: number, lng: number, city: string } | null}
 */
export function lookupCity(text, stores, places = []) {
  const name = String(text).replace(/\d+/g, ' ').split(/[,(]/).find(x => plain(x)) ?? '';
  const q = plain(polishCity(name)).replace(/\bwlkp?\b/, 'wielk');
  if (q.length < 2) return null;
  const valid = list => (Array.isArray(list) ? list : []).filter(s => s.city && validPoint(s));
  const all = valid(places).map(p => ({ ...p, key: plain(p.city) })), byKey = new Map(all.map(p => [p.key, p]));
  const cities = new Map();
  for (const s of valid(stores)) cities.set(s.city, [...(cities.get(s.city) ?? []), s]);
  const shops = [...cities].map(([city, l]) => {
    const mean = k => l.reduce((sum, s) => sum + s[k], 0) / l.length;
    const shop = { key: plain(city), city, lat: mean('lat'), lng: mean('lng') }, place = byKey.get(shop.key);
    // środek miasta z bazy kodów, a nie jego jedyny salon: inaczej odległość zawsze wynosi 0 km
    return place && haversineKm(place, shop) <= SAME_TOWN_KM ? { ...place, city } : shop;
  });
  const towns = [...shops, ...all.filter(p => p.codes && !cities.has(p.city))];
  const exact = list => list.find(c => c.key === q);
  // pierwsze słowo musi być całe: „Gostyń” to nie początek Gostynina
  const starts = list => (q.length < 4 ? [] : list.filter(c => c.key.startsWith(q) && c.key.split(' ')[0] === q.split(' ')[0]));
  const main = list => {
    const [a, b] = [...list].sort((x, y) => (y.codes ?? 1) - (x.codes ?? 1));
    return a && (!b || (a.codes ?? 1) >= 5 * (b.codes ?? 1)) ? a : null;
  };
  const near = starts(towns);
  const hit = exact(towns) ?? (near.length ? main(near) : exact(all) ?? main(starts(all)));
  return hit ? { lat: hit.lat, lng: hit.lng, city: hit.city } : null;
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

/**
 * Czy adres w sklepie salonu na pewno prowadzi do tej kolekcji: jej nazwa jest w nim osobnym słowem („/kolekcje/aris/”, ale nie
 * „ate” w „kategoria”) albo jest w nim symbol jej mebla („szafka-nocna-kb11”, „an-03”). Bez tego to ogólna lista sklepu albo inny mebel.
 * @param {string} link @param {string} collection @param {string[]} [skus] symbole mebli tej kolekcji
 */
export function linksToCollection(link, collection, skus = []) {
  const path = ` ${plain(link.replace(/^https?:\/\/[^/]+/, ''))} `;
  const symbols = skus.filter(s => /^[a-z]/i.test(s)).flatMap(s => [s, s.replace(/\d/, ' $&')]);
  return [collection, ...symbols].some(x => path.includes(` ${plain(x)} `));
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
 * @param {number | null} [o.limit=5] null = wszystkie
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
