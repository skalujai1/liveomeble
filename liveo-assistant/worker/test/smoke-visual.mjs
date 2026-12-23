// Prawdziwa wizualizacja po wdrożeniu Workera (CI, deploy-doradca.yml): zdjęcie jadalni MATI, ta sama kopia z dwoma
// ponumerowanymi kółkami, co robi doradca, i dwa meble z miejscami (ława z przodu po lewej, komoda z przodu po prawej).
// Zapytanie jak doradca Liveo w kopii na skaluj.ai (profil jakości). Zapisuje obraz i raport do katalogu wyjściowego:
// model, czas i odległość każdego mebla od jego kółka (w punktach procentowych, według tego samego lokalizatora kropek
// co na stronie), do tego odczyt kamery z tego samego zdjęcia. Kod 1, gdy Worker nie odda obrazu albo obraz zrobił model zapasowy.
//   node test/smoke-visual.mjs <adres …/wizualizacja> <katalog wyjściowy>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [url, out = 'wynik-wizualizacji'] = process.argv.slice(2);
if (!url) { console.error('Podaj adres …/wizualizacja'); process.exit(2); }
mkdirSync(out, { recursive: true });
const file = (name, type) => `data:${type};base64,${readFileSync(new URL(`./fixtures/${name}`, import.meta.url)).toString('base64')}`;
const headers = { 'Content-Type': 'application/json', Origin: 'https://skaluj.ai' };
const items = [
  { image: file('lawa.webp', 'image/webp'), name: 'Ława REMI LA07', dims: 'szer. 101,5 × wys. 46,5 × gł. 67,5 cm', place: { x: 16, y: 84 } },
  { image: file('komoda.webp', 'image/webp'), name: 'Komoda DANTE DT03', dims: 'szer. 108,5 × wys. 88 × gł. 40 cm', place: { x: 88, y: 86 } },
];

// Cloudflare rozsyła nową wersję Workera kilka do kilkudziesięciu sekund: czekamy, aż /health poda model z wrangler.toml
// (pierwszy test 18.12 trafił w starą wersję i dostał FLUX).
const sleep = ms => new Promise(r => setTimeout(r, ms));
const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
const want = { image: /^IMAGE_MODEL\s*=\s*"([^"]+)"/m.exec(toml)?.[1], locate: /^LOCATE_MODEL\s*=\s*"([^"]+)"/m.exec(toml)?.[1] };
const health = url.replace(/\/wizualizacja\/?$/, '/health');
for (let i = 0; ; i++) {
  const h = await fetch(health).then(r => r.json()).catch(() => ({}));
  if (h.image === want.image && h.locate === want.locate) { console.log(`Worker podaje modele ${want.image} i ${want.locate}`); break; }
  if (i >= 18) { console.log(`::error::po 3 min Worker podaje ${h.image || '-'} / ${h.locate || '-'}, a nie ${want.image} / ${want.locate}`); process.exit(1); }
  await sleep(10_000);
}
await sleep(15_000); // zapas na pozostałe lokalizacje Cloudflare

let res, data, seconds;
for (let attempt = 1; attempt <= 3; attempt++) {
  const started = Date.now();
  res = await fetch(url, {
    method: 'POST', headers,
    body: JSON.stringify({ room: file('pokoj.jpg', 'image/jpeg'), guide: file('kolka.jpg', 'image/jpeg'), items, aspect: '16:9', consent: true, profile: 'quality' }),
  });
  data = await res.json().catch(() => ({}));
  seconds = Math.round((Date.now() - started) / 100) / 10;
  console.log(`próba ${attempt}: HTTP ${res.status} · ${seconds} s · model ${data.model || '-'}${data.error ? ` · błąd ${data.error} ${data.detail || ''}` : ''}`);
  if (!/flux/.test(data.model || '')) break; // FLUX = jeszcze stara wersja w tej lokalizacji
  await sleep(30_000);
}
if (!res.ok || typeof data.image !== 'string') process.exit(1);
writeFileSync(`${out}/wynik.${data.image.startsWith('data:image/png') ? 'png' : 'jpg'}`, Buffer.from(data.image.split(',')[1], 'base64'));

// kropki jak na stronie: gdzie lokalizator widzi każdy mebel i jak daleko to od kółka
const k = await fetch(`${url}/kropki`, { method: 'POST', headers, body: JSON.stringify({ image: data.image, names: items.map(i => i.name), consent: true }) });
const kd = await k.json().catch(() => ({}));
const spots = kd.spots || [];
if (!spots.length) console.log(`::warning::kropki: HTTP ${k.status}, ${kd.detail || kd.error || 'brak powodu'}`);
const report = items.map((it, i) => {
  const sp = spots.find(s => s.n === i + 1);
  return { mebel: it.name, kolko: it.place, kropka: sp ? { x: sp.x, y: sp.y } : null, odleglosc: sp ? Math.round(Math.hypot(sp.x - it.place.x, sp.y - it.place.y)) : null };
});
for (const r of report) console.log(`${r.mebel}: kółko ${r.kolko.x},${r.kolko.y} · kropka ${r.kropka ? `${r.kropka.x},${r.kropka.y} · odległość ${r.odleglosc}` : 'nie znaleziono'}`);
writeFileSync(`${out}/wynik.json`, JSON.stringify({ http: res.status, sekundy: seconds, model: data.model, kropki: report }, null, 1));
// odczyt kamery: gdy zawiedzie (np. żaden dostawca modelu nie spełnia data_collection: deny), doradca po cichu używa typowej perspektywy
const cam = await fetch(`${url}/kamera`, { method: 'POST', headers, body: JSON.stringify({ image: file('pokoj.jpg', 'image/jpeg'), consent: true }) });
const cd = await cam.json().catch(() => ({}));
console.log(cd.camera ? `kamera: ${JSON.stringify(cd.camera)}` : `::warning::kamera: HTTP ${cam.status}, ${cd.detail || cd.error || 'brak powodu'}`);
if (!/sunburst/.test(data.model || '')) { console.log('::error::obraz zrobił model zapasowy, nie Sunburst'); process.exit(1); }
