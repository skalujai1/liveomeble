#!/usr/bin/env node
// Podział tekstów źródłowych na części do tłumaczenia → tools/i18n/parts/ (+ parts/index.json).
//
//   node tools/i18n/split.mjs [--words 4500]
//
// Tłumaczymy dane i treści (src/data, src/content), a nie gotowy HTML: alty, opisy meta, JSON-LD i tytuły stron
// składają się z tych samych danych, więc przy budowie wersji językowej przetłumaczą się same.
//   part-01 słowniczek: krótkie teksty (kolory, rodzaje mebli, nazwy produktów, etykiety) — tłumaczony jako pierwszy,
//           kolejne części dostają go jako słownik, żeby „dąb evoke” wszędzie brzmiał tak samo,
//   dalej:  opisy produktów (grupami według kolekcji), teksty stron (src/content/pages), wpisy bloga i strony prawne (.md).
// Pominięte: salony (resellers.json — nazwy i adresy) i kody pocztowe. Napisy interfejsu z komponentów zbieramy
// osobno po zbudowaniu wersji językowej (tools/i18n/extract.mjs na jej dist/) — to ostatnia, mała część.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(ROOT, 'tools/i18n/parts');
const args = process.argv.slice(2);
const WORDS = Number(args[args.indexOf('--words') + 1]) || 4500;
const SKIP_FILES = /(resellers|postcodes)\.json$/;
export const SKIP_KEYS = /^(@.*|_.*|comment|note|uwaga|group|status|source|jsonLd|schema|style|heroRoom|room|assistantKey|variant|autocomplete|inputmode|groupBy|param|showIf|id|slug|sku|ean|gtin|code|key|type|collection|layout|rooms|base|url|href|src|image|images|icon|lat|lng|lon|postcode|phone|email|www|nip|finish|body|front|accent|widths|w|h|d|features|startsAt|endsAt|date|updated|published)$/i;

const LETTER = /[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]/;
/** Tekst dla człowieka (nie klucz, adres, kod produktu). */
export function human(s) {
  const t = String(s).trim();
  if (!t || !LETTER.test(t)) return false;
  if (/^(https?:|mailto:|tel:|\/|#|data:)/i.test(t)) return false;
  if (/^[A-Z0-9][A-Z0-9 .,\/×x+\-–_()]*$/.test(t)) return false; // DANTE, DT12, AS01 D/C KPL
  if (/^[a-z0-9-]+$/.test(t) && !/^[a-ząćęłńóśźż]{3,}$/.test(t)) return false; // slug-i i klucze (ale „mat”, „biały” zostają)
  if (/^[\d\s.,×x%+\-–]+(cm|mm|kg|m|zł)?$/i.test(t)) return false;
  if (/^\{\w+\}$/.test(t) || /^\d{4}-\d\d-\d\d/.test(t) || /^[^\s@]+@[^\s@]+\.[a-z]+$/i.test(t)) return false; // {name}, daty, e-maile
  if (/^[A-Z][a-z]+[A-Z]\w*$/.test(t)) return false; // typy schema.org: AboutPage, BreadcrumbList
  return true;
}
/** Wszystkie teksty z pliku JSON (z pominięciem kluczy technicznych). */
/** Czy tekst pod tym kluczem idzie do tłumaczenia (bez kluczy technicznych i identyfikatorów pól). */
export const wanted = (s, key) => !SKIP_KEYS.test(key) && human(s) && !(/^(name|value|region)$/.test(key) && /^[a-z][a-zA-Z0-9_]*$/.test(s));
export function collect(v, onStr, key = '') {
  if (typeof v === 'string') { if (wanted(v, key)) onStr(v, key); }
  else if (Array.isArray(v)) v.forEach(x => collect(x, onStr, key));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!SKIP_KEYS.test(k)) collect(x, onStr, k);
}
const words = s => String(s).replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
const list = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? list(join(d, e.name)) : [join(d, e.name)]);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = [...list(join(ROOT, 'src/data')), ...list(join(ROOT, 'src/content'))].filter(f => /\.json$/.test(f) && !SKIP_FILES.test(f)).sort();
  const seen = new Map(); // tekst → { file, key, group }
  const products = JSON.parse(readFileSync(join(ROOT, 'src/data/products.json'), 'utf8'));
  const descGroup = new Map(); // opis → kolekcja (opisy grupujemy według kolekcji, żeby części były spójne)
  for (const p of products) for (const d of [p.description, ...(p.variants || []).map(v => v.description)]) if (d && !descGroup.has(d)) descGroup.set(d, p.collection || 'inne');
  for (const f of files) {
    const rel = relative(ROOT, f).replace(/\\/g, '/');
    collect(JSON.parse(readFileSync(f, 'utf8')), (s, key) => { if (!seen.has(s)) seen.set(s, { file: rel, key }); });
  }
  const glossary = [], descs = new Map(), pages = [];
  for (const [s, m] of seen) {
    if (descGroup.has(s) && words(s) > 12) { const g = descGroup.get(s); descs.set(g, [...(descs.get(g) || []), s]); }
    else if (words(s) <= 8) glossary.push(s);
    else pages.push(s);
  }
  // słowniczek: najpierw to, co się najczęściej powtarza w nazwach (kolory, rodzaje), potem reszta alfabetycznie
  glossary.sort((a, b) => words(a) - words(b) || a.localeCompare(b, 'pl'));
  rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
  const index = []; let n = 0;
  const put = (kind, items, note) => {
    const name = `part-${String(++n).padStart(2, '0')}.json`;
    writeFileSync(join(OUT, name), JSON.stringify(items, null, 1));
    index.push({ part: name, kind, items: items.length, words: items.reduce((s, x) => s + words(typeof x === 'string' ? x : readFileSync(join(ROOT, x.file), 'utf8')), 0), note });
  };
  const chunk = (arr, kind, note) => { let cur = [], cw = 0; for (const s of arr) { if (cw + words(s) > WORDS && cur.length) { put(kind, cur, note); cur = []; cw = 0; } cur.push(s); cw += words(s); } if (cur.length) put(kind, cur, note); };
  put('glossary', glossary, 'słowniczek: kolory, rodzaje mebli, nazwy produktów, etykiety — tłumaczyć jako pierwszy');
  chunk([...descs.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([, d]) => d), 'products', 'opisy produktów (według kolekcji)');
  chunk(pages, 'pages', 'dłuższe teksty stron, kolekcji, pomieszczeń i kategorii');
  // .md w całości: wpis bloga albo strona prawna = jedna jednostka; kilka krótszych w jednej części
  const mds = list(join(ROOT, 'src/content')).filter(f => f.endsWith('.md')).sort().map(f => ({ file: relative(ROOT, f).replace(/\\/g, '/'), w: words(readFileSync(f, 'utf8')) }));
  let cur = [], cw = 0;
  for (const m of mds) { if (cw + m.w > WORDS && cur.length) { put('markdown', cur.map(x => ({ file: x.file })), 'wpisy bloga i strony prawne (.md w całości)'); cur = []; cw = 0; } cur.push(m); cw += m.w; }
  if (cur.length) put('markdown', cur.map(x => ({ file: x.file })), 'wpisy bloga i strony prawne (.md w całości)');
  writeFileSync(join(OUT, 'index.json'), JSON.stringify(index, null, 1));
  const tot = index.reduce((s, x) => s + x.words, 0);
  for (const x of index) console.log(x.part.padEnd(13), x.kind.padEnd(9), String(x.items).padStart(5), 'tekstów', String(x.words).padStart(6), 'słów');
  console.log(`Razem: ${index.length} części, ${tot} słów.`);
}
