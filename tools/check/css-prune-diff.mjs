#!/usr/bin/env node
// Kontrola przycinania CSS (src/lib/build-perf.mjs): te same strony z dwóch budów — bez przycinania (LIVEO_NO_PRUNE=1)
// i z przycinaniem — mają mieć identyczne style obliczone każdego elementu (z ::before i ::after), na telefonie
// i na komputerze, także po otwarciu menu i okien. Różnica = przycinanie usunęło regułę, która jednak działa.
//
//   node tools/check/css-prune-diff.mjs <adres-bez-przycinania> <adres-z-przycinaniem> [ścieżka …]
//   (np. dwa serwery statyczne: http://127.0.0.1:8791 i http://127.0.0.1:8792)
import { chromium } from 'playwright-core';

const [A, B, ...rest] = process.argv.slice(2);
if (!A || !B) { console.error('Użycie: css-prune-diff.mjs <adres-A> <adres-B> [ścieżki…]'); process.exit(2); }
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PATHS = rest.length ? rest : ['/'];
const VIEWPORTS = [{ width: 375, height: 812 }, { width: 1440, height: 900 }];
// stany z JS: klik w przyciski, które otwierają menu / okna (jeśli są na stronie)
const OPENERS = ['[data-menu-toggle]', '[data-mega-toggle]', '.site-header__search', '[data-hero-pause]'];

const dump = () => {
  const out = [];
  const all = document.querySelectorAll('body *, html, body');
  all.forEach((el, i) => {
    for (const pseudo of [null, '::before', '::after']) {
      const cs = getComputedStyle(el, pseudo);
      if (pseudo && (cs.content === 'none' || cs.content === 'normal')) continue;
      const v = [];
      for (let k = 0; k < cs.length; k++) {
        const p = cs[k];
        // wartości zależne od chwili (animacje w toku) i od ładowania obrazów nie świadczą o CSS
        if (/^(transition|animation|will-change)/.test(p)) continue;
        // flagi krajów dostają losowe id clipPath przy każdym wczytaniu (#fl-xxxxxx)
        v.push(p + ':' + cs.getPropertyValue(p).replace(/#fl-[a-z0-9]+-/g, '#fl-*-'));
      }
      v.sort(); // Chrome wymienia zmienne CSS w kolejności z arkusza: po przycięciu ta kolejność się zmienia
      out.push([`${i}:${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : ''}${pseudo ?? ''}`, v.join(';')]);
    }
  });
  return out;
};

const browser = await chromium.launch({ executablePath: CHROME });
let pairs = 0, bad = 0;
for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'reduce', deviceScaleFactor: 1 });
  for (const path of PATHS) {
    for (const opener of [null, ...OPENERS]) {
      const snaps = [];
      for (const base of [A, B]) {
        const page = await ctx.newPage();
        await page.goto(base + path, { waitUntil: 'networkidle' });
        await page.waitForTimeout(800);
        if (opener) {
          const btn = page.locator(opener).filter({ visible: true }).first();
          if (!(await btn.count())) { await page.close(); snaps.push(null); continue; }
          await btn.click({ timeout: 2000 }).catch(() => {});
          await page.waitForTimeout(300);
        }
        snaps.push(await page.evaluate(dump));
        await page.close();
      }
      const [a, b] = snaps;
      if (!a || !b) continue;
      pairs++;
      const diffs = [];
      if (a.length !== b.length) diffs.push(`liczba elementów ${a.length} ≠ ${b.length}`);
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        if (a[i][1] === b[i][1]) continue;
        const pa = new Map(a[i][1].split(';').map(x => [x.slice(0, x.indexOf(':')), x]));
        const pb = new Map(b[i][1].split(';').map(x => [x.slice(0, x.indexOf(':')), x]));
        const props = [...new Set([...pa.keys(), ...pb.keys()])].filter(p => pa.get(p) !== pb.get(p));
        diffs.push(`${a[i][0]}: ${props.slice(0, 4).map(p => `${pa.get(p) ?? p + ':–'} → ${(pb.get(p) ?? '–').slice(p.length + 1)}`).join(' | ')}`);
      }
      const label = `${vp.width}px ${path}${opener ? ' [po kliknięciu ' + opener.split(',')[0] + ']' : ''}`;
      if (diffs.length) { bad++; console.log(`✗ ${label}: ${diffs.length} różnic`); diffs.slice(0, 8).forEach(d => console.log('    ' + d.slice(0, 300))); }
      else console.log(`✓ ${label}: ${a.length} elementów, style identyczne`);
    }
  }
  await ctx.close();
}
await browser.close();
console.log(bad ? `\n${bad} z ${pairs} porównań z różnicami` : `\nWszystkie ${pairs} porównań: style identyczne`);
process.exit(bad ? 1 : 0);
