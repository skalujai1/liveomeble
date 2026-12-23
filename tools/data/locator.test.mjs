import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { normalizePostcode, lookupPostcode, haversineKm, nearestResellers } from '../../src/lib/locator.js';
import * as locatorExact from '../../src/lib/locator.js';

const load = name => JSON.parse(readFileSync(new URL(`../../src/data/${name}.json`, import.meta.url), 'utf8'));
const postcodes = load('postcodes');
const resellers = load('resellers');

const WAW = { lat: 52.2297, lng: 21.0122 };
const KRK = { lat: 50.0647, lng: 19.945 };
const RZE = { lat: 50.0412, lng: 21.9991 };

describe('normalizePostcode', () => {
  test('z myślnikiem, bez myślnika, ze spacjami', () => {
    assert.equal(normalizePostcode('35060'), '35-060');
    assert.equal(normalizePostcode('35-060'), '35-060');
    assert.equal(normalizePostcode(' 35 060 '), '35-060');
    assert.equal(normalizePostcode('35 - 060'), '35-060');
    assert.equal(normalizePostcode('35–060'), '35-060'); // półpauza
    assert.equal(normalizePostcode('35 060'), '35-060');
    assert.equal(normalizePostcode('00-950'), '00-950');
  });

  test('liczba (np. z formularza type=number) — zera wiodące', () => {
    assert.equal(normalizePostcode(35060), '35-060');
    assert.equal(normalizePostcode(950), '00-950');
  });

  test('błędne kody → null', () => {
    for (const bad of ['3506', '350600', '35-0600', 'ab-cde', '35-06a', '', '  ', null, undefined, '35_060', 3.5, -35060, {}]) {
      assert.equal(normalizePostcode(bad), null, `"${bad}"`);
    }
  });
});

describe('lookupPostcode', () => {
  test('prawdziwe dane: Rzeszów, Warszawa, Kraków', () => {
    const rz = lookupPostcode('35-060', postcodes);
    assert.equal(rz.prefix, '35');
    assert.equal(rz.precision, 'prefix-2');
    assert.match(rz.region, /Rzeszów/);
    assert.ok(haversineKm(rz, RZE) < 10);
    assert.ok(haversineKm(lookupPostcode('00001', postcodes), WAW) < 10);
    assert.ok(haversineKm(lookupPostcode('31 564', postcodes), KRK) < 10);
  });

  test('wszystkie prefiksy 00–99 poza 79 istnieją', () => {
    for (let i = 0; i < 100; i++) {
      const p = String(i).padStart(2, '0');
      const hit = lookupPostcode(`${p}-100`, postcodes);
      if (p === '79') assert.equal(hit, null);
      else assert.ok(hit, `brak prefiksu ${p}`);
    }
  });

  test('nieistniejący prefiks lub błędny kod → null', () => {
    assert.equal(lookupPostcode('79-123', postcodes), null);
    assert.equal(lookupPostcode('xx', postcodes), null);
    assert.equal(lookupPostcode('35-060', null), null);
  });

  test('przyjmuje też samą mapę prefiksów', () => {
    const hit = lookupPostcode('35060', { 35: { region: 'Test', lat: 50, lng: 22 } });
    assert.deepEqual({ lat: hit.lat, lng: hit.lng, region: hit.region }, { lat: 50, lng: 22, region: 'Test' });
  });
});

describe('haversineKm', () => {
  test('Warszawa–Kraków ≈ 252 km', () => {
    const d = haversineKm(WAW, KRK);
    assert.ok(d > 245 && d < 260, String(d));
  });
  test('symetryczna, zero dla tego samego punktu', () => {
    assert.equal(haversineKm(WAW, WAW), 0);
    assert.ok(Math.abs(haversineKm(WAW, RZE) - haversineKm(RZE, WAW)) < 1e-9);
  });
});

