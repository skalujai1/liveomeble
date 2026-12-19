// Testy generatora aranżacji na prawdziwych modelach (ręcznie w CI: .github/workflows/wizualizacje-test.yml, pole
// „generator”). Ten sam kod Workera co na produkcji (worker.fetch z kluczem OpenRouter z sekretów i zmiennymi
// z wrangler.toml). Klucz generatora powstaje na czas testu: w env podmieniamy tylko jego SHA-256, więc prawdziwy klucz
// nie jest potrzebny. Packshoty jak ze strony: WEBP do 1000 px (katalog ze skaluj.ai, FLY z repo).
// MODELE: modele po przecinku, każdy przypadek każdym modelem (bez nich pierwszy z GENERATOR_MODEL). Obrazy do podglądu
// w logu jako linie @@IMG (base64), pełne pliki w katalogu wyjściowym (artefakt).
//   node --import ./test/register.mjs test/generator-cases.mjs <katalog wyjściowy> [id przypadków po przecinku]

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import worker from '../worker.js';

const [out = 'wyniki-generatora', only = ''] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const SITE = 'https://skaluj.ai';
const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
const vars = Object.fromEntries([...toml.matchAll(/^([A-Z_]+)\s*=\s*"([^"]*)"/gm)].map(m => [m[1], m[2]]));
const env = { ...vars, OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || '' };
if (!env.OPENROUTER_API_KEY) { console.error('Brak OPENROUTER_API_KEY'); process.exit(2); }
const KEY = `ci-generator-${Date.now()}`;
env.GENERATOR_SHA256 = createHash('sha256').update(KEY).digest('hex');
const models = (process.env.MODELE || String(env.GENERATOR_MODEL).split(',')[0]).split(',').map(s => s.trim()).filter(Boolean);

const FLY = n => new URL(`../../../public/media/generator/fly/fly-${n}-1000.webp`, import.meta.url);
const CASES = [
  // 19.12 wieczorem: w sypialni komoda stała skośnie, dołożone łóżko i szafa wyglądały jak meble Liveo, a witryna wyszła szersza
  {
    id: 'dante-sypialnia-boho', room: 'sypialnia', style: 'boho', light: 'zlota', aspect: '4:5',
    items: [
      { name: 'Szafa DANTE DT17', type: 'szafa', dims: 'szer. 185 × wys. 207 × gł. 56,5 cm', color: 'Dąb cremona torro / antracyt mat', img: '/katalog/4a32594a61-dt17_az_a-1000.webp' },
      { name: 'Komoda DANTE DT06', type: 'komoda', dims: 'szer. 164,5 × wys. 88 × gł. 40 cm', color: 'Dąb cremona torro / antracyt mat', img: '/katalog/5cd33cb440-dt06_az_a-1000.webp' },
      { name: 'Witryna wysoka DANTE DT14', type: 'witryna', dims: 'szer. 93 × wys. 197 × gł. 40 cm', color: 'Dąb cremona torro / antracyt mat', img: '/katalog/09b659cdf6-dt14_az_a-1000.webp' },
    ],
  },
  {
    id: 'dante-salon-japandi', room: 'salon', style: 'japandi', light: 'dzien', aspect: '4:5',
    items: [
      { name: 'Szafka RTV DANTE DT01', type: 'rtv', dims: 'szer. 164,5 × wys. 61 × gł. 40 cm', color: 'antracyt mat', img: '/katalog/c89ab3c81b-dt01_az_a-1000.webp' },
      { name: 'Witryna wysoka DANTE DT14', type: 'witryna', dims: 'szer. 93 × wys. 197 × gł. 40 cm', color: 'antracyt mat', img: '/katalog/09b659cdf6-dt14_az_a-1000.webp' },
      { name: 'Komoda DANTE DT03', type: 'komoda', dims: 'szer. 108,5 × wys. 88 × gł. 40 cm', color: 'antracyt mat', img: '/katalog/51d66208e0-dt03_az_a-1000.webp' },
    ],
  },
  {
    id: 'fly-salon-skandynawski', room: 'salon', style: 'skandynawski', light: 'zlota', aspect: '1:1',
    items: [
      { name: 'Szafka RTV FLY 01', type: 'rtv', color: 'dąb Mavuella', file: FLY('01') },
      { name: 'Witryna FLY 07', type: 'witryna', color: 'dąb Mavuella', file: FLY('07') },
      { name: 'Komoda FLY 02', type: 'komoda', color: 'dąb Mavuella', file: FLY('02') },
    ],
  },
  {
    id: 'milton-salon-wieczor', room: 'salon', style: 'nowoczesny', light: 'wieczor', aspect: '9:16',
    items: [
      { name: 'Szafka RTV MILTON ML01', type: 'rtv', dims: 'szer. 163,5 × wys. 58,5 × gł. 40,5 cm', color: 'antracyt', img: '/katalog/7d453df0e7-ml01_antracyt_a-1000.webp' },
      { name: 'Witryna MILTON ML05', type: 'witryna', dims: 'szer. 54,5 × wys. 193,5 × gł. 40,5 cm', color: 'antracyt', img: '/katalog/f62dadbe4a-ml05_antracyt_a-775.webp' },
    ],
  },
  // Stoły prosto do ścian: packshoty stołu i ławy są zdjęte pod kątem (19.12 model wkleił stół ST10 skośnie)
  {
    id: 'milton-sypialnia-stol', room: 'sypialnia', style: 'minimalistyczny', light: 'dzien', aspect: '16:9',
    items: [
      { name: 'Komoda MILTON ML03', type: 'komoda', dims: 'szer. 163,5 × wys. 88 × gł. 40,5 cm', color: 'Dąb cremona torro / biały mat', img: '/katalog/5afe3e19db-ml03_bialy_a-1000.webp' },
      { name: 'Stół MILTON ST10', type: 'stol', dims: 'szer. 160 × wys. 76 × gł. 90 cm', color: 'Dąb cremona torro', img: '/katalog/5a92ca71b6-st10_torro_a-1000.webp' },
      { name: 'Szafka MILTON ML07', type: 'szafka', dims: 'szer. 54,5 × wys. 193,5 × gł. 40,5 cm', color: 'Dąb cremona torro / biały mat', img: '/katalog/4b266b1990-ml07_bialy_a-775.webp' },
      { name: 'Witryna MILTON ML05', type: 'witryna', dims: 'szer. 54,5 × wys. 193,5 × gł. 40,5 cm', color: 'Dąb cremona torro / biały mat', img: '/katalog/994c453207-ml05_bialy_a-775.webp' },
    ],
  },
  {
    id: 'milton-salon-lawa', room: 'salon', style: 'skandynawski', light: 'dzien', aspect: '4:5',
    items: [
      { name: 'Szafka RTV MILTON ML01', type: 'rtv', dims: 'szer. 163,5 × wys. 58,5 × gł. 40,5 cm', color: 'Dąb cremona torro / biały mat', img: '/katalog/2295a91c3e-ml01_bialy_a-1000.webp' },
      { name: 'Ława MILTON LA11', type: 'lawa', dims: 'szer. 101,5 × wys. 48 × gł. 67,5 cm', color: 'Dąb cremona torro', img: '/katalog/6683d992ab-la11_torro_a-1000.webp' },
    ],
  },
  {
    // zgłoszenia 19.12: ściana z meblami „krzywa” (inna perspektywa niż fronty), meble zbite w jeden rząd
    id: 'fly-sypialnia-16x9', room: 'sypialnia', style: 'skandynawski', light: 'dzien', aspect: '16:9',
    items: [
      { name: 'Szafa FLY 11', type: 'szafa', color: 'dąb Mavuella', file: FLY('11') },
      { name: 'Komoda FLY 02', type: 'komoda', color: 'dąb Mavuella', file: FLY('02') },
      { name: 'Szafka wysoka FLY 09', type: 'szafka', color: 'dąb Mavuella', file: FLY('09') },
      { name: 'Komoda z półkami FLY 04', type: 'komoda', color: 'dąb Mavuella', file: FLY('04') },
    ],
  },
  {
    // zgłoszenie 19.12: wieczorem meble jak z plastiku i świecące paski pod nimi
    id: 'fly-loft-wieczor', room: 'salon', style: 'loft', light: 'wieczor', aspect: '16:9',
    items: [
      { name: 'Szafa FLY 11', type: 'szafa', color: 'dąb Mavuella', file: FLY('11') },
      { name: 'Szafka wysoka FLY 09', type: 'szafka', color: 'dąb Mavuella', file: FLY('09') },
      { name: 'Komoda z półkami FLY 04', type: 'komoda', color: 'dąb Mavuella', file: FLY('04') },
      { name: 'Komoda mała FLY 05', type: 'komoda', color: 'dąb Mavuella', file: FLY('05') },
    ],
  },
];
const ids = only.split(',').map(s => s.trim()).filter(Boolean);
const cases = CASES.filter(c => !ids.length || ids.includes(c.id));

const get = async url => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};
/** Packshot jak w przeglądarce: WEBP, dłuższy bok do 1000 px. */
async function packshot(it) {
  const src = it.file ? readFileSync(it.file) : await get(`${SITE}/liveomeble${it.img}`);
  const buf = await sharp(src).resize({ width: 1000, height: 1000, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  return `data:image/webp;base64,${buf.toString('base64')}`;
}
let ip = 0; // osobny adres na zapytanie: limit na IP Workera nie blokuje serii testów
const call = (path, body, e) => worker.fetch(new Request(`https://w.test${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: SITE, 'CF-Connecting-IP': `10.30.0.${++ip}` },
  body: JSON.stringify(body),
}), e, { waitUntil() {} });

async function toLog(id, buf) {
  const small = await sharp(buf).resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 74 }).toBuffer();
  const b64 = small.toString('base64');
  const parts = b64.match(/.{1,60000}/g);
  parts.forEach((p, i) => console.log(`@@IMG ${id} ${i + 1}/${parts.length} ${p}`));
}

const summary = [];
for (const c of cases) {
  const items = [];
  for (const it of c.items) items.push({ image: await packshot(it), name: it.name, type: it.type, ...(it.dims ? { dims: it.dims } : {}), color: it.color });
  for (const model of models) {
    const id = `${c.id}--${model.split('/').pop()}`;
    const e = { ...env, GENERATOR_MODEL: model };
    const started = Date.now();
    const res = await call('/generator', { key: KEY, items, room: c.room, style: c.style, light: c.light, aspect: c.aspect, quality: 'high', note: '' }, e);
    const data = await res.json().catch(() => ({}));
    const seconds = Math.round((Date.now() - started) / 100) / 10;
    if (!res.ok || typeof data.image !== 'string') {
      console.log(`\n=== ${id}\nHTTP ${res.status} · ${seconds} s · błąd ${data.error || '-'} ${data.detail || data.message || ''}`);
      summary.push({ id, model, http: res.status, blad: data.error || null });
      continue;
    }
    const image = Buffer.from(data.image.split(',')[1], 'base64');
    const meta = await sharp(image).metadata();
    writeFileSync(`${out}/${id}.${meta.format === 'png' ? 'png' : 'jpg'}`, image);
    console.log(`\n=== ${id}\nHTTP 200 · ${seconds} s · odpowiedział ${data.model}${data.model !== model ? ' (ZAPASOWY)' : ''} · ${meta.format} ${meta.width}x${meta.height} · ${Math.round(image.length / 1024)} KB`);
    await toLog(id, image);
    summary.push({ id, model: data.model, zapasowy: data.model !== model, sekundy: seconds, format: meta.format, rozmiar: `${meta.width}x${meta.height}`, kb: Math.round(image.length / 1024) });
  }
}
writeFileSync(`${out}/podsumowanie.json`, JSON.stringify(summary, null, 2));
console.log(`\n${JSON.stringify(summary)}`);
