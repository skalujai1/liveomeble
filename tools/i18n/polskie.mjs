#!/usr/bin/env node
// Polskie teksty, które zostały w wersji językowej (dist/<lang>/): strony, atrybuty, osadzony JSON, pliki danych i skrypty.
// Skrypty czyta parser, więc widać też kawałki szablonów (`do ${room.genitive}`), których wyrażenie regularne nie złapie.
// Nazwy, adresy i miejscowości salonów (src/data/resellers.json) są polskie w każdym języku i nie liczą się jako błąd.
//
//   node tools/i18n/polskie.mjs [en de es] [--dist katalog]     lista z liczbą wystąpień i przykładową stroną
//
// Używa tego też tools/check/run-all.mjs (ostrzeżenie po budowie).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseAst } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const list = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? list(join(d, e.name)) : [join(d, e.name)]);

// „ó” jest też w hiszpańskim, więc samo nie świadczy o polskim
const LETTER = /[ąćęłńśźżĄĆĘŁŃŚŹŻ]/;
const L = 'a-zA-ZÀ-ž';
const word = list => new RegExp(`(?<![${L}\\d_./#-])(${list})(?![${L}\\d_/-])`, 'i');
/** Słowa bez polskich liter, których nie ma w danym języku (np. „nie” to po niemiecku „nigdy”, „lista” jest hiszpańska). */
const COMMON = 'ze|dla|lub|albo|oraz|jest|przy|nad|mebli|meble|mebel|mebla|kolekcj[aei]|kolekcje|kolor|koloru|kolory|kolorze|krok|kroku|pokoju|pokoje|wszystkie|wszystko|blogu|strona|strony|szukaj|wybierz|zobacz|kup|kupisz|ceny|komod[ay]|szaf[ay]|szafk[ai]|witryn[ay]|biurko|biurka|lustr[oa]|pomieszczeni[ea]|doradca|sklep|sklepy|sklepu|zapisz|dodaj|gotowe|razem|paczk[ai]|paczek|dostawa|dostawy|salony|salon[óo]w|zamknij|zmień|napisz|twoje|twojego|jak|gdzie|kiedy|czy|od|po|na|za';
const WORDS = { en: word(`${COMMON}|nie`), de: word(COMMON), es: word(`${COMMON}|nie`) };
/** Pojedyncze słówka: w tekście między wyrazami („12 z 40”), w szablonie cały kawałek („do ”, „ z ”). */
const SHORT = /(?:^|[\s\d])(z|w)\s+[\da-zA-ZÀ-ž]/;
const PIECE = /^\s*(do|z|ze|w|we|i|na|od|za|po|dla|oraz|lub)\s+$/i;

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const plain = s => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;|\u00a0/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

