#!/usr/bin/env node
// Co w wersji językowej zostało po polsku: segmenty (HTML, atrybuty, JSON, napisy w skryptach) identyczne jak na tej samej
// stronie polskiej, z pominięciem tekstów danych, które czekają na tłumaczenie (.i18n/<lang>/brakuje.json).
//
//   node tools/i18n/leftovers.mjs en [--out tools/i18n/parts/ui.json]
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'node-html-parser';
import { walkHtml, human, humanJs, jsonStrings, jsLiterals, isRedirect, ATTRS, META } from './extract.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const [lang = 'en'] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const outArg = process.argv.indexOf('--out');
const DIST = join(ROOT, 'dist');
const list = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? list(join(d, e.name)) : [join(d, e.name)]);

function segments(html, add) {
  const doc = parse(html, { comment: false, blockTextElements: { script: true, style: true, pre: true } });
  const t = doc.querySelector('title'); if (t && human(t.text)) add(t.innerHTML);
  for (const m of doc.querySelectorAll('meta')) { const n = m.getAttribute('name') || m.getAttribute('property') || ''; if (META.test(n) && human(m.getAttribute('content') || '')) add(m.getAttribute('content')); }
  const body = doc.querySelector('body'); if (body) walkHtml(body, s => add(s));
  for (const el of doc.querySelectorAll('*')) for (const a of ATTRS) { const v = el.getAttribute(a); if (v && human(v)) add(v); }
  for (const s of doc.querySelectorAll('script')) {
    const type = (s.getAttribute('type') || '').toLowerCase();
    if (/json/.test(type)) { try { jsonStrings(JSON.parse(s.rawText), add); } catch { /* */ } }
    else if (!s.getAttribute('src') && type !== 'speculationrules') jsLiterals(s.rawText, add);
  }
}
const norm = s => s.replace(/\s+/g, ' ').trim();
/** Liczby → {#1}, {#2}…: „4 paczki, razem ok. 56,5 kg” i „2 paczki, razem ok. 17,7 kg” to jeden szablon. */
export const NUM = /\d+(?:[ \u00a0]\d{3})*(?:,\d+)?/g;
export const template = s => { let i = 0; return s.replace(NUM, () => `{#${++i}}`); };
const pending = existsSync(join(ROOT, '.i18n', lang, 'brakuje.json')) ? JSON.parse(readFileSync(join(ROOT, '.i18n', lang, 'brakuje.json'), 'utf8')) : [];
const isPending = s => pending.some(p => p.length > 12 ? s.includes(p) : s === p);

const left = new Map(); let pages = 0;
for (const f of list(join(DIST, lang)).filter(f => f.endsWith('.html'))) {
  const plFile = join(DIST, relative(join(DIST, lang), f));
  if (!existsSync(plFile)) continue;
  const en = readFileSync(f, 'utf8'); if (isRedirect(en)) continue;
  const pl = new Set(); segments(readFileSync(plFile, 'utf8'), s => pl.add(norm(s)));
  pages++;
  segments(en, s => { const n = norm(s); if (pl.has(n) && !isPending(n)) left.set(n, (left.get(n) || 0) + 1); });
}
// skrypty: napisy w dist/<lang>/_astro/*.js (te same pliki co polskie, więc każdy polski napis jest do tłumaczenia)
for (const f of list(join(DIST, lang, '_astro')).filter(f => f.endsWith('.js'))) jsLiterals(readFileSync(f, 'utf8'), s => { if (humanJs(s)) { const n = norm(s); left.set(n, (left.get(n) || 0) + 1); } });
// teksty różniące się tylko liczbami zbieramy w jeden szablon
const tpl = new Map();
for (const [s, n] of left) { const t = /\d/.test(s) && !/^<|="|https?:/.test(s) ? template(s) : s; tpl.set(t, (tpl.get(t) || 0) + n); }
// bez tekstów, które w każdym języku są takie same (marka, firma, adres, sieci społecznościowe, nazwy języków)
const SAME = /^(Liveo( Meble)?( sp\. z o\.o\.)?|Facebook|Instagram|Polski|English|Deutsch|ul\. Borki 5|Raniżów|[\w.+-]+@[\w.-]+|© \{#1\} Liveo Meble sp\. z o\.o\.|<span class="visually-hidden">(Polski|English|Deutsch)<\/span>|<span>(Facebook|Instagram)<\/span>|Język · Language · Sprache)$/;
const out = [...tpl.entries()].filter(([s]) => !SAME.test(s)).sort((a, b) => b[1] - a[1]);
console.log(`${lang}: ${pages} stron · po polsku zostało ${out.length} tekstów (bez czekających na tłumaczenie danych: ${pending.length})`);
if (outArg > 0) writeFileSync(resolve(process.argv[outArg + 1]), JSON.stringify(out.map(([s]) => s), null, 1));
else for (const [s, n] of out.slice(0, 60)) console.log(String(n).padStart(4), s.slice(0, 140));
