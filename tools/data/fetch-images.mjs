#!/usr/bin/env node
// Zdjęcia z kart produktu (serwer Liveo: upload.liveomeble.pl) → lekkie WebP w public/katalog/ + manifest.
//
//   node tools/data/fetch-images.mjs [--force]
//
// Nie trzymamy zdjęć w repozytorium: karty (tools/data/karty-liveo.json) wskazują oryginały na serwerze Liveo,
// a ten skrypt przed buildem pobiera tylko to, czego jeszcze nie ma w public/katalog/ (lokalnie i w CI — cache).
// Packshot wariantu: 160, 320, 480, 1000 i 1600 px szerokości. Aranżacje kolekcji: 1280, 1920 i 2400 px (oryginały mają ~2,4 MB).
// Dodatkowe zdjęcia wariantu (do 3): 1000 i 1600 px. Rysunek wymiarowy: 1200 px.
// Pierwsza aranżacja kolekcji (hero na cały ekran) ma też AVIF w tych samych szerokościach (HeroPicture.astro). Plik nigdy nie jest większy niż oryginał
// (bez sztucznego powiększania). Instrukcje PDF i animacje strona linkuje do serwera Liveo.
// Aranżacje, które karta podaje w wersji „_720px”: najpierw próbujemy „_2160px” z tego samego katalogu (SNOBI ją ma,
// 9.12.2026), a gdy jej nie ma, zostaje 720 px. Po dograniu większych plików przez Liveo: `--force`.
// Zdjęcia mebli z dużym białym marginesem (PANDORA: mebel zajmuje ok. 1/3 kadru, w reszcie katalogu 70–100%) są przycinane
// do mebla z małym odstępem, żeby na listach meble miały podobną wielkość. Przycięty plik ma w nazwie końcówkę „-k”.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { ARRANGEMENTS_PER_COLLECTION, photoPicker } from './zdjecia.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(ROOT, 'public/katalog');
const MANIFEST = join(OUT, 'manifest.json');
const force = process.argv.includes('--force');
const karty = JSON.parse(readFileSync(join(ROOT, 'tools/data/karty-liveo.json'), 'utf8'));
// tools/data/serwer-liveo.mjs: naprawione linki z kart, aranżacje z serwera spoza kart, zdjęcia MARGO ze sklepu
const SERWER_PATH = join(ROOT, 'tools/data/serwer-liveo.json');
const SERWER = existsSync(SERWER_PATH) ? JSON.parse(readFileSync(SERWER_PATH, 'utf8')) : {};

