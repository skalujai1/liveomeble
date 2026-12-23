#!/usr/bin/env node
// Pliki na serwerach Liveo a linki z kart produktu → tools/data/serwer-liveo.json (czytają go fetch-images.mjs i generate.mjs).
//
//   node tools/data/serwer-liveo.mjs
//
// Uruchamiamy po imporcie kart (import-karty.py) albo gdy Liveo dogra pliki na serwer. Wymaga dostępu do
// upload.liveomeble.pl, pub.liveomeble.pl i sklepu liveomeble.pl. Tylko Node (bez zależności).
//
// Karty wskazują pliki na serwerach Liveo, ale część linków nie działa, a część plików z serwera w kartach nie ma
// (stan 16.12.2026):
//   • inna wielkość liter w katalogu: „anim/ARIS/AS01_GIF_1400px.gif”, a na serwerze „anim/aris/…” (153 animacje 360°),
//     polskie litery w starym kodowaniu („Bia%b3a”), literówki („.mp5”, „.mp6” — Excel przeciągnął „mp4”; „GT6” zamiast „GT06”);
//   • animacje 360° na serwerze dla mebli bez animacji w karcie (DANTE: 24 meble, ani jednej animacji w kartach)
//     albo z animacją tylko na Dysku Google (MILTON, LUXOR, VIGO) — plik MP4 z serwera Liveo otwiera się od razu;
//   • aranżacje kolekcji na serwerze, których karty nie podają (np. BESTO_06, FORREST_04, G-TE z płomieniem);
//   • MARGO: zdjęcia w karcie tylko na Dysku Google, a zdjęcia mebla to miniatury ok. 100 px — bierzemy zdjęcia
//     wariantu ze sklepu liveomeble.pl (1372 px), a aranżacje z Dysku przez bezpośredni link do pobrania.
//
// Wynik:
//   fix          link z karty → działający adres (ten sam plik na serwerze albo bezpośredni link Dysku Google),
//   arrangements kolekcja → aranżacje z serwera, których nie ma w kartach (strona dokłada je po aranżacjach z kart),
//   animations   „KOLEKCJA KOD” → animacja 360° z serwera (gdy w karcie nie ma działającej animacji na serwerze Liveo),
//   photos       indeks wariantu → zdjęcia ze sklepu (gdy karta podaje zdjęcia tylko spoza serwerów Liveo).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, 'serwer-liveo.json');
const karty = JSON.parse(readFileSync(join(here, 'karty-liveo.json'), 'utf8'));
const CENY_PATH = join(here, 'ceny-liveomeble.json');
const ceny = existsSync(CENY_PATH) ? JSON.parse(readFileSync(CENY_PATH, 'utf8')) : null;
const UA = 'Mozilla/5.0 (Liveo www, spis plików)';
const SERVERS = { 'upload.liveomeble.pl': ['/img/', '/anim/'], 'pub.liveomeble.pl': ['/instrukcje/'] };
const VIDEO = /\.(mp4|webm|mov|gif)$/i;

const https = u => String(u).replace(/^http:\/\//, 'https://');
async function get(url, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      if (i >= tries - 1) throw new Error(`${url}: ${e.message}`);
      await new Promise(res => setTimeout(res, 1500 * (i + 1)));
    }
  }
}