describe('nearestResellers', () => {
  const shops = [
    { id: 'krk', name: 'Kraków', lat: 50.06, lng: 19.94, collections: ['olmo', 'talve'] },
    { id: 'waw', name: 'Warszawa', lat: 52.23, lng: 21.01, collections: ['olmo'] },
    { id: 'rze', name: 'Rzeszów', lat: 50.04, lng: 22.0, collections: ['nokta'] },
    { id: 'tar', name: 'Tarnów', lat: 50.01, lng: 20.99, collections: ['OLMO'] },
    { id: 'bad', name: 'Bez współrzędnych', collections: ['olmo'] },
  ];

  test('sortuje od najbliższego i dodaje distanceKm', () => {
    const r = nearestResellers(shops, KRK, { limit: 10 });
    assert.deepEqual(r.map(s => s.id), ['krk', 'tar', 'rze', 'waw']);
    for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].distanceKm <= r[i].distanceKm);
    assert.equal(typeof r[0].distanceKm, 'number');
    assert.equal(shops[0].distanceKm, undefined, 'nie modyfikuje wejścia');
  });

  test('filtr kolekcji (bez względu na wielkość liter)', () => {
    const r = nearestResellers(shops, RZE, { collection: 'olmo', limit: 10 });
    assert.deepEqual(r.map(s => s.id), ['tar', 'krk', 'waw']);
    assert.equal(nearestResellers(shops, RZE, { collection: 'nokta' })[0].id, 'rze');
    assert.deepEqual(nearestResellers(shops, RZE, { collection: 'solma' }), []);
  });

  test('limit i maxKm', () => {
    assert.equal(nearestResellers(shops, KRK, { limit: 2 }).length, 2);
    assert.deepEqual(nearestResellers(shops, KRK, { maxKm: 100 }).map(s => s.id), ['krk', 'tar']);
    assert.equal(nearestResellers(shops, KRK).length, 4); // domyślny limit 5
  });

  test('błędny punkt → pusta lista', () => {
    assert.deepEqual(nearestResellers(shops, null), []);
    assert.deepEqual(nearestResellers(shops, { lat: NaN, lng: 1 }), []);
    assert.deepEqual(nearestResellers(null, KRK), []);
  });

  test('prawdziwe dane: kod z Krakowa → najbliższy sklep do 15 km, każdy z wybraną kolekcją', () => {
    const point = lookupPostcode('30-001', postcodes);
    const all = nearestResellers(resellers, point, { limit: 3 });
    assert.ok(all[0].distanceKm < 15, all[0].city);
    for (const slug of ['dante', 'aris', 'remi']) {
      const list = nearestResellers(resellers, point, { collection: slug, limit: 5 });
      assert.ok(list.length > 0, slug);
      assert.ok(list.every(s => s.collections.includes(slug)), slug);
    }
  });

  test('prawdziwe dane: kod z Podkarpacia → sklepy w promieniu 50 km', () => {
    const point = lookupPostcode('36-130', postcodes); // okolice Rzeszowa
    const near = nearestResellers(resellers, point, { maxKm: 50, limit: 20 });
    assert.ok(near.length >= 3);
    assert.ok(near.every(s => s.distanceKm <= 50));
  });
});

