// Integracja Astro: poprawki gotowego HTML po `astro build` (PageSpeed, 18.12.2026). Działa też w budowie wersji
// językowych (tools/i18n/build-locales.mjs kopiuje src/ i astro.config.mjs), więc leży w src/lib, nie w tools/.
//
// 1. CSS przycięty do strony. Cały CSS strony (ok. 170 KB) jest wklejony w <style> każdej podstrony
//    (build.inlineStylesheets: 'always'), a np. strona główna używa ok. 1/5 z tego. Z <style> danej strony znikają reguły,
//    których żaden selektor nie może tam pasować: wymaga klasy albo id, które nie występują ani w HTML tej strony, ani
//    w żadnym skrypcie strony (klasy dodawane w locie: is-open, is-in…). Reguły są tylko usuwane, nigdy przestawiane,
//    więc kaskada zostaje ta sama. Zasady ostrożności:
//    - klasy w nawiasach :not() :is() :has() :where() i w [atrybutach] nie są wymagane (reguła zostaje);
//    - fragment z JS zakończony myślnikiem, np. `is-${kind}`, zachowuje wszystkie klasy z tym przedrostkiem;
//    - @font-face, @property itp. zostają; @keyframes zostają, jeśli nazwa występuje w pozostałym CSS albo w HTML/JS.
// 2. Skrypty modułowe strony bez drugiego ogniwa łańcucha krytycznych żądań (Lighthouse: drzewo zależności sieciowych):
//    małe (do 16 KB, bez import/export) wklejone w HTML; pozostałe z <link rel="modulepreload"> w <head>. Sam preload
//    nie wystarczał: Chrome nie zawsze oznacza żądanie skryptu modułowego jako preload. Wklejony skrypt modułowy działa
//    tak samo (odroczony, w kolejności dokumentu). Wersje językowe: tools/i18n/build-locales.mjs poprawia jego napisy
//    jak w plikach .js.
// 3. Polskie strony: twarda spacja po jednoliterowych a, i, o, u, w, z w całym tekście („ściany z telewizorem” nie zostawia
//    „z” na końcu wiersza). Rich.astro robił to tylko w części tekstów, karty, nagłówki i opisy zostawały bez tego.
//
// LIVEO_NO_PRUNE=1 wyłącza krok 1 (porównanie stylów przed/po: tools/check/css-prune-diff.mjs).
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';

const TOKEN = /[A-Za-z_][\w-]*/g;
const KEEP_AT = /^(font-face|property|counter-style|page|font-feature-values|import|charset|namespace)$/i;

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

