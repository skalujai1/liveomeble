// Testy wizualizacji na meblach Liveo (ręcznie w CI: .github/workflows/wizualizacje-test.yml). Ten sam kod Workera co
// na produkcji (worker.fetch z prawdziwym kluczem OpenRouter i zmiennymi z wrangler.toml), te same zdjęcie, kopia
// z kółkami albo z bryłami i packshoty, które wysyła doradca (zdjęcia pobierane ze skaluj.ai). Dla każdego przypadku
// z visual-cases.json: obraz, model, czas, kropki i ich odległość od kółek albo brył. Obrazy trafiają do katalogu
// wyjściowego, a pomniejszone także do logu jako base64 w liniach „@@IMG”, bo artefaktów nie da się pobrać z każdego
// środowiska.
//   node --import ./test/register.mjs test/visual-cases.mjs <katalog wyjściowy> [id przypadków po przecinku]
// Zmienne: MODELE = modele obrazów po przecinku do porównania, opcjonalnie z jakością po „@” (np.
// „openai/gpt-image-2.6-sunburst@high,google/gemini-nano-banana-3”); puste = IMAGE_MODEL z wrangler.toml.
// POWTORZENIA = ile razy wygenerować każdy przypadek każdym modelem (powtarzalność, domyślnie 1).
// POPRAWKI=1: po pierwszym obrazie druga generacja z poprawką z przypadku („poprawka”) na gotowym obrazie, tym samym
// modelem i tak jak pole „Popraw” na stronie (zapytanie z `fix`, prompt FIX_PROMPT Workera): jak model słucha poprawek.
// KAMERA_TYLKO=1: tylko ustawienia kamery (/wizualizacja/kamera) dla zdjęć przypadków, bez generowania obrazów.
// KAMERA_MODELE = modele z widzeniem po przecinku: przy KAMERA_TYLKO=1 porównanie modeli szacujących kamerę (przez
// /wizualizacja/kamera z CAMERA_MODEL = model) na każdym zdjęciu, z bryłami przypadku narysowanymi dla wyniku.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import worker from '../worker.js';
import { describeBox, dimsFor, elevationFor, guideSvg, snap, view } from '../../../src/lib/room-box.js';