export const https = u => u.replace(/^http:\/\//, 'https://');
const fixed = u => SERWER.fix?.[https(u)] ?? https(u);
// Aranżacje powiększone modelem (tools/data/aranzacje-hd.json, pliki w tools/data/aranzacje-hd/): zamiast małego
// oryginału z serwera Liveo bierzemy wersję HD z repo (ten sam kadr, sprawdzona obok oryginału, zgodność od 0,95).
const HD_PATH = join(ROOT, 'tools/data/aranzacje-hd.json');
export const HD = existsSync(HD_PATH) ? JSON.parse(readFileSync(HD_PATH, 'utf8')).zdjecia ?? {} : {};
const photosOf = photoPicker(karty.products, SERWER.photos, fixed);

// lista zadań: url → [szerokości, zapasowe adresy, adres do sprawdzenia w pierwszej kolejności, hero kolekcji, zdjęcie mebla]
// — gdy pierwsze zdjęcie wariantu nie istnieje (404), próbujemy kolejnych
const jobs = new Map();
for (const p of karty.products) {
  // 160 i 320 px: wysoki mebel (szafa, regał) w ramce kafla zajmuje ułamek jej szerokości (Media.astro, fit=contain)
  for (const v of p.variants) { const ph = photosOf(p, v); if (ph[0]) jobs.set(ph[0], [[160, 320, 480, 1000, 1600], ph.slice(1), null, false, true]); }
}
export const GALLERY_PER_VARIANT = 3;
for (const p of karty.products) {
  for (const v of p.variants) for (const u of photosOf(p, v).slice(1, 1 + GALLERY_PER_VARIANT)) if (!jobs.has(u)) jobs.set(u, [[1000, 1600], [], null, false, true]);
  if (p.drawing) jobs.set(fixed(p.drawing), [[1200], []]);
}
// aranżacje kolekcji: najpierw z kart, potem z serwera Liveo (spoza kart)
for (const coll of new Set([...Object.keys(karty.arrangements), ...Object.keys(SERWER.arrangements ?? {})])) {
  const list = [...(karty.arrangements[coll] ?? []), ...(SERWER.arrangements?.[coll] ?? [])].map(fixed);
  // pierwsza aranżacja kolekcji to jej hero na cały ekran: dostaje też 3200 px (ekrany o podwójnej gęstości)
  [...new Set(list)].slice(0, ARRANGEMENTS_PER_COLLECTION).forEach((u, i) => {
    const big = !HD[u] && /_720px\.jpe?g$/i.test(u) ? u.replace(/_720px(\.jpe?g)$/i, '_2160px$1') : null;
    // 320 do 960 px: miniatury w menu, doradcy i kaflach (bez nich brały plik 1280 px)
    jobs.set(u, [[320, 640, 960, 1280, 1920, 2400, ...(i === 0 ? [3200] : [])], [], big, i === 0]);
  });
}
// wariant bez zdjęcia mebla (zestawy kuchenne TIFFANY): aranżacja z jego karty, w jego kolorze, także spoza ośmiu pierwszych
for (const p of karty.products) for (const v of p.variants) {
  const u = !photosOf(p, v).length && v.arrangements[0] && fixed(v.arrangements[0]);
  if (u && !jobs.has(u)) jobs.set(u, [[320, 640, 960, 1280, 1920, 2400], []]);
}

/**
 * Mebel na białym tle: jaką część kwadratowej ramki zajmuje (`fill`), o ile jest odsunięty od środka w pionie (`off`: różnica
 * marginesów, MARGO stoi przy dolnej krawędzi) i jego obrys w ułamkach zdjęcia. Zdjęcie bez białego tła (aranżacja) ma obrys na cały kadr.
 */
const toCrop = box => box.fill < 0.62 || box.off > 0.25;
async function furnitureBox(input) {
  const { data, info } = await sharp(input).resize({ width: 480, withoutEnlargement: true }).flatten({ background: '#fff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let x0 = info.width, x1 = -1, y0 = info.height, y1 = -1;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const o = (y * info.width + x) * 3;
    if (data[o] > 243 && data[o + 1] > 243 && data[o + 2] > 243) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return { fill: 1 };
  const side = Math.max(info.width, info.height), w = x1 - x0 + 1, h = y1 - y0 + 1;
  return { fill: Math.max(w, h) / side, off: Math.abs(y0 - (info.height - 1 - y1)) / info.height, x: x0 / info.width, y: y0 / info.height, w: w / info.width, h: h / info.height };
}

mkdirSync(OUT, { recursive: true });
const manifest = existsSync(MANIFEST) && !force ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : {};
// gotowe = są wszystkie szerokości, o które prosimy (przycięte do szerokości oryginału), nie tylko te z manifestu
const ok = (u, want = []) => {
  const e = manifest[u];
  if (!e) return false;
  if ((HD[u]?.plik ?? null) !== (e.hd ?? null)) return false; // nowa albo wycofana wersja HD: przetworzyć od nowa
  if (e.kadr === 'trzeba') return false; // zdjęcie mebla z dużym marginesem, pobrane przed wprowadzeniem przycinania
  if (e.alias) return ok(e.alias, want);
  const need = new Set([...e.widths, ...want.map(w => Math.min(w, e.w))]);
  return [...need].every(w => e.widths.includes(w) && existsSync(join(OUT, `${e.key}-${w}.webp`)));
};
// Brakujące mniejsze szerokości zdjęcia, które już jest na dysku (np. nowe 160/320 px packshotu), robimy z jego
// największego pliku: bez ponownego pobierania oryginału z serwera Liveo (lokalnie i w CI z cache).
let derived = 0;
for (const [u, [widths]] of jobs) {
  const e = manifest[u]?.alias ? manifest[manifest[u].alias] : manifest[u];
  if (!e?.widths?.length) continue;
  const top = Math.max(...e.widths), from = join(OUT, `${e.key}-${top}.webp`);
  if (!existsSync(from)) continue;
  for (const w of new Set(widths.map(x => Math.min(x, e.w)))) {
    if (w >= top || (e.widths.includes(w) && existsSync(join(OUT, `${e.key}-${w}.webp`)))) continue;
    await sharp(from).resize({ width: w }).webp({ quality: 78, effort: 5 }).toFile(join(OUT, `${e.key}-${w}.webp`));
    if (!e.widths.includes(w)) e.widths.push(w);
    derived++;
  }
  e.widths.sort((a, b) => a - b);
}
if (derived) { writeFileSync(MANIFEST, JSON.stringify(manifest)); console.log(`Zdjęcia katalogu: ${derived} mniejszych plików z plików na dysku`); }
// Zdjęcia mebli pobrane wcześniej: pomiar marginesu z pliku na dysku (raz, wynik zostaje w manifeście jako `kadr`).
// „cale” to wynik pomiaru bez odsunięcia od środka: takie wpisy mierzymy jeszcze raz.
const unmeasured = [...jobs].map(([u, [, , , , product]]) => product && (manifest[u]?.alias ? manifest[manifest[u].alias] : manifest[u])).filter(e => e?.widths?.length && (e.kadr === undefined || e.kadr === 'cale'));
await Promise.all(Array.from({ length: 4 }, async () => {
  while (unmeasured.length) {
    const e = unmeasured.pop(), f = join(OUT, `${e.key}-${Math.min(...e.widths)}.webp`);
    if (existsSync(f)) e.kadr = toCrop(await furnitureBox(f)) ? 'trzeba' : 'cale2';
  }
}));
// aranżacja 720 px: większej wersji szukamy raz (znacznik `tried` w manifeście), nie przy każdej budowie
const retry = (u, first) => first && !manifest[u]?.alias && manifest[u]?.tried !== first;
const todo = [...jobs].filter(([u, [widths, , first]]) => !ok(u, widths) || retry(u, first)).map(([u, [widths, fallbacks, first, , product]]) => [u, widths, fallbacks, first, product]);
console.log(`Zdjęcia katalogu: ${jobs.size} w kartach, do pobrania ${todo.length}`);

let done = 0, failed = 0;
async function one([url, widths, fallbacks = [], first, product], original = url, tried = null) {
  if (first) return one([first, widths, [url, ...fallbacks], null, product], original, first);
  const hd = HD[url]?.plik ?? null;
  let key = createHash('sha1').update(url).digest('hex').slice(0, 10) + '-' + url.split('/').pop().replace(/\.[a-z]+$/i, '').replace(/[^a-z0-9_-]+/gi, '').slice(0, 40).toLowerCase() + (hd ? '-hd' : '');
  try {
    let buf;
    if (hd) buf = readFileSync(join(ROOT, 'tools/data/aranzacje-hd', hd));
    else {
      // aranżacje PANDORA są w TIFF po ok. 230 MB — dłuższy limit czasu
      const res = await fetch(url, { signal: AbortSignal.timeout(/\.tiff?$/i.test(url) ? 600_000 : 60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      buf = Buffer.from(await res.arrayBuffer());
    }
    let img = sharp(buf, { failOn: 'none' }).rotate();
    let { width, height } = await img.metadata();
    const box = product ? await furnitureBox(buf) : null;
    if (box && toCrop(box)) {
      const pad = 0.06 * Math.max(box.w * width, box.h * height);
      const left = Math.max(0, Math.round(box.x * width - pad)), top = Math.max(0, Math.round(box.y * height - pad));
      const right = Math.min(width, Math.round((box.x + box.w) * width + pad)), bottom = Math.min(height, Math.round((box.y + box.h) * height + pad));
      img = sharp(await img.extract({ left, top, width: right - left, height: bottom - top }).toBuffer());
      [width, height] = [right - left, bottom - top];
      key += '-k';
    }
    const made = [];
    for (const w of widths) {
      const tw = Math.min(w, width);
      if (made.includes(tw)) continue;
      await img.clone().resize({ width: tw, withoutEnlargement: true }).webp({ quality: tw > 1500 ? 72 : 78, effort: 5 }).toFile(join(OUT, `${key}-${tw}.webp`));
      made.push(tw);
    }
    manifest[url] = { key, w: width, h: height, widths: made, ...(product ? { kadr: key.endsWith('-k') ? 'przyciety' : 'cale2' } : {}), ...(hd ? { hd } : {}), ...(tried && url === original ? { tried } : {}) };
    if (original !== url) manifest[original] = { alias: url };
  } catch (e) {
    if (fallbacks.length) return one([fallbacks[0], widths, fallbacks.slice(1), null, product], original, tried);
    failed++;
    console.warn(`  ! ${original}: ${e.message}`);
  }
  if (++done % 50 === 0) {
    console.log(`  ${done}/${todo.length}`);
    writeFileSync(MANIFEST, JSON.stringify(manifest));
  }
}

const queue = [...todo];
await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) await one(queue.shift()); }));
writeFileSync(MANIFEST, JSON.stringify(manifest));

// AVIF zdjęć hero (pierwsza aranżacja kolekcji): ok. połowa wagi WebP przy tej samej ostrości (PageSpeed: dostarczanie
// obrazów, 18.12.2026). Z największego pliku WebP na dysku; brak AVIF = HeroPicture zostaje przy samym WebP.
const avifJobs = [];
for (const [u, [, , , hero]] of jobs) {
  const e = manifest[u]?.alias ? manifest[manifest[u].alias] : manifest[u];
  if (!hero || !e?.widths?.length) continue;
  const from = join(OUT, `${e.key}-${Math.max(...e.widths)}.webp`);
  for (const w of e.widths) if (existsSync(from) && !existsSync(join(OUT, `${e.key}-${w}.avif`))) avifJobs.push([from, w, join(OUT, `${e.key}-${w}.avif`)]);
}
if (avifJobs.length) console.log(`Zdjęcia hero: ${avifJobs.length} plików AVIF do zrobienia`);
await Promise.all(Array.from({ length: 3 }, async () => {
  while (avifJobs.length) {
    const [from, w, to] = avifJobs.shift();
    await sharp(from).resize({ width: w }).avif({ quality: w <= 1280 ? 45 : 50, effort: 4 }).toFile(to);
  }
}));
console.log(`Gotowe: ${Object.keys(manifest).length} zdjęć w manifeście, błędy: ${failed}`);