/** Klasy i id, które selektor naprawdę wymaga (poza nawiasami pseudoklas i atrybutami). */
export function requiredNames(selector) {
  let s = '', depth = 0, attr = false, quote = null;
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '\\') { if (!depth && !attr) s += c + (selector[i + 1] ?? ''); i++; continue; }
    if (attr) { if (c === ']') attr = false; continue; }
    if (c === '[') { attr = true; continue; }
    if (c === '(') { depth++; continue; }
    if (c === ')') { depth = Math.max(0, depth - 1); continue; }
    if (!depth) s += c;
  }
  const unescape = v => v.replace(/\\(.)/g, '$1');
  return [...s.matchAll(/[.#]((?:[\w-]|\\.)+)/g)].map(m => unescape(m[1]));
}

/** Słowa ze skryptów i danych (klasy dodawane w locie) oraz przedrostki z szablonów (`is-${x}` → „is-”). */
export function scriptVocabulary(outDir) {
  const words = new Set(), prefixes = new Set();
  for (const f of walk(outDir)) {
    if (!/\.(m?js|json)$/.test(f) || statSync(f).size > 8e6) continue;
    const text = readFileSync(f, 'utf8');
    for (const [w] of text.matchAll(TOKEN)) words.add(w);
    // przedrostek = słowo kończące się „-” lub „_”, zaraz po nim ${…} albo zamknięcie cudzysłowu do sklejenia z „+”
    for (const m of text.matchAll(/([A-Za-z][\w-]*[-_])(?=\$\{|["'`]\s*\+)/g)) if (m[1].length >= 3) prefixes.add(m[1]);
  }
  return { words, prefixes: [...prefixes] };
}

/** Przycina CSS do strony. `present(name)` mówi, czy klasa/id może wystąpić na stronie. */
export function pruneCss(css, present, extraText = '') {
  const root = postcss.parse(css);
  const keep = sel => requiredNames(sel).every(present);
  root.walkRules(rule => {
    if (rule.parent?.type === 'atrule' && /keyframes$/i.test(rule.parent.name)) return;
    const sels = rule.selectors.filter(keep);
    if (!sels.length) rule.remove();
    else if (sels.length < rule.selectors.length) rule.selectors = sels;
  });
  // puste @media/@supports/@container/@layer po usunięciu reguł
  let changed = true;
  while (changed) {
    changed = false;
    root.walkAtRules(at => {
      if (KEEP_AT.test(at.name) || /keyframes$/i.test(at.name)) return;
      if (at.nodes && !at.nodes.some(n => n.type !== 'comment')) { at.remove(); changed = true; }
    });
  }
  // @keyframes bez odwołań
  const used = new Set();
  root.walkDecls(/^(-webkit-)?animation(-name)?$/i, d => { for (const [w] of d.value.matchAll(TOKEN)) used.add(w); });
  root.walkAtRules(/keyframes$/i, at => { if (!used.has(at.params) && !extraText.includes(at.params)) at.remove(); });
  return root.toString();
}

const INLINE_MAX = 16 * 1024;
const inlineCache = new Map();
/** Treść skryptu do wklejenia albo null (za duży, importuje, brak pliku). */
function inlineScript(outDir, src) {
  if (!inlineCache.has(src)) {
    let code = null;
    try {
      const f = join(outDir, src.split('?')[0]);
      if (src.startsWith('/') && !src.startsWith('//') && statSync(f).size <= INLINE_MAX) {
        const t = readFileSync(f, 'utf8');
        if (!/\bimport\b|\bexport\b|<!--|<script/i.test(t)) code = t.replace(/\/\/# sourceMappingURL=\S+\s*$/, '').replace(/<\/script/gi, '<\\/script').trim();
      }
    } catch { code = null; }
    inlineCache.set(src, code);
  }
  return inlineCache.get(src);
}

/**
 * Sierotki w gotowym HTML polskiej strony. Zmienia tylko tekst między znacznikami: skrypty, style, pola, tytuł karty
 * przeglądarki, kod i listy wyboru zostają bez zmian, tak samo jak atrybuty.
 */
export function bindShortWords(html) {
  if (!/<html\b[^>]*\blang="pl"/i.test(html)) return html;
  return html.replace(/<!--[\s\S]*?-->|<(script|style|textarea|title|pre|code|select|template)\b[\s\S]*?<\/\1>|<[^>]*>|[^<]+/gi,
    m => (m[0] === '<' ? m : m.replace(/(?<=^|[\s(„])([aiouwzAIOUWZ]|[Dd]o|[Oo]d|[Zz]e|[Nn]a|[Ww]e|[Pp]o|[Zz]a|[Pp]od)[ \n]+(?=\S|$)/g, '$1\u00a0')));
}

function tuneHtml(html, vocab, prune, outDir) {
  const styles = [];
  // tekst strony bez samych arkuszy: klasy z HTML, skryptów inline i danych JSON w stronie
  const text = html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const words = new Set([...text.matchAll(TOKEN)].map(m => m[0]));
  const present = name => words.has(name) || vocab.words.has(name) || vocab.prefixes.some(p => name.startsWith(p));
  let out = html;
  if (prune) {
    out = out.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (all, open, css, close) => {
      if (css.length < 2000 || /\bis:inline\b/.test(open)) return all;
      const pruned = pruneCss(css, present, text);
      styles.push([css.length, pruned.length]);
      return open + pruned + close;
    });
  }
  // małe skrypty modułowe wklejone w miejscu znacznika
  const seen = new Set(); // moduł o tym samym adresie wykonuje się raz: drugi znacznik znika
  out = out.replace(/<script\b([^>]*)\bsrc="([^"]+)"([^>]*)><\/script>/g, (tag, a, src, b) => {
    if (!/\btype="module"/.test(a + b)) return tag;
    const code = inlineScript(outDir, src);
    if (code === null) return tag;
    if (seen.has(src)) return '';
    seen.add(src);
    return `<script type="module">${code}</script>`;
  });
  // pozostałe: modulepreload na końcu <head> (Astro wstawia skrypty przy komponentach, w <body>)
  const srcs = [...out.matchAll(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"[^>]*>/g)].map(m => m[1]);
  const fresh = [...new Set(srcs)].filter(s => !out.includes(`rel="modulepreload" href="${s}"`));
  const head = out.indexOf('</head>');
  if (fresh.length && head > 0) out = out.slice(0, head) + fresh.map(s => `<link rel="modulepreload" href="${s}">`).join('') + out.slice(head);
  return { html: bindShortWords(out), styles };
}

/** Przetwarza wszystkie strony HTML w katalogu wyjściowym. */
export function tuneDist(outDir, { prune = process.env.LIVEO_NO_PRUNE !== '1', log = console.log } = {}) {
  const vocab = scriptVocabulary(outDir);
  let pages = 0, before = 0, after = 0;
  for (const f of walk(outDir).filter(f => f.endsWith('.html'))) {
    const html = readFileSync(f, 'utf8');
    const res = tuneHtml(html, vocab, prune, outDir);
    if (res.html !== html) writeFileSync(f, res.html);
    for (const [a, b] of res.styles) { before += a; after += b; }
    pages++;
  }
  if (prune && before) log(`build-perf: CSS w ${pages} stronach przycięty średnio z ${Math.round(before / pages / 1024)} KB do ${Math.round(after / pages / 1024)} KB na stronę`);
  else log(`build-perf: ${pages} stron (bez przycinania CSS)`);
}

export function buildPerf() {
  return {
    name: 'liveo-build-perf',
    hooks: {
      'astro:build:done': ({ dir, logger }) => tuneDist(fileURLToPath(dir), { log: m => logger.info(m) }),
    },
  };
}