// ── ścieżki: dekodowanie (także stare „%b3” = ł w ISO-8859-2) i klucze do porównań ───────────────────────────
const latin2 = new TextDecoder('iso-8859-2');
function decodePath(p) {
  try { return decodeURIComponent(p).normalize('NFC'); } catch { /* polskie litery w ISO-8859-2 */ }
  const bytes = [];
  for (let i = 0; i < p.length; i++) {
    if (p[i] === '%' && /^[0-9a-f]{2}$/i.test(p.slice(i + 1, i + 3))) { bytes.push(parseInt(p.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(p.charCodeAt(i) & 0xff);
  }
  return latin2.decode(Uint8Array.from(bytes)).normalize('NFC');
}
const encodePath = p => p.split('/').map(encodeURIComponent).join('/');
const PL = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };
const ascii = s => s.toLowerCase().replace(/[ąćęłńóśźż]/g, c => PL[c]).normalize('NFD').replace(/[̀-ͯ]/g, '');
// literówki z kart: wielkość liter, „.mp5”… zamiast „.mp4”, podwójne „__”, numer bez zera („GT6” = „GT06”)
const loose = p => ascii(p).replace(/\.mp[5-9]$/, '.mp4').replace(/[_\s]+/g, '_').replace(/([a-z])0*(\d+)/g, (_, l, n) => l + n.padStart(2, '0'));
const tokens = s => ascii(s).replace(/\.[a-z0-9]+$/, '').split(/[^a-z0-9]+/).filter(Boolean);
const short = code => code.toLowerCase().replace(/^([a-z]+)0*(\d+)$/, '$1$2'); // DT01 → dt1

// ── spis plików serwerów (LiteSpeed autoindex) ───────────────────────────────────────────────────────────────
async function crawl(host, roots) {
  const files = new Map(); // ścieżka zdekodowana → adres na serwerze
  const seen = new Set();
  let queue = [...roots];
  while (queue.length) {
    const batch = queue.filter(p => !seen.has(p)).slice(0, 8);
    queue = queue.filter(p => !batch.includes(p));
    batch.forEach(p => seen.add(p));
    const pages = await Promise.all(batch.map(p => get(`https://${host}${p}`)));
    batch.forEach((dir, i) => {
      for (const [, href] of pages[i].matchAll(/<a href="([^"]+)"><img class="icon"/g)) {
        const u = new URL(href, `https://${host}${dir}`);
        if (u.host !== host || !u.pathname.startsWith(dir) || u.pathname === dir) continue;
        if (u.pathname.endsWith('/')) { if (!seen.has(u.pathname)) queue.push(u.pathname); }
        else files.set(decodePath(u.pathname), `https://${host}${u.pathname}`);
      }
    });
  }
  return files;
}
const server = new Map(); // host → Map(ścieżka → adres)
for (const [host, roots] of Object.entries(SERVERS)) {
  server.set(host, await crawl(host, roots));
  console.log(`  ${host}: ${server.get(host).size} plików`);
}
const byLower = new Map(), byLoose = new Map();
for (const [host, files] of server) for (const [p, url] of files) {
  for (const [map, key] of [[byLower, host + p.toLowerCase()], [byLoose, host + loose(p)]]) map.set(key, map.has(key) && map.get(key) !== url ? null : url);
}

/** Link z karty → { url, exact } (plik na serwerze Liveo), { url, drive } albo null (spoza serwerów / brak pliku). */
function locate(u) {
  let x;
  try { x = new URL(https(u)); } catch { return null; }
  if (x.host === 'drive.google.com') {
    const id = (/\/file\/d\/([\w-]+)/.exec(x.pathname) || [])[1];
    return id ? { url: `https://drive.google.com/uc?export=download&id=${id}`, drive: true } : null;
  }
  const files = server.get(x.host);
  if (!files) return null;
  let p;
  try { p = decodeURIComponent(x.pathname).normalize('NFC'); } catch { p = null; }
  if (p && files.has(p)) return { url: https(u), exact: true };
  const q = decodePath(x.pathname);
  const url = files.get(q) ?? byLower.get(x.host + q.toLowerCase()) ?? byLoose.get(x.host + loose(q));
  return url ? { url, exact: false } : null;
}

// ── 1. naprawa linków z kart ─────────────────────────────────────────────────────────────────────────────────
const fix = {};
const stats = { naprawione: 0, dzialaja: 0, brak: 0 };
const cardLinks = [];
for (const p of karty.products) {
  for (const f of ['instruction', 'animation', 'drawing']) for (const u of String(p[f] || '').split(/\s+/).filter(x => /^https?:/.test(x))) cardLinks.push([u, f]);
  for (const v of p.variants) for (const u of [...v.photos, ...v.arrangements]) cardLinks.push([u, 'image']);
}
for (const list of Object.values(karty.arrangements)) for (const u of list) cardLinks.push([u, 'image']);
for (const [u, kind] of cardLinks) {
  const hit = locate(u);
  if (hit?.drive) { if (kind === 'image') fix[https(u)] = hit.url; continue; } // animacje z Dysku zostają linkiem do podglądu
  if (!hit) { if (/liveomeble\.pl/.test(u)) stats.brak++; continue; }
  if (hit.exact) stats.dzialaja++;
  else if (!fix[https(u)]) { fix[https(u)] = hit.url; stats.naprawione++; }
}

// ── katalogi kolekcji na serwerze: „/img/dante/”, „/img/irma-bialy/”, „/anim/remi/bialy-evoke/”… ─────────────
const upload = server.get('upload.liveomeble.pl');
const collKey = c => ascii(c).replace(/[^a-z0-9]/g, '');
const inCollection = (path, root, coll) => {
  const folder = path.slice(root.length).split('/')[0].toLowerCase();
  return collKey(folder) === collKey(coll) || folder.startsWith(coll.toLowerCase() + '-');
};
const collections = [...new Set(karty.products.map(p => p.collection))];

// ── 2. aranżacje z serwera, których nie ma w kartach ──────────────────────────────────────────────────────────
const SCENE = /^(.+?)_(\d{3,4})px\.jpe?g$/i;
const sceneOf = u => { const name = decodePath(new URL(https(u)).pathname).split('/').pop(); const m = SCENE.exec(name); return (m ? m[1] : name).toLowerCase(); };
const arrangements = {};
for (const coll of collections) {
  const known = new Set((karty.arrangements[coll] || []).map(u => { try { return sceneOf(fix[https(u)] ?? u); } catch { return u; } }));
  const best = new Map(); // scena → [px, adres]
  for (const [path, url] of upload) {
    if (!path.startsWith('/img/') || !inCollection(path, '/img/', coll)) continue;
    const name = path.split('/').pop(), m = SCENE.exec(name);
    if (!m || /detal/i.test(name) || !collKey(m[1]).startsWith(collKey(coll))) continue;
    const scene = m[1].toLowerCase(), px = +m[2];
    if (known.has(scene)) continue;
    if (!best.has(scene) || best.get(scene)[0] < px) best.set(scene, [px, url]);
  }
  const list = [...best].sort((a, b) => a[0].localeCompare(b[0], 'pl', { numeric: true })).map(([, [, url]]) => url);
  if (list.length) arrangements[coll] = list;
}

// ── 3. animacje 360° z serwera dla mebli bez działającej animacji na serwerze Liveo ─────────────────────────
const animations = {};
for (const p of karty.products) {
  const own = String(p.animation || '').split(/\s+/).filter(x => /^https?:/.test(x)).map(locate).find(h => h && !h.drive);
  if (own) continue;
  const model = p.model.toLowerCase(), alt = short(p.model);
  const want = new Set(tokens(p.variants[0]?.label || ''));
  const size = p.bed?.size ? String(p.bed.size) : null;
  let best = null;
  for (const [path, url] of upload) {
    if (!path.startsWith('/anim/') || !VIDEO.test(path) || !inCollection(path, '/anim/', p.collection) || /\/old\//i.test(path)) continue;
    const t = tokens(path.split('/').pop());
    if (!t.includes(model) && !t.includes(alt)) continue;
    // kolor: słowa z nazwy wariantu w nazwie pliku albo skrót koloru frontu (DANTE: AZ = antracyt + złote uchwyty, BC = biały…)
    const front = tokens((p.variants[0]?.label || '').split(' / ')[1] || '')[0];
    let score = t.filter(w => want.has(w)).length + (front && t.some(w => w.length === 2 && w[0] === front[0]) ? 1 : 0);
    // łóżko: animacja tego samego rozmiaru i wersji (z pojemnikiem „SP” albo bez) — inna wersja to inny mebel
    if (p.bed) {
      const sizes = t.filter(w => /^(80|90|120|140|160|180|200)$/.test(w));
      if ((size && sizes.length && !sizes.includes(size)) || t.includes('sp') !== !!p.bed.storage) continue;
      if (size && sizes.includes(size)) score += 2;
    }
    score += /\.mp4$/i.test(path) ? 0.5 : 0;
    if (!best || score > best[0] || (score === best[0] && url < best[1])) best = [score, url];
  }
  if (best) animations[`${p.collection} ${p.code}`] = best[1];
}

// ── 4. zdjęcia ze sklepu dla wariantów bez zdjęć na serwerach Liveo (MARGO) ──────────────────────────────────
// zdjęcia innego koloru w karcie, poprawione ręcznie (sprawdzone na zdjęciach 22.12.2026; do zgłoszenia Liveo): szara półka
// ML10 miała zdjęcia antracytowej, a łóżka IM16 w kolorze „Biały / dąb magia” zaczynały od zdjęcia całego białego łóżka;
// szafy DT16 i DT17 miały zdjęcie szafki RTV DT01, biała komoda ML02 antracytowej, a szafa Y08 wnętrze szafy Y09 (23.12.2026)
const IRMA = 'https://upload.liveomeble.pl/img/irma-bialy/IM16', bed = ['_B-DM_big.jpg', '_B-B_big.jpg'].map(f => IRMA + f);
const chest = ['-SP_B-DM-o_big.jpg', '_B-DM_big.jpg', '-SP_B-B-o_big.jpg', '_B-B_big.jpg'].map(f => IRMA + f);
const photos = {
  'ML10 D/C/T/SZ KPL': ['a', 'b'].map(x => `https://upload.liveomeble.pl/img/milton/ML10_szary_${x}.jpg`),
  'DT16 D/C/T/K KPL': ['KZ_a', 'KZ_b', 'KZ_c', 'KC_a'].map(x => `https://upload.liveomeble.pl/img/dante/DT16_${x}.jpg`),
  'DT17 D/C/T/SZ KPL': ['SZ_a', 'SZ_a_o', 'SZ_b', 'SZ_b_o'].map(x => `https://upload.liveomeble.pl/img/dante/DT17_${x}.jpg`),
  'ML02 D/C/T/B KPL': ['a', 'a_o', 'b', 'b_o'].map(x => `https://upload.liveomeble.pl/img/milton/ML02_bialy_${x}.jpg`),
  'Y08 DĄB GRANDSON KPL': ['Y08', 'Y08-O'].map(x => `https://upload.liveomeble.pl/img/york/${x}_big.jpg`),
  ...Object.fromEntries([140, 160, 180].flatMap(w => [[`IM16/${w} BI/MAG KPL.`, bed], [`IM16/${w} S.P. KPL.`, chest]])),
};
const same = (a, b) => ascii(a || '').trim() === ascii(b || '').trim();
const ENT = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'" };
const unescape = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === '#'
  ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m);
const shopImages = async url => {
  const s = await get(url);
  const m = /data-product="([^"]+)"/.exec(s);
  if (!m) return [];
  const d = JSON.parse(unescape(m[1]));
  return (d.images || []).sort((a, b) => (b.cover ? 1 : 0) - (a.cover ? 1 : 0) || a.position - b.position)
    .map(im => im.bySize?.large_default_2x?.url ?? im.large?.url).filter(Boolean);
};
// kolor w sklepie bywa zapisany inaczej niż w karcie („Dąb barokowy” = „Dąb Bursztynowy Barokowy”, „Ribeck jasny” = „Ribek Jasny”):
// najpierw dokładnie, potem wszystkie słowa koloru z karty w nazwie ze sklepu (literówka o jedną literę) — tylko jednoznacznie
const lev1 = (a, b) => {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
};
const near = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && lev1(a, b));
const covers = (small, big) => small.length > 0 && small.every(w => big.some(x => near(w, x)));
for (const p of karty.products) {
  // tylko meble, których karta podaje zdjęcia wyłącznie spoza serwerów Liveo (MARGO: Dysk Google); także wariant bez zdjęć
  const offServer = p.variants.some(x => x.photos.length) && p.variants.every(x => x.photos.every(u => !/liveomeble\.pl/.test(u)));
  if (!offServer) continue;
  const items = (ceny?.items || []).filter(it => same(it.collection, p.collection) && same(it.model, p.model));
  const match = new Map(), used = new Set();
  for (const v of p.variants) {
    const it = items.find(x => same(x.body, v.bodyColor) && (!x.front || !v.frontColor || same(x.front, v.frontColor)));
    if (it) { match.set(v, it); used.add(it); }
  }
  for (const v of p.variants.filter(x => !match.has(x))) {
    const t = tokens(v.bodyColor || v.label || '');
    const hits = items.filter(x => !used.has(x) && covers(t, tokens(x.body || '')));
    if (hits.length === 1) { match.set(v, hits[0]); used.add(hits[0]); }
  }
  for (const v of p.variants) {
    const item = match.get(v);
    if (!item) { console.warn(`  ! ${v.symbol}: brak strony w sklepie ze zdjęciami`); continue; }
    const list = await shopImages(item.url).catch(e => { console.warn(`  ! ${v.symbol}: ${e.message}`); return []; });
    if (list.length) photos[v.symbol] = list;
  }
}

