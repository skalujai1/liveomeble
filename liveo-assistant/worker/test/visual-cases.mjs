// Testy wizualizacji na meblach Liveo (ręcznie w CI: .github/workflows/wizualizacje-test.yml). Ten sam kod Workera co
// na produkcji (worker.fetch z prawdziwym kluczem OpenRouter i zmiennymi z wrangler.toml), te same zdjęcie, kopia
// z kółkami albo z bryłami i packshoty, które wysyła doradca (zdjęcia pobierane ze skaluj.ai). Dla każdego przypadku
// z visual-cases.json: obraz, model, czas, kropki i ich odległość od kółek albo brył. Obrazy trafiają do katalogu
// wyjściowego, a pomniejszone także do logu jako base64 w liniach „@@IMG”, bo artefaktów nie da się pobrać z każdego
// środowiska.
//   node --import ./test/register.mjs test/visual-cases.mjs <katalog wyjściowy> [id przypadków po przecinku]
// Zmienne: MODELE = modele obrazów po przecinku do porównania, opcjonalnie z jakością po „@” (np.
// „openai/gpt-image-2.6-sunburst@high,google/gemini-nano-banana-3”); puste = IMAGE_MODEL z wrangler.toml.
// KAMERA_TYLKO=1: tylko ustawienia kamery (/wizualizacja/kamera) dla zdjęć przypadków, bez generowania obrazów.
// KAMERA_MODELE = modele z widzeniem po przecinku: przy KAMERA_TYLKO=1 porównanie dwóch sposobów szacowania kamery
// (ocena wprost i linie + przedmioty liczone u nas) na każdym zdjęciu, z bryłami przypadku narysowanymi dla wyniku.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import worker, { CAMERA_PROMPT, CAMERA_PROMPT_GEO, cameraFromGeometry, parseCamera } from '../worker.js';
import { describeBox, dimsFor, elevationFor, guideSvg, snap, view } from '../../../src/lib/room-box.js';