// --- dokładne kody pocztowe (src/data/kody-pocztowe.json, GeoNames): wynik zależy od całego kodu, nie od okręgu ---
describe('lookupPostcodeExact', () => {
  const kody = load('kody-pocztowe');
  const shard = prefix => ({ kody: Object.fromEntries(Object.entries(kody.codes).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(2), v])) });
  const { lookupPostcodeExact } = locatorExact;

  test('baza: ponad 20 tys. kodów w Polsce, każdy z położeniem i miejscowością', () => {
    assert.ok(kody.count > 20000);
    for (const [k, v] of Object.entries(kody.codes).slice(0, 500)) {
      assert.match(k, /^\d{5}$/);
      assert.ok(v[0] > 48.9 && v[0] < 55.1 && v[1] > 13.9 && v[1] < 24.3, k);
      assert.ok(v[2]);
    }
  });

  test('różne kody z okręgu 36 dają różne miejsca (dawniej wszystkie: środek okręgu)', () => {
    const a = lookupPostcodeExact('36-130', shard('36'));
    const b = lookupPostcodeExact('36-042', shard('36'));
    assert.equal(a.precision, 'code');
    assert.ok(haversineKm(a, b) > 20, `${haversineKm(a, b)} km`);
    const czudec = lookupPostcodeExact('38-120', shard('38'));
    assert.equal(czudec.place, 'Czudec');
  });

  test('kod spoza bazy: najbliższy kod z tymi samymi trzema cyframi, potem null', () => {
    const s = shard('36');
    const missing = ['36-130', '36-131', '36-139', '36-100'].find(c => !s.kody[c.slice(3)]) ?? '36-139';
    const hit = lookupPostcodeExact(missing, s);
    if (!s.kody[missing.slice(3)]) assert.equal(hit.precision, 'prefix-3');
    assert.equal(lookupPostcodeExact('36-130', { kody: {} }), null);
    assert.equal(lookupPostcodeExact('zły kod', s), null);
    assert.equal(lookupPostcodeExact('36-130', null), null);
  });

  test('najbliższe salony liczone od miejscowości z kodu', () => {
    const p = lookupPostcodeExact('37-200', shard('37'));
    const near = nearestResellers(resellers, p, { limit: 3 });
    assert.ok(near[0].distanceKm < 15, `${near[0].name}: ${near[0].distanceKm} km`);
  });

  test('kod miasta jest podpisany miastem, a nie wsią spod tego samego kodu', () => {
    for (const x of ['62-500 Konin', '64-100 Leszno', '27-400 Ostrowiec Świętokrzyski', '96-300 Żyrardów', '22-600 Tomaszów Lubelski', '36-130 Raniżów', '05-400 Otwock',
      '05-500 Piaseczno', '82-200 Malbork', '64-980 Trzcianka', '58-260 Bielawa', '43-460 Wisła', '37-420 Rudnik nad Sanem', '13-100 Nidzica', '63-648 Słupia pod Kępnem']) {
      assert.equal(lookupPostcodeExact(x.slice(0, 6), shard(x.slice(0, 2)))?.place, x.slice(7), x);
    }
  });
});