const [out = 'wyniki-wizualizacji', only = ''] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const SITE = 'https://skaluj.ai';
const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
const vars = Object.fromEntries([...toml.matchAll(/^([A-Z_]+)\s*=\s*"([^"]*)"/gm)].map(m => [m[1], m[2]]));
const env = { ...vars, OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || '' };
if (!env.OPENROUTER_API_KEY) { console.error('Brak OPENROUTER_API_KEY'); process.exit(2); }
// „id:sylwetki” w liście przypadków: ten sam przypadek (ta sama kamera i bryły) z podglądem mebli w bryłach na wskazówce
// (guidePics, jak w studiu doradcy), np. „7-dante-zlota-godzina,7-dante-zlota-godzina:sylwetki” porównuje oba sposoby;
// „id:sylwetki-wiszace” = podgląd tylko w bryłach półek i luster (meble wiszące), pozostałe bryły bez podglądu
const PICS = { sylwetki: 'all', 'sylwetki-wiszace': 'wall' };
const WALL_PICS = ['polka', 'lustro'];
const wanted = only.split(',').map(s => s.trim()).filter(Boolean).map(s => { const [id, opt = ''] = s.split(':'); return { id, pics: PICS[opt] || '' }; });
const picsTag = mode => (mode === 'all' ? '--sylwetki' : mode === 'wall' ? '--sylwetki-wiszace' : '');
const ids = wanted.map(x => x.id);
const cases = JSON.parse(readFileSync(new URL('./visual-cases.json', import.meta.url), 'utf8')).filter(c => !ids.length || ids.includes(c.id));
const configs = (process.env.MODELE || env.IMAGE_MODEL).split(',').map(s => s.trim()).filter(Boolean).map(s => {
  const [model, quality = ''] = s.split('@');
  return { model, quality, tag: `${model.split('/').pop()}${quality ? `-${quality}` : ''}` };
});
const cameraOnly = process.env.KAMERA_TYLKO === '1';
const repeats = Math.max(1, Math.min(5, Number(process.env.POWTORZENIA) || 1));
const corrections = process.env.POPRAWKI === '1';

const get = async url => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};
const dataUrl = (buf, type) => `data:${type};base64,${buf.toString('base64')}`;
/** Zdjęcie pokoju jak w przeglądarce (advisor.ts): dłuższy bok najwyżej 1024 px, JPEG 0,82. */
/** Zdjęcie pokoju: ze strony (adres) albo z repo (ścieżka względem test/, np. ./fixtures/pokoj.jpg); dłuższy bok do 1024 px. */
async function roomPhoto(src) {
  const img = sharp(/^https?:/.test(src) ? await get(src) : readFileSync(new URL(src, import.meta.url))).rotate();
  const m = await img.metadata();
  const k = Math.min(1, 1024 / Math.max(m.width, m.height));
  return img.resize(Math.round(m.width * k), Math.round(m.height * k)).jpeg({ quality: 82 }).toBuffer({ resolveWithObject: true });
}
/** Kopia zdjęcia z ponumerowanymi kółkami (dawny sposób, strony sprzed brył). */
function circlesImage(room, w, h, places) {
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
const call = (path, body, e = env, extra = {}) => worker.fetch(new Request(`https://w.test${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: SITE, 'CF-Connecting-IP': `10.20.${Math.floor(++ip / 250)}.${ip % 250}`, ...extra },
  body: JSON.stringify(body),
}), e, { waitUntil() {} });
/** Obraz do logu: pomniejszony JPEG w liniach po 4000 znaków base64; PELNE=1 (pole „pelne_obrazy”): wyniki w pełnym rozmiarze. */
async function toLog(id, buf, full = false) {
  const small = full && process.env.PELNE === '1'
    ? await sharp(buf).jpeg({ quality: 92 }).toBuffer()
    : await sharp(buf).resize({ width: 900, withoutEnlargement: true }).jpeg({ quality: 74 }).toBuffer();
  const b64 = small.toString('base64');
  const parts = Math.ceil(b64.length / 4000);
  for (let i = 0; i < parts; i++) console.log(`@@IMG ${id} ${i + 1}/${parts} ${b64.slice(i * 4000, (i + 1) * 4000)}`);
}

/** Przygotowanie przypadku (raz dla wszystkich modeli): zdjęcie, kamera, bryły albo kółka, packshoty. */
async function prepare(c) {
  const { data: room, info } = await roomPhoto(c.room.startsWith('/') ? SITE + c.room : c.room);
  writeFileSync(`${out}/${c.id}-pokoj.jpg`, room);
  const items = await Promise.all(c.items.map(async it => ({ image: dataUrl(await get(`${SITE}/liveomeble${it.img}`), 'image/webp'), name: it.name, dims: it.dims, ...(it.finish ? { finish: it.finish } : {}) })));
  const prep = { c, room, info, items, guide: null, cam: null, camSource: '' };
  if (c.items.some(it => it.bryla)) {
    // kamera jak w doradcy: z modelu (auto) albo podana w przypadku; bez odpowiedzi typowe ustawienia
    if (c.kamera === 'auto' || cameraOnly) {
      const t = Date.now();
      const r = await call('/wizualizacja/kamera', { image: dataUrl(room, 'image/jpeg'), consent: true });
      const d = await r.json().catch(() => ({}));
      console.log(`[${c.id}] kamera z modelu (${((Date.now() - t) / 1000).toFixed(1)} s): ${JSON.stringify(d.camera)}${d.detail ? ` · ${d.detail}` : ''}${c.kameraWzor ? ` · wzór ${JSON.stringify(c.kameraWzor)}` : ''}`);
      prep.cam = d.camera || null;
      prep.camSource = d.camera ? 'model' : 'domyślna';
    }
    if (c.kamera && c.kamera !== 'auto') { prep.cam = c.kamera; prep.camSource = 'z przypadku'; }
    const V = view(info.width, info.height, prep.cam || {});
    const boxes = [];
    for (const it of c.items) {
      if (!it.bryla) { boxes.push(null); continue; }
      let b = { ax: it.bryla.ax, ay: it.bryla.ay, turn: it.bryla.turn || 0, ...dimsFor(it.type, it.dims), e: elevationFor(it.type) };
      b = snap(V, b, boxes.filter(Boolean), 15).box; // jak przy przeciąganiu: meble blisko siebie dosuwają się
      boxes.push(b);
    }
    // numery na wskazówce = kolejność mebli; w przypadkach bryłę mają wszystkie meble albo pierwsze z listy
    const svg = guideSvg(info.width, info.height, prep.cam || {}, boxes.filter(Boolean));
    prep.guide = await sharp(room).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 85 }).toBuffer();
    for (const mode of new Set(wanted.filter(x => x.id === c.id && x.pics).map(x => x.pics))) {
      // packshot w bryle (PNG do 512 px: librsvg w sharp nie zawsze czyta WEBP w data URL)
      const pics = await Promise.all(items.map(async (it, i) => (boxes[i] && (mode === 'all' || WALL_PICS.includes(c.items[i].type)) ? `data:image/png;base64,${(await sharp(Buffer.from(it.image.split(',')[1], 'base64')).resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true }).png().toBuffer()).toString('base64')}` : null)));
      const svg2 = guideSvg(info.width, info.height, prep.cam || {}, boxes.filter(Boolean), pics.filter((_, i) => boxes[i]));
      const buf = await sharp(room).composite([{ input: Buffer.from(svg2) }]).jpeg({ quality: 85 }).toBuffer();
      (prep.guidePics ||= {})[mode] = buf;
      writeFileSync(`${out}/${c.id}-bryly${picsTag(mode).slice(1)}.jpg`, buf);
      await toLog(`${c.id}-bryly${picsTag(mode).slice(1)}`, buf);
    }
    prep.items.forEach((it, i) => { if (boxes[i]) it.box = describeBox(V, boxes[i]); });
    writeFileSync(`${out}/${c.id}-bryly.jpg`, prep.guide);
    // sama kamera: otwory w ścianach (drzwi, okna) z modelu na zdjęciu, do sprawdzenia przed użyciem w doradcy
    if (cameraOnly && prep.cam?.openings?.length) {
      const W = info.width / 100, H = info.height / 100;
      const rects = prep.cam.openings.map(([x0, y0, x1, y1]) => `<rect x="${x0 * W}" y="${y0 * H}" width="${(x1 - x0) * W}" height="${(y1 - y0) * H}" fill="none" stroke="#00c2ff" stroke-width="4"/>`).join('');
      await toLog(`${c.id}-otwory`, await sharp(prep.guide).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${info.width}" height="${info.height}">${rects}</svg>`) }]).jpeg({ quality: 80 }).toBuffer());
    }
    console.log(`[${c.id}] bryły (kamera ${prep.camSource}): ${prep.items.map((it, i) => `${i + 1}. ${it.name} ${it.box ? JSON.stringify(it.box) : 'bez bryły'}`).join(' | ')}`);
    await toLog(`${c.id}-bryly`, prep.guide);
  } else if (c.items.some(it => it.place)) {
    const places = c.items.map(it => it.place || null);
    prep.items.forEach((it, i) => { if (places[i]) it.place = places[i]; });
    prep.guide = await circlesImage(room, info.width, info.height, places);
    writeFileSync(`${out}/${c.id}-kolka.jpg`, prep.guide);
  }
  return prep;
}

