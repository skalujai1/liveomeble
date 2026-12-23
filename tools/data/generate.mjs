#!/usr/bin/env node
// Generator danych strony Liveo Meble: PRAWDZIWY katalog z kart produktu Liveo + salony partnerskie.
//
//   node tools/data/generate.mjs [--today=2026-10-28] [--out=src/data]
//
// Źródła (oba w repozytorium, odświeżane osobnymi skryptami):
//   tools/data/karty-liveo.json   ← tools/data/import-karty.py (karty produktu xlsx z eksportu Navireo, Drive Liveo)
//   tools/data/salony-liveo.json  ← tools/data/import-salony.py (baza salonów salony-liveo.xlsx)
//   public/katalog/manifest.json  ← tools/data/fetch-images.mjs (zdjęcia z serwera Liveo, WebP)
//   tools/data/ceny-liveomeble.json ← tools/data/import-ceny.py (ceny i promocje ze sklepu liveomeble.pl)
// Karty nie mają cen ani stanów. Ceny bierzemy ze sklepu liveomeble.pl 1:1: indeks wariantu w karcie = indeks w sklepie.
// Cena regularna → variant.basePrice, promocja (przekreślona cena w sklepie) → promotions.json (fixedPrice na indeks).
// Bez zależności — tylko Node (ESM). Wynik jest deterministyczny dla tych samych plików źródłowych.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateData } from './validate.mjs';
import { priceFor, warsawISO } from '../../src/lib/pricing.js';
import { fixTypos, punctuation, structure } from './opisy.mjs';
import { specRows } from './specyfikacja.mjs';
import { ARRANGEMENTS_PER_COLLECTION, photoPicker } from './zdjecia.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(argv[i]);
    if (!m) continue;
    out[m[1]] = m[2] ?? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true');
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const OUT = resolve(ROOT, args.out || 'src/data');
const KARTY = JSON.parse(readFileSync(join(ROOT, 'tools/data/karty-liveo.json'), 'utf8'));
// Poprawki błędów w kartach Liveo (tools/data/korekty-kart.json: kod karty → poprawione pola z uzasadnieniem).
// Kod, który jest w kilku kolekcjach (LA11), poprzedza nazwa kolekcji: „FERRO LA11”.
// Poprawka, która nic już nie zmienia (karta poprawiona u źródła), daje ostrzeżenie: wtedy wpis można usunąć.
const KOREKTY_PATH = join(ROOT, 'tools/data/korekty-kart.json');
for (const [code, fix] of Object.entries(existsSync(KOREKTY_PATH) ? JSON.parse(readFileSync(KOREKTY_PATH, 'utf8')).poprawki : {})) {
  const k = KARTY.products.find(x => x.code === code || `${x.collection} ${x.code}` === code);
  if (!k) { console.warn(`korekty-kart.json: brak karty ${code}`); continue; }
  const before = JSON.stringify(k);
  if (fix.dims) k.dims = { ...k.dims, ...fix.dims };
  for (const [key, v] of Object.entries(fix.materials ?? {})) { if (v === null) delete k.materials[key]; else k.materials[key] = v; }
  for (const p of k.packages) Object.assign(p, fix.packages?.[p.ean] ?? {});
  // oldName: adres strony zostaje z tej nazwy (slugOf)
  for (const f of ['type', 'kind', 'oldName', 'netKg', 'grossKg']) if (f in fix) k[f] = fix[f];
  for (const v of k.variants) if (fix.labels?.[v.label]) v.label = fix.labels[v.label];
  if (fix.description === null) for (const v of k.variants) v.description = null;
  for (const [from, to] of fix.descriptions ?? []) for (const v of k.variants) if (v.description) v.description = v.description.split(from).join(to);
  if (JSON.stringify(k) === before) console.warn(`korekty-kart.json: poprawka ${code} nic nie zmienia — karta już poprawiona?`);
}
// Literówki z kart (tools/data/literowki.json) i układ opisów (śródtytuły i punkty zlepione w karcie z tekstem: opisy.mjs)
const LITEROWKI = JSON.parse(readFileSync(join(ROOT, 'tools/data/literowki.json'), 'utf8'));
const COLLECTION_NAMES = [...new Set(KARTY.products.map(k => k.collection))];
// Opisy mebli, których karta nie ma po polsku (VIGO), i opisy kolekcji (tools/data/opisy-mebli.json, opisy-kolekcji.json)
const OPISY_MEBLI = JSON.parse(readFileSync(join(ROOT, 'tools/data/opisy-mebli.json'), 'utf8')).meble;
const OPISY_KOLEKCJI = JSON.parse(readFileSync(join(ROOT, 'tools/data/opisy-kolekcji.json'), 'utf8')).kolekcje;
const TODAY = args.today || KARTY.imported;
const CENY_PATH = join(ROOT, 'tools/data/ceny-liveomeble.json');
const CENY = existsSync(CENY_PATH) ? JSON.parse(readFileSync(CENY_PATH, 'utf8')) : null;
const IMAGES = existsSync(join(ROOT, 'public/katalog/manifest.json'))
  ? JSON.parse(readFileSync(join(ROOT, 'public/katalog/manifest.json'), 'utf8'))
  : {};
// tools/data/serwer-liveo.mjs: naprawione linki z kart (wielkość liter, literówki), aranżacje i animacje 360° z serwera
// Liveo spoza kart, zdjęcia wariantów MARGO ze sklepu (karta podaje tylko miniatury na Dysku Google)
const SERWER_PATH = join(ROOT, 'tools/data/serwer-liveo.json');
const SERWER = existsSync(SERWER_PATH) ? JSON.parse(readFileSync(SERWER_PATH, 'utf8')) : {};
// Aranżacje powiększone modelem (tools/data/aranzacje-hd.json, fetch-images.mjs): na stronie z flagą „ai”, żeby
// automatyczny wybór nagłówków pomieszczeń, rodzajów mebli i promocji został przy zdjęciach z serwera Liveo.
const HD_PATH = join(ROOT, 'tools/data/aranzacje-hd.json');
const HD = existsSync(HD_PATH) ? JSON.parse(readFileSync(HD_PATH, 'utf8')).zdjecia ?? {} : {};
const ON_SERVER = new Set([...Object.values(SERWER.fix ?? {}), ...Object.values(SERWER.animations ?? {})]);