test('lookupCity na prawdziwych danych: miasto trafia w swoje miejsce, a nie we wieś o tej samej nazwie', async () => {
  registerHooks({ load: (url, ctx, next) => next(url, url.endsWith('.json') ? { ...ctx, importAttributes: { type: 'json' } } : ctx) }); // places.ts czyta JSON jak Vite
  const { places } = await import('../../src/lib/places.ts');
  const miejsca = places.map(p => ({ ...p, codes: p.town ? p.codes : undefined })); // jak /data/miasta.json
  const miasta = `Warszawa 52.23 21.01, Kraków 50.06 19.94, Wrocław 51.11 17.04, Łódź 51.76 19.46, Poznań 52.41 16.94, Gdańsk 54.35 18.65, Szczecin 53.42 14.55, Bydgoszcz 53.12 18,
    Toruń 53.02 18.62, Lublin 51.25 22.57, Białystok 53.13 23.17, Katowice 50.26 19.02, Kielce 50.87 20.63, Rzeszów 50.04 22, Olsztyn 53.78 20.49, Opole 50.67 17.93,
    Zielona Góra 51.94 15.5, Gorzów Wielkopolski 52.73 15.24, Piaseczno 52.08 21.03, Otwock 52.11 21.27, Wieliczka 49.98 20.06, Malbork 54.04 19.03, Konin 52.23 18.25, Leszno 51.84 16.58,
    Wisła 49.65 18.86, Bielawa 50.69 16.62, Trzcianka 53.04 16.46, Gubin 51.95 14.73, Brzozów 49.69 22.02, Jędrzejów 50.64 20.3, Pisz 53.63 21.81, Strzyżów 49.87 21.79, Olesno 50.88 18.42,
    Gostyń 51.88 17.01, Łęczyca 52.06 19.2, Oborniki 52.65 16.81, Józefów 52.13 21.23, Mińsk Mazowiecki 52.18 21.57, Świdnik 51.22 22.7, Oleśnica 51.21 17.39, Oława 50.94 17.3,
    Nowa Sól 51.8 15.71, Giżycko 54.04 21.77, Mrągowo 53.88 21.3, Andrychów 49.86 19.34, Śrem 52.09 17.02, Słubice 52.35 14.57, Kalisz 51.76 18.09, Dębica 50.05 21.41, Sieradz 51.6 18.73,
    Jelenia Góra 50.9 15.74, Stalowa Wola 50.57 22.07, Żyrardów 52.06 20.45, Tomaszów Lubelski 50.45 23.42, Ostrowiec Świętokrzyski 50.94 21.39, Mława 53.11 20.38, Sandomierz 50.68 21.75,
    Tarnobrzeg 50.57 21.68, Kutno 52.23 19.35, Mogilno 52.66 17.95, Nakło nad Notecią 53.14 17.6, Kudowa-Zdrój 50.44 16.24, Wałbrzych 50.77 16.27, Siedlce 52.16 22.29, Nowy Sącz 49.62 20.7,
    Góra 51.67 16.54, Terespol 52.08 23.62, Mikołajki 53.8 21.57, Ożarów 50.89 21.67, Sędziszów 50.57 20.06, Nowogród 53.23 21.88, Radków 50.5 16.4, Pniewy 52.51 16.26, Kępice 54.24 16.89,
    Ciężkowice 49.79 20.97, Komorniki 52.34 16.81, Nidzica 53.36 20.43, Gołdap 54.31 22.3, Sejny 54.11 23.35, Łosice 52.21 22.72, Radzymin 52.42 21.18, Międzychód 52.6 15.89, Raszyn 52.15 20.92`;
  const zle = miasta.split(',').flatMap(x => {
    const [, city, lat, lng] = /^\s*(.+?) ([\d.]+) ([\d.]+)$/.exec(x);
    const hit = locatorExact.lookupCity(city, resellers, miejsca), km = hit ? haversineKm(hit, { lat: +lat, lng: +lng }) : Infinity;
    return hit?.city === city && km < 8 ? [] : [`${city}: ${hit?.city ?? 'nieznane'} ${km.toFixed(0)} km`];
  });
  assert.deepEqual(zle, []);
});

test('lookupCity: miasto bez względu na wielkość liter i polskie znaki, nieznane i wieloznaczne → null', () => {
  const { lookupCity } = locatorExact;
  for (const q of ['Rzeszów', 'rzeszow', ' RZESZÓW ']) assert.equal(lookupCity(q, resellers)?.city, 'Rzeszów', q);
  assert.ok(haversineKm(lookupCity('warszawa', resellers), WAW) < 15);
  for (const q of ['', 'K', 'Atlantyda', '35-060']) assert.equal(lookupCity(q, resellers), null, q);
  const two = [{ city: 'Nowy Sącz', lat: 1, lng: 1 }, { city: 'Nowy Targ', lat: 2, lng: 2 }];
  assert.equal(lookupCity('nowy', two), null);
  assert.equal(lookupCity('nowy t', two)?.city, 'Nowy Targ');
});