/** Porównanie modeli szacujących kamerę: ten sam endpoint co na stronie, za każdym razem z jednym modelem. */
async function cameraBench(preps, models) {
  const seen = new Set();
  for (const p of preps) {
    if (seen.has(p.c.room)) continue;
    seen.add(p.c.room);
    for (const model of models) {
      const t = Date.now();
      const r = await call('/wizualizacja/kamera', { image: dataUrl(p.room, 'image/jpeg'), consent: true }, { ...env, CAMERA_MODEL: model });
      const d = await r.json().catch(() => ({}));
      console.log(`\n### ${p.c.room} · ${model} (${((Date.now() - t) / 1000).toFixed(1)} s)\nwzór: ${JSON.stringify(p.c.kameraWzor || null)}\nkamera: ${JSON.stringify(d.camera)}${d.detail ? ` · ${d.detail}` : ''}`);
      if (!d.camera) continue;
      const boxes = p.c.items.filter(it => it.bryla).map(it => ({ ax: it.bryla.ax, ay: it.bryla.ay, turn: it.bryla.turn || 0, ...dimsFor(it.type, it.dims), e: elevationFor(it.type) }));
      const hy = (d.camera.horizon / 100) * p.info.height;
      const svg = guideSvg(p.info.width, p.info.height, d.camera, boxes).replace('</svg>', `<line x1="0" y1="${hy}" x2="${p.info.width}" y2="${hy}" stroke="#ff2d55" stroke-width="2" stroke-dasharray="8 6"/></svg>`);
      await toLog(`kamera-${p.c.id}-${model.split('/').pop()}`, await sharp(p.room).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 80 }).toBuffer());
    }
  }
}

