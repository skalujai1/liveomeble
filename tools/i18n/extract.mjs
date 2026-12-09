#!/usr/bin/env node
// Teksty do tłumaczenia z gotowej strony (dist/) → tools/i18n/source.json + części do tłumaczenia tools/i18n/parts/.
//
//   node tools/i18n/extract.mjs [--words 4500]
//
// Tłumaczymy to, co widzi klient, a nie pliki źródłowe: segmenty z HTML (element, w którym są już tylko znaczniki
// liniowe, np. <p> z <a> i <strong>, idzie w całości, ze znacznikami), atrybuty (alt, title, aria-label, placeholder,
// data-label, opisy w <meta>), teksty w osadzonym JSON (dane skryptów, JSON-LD) i napisy w skryptach (dist/_astro/*.js
// i skrypty w stronach). Każdy unikalny tekst jest raz; klucz to sam tekst. Wersje językowe składa
// tools/i18n/build-locales.mjs ze słowników tools/i18n/<lang>.json.
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'node-html-parser';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DIST = join(ROOT, 'dist');
const OUT = join(ROOT, 'tools/i18n');
const args = process.argv.slice(2);
const WORDS = Number((args[args.indexOf('--words') + 1]) || 4500) || 4500;

/** Znaczniki liniowe: element zawierający tylko je (i tekst) to jeden segment. */
export const INLINE = new Set(['a', 'abbr', 'b', 'br', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'i', 'img', 'ins', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr', 'bdi', 'bdo']);
export const SKIP = new Set(['script', 'style', 'svg', 'template', 'pre', 'code', 'math', 'iframe', 'canvas', 'video', 'audio', 'picture', 'source']);
export const ATTRS = ['alt', 'title', 'aria-label', 'aria-description', 'placeholder', 'data-label', 'data-title', 'data-empty', 'data-msg', 'data-ok', 'data-error', 'data-text'];
export const META = /^(description|og:title|og:description|og:image:alt|twitter:title|twitter:description|twitter:image:alt)$/;

const LETTER = /[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]/;
const PL = /[ĄĆĘŁŃÓŚŹŻąćęłńóśźż]/;
const textOf = html => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
/** Czy to tekst dla człowieka (a nie kod, adres, numer katalogowy). */
export function human(s) {
  const t = textOf(s);
  if (!t || !LETTER.test(t)) return false;
  if (/^(https?:|mailto:|tel:|\/|#|data:)/i.test(t)) return false;
  if (/^[A-Z0-9][A-Z0-9 .,\/×x+\-–_()]*$/.test(t)) return false; // DANTE, DT12, AS01 D/C KPL, 93 × 160
  if (/^[\d\s.,×x%+\-–]+(cm|mm|kg|m|zł|szt\.?)?$/i.test(t)) return false;
  return true;
}
/** Napisy w skryptach: tylko zdania i słowa z polskimi literami (bez nazw klas, zdarzeń itp.). */
export function humanJs(s) {
  if (!human(s)) return false;
  if (PL.test(s)) return true;
  return /[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+ [a-ząćęłńóśźż]{2,}/.test(s) && !/[{};=<>]|=>|\(\)/.test(s);
}
export const isRedirect = html => /<meta http-equiv="refresh"/i.test(html.slice(0, 600));

const seg = new Map(); // tekst → { k: Set(rodzaje), n, p }
function add(text, kind, page) {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return;
  const e = seg.get(t) || { k: new Set(), n: 0, p: page };
  e.k.add(kind); e.n++; seg.set(t, e);
}

/** Segmenty HTML: element bez potomków blokowych → jego wnętrze w całości; inaczej schodzimy niżej. */
export function walkHtml(node, onSeg) {
  for (const ch of node.childNodes) {
    if (ch.nodeType === 3) { if (human(ch.rawText)) onSeg(ch.rawText, 'html-text'); continue; }
    if (ch.nodeType !== 1) continue;
    const tag = ch.rawTagName?.toLowerCase();
    if (!tag || SKIP.has(tag)) continue;
    if (ch.getAttribute('translate') === 'no' || ch.hasAttribute('data-no-translate')) continue;
    const blockKids = ch.querySelectorAll('*').some(d => !INLINE.has(d.rawTagName?.toLowerCase()));
    if (!blockKids && !INLINE.has(tag)) { if (human(ch.innerHTML)) onSeg(ch.innerHTML, 'html'); continue; }
    if (!blockKids && INLINE.has(tag)) { if (human(ch.outerHTML)) onSeg(ch.outerHTML, 'html-inline'); continue; }
    walkHtml(ch, onSeg);
  }
}
export function jsonStrings(v, onStr) {
  if (typeof v === 'string') { if (human(v) && !/^[a-z0-9-]+$/.test(v)) onStr(v); }
  else if (Array.isArray(v)) v.forEach(x => jsonStrings(x, onStr));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (!/^(@|url|image|href|src|slug|id|sku|ean|gtin|code|key|type|@type)$/i.test(k)) jsonStrings(x, onStr); }
}
/** Literały napisów w kodzie JS: "…", '…' i `…` (z ${…} jako częścią napisu). */
export function jsLiterals(code, onStr) {
  const re = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
  for (const m of code.matchAll(re)) { const s = m[1] ?? m[2] ?? m[3]; if (s && humanJs(s)) onStr(s); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!existsSync(join(DIST, 'index.html'))) { console.error('Brak dist/ — najpierw npm run build.'); process.exit(1); }
  const pages = [];
  (function walk(d) { for (const n of readdirSync(d)) { const f = join(d, n); if (statSync(f).isDirectory()) walk(f); else if (n.endsWith('.html')) pages.push(f); } })(DIST);
  let used = 0;
  for (const f of pages) {
    const html = readFileSync(f, 'utf8');
    if (isRedirect(html)) continue;
    used++;
    const page = '/' + relative(DIST, f).replace(/index\.html$/, '').replace(/\\/g, '/');
    const doc = parse(html, { comment: false, blockTextElements: { script: true, style: true, pre: true } });
    const title = doc.querySelector('title'); if (title && human(title.text)) add(title.innerHTML, 'title', page);
    for (const m of doc.querySelectorAll('meta')) { const n = m.getAttribute('name') || m.getAttribute('property') || ''; if (META.test(n) && human(m.getAttribute('content') || '')) add(m.getAttribute('content'), 'meta', page); }
    const body = doc.querySelector('body');
    if (body) walkHtml(body, (t, k) => add(t, k, page));
    for (const el of doc.querySelectorAll('*')) {
      for (const a of ATTRS) { const v = el.getAttribute(a); if (v && human(v)) add(v, 'attr', page); }
      if (el.rawTagName === 'input' && /^(submit|button)$/i.test(el.getAttribute('type') || '') && human(el.getAttribute('value') || '')) add(el.getAttribute('value'), 'attr', page);
    }
    for (const s of doc.querySelectorAll('script')) {
      const type = (s.getAttribute('type') || '').toLowerCase(), code = s.rawText;
      if (/json/.test(type)) { try { jsonStrings(JSON.parse(code), v => add(v, 'json', page)); } catch { /* pomijamy */ } }
      else if (!s.getAttribute('src') && type !== 'speculationrules') jsLiterals(code, v => add(v, 'js', page));
    }
  }
  const astro = join(DIST, '_astro');
  for (const n of readdirSync(astro).filter(n => n.endsWith('.js'))) jsLiterals(readFileSync(join(astro, n), 'utf8'), v => add(v, 'js', '/_astro/' + n));

  const words = t => textOf(t).split(' ').length;
  // kolejność: najpierw krótkie i częste (interfejs, nazwy), potem długie opisy — części są wtedy spójne tematycznie
  const list = [...seg.entries()].map(([t, e]) => ({ t, k: [...e.k].sort().join(','), n: e.n, p: e.p, w: words(t) }))
    .sort((a, b) => (a.w > 40) - (b.w > 40) || b.n - a.n || a.p.localeCompare(b.p) || a.t.localeCompare(b.t));
  const total = list.reduce((s, x) => s + x.w, 0);
  writeFileSync(join(OUT, 'source.json'), JSON.stringify(list.map(({ t, k, n, p }) => ({ t, k, n, p })), null, 0).replace(/},{/g, '},\n{'));
  rmSync(join(OUT, 'parts'), { recursive: true, force: true }); mkdirSync(join(OUT, 'parts'), { recursive: true });
  const parts = []; let cur = [], cw = 0;
  for (const x of list) { if (cw + x.w > WORDS && cur.length) { parts.push(cur); cur = []; cw = 0; } cur.push(x.t); cw += x.w; }
  if (cur.length) parts.push(cur);
  parts.forEach((p, i) => writeFileSync(join(OUT, 'parts', `part-${String(i + 1).padStart(2, '0')}.json`), JSON.stringify(p, null, 1)));
  const byKind = {}; for (const x of list) for (const k of x.k.split(',')) byKind[k] = (byKind[k] || 0) + 1;
  console.log(`Strony: ${used} · segmenty: ${list.length} · słowa: ${total} · części: ${parts.length} (do ~${WORDS} słów)`);
  console.log('Rodzaje:', JSON.stringify(byKind));
}