test('lookupCity z miejscowościami: większe miasto przed początkiem nazwy, środek miasta zamiast salonu', () => {
  const { lookupCity } = locatorExact;
  const at = (city, lat, lng, codes) => ({ city, lat, lng, codes });
  const salony = [at('Opole Lubelskie', 51.147, 21.969), at('Gorzów Wielkopolski', 52.73, 15.24), at('Gostynin', 52.429, 19.462), at('Toruń', 53.03, 18.7),
    at('Jarocin', 51.972, 17.501), at('Ostrów Mazowiecka', 52.803, 21.895), at('Rzeszów', 50.04, 22)];
  const miejsca = [at('Opole', 50.667, 17.945, 242), at('Gorzów', 50.03, 19.2), at('Gorzów Wielkopolski', 52.737, 15.229, 90), at('Gorzów Śląski', 51.03, 18.42, 1),
    at('Toruń', 53.012, 18.6, 80), at('Jarocin', 50.56, 22.32, 1), at('Ostrów', 50.1, 21.5), at('Ostrów Wielkopolski', 51.65, 17.81, 4), at('Gdańsk', 54.35, 18.65, 300), at('Warszawa', 52.23, 21.01, 900)];
  const miasto = q => lookupCity(q, salony, miejsca)?.city ?? null;
  assert.equal(miasto('Opole'), 'Opole');
  for (const q of ['Gorzów', 'Gorzów Wlkp.', 'gorzow wlk']) assert.equal(miasto(q), 'Gorzów Wielkopolski', q); // nie wieś i nie Gorzów Śląski
  assert.equal(miasto('Gostyń'), null); // nieznane miasto to nie początek Gostynina
  assert.equal(miasto('Ostrów'), null); // Mazowiecka czy Wielkopolski: trzeba podać kod
  for (const q of ['Rzeszów, podkarpackie', 'Rzeszów (podkarpackie)', '35060 Rzeszów']) assert.equal(miasto(q), 'Rzeszów', q);
  for (const q of ['Danzig', 'danzig, Polen']) assert.equal(miasto(q), 'Gdańsk', q);
  for (const q of ['Warschau', 'Warsaw', 'Varsovia']) assert.equal(miasto(q), 'Warszawa', q);
  for (const q of ['10115 Berlin', 'constructor']) assert.equal(miasto(q), null, q);
  assert.deepEqual(lookupCity('Toruń', salony, miejsca), { lat: 53.012, lng: 18.6, city: 'Toruń' }); // nie 0 km od jedynego salonu
  assert.deepEqual(lookupCity('Jarocin', salony, miejsca), { lat: 51.972, lng: 17.501, city: 'Jarocin' }); // daleka wieś o tej samej nazwie
});

test('postcodeIn: kod z tekstu, także z miastem; w obcej wersji strony pięć cyfr to nie polski kod', () => {
  const { postcodeIn } = locatorExact;
  for (const q of ['35-060', '35060', '35 060', '35-060 Rzeszów', '35 060 Rzeszów', ' 35–060, Rzeszów']) assert.equal(postcodeIn(q), '35-060', q);
  for (const q of ['Rzeszów', '10115 Berlin', '350600', '35-0600', '160 200', 'łóżko 90 200', 'szafa 80-120', '']) assert.equal(postcodeIn(q), null, q);
  assert.equal(postcodeIn('10115', true), null);
  assert.equal(postcodeIn('35-060', true), '35-060');
});

test('linksToCollection: nazwa kolekcji jako osobne słowo albo symbol mebla', () => {
  const { linksToCollection } = locatorExact;
  const yes = (...a) => assert.equal(linksToCollection(...a), true, a[0]), no = (...a) => assert.equal(linksToCollection(...a), false, a[0]);
  yes('https://www.meble-jaroslaw.pl/kolekcje/aris/97-aris-as-4', 'aris');
  yes('https://centrummeblowe.pl/kolekcje/g-te', 'g-te');
  yes('https://szczawnicka.pl/szafki-nocne/szafka-nocna-kb11-liveo', 'kubo', ['KB02', 'KB11']);
  yes('https://meble-do.pl/asto-an-03-komoda-3d-1s-liveo.html', 'aston', ['AN03']);
  no('https://www.burzynscymeble.pl/YORK-Y08-szafa-z-lustrem-p5506', 'aris', ['AS08']);
  no('https://ajron.pl/kategoria/producenci/bogfran/', 'ate', ['AT01']);
  no('https://milton.example.pl/komody/', 'milton', ['ML01']); // sama nazwa domeny
  no('https://sklep.pl/oferta/01/', 'fly', ['01']);
});