let allow;
/** Polskie nazwy własne: salony (nazwa, adres, miejscowość, dzielnica, województwo), firma, waluta, znaczniki braków w regulaminie. */
function allowed() {
  if (allow) return allow;
  const r = JSON.parse(readFileSync(join(ROOT, 'src/data/resellers.json'), 'utf8'));
  const own = new Set();
  for (const s of Array.isArray(r) ? r : r.items) for (const v of [s.name, s.address, s.city, s.district, s.voivodeship, s.voivodeship?.replace(/^./, c => c.toUpperCase()), s.note]) if (v && (LETTER.test(v) || WORDS.en.test(v) || SHORT.test(v))) own.add(plain(v));
  // opis katalogu dla modelu językowego doradcy (recommender.js catalogSummary; prompt Workera jest po polsku), lista słów pomijanych w wyszukiwarce
  own.add('; pomieszczenia:').add('; kolory:').add('; ceny od').add('; cenę podaje salon partnerski').add('; trwa promocja').add('z ze na do w we i dla o od with and the for in of');
  const names = [...own].sort((a, b) => b.length - a.length);
  allow = new RegExp([
    'Liveo Meble', 'sp\\. z o\\.o\\.', 'Raniż[óo]w\\w*', 'Rzesz[óo]w\\w*', '\\[do (?:uzupełnienia|weryfikacji|potwierdzenia|decyzji)[^\\]]*\\]', 'zł',
    '(?:Język|Language|Sprache|Idioma)(?: · (?:Język|Language|Sprache|Idioma))+', 'Prezes Urzędu Ochrony Danych Osobowych', 'ustawa o świadczeniu usług drogą elektroniczną', 'miejski lub powiatowy rzecznik konsumentów', '(?:[\\w/.-]+ )*(?:[A-Z]+/)?(?:DĄB|BIAŁY|CZARNY|SZARY)(?: [A-ZĄĆĘŁŃÓŚŹŻ./]+)* KPL', // symbole z kart produktu
    ...names.map(esc),
  ].join('|'), 'g');
  return allow;
}
/** Czy w tekście jest coś po polsku (po odjęciu nazw własnych). */
export function isPolish(s, lang) {
  let t = plain(s);
  if (t.length < 2 || !/[A-Za-zÀ-ž]{1}/.test(t) || /^(https?:|mailto:|tel:|data:|\/|#|\.)/.test(t)) return false;
  if (!LETTER.test(t) && !WORDS[lang].test(t) && !SHORT.test(t)) return false;
  t = t.replace(allowed(), ' ');
  return LETTER.test(t) || WORDS[lang].test(t) || SHORT.test(t);
}

// dims to opis wymiarów dla modelu obrazu (generator i doradca czytają z niego „szer.”, „wys.”, „gł.”), offer to klucz oferty salonu
const KEYS = /^(@|dims$|offer$|url$|image|href|src|slug|id$|ids$|sku$|ean$|gtin|code$|key$|type$|kind$|u$|i$|hex$|img$|big$|address|city|name_pl|street|telephone|email|sameAs|legalName|alternateName|voivodeship|district)/i;
function jsonStrings(v, add) {
  if (typeof v === 'string') add(v);
  else if (Array.isArray(v)) v.forEach(x => jsonStrings(x, add));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!KEYS.test(k)) jsonStrings(x, add);
}
/** Napisy z kodu: literały i kawałki szablonów (bez kluczy obiektów, importów i wyrażeń regularnych). */
function jsStrings(code, add) {
  let ast;
  try { ast = parseAst(code); } catch { return; }
  const walk = (n, parent, key) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x, parent, key); return; }
    if (typeof n.type !== 'string') return;
    if (/^(Import|Export(All|Named))/.test(n.type) && n.source) { if (n.declaration) walk(n.declaration, n, 'declaration'); return; }
    if (n.type === 'Literal') { if (typeof n.value === 'string') add(n.value, false); return; }
    if (n.type === 'TemplateLiteral') { for (const q of n.quasis) add(q.value.cooked ?? q.value.raw, n.expressions.length > 0); walk(n.expressions, n, 'expressions'); return; }
    for (const k in n) {
      if (k === 'type' || k === 'start' || k === 'end' || k === 'loc' || k === 'range') continue;
      if (k === 'key' && !n.computed && (n.type === 'Property' || n.type === 'PropertyDefinition' || n.type === 'MethodDefinition')) continue;
      walk(n[k], n, k);
    }
  };
  walk(ast.body, null, 'body');
}