async function run(prep, cfg, rep = 1) {
  const { c } = prep;
  const id = `${configs.length > 1 ? `${c.id}--${cfg.tag}` : c.id}${picsTag(prep.pics)}${repeats > 1 ? `-p${rep}` : ''}`;
  const e = { ...env, IMAGE_MODEL: cfg.model, IMAGE_FALLBACK: cfg.model, ...(cfg.quality ? { IMAGE_QUALITY: cfg.quality } : {}) };
  const guide = prep.pics ? prep.guidePics[prep.pics] : prep.guide;
  const body = { room: dataUrl(prep.room, 'image/jpeg'), items: prep.items, aspect: c.aspect, consent: true, profile: 'quality', ...(guide ? { guide: dataUrl(guide, 'image/jpeg') } : {}), ...(prep.pics ? { guidePics: true } : {}) };
  const started = Date.now();
  const res = await call('/wizualizacja', body, e);
  const data = await res.json().catch(() => ({}));
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const lines = [`\n=== ${id}: ${c.opis}`, `HTTP ${res.status} · ${seconds} s · model ${data.model || '-'}${cfg.quality ? ` (${cfg.quality})` : ''}${data.error ? ` · błąd ${data.error} ${data.detail || ''}` : ''}`];
  if (!res.ok || typeof data.image !== 'string') { console.log(lines.join('\n')); return { id, model: cfg.model, http: res.status, blad: data.error, detail: data.detail }; }
  const image = Buffer.from(data.image.split(',')[1], 'base64');
  const meta = await sharp(image).metadata();
  writeFileSync(`${out}/${id}-wynik.jpg`, image);
  // kropki tak jak na stronie
  const k = await call('/wizualizacja/kropki', { image: data.image, names: c.items.map(it => it.name), consent: true });
  const kd = await k.json().catch(() => ({}));
  const spots = kd.spots || [];
  if (!spots.length) lines.push(`kropki: brak (HTTP ${k.status}, ${kd.detail || kd.error || 'bez powodu'})`);
  const report = prep.items.map((it, i) => {
    const sp = spots.find(s => s.n === i + 1);
    const target = it.box ? { x: (it.box.x0 + it.box.x1) / 2, y: (it.box.y0 + it.box.y1) / 2 } : it.place || null;
    const dist = sp && target ? Math.round(Math.hypot(sp.x - target.x, sp.y - target.y)) : null;
    lines.push(`${i + 1}. ${it.name}: ${it.box ? `bryła ${it.box.x0}–${it.box.x1} × ${it.box.y0}–${it.box.y1}` : it.place ? `kółko ${it.place.x},${it.place.y}` : 'bez miejsca'} · ${sp ? `kropka ${sp.x},${sp.y}${dist != null ? ` · odległość ${dist}` : ''}` : 'kropki brak'}`);
    return { n: i + 1, mebel: it.name, cel: target, kropka: sp ? { x: sp.x, y: sp.y } : null, odleglosc: dist };
  });
  console.log(lines.join('\n'));
  await toLog(id, image, true);
  const out1 = { id, model: data.model, jakosc: cfg.quality || env.IMAGE_QUALITY, sekundy: seconds, koszt: data.cost ?? null, rozmiar: `${meta.width}x${meta.height}`, kamera: prep.cam, meble: report };
  if (corrections && rep === 1 && c.poprawka) {
    const items = prep.items.map(({ image: im, name, dims, finish }) => ({ image: im, name, dims, ...(finish ? { finish } : {}) }));
    // Jak na stronie: gotowy obraz wraca jako JPEG do 2048 px (PNG z Seedream ma ponad 3 MB, limit zdjęcia w Workerze).
    const room = `data:image/jpeg;base64,${(await sharp(image).resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()).toString('base64')}`;
    const t = Date.now();
    const r2 = await call('/wizualizacja', { room, items, aspect: c.aspect, consent: true, profile: 'quality', fix: c.poprawka }, e);
    const d2 = await r2.json().catch(() => ({}));
    console.log(`--- ${id} poprawka „${c.poprawka}”: HTTP ${r2.status} · ${((Date.now() - t) / 1000).toFixed(1)} s · koszt ${d2.cost ?? '-'} · obraz wejściowy ${meta.format} ${meta.width}x${meta.height} ${Math.round(image.length / 1024)} KB${d2.error ? ` · błąd ${d2.error} ${d2.detail || d2.message || ''}` : ''}`);
    if (typeof d2.image === 'string') await toLog(`${id}-poprawka`, Buffer.from(d2.image.split(',')[1], 'base64'), true);
    out1.poprawka = { http: r2.status, sekundy: Math.round((Date.now() - t) / 100) / 10, koszt: d2.cost ?? null };
  }
  return out1;
}

