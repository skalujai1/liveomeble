#!/usr/bin/env node
// Katalog mebli Liveo w PDF (A4 poziomo) z danych strony i zdjęć z public/katalog:
// okładka, spis kolekcji z numerami stron, dla każdej kolekcji strona z wizualizacją, strony z meblami
// (zdjęcie, wymiary, kolory, cena jak na stronie: promocja z ceną sprzed obniżki i najniższą z 30 dni, „Cena wkrótce”)
// i strona z kolejnymi aranżacjami.
//
//   node tools/katalog-pdf.mjs [plik.pdf]          (domyślnie katalog-liveo.pdf w bieżącym katalogu)
//
// Wymaga zdjęć w public/katalog (npm run build albo node tools/data/fetch-images.mjs) i Chrome
// (CHROME_PATH, domyślnie Google Chrome z /Applications).
import { readFileSync, existsSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { priceFor, formatPrice } from '../src/lib/pricing.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PUB = join(ROOT, 'public');
const OUT = resolve(process.argv[2] || 'katalog-liveo.pdf');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const json = f => JSON.parse(readFileSync(join(ROOT, 'src/data', f), 'utf8'));
const products = json('products.json'), collections = json('collections.json'), finishes = json('finishes.json');
const types = json('types.json').sort((a, b) => a.order - b.order), rooms = json('rooms.json'), promotions = json('promotions.json');
const hex = Object.fromEntries(finishes.map(f => [f.id, f.hex]));
const roomName = Object.fromEntries(rooms.map(r => [r.slug, r.name]));
const typeOrder = Object.fromEntries(types.map((t, i) => [t.id, i]));
const NOW = new Date();
const DATE = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Warsaw' }).format(NOW);
const MONTH = new Intl.DateTimeFormat('pl-PL', { month: 'long', year: 'numeric', timeZone: 'Europe/Warsaw' }).format(NOW);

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
const num = n => (n == null ? '' : String(n).replace('.', ','));
const dims = p => {
  const d = p.dims ?? {};
  const parts = [d.w != null && `szer. ${num(d.w)}`, d.h != null && `wys. ${num(d.h)}`, d.d != null && `gł. ${num(d.d)}`].filter(Boolean);
  return parts.length ? `${parts.join(' × ')} cm` : '';
};
const plural = (n, one, few, many) => `${n} ${n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many}`;

/** Cena jak na karcie mebla: najtańszy wariant; „od” gdy warianty mają różne ceny. */
function priceHtml(p) {
  const all = p.variants.map(v => ({ v, info: v.basePrice != null ? priceFor(p, v.code, promotions, NOW) : null })).filter(x => x.info?.price != null);
  if (!all.length) return '<p class="price price--soon">Cena wkrótce</p>';
  all.sort((a, b) => a.info.price - b.info.price);
  const best = all[0].info, from = new Set(all.map(x => x.info.price)).size > 1 ? '<span class="price__from">od</span> ' : '';
  if (best.regular && best.regular > best.price) {
    return `<p class="price price--promo">${from}<strong>${formatPrice(best.price)}</strong> <s>${formatPrice(best.regular)}</s></p>`
      + (best.lowest30 ? `<p class="price__omnibus">Najniższa cena z 30 dni przed obniżką: ${formatPrice(best.lowest30)}</p>` : '');
  }
  return `<p class="price">${from}<strong>${formatPrice(best.price)}</strong></p>`;
}
function swatches(list, max = 7) {
  const dots = list.slice(0, max).map(f => {
    const a = hex[f.front] ?? hex[f.body] ?? '#ccc', b = hex[f.body] ?? a;
    return `<i class="sw" style="--a:${a};--b:${b}"></i>`;
  }).join('');
  return dots + (list.length > max ? `<span class="sw-more">+${list.length - max}</span>` : '');
}

// ---------- strony ----------
const PER_PAGE = 8;
const colls = [...collections].sort((a, b) => a.name.localeCompare(b.name, 'pl'));
const plan = colls.map(c => {
  const list = products.filter(p => p.collection === c.slug)
    .sort((a, b) => (typeOrder[a.type] ?? 99) - (typeOrder[b.type] ?? 99) || a.name.localeCompare(b.name, 'pl'));
  const extra = (c.arrangements ?? []).slice(1, 3).filter(a => img(a, 1150, 70));
  return { c, list, extra, pages: 1 + Math.ceil(list.length / PER_PAGE) + (extra.length ? 1 : 0) };
}).filter(x => x.list.length);
let pageNo = 3; // 1 okładka, 2 spis
for (const x of plan) { x.start = pageNo; pageNo += x.pages; }
const total = pageNo; // + tylna okładka
const nProducts = plan.reduce((s, x) => s + x.list.length, 0);

const foot = (n, label) => `<footer class="foot"><span>LIVEO · ${esc(label)}</span><span>${n}</span></footer>`;
const pages = [];
const coverImg = img((colls.find(c => c.slug === 'dante') ?? colls[0]).arrangements?.[0], 2200, 78);
pages.push(`<section class="page cover">
  ${coverImg ? `<img class="cover__img" src="${coverImg}" alt="">` : ''}
  <div class="cover__shade"></div>
  <img class="cover__logo" src="${file('/brand/liveo-logo.svg')}" alt="Liveo">
  <div class="cover__copy">
    <p class="kicker">Katalog mebli · ${esc(MONTH)}</p>
    <h1>Meble do całego domu</h1>
    <p class="cover__meta">${plural(plan.length, 'kolekcja', 'kolekcje', 'kolekcji')} · ${plural(nProducts, 'mebel', 'meble', 'mebli')} · polska produkcja</p>
  </div>
</section>`);

pages.push(`<section class="page toc">
  <header class="toc__head"><p class="kicker">Spis treści</p><h2>Kolekcje Liveo</h2>
  <p class="lead">Każdą kolekcję projektujemy jako całość: meble z jednej kolekcji mają te same kolory i wykończenie, więc urządzisz nimi cały pokój albo kilka pokoi w jednym stylu.</p></header>
  <ol class="toc__list">${plan.map(x => `<li><span class="toc__name">${esc(x.c.name)}</span><span class="toc__dots"></span><span class="toc__n">${x.start}</span></li>`).join('')}</ol>
  ${foot(2, 'Spis treści')}
</section>`);

for (const x of plan) {
  const { c, list } = x;
  let n = x.start;
  const hero = img(c.arrangements?.[0], 1500, 72);
  const roomsTxt = [...new Set(list.flatMap(p => p.rooms))].map(r => roomName[r]).filter(Boolean).join(', ').toLowerCase();
  pages.push(`<section class="page opener">
    <div class="opener__media">${hero ? `<img src="${hero}" alt="">` : ''}</div>
    <div class="opener__copy">
      <p class="kicker">Kolekcja${c.isNew ? ' · <b>Nowość</b>' : ''}</p>
      <h2 class="opener__name">${esc(c.name)}</h2>
      <p class="opener__tagline">${esc(c.tagline)}</p>
      ${c.description ? `<p class="opener__text">${esc(c.description)}</p>` : ''}
      <dl class="facts">
        <div><dt>Pomieszczenia</dt><dd>${esc(roomsTxt)}</dd></div>
        <div><dt>Meble</dt><dd>${list.length}</dd></div>
        <div><dt>Kolory</dt><dd><span class="facts__sw">${swatches(c.finishes, 6)}</span> ${plural(c.finishes.length, 'wersja', 'wersje', 'wersji')}</dd></div>
      </dl>
      <ul class="finish-list">${c.finishes.map(f => `<li>${esc(f.label)}</li>`).join('')}</ul>
    </div>
    ${foot(n, `Kolekcja ${c.name}`)}
  </section>`);
  for (let i = 0; i < list.length; i += PER_PAGE) {
    n++;
    const cards = list.slice(i, i + PER_PAGE).map(p => {
      const v = p.variants.find(v => v.images?.packshot) ?? p.variants[0];
      const src = img(v?.images?.packshot, 420, 78);
      const fin = p.variants.map(v => v.finish ?? {});
      return `<article class="card">
        <div class="card__img">${src ? `<img src="${src}" alt="">` : ''}${p.isNew ? '<span class="tag">Nowość</span>' : ''}</div>
        <h3 class="card__name">${esc(p.name)}</h3>
        <p class="card__dims">${esc(dims(p))}</p>
        <p class="card__colors">${swatches(fin, 5)} <span>${plural(p.variants.length, 'kolor', 'kolory', 'kolorów')}</span></p>
        ${priceHtml(p)}
        ${p.delivery72 ? '<p class="card__fast">● Dostawa w 72 h</p>' : ''}
      </article>`;
    }).join('');
    pages.push(`<section class="page products">
      <header class="products__head"><h2>Kolekcja <span>${esc(c.name)}</span></h2>${list.length > PER_PAGE ? `<p>${Math.floor(i / PER_PAGE) + 1} / ${Math.ceil(list.length / PER_PAGE)}</p>` : ''}</header>
      <div class="grid">${cards}</div>
      ${foot(n, `Kolekcja ${c.name}`)}
    </section>`);
  }
  if (x.extra.length) {
    n++;
    pages.push(`<section class="page gallery gallery--${x.extra.length}">
      ${x.extra.map(a => `<figure><img src="${img(a, 1150, 70)}" alt=""></figure>`).join('')}
      <p class="gallery__cap">Aranżacje z kolekcji ${esc(c.name)}</p>
      ${foot(n, `Kolekcja ${c.name}`)}
    </section>`);
  }
}

pages.push(`<section class="page back">
  <img class="back__logo" src="${file('/brand/liveo-logo.svg')}" alt="Liveo">
  <h2>Meble Liveo kupisz w salonach partnerskich</h2>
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
* { box-sizing: border-box; margin: 0; padding: 0; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font: 400 9.5pt/1.45 Inter, sans-serif; color: #221f1c; background: #f9f8f6; }
.page { position: relative; width: 297mm; height: 210mm; overflow: hidden; break-after: page; background: #f9f8f6; }
.kicker { font: 600 7.5pt/1 Inter; letter-spacing: .16em; text-transform: uppercase; color: #7d5c2e; }
.kicker b { color: #2e5440; }
.foot { position: absolute; left: 14mm; right: 14mm; bottom: 8mm; display: flex; justify-content: space-between; font: 500 7pt/1 Inter; letter-spacing: .12em; text-transform: uppercase; color: #8a857d; }
img { display: block; }
/* okładka */
.cover { background: #1f1915; color: #fff; }
.cover__img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.cover__shade { position: absolute; inset: 0; background: linear-gradient(90deg, rgba(20,15,12,.82) 0%, rgba(20,15,12,.5) 45%, rgba(20,15,12,0) 75%); }
.cover__logo { position: absolute; left: 16mm; top: 15mm; width: 42mm; filter: brightness(0) invert(1); }
.cover__copy { position: absolute; left: 16mm; bottom: 20mm; max-width: 150mm; }
.cover__copy .kicker { color: #d2ad78; }
.cover h1 { margin: 5mm 0 4mm; font: 400 44pt/1.02 Gilda, serif; }
.cover__meta { font: 400 11pt/1.4 Inter; color: rgba(255,255,255,.85); }
/* spis */
.toc { padding: 16mm 16mm 18mm; display: grid; grid-template-columns: 82mm 1fr; gap: 14mm; }
.toc__head h2 { margin: 4mm 0 5mm; font: 400 28pt/1.05 Gilda, serif; }
.lead { font-size: 10.5pt; color: #66615a; }
.toc__list { list-style: none; columns: 3; column-gap: 9mm; padding-top: 2mm; }
.toc__list li { display: flex; align-items: baseline; gap: 2mm; padding: 1.55mm 0; border-bottom: .2mm solid rgba(34,31,28,.12); break-inside: avoid; }
.toc__name { font: 400 13pt/1 Italiana, Gilda, serif; letter-spacing: .02em; }
.toc__dots { flex: 1; }
.toc__n { font: 500 8.5pt/1 Inter; font-variant-numeric: tabular-nums; color: #66615a; }
/* strona kolekcji */
.opener { display: grid; grid-template-columns: 190mm 1fr; }
.opener__media { position: relative; height: 210mm; background: #edebe6; }
.opener__media img { width: 100%; height: 100%; object-fit: cover; }
.opener__copy { padding: 18mm 13mm 20mm 11mm; display: flex; flex-direction: column; gap: 4mm; }
.opener__name { font: 400 40pt/0.95 Italiana, Gilda, serif; letter-spacing: .01em; margin-top: 1mm; }
.opener__tagline { font: 400 11pt/1.4 Gilda, serif; }
.opener__text { font-size: 8.5pt; color: #66615a; }
.facts { margin-top: 2mm; border-top: .25mm solid rgba(34,31,28,.14); }
.facts div { display: grid; grid-template-columns: 25mm 1fr; gap: 2mm; padding: 2.2mm 0; border-bottom: .25mm solid rgba(34,31,28,.14); font-size: 8.5pt; }
.facts dt { color: #66615a; }
.facts dd { display: flex; align-items: center; gap: 2mm; flex-wrap: wrap; }
.facts__sw { display: inline-flex; gap: 1mm; }
.finish-list { list-style: none; font-size: 7.5pt; color: #66615a; columns: 1; }
.finish-list li { padding: .5mm 0; }
.sw { display: inline-block; width: 3.6mm; height: 3.6mm; border-radius: 50%; background: linear-gradient(135deg, var(--a) 50%, var(--b) 50%); box-shadow: inset 0 0 0 .2mm rgba(0,0,0,.18); vertical-align: middle; }
.sw-more { font-size: 7pt; color: #66615a; margin-left: .5mm; }
/* meble */
.products { padding: 12mm 14mm 16mm; }
.products__head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 6mm; padding-bottom: 3mm; border-bottom: .25mm solid rgba(34,31,28,.14); }
.products__head h2 { font: 400 15pt/1 Gilda, serif; }
.products__head h2 span { font-family: Italiana, Gilda, serif; font-size: 18pt; letter-spacing: .02em; }
.products__head p { font: 500 7.5pt/1 Inter; color: #8a857d; letter-spacing: .1em; }
.grid { display: grid; grid-template-columns: repeat(4, 1fr); grid-template-rows: repeat(2, 77mm); gap: 6mm 7mm; }
.card { display: flex; flex-direction: column; gap: 1.2mm; min-width: 0; }
.card__img { position: relative; height: 38mm; background: #fff; display: flex; align-items: center; justify-content: center; margin-bottom: 1.5mm; overflow: hidden; }
.card__img img { width: auto; height: auto; max-width: 56mm; max-height: 32mm; }
.tag { position: absolute; left: 2mm; top: 2mm; padding: .8mm 1.6mm; background: #2e5440; color: #fff; font: 600 6pt/1 Inter; letter-spacing: .1em; text-transform: uppercase; }
.card__name { font: 400 10.5pt/1.2 Gilda, serif; }
.card__dims { font-size: 7.5pt; color: #66615a; }
.card__colors { display: flex; align-items: center; gap: .8mm; font-size: 7.5pt; color: #66615a; }
.card__colors span:last-child { margin-left: 1mm; }
.price { font-size: 10pt; margin-top: auto; }
.price strong { font-weight: 600; }
.price--promo strong { color: #9e2a35; }
.price s { font-size: 8pt; color: #66615a; margin-left: 1mm; }
.price__from { font-size: 8pt; color: #66615a; }
.price--soon { font-size: 8.5pt; color: #66615a; font-style: italic; }
.price__omnibus { font-size: 6.5pt; color: #66615a; }
.card__fast { font-size: 7pt; color: #2e5440; }
/* aranżacje */
.gallery { padding: 12mm 14mm 16mm; display: grid; gap: 6mm; grid-template-rows: 1fr auto; }
.gallery--2 { grid-template-columns: 1fr 1fr; }
.gallery figure { overflow: hidden; background: #edebe6; }
.gallery img { width: 100%; height: 100%; object-fit: cover; }
.gallery__cap { grid-column: 1 / -1; font: 400 10pt/1 Gilda, serif; color: #66615a; }
/* tył */
.back { background: #1f1915; color: #fff; padding: 0 40mm; display: flex; flex-direction: column; justify-content: center; gap: 6mm; }
.back__logo { width: 40mm; filter: brightness(0) invert(1); margin-bottom: 4mm; }
.back h2 { font: 400 26pt/1.1 Gilda, serif; max-width: 170mm; }
.back p { font-size: 11pt; color: rgba(255,255,255,.85); max-width: 170mm; }
.back b { color: #d2ad78; font-weight: 500; }
.back__note { font-size: 8pt !important; color: rgba(255,255,255,.55) !important; margin-top: 6mm; }
`;

const html = `<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>Katalog mebli Liveo</title><style>${css}</style></head><body>${pages.join('\n')}</body></html>`;
const queue = [...jobs.entries()];
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let j; (j = queue.shift());) {
    const [out, { src, want, q }] = j;
    await sharp(src).resize({ width: want, withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: true }).toFile(out);
  }
}));
const htmlPath = join(TMP, 'katalog.html');
writeFileSync(htmlPath, html);
const browser = await chromium.launch({ executablePath: CHROME, args: ['--allow-file-access-from-files'] });
const page = await browser.newPage();
await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load', timeout: 300000 });
await page.evaluate(() => document.fonts.ready);
const missing = await page.evaluate(() => [...document.images].filter(i => !i.complete || !i.naturalWidth).map(i => i.src));
await page.pdf({ path: OUT, width: '297mm', height: '210mm', printBackground: true, preferCSSPageSize: true });
await browser.close();
console.log(`Katalog: ${OUT} — ${pages.length} stron (plan ${total}), ${plan.length} kolekcji, ${nProducts} mebli; HTML: ${htmlPath}`);
if (missing.length) console.log(`Brak ${missing.length} zdjęć, np. ${missing.slice(0, 3).join(', ')}`);
