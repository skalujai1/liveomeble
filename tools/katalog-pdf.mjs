#!/usr/bin/env node
// Katalog mebli Liveo w PDF (A4 poziomo) z danych strony i zdjęć z public/katalog:
// okładka, spis kolekcji z miniaturami (klikalny), dla każdej kolekcji strona z wizualizacją, strony z meblami
// (zdjęcie, wymiary, kolory, cena jak na stronie: promocja z ceną sprzed obniżki i najniższą z 30 dni, „Cena wkrótce”)
// i strona z kolejnymi aranżacjami. PDF ma zakładki (kolekcje → meble).
//
//   node tools/katalog-pdf.mjs [plik.pdf]     PDF w podanym miejscu (domyślnie katalog-liveo.pdf w bieżącym katalogu)
//   node tools/katalog-pdf.mjs --site         PDF do pobrania ze strony: public/pobierz/katalog-liveo.pdf, obok dane
//                                             (katalog-liveo.json: strony, rozmiar, wydanie) i obrazy okładki, spisu
//                                             kolekcji i strony aranżacji dla sekcji „Pobierz katalog” (CatalogDownload.astro).
//                                             Gdy dane, ceny na dziś, zdjęcia i układ się nie zmieniły, plik zostaje.
//   --force                                   z --site: twórz od nowa mimo braku zmian
//   --optional                                bez Chrome albo zdjęć: ostrzeżenie i kod 0 (sekcja na stronie się nie pokaże)
//
// Wymaga zdjęć w public/katalog (npm run images) i Chrome (CHROME_PATH albo zainstalowany Google Chrome / Chromium).
import { readFileSync, existsSync, writeFileSync, mkdtempSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { priceFor, formatPrice } from '../src/lib/pricing.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PUB = join(ROOT, 'public');
const flags = process.argv.slice(2).filter(a => a.startsWith('--')), rest = process.argv.slice(2).filter(a => !a.startsWith('--'));
const SITE = flags.includes('--site'), OPTIONAL = flags.includes('--optional'), FORCE = flags.includes('--force');
const SITE_DIR = join(PUB, 'pobierz');
const OUT = SITE ? join(SITE_DIR, 'katalog-liveo.pdf') : resolve(rest[0] || 'katalog-liveo.pdf');
const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .find(p => p && existsSync(p));
const skip = why => { console.warn(`Katalog PDF pominięty: ${why}`); process.exit(OPTIONAL ? 0 : 1); };
if (!CHROME) skip('brak Chrome (ustaw CHROME_PATH)');
if (!existsSync(join(PUB, 'katalog'))) skip('brak zdjęć w public/katalog (npm run images)');

const json = f => JSON.parse(readFileSync(join(ROOT, 'src/data', f), 'utf8'));
const products = json('products.json'), collections = json('collections.json'), finishes = json('finishes.json');
const types = json('types.json').sort((a, b) => a.order - b.order), rooms = json('rooms.json'), promotions = json('promotions.json');
const hex = Object.fromEntries(finishes.map(f => [f.id, f.hex]));
const roomName = Object.fromEntries(rooms.map(r => [r.slug, r.name]));
const typeOrder = Object.fromEntries(types.map((t, i) => [t.id, i]));
const NOW = new Date();
const fmt = o => new Intl.DateTimeFormat('pl-PL', { timeZone: 'Europe/Warsaw', ...o }).format(NOW);
const DATE = fmt({ day: 'numeric', month: 'long', year: 'numeric' }), DATE_SHORT = fmt({ day: '2-digit', month: '2-digit', year: 'numeric' });
const EDITION = fmt({ month: 'long', year: 'numeric' }); // „grudzień 2026”

const TMP = mkdtempSync(join(tmpdir(), 'katalog-'));
const jobs = new Map(); // plik źródłowy + rozmiar → JPEG w TMP
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const file = p => pathToFileURL(join(PUB, p)).href;
/** Zdjęcie do PDF: plik webp z public/katalog w szerokości najbliższej `want`, przepisany na JPEG o szerokości `want`
 *  (packshoty na białym tle). Chrome wkłada JPEG do PDF bez przekodowania; webp trafiał tam bezstratnie (290 MB). */
function img(im, want, q = 74) {
  if (!im?.base) return null;
  const ws = [...(im.widths ?? [])].sort((a, b) => a - b);
  const pick = ws.find(w => w >= want) ?? ws.at(-1);
  for (const w of [pick, ...[...ws].reverse()]) {
    const rel = `${im.base}-${w}.webp`;
    if (!existsSync(join(PUB, rel))) continue;
    const out = join(TMP, `${rel.replace(/[^\w-]+/g, '_')}-${want}.jpg`);
    if (!jobs.has(out)) jobs.set(out, { src: join(PUB, rel), want, q });
    return pathToFileURL(out).href;
  }
  return null;
}
const existsImg = im => !!im?.base && (im.widths ?? []).some(w => existsSync(join(PUB, `${im.base}-${w}.webp`)));
const packshot = p => (p?.variants.find(v => v.images?.packshot) ?? p?.variants[0])?.images?.packshot;
/** Do czterech mebli kolekcji, najpierw po jednym z każdego rodzaju (strona otwierająca kolekcji bez zdjęć aranżacji). */
function pieces(list, max = 4) {
  const withImg = list.filter(p => existsImg(packshot(p)));
  const first = [...new Map(withImg.map(p => [p.type, p]).reverse()).values()].reverse();
  return [...first, ...withImg.filter(p => !first.includes(p))].slice(0, max);
}
const num = n => (n == null ? '' : String(n).replace('.', ','));
const dims = p => {
  const d = p.dims ?? {};
  const parts = [d.w != null && `szer. ${num(d.w)}`, d.h != null && `wys. ${num(d.h)}`, d.d != null && `gł. ${num(d.d)}`].filter(Boolean);
  return parts.length ? `${parts.join(' × ')} cm` : '';
};
const plural = (n, one, few, many) => `${n} ${n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many}`;
const word = (n, one, few, many) => plural(n, one, few, many).replace(/^\d+ /, '');
const pad2 = n => String(n).padStart(2, '0');

/** Cena jak na karcie mebla: najtańszy wariant; „od” gdy warianty mają różne ceny. */
function priceHtml(p) {
  const all = p.variants.map(v => ({ v, info: v.basePrice != null ? priceFor(p, v.code, promotions, NOW) : null })).filter(x => x.info?.price != null);
  if (!all.length) return { main: '<span class="price price--soon">Cena wkrótce</span>', note: '' };
  all.sort((a, b) => a.info.price - b.info.price);
  const best = all[0].info, from = new Set(all.map(x => x.info.price)).size > 1 ? '<span class="price__from">od</span> ' : '';
  if (best.regular && best.regular > best.price) {
    return {
      main: `<span class="price price--promo">${from}<strong>${formatPrice(best.price)}</strong> <s>${formatPrice(best.regular)}</s></span>`,
      note: best.lowest30 ? `Najniższa cena z 30 dni przed obniżką: ${formatPrice(best.lowest30)}` : '',
    };
  }
  return { main: `<span class="price">${from}<strong>${formatPrice(best.price)}</strong></span>`, note: '' };
}
const dot = f => { const a = hex[f.front] ?? hex[f.body] ?? '#ccc', b = hex[f.body] ?? a; return `<i class="sw" style="--a:${a};--b:${b}"></i>`; };
const swatches = (list, max = 7) => list.slice(0, max).map(dot).join('') + (list.length > max ? `<span class="sw-more">+${list.length - max}</span>` : '');

// ---------- plan stron ----------
const PER_PAGE = 8;
const colls = [...collections].sort((a, b) => a.name.localeCompare(b.name, 'pl'));
const plan = colls.map(c => {
  const list = products.filter(p => p.collection === c.slug)
    .sort((a, b) => (typeOrder[a.type] ?? 99) - (typeOrder[b.type] ?? 99) || a.name.localeCompare(b.name, 'pl'));
  const arr = c.arrangements ?? [];
  const extra = arr.slice(1, 3).filter(a => existsImg(a));
  // ostatnia strona mebli z jednym rzędem: wolny dół strony zajmuje panorama z kolejnej aranżacji
  const filler = list.length % PER_PAGE > 0 && list.length % PER_PAGE <= 4 ? arr[3] ?? null : null;
  const productPages = Math.ceil(list.length / PER_PAGE);
  return { c, list, extra, filler, productPages, pages: 1 + productPages + (extra.length ? 1 : 0) };
}).filter(x => x.list.length);
// spis kolekcji: 6 rzędów miniatur; do 36 kolekcji w 6 kolumnach, powyżej w 7 (42 na stronie)
const INDEX_COLS = plan.length <= 36 ? 6 : 7, PER_INDEX = INDEX_COLS * 6;
const indexPages = Math.ceil(plan.length / PER_INDEX);
let pageNo = 2 + indexPages; // 1 okładka, potem spis
for (const x of plan) { x.start = pageNo; pageNo += x.pages; }
const TOTAL = pageNo; // ostatnia: tylna okładka
const nProducts = plan.reduce((s, x) => s + x.list.length, 0);
const coverPlan = plan.find(x => x.c.slug === 'dante') ?? plan[0];

const foot = (n, label, mid = '') => `<footer class="foot"><span>Liveo · ${esc(label)}</span><span class="foot__mid">${mid}</span><span class="foot__n">${n}</span></footer>`;
const pages = [];

// ---------- okładka ----------
const coverImg = img(coverPlan.c.arrangements?.[0], 2000, 76);
pages.push(`<section class="page cover">
  ${coverImg ? `<img class="cover__img" src="${coverImg}" alt="">` : ''}
  <div class="cover__shade"></div>
  <div class="cover__frame"></div>
  <header class="cover__top">
    <img class="cover__logo" src="${file('/brand/liveo-logo.svg')}" alt="Liveo Meble">
    <p>Wydanie · ${esc(EDITION)}</p>
  </header>
  <div class="cover__copy">
    <p class="cover__kicker">Katalog mebli</p>
    <h1>Meble do<br>całego domu</h1>
  </div>
  <footer class="cover__bottom">
    <ul>
      <li><b>${plan.length}</b> ${word(plan.length, 'kolekcja', 'kolekcje', 'kolekcji')}</li>
      <li><b>${nProducts}</b> ${word(nProducts, 'mebel', 'meble', 'mebli')}</li>
      <li><b>${TOTAL}</b> ${word(TOTAL, 'strona', 'strony', 'stron')}</li>
    </ul>
    <p>Na okładce: kolekcja ${esc(coverPlan.c.name)}, s. ${coverPlan.start}</p>
  </footer>
</section>`);

// ---------- spis kolekcji z miniaturami ----------
for (let i = 0; i < plan.length; i += PER_INDEX) {
  const tiles = plan.slice(i, i + PER_INDEX).map(x => {
    // kolekcja bez zdjęć aranżacji: miniaturą jest pierwszy mebel na białym tle
    const scene = img(x.c.arrangements?.[0], 400, 70), src = scene ?? img(packshot(x.list[0]), 400, 74);
    return `<li><a href="#k-${x.c.slug}">
      <span class="index__img${scene ? '' : ' index__img--piece'}">${src ? `<img src="${src}" alt="">` : ''}</span>
      <span class="index__row"><span class="index__name">${esc(x.c.name)}</span><span class="index__n">${x.start}</span></span>
    </a></li>`;
  }).join('');
  pages.push(`<section class="page index">
    <header class="index__head">
      <div>
        <p class="kicker">Spis kolekcji</p>
        <h2>${plan.length} ${word(plan.length, 'kolekcja', 'kolekcje', 'kolekcji')} Liveo</h2>
      </div>
      <p class="index__lead">Każdą kolekcję projektujemy jako całość. Meble z jednej kolekcji mają te same kolory i wykończenie, więc urządzisz nimi cały pokój albo kilka pokoi w jednym stylu.</p>
    </header>
    <ol class="index__grid index__grid--${INDEX_COLS}">${tiles}</ol>
    ${foot(2 + i / PER_INDEX, 'Spis kolekcji')}
  </section>`);
}

// ---------- kolekcje ----------
plan.forEach((x, ci) => {
  const { c, list } = x;
  let n = x.start;
  const hero = img(c.arrangements?.[0], 1320, 70);
  const roomsTxt = [...new Set(list.flatMap(p => p.rooms))].map(r => roomName[r]).filter(Boolean).join(', ').toLowerCase();
  const typesTxt = types.filter(t => list.some(p => p.type === t.id)).map(t => t.plural).join(', ').toLowerCase().replace(/\brtv\b/g, 'RTV');
  const pageRange = x.productPages > 1 ? `s. ${x.start + 1}–${x.start + x.productPages}` : `s. ${x.start + 1}`;
  pages.push(`<section class="page opener" id="k-${c.slug}">
    ${hero ? `<div class="opener__media"><img src="${hero}" alt=""></div>` : `<div class="opener__media opener__media--pieces">${pieces(list).map(p => `<figure><img src="${img(packshot(p), 620, 76)}" alt=""></figure>`).join('')}</div>`}
    <div class="opener__copy">
      <p class="kicker">Kolekcja <span>${pad2(ci + 1)} / ${plan.length}</span>${c.isNew ? ' <b>Nowość</b>' : ''}</p>
      <h2 class="opener__name">${esc(c.name)}</h2>
      <p class="opener__tagline">${esc(c.tagline)}</p>
      ${c.description ? `<p class="opener__text">${esc(c.description)}</p>` : ''}
      <dl class="facts">
        <div><dt>Pomieszczenia</dt><dd>${esc(roomsTxt)}</dd></div>
        <div><dt>${plural(list.length, 'mebel', 'meble', 'mebli')}</dt><dd>${esc(typesTxt)}<span class="facts__ref">${pageRange}</span></dd></div>
      </dl>
      <p class="finish-title">${plural(c.finishes.length, 'wersja kolorystyczna', 'wersje kolorystyczne', 'wersji kolorystycznych')}</p>
      <ul class="finish-list${c.finishes.length > 5 ? ' finish-list--2' : ''}">${c.finishes.map(f => `<li>${dot(f)}<span>${esc(f.label)}</span></li>`).join('')}</ul>
    </div>
    ${foot(n, `Kolekcja ${c.name}`)}
  </section>`);
  for (let i = 0; i < list.length; i += PER_PAGE) {
    n++;
    const chunk = list.slice(i, i + PER_PAGE);
    const cards = chunk.map(p => {
      const v = p.variants.find(v => v.images?.packshot) ?? p.variants[0];
      const scene = !!v?.images?.packshotIsScene;
      const src = img(v?.images?.packshot, scene ? 520 : 400, 74);
      const price = priceHtml(p);
      return `<article class="card">
        <div class="card__img${scene ? ' card__img--scene' : ''}">${src ? `<img src="${src}" alt="">` : ''}${p.isNew ? '<span class="tag">Nowość</span>' : ''}</div>
        <h3 class="card__name">${esc(p.name)}</h3>
        <p class="card__dims">${esc(dims(p))}</p>
        <p class="card__colors">${swatches(p.variants.map(v => v.finish ?? {}), 5)}<span>${plural(p.variants.length, 'kolor', 'kolory', 'kolorów')}</span></p>
        <div class="card__buy">
          <p class="card__row">${price.main}${p.delivery72 ? '<span class="card__fast">Dostawa w 72 h</span>' : ''}</p>
          ${price.note ? `<p class="card__omnibus">${price.note}</p>` : ''}
        </div>
      </article>`;
    }).join('');
    const last = i + PER_PAGE >= list.length;
    const fill = last && x.filler ? img(x.filler, 1500, 70) : null;
    pages.push(`<section class="page products">
      <header class="products__head">
        <p class="products__title">Kolekcja <span>${esc(c.name)}</span></p>
        <p class="products__n">${list.length > PER_PAGE ? (chunk.length === 1 ? `Mebel ${i + 1} z ${list.length}` : `Meble ${i + 1}–${i + chunk.length} z ${list.length}`) : plural(list.length, 'mebel', 'meble', 'mebli')}</p>
      </header>
      <div class="grid">${cards}${fill ? `<figure class="filler"><img src="${fill}" alt=""></figure>` : ''}</div>
      ${foot(n, `Kolekcja ${c.name}`, `Sugerowane ceny detaliczne brutto · stan na ${DATE_SHORT}`)}
    </section>`);
  }
  if (x.extra.length) {
    n++;
    const [a, b] = x.extra;
    pages.push(`<section class="page gallery${b ? '' : ' gallery--1'}">
      <figure class="gallery__a"><img src="${img(a, b ? 1080 : 1240, 70)}" alt=""></figure>
      <div class="gallery__side">
        ${b ? `<figure class="gallery__b"><img src="${img(b, 700, 70)}" alt=""></figure>` : ''}
        <div class="gallery__cap">
          <p class="kicker">Aranżacje</p>
          <p class="gallery__name">${esc(c.name)}</p>
          <p class="gallery__ref">Meble tej kolekcji: ${pageRange}</p>
        </div>
      </div>
      ${foot(n, `Kolekcja ${c.name}`)}
    </section>`);
  }
});

// ---------- tylna okładka ----------
pages.push(`<section class="page back">
  <div class="back__frame"></div>
  <img class="back__logo" src="${file('/brand/liveo-logo.svg')}" alt="Liveo Meble">
  <h2>Meble Liveo kupisz w&nbsp;salonach partnerskich</h2>
  <p>Salon blisko siebie, ceny i dostępność kolorów sprawdzisz na <b>liveomeble.pl</b>. Tam też zobaczysz każdy mebel w swoim pokoju dzięki doradcy wnętrz.</p>
  <p class="back__note">Ceny: sugerowane ceny detaliczne brutto z liveomeble.pl, stan na ${esc(DATE)}. Ostateczną cenę, termin dostawy i koszt montażu poda salon. Kolory na zdjęciach mogą się nieco różnić od rzeczywistych, a wizualizacje pokazują przykładowe aranżacje.</p>
</section>`);

const css = `
@font-face { font-family: Inter; src: url(${file('/fonts/inter-pl.woff2')}) format('woff2'); font-weight: 100 900; }
@font-face { font-family: Inter; src: url(${file('/fonts/inter-latin.woff2')}) format('woff2'); font-weight: 100 900; unicode-range: U+0000-00FF; }
@font-face { font-family: Gilda; src: url(${file('/fonts/gilda-display-pl.woff2')}) format('woff2'); }
@font-face { font-family: Gilda; src: url(${file('/fonts/gilda-display-latin.woff2')}) format('woff2'); unicode-range: U+0000-00FF; }
@font-face { font-family: Italiana; src: url(${file('/fonts/italiana-latin.woff2')}) format('woff2'); }
@page { size: 297mm 210mm; margin: 0; }
:root { --ink: #221f1c; --muted: #66615a; --soft: #8a857d; --line: rgba(34,31,28,.14); --paper: #f9f8f6; --linen: #edebe6; --brass: #d2ad78; --brass-ink: #7d5c2e; --dark: #1f1915; --promo: #9e2a35; --green: #2e5440; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font: 400 9.5pt/1.45 Inter, sans-serif; color: var(--ink); background: var(--paper); }
a { color: inherit; text-decoration: none; }
img { display: block; }
.page { position: relative; width: 297mm; height: 210mm; overflow: hidden; break-after: page; background: var(--paper); }
.kicker { font: 600 7pt/1 Inter; letter-spacing: .18em; text-transform: uppercase; color: var(--brass-ink); }
.kicker span { margin-left: 2mm; color: var(--soft); font-weight: 500; letter-spacing: .12em; }
.kicker b { margin-left: 2mm; padding: .7mm 1.6mm; background: var(--green); color: #fff; font-weight: 600; letter-spacing: .1em; }
.foot { position: absolute; left: 14mm; right: 14mm; bottom: 8mm; display: grid; grid-template-columns: 1fr auto 1fr; align-items: baseline; font: 500 6.5pt/1 Inter; letter-spacing: .14em; text-transform: uppercase; color: var(--soft); }
.foot__mid { letter-spacing: .04em; text-transform: none; font-weight: 400; }
.foot__n { justify-self: end; font-variant-numeric: tabular-nums; color: var(--ink); }
.sw { display: inline-block; flex: none; width: 3.4mm; height: 3.4mm; border-radius: 50%; background: linear-gradient(135deg, var(--a) 50%, var(--b) 50%); box-shadow: inset 0 0 0 .2mm rgba(0,0,0,.18); vertical-align: middle; }
.sw-more { font-size: 6.5pt; color: var(--muted); margin-left: .5mm; }

/* okładka */
.cover { background: var(--dark); color: #fff; }
.cover__img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.cover__shade { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(20,15,12,.5) 0%, rgba(20,15,12,0) 26%), linear-gradient(78deg, rgba(20,15,12,.88) 0%, rgba(20,15,12,.55) 38%, rgba(20,15,12,0) 68%), linear-gradient(0deg, rgba(20,15,12,.7) 0%, rgba(20,15,12,0) 34%); }
.cover__frame { position: absolute; inset: 7mm; border: .25mm solid rgba(255,255,255,.34); }
.cover__top { position: absolute; left: 17mm; right: 17mm; top: 16mm; display: flex; justify-content: space-between; align-items: flex-start; }
.cover__logo { width: 40mm; filter: brightness(0) invert(1); }
.cover__top p, .cover__bottom p { font: 500 7pt/1 Inter; letter-spacing: .18em; text-transform: uppercase; color: rgba(255,255,255,.8); }
.cover__copy { position: absolute; left: 17mm; bottom: 50mm; }
.cover__kicker { display: flex; align-items: center; gap: 4mm; font: 600 8pt/1 Inter; letter-spacing: .22em; text-transform: uppercase; color: var(--brass); }
.cover__kicker::after { content: ''; width: 22mm; height: .25mm; background: var(--brass); }
.cover h1 { margin-top: 6mm; max-width: 150mm; font: 400 58pt/.98 Gilda, serif; letter-spacing: -.01em; }
.cover__bottom { position: absolute; left: 17mm; right: 17mm; bottom: 16mm; display: flex; justify-content: space-between; align-items: flex-end; padding-top: 5mm; border-top: .25mm solid rgba(255,255,255,.34); }
.cover__bottom ul { display: flex; gap: 12mm; list-style: none; }
.cover__bottom li { font: 500 7pt/1 Inter; letter-spacing: .16em; text-transform: uppercase; color: rgba(255,255,255,.8); }
.cover__bottom b { display: block; margin-bottom: 1.6mm; font: 400 22pt/1 Gilda, serif; letter-spacing: 0; color: #fff; }

/* spis kolekcji */
.index { padding: 13mm 14mm 0; }
.index__head { display: flex; justify-content: space-between; align-items: flex-end; gap: 20mm; height: 22mm; padding-bottom: 5mm; border-bottom: .25mm solid var(--line); }
.index__head h2 { margin-top: 3mm; font: 400 25pt/1 Gilda, serif; }
.index__lead { max-width: 118mm; font-size: 8.5pt; line-height: 1.5; color: var(--muted); }
.index__grid { list-style: none; display: grid; grid-template-columns: repeat(6, 1fr); gap: 3.6mm 5mm; margin-top: 6mm; }
.index__grid a { display: block; }
.index__img { display: block; height: 17mm; background: var(--linen); overflow: hidden; }
.index__img img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 62%; }
.index__grid--7 { grid-template-columns: repeat(7, 1fr); gap: 3.6mm 4mm; }
.index__img--piece { background: #fff; }
.index__img--piece img { object-fit: contain; object-position: 50% 50%; padding: 1.5mm; }
.index__row { display: flex; justify-content: space-between; align-items: baseline; padding-top: 1.5mm; }
.index__name { font: 400 10.5pt/1 Italiana, Gilda, serif; letter-spacing: .03em; }
.index__n { font: 500 7pt/1 Inter; font-variant-numeric: tabular-nums; color: var(--soft); }

/* strona kolekcji */
.opener { display: grid; grid-template-columns: 186mm 1fr; }
.opener__media { height: 210mm; background: var(--linen); }
.opener__media img { width: 100%; height: 100%; object-fit: cover; }
.opener__media--pieces { display: flex; flex-wrap: wrap; align-content: center; justify-content: center; gap: 16mm 12mm; padding: 0 16mm; background: #fff; }
.opener__media--pieces figure { display: flex; align-items: center; justify-content: center; width: 70mm; height: 62mm; }
.opener__media--pieces img { width: auto; height: auto; max-width: 100%; max-height: 100%; object-fit: contain; }
.opener__copy { padding: 19mm 14mm 20mm 12mm; }
.opener .foot > :not(.foot__n) { visibility: hidden; }
.opener__name { margin: 5mm 0 5mm; font: 400 42pt/.95 Italiana, Gilda, serif; letter-spacing: .01em; }
.opener__tagline { font: 400 11pt/1.4 Gilda, serif; }
.opener__text { margin-top: 3.5mm; font-size: 8pt; line-height: 1.55; color: var(--muted); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 7; overflow: hidden; }
.facts { margin-top: 6mm; border-top: .25mm solid var(--line); }
.facts div { display: grid; grid-template-columns: 24mm 1fr; gap: 2mm; padding: 2.4mm 0; border-bottom: .25mm solid var(--line); font-size: 8pt; line-height: 1.45; }
.facts dt { color: var(--muted); }
.facts__ref { margin-left: 1.5mm; color: var(--soft); white-space: nowrap; }
.finish-title { margin-top: 6mm; font: 600 6.5pt/1 Inter; letter-spacing: .16em; text-transform: uppercase; color: var(--soft); }
.finish-list { list-style: none; margin-top: 2.6mm; display: grid; gap: 1.5mm 4mm; font-size: 7.5pt; line-height: 1.25; }
.finish-list--2 { grid-template-columns: 1fr 1fr; font-size: 7pt; }
.finish-list li { display: flex; align-items: center; gap: 1.8mm; }

/* meble */
.products { padding: 12mm 14mm 0; }
.products__head { display: flex; justify-content: space-between; align-items: baseline; height: 11mm; border-bottom: .25mm solid var(--line); }
.products__title { font: 400 13pt/1 Gilda, serif; color: var(--muted); }
.products__title span { margin-left: 1mm; font: 400 17pt/1 Italiana, Gilda, serif; letter-spacing: .03em; color: var(--ink); }
.products__n { font: 500 6.5pt/1 Inter; letter-spacing: .14em; text-transform: uppercase; color: var(--soft); }
.grid { display: grid; grid-template-columns: repeat(4, 1fr); grid-template-rows: repeat(2, 80mm); gap: 5mm 6mm; margin-top: 6mm; }
.card { display: flex; flex-direction: column; min-width: 0; }
.card__img { position: relative; flex: none; height: 46mm; background: #fff; display: flex; align-items: center; justify-content: center; overflow: hidden; }
.card__img img { width: auto; height: auto; max-width: 56mm; max-height: 38mm; }
.card__img--scene img { width: 100%; height: 100%; max-width: none; max-height: none; object-fit: cover; }
.tag { position: absolute; left: 2mm; top: 2mm; padding: .8mm 1.6mm; background: var(--green); color: #fff; font: 600 5.5pt/1 Inter; letter-spacing: .12em; text-transform: uppercase; }
.card__name { margin-top: 2.6mm; font: 400 10.5pt/1.2 Gilda, serif; }
.card__dims { margin-top: 1mm; font-size: 7pt; color: var(--muted); }
.card__colors { margin-top: 1.6mm; display: flex; align-items: center; gap: .8mm; font-size: 7pt; color: var(--muted); }
.card__colors span:last-child { margin-left: 1.2mm; }
.card__buy { margin-top: auto; padding-top: 2mm; border-top: .25mm solid var(--line); }
.card__row { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; }
.price { font-size: 10.5pt; white-space: nowrap; }
.price strong { font-weight: 600; }
.price--promo strong { color: var(--promo); }
.price s { margin-left: .8mm; font-size: 7.5pt; color: var(--muted); }
.price__from { font-size: 7.5pt; color: var(--muted); }
.price--soon { font-size: 8pt; color: var(--soft); }
.card__fast { display: inline-flex; align-items: center; gap: 1.1mm; font: 500 6.5pt/1 Inter; color: var(--green); white-space: nowrap; }
.card__fast::before { content: ''; width: 1.3mm; height: 1.3mm; border-radius: 50%; background: var(--green); }
.card__omnibus { margin-top: .9mm; font-size: 6pt; line-height: 1.2; color: var(--muted); }
.filler { grid-column: 1 / -1; grid-row: 2; overflow: hidden; background: var(--linen); }
.filler img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 58%; }

/* aranżacje */
.gallery { padding: 12mm 14mm 18mm; display: grid; grid-template-columns: 168mm 1fr; gap: 7mm; }
.gallery figure { overflow: hidden; background: var(--linen); }
.gallery img { width: 100%; height: 100%; object-fit: cover; }
.gallery__side { display: flex; flex-direction: column; min-height: 0; }
.gallery__b { height: 112mm; flex: none; }
.gallery__cap { margin-top: auto; padding-top: 5mm; border-top: .25mm solid var(--line); }
.gallery__name { margin: 3.5mm 0 2.5mm; font: 400 26pt/1 Italiana, Gilda, serif; letter-spacing: .02em; }
.gallery__ref { font-size: 8pt; color: var(--muted); }
.gallery--1 { grid-template-columns: 196mm 1fr; }

/* tylna okładka */
.back { background: var(--dark); color: #fff; padding: 0 0 0 40mm; display: flex; flex-direction: column; justify-content: center; }
.back__frame { position: absolute; inset: 7mm; border: .25mm solid rgba(255,255,255,.2); }
.back__logo { width: 38mm; filter: brightness(0) invert(1); margin-bottom: 12mm; }
.back h2 { max-width: 165mm; font: 400 30pt/1.08 Gilda, serif; }
.back p { margin-top: 7mm; max-width: 150mm; font-size: 11pt; line-height: 1.55; color: rgba(255,255,255,.85); }
.back b { color: var(--brass); font-weight: 500; }
.back .back__note { margin-top: 14mm; padding-top: 5mm; border-top: .25mm solid rgba(255,255,255,.2); font-size: 7.5pt; color: rgba(255,255,255,.55); }
`;

const html = `<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>Katalog mebli Liveo — ${esc(EDITION)}</title><style>${css}</style></head><body>${pages.join('\n')}</body></html>`;

// --site: ten sam katalog (dane, ceny na dziś, zdjęcia, układ) → plik zostaje, a „stan na” to dzień, w którym powstał.
// Inaczej każda budowa dawałaby inny plik 18 MB (data, znaczniki czasu w PDF) i każde wdrożenie odkładałoby go w historii gita.
const SITE_IMAGES = ['okladka-640', 'okladka-1280', 'spis-480', 'spis-960', 'aranzacje-480', 'aranzacje-960'].map(n => `katalog-${n}.webp`);
const fingerprint = createHash('sha256')
  .update(html.replaceAll(pathToFileURL(TMP).href, '').replaceAll(DATE_SHORT, '').replaceAll(esc(DATE), ''))
  .update(JSON.stringify([...jobs.values()].map(j => [j.src.slice(PUB.length), statSync(j.src).size, j.want, j.q])))
  .digest('hex').slice(0, 16);
if (SITE && !FORCE) {
  try {
    const m = JSON.parse(readFileSync(join(SITE_DIR, 'katalog-liveo.json'), 'utf8'));
    if (m.fingerprint === fingerprint && [m.file, ...SITE_IMAGES].every(f => existsSync(join(SITE_DIR, f)))) {
      console.log(`Katalog PDF bez zmian (${m.pages} stron, stan na ${m.date}); --force tworzy go od nowa.`);
      process.exit(0);
    }
  } catch { /* brak albo stary plik danych: tworzymy katalog */ }
}

// zdjęcia → JPEG w rozmiarze strony
const queue = [...jobs.entries()];
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let j; (j = queue.shift());) {
    const [out, { src, want, q }] = j;
    await sharp(src).resize({ width: want, withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: true }).toFile(out);
  }
}));
const htmlPath = join(TMP, 'katalog.html');
writeFileSync(htmlPath, html);

