// Zdjęcia aranżacji, które serwer Liveo ma tylko w małej wersji (720 px wysokości, MARGO 1536×1024 ze sklepu): ten sam
// kadr w wyższej rozdzielczości z modelu obrazów (OpenRouter /images, oryginał jako referencja). Ręcznie w CI
// (.github/workflows/wizualizacje-test.yml, pole „zdjecia_hd”). Wynik idzie do logu w pełnym rozmiarze (linie @@IMG,
// WEBP) do obejrzenia obok oryginału; na stronę nic nie trafia samo.
// Kadr: oryginał dopełniony rozmytym brzegiem do najbliższych proporcji obsługiwanych przez model, wynik przycięty
// z powrotem i dosunięty do oryginału (przesunięcie i skala o najwyższej korelacji jasności), więc kropki na meblach
// zostają w tych samych miejscach. W logu: rozmiar, dopasowanie, korelacja z oryginałem i średnia różnica kolorów.
//   node test/zdjecia-hd.mjs <katalog wyjściowy> [lista]
// lista: po przecinku kolekcje (naomi), pojedyncze zdjęcia (naomi-0 = pierwsza aranżacja kolekcji) albo adresy;
// puste = wszystkie małe zdjęcia (poniżej 1600×900, jak isSharp w src/lib/images.ts).
// MODELE: modele po przecinku (puste = Seedream 5.5). RAZEM: ile zdjęć naraz (domyślnie 3).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const KEY = process.env.OPENROUTER_API_KEY || '';

const RATIOS = ['21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16'];
const ratio = s => { const [a, b] = s.split(':').map(Number); return a / b; };
export const nearest = r => RATIOS.reduce((best, s) => (Math.abs(Math.log(ratio(s) / r)) < Math.abs(Math.log(ratio(best) / r)) ? s : best));

const prompt = pad => [
  'High-resolution remaster of this exact photograph. Reproduce it one to one: the same camera position, angle, framing and composition;',
  'the same room, walls, windows, floor, ceiling, furniture, decor, plants, colours and light.',
  'Every piece of furniture keeps its exact shape, proportions, number of doors and drawers, handles, legs, glass, lighting and wood grain;',
  'nothing is added, removed, moved, recoloured or restyled.',
  'Only raise the resolution and fine detail: crisp edges, clean wood and fabric textures, no noise, no compression artefacts, no blur.',
  'Photorealistic and natural: not oversharpened, no HDR or CGI look.',
  pad ? `The thin blurred strips at the ${pad} edges are only padding: continue the walls, floor and ceiling there naturally, with no new objects.` : '',
  'No text, logos or watermarks.',
].filter(Boolean).join(' ');

const get = async url => {
  const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};

/** Oryginał dopełniony do proporcji modelu: rozciągnięte i rozmyte tło, zdjęcie na środku. */
export async function padded(buf, w, h, ar) {
  const R = ratio(ar);
  const W = Math.round(Math.max(w, h * R)), H = Math.round(Math.max(h, w / R));
  const px = Math.floor((W - w) / 2), py = Math.floor((H - h) / 2);
  if (W - w < 2 && H - h < 2) return { buf: await sharp(buf).jpeg({ quality: 95 }).toBuffer(), W: w, H: h, px: 0, py: 0, pad: '' };
  const bg = await sharp(buf).resize(W, H, { fit: 'fill' }).blur(24).toBuffer();
  const img = await sharp(bg).composite([{ input: buf, left: px, top: py }]).jpeg({ quality: 95 }).toBuffer();
  return { buf: img, W, H, px, py, pad: W > w ? 'left and right' : 'top and bottom' };
}

