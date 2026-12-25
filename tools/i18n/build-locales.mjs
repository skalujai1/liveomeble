#!/usr/bin/env node
// Wersje językowe strony: dist/<lang>/ obok polskiej (dist/).
//
//   node tools/i18n/build-locales.mjs [en de …]   (bez argumentów: wszystkie języki z tłumaczeniem w tools/i18n/<lang>/)
//
// Dla każdego języka: kopia projektu w .i18n/<lang>/ (bez zdjęć katalogu i bez node_modules — dowiązanie), w niej
// src/i18n/locale.js z LOCALE = '<lang>' i kursem EUR (NBP z dnia budowy, zapasowo stały), dane i treści przetłumaczone
// słownikiem tools/i18n/<lang>/part-*.json, pliki .md podmienione z tools/i18n/<lang>/src/content/. Astro buduje kopię;
// wynik trafia do dist/<lang>/ z przedrostkiem /<lang> w linkach do stron i skryptów (zdjęcia, fonty, obrazy OG
// zostają wspólne pod starym adresem). Napisy interfejsu wpisane w kod (tools/i18n/<lang>/ui.json, z ui-extract.mjs) są
// podmieniane w źródłach kopii przed budową; ostatnie poprawki na gotowym tekście: tools/i18n/<lang>/out.json (opcjonalnie).
// Brak tłumaczenia = tekst po polsku (lista w .i18n/<lang>/brakuje.json; resztę pokazuje leftovers.mjs).
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { SKIP_KEYS, wanted } from './split.mjs';
import { INDEXED } from '../../src/i18n/locale.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DIST = join(ROOT, 'dist');
const I18N = join(ROOT, 'tools/i18n');
const SKIP_FILES = /(resellers|postcodes|kody-pocztowe|salony-kolekcje)\.json$/;
// adresy plików wspólnych dla wszystkich języków (bez przedrostka)
const ASSET = /^\/(katalog|pobierz|og|brand|fonts|liveo-assistant|media|favicon|robots|sitemap|llms)/;

const opts = process.argv.slice(2).filter(a => a.startsWith('--')), args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const langs = args.length ? args
  : readdirSync(I18N).filter(d => /^[a-z]{2}$/.test(d) && statSync(join(I18N, d)).isDirectory());
if (!existsSync(join(DIST, 'index.html'))) { console.error('Brak dist/ — najpierw astro build.'); process.exit(1); }