let report = { missing: [], overflow: [] };
try {
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--allow-file-access-from-files', ...(process.env.CI ? ['--no-sandbox'] : [])] });
  const ctx = await browser.newContext({ viewport: { width: 1123, height: 794 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load', timeout: 300000 });
  await page.evaluate(() => document.fonts.ready);
  // kontrola składu: brakujące zdjęcia i treść, która nie mieści się na stronie albo w karcie mebla
  report = await page.evaluate(() => {
    const out = { missing: [], overflow: [] };
    for (const i of document.images) if (!i.complete || !i.naturalWidth) out.missing.push(i.src.split('/').pop());
    [...document.querySelectorAll('.page')].forEach((pg, n) => {
      const box = pg.getBoundingClientRect();
      for (const el of pg.querySelectorAll('.opener__copy > :last-child, .card, .index__grid, .gallery__cap, .foot')) {
        const r = el.getBoundingClientRect();
        const kids = el.classList.contains('card') ? [...el.children].at(-1).getBoundingClientRect().bottom - r.bottom : 0;
        const footTop = pg.querySelector('.foot')?.getBoundingClientRect().top ?? box.bottom;
        if (r.bottom > box.bottom + 1 || kids > 1 || (!el.classList.contains('foot') && r.bottom > footTop - 4)) { out.overflow.push(`s. ${n + 1} (${el.className.split(' ')[0]})`); break; }
      }
    });
    return out;
  });
  mkdirSync(dirname(OUT), { recursive: true });
  await page.pdf({ path: OUT, width: '297mm', height: '210mm', printBackground: true, preferCSSPageSize: true, outline: true, tagged: true });
  
  if (SITE) {
    // obrazy dla sekcji na stronie: okładka, spis kolekcji (mozaika zdjęć) i strona aranżacji kolekcji z okładki
    const shot = async (index, name, widths) => {
      const buf = await page.locator('.page').nth(index).screenshot({ type: 'png' });
      for (const w of widths) await sharp(buf).resize({ width: w }).webp({ quality: 78 }).toFile(join(SITE_DIR, `${name}-${w}.webp`));
    };
    await shot(0, 'katalog-okladka', [640, 1280]);
    await shot(1, 'katalog-spis', [480, 960]);
    // strona aranżacji leży za stronami mebli; kolekcja bez niej → strona otwierająca
    await shot(coverPlan.start - 1 + (coverPlan.extra.length ? 1 + coverPlan.productPages : 0), 'katalog-aranzacje', [480, 960]);
    writeFileSync(join(SITE_DIR, 'katalog-liveo.json'), JSON.stringify({
      file: 'katalog-liveo.pdf', bytes: statSync(OUT).size, pages: pages.length, collections: plan.length, products: nProducts,
      edition: EDITION, date: NOW.toISOString().slice(0, 10), ratio: [297, 210], fingerprint,
    }, null, 1) + '\n');
  }
  await browser.close();
} catch (e) {
  // --optional (budowa strony): błąd przeglądarki nie zatrzymuje budowy; bez pliku .json sekcja na stronie się nie pokaże
  if (!OPTIONAL) throw e;
  skip(`błąd przeglądarki: ${String(e.message ?? e).split('\n')[0]}`);
}

console.log(`Katalog: ${OUT} — ${pages.length} stron (plan ${TOTAL}), ${plan.length} kolekcji, ${nProducts} mebli, ${(statSync(OUT).size / 1048576).toFixed(1)} MB; HTML: ${htmlPath}`);
if (report.missing.length) console.warn(`Brak ${report.missing.length} zdjęć, np. ${report.missing.slice(0, 3).join(', ')}`);
if (report.overflow.length) console.warn(`Treść nie mieści się: ${report.overflow.slice(0, 12).join('; ')}${report.overflow.length > 12 ? ` … (${report.overflow.length})` : ''}`);
if (pages.length !== TOTAL) { console.error('Liczba stron nie zgadza się z planem (numery w spisie byłyby błędne).'); process.exit(1); }