// ---------------------------------------------------------------------------
// Narzędzia
// ---------------------------------------------------------------------------
const PL = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };
const slugify = s => s.toLowerCase().replace(/[ąćęłńóśźż]/g, c => PL[c]).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const joinPl = list => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} i ${list.at(-1)}`);
const https = u => (u ? u.replace(/^http:\/\//, 'https://') : u);
/** Link z karty → działający adres z serwer-liveo.json (ten sam plik, poprawna wielkość liter) albo bez zmian. */
const fixed = u => (u ? SERWER.fix?.[https(u)] ?? https(u) : u);
const photosOf = photoPicker(KARTY.products, SERWER.photos, fixed);
// Linki do plików (instrukcje, animacje, rysunki): w eksporcie bywają martwe (404) albo sklejone po dwa w jednym polu.
// Bierzemy pierwszy działający adres według tools/data/links-ok.json (node tools/data/check-links.mjs) albo spisu plików
// serwera Liveo (serwer-liveo.json); bez listy — pierwszy adres.
const LINKS_OK = (() => { try { return new Set(JSON.parse(readFileSync(new URL('./links-ok.json', import.meta.url), 'utf8')).ok); } catch { return null; } })();
const live = u => {
  const all = String(u || '').split(/\s+/).filter(x => /^https?:\/\//.test(x)).map(fixed);
  return (LINKS_OK ? all.find(x => LINKS_OK.has(x) || ON_SERVER.has(x)) : all[0]) ?? null;
};
const isManual = u => /\/Instrukcja_[^/]*\.pdf/i.test(String(u || ''));
/** Instrukcja wpisana w pole rysunku albo podana tylko na karcie tego samego mebla (ten sam EAN) w innej kolekcji. */
const manual = k => (isManual(k.drawing) ? live(k.drawing) : null)
  ?? KARTY.products.filter(x => x !== k && x.variants.some(v => v.ean && k.variants.some(w => w.ean === v.ean))).map(x => live(x.instruction)).find(Boolean) ?? null;
/** Zdjęcie z manifestu (pobrane i przeskalowane) — albo null, gdy go nie ma. */
const image = u => {
  if (u && typeof u === 'object' && u.base && Array.isArray(u.widths)) return { base: u.base, widths: u.widths, w: u.w, h: u.h }; // zdjęcie z repo (karty-dodatkowe.json)
  let e = u && IMAGES[fixed(u)];
  while (e?.alias) e = IMAGES[e.alias];
  return e ? { base: `/katalog/${e.key}`, widths: e.widths, w: e.w, h: e.h } : null;
};
/** „PŁYTA WIÓROWA 16MM” → „płyta wiórowa 16 mm”; zachowuje skróty (LED, HDF, MDF). */
// Karta kolekcji VIGO jest po angielsku (pozostałe po polsku) — stałe wartości tłumaczymy na słownictwo z polskich kart.
const EN_PL = [
  [/\b(\d+)\s*MM CHIPBOARD\b/gi, 'PŁYTA WIÓROWA $1 MM'], [/\bCHIPBOARD\b/gi, 'PŁYTA WIÓROWA'], [/\bLAMINATE\b/gi, 'LAMINAT'],
  [/\bPVC FOIL\b/gi, 'FOLIA PCV'], [/\bVARNISHED\b/gi, 'LAKIEROWANA'], [/\bCASHMIR\b/gi, 'KASZMIR'], [/\bMETAL HANDLE\b/gi, 'UCHWYT METALOWY'],
  [/\bMETAL WITHOUT REGULATION\b/gi, 'METALOWA BEZ REGULACJI'], [/\bFULL-EXTENSION BALL BEARING\b/gi, 'KULKOWE PEŁNEGO WYSUWU'],
  [/\bTEMPERED ANTISOL GRAPHITE\b/gi, 'HARTOWANE ANTISOL GRAFIT'], [/\bCOLORLESS\b/gi, 'BEZBARWNE'], [/^OPTION$/i, 'W OPCJI'],
  [/\(\s*color of illumination\s*:\s*COLD WHITE\s*\)/gi, '(BARWA PODŚWIETLENIA: BIAŁA ZIMNA)'],
  [/\bINSTALLATION INSTRUCTIONS\b/gi, 'INSTRUKCJA MONTAŻU'], [/\bINSTALLATION ACCESSORIES\b/gi, 'AKCESORIA MONTAŻOWE'],
];
const toPl = v => EN_PL.reduce((s, [re, pl]) => s.replace(re, pl), String(v));
/** Opis marketingowy po angielsku (karta VIGO): zamiast niego polski z opisy-mebli.json. */
const isEnglish = s => /\b(the|and|with|is)\b/i.test(s || '');
// literówki z pól materiałów (literowki.json → materialy: „PLASRYKOWA REGÓLOWANA”, „WIOROWA”) i brak odstępu: „HDF2,5”
const TYPO = [...LITEROWKI.materialy.map(([from, to]) => [new RegExp(from, 'gi'), to]), [/\bhdf(?=\d)/gi, 'HDF ']];
const tidy = v => TYPO.reduce((s, [re, ok]) => s.replace(re, ok), toPl(v)).trim().replace(/\s+/g, ' ').replace(/(\d)\s*(MM|CM)\b/gi, (_, n, u) => `${n} ${u.toLowerCase()}`)
  .toLowerCase().replace(/\b(led|hdf|mdf|abs|pcv|pvc|rtv)\b/g, s => s.toUpperCase()).replace(/\s*\(\s*/g, ' (').replace(/\s+,/g, ',');

// ---------------------------------------------------------------------------
// Pomieszczenia (stałe strony). Kuchnia: zestawy kuchenne TIFFANY.
// ---------------------------------------------------------------------------
const ROOMS = [
  { slug: 'salon', name: 'Salon', shortName: 'Salon', genitive: 'salonu', accusative: 'salon', locative: 'w salonie',
    assistantKey: 'salon', description: 'Szafki RTV, komody, witryny, regały, ławy i półki do strefy dziennej.' },
  { slug: 'jadalnia', name: 'Jadalnia', shortName: 'Jadalnia', genitive: 'jadalni', accusative: 'jadalnię', locative: 'w jadalni',
    assistantKey: 'jadalnia', description: 'Stoły, kredensy, witryny i komody: miejsce na zastawę i wspólne posiłki.' },
  { slug: 'sypialnia', name: 'Sypialnia', shortName: 'Sypialnia', genitive: 'sypialni', accusative: 'sypialnię', locative: 'w sypialni',
    assistantKey: 'sypialnia', description: 'Łóżka, szafki nocne, szafy, komody, toaletki i lustra.' },
  { slug: 'pokoj-mlodziezowy', name: 'Pokój młodzieżowy', shortName: 'Pokój młodzieżowy', genitive: 'pokoju młodzieżowego',
    accusative: 'pokój młodzieżowy', locative: 'w pokoju młodzieżowym', assistantKey: 'mlodziezowy',
    description: 'Biurka, łóżka, regały, komody i szafy do pokoju nastolatka.' },
  { slug: 'przedpokoj', name: 'Przedpokój', shortName: 'Przedpokój', genitive: 'przedpokoju', accusative: 'przedpokój',
    locative: 'w przedpokoju', assistantKey: 'przedpokoj', description: 'Szafy, szafki na buty, wieszaki i komody do strefy wejścia.' },
  { slug: 'biuro', name: 'Domowe biuro', shortName: 'Biuro', genitive: 'domowego biura', accusative: 'domowe biuro',
    locative: 'w domowym biurze', assistantKey: 'biuro', description: 'Biurka do pracy i nauki w domu.' },
  { slug: 'kuchnia', name: 'Kuchnia', shortName: 'Kuchnia', genitive: 'kuchni', accusative: 'kuchnię', locative: 'w kuchni',
    assistantKey: 'kuchnia', description: 'Gotowe zestawy kuchenne o długości od 180 do 260 cm.' },
].map((r, i) => ({ ...r, order: i + 1 }));

// ---------------------------------------------------------------------------
// Rodzaje mebli (stałe strony); pomieszczenia rodzaju liczone z kart (PRZEZNACZENIE).
// gender: rodzaj gramatyczny nazwy — do przymiotników („witryna niska”, „stół rozkładany”).
// ---------------------------------------------------------------------------
const TYPES = [
  ['rtv', 'Szafka RTV', 'Szafki RTV', 'szafek RTV', 'szafki-rtv', 'f'],
  ['komoda', 'Komoda', 'Komody', 'komód', 'komody', 'f'],
  ['witryna', 'Witryna', 'Witryny', 'witryn', 'witryny', 'f'],
  ['kredens', 'Kredens', 'Kredensy', 'kredensów', 'kredensy', 'm'],
  ['regal', 'Regał', 'Regały', 'regałów', 'regaly', 'm'],
  ['szafka', 'Szafka', 'Szafki', 'szafek', 'szafki', 'f'],
  ['polka', 'Półka', 'Półki', 'półek', 'polki', 'f'],
  ['lawa', 'Ława', 'Ławy', 'ław', 'lawy', 'f'],
  ['stol', 'Stół', 'Stoły', 'stołów', 'stoly', 'm'],
  ['lozko', 'Łóżko', 'Łóżka', 'łóżek', 'lozka', 'n'],
  ['szafka_nocna', 'Szafka nocna', 'Szafki nocne', 'szafek nocnych', 'szafki-nocne', 'f'],
  ['szafa', 'Szafa', 'Szafy', 'szaf', 'szafy', 'f'],
  ['toaletka', 'Toaletka', 'Toaletki', 'toaletek', 'toaletki', 'f'],
  ['lustro', 'Lustro', 'Lustra', 'luster', 'lustra', 'n'],
  ['biurko', 'Biurko', 'Biurka', 'biurek', 'biurka', 'n'],
  ['szafka_na_buty', 'Szafka na buty', 'Szafki na buty', 'szafek na buty', 'szafki-na-buty', 'f'],
  ['wieszak', 'Wieszak', 'Wieszaki', 'wieszaków', 'wieszaki', 'm'],
  ['kuchnia', 'Zestaw kuchenny', 'Zestawy kuchenne', 'zestawów kuchennych', 'zestawy-kuchenne', 'm'],
].map(([id, name, plural, genitivePlural, slug, gender], i) => ({ id, name, plural, genitivePlural, slug, gender, order: i + 1 }));
const T = Object.fromEntries(TYPES.map(t => [t.id, t]));

// ---------------------------------------------------------------------------
// Dekory (kolory płyt) z kart. hex = kolor próbki w interfejsie (poglądowy, dobrany do zdjęć produktów).
// ---------------------------------------------------------------------------
const DECOR_HEX = { // 21.12.2026: zmierzone na packshotach (największe skupisko koloru w oświetlonej części mebla)
  'dąb cremona torro': '#b79a77', 'dąb cremona cotta': '#bbafa2', 'dąb cremona': '#a29383', 'dąb evoke': '#b08b69',
  'dąb grandson': '#bb9062', 'dąb april': '#835c3e', 'dąb kamienny': '#d0a577', 'dąb craft złoty': '#c0966a',
  'dąb sonoma': '#bfa58d', 'dąb sonoma truflowy': '#7b6a5c', 'dąb castello': '#80614a', 'dąb nagano': '#c79f79',
  'dąb milano': '#744332', 'dąb magia': '#4b3226', 'dąb': '#a69583',
  // ALVARO, VENA, PANDORA, MARGO (karty z 15.12.2026)
  'dąb mavelie': '#b7976d', 'dąb mavuella': '#c8ae86', 'dąb artisan': '#b08a5e', 'dąb barokowy': '#a0714e', 'dąb santana': '#a6937c', 'dąb tabacco': '#7b5b43',
  'wiąz jasny': '#bdb0a3', 'ribeck jasny': '#a9a6a0',
  'orzech': '#6f4f3a', 'orzech ciemny': '#46332b', 'orzech opera': '#613e31', 'orzech opera mat': '#563628', 'wenge': '#35302d',
  'listwa drewno sosnowe': '#d3b184',
  'czarny': '#202020', 'czarny połysk': '#141414', 'grafit': '#3b3d40', 'antracyt mat': '#424241',
  'biały': '#f1f0ec', 'biały mat': '#efede8', 'biały połysk': '#fafafa', 'biel alpejska połysk': '#f7f6f1',
  'kaszmir': '#c9bdac', 'kaszmir mat': '#c7bbaa', 'szary mat': '#6c6963', 'szary połysk': '#a7a8a9',
  'zielony mat': '#2b3f32', 'beton': '#88858a',
};
const WOOD = /dąb|orzech|wenge|drewno|wiąz|ribeck/;
function lightness(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return Math.round((y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y)) / 100;
}
const decorsUsed = new Set();
const partsOf = label => (label || '').toLowerCase().split(' / ').filter(Boolean);
// Drugi dekor w nazwie koloru to zwykle front („dąb mavelie / kaszmir”), ale w tych kolekcjach tylko detal: lamele, wstawki,
// cokół, a w REMI blat. Fronty mają tam kolor korpusu, więc filtr „Kolor frontu” i doradca nie mogą brać detalu za front
// („czarny” przy dębowych frontach ATE, „dąb evoke” przy białych REMI). Sprawdzone na packshotach 21.12.2026.
const ACCENT_SECOND = new Set(['ATE', 'DORIAN', 'FERRO', 'KRIS', 'MARCO', 'MATI', 'NAOMI', 'NOEL', 'PRISCO', 'REMI', 'VERO', 'YORK']);
// …i w pojedynczych kolorach: łóżka ARIS (czarne panele wezgłowia) i IRMA (wstawka w wezgłowiu)
const ACCENT_LABEL = { ARIS: new Set(['dąb evoke / czarny']), IRMA: new Set(['biały / dąb magia']) };
/** Dekory wariantu: korpus, front i detal (accent). */
function finishOf(collName, label) {
  const [body, second, third] = partsOf(label);
  if (second && (ACCENT_SECOND.has(collName) || ACCENT_LABEL[collName]?.has(partsOf(label).join(' / ')))) {
    return { body: decorId(body), front: decorId(body), accent: decorId(second) };
  }
  return { body: body ? decorId(body) : null, front: decorId(second ?? body ?? 'dąb'), accent: third ? decorId(third) : null };
}

// ---------------------------------------------------------------------------
// Katalog z kart produktu
// ---------------------------------------------------------------------------
/** Główne pomieszczenie rodzaju — gdy karta nie ma PRZEZNACZENIA i do przypisania aranżacji do pokoju. */
const TYPE_ROOM = {
  rtv: 'salon', komoda: 'salon', witryna: 'salon', kredens: 'jadalnia', regal: 'salon', szafka: 'salon', polka: 'salon',
  lawa: 'salon', stol: 'jadalnia', lozko: 'sypialnia', szafka_nocna: 'sypialnia', szafa: 'sypialnia', toaletka: 'sypialnia',
  lustro: 'przedpokoj', biurko: 'biuro', szafka_na_buty: 'przedpokoj', wieszak: 'przedpokoj', kuchnia: 'kuchnia',
};
const ADJ = [ // rodzaj w karcie → przymiotnik w nazwie (m, f, n)
  [/NISK/, ['niski', 'niska', 'niskie']], [/WYSOK/, ['wysoki', 'wysoka', 'wysokie']], [/NARO[ŻZ]/, ['narożny', 'narożna', 'narożne']],
  [/WISZ[ĄA]C/, ['wiszący', 'wisząca', 'wiszące']], [/RO[ZŹ]?[KŁ]?[ŁL]?ADAN/, ['rozkładany', 'rozkładana', 'rozkładane']],
  // „WITRYNA LEWA 1W1D”, „WITRYNA L”; „L/P” to mebel uniwersalny, bez strony w nazwie
  [/\bLEW|\sL$/, ['lewy', 'lewa', 'lewe']], [/\bPRAW|\sP$/, ['prawy', 'prawa', 'prawe']],
];
const G = { m: 0, f: 1, n: 2 };
// Lustro: w kartach wymiary w mm („1132 x 546”), czasem w cm („110 x 43”, „wys 147 x szer 52,5”), z liczbą sztuk
// („2X”, „2 SZT.”, „3 LUSTRA”) albo bez wymiarów („SREBRNE KRYSZTAŁOWE”: wstawka w meblach LUXOR). Jednostka tylko przy
// wymiarach: liczby od 300 w górę to mm (lustra mają co najmniej 30 cm), mniejsze to cm.
function mirrorText(raw) {
  const s = String(raw).trim().replace(/\s+/g, ' ');
  if (!/\d/.test(s)) return s;
  // zlepione w karcie: „980X4181X 680X4181” = 980 x 418 i 680 x 418, po 1 szt.
  const glued = [...s.matchAll(/(\d{3,4})X(\d{3})1X?(?=\s|$)/gi)];
  if (glued.length > 1) return glued.map(([, a, b]) => `${a} x ${b} mm`).join(' i ');
  const COUNT_HEAD = /^(\d+)\s*(?:SZT\.?|LUSTR[AO]?)\s*/i, COUNT_TAIL = /\s(\d+)\s*X$/i;
  const count = (COUNT_HEAD.exec(s) || COUNT_TAIL.exec(s) || [])[1];
  const core = s.replace(COUNT_HEAD, '').replace(COUNT_TAIL, '').trim();
  const m = /^wys\.?\s*([\d,]+)\s*x\s*szer\.?\s*([\d,]+)$/i.exec(core) || /^([\d,]+)\s*x\s*([\d,]+)$/i.exec(core);
  if (!m) return s;
  const [a, b] = m.slice(1), unit = Math.max(...[a, b].map(x => parseFloat(x.replace(',', '.')))) >= 300 ? 'mm' : 'cm';
  const dims = /^wys/i.test(core) ? `wys. ${a} x szer. ${b} ${unit}` : `${a} x ${b} ${unit}`;
  return count && count !== '1' ? `${count} szt., ${dims}` : dims;
}
const specsOf = m => specRows(m, { tidy, mirror: mirrorText });
/** Wiersze specyfikacji, których klient szuka po słowie („szafa z lustrem”): identyfikatory bez języka dla wyszukiwarki. */
const FEATURE_ROWS = { 'Lustro': 'lustro', 'Oświetlenie LED': 'led', 'Pojemnik na pościel': 'pojemnik', 'Rozkładany': 'rozkladany' };

/** Zdania o kolekcji z opisów marketingowych: o kolorach, stylu i całej serii — bez zdań o jednej bryle. */
const PIECE = /(^|[\s,(])(szaf\S*|komod\S*|witryn\S*|kredens\S*|rega\S*|łó[żz]\S*|ło[żz]\S*|ław\S*|st[óo]ł\S*|półk\S*|biurk\S*|toaletk\S*|lustr\S*|mebel|mebla|bryła|bryłami|bryły|wieszak\S*|kontenerek)|sprawdzi się w (konfiguracji|kompozycji)|pojedynczy|szuflad|drzwi|wnęk|\bcm\b|\b[A-Z]{1,3}-?\d{1,2}\b/i;
const ABOUT = /kolekcj|seri|kolor|dekor|odcie|drewn|front|połysk|biel|dąb|dęb|orzech|czarn|grafit/i;
// zdania, które opisują jedną bryłę bez jej nazwy („To…”, „Stanowi…”, „Jej kolor…”) albo jej wyposażenie
const PRONOUN_START = /^(To |Stanowi|Dzięki swo|Można|Do |Jej |Jego |Ich |Ustawion|Wykonan|Na |Przeszklen|Górne|Duża|Częściowo|Istnieje|Postaw|Dodaj)/;
function collectionSentences(descs, name) {
  const count = new Map();
  for (const d of descs) {
    for (const s of (d || '').split(/(?<=[.!])\s+(?=[A-ZĄĆĘŁŃÓŚŹŻ])/)) {
      const t = s.trim().replace(/\s+/g, ' ');
      if (t.length < 50 || t.length > 240 || !/[.!]$/.test(t)) continue;
      if (PIECE.test(t) || !ABOUT.test(t) || PRONOUN_START.test(t) || /\b(the|and|with)\b/i.test(t)) continue;
      count.set(t, (count.get(t) || 0) + 1);
    }
  }
  const out = [];
  for (const [s] of [...count].sort((a, b) => (new RegExp(name, 'i').test(b[0]) - new RegExp(name, 'i').test(a[0])) || b[1] - a[1] || a[0].length - b[0].length)) {
    // bez powtórzeń tej samej myśli innymi słowami (wspólne ≥ 50% słów)
    const words = x => new Set(x.toLowerCase().match(/[\p{L}]{4,}/gu));
    const ws = words(s);
    if (!out.some(x => [...words(x)].filter(w => ws.has(w)).length >= 0.5 * Math.min(ws.size, words(x).size))) out.push(s);
  }
  return out;
}

const mostCommon = list => [...list.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1])[0]?.[0];
// Karty spoza eksportu Navireo (tools/data/karty-dodatkowe.json): kolekcje, których karty Liveo jeszcze nie przysłało (FLY).
const DODATKOWE_PATH = join(ROOT, 'tools/data/karty-dodatkowe.json');
const DODATKOWE = existsSync(DODATKOWE_PATH) ? JSON.parse(readFileSync(DODATKOWE_PATH, 'utf8')) : { products: [], kolekcje: {} };
for (const k of DODATKOWE.products) {
  if (KARTY.products.some(x => x.collection === k.collection && x.code === k.code)) throw new Error(`karty-dodatkowe.json: ${k.collection} ${k.code} jest już w kartach Liveo — usuń wpis`);
  // rendery w repo: więcej ujęć niż z kart Liveo (maxPhotos z pliku, domyślnie 4 zdjęcia na mebel)
  KARTY.products.push({ ...k, maxPhotos: k.maxPhotos ?? DODATKOWE.maxPhotos });
}
const collMap = new Map();
for (const k of KARTY.products) {
  if (!collMap.has(k.collection)) collMap.set(k.collection, []);
  collMap.get(k.collection).push(k);
}

/** Opis mebla: bez literówek, ze śródtytułami w osobnych wierszach (opisy.mjs); bez opisu w karcie: opisy-mebli.json. */
function descriptionOf(collName, code, raw) {
  if (!raw || isEnglish(raw)) return OPISY_MEBLI[`${collName} ${code}`] ?? null;
  return structure(punctuation(fixTypos(raw, LITEROWKI.opisy)), COLLECTION_NAMES);
}

const products = [];
const decorId = d => { decorsUsed.add(d); return slugify(d); };
for (const [collName, list] of collMap) {
  const collSlug = slugify(collName);
  for (const k of list) {
    const t = T[k.type];
    const kind = (k.kind || '').toUpperCase();
    let base = t.name;
    // ławostół: w karcie rodzaj „ławostół” albo stół z nazwy handlowej z rodzajem „ława” (ALVARO LA15)
    if (/[ŁL]AWOST[ÓO][ŁL]/.test(kind) || (k.type === 'stol' && /^[ŁL]AWA\b/.test(kind))) base = 'Ławostół';
    if (/BIELI[ŹZ]NIARK/.test(kind)) base = 'Bieliźniarka';
    for (const [rx, forms] of ADJ) if (rx.test(kind) && k.type !== 'lozko') { base += ` ${forms[G[t.gender]]}`; break; }
    // „PÓŁKI DO SZAFY”: wkłady do środka szafy, a nie półki wiszące. Nie ma ich w doradcy ani w kompletach (accessory).
    const insert = k.type === 'polka' && /^PÓŁKI\b/.test(kind);
    if (insert) base = 'Półki do szafy';
    let name;
    if (k.type === 'lozko') {
      const ver = k.bed.storage ? ' z pojemnikiem' : !k.bed.slats ? ' bez stelaża' : '';
      name = `Łóżko${k.bed.size ? ` ${k.bed.size}` : ''}${ver} ${collName} ${k.model}`;
    } else if (k.type === 'kuchnia') {
      name = `Zestaw kuchenny ${collName} ${k.kitchenLength} cm`;
    } else {
      name = `${base} ${collName} ${k.model}`;
    }

    // wymiary: stoły i ławy — długość × szerokość × wysokość (w kartach długość bywa w osobnej kolumnie)
    let { w, h, d, len } = k.dims;
    if (k.type === 'stol' || k.type === 'lawa') {
      if (len) { if (!h && d) { h = d; d = undefined; } d = w && w <= len ? w : d; w = len; }
      else if (w && d && d > w) [w, d] = [d, w];
    }
    if (k.type === 'kuchnia') w = k.kitchenLength;
    const dims = Object.fromEntries(Object.entries({ w, h, d }).filter(([, v]) => v));

    const seen = new Set();
    const variants = k.variants.map(v => {
      let code = slugify(v.label || 'standard');
      while (seen.has(code)) code += '-2';
      seen.add(code);
      const photo = photosOf(k, v).map(image).find(Boolean) ?? null;
      const scene = v.arrangements.map(image).find(Boolean) ?? null;
      return {
        code, sku: v.symbol, ean: v.ean, colorLabel: v.label || 'Standard',
        finish: finishOf(collName, v.label),
        images: { packshot: photo ?? scene, packshotIsScene: !photo && !!scene },
        // dodatkowe zdjęcia z karty (do 3, pobrane lokalnie; karty dodatkowe do maxPhotos − 1); brakujące na serwerze Liveo pomijamy
        gallery: photosOf(k, v).slice(1, k.maxPhotos ?? 4).map(image).filter(g => g && g.base !== photo?.base),
        description: descriptionOf(collName, k.code, v.description),
      };
    });

    // ten sam EAN drugi raz bez wymiarów to pusty wiersz arkusza, a nie następna paczka
    let packages = k.packages.filter((x, i, all) => x.w || (x.ean && all.findIndex(y => y.ean === x.ean) === i));
    const grossKg = packages.every(x => x.kg) ? packages.reduce((a, x) => a + x.kg, 0) : 0;
    for (const x of packages) if (x.w && x.kg > 1.2 * x.w * x.h * x.d / 1000) console.warn(`paczki: ${name}, EAN ${x.ean}: ${x.kg} kg przy ${x.w} × ${x.h} × ${x.d} cm, sprawdź kartę`);
    // paczki lżejsze niż mebel: karta nie ma ich wszystkich, więc strona nie podaje ich liczby ani wagi
    if (grossKg && grossKg < 0.95 * k.netKg) {
      console.warn(`paczki: ${name}: razem ${grossKg.toFixed(1)} kg przy meblu ${k.netKg} kg, lista niepełna, nie pokazujemy`);
      packages = [];
    }
    // karty przypisują biurka tylko do salonu i pokoju młodzieżowego, a pasują też do domowego biura
    const rooms = [...new Set([...(k.rooms.length ? k.rooms : [TYPE_ROOM[k.type]]), ...(k.type === 'biurko' ? ['biuro'] : [])])];
    const def = variants.find(v => v.images.packshot && !v.images.packshotIsScene) ?? variants.find(v => v.images.packshot) ?? variants[0];
    // wariant bez własnego zdjęcia i bez aranżacji (np. zestaw kuchenny w innym kolorze) → zdjęcie innego wariantu, poglądowo
    for (const v of variants) if (!v.images.packshot && def.images.packshot) v.images = { packshot: def.images.packshot, packshotIsScene: true };
    const specs = specsOf(k.materials);
    products.push({
      id: slugOf(name, insert, t, collName, k), sku: k.model, slug: slugOf(name, insert, t, collName, k), name, collection: collSlug, type: k.type,
      kindLabel: cap(tidy(k.kind || t.name)), layout: k.layout || null, rooms,
      dims, weightKg: k.netKg != null ? Math.round(k.netKg * 100) / 100 : null, grossKg: k.grossKg ?? (grossKg ? Math.round(grossKg * 10) / 10 : null),
      variants: [def, ...variants.filter(v => v !== def)],
      description: def.description ?? variants.find(v => v.description)?.description ?? null,
      specs, features: specs.map(r => FEATURE_ROWS[r.label]).filter(Boolean),
      delivery72: k.delivery72,
      assembly: /SAMODZIELN|SELF-ASSEMBLY/i.test(k.assembly || '') ? 'do samodzielnego montażu' : k.assembly ? tidy(k.assembly) : null,
      equipment: k.equipment ? tidy(k.equipment) : null,
      packages: packages.map(x => ({ ean: x.ean ?? null, w: x.w ?? null, h: x.h ?? null, d: x.d ?? null, kg: x.kg ?? null })),
      drawing: image(k.drawing),
      documents: {
        instruction: live(k.instruction) ?? manual(k),
        // animacja 360°: z karty, gdy plik jest na serwerze Liveo; inaczej z serwera (spis w serwer-liveo.json), na końcu Dysk Google
        animation: SERWER.animations?.[`${collName} ${k.code}`] ?? live(k.animation),
        drawing: image(k.drawing) ? null : isManual(k.drawing) ? null : live(k.drawing),
      },
      bed: k.bed ?? null, kitchenLength: k.kitchenLength ?? null,
      style: k.style === 'glamour' ? 'glamour' : 'nowoczesny',
      images: { packshot: def.images.packshot },
      // karta spoza Navireo bez wymiarów (FLY): na stronie „Wymiary sprawdzisz w salonie partnerskim” zamiast liczb
      ...(k.dimsPending ? { dimsPending: true } : {}),
      ...(insert ? { accessory: true } : {}),
      isNew: false, bestseller: false, demo: false,
    });
  }
}
/** Adres z nazwy; poprawiona nazwa (półki do szafy, regał zamiast witryny) i słowo „lewa” albo „prawa” nie zmieniają adresu,
 *  pod którym mebel już jest. */
function slugOf(name, insert, type, collName, k) {
  return slugify(insert ? `${type.name} ${collName} ${k.model}` : k.oldName ?? name.replace(/ (?:lew|praw)[yae](?= )/, ''));
}
// unikalne slugi (np. ta sama ława w dwóch kolekcjach ma różne nazwy, ale na wszelki wypadek)
const slugs = new Map();
for (const p of products) {
  const n = (slugs.get(p.slug) || 0) + 1;
  slugs.set(p.slug, n);
  if (n > 1) p.slug = p.id = `${p.slug}-${n}`;
}

// Kolekcje: kolory, pomieszczenia, aranżacje (z pokojem), opis ze zdań wspólnych dla kolekcji
const collections = [...collMap.keys()].map(collName => {
  const slug = slugify(collName);
  const items = products.filter(p => p.collection === slug);
  const finishCount = new Map();
  for (const p of items) for (const v of p.variants) {
    const e = finishCount.get(v.code) || { code: v.code, label: v.colorLabel, ...v.finish, n: 0 };
    e.n++;
    finishCount.set(v.code, e);
  }
  const finishes = [...finishCount.values()].sort((a, b) => b.n - a.n).map(({ n, ...f }) => f);
  const roomCount = new Map();
  for (const p of items) for (const r of p.rooms) roomCount.set(r, (roomCount.get(r) || 0) + 1);
  const collRooms = ROOMS.map(r => r.slug).filter(r => roomCount.has(r)).sort((a, b) => roomCount.get(b) - roomCount.get(a));
  // aranżacja → pomieszczenie: najczęstsze główne pomieszczenie mebli, które ją podają w karcie
  const arrRoom = new Map();
  for (const k of collMap.get(collName)) for (const v of k.variants) for (const a of v.arrangements) {
    const m = arrRoom.get(fixed(a)) || new Map();
    const r = TYPE_ROOM[k.type];
    m.set(r, (m.get(r) || 0) + 1);
    arrRoom.set(fixed(a), m);
  }
  // aranżacje z kart, potem z serwera Liveo (spoza kart, np. BESTO_06, FORREST_04)
  const arrUrls = [...new Set([...(KARTY.arrangements[collName] || []), ...(SERWER.arrangements?.[collName] || [])].map(fixed))].slice(0, ARRANGEMENTS_PER_COLLECTION);
  const arrangements = arrUrls.map(u => {
    const img = image(u);
    if (!img) return null;
    const votes = [...(arrRoom.get(u) || new Map())].sort((a, b) => b[1] - a[1]);
    return { ...img, url: u, room: votes[0]?.[0] ?? collRooms[0], ...(HD[u] && img.w >= 1600 ? { ai: true } : {}) };
  }).filter(Boolean)
    // najpierw zdjęcia tej kolekcji (nazwa w pliku), potem wspólne z innych kart (np. stół z kolekcji G-TE przy IRMA)
    .map((a, i) => ({ a, i, own: decodeURIComponent(a.url).toLowerCase().replace(/[^a-z0-9]/g, '').includes(collName.toLowerCase().replace(/[^a-z0-9]/g, '')) }))
    .sort((x, y) => (y.own - x.own) || (x.i - y.i))
    .map(x => x.a);
  const descs = collMap.get(collName).flatMap(k => k.variants.map(v => v.description));
  const sentences = collectionSentences(descs, collName);
  const top = finishes[0];
  const multi = finishes.filter(f => partsOf(f.label).length > 1);
  const shared = multi.length > 2 && multi.every(f => partsOf(f.label)[0] === partsOf(multi[0].label)[0]) ? partsOf(multi[0].label)[0] : null;
  const colorPhrase = shared ? `${shared} i fronty w ${multi.length} kolorach` : joinPl(partsOf(top?.label));
  const n = items.length;
  const meble = n === 1 ? 'mebel' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'meble' : 'mebli';
  const roomGen = collRooms.slice(0, 3).map(r => ROOMS.find(x => x.slug === r).genitive);
  // kolekcja z jednym meblem w wielu kolorach (MARGO: komoda MG01 w 10 kolorach) — bez „1 mebel”
  const single = n === 1 && finishes.length > 2;
  return {
    slug, name: collName,
    tagline: single ? `${T[items[0].type].name} w ${finishes.length} kolorach do ${joinPl(roomGen)}.` : `${cap(colorPhrase)}. ${n} ${meble} do ${joinPl(roomGen)}.`,
    description: OPISY_KOLEKCJI[collName] ?? (sentences.slice(0, 2).join(' ')
      || (single
        ? `${items[0].name} w ${finishes.length} kolorach: ${joinPl(finishes.map(f => f.label.toLowerCase()))}. Do ${joinPl(collRooms.map(r => ROOMS.find(x => x.slug === r).genitive))}.`
        : `Kolekcja ${collName} to ${n} ${meble} do ${joinPl(collRooms.map(r => ROOMS.find(x => x.slug === r).genitive))} w ${finishes.length === 1 ? 'kolorze' : 'kolorach'}: ${joinPl(finishes.map(f => f.label.toLowerCase()))}.`)),
    style: items.some(p => p.style === 'glamour') ? 'glamour' : 'nowoczesny',
    rooms: collRooms, heroRoom: mostCommon(arrangements.map(a => a.room)) ?? collRooms[0], finishes, arrangements,
    productCount: n, isNew: false, demo: false,
  };
});
// kolejność: najszersze kolekcje (najwięcej wariantów) i z aranżacjami najpierw
collections.sort((a, b) => (b.arrangements.length > 0) - (a.arrangements.length > 0)
  || products.filter(p => p.collection === b.slug).reduce((s, p) => s + p.variants.length, 0) - products.filter(p => p.collection === a.slug).reduce((s, p) => s + p.variants.length, 0)
  || a.name.localeCompare(b.name, 'pl'));
collections.forEach((c, i) => { c.order = i + 1; });
// nowe kolekcje z kart dodatkowych: oznaczenie „Nowość” na kolekcji i jej meblach, własny opis (zamiast złożonego z kart)
for (const [name, extra] of Object.entries(DODATKOWE.kolekcje ?? {})) {
  const c = collections.find(x => x.name === name);
  if (!c) continue;
  if (extra.isNew) { c.isNew = true; for (const p of products) if (p.collection === c.slug) p.isNew = true; }
  if (extra.tagline) c.tagline = extra.tagline;
  if (extra.description) c.description = extra.description;
}

const types = TYPES.filter(t => products.some(p => p.type === t.id)).map(t => ({
  ...t, rooms: ROOMS.map(r => r.slug).filter(r => products.some(p => p.type === t.id && p.rooms.includes(r))),
}));
const FINISHES = [...decorsUsed].sort().map(label => {
  const hex = DECOR_HEX[label];
  if (!hex) throw new Error(`Brak próbki koloru dla dekoru „${label}” (DECOR_HEX w generate.mjs)`);
  return { id: slugify(label), label: cap(label), group: 'board', hex, wood: WOOD.test(label), light: lightness(hex), gloss: /połysk/.test(label) };
});
// ---------------------------------------------------------------------------
// Ceny ze sklepu liveomeble.pl (1:1). Wariant łączymy ze stroną sklepu:
//   1) po indeksie (reference = symbol wariantu w karcie, np. „DT01 D/C/T/A KPL”),
//   2) gdy sklep nie podaje indeksu (np. DANTE) — po modelu („Kod / symbol producenta”) i kolorach (korpus + front).
// Kilka stron sklepu z różną ceną dla jednego wariantu → bierzemy tę, której nazwa zawiera model mebla
// (np. łóżko BT12/140, a nie BT12/160 z błędnie wpisanym indeksem). Dalej niejednoznacznie → wariant bez ceny
// i wpis w meta.prices.unresolved (nie zgadujemy). Brak strony w sklepie → meta.prices.missing.
// ---------------------------------------------------------------------------
const refKey = s => String(s ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
const plain = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l');
const modelKey = s => plain(s).replace(/[^a-z0-9]/g, '');
const words = s => plain(s).split(/[^a-z0-9]+/).filter(Boolean);
const jaccard = (a, b) => {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return a.size + b.size - n ? n / (a.size + b.size - n) : 0;
};
// Słowa kolorów = słowa z nazw kolorów w katalogu („dąb”, „evoke”, „zielony”, „mat” …)
const COLOR_WORDS = new Set(products.flatMap(p => p.variants.flatMap(v => words(v.colorLabel))));
const colorSet = s => new Set(words(s).filter(w => COLOR_WORDS.has(w)));
const labelColors = v => colorSet(v.colorLabel);
// Kolory strony sklepu: atrybuty (korpus, front), a gdy ich nie ma — adres strony („…-lawa-rozkladana-dab-evoke.html”)
const shopColors = it => {
  const attrs = new Set([...colorSet(it.body), ...colorSet(it.front)]);
  return attrs.size ? attrs : colorSet((it.url.split('/').pop() ?? '').replace(/^\d+-\d+-|\.html$/g, ''));
};
// Model: pierwsze słowo indeksu wariantu („BT12/160”, „DT01”); rozmiar łóżka i pojemnik na pościel (S.P.)
const token = v => String(v.sku).split(' ')[0];
// numer bez zer wiodących po obu stronach: sklep bywa „NA-1”, karta „NA01”
const baseOf = s => modelKey(String(s ?? '').split('/')[0]).replace(/([a-z])0+(\d)/g, '$1$2');
// po rozmiarze bywa podkreślenie z kodem koloru (VENA: „VN10/140_K810PW S.P.”)
const SIZE = /(?:\/|\b)(80|90|120|140|160|180|200)(?![0-9])/;
const variantSize = v => SIZE.exec(token(v))?.[1] ?? null;
const shopSize = it => SIZE.exec(`${it.model ?? ''} ${it.name ?? ''}`)?.[1] ?? null;
const hasSP = s => /\bS\s?[./]?\s?P\b/i.test(s ?? '');
const shopSP = it => hasSP(it.model) || /Z POJEMNIKIEM/i.test(it.name ?? '');

const shopItems = CENY?.items ?? [];
const group = key => {
  const m = new Map();
  for (const it of shopItems) {
    const k = key(it);
    if (k) m.set(k, [...(m.get(k) ?? []), it]);
  }
  return m;
};
const byRef = group(it => it.reference && refKey(it.reference));
const byBase = group(it => (it.model || /^_?([A-Z]{1,3}\d{1,3})\b/.exec(it.name ?? '')?.[1]) && baseOf(it.model || /^_?([A-Z]{1,3}\d{1,3})\b/.exec(it.name)[1]));

/** Czy strona sklepu może opisywać ten wariant: model (bez rozmiaru), rozmiar łóżka, pojemnik, kolekcja. */
function compatible(it, p, v) {
  const base = baseOf(token(v));
  if (it.model && baseOf(it.model) !== base && baseOf(it.model) !== baseOf(p.sku)) return false;
  if (it.collection && modelKey(it.collection) !== modelKey(p.collection)) return false;
  const vs = variantSize(v), ss = shopSize(it);
  if (vs && ss && vs !== ss) return false;
  // łóżko z pojemnikiem i bez to dwa osobne meble o innej cenie, a sklep bywa, że ma stronę tylko jednego z nich
  if (p.bed && !!p.bed.storage !== shopSP(it)) return false;
  return true;
}
/** Warianty tego samego mebla, które różni tylko kolor (ten sam model, rozmiar i pojemnik). */
const siblings = (p, v) => p.variants.filter(x => baseOf(token(x)) === baseOf(token(v)) && variantSize(x) === variantSize(v) && hasSP(x.sku) === hasSP(v.sku));
/** Kolory strony wskazują właśnie ten wariant: wszystkie są w nazwie jego koloru i pasuje najlepiej spośród rodzeństwa. */
function colorPoints(it, p, v) {
  const sib = siblings(p, v);
  const S = shopColors(it);
  const fits = S.size > 0 && [...S].every(w => labelColors(v).has(w));
  // jedyny wariant: strona bez kolorów albo o innym zapisie koloru też pasuje, ale zgodna kolorem wygrywa
  // (np. ława LA01 jest w trzech kolekcjach, a strony sklepu różnią się tylko kolorem w adresie)
  if (sib.length === 1) return fits ? 1 + jaccard(S, labelColors(v)) : 0.01;
  if (!fits) return 0;
  const mine = jaccard(S, labelColors(v));
  return sib.every(o => o === v || jaccard(S, labelColors(o)) < mine) ? mine : 0;
}

function shopFor(p, v) {
  const same = l => l.every(it => it.price === l[0].price && it.regular === l[0].regular);
  let how = 'indeks';
  let list = (byRef.get(refKey(v.sku)) ?? []).filter(it => compatible(it, p, v));
  if (!list.length || !same(list)) {
    // bez indeksu albo indeks na kilku stronach z różną ceną → model + rozmiar + kolory
    const pool = list.length ? list : (byBase.get(baseOf(token(v))) ?? []).filter(it => compatible(it, p, v));
    if (!list.length) how = 'model i kolor';
    const scored = pool.map(it => ({ it, pts: colorPoints(it, p, v) })).filter(x => x.pts > 0);
    const top = Math.max(0, ...scored.map(x => x.pts));
    list = scored.filter(x => x.pts === top).map(x => x.it);
  }
  if (!list.length) return { how: null };
  if (!same(list)) return { how, conflict: list };
  return { how, it: list[0] };
}

// Data ze sklepu „2026-11-30 23:59:59” (czas polski) → chwila w ISO; koniec promocji = pierwsza chwila PO niej.
const shopDate = (v, end = false) => {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(v ?? '');
  if (!m || m[1].startsWith('0000')) return null;
  const iso = warsawISO(m[1], +m[2], +m[3]);
  return end && m[2] === '23' && m[3] === '59' ? new Date(+new Date(iso) + 60_000).toISOString() : new Date(iso).toISOString();
};
const promotions = [];
const priceStats = { byIndex: 0, byModelColor: 0, missing: [], unresolved: [] };
const chosen = new Map(); // wariant → strona sklepu
for (const p of products) {
  for (const v of p.variants) {
    const r = shopFor(p, v);
    if (!r.how) { priceStats.missing.push(v.sku); continue; }
    if (r.conflict) { priceStats.unresolved.push(`${v.sku}: ${r.conflict.map(it => `${it.price}${it.regular ? `/${it.regular}` : ''} ${it.url}`).join(' | ')}`); continue; }
    const c = r.it;
    chosen.set(v, c);
    if (r.how === 'indeks') priceStats.byIndex++; else priceStats.byModelColor++;
    v.basePrice = c.regular ?? c.price;
    if (c.regular && c.price < c.regular) {
      promotions.push({
        id: `sklep-${slugify(v.sku)}-${slugify(p.slug)}`,
        label: 'Promocja',
        kind: 'fixedPrice',
        value: c.price,
        // ten sam indeks bywa w kilku kolekcjach (ława LA11 w ASTON, FERRO i MILTON), a sklep ma dla nich osobne strony
        // z różną ceną (16.12.2026: „LA11 dąb cremona” 399 zł, „LA11 dąb cremona torro” 329 zł w promocji) —
        // promocja dotyczy mebla w tej kolekcji, której strona sklepu ją podaje
        scope: { skus: [v.sku], collections: [p.collection] },
        startsAt: shopDate(c.from),
        endsAt: shopDate(c.to, true),
        // Omnibus ze sklepu („Najniższa cena tego produktu z ostatnich 30 dni”) — 1:1, gdy sklep ją podaje
        ...(c.omnibus ? { lowest30: c.omnibus } : {}),
        source: c.url,
      });
    }
  }
}
const pricedVariants = priceStats.byIndex + priceStats.byModelColor;
// Kontrola 1:1: cena policzona przez stronę (priceFor) = cena w sklepie, co do grosza, dla każdego wariantu z ceną.
const NOW_CHECK = CENY ? new Date(CENY.fetchedAt) : new Date();
const priceMismatch = [];
for (const p of products) {
  for (const v of p.variants) {
    const c = chosen.get(v);
    if (!c) continue;
    const r = priceFor(p, v.code, promotions, NOW_CHECK);
    if (r.price !== c.price || (r.regular ?? null) !== (c.regular ?? null)) priceMismatch.push(`${v.sku}: sklep ${c.price}/${c.regular}, strona ${r.price}/${r.regular}`);
    if (c.regular && c.omnibus && r.lowest30 !== c.omnibus) priceMismatch.push(`${v.sku}: Omnibus sklep ${c.omnibus}, strona ${r.lowest30}`);
  }
}
if (priceMismatch.length) {
  console.error(`Ceny niezgodne ze sklepem:\n- ${priceMismatch.join('\n- ')}`);
  process.exit(1);
}
if (CENY) {
  console.log(`Ceny ze sklepu: ${pricedVariants} z ${products.reduce((a, p) => a + p.variants.length, 0)} wariantów `
    + `(po indeksie ${priceStats.byIndex}, po modelu i kolorze ${priceStats.byModelColor}), promocji ${promotions.length}, `
    + `bez strony w sklepie ${priceStats.missing.length}, niejednoznacznych ${priceStats.unresolved.length}`);
}

// ---------------------------------------------------------------------------
// Kody pocztowe: 2 pierwsze cyfry → przybliżony środek okręgu (±kilkadziesiąt km).
// Prefiks 79 nie jest używany (okręg szczeciński: 70–78).
// ---------------------------------------------------------------------------
const PC = [
  ['00', 'Warszawa – Śródmieście', 'mazowieckie', 52.231, 21.006],
  ['01', 'Warszawa – Wola, Bemowo, Bielany, Żoliborz', 'mazowieckie', 52.262, 20.945],
  ['02', 'Warszawa – Mokotów, Ochota, Ursynów, Włochy', 'mazowieckie', 52.180, 20.990],
  ['03', 'Warszawa – Praga-Północ, Targówek, Białołęka', 'mazowieckie', 52.285, 21.050],
  ['04', 'Warszawa – Praga-Południe, Wawer, Wesoła', 'mazowieckie', 52.225, 21.125],
  ['05', 'Okolice Warszawy (Pruszków, Piaseczno, Legionowo, Otwock, Mińsk Mazowiecki)', 'mazowieckie', 52.200, 21.050],
  ['06', 'Ciechanów, Mława, Pułtusk, Przasnysz', 'mazowieckie', 52.850, 20.800],
  ['07', 'Ostrołęka, Wyszków, Ostrów Mazowiecka, Węgrów', 'mazowieckie', 52.850, 21.600],
  ['08', 'Siedlce, Garwolin, Sokołów Podlaski, Łosice', 'mazowieckie', 52.050, 22.100],
  ['09', 'Płock, Płońsk, Sierpc, Gostynin', 'mazowieckie', 52.550, 19.900],
  ['10', 'Olsztyn', 'warmińsko-mazurskie', 53.778, 20.480],
  ['11', 'Okolice Olsztyna, Kętrzyn, Giżycko, Mrągowo, Bartoszyce', 'warmińsko-mazurskie', 54.000, 21.100],
  ['12', 'Szczytno, Pisz', 'warmińsko-mazurskie', 53.600, 21.400],
  ['13', 'Działdowo, Nidzica, Nowe Miasto Lubawskie', 'warmińsko-mazurskie', 53.300, 20.100],
  ['14', 'Ostróda, Iława, Braniewo, Pasłęk', 'warmińsko-mazurskie', 53.850, 19.800],
  ['15', 'Białystok', 'podlaskie', 53.133, 23.164],
  ['16', 'Okolice Białegostoku, Suwałki, Augustów, Sokółka', 'podlaskie', 53.700, 23.100],
  ['17', 'Bielsk Podlaski, Hajnówka, Siemiatycze', 'podlaskie', 52.700, 23.300],
  ['18', 'Łomża, Zambrów, Kolno, Wysokie Mazowieckie', 'podlaskie', 53.150, 22.100],
  ['19', 'Ełk, Grajewo, Olecko, Gołdap, Mońki', 'warmińsko-mazurskie', 53.850, 22.400],
  ['20', 'Lublin', 'lubelskie', 51.246, 22.568],
  ['21', 'Okolice Lublina, Biała Podlaska, Lubartów, Radzyń Podlaski, Łuków', 'lubelskie', 51.650, 22.800],
  ['22', 'Chełm, Zamość, Hrubieszów, Krasnystaw, Tomaszów Lubelski', 'lubelskie', 50.950, 23.300],
  ['23', 'Kraśnik, Biłgoraj, Janów Lubelski', 'lubelskie', 50.750, 22.450],
  ['24', 'Puławy, Opole Lubelskie, Bełżyce', 'lubelskie', 51.300, 22.000],
  ['25', 'Kielce', 'świętokrzyskie', 50.866, 20.628],
  ['26', 'Radom, Skarżysko-Kamienna, Końskie, Opoczno', 'mazowieckie', 51.250, 20.850],
  ['27', 'Starachowice, Ostrowiec Świętokrzyski, Sandomierz, Opatów', 'świętokrzyskie', 50.900, 21.450],
  ['28', 'Busko-Zdrój, Jędrzejów, Pińczów, Staszów', 'świętokrzyskie', 50.500, 20.750],
  ['29', 'Włoszczowa i okolice', 'świętokrzyskie', 50.850, 19.950],
  ['30', 'Kraków – Śródmieście, Krowodrza, Podgórze', 'małopolskie', 50.050, 19.920],
  ['31', 'Kraków – Nowa Huta, Czyżyny, Prądnik', 'małopolskie', 50.075, 20.010],
  ['32', 'Okolice Krakowa, Olkusz, Chrzanów, Oświęcim, Bochnia, Wieliczka, Myślenice', 'małopolskie', 50.100, 19.800],
  ['33', 'Tarnów, Nowy Sącz, Dąbrowa Tarnowska', 'małopolskie', 49.850, 20.850],
  ['34', 'Nowy Targ, Zakopane, Wadowice, Żywiec, Limanowa, Sucha Beskidzka', 'małopolskie', 49.650, 19.800],
  ['35', 'Rzeszów', 'podkarpackie', 50.041, 21.999],
  ['36', 'Okolice Rzeszowa, Kolbuszowa, Brzozów, Głogów Małopolski', 'podkarpackie', 50.000, 21.900],
  ['37', 'Przemyśl, Jarosław, Przeworsk, Łańcut, Leżajsk, Stalowa Wola, Nisko, Lubaczów', 'podkarpackie', 50.200, 22.500],
  ['38', 'Krosno, Jasło, Sanok, Gorlice, Strzyżów, Lesko, Ustrzyki Dolne', 'podkarpackie', 49.600, 21.900],
  ['39', 'Dębica, Mielec, Tarnobrzeg, Ropczyce', 'podkarpackie', 50.250, 21.500],
  ['40', 'Katowice', 'śląskie', 50.264, 19.024],
  ['41', 'Sosnowiec, Chorzów, Bytom, Zabrze, Ruda Śląska', 'śląskie', 50.300, 18.950],
  ['42', 'Częstochowa, Będzin, Zawiercie, Lubliniec, Tarnowskie Góry', 'śląskie', 50.650, 19.000],
  ['43', 'Bielsko-Biała, Tychy, Pszczyna, Cieszyn, Jaworzno', 'śląskie', 49.950, 19.000],
  ['44', 'Gliwice, Rybnik, Wodzisław Śląski, Jastrzębie-Zdrój, Żory', 'śląskie', 50.100, 18.600],
  ['45', 'Opole', 'opolskie', 50.675, 17.921],
  ['46', 'Kluczbork, Namysłów, Olesno', 'opolskie', 50.950, 18.100],
  ['47', 'Kędzierzyn-Koźle, Strzelce Opolskie, Racibórz', 'opolskie', 50.300, 18.200],
  ['48', 'Nysa, Prudnik, Głubczyce', 'opolskie', 50.400, 17.500],
  ['49', 'Brzeg, Grodków, Niemodlin', 'opolskie', 50.750, 17.400],
  ['50', 'Wrocław – Śródmieście, Stare Miasto', 'dolnośląskie', 51.108, 17.035],
  ['51', 'Wrocław – Psie Pole', 'dolnośląskie', 51.135, 17.080],
  ['52', 'Wrocław – Krzyki (Brochów, Klecina)', 'dolnośląskie', 51.075, 17.010],
  ['53', 'Wrocław – Fabryczna, Krzyki', 'dolnośląskie', 51.095, 16.975],
  ['54', 'Wrocław – Fabryczna (Leśnica, Kozanów)', 'dolnośląskie', 51.130, 16.930],
  ['55', 'Okolice Wrocławia, Oława, Trzebnica, Środa Śląska', 'dolnośląskie', 51.100, 17.000],
  ['56', 'Oleśnica, Milicz, Syców, Góra', 'dolnośląskie', 51.400, 17.300],
  ['57', 'Kłodzko, Ząbkowice Śląskie, Strzelin', 'dolnośląskie', 50.550, 16.800],
  ['58', 'Wałbrzych, Świdnica, Jelenia Góra, Dzierżoniów', 'dolnośląskie', 50.800, 16.100],
  ['59', 'Legnica, Lubin, Bolesławiec, Zgorzelec, Jawor', 'dolnośląskie', 51.200, 15.900],
  ['60', 'Poznań – Grunwald, Jeżyce', 'wielkopolskie', 52.400, 16.880],
  ['61', 'Poznań – Stare Miasto, Nowe Miasto, Wilda', 'wielkopolskie', 52.405, 16.950],
  ['62', 'Gniezno, Konin, Września, Kalisz, Koło, Turek', 'wielkopolskie', 52.250, 17.950],
  ['63', 'Ostrów Wielkopolski, Jarocin, Krotoszyn, Kępno, Gostyń', 'wielkopolskie', 51.700, 17.600],
  ['64', 'Leszno, Piła, Kościan, Szamotuły, Nowy Tomyśl', 'wielkopolskie', 52.400, 16.600],
  ['65', 'Zielona Góra', 'lubuskie', 51.936, 15.506],
  ['66', 'Gorzów Wielkopolski, Świebodzin, Międzyrzecz, Krosno Odrzańskie', 'lubuskie', 52.400, 15.300],
  ['67', 'Nowa Sól, Głogów, Wschowa', 'lubuskie', 51.700, 15.900],
  ['68', 'Żary, Żagań, Lubsko', 'lubuskie', 51.600, 15.100],
  ['69', 'Słubice, Sulęcin, Rzepin', 'lubuskie', 52.400, 14.800],
  ['70', 'Szczecin – Śródmieście, Zachód, Prawobrzeże', 'zachodniopomorskie', 53.425, 14.560],
  ['71', 'Szczecin – Północ, Pogodno', 'zachodniopomorskie', 53.455, 14.530],
  ['72', 'Police, Goleniów, Świnoujście, Kamień Pomorski, Gryfice', 'zachodniopomorskie', 53.700, 14.800],
  ['73', 'Stargard, Choszczno, Łobez', 'zachodniopomorskie', 53.350, 15.300],
  ['74', 'Gryfino, Myślibórz, Pyrzyce, Dębno', 'zachodniopomorskie', 53.000, 14.700],
  ['75', 'Koszalin', 'zachodniopomorskie', 54.194, 16.172],
  ['76', 'Słupsk, Sławno, Darłowo', 'pomorskie', 54.400, 16.800],
  ['77', 'Bytów, Miastko, Człuchów, Złotów', 'pomorskie', 53.850, 17.100],
  ['78', 'Kołobrzeg, Białogard, Szczecinek, Wałcz, Drawsko Pomorskie', 'zachodniopomorskie', 53.700, 16.000],
  ['80', 'Gdańsk', 'pomorskie', 54.352, 18.647],
  ['81', 'Gdynia, Sopot', 'pomorskie', 54.500, 18.540],
  ['82', 'Elbląg, Malbork, Kwidzyn, Sztum', 'warmińsko-mazurskie', 54.000, 19.200],
  ['83', 'Tczew, Starogard Gdański, Kościerzyna, Kartuzy, Pruszcz Gdański', 'pomorskie', 54.100, 18.300],
  ['84', 'Wejherowo, Lębork, Puck, Rumia', 'pomorskie', 54.600, 18.000],
  ['85', 'Bydgoszcz', 'kujawsko-pomorskie', 53.123, 18.008],
  ['86', 'Świecie, Chełmno, Grudziądz, Solec Kujawski', 'kujawsko-pomorskie', 53.350, 18.500],
  ['87', 'Toruń, Włocławek, Brodnica, Lipno, Rypin', 'kujawsko-pomorskie', 52.950, 18.950],
  ['88', 'Inowrocław, Mogilno, Żnin, Radziejów', 'kujawsko-pomorskie', 52.750, 18.000],
  ['89', 'Nakło nad Notecią, Chojnice, Tuchola, Szubin', 'kujawsko-pomorskie', 53.400, 17.600],
  ['90', 'Łódź – Śródmieście, Polesie', 'łódzkie', 51.768, 19.457],
  ['91', 'Łódź – Bałuty', 'łódzkie', 51.800, 19.445],
  ['92', 'Łódź – Widzew', 'łódzkie', 51.758, 19.530],
  ['93', 'Łódź – Górna, Polesie', 'łódzkie', 51.730, 19.460],
  ['94', 'Łódź – Polesie (Retkinia, Teofilów)', 'łódzkie', 51.765, 19.385],
  ['95', 'Zgierz, Pabianice, Ozorków, Brzeziny, Koluszki', 'łódzkie', 51.800, 19.450],
  ['96', 'Skierniewice, Żyrardów, Sochaczew, Rawa Mazowiecka', 'łódzkie', 52.000, 20.200],
  ['97', 'Piotrków Trybunalski, Bełchatów, Tomaszów Mazowiecki, Radomsko', 'łódzkie', 51.300, 19.700],
  ['98', 'Sieradz, Wieluń, Zduńska Wola, Łask, Wieruszów', 'łódzkie', 51.500, 18.800],
  ['99', 'Kutno, Łowicz, Łęczyca, Poddębice', 'łódzkie', 52.150, 19.400],
];
const postcodes = {
  precision: 'prefix-2',
  note: 'Przybliżone środki okręgów pocztowych (pierwsze 2 cyfry kodu); dokładność rzędu kilkudziesięciu km. Opracowanie własne.',
  unusedPrefixes: ['79'],
  prefixes: Object.fromEntries(PC.map(([k, region, voivodeship, lat, lng]) => [k, { region, voivodeship, lat, lng }])),
};

// ---------------------------------------------------------------------------
// Salony partnerskie: baza tools/data/salony-liveo.xlsx (→ salony-liveo.json przez import-salony.py), po korektach
// 446 salonów (441 w Polsce, 5 w Słowenii). Baza nie podaje kolekcji salonu — każdy dostaje wszystkie (ofertę potwierdza salon);
// `offer` = rodzaj oferty z bazy (meble skrzyniowe, tapicerka), `approx` = pinezka przybliżona (opis w `note`).
// ---------------------------------------------------------------------------
const KOREKTY_SALONOW = JSON.parse(readFileSync(join(ROOT, 'tools/data/korekty-salonow.json'), 'utf8'));
const BAZA_SALONOW = JSON.parse(readFileSync(join(ROOT, 'tools/data/salony-liveo.json'), 'utf8')).stores;
// zmiana nazwy albo adresu w bazie daje salonowi nowe id, więc stara korekta przestaje działać
for (const id of Object.keys({ ...KOREKTY_SALONOW.pomin, ...KOREKTY_SALONOW.salony })) if (!BAZA_SALONOW.some(s => s.id === id)) console.warn(`korekty-salonow.json: w bazie nie ma już salonu ${id}`);
const SALONY = BAZA_SALONOW.filter(s => !KOREKTY_SALONOW.pomin[s.id]).map(s => {
  const city = KOREKTY_SALONOW.miasta[s.city] ?? s.city;
  const fix = KOREKTY_SALONOW.salony[s.id];
  if (!fix) return { ...s, city };
  const { miasto, powod, lat, lng, ...fields } = fix;
  if (miasto !== city) throw new Error(`korekty-salonow.json: salon ${s.id} to ${city}, a nie ${miasto}`);
  // poprawiona pinezka stoi w środku miejscowości, więc jest przybliżona
  const pin = lat ? { lat, lng, approx: true, note: s.note ?? 'Pinezka przybliżona (współrzędne w bazie wskazywały inne miejsce)' } : {};
  return { ...s, city, ...fields, ...pin };
});
const collSlugs = collections.map(c => c.slug);
const resellers = SALONY.map(s => ({
  id: `rs-${s.id}`,
  name: s.name,
  address: s.street,
  city: s.city,
  district: null,
  postcode: s.postcode,
  country: s.country,
  voivodeship: s.voivodeship ?? 'Słowenia',
  lat: s.lat,
  lng: s.lng,
  phone: null,
  email: null,
  collections: collSlugs,
  offer: s.offer,
  approx: s.approx,
  note: s.note,
  services: {},
  openingHours: null,
  demo: false,
}));

// ---------------------------------------------------------------------------
// Zapis
// ---------------------------------------------------------------------------
const data = { finishes: FINISHES, types, rooms: ROOMS, collections, products, promotions, postcodes, resellers };
const errors = validateData(data, TODAY);
if (errors.length) {
  console.error(`Błędy spójności (${errors.length}):\n- ${errors.join('\n- ')}`);
  process.exit(1);
}

const meta = {
  demo: false,
  note: 'Katalog z kart produktu Liveo (eksport Navireo, Drive „karty produktu dla białegostoku”), salony z liveomeble.pl, ceny i promocje ze sklepu liveomeble.pl. Bez stanów magazynowych.',
  prices: CENY ? { source: CENY.source, fetchedAt: CENY.fetchedAt, variants: pricedVariants, byIndex: priceStats.byIndex, byModelColor: priceStats.byModelColor, promotions: promotions.length, missing: priceStats.missing, unresolved: priceStats.unresolved } : null,
  generatedFor: TODAY,
  source: KARTY.source,
  generator: 'tools/data/generate.mjs',
  counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, Array.isArray(v) ? v.length : Object.keys(v.prefixes).length])),
  variants: products.reduce((a, p) => a + p.variants.length, 0),
  withoutPhoto: products.filter(p => !p.images.packshot).map(p => p.slug),
};

mkdirSync(OUT, { recursive: true });
for (const [name, value] of Object.entries({ ...data, meta })) {
  writeFileSync(join(OUT, `${name}.json`), JSON.stringify(value, null, 2) + '\n');
}
console.log(`Zapisano do ${OUT}:`);
for (const [k, v] of Object.entries(meta.counts)) console.log(`  ${k.padEnd(12)} ${v}`);
console.log(`  ${'warianty'.padEnd(12)} ${meta.variants}`);
if (meta.withoutPhoto.length) console.log(`  bez zdjęcia: ${meta.withoutPhoto.length} (${meta.withoutPhoto.slice(0, 5).join(', ')}…)`);
