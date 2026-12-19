// Testy wizualizacji na meblach Liveo (ręcznie w CI: .github/workflows/wizualizacje-test.yml). Ten sam kod Workera co
// na produkcji (worker.fetch z prawdziwym kluczem OpenRouter i zmiennymi z wrangler.toml), te same zdjęcie, kopia
// z kółkami i packshoty, które wysyła doradca (zdjęcia pobierane ze skaluj.ai). Dla każdego przypadku z
// visual-cases.json: obraz, model, czas, kropki i ich odległość od kółek. Obrazy trafiają do katalogu wyjściowego,
// a pomniejszone także do logu jako base64 w liniach „@@IMG”, bo artefaktów nie da się pobrać z każdego środowiska.
//   node --import ./test/register.mjs test/visual-cases.mjs <katalog wyjściowy> [id przypadków po przecinku]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import worker from '../worker.js';

const [out = 'wyniki-wizualizacji', only = ''] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const SITE = 'https://skaluj.ai';
const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
const vars = Object.fromEntries([...toml.matchAll(/^([A-Z_]+)\s*=\s*"([^"]*)"/gm)].map(m => [m[1], m[2]]));
const env = { ...vars, OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || '' };
if (!env.OPENROUTER_API_KEY) { console.error('Brak OPENROUTER_API_KEY'); process.exit(2); }
const ids = only.split(',').map(s => s.trim()).filter(Boolean);
const cases = JSON.parse(readFileSync(new URL('./visual-cases.json', import.meta.url), 'utf8')).filter(c => !ids.length || ids.includes(c.id));

const get = async url => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};
const dataUrl = (buf, type) => `data:${type};base64,${buf.toString('base64')}`;
/** Zdjęcie pokoju jak w przeglądarce (advisor.ts): dłuższy bok najwyżej 1024 px, JPEG 0,82. */
async function roomPhoto(url) {
  const img = sharp(await get(url)).rotate();
  const m = await img.metadata();
  const k = Math.min(1, 1024 / Math.max(m.width, m.height));
  return img.resize(Math.round(m.width * k), Math.round(m.height * k)).jpeg({ quality: 82 }).toBuffer({ resolveWithObject: true });
}
/** Kopia zdjęcia z ponumerowanymi kółkami, jak guideImage w advisor.ts. */
function guideImage(room, w, h, places) {
  const r = Math.max(14, Math.round(Math.min(w, h) * 0.045)), sw = Math.max(3, r * 0.18);
  const circles = places.map((at, i) => {
    if (!at) return '';
    const x = (at.x / 100) * w, y = (at.y / 100) * h;
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="#e0263a" stroke="#fff" stroke-width="${sw}"/>`
      + `<text x="${x}" y="${y + r * 0.05}" font-family="sans-serif" font-weight="bold" font-size="${Math.round(r * 1.15)}" fill="#fff" text-anchor="middle" dominant-baseline="central">${i + 1}</text>`;
  }).join('');
  return sharp(room).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${circles}</svg>`) }]).jpeg({ quality: 85 }).toBuffer();
}
let ip = 0; // osobny adres na zapytanie: limit na IP Workera nie blokuje serii testów
const call = (path, body) => worker.fetch(new Request(`https://w.test${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: SITE, 'CF-Connecting-IP': `10.20.0.${++ip}` },
  body: JSON.stringify(body),
}), env, { waitUntil() {} });
/** Obraz do logu: pomniejszony JPEG w liniach po 4000 znaków base64. */
async function toLog(id, buf) {
  const small = await sharp(buf).resize({ width: 900, withoutEnlargement: true }).jpeg({ quality: 74 }).toBuffer();
  const b64 = small.toString('base64');
  const parts = Math.ceil(b64.length / 4000);
  for (let i = 0; i < parts; i++) console.log(`@@IMG ${id} ${i + 1}/${parts} ${b64.slice(i * 4000, (i + 1) * 4000)}`);
}

const results = [];
let failed = false;
for (const c of cases) {
  console.log(`\n=== ${c.id}: ${c.opis}`);
  const { data: room, info } = await roomPhoto(SITE + c.room);
  const places = c.items.map(it => it.place || null);
  const items = await Promise.all(c.items.map(async it => ({
    image: dataUrl(await get(`${SITE}/liveomeble${it.img}`), 'image/webp'),
    name: it.name, dims: it.dims, ...(it.place ? { place: it.place } : {}),
  })));
  const body = { room: dataUrl(room, 'image/jpeg'), items, aspect: c.aspect, consent: true, profile: 'quality' };
  writeFileSync(`${out}/${c.id}-pokoj.jpg`, room);
  if (places.some(Boolean)) {
    const g = await guideImage(room, info.width, info.height, places);
    writeFileSync(`${out}/${c.id}-kolka.jpg`, g);
    body.guide = dataUrl(g, 'image/jpeg');
  }
  const started = Date.now();
  const res = await call('/wizualizacja', body);
  const data = await res.json().catch(() => ({}));
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  console.log(`HTTP ${res.status} · ${seconds} s · model ${data.model || '-'}${data.error ? ` · błąd ${data.error} ${data.detail || ''}` : ''}`);
  if (!res.ok || typeof data.image !== 'string') { failed = true; results.push({ id: c.id, http: res.status, blad: data.error, detail: data.detail }); continue; }
  const image = Buffer.from(data.image.split(',')[1], 'base64');
  const meta = await sharp(image).metadata();
  writeFileSync(`${out}/${c.id}-wynik.jpg`, image);
  // kropki tak jak na stronie
  const k = await call('/wizualizacja/kropki', { image: data.image, names: c.items.map(it => it.name), consent: true });
  const kd = await k.json().catch(() => ({}));
  const spots = kd.spots || [];
  if (!spots.length) console.log(`kropki: brak (HTTP ${k.status}, ${kd.detail || kd.error || 'bez powodu'})`);
  const report = c.items.map((it, i) => {
    const sp = spots.find(s => s.n === i + 1);
    const dist = sp && it.place ? Math.round(Math.hypot(sp.x - it.place.x, sp.y - it.place.y)) : null;
    console.log(`${i + 1}. ${it.name}: ${it.place ? `kółko ${it.place.x},${it.place.y}` : 'bez kółka'} · ${sp ? `kropka ${sp.x},${sp.y}${dist != null ? ` · odległość ${dist}` : ''}` : 'kropki brak'}`);
    return { n: i + 1, mebel: it.name, kolko: it.place || null, kropka: sp ? { x: sp.x, y: sp.y } : null, odleglosc: dist };
  });
  results.push({ id: c.id, http: res.status, sekundy: seconds, model: data.model, rozmiar: `${meta.width}x${meta.height}`, meble: report });
  await toLog(c.id, image);
}
writeFileSync(`${out}/wyniki.json`, JSON.stringify(results, null, 1));
console.log(`\n${JSON.stringify(results)}`);
if (failed) process.exit(1);