/** Jedno zapytanie do modelu; Seedream najpierw z rozdzielczością 4K (bez wsparcia: 400 i druga próba bez niej). */
async function generate(model, buf, ar, pad) {
  const base = {
    model,
    prompt: prompt(pad),
    input_references: [{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${buf.toString('base64')}` } }],
    aspect_ratio: ar,
  };
  if (model.startsWith('openai/')) Object.assign(base, { quality: 'high', output_format: 'jpeg' });
  const tries = model.startsWith('bytedance-seed/') ? [{ ...base, resolution: '4K' }, base] : [base];
  let last = '';
  for (const body of tries) {
    const r = await fetch('https://openrouter.ai/api/v1/images', {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'X-Title': 'Liveo - zdjecia aranzacji HD (test)' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(300_000),
    });
    const d = await r.json().catch(() => ({}));
    const b64 = d?.data?.[0]?.b64_json;
    if (r.ok && b64) return { image: Buffer.from(b64, 'base64'), res4k: !!body.resolution, cost: d?.usage?.cost ?? null };
    last = `HTTP ${r.status} ${String(d?.error?.message || JSON.stringify(d)).replace(/data:[^\s"]+/g, '[obraz]').slice(0, 300)}`;
    if (r.status !== 400) break;
  }
  throw new Error(last);
}

export const grey = (buf, w, h) => sharp(buf).resize(w, h, { fit: 'fill' }).removeAlpha().greyscale().raw().toBuffer();

export function ncc(a, b) {
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  const n = a.length;
  for (let i = 0; i < n; i++) { const x = a[i], y = b[i]; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; }
  const cov = sab - (sa * sb) / n, va = saa - (sa * sa) / n, vb = sbb - (sb * sb) / n;
  return cov / Math.sqrt(va * vb || 1);
}

/** Próbka wyniku (R: szarość RW×RH) w oknie x0,y0 o skali f na siatce CW×CH (interpolacja dwuliniowa). */
function sample(R, RW, RH, x0, y0, f, CW, CH, outBuf) {
  for (let j = 0; j < CH; j++) {
    const y = Math.min(RH - 1.001, Math.max(0, y0 + j * f)), yi = y | 0, fy = y - yi;
    for (let i = 0; i < CW; i++) {
      const x = Math.min(RW - 1.001, Math.max(0, x0 + i * f)), xi = x | 0, fx = x - xi, k = yi * RW + xi;
      outBuf[j * CW + i] = (R[k] * (1 - fx) + R[k + 1] * fx) * (1 - fy) + (R[k + RW] * (1 - fx) + R[k + RW + 1] * fx) * fy;
    }
  }
  return outBuf;
}

/** Najlepsze okno oryginału w wyniku: zgrubnie przy 200 px szerokości, dokładnie przy 400 px. */
export async function align(orig, w, h, result, Wr, Hr, exp) {
  let best = { dx: 0, dy: 0, f: 1, score: -2 };
  for (const [CW, range, step, fs] of [[200, 8, 1, [0.94, 0.95, 0.96, 0.97, 0.98, 0.99, 1, 1.01, 1.02, 1.03, 1.04, 1.05, 1.06]], [400, 2, 0.5, [-0.006, -0.004, -0.002, 0, 0.002, 0.004, 0.006]]]) {
    const CH = Math.round((CW * h) / w);
    const O = await grey(orig, CW, CH);
    // wynik w skali, w której oczekiwane okno ma CW px szerokości
    const k = CW / exp.cw, RW = Math.round(Wr * k), RH = Math.round(Hr * k);
    const R = await grey(result, RW, RH);
    const tmp = new Float32Array(CW * CH);
    const prev = best, cands = [];
    const fList = CW === 200 ? fs : fs.map(d => prev.f + d);
    // poprzednie przesunięcie w pikselach tej skali
    const bx = (prev.dx * CW) / 200, by = (prev.dy * CW) / 200;
    for (const f of fList) for (let dy = -range; dy <= range; dy += step) for (let dx = -range; dx <= range; dx += step) cands.push([f, (CW === 200 ? 0 : bx) + dx, (CW === 200 ? 0 : by) + dy]);
    let top = { score: -2 };
    for (const [f, dx, dy] of cands) {
      // skala f wokół środka oczekiwanego okna
      const cx = exp.x0 * k + CW / 2, cy = exp.y0 * k + CH / 2;
      const x0 = cx - (CW * f) / 2 + dx, y0 = cy - (CH * f) / 2 + dy;
      const s = ncc(O, sample(R, RW, RH, x0, y0, f, CW, CH, tmp));
      if (s > top.score) top = { score: s, f, dx: (dx * 200) / CW, dy: (dy * 200) / CW, x0: x0 / k, y0: y0 / k, cw: (CW * f) / k, ch: (CH * f) / k };
    }
    best = top;
  }
  return best;
}

async function rgbDiff(a, b, w, h) {
  const A = await sharp(a).resize(w, h, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const B = await sharp(b).resize(w, h, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  let s = 0;
  for (let i = 0; i < A.length; i++) s += Math.abs(A[i] - B[i]);
  return s / A.length;
}

async function toLog(id, buf) {
  const parts = buf.toString('base64').match(/.{1,60000}/g);
  parts.forEach((p, i) => console.log(`@@IMG ${id} ${i + 1}/${parts.length} ${p}`));
}

async function one(p, out, models, summary) {
  const orig = await get(p.url);
  const { width: w, height: h } = await sharp(orig).metadata();
  const ar = nearest(w / h);
  const pad = await padded(orig, w, h, ar);
  for (const model of models) {
    const id = models.length > 1 ? `hd-${p.id}--${model.split('/').pop()}` : `hd-${p.id}`;
    const started = Date.now();
    try {
      const g = await generate(model, pad.buf, ar, pad.pad);
      const seconds = Math.round((Date.now() - started) / 100) / 10;
      const m = await sharp(g.image).metadata();
      const s = m.width / pad.W; // skala dopełnionego płótna w wyniku
      const exp = { x0: pad.px * s, y0: pad.py * s, cw: w * s, ch: h * s };
      const a = await align(orig, w, h, g.image, m.width, m.height, exp);
      // okno w całości w kadrze wyniku (przy wyjściu poza kadr: przycięte, proporcje zostają)
      let { x0, y0, cw, ch } = a;
      const outside = x0 < -0.5 || y0 < -0.5 || x0 + cw > m.width + 0.5 || y0 + ch > m.height + 0.5;
      const kx = Math.min(1, (m.width - Math.max(0, x0)) / cw, (m.height - Math.max(0, y0)) / ch);
      cw *= kx; ch *= kx; x0 = Math.max(0, x0); y0 = Math.max(0, y0);
      const left = Math.round(x0), top = Math.round(y0);
      const width = Math.min(m.width - left, Math.round(cw)), height = Math.min(m.height - top, Math.round((cw * h) / w));
      const crop = await sharp(g.image).extract({ left, top, width, height }).toBuffer();
      const webp = await sharp(crop).webp({ quality: 90, effort: 5 }).toBuffer();
      writeFileSync(`${out}/${id}.webp`, webp);
      const corr = ncc(await grey(orig, 400, Math.round((400 * h) / w)), await grey(crop, 400, Math.round((400 * h) / w)));
      const diff = await rgbDiff(orig, crop, 400, Math.round((400 * h) / w));
      console.log(`\n=== ${id} · ${p.url}\noryginał ${w}x${h} · proporcje ${ar} · dopełnienie ${pad.W - w}/${pad.H - h} px · wynik ${m.format} ${m.width}x${m.height}${g.res4k ? ' (z resolution 4K)' : ''} · ${seconds} s${g.cost != null ? ` · koszt ${g.cost}` : ''}`);
      console.log(`dopasowanie: skala ${a.f.toFixed(3)} · przesunięcie ${a.dx.toFixed(1)}/${a.dy.toFixed(1)} px (na 200 px) · okno ${left},${top} ${width}x${height}${outside ? ' · WYCHODZI POZA KADR' : ''} · korelacja ${corr.toFixed(3)} · różnica kolorów ${diff.toFixed(1)} · plik ${Math.round(webp.length / 1024)} KB`);
      await toLog(id, webp);
      summary.push({ id, url: p.url, model, orig: `${w}x${h}`, ar, wynik: `${m.width}x${m.height}`, plik: `${width}x${height}`, res4k: g.res4k, skala: a.f, poza: outside, korelacja: +corr.toFixed(4), roznica: +diff.toFixed(2), sekundy: seconds, koszt: g.cost });
    } catch (e) {
      console.log(`\n=== ${id} · ${p.url}\nBŁĄD ${e.message}`);
      summary.push({ id, url: p.url, model, blad: e.message });
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [out = 'wyniki-hd', only = ''] = process.argv.slice(2);
  mkdirSync(out, { recursive: true });
  if (!KEY) { console.error('Brak OPENROUTER_API_KEY'); process.exit(2); }
  const models = (process.env.MODELE || 'bytedance-seed/seedream-5-5').split(',').map(s => s.trim()).filter(Boolean);
  const together = Math.max(1, Number(process.env.RAZEM) || 3);
  const collections = JSON.parse(readFileSync(new URL('../../../src/data/collections.json', import.meta.url), 'utf8'));
  const small = [];
  for (const c of collections) {
    (c.arrangements || []).forEach((a, i) => {
      if (a.w < 1600 || a.h < 900) small.push({ id: `${c.slug}-${i}`, col: c.slug, url: a.url, w: a.w, h: a.h });
    });
  }
  const want = only.split(',').map(s => s.trim()).filter(Boolean);
  const pick = small.filter(p => !want.length || want.some(x => x === p.col || x === p.id || x === p.url));
  console.log(`Małe zdjęcia aranżacji: ${small.length}, w tym przebiegu: ${pick.length} · modele: ${models.join(', ')}`);
  const summary = [], queue = [...pick];
  await Promise.all(Array.from({ length: together }, async () => { while (queue.length) await one(queue.shift(), out, models, summary); }));
  writeFileSync(`${out}/zdjecia-hd.json`, JSON.stringify(summary, null, 2));
  console.log(`\nGotowe: ${summary.filter(s => !s.blad).length}/${summary.length} · ${JSON.stringify(summary.map(s => [s.id, s.korelacja ?? s.blad]))}`);
}