// ten sam indeks w innej karcie (ławostół LA15 i stół ST14 są w kartach ALVARO i VENA): gdy zdjęć z jednej karty
// nie ma na serwerze, bierzemy zdjęcia z karty, w której działają — to ten sam mebel
const working = new Map();
for (const p of karty.products) for (const v of p.variants) {
  const ok = v.photos.map(locate).filter(h => h && !h.drive).map(h => h.url);
  if (ok.length && !working.has(v.symbol)) working.set(v.symbol, ok);
}
for (const p of karty.products) for (const v of p.variants) {
  if (photos[v.symbol] || !v.photos.length || v.photos.some(locate) || !working.has(v.symbol)) continue;
  photos[v.symbol] = working.get(v.symbol);
}

const out = {
  checked: new Date().toISOString().slice(0, 10),
  source: 'spis plików upload.liveomeble.pl (/img/, /anim/) i pub.liveomeble.pl (/instrukcje/); zdjęcia wariantów MARGO ze sklepu liveomeble.pl',
  fix, arrangements, animations, photos,
};
writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
console.log(`Linki z kart na serwerach Liveo: ${stats.dzialaja} działa, ${stats.naprawione} naprawionych, ${stats.brak} bez pliku na serwerze`);
console.log(`Z serwera: ${Object.values(arrangements).flat().length} aranżacji w ${Object.keys(arrangements).length} kolekcjach, ${Object.keys(animations).length} animacji 360°; zdjęcia ze sklepu: ${Object.keys(photos).length} wariantów → ${OUT}`);