const [out = 'wyniki-wizualizacji', only = ''] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const SITE = 'https://skaluj.ai';
const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
const vars = Object.fromEntries([...toml.matchAll(/^([A-Z_]+)\s*=\s*"([^"]*)"/gm)].map(m => [m[1], m[2]]));
const env = { ...vars, OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || '' };
if (!env.OPENROUTER_API_KEY) { console.error('Brak OPENROUTER_API_KEY'); process.exit(2); }
const ids = only.split(',').map(s => s.trim()).filter(Boolean);
const cases = JSON.parse(readFileSync(new URL('./visual-cases.json', import.meta.url), 'utf8')).filter(c => !ids.length || ids.includes(c.id));
const configs = (process.env.MODELE || env.IMAGE_MODEL).split(',').map(s => s.trim()).filter(Boolean).map(s => {
  const [model, quality = ''] = s.split('@');
  return { model, quality, tag: `${model.split('/').pop()}${quality ? `-${quality}` : ''}` };
});
const cameraOnly = process.env.KAMERA_TYLKO === '1';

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
const call = (path, body, e = env) => worker.fetch(new Request(`https://w.test${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: SITE, 'CF-Connecting-IP': `10.20.${Math.floor(++ip / 250)}.${ip % 250}` },
  body: JSON.stringify(body),
}), e, { waitUntil() {} });
/** Obraz do logu: pomniejszony JPEG w liniach po 4000 znaków base64. */
async function toLog(id, buf) {
  const small = await sharp(buf).resize({ width: 900, withoutEnlargement: true }).jpeg({ quality: 74 }).toBuffer();
  const b64 = small.toString('base64');
  const parts = Math.ceil(b64.length / 4000);
  for (let i = 0; i < parts; i++) console.log(`@@IMG ${id} ${i + 1}/${parts} ${b64.slice(i * 4000, (i + 1) * 4000)}`);
}

/** Przygotowanie przypadku (raz dla wszystkich modeli): zdjęcie, kamera, bryły albo kółka, packshoty. */
async function prepare(c) {
  const { data: room, info } = await roomPhoto(SITE + c.room);
  writeFileSync(`${out}/${c.id}-pokoj.jpg`, room);
  const items = await Promise.all(c.items.map(async it => ({ image: dataUrl(await get(`${SITE}/liveomeble${it.img}`), 'image/webp'), name: it.name, dims: it.dims })));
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
    prep.items.forEach((it, i) => { if (boxes[i]) it.box = describeBox(V, boxes[i]); });
    writeFileSync(`${out}/${c.id}-bryly.jpg`, prep.guide);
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

/** Porównanie sposobów szacowania kamery: zapytanie wprost do OpenRouter (bez Workera), ten sam obraz co w doradcy. */
async function cameraBench(preps, models) {
  const ask = async (model, prompt, image) => {
    const t = Date.now();
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json', 'X-Title': 'Liveo test kamery' },
      body: JSON.stringify({ model, temperature: 0, max_tokens: 4000, reasoning: { effort: 'low' }, messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: image } }] }] }),
      signal: AbortSignal.timeout(90_000),
    }).catch(err => ({ ok: false, status: String(err?.name || err) }));
    const data = res.ok ? await res.json() : null;
    return { text: data?.choices?.[0]?.message?.content || '', s: ((Date.now() - t) / 1000).toFixed(1), status: res.status, cost: data?.usage?.cost };
  };
  const seen = new Set();
  for (const p of preps) {
    if (seen.has(p.c.room)) continue;
    seen.add(p.c.room);
    const image = dataUrl(p.room, 'image/jpeg'), aspect = p.info.width / p.info.height;
    for (const model of models) {
      const [a, b] = await Promise.all([ask(model, CAMERA_PROMPT, image), ask(model, CAMERA_PROMPT_GEO, image)]);
      const camA = parseCamera(a.text);
      let geo = null;
      try { geo = JSON.parse((b.text.match(/\{[\s\S]*\}/) || ['null'])[0]); } catch { geo = null; }
      const camB = cameraFromGeometry(geo, aspect);
      console.log(`\n### ${p.c.room} · ${model}\nwzór: ${JSON.stringify(p.c.kameraWzor || null)}\nA wprost (${a.s} s, ${a.status}, $${a.cost ?? '?'}): ${JSON.stringify(camA)}${camA ? '' : ` · ${a.text.slice(0, 200)}`}\nB linie+przedmioty (${b.s} s, ${b.status}, $${b.cost ?? '?'}): ${JSON.stringify(camB)} · linii ${geo?.lines?.length ?? 0}, przedmioty ${(geo?.objects || []).map(o => o.label).join(', ') || '-'}`);
      for (const [tag, cam] of [['A', camA], ['B', camB]]) {
        if (!cam) continue;
        const boxes = p.c.items.filter(it => it.bryla).map(it => ({ ax: it.bryla.ax, ay: it.bryla.ay, turn: it.bryla.turn || 0, ...dimsFor(it.type, it.dims), e: elevationFor(it.type) }));
        let svg = guideSvg(p.info.width, p.info.height, cam, boxes);
        const marks = [`<line x1="0" y1="${(cam.horizon / 100) * p.info.height}" x2="${p.info.width}" y2="${(cam.horizon / 100) * p.info.height}" stroke="#ff2d55" stroke-width="2" stroke-dasharray="8 6"/>`];
        if (tag === 'B' && Array.isArray(geo?.lines)) { // zaznaczone krawędzie (zielone)
          const kk = Math.max(0, ...geo.lines.flat().map(Number).filter(Number.isFinite)) > 100 ? 0.1 : 1;
          for (const l of geo.lines) if (Array.isArray(l) && l.length === 4) marks.push(`<line x1="${(l[1] * kk / 100) * p.info.width}" y1="${(l[0] * kk / 100) * p.info.height}" x2="${(l[3] * kk / 100) * p.info.width}" y2="${(l[2] * kk / 100) * p.info.height}" stroke="#18c964" stroke-width="3"/>`);
        }
        svg = svg.replace('</svg>', `${marks.join('')}</svg>`);
        const img = await sharp(p.room).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 80 }).toBuffer();
        await toLog(`kamera-${p.c.id}-${model.split('/').pop()}-${tag}`, img);
      }
    }
  }
}

async function run(prep, cfg) {
  const { c } = prep;
  const id = configs.length > 1 ? `${c.id}--${cfg.tag}` : c.id;
  const e = { ...env, IMAGE_MODEL: cfg.model, IMAGE_FALLBACK: cfg.model, ...(cfg.quality ? { IMAGE_QUALITY: cfg.quality } : {}) };
  const body = { room: dataUrl(prep.room, 'image/jpeg'), items: prep.items, aspect: c.aspect, consent: true, profile: 'quality', ...(prep.guide ? { guide: dataUrl(prep.guide, 'image/jpeg') } : {}) };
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
  await toLog(id, image);
  return { id, model: data.model, jakosc: cfg.quality || env.IMAGE_QUALITY, sekundy: seconds, rozmiar: `${meta.width}x${meta.height}`, kamera: prep.cam, meble: report };
}

const results = [];
let failed = false;
const preps = [];
for (const c of cases) preps.push(await prepare(c));
if (cameraOnly && process.env.KAMERA_MODELE) await cameraBench(preps, process.env.KAMERA_MODELE.split(',').map(x => x.trim()).filter(Boolean));
if (!cameraOnly) {
  // modele kolejno, przypadki jednego modelu równolegle (każde zapytanie to 15–60 s)
  for (const cfg of configs) {
    const rs = await Promise.all(preps.map(p => run(p, cfg).catch(err => ({ id: `${p.c.id}--${cfg.tag}`, model: cfg.model, blad: String(err?.message || err) }))));
    for (const r of rs) { results.push(r); if (r.blad) failed = true; }
  }
}
writeFileSync(`${out}/wyniki.json`, JSON.stringify(results, null, 1));
console.log(`\n${JSON.stringify(results)}`);
// porównanie modeli: błąd jednego modelu nie przerywa testu; przy jednym modelu (domyślnie) czerwony wynik
if (failed && configs.length === 1) process.exit(1);