const results = [];
let failed = false;
const preps = [];
for (const c of cases) {
  const p = await prepare(c);
  const vs = wanted.filter(x => x.id === c.id);
  if (!vs.length) preps.push(p);
  for (const v of vs) preps.push(v.pics && p.guidePics?.[v.pics] ? { ...p, pics: v.pics } : p);
}
if (cameraOnly && process.env.KAMERA_MODELE) await cameraBench(preps, process.env.KAMERA_MODELE.split(',').map(x => x.trim()).filter(Boolean));
if (!cameraOnly) {
  // modele kolejno, przypadki jednego modelu równolegle (każde zapytanie to 15–60 s)
  for (const cfg of configs) {
    for (let rep = 1; rep <= repeats; rep++) {
      const rs = await Promise.all(preps.map(p => run(p, cfg, rep).catch(err => ({ id: `${p.c.id}--${cfg.tag}-p${rep}`, model: cfg.model, blad: String(err?.message || err) }))));
      for (const r of rs) { results.push(r); if (r.blad) failed = true; }
    }
  }
}
writeFileSync(`${out}/wyniki.json`, JSON.stringify(results, null, 1));
console.log(`\n${JSON.stringify(results)}`);
// porównanie modeli: błąd jednego modelu nie przerywa testu; przy jednym modelu (domyślnie) czerwony wynik
if (failed && configs.length === 1) process.exit(1);
