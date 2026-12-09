#!/usr/bin/env node
// Wersje językowe strony: dist/<lang>/ obok polskiej (dist/).
//
//   node tools/i18n/build-locales.mjs [en de …]   (bez argumentów: wszystkie języki z tłumaczeniem w tools/i18n/<lang>/)
//
// Dla każdego języka: kopia projektu w .i18n/<lang>/ (bez zdjęć katalogu i bez node_modules — dowiązanie), w niej
// src/i18n/locale.js z LOCALE = '<lang>' i kursem EUR (NBP z dnia budowy, zapasowo stały), dane i treści przetłumaczone
// słownikiem tools/i18n/<lang>/part-*.json, pliki .md podmienione z tools/i18n/<lang>/src/content/. Astro buduje kopię;
// wynik trafia do dist/<lang>/ z przedrostkiem /<lang> w linkach do stron i skryptów (zdjęcia, fonty, obrazy OG
// zostają wspólne pod starym adresem). Na końcu słownik napisów interfejsu (tools/i18n/<lang>/ui.json) na tekście
// stron i skryptów. Brak tłumaczenia = tekst po polsku (lista w .i18n/<lang>/brakuje.json).
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { SKIP_KEYS, wanted } from './split.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DIST = join(ROOT, 'dist');
const I18N = join(ROOT, 'tools/i18n');
const SKIP_FILES = /(resellers|postcodes)\.json$/;
// adresy plików wspólnych dla wszystkich języków (bez przedrostka)
const ASSET = /^\/(katalog|og|brand|fonts|liveo-assistant|media|favicon|robots|sitemap|llms)/;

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
  // kopia projektu: źródła, konfiguracja, public bez zdjęć katalogu; node_modules dowiązane
  for (const p of ['src', 'astro.config.mjs', 'tsconfig.json', 'package.json']) cpSync(join(ROOT, p), join(W, p), { recursive: true });
  cpSync(join(ROOT, 'liveo-assistant'), join(W, 'liveo-assistant'), { recursive: true, filter: s => !/node_modules|\.wrangler/.test(s) });
  mkdirSync(join(W, 'tools'), { recursive: true }); cpSync(join(ROOT, 'tools/sitemap-lastmod.mjs'), join(W, 'tools/sitemap-lastmod.mjs'));
  cpSync(join(ROOT, 'public'), join(W, 'public'), { recursive: true, filter: s => !/[\\/]public[\\/]katalog([\\/]|$)/.test(s) });
  symlinkSync(join(ROOT, 'node_modules'), join(W, 'node_modules'), 'dir');
  // obrazy OG, robots i llms.txt zostają z wersji polskiej
  for (const p of ['src/pages/og', 'src/pages/robots.txt.ts', 'src/pages/llms.txt.ts', 'src/pages/llms-full.txt.ts']) rmSync(join(W, p), { recursive: true, force: true });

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

  // budowa (bez prebuild: dane i zdjęcia są już gotowe w kopii)
  execFileSync(process.execPath, [join(W, 'node_modules/astro/bin/astro.mjs'), 'build', '--silent'], { cwd: W, stdio: 'inherit', env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' } });

  // dist kopii → dist/<lang>/: tylko strony (bez przekierowań ze starych adresów) i skrypty
  const from = join(W, 'dist'), to = join(DIST, lang);
  rmSync(to, { recursive: true, force: true });
  const roots = readdirSync(from).filter(n => statSync(join(from, n)).isDirectory() && !ASSET.test('/' + n));
  const PAGE = new RegExp(`(^|[\\s"'\`(,=])\\/(${roots.map(esc).join('|')})(?=[\\/"'\`?#)\\s,;]|$)`, 'g');
  const ui = existsSync(join(I18N, lang, 'ui.json')) ? Object.entries(JSON.parse(readFileSync(join(I18N, lang, 'ui.json'), 'utf8'))).filter(([k, v]) => k && v && k !== v).sort((a, b) => b[0].length - a[0].length) : [];
  const applyUi = (s, ext) => {
    for (const [k, v] of ui) {
      if (ext === '.html') s = s.split(`>${k}<`).join(`>${v}<`).split(`="${k}"`).join(`="${v.replace(/"/g, '&quot;')}"`).split(`"${k}"`).join(`"${v.replace(/"/g, '\\"')}"`);
      else s = s.split(`"${k}"`).join(`"${v.replace(/"/g, '\\"')}"`).split(`'${k}'`).join(`'${v.replace(/'/g, "\\'")}'`).split(`\`${k}\``).join(`\`${v}\``);
    }
    return s;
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
  writeFileSync(join(W, 'brakuje.json'), JSON.stringify([...miss], null, 1));
  console.log(`${lang}: ${pages} stron → dist/${lang}/ · słownik ${dict.size} · brak tłumaczenia ${miss.size} · pliki .md ${md} · interfejs ${ui.length} · kurs EUR ${rate ? `${rate.rate} (NBP ${rate.date})` : 'zapasowy z locale.js'} · ${Math.round((Date.now() - t0) / 1000)} s`);
}