const list = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? list(join(d, e.name)) : [join(d, e.name)]);
const readDict = lang => {
  const dict = new Map();
  for (const f of readdirSync(join(I18N, lang)).filter(f => /^part-\d+\.json$/.test(f)).sort()) {
    let part; try { part = JSON.parse(readFileSync(join(I18N, lang, f), 'utf8')); } catch (e) { console.warn(`${lang}/${f}: zły JSON (${e.message}) — pomijam`); continue; }
    for (const [k, v] of Object.entries(part)) if (typeof v === 'string' && v.trim()) dict.set(k, v);
  }
  return dict;
};
/** Te same teksty co split.mjs (collect), podmienione na tłumaczenia. */
function translateJson(v, dict, miss, key = '') {
  if (typeof v === 'string') { if (!wanted(v, key)) return v; if (dict.has(v)) return dict.get(v); miss.add(v); return v; }
  if (Array.isArray(v)) return v.map(x => translateJson(x, dict, miss, key));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SKIP_KEYS.test(k) ? x : translateJson(x, dict, miss, k)]));
  return v;
}
async function eurRate() {
  try {
    const r = await fetch('https://api.nbp.pl/api/exchangerates/rates/a/eur/?format=json', { signal: AbortSignal.timeout(6000) });
    const j = await r.json(); const x = j?.rates?.[0];
    if (x?.mid > 3 && x?.mid < 6) return { rate: x.mid, date: x.effectiveDate, src: 'NBP' };
  } catch { /* brak sieci: kurs zapasowy z locale.js */ }
  return null;
}
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const rate = await eurRate();
for (const lang of langs) {
  const t0 = Date.now();
  const dict = readDict(lang), miss = new Set();
  const W = join(ROOT, '.i18n', lang);
  rmSync(W, { recursive: true, force: true }); mkdirSync(W, { recursive: true });
  // kopia projektu: źródła, konfiguracja, public bez zdjęć katalogu i katalogu PDF; node_modules dowiązane. Pliki zdjęć czyta budowa
  // z public/ projektu (zmienna LIVEO_PUBLIC: miniatura i AVIF w HeroPicture.astro)
  for (const p of ['src', 'astro.config.mjs', 'tsconfig.json', 'package.json']) cpSync(join(ROOT, p), join(W, p), { recursive: true });
  cpSync(join(ROOT, 'liveo-assistant'), join(W, 'liveo-assistant'), { recursive: true, filter: s => !/node_modules|\.wrangler/.test(s) });
  mkdirSync(join(W, 'tools'), { recursive: true }); cpSync(join(ROOT, 'tools/sitemap-lastmod.mjs'), join(W, 'tools/sitemap-lastmod.mjs'));
  cpSync(join(ROOT, 'public'), join(W, 'public'), { recursive: true, filter: s => !/[\\/]public[\\/](katalog|pobierz)([\\/]|$)/.test(s) });
  symlinkSync(join(ROOT, 'node_modules'), join(W, 'node_modules'), 'junction');
  // obrazy OG, robots i llms.txt zostają z wersji polskiej; generator aranżacji (narzędzie) jest tylko po polsku
  for (const p of ['src/pages/og', 'src/pages/generator', 'src/pages/robots.txt.ts', 'src/pages/llms.txt.ts', 'src/pages/llms-full.txt.ts']) rmSync(join(W, p), { recursive: true, force: true });

  // język i kurs
  let loc = readFileSync(join(W, 'src/i18n/locale.js'), 'utf8').replace(/export const LOCALE = '[a-z]+';/, `export const LOCALE = '${lang}';`);
  if (rate) loc = loc.replace(/export const EUR_RATE = [\d.]+;/, `export const EUR_RATE = ${rate.rate};`).replace(/export const EUR_RATE_DATE = '[^']*';/, `export const EUR_RATE_DATE = '${rate.date}';`);
  writeFileSync(join(W, 'src/i18n/locale.js'), loc);

  // dane i treści
  for (const f of [...list(join(W, 'src/data')), ...list(join(W, 'src/content'))].filter(f => f.endsWith('.json') && !SKIP_FILES.test(f)))
    writeFileSync(f, JSON.stringify(translateJson(JSON.parse(readFileSync(f, 'utf8')), dict, miss)));
  let md = 0;
  const mdDir = join(I18N, lang, 'src/content');
  if (existsSync(mdDir) && !opts.includes('--no-md')) for (const f of list(mdDir).filter(f => f.endsWith('.md'))) { cpSync(f, join(W, 'src/content', relative(mdDir, f))); md++; }

  // napisy interfejsu w kodzie: literały '…', "…", `…`, tekst między znacznikami i wartości atrybutów
  let uiN = 0;
  const uiFile = join(I18N, lang, 'ui.json');
  if (existsSync(uiFile)) for (const [file, map] of Object.entries(JSON.parse(readFileSync(uiFile, 'utf8')))) {
    const p = join(W, file); if (!existsSync(p)) continue;
    let src = readFileSync(p, 'utf8');
    for (const [from, to] of Object.entries(map).filter(([a, b]) => a && b && a !== b).sort((a, b) => b[0].length - a[0].length)) {
      const before = src;
      src = src.split(`'${from}'`).join(`'${to.replace(/'/g, '’')}'`).split(`"${from}"`).join(`"${to.replace(/"/g, '”')}"`).split(`\`${from}\``).join(`\`${to.replace(/`/g, '’')}\``);
      src = src.replace(new RegExp(`(>\\s*)${esc(from)}(\\s*<)`, 'g'), (_, a, b) => a + to + b);
      if (src !== before) uiN++;
    }
    writeFileSync(p, src);
  }

  // budowa (bez prebuild: dane i zdjęcia są już gotowe w kopii)
  execFileSync(process.execPath, [join(W, 'node_modules/astro/bin/astro.mjs'), 'build', '--silent'], { cwd: W, stdio: 'inherit', env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', LIVEO_PUBLIC: join(ROOT, 'public'), LIVEO_CACHE_DIR: join(W, '.pamiec') } });

  // dist kopii → dist/<lang>/: tylko strony (bez przekierowań ze starych adresów) i skrypty
  const from = join(W, 'dist'), to = join(DIST, lang);
  rmSync(to, { recursive: true, force: true });
  const roots = readdirSync(from).filter(n => statSync(join(from, n)).isDirectory() && !ASSET.test('/' + n));
  const PAGE = new RegExp(`(^|[\\s"'\`(,=])\\/(${roots.map(esc).join('|')})(?=[\\/"'\`?#)\\s,;]|$)`, 'g');
  // ostatnie poprawki na gotowym tekście (out.json): dokładnie albo szablonem, w którym nazwy kolekcji to {@1}…, a liczby {#1}…
  const out = new Map(existsSync(join(I18N, lang, 'out.json')) ? Object.entries(JSON.parse(readFileSync(join(I18N, lang, 'out.json'), 'utf8'))).filter(([k, v]) => k && v && k !== v) : []);
  const names = JSON.parse(readFileSync(join(ROOT, 'src/data/collections.json'), 'utf8')).map(c => c.name).filter(Boolean).sort((a, b) => b.length - a.length);
  const NAME = new RegExp(`(?<![\\w-])(${names.map(esc).join('|')})(?![\\w-])`, 'g'), NUM = /\d+(?:[ \u00a0]\d{3})*(?:,\d+)?/g;
  const num = n => {
    if (lang !== 'en') return n;
    const m = /^([\d \u00a0]+?)(?:,(\d+))?$/.exec(n); if (!m) return n;
    return m[1].replace(/[ \u00a0]/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (m[2] ? '.' + m[2] : '');
  };
  const trOut = s => {
    if (out.has(s)) return out.get(s);
    const nm = [], nu = [];
    const key = s.replace(NUM, m => `{#${nu.push(m)}}`).replace(NAME, m => `{@${nm.push(m)}}`); // najpierw liczby: znacznik {@1} ma cyfrę
    const t = key !== s && out.get(key);
    return t ? t.replace(/\{@(\d+)\}/g, (_, i) => nm[i - 1]).replace(/\{#(\d+)\}/g, (_, i) => num(nu[i - 1])) : null;
  };
  // tekst między znacznikami (poza <script> i <style>) i wartości atrybutów z tekstem dla człowieka
  const applyUi = (s, ext) => {
    if (!out.size) return s;
    if (ext !== '.html') { for (const [k, v] of out) if (!/\{[@#]\d/.test(k)) s = s.split(`"${k}"`).join(`"${v.replace(/"/g, '\\"')}"`).split(`\`${k}\``).join(`\`${v}\``); return s; }
    return s.split(/(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>)/).map((part, i) => i % 2
      ? (/^<script[^>]*type="application\/(ld\+)?json"/.test(part) ? part.replace(/"((?:[^"\\]|\\.)*)"/g, (m, v) => { const t = trOut(v); return t ? JSON.stringify(t).replace(/</g, '\\u003c') : m; })
        // skrypty modułowe wklejone w HTML (src/lib/build-perf.mjs): napisy poprawiane jak w plikach .js
        : /^<script\b[^>]*\btype="module"/.test(part) && !/^<script\b[^>]*\bsrc=/.test(part) ? applyUi(part, '.js')
        : part)
      : part
      .replace(/>([^<>]*[A-Za-zĄ-ż][^<>]*)</g, (m, txt) => { const k = txt.trim(), t = trOut(k); return t ? m.replace(k, t) : m; })
      .replace(/(\s(?:alt|title|aria-label|placeholder|data-label|content)=")([^"]*[A-Za-zĄ-ż][^"]*)"/g, (m, a, v) => { const t = trOut(v.trim()); return t ? `${a}${t.replace(/"/g, '&quot;')}"` : m; })
    ).join('');
  };
  let pages = 0;
  for (const f of list(from)) {
    const rel = relative(from, f), top = rel.split(/[\\/]/)[0];
    if (ASSET.test('/' + top) || /^(sitemap.*\.xml|robots\.txt|_headers|_redirects)$/.test(rel)) continue;
    const ext = f.slice(f.lastIndexOf('.'));
    let s = readFileSync(f);
    if (ext === '.html' || ext === '.js' || ext === '.json') {
      let t = s.toString('utf8');
      if (ext === '.html' && /<meta http-equiv="refresh"/i.test(t.slice(0, 600))) continue;
      // linki przełącznika języka są już docelowe: chowamy je na czas dokładania przedrostka
      const keep = [];
      if (ext === '.html') t = t.replace(/<a\b[^>]*\bdata-lang-link=[^>]*>/g, m => `\u0000${keep.push(m) - 1}\u0000`);
      t = t.replace(PAGE, `$1/${lang}/$2`).replace(/(\s(?:href|action)=)(["'])\/\2/g, `$1$2/${lang}/$2`);
      t = t.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[+i]);
      t = applyUi(t, ext);
      s = t; if (ext === '.html') pages++;
    }
    mkdirSync(dirname(join(to, rel)), { recursive: true });
    writeFileSync(join(to, rel), s);
  }
  // mapa strony języka: adresy z kopii z przedrostkiem, jako sitemap-<n>.xml obok polskiej i wpis w sitemap-index.xml.
  // Język spoza INDEXED (src/i18n/locale.js) mapy nie dostaje, a ta z poprzedniej budowy znika.
  const smSrc = join(from, 'sitemap-0.xml'), smIdx = join(DIST, 'sitemap-index.xml'), name = `sitemap-${{ en: 1, de: 2, es: 3 }[lang] ?? 9}.xml`;
  if (!INDEXED.includes(lang)) {
    rmSync(join(DIST, name), { force: true });
    const idx = existsSync(smIdx) ? readFileSync(smIdx, 'utf8') : '', left = idx.replace(new RegExp(`<sitemap><loc>[^<]*/${esc(name)}</loc></sitemap>`), '');
    if (left !== idx) writeFileSync(smIdx, left);
  } else if (existsSync(smSrc) && existsSync(smIdx)) {
    const origin = (/<loc>(https?:\/\/[^/<]+)\//.exec(readFileSync(smSrc, 'utf8')) || [])[1];
    writeFileSync(join(DIST, name), readFileSync(smSrc, 'utf8').replace(/<loc>(https?:\/\/[^/<]+)\//g, `<loc>$1/${lang}/`));
    let idx = readFileSync(smIdx, 'utf8');
    if (origin && !idx.includes(`/${name}<`)) idx = idx.replace('</sitemapindex>', `<sitemap><loc>${origin}/${name}</loc></sitemap></sitemapindex>`);
    writeFileSync(smIdx, idx);
  }
  writeFileSync(join(W, 'brakuje.json'), JSON.stringify([...miss], null, 1));
  console.log(`${lang}: ${pages} stron → dist/${lang}/ · słownik ${dict.size} · brak tłumaczenia ${miss.size} · pliki .md ${md} · interfejs w kodzie ${uiN} · poprawki ${out.size} · kurs EUR ${rate ? `${rate.rate} (NBP ${rate.date})` : 'zapasowy z locale.js'} · ${INDEXED.includes(lang) ? 'w Google' : 'ukryte przed Google (noindex)'} · ${Math.round((Date.now() - t0) / 1000)} s`);
}