const ATTR = /\s(?:alt|title|aria-label|aria-description|aria-roledescription|placeholder|content|label|data-(?:label|title|empty|msg|ok|error|text|texts|forms|more|less))="([^"]*)"/g;
const CODEY = /^[a-z0-9_:.\-/#[\]="'*>, ()]+$/; // selektory, klasy, nazwy zdarzeń

/** @returns {Map<string, { n: number, page: string }>} teksty po polsku w dist/<lang>/ */
export function polishIn(dist, lang) {
  const dir = join(dist, lang), left = new Map();
  const files = list(dir).filter(f => !/[\\/]data[\\/](kody[\\/]|postcodes\.json$)/.test(f)); // kody pocztowe → nazwy miejscowości
  const seen = new Map(); // tekst → czy polski (te same teksty powtarzają się na setkach stron)
  const put = (s, page) => {
    const k = plain(s); if (!k) return;
    let is = seen.get(k); if (is === undefined) { is = isPolish(k, lang); seen.set(k, is); }
    if (!is) return;
    const e = left.get(k); if (e) e.n++; else left.set(k, { n: 1, page });
  };
  const js = (code, page) => jsStrings(code, (s, piece) => {
    if (piece && PIECE.test(s)) { put(`${s.trim()} x`, page); if (!left.has(`${s.trim()} x`)) left.set(`${s.trim()} \${…}`, { n: 1, page }); return; }
    if (/<\w/.test(s)) { for (const m of s.matchAll(ATTR)) put(m[1], page); for (const t of s.split(/<[^>]*>/)) put(t, page); return; }
    if (!LETTER.test(s) && (CODEY.test(s) && !/ [a-z]+ /.test(` ${s} `.replace(/[.#[]\S*/g, '')) || !/\s/.test(s.trim()))) return;
    put(s, page);
  });
  for (const f of files) {
    const page = relative(dist, f).replace(/\\/g, '/').replace(/index\.html$/, '');
    if (f.endsWith('.js')) { js(readFileSync(f, 'utf8'), page); continue; }
    if (f.endsWith('.json')) { try { jsonStrings(JSON.parse(readFileSync(f, 'utf8')), s => put(s, page)); } catch { /* */ } continue; }
    if (!f.endsWith('.html')) continue;
    const html = readFileSync(f, 'utf8');
    if (/<meta http-equiv="refresh"/i.test(html.slice(0, 600))) continue;
    html.split(/(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>)/).forEach((part, i) => {
      if (i % 2) {
        const m = /^<script\b([^>]*)>([\s\S]*)<\/script>$/.exec(part); if (!m || /\bsrc=/.test(m[1])) return;
        if (/type="(application\/(ld\+)?json)"/.test(m[1])) { try { jsonStrings(JSON.parse(m[2]), s => put(s, page)); } catch { /* */ } } else if (!/type="speculationrules"/.test(m[1])) js(m[2], page);
        return;
      }
      for (const m of part.matchAll(ATTR)) {
        const v = m[1].replace(/&quot;/g, '"');
        if (/^\s*[[{]/.test(v)) { try { jsonStrings(JSON.parse(v), s => put(s, page)); continue; } catch { /* zwykły tekst */ } }
        put(v, page);
      }
      // przełącznik języków: nazwy języków we własnym języku i linki do wersji polskiej
      for (const m of part.replace(/<([a-z]+)\b[^>]*\slang="pl"[^>]*>[\s\S]*?<\/\1>/g, ' ').matchAll(/>([^<>]+)</g)) put(m[1], page);
    });
  }
  return left;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const at = process.argv.indexOf('--dist'), dist = at > 0 ? resolve(process.argv[at + 1]) : join(ROOT, 'dist');
  const langs = process.argv.slice(2).filter(a => /^(en|de|es)$/.test(a));
  let bad = 0;
  for (const lang of langs.length ? langs : ['en', 'de', 'es'].filter(l => existsSync(join(dist, l)))) {
    const left = [...polishIn(dist, lang)].sort((a, b) => b[1].n - a[1].n);
    bad += left.length;
    console.log(`${lang}: ${left.length ? `po polsku zostało ${left.length} tekstów` : 'nic nie zostało po polsku'}`);
    for (const [s, { n, page }] of left) console.log(`${String(n).padStart(5)}  ${s.slice(0, 160)}   (${page.slice(0, 70)})`);
  }
  process.exit(bad ? 1 : 0);
}
