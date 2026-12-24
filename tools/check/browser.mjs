#!/usr/bin/env node
// Kontrola w przeglądarce na zbudowanym dist/: dostępność (axe-core, WCAG 2.2 AA) na wszystkich szablonach
// stron przy 1280 i 360 px, poziomy scroll, błędy JS oraz obsługa klawiaturą nagłówka (mega-menu, menu mobilne)
// i szybkiego „Znajdź salon”; na koniec axe na panelu strefy partnera (wersja demo).
//
//   npm run build && npm run check:browser
//   CHROME_PATH=/ścieżka/do/chrome npm run check:browser
//
// Kończy się kodem 1, jeśli axe zgłosi naruszenie albo test interakcji nie przejdzie.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const DIST = join(ROOT, 'dist');
const AXE = await readFile(join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
const CHROME = process.env.CHROME_PATH || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';

const PAGES = [
  '/', '/kolekcje/', '/kolekcje/dante/', '/meble/', '/promocje/', '/meble/komody/', '/pomieszczenia/', '/pomieszczenia/salon/',
  '/produkt/komoda-dante-dt03/', '/produkt/lozko-160-z-pojemnikiem-ate-at15/', '/produkt/witryna-dante-dt13/', '/pomieszczenia/kuchnia/', '/gdzie-kupic/', '/dla-partnerow/', '/strefa-partnera/',
  '/doradca-wnetrz/', '/o-nas/', '/kontakt/', '/blog/', '/blog/jak-dobrac-szafke-rtv/',
  '/polityka-prywatnosci/', '/404.html',
];
const WIDTHS = [1280, 360];
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml' };

// Serwer statyczny dist/ (katalogi → index.html, jak na hostingu).
const server = createServer(async (req, res) => {
  try {
    let p = join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if ((await stat(p).catch(() => null))?.isDirectory()) p = join(p, 'index.html');
    const body = await readFile(p);
    res.writeHead(200, { 'Content-Type': TYPES[extname(p)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(await readFile(join(DIST, '404.html')).catch(() => 'Nie znaleziono'));
  }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ executablePath: CHROME });
const failures = [];
const fail = (where, msg) => failures.push(`${where}: ${msg}`);
let axeRuns = 0;

async function open(path, width) {
  const mobile = width < 600;
  const ctx = await browser.newContext({ viewport: { width, height: mobile ? 780 : 900 }, isMobile: mobile, hasTouch: mobile, locale: 'pl-PL' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/favicon/.test(m.text()) && errors.push(m.text()));
  await page.goto(BASE + path, { waitUntil: 'networkidle' });
  return { ctx, page, errors };
}

// 1. axe-core + poziomy scroll + błędy JS na każdym szablonie i szerokości
for (const path of PAGES) {
  for (const width of WIDTHS) {
    const where = `${path} @${width}`;
    const { ctx, page, errors } = await open(path, width);
    await page.addScriptTag({ content: AXE });
    const result = await page.evaluate(async () => {
      // eslint-disable-next-line no-undef
      const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
      return r.violations.map(v => `${v.id} (${v.impact}): ${v.nodes.length}× — ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`);
    });
    axeRuns++;
    result.forEach(v => fail(where, `axe ${v}`));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 0) fail(where, `poziomy scroll ${overflow}px`);
    // zdjęcie mebla (contain) mieści się w ramce, nic ucięte: 9.12.2026 wysokie witryny wychodziły poza kadr („zoom”)
    const cut = await page.evaluate(() => [...document.querySelectorAll('.media--contain .media__img')].filter(i => {
      const m = i.closest('.media').getBoundingClientRect(), b = i.getBoundingClientRect();
      return b.width && (m.left - b.left > 1 || b.right - m.right > 1 || m.top - b.top > 1 || b.bottom - m.bottom > 1);
    }).length);
    if (cut) fail(where, `zdjęcie mebla ucięte w ramce: ${cut}×`);
    errors.forEach(e => fail(where, `błąd JS: ${e}`));
    await ctx.close();
  }
}

// 2. Mega-menu z klawiatury (desktop): Enter otwiera, Esc zamyka i oddaje fokus na przycisk.
{
  const { ctx, page } = await open('/', 1280);
  const btn = page.locator('[data-mega-toggle][aria-controls="mega-meble"]');
  await btn.focus();
  await page.keyboard.press('Enter');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') fail('mega-menu', 'Enter nie otwiera „Meble”');
  if (!(await page.locator('#mega-meble').isVisible())) fail('mega-menu', 'panel „Meble” niewidoczny po otwarciu');
  // panel na szerokość nagłówka (nie przycisku) i z tłem — regresja: wąski, przezroczysty panel nad treścią
  const panel = await page.locator('#mega-meble .mega__panel').evaluate(el => ({ w: el.getBoundingClientRect().width, bg: getComputedStyle(el).backgroundColor }));
  if (panel.w < 900) fail('mega-menu', `panel „Meble” ma tylko ${Math.round(panel.w)} px szerokości`);
  if (/rgba\(0, 0, 0, 0\)|transparent/.test(panel.bg)) fail('mega-menu', 'panel „Meble” bez tła');
  await page.keyboard.press('Tab');
  const inside = await page.evaluate(() => !!document.activeElement?.closest('#mega-meble'));
  if (!inside) fail('mega-menu', 'Tab po otwarciu nie przechodzi do linków panelu');
  await page.keyboard.press('Escape');
  if ((await btn.getAttribute('aria-expanded')) !== 'false') fail('mega-menu', 'Esc nie zamyka panelu');
  if (!(await btn.evaluate(b => b === document.activeElement))) fail('mega-menu', 'Esc nie oddaje fokusu na przycisk');
  const kol = page.locator('[data-mega-toggle][aria-controls="mega-kolekcje"]');
  await kol.click();
  await btn.click();
  if ((await kol.getAttribute('aria-expanded')) !== 'false') fail('mega-menu', 'otwarcie „Meble” nie zamyka „Kolekcje”');
  await ctx.close();
}

// 3. Menu mobilne: przycisk z aria-expanded, Esc zamyka i oddaje fokus.
{
  const { ctx, page } = await open('/', 360);
  const t = page.locator('[data-menu-toggle]');
  if (!(await t.isVisible())) fail('menu mobilne', 'brak przycisku Menu');
  await t.click();
  if ((await t.getAttribute('aria-expanded')) !== 'true') fail('menu mobilne', 'nie otwiera się');
  if (!(await page.locator('#menu-glowne').isVisible())) fail('menu mobilne', 'panel niewidoczny');
  await page.keyboard.press('Escape');
  if ((await t.getAttribute('aria-expanded')) !== 'false') fail('menu mobilne', 'Esc nie zamyka');
  if (!(await t.evaluate(b => b === document.activeElement))) fail('menu mobilne', 'Esc nie oddaje fokusu');
  await ctx.close();
}

// 4. „Znajdź salon” z nagłówka → /gdzie-kupic/?kod=… pokazuje najbliższe salony.
{
  const { ctx, page } = await open('/', 1280);
  await page.click('.site-header__search');
  if (!(await page.evaluate(() => document.activeElement?.id === 'naglowek-kod'))) fail('znajdź salon', 'lupa w nagłówku nie przenosi fokusu do pola kodu');
  await page.fill('#naglowek-kod', '35-060');
  await Promise.all([page.waitForURL(/\/gdzie-kupic\/\?kod=35-060/), page.press('#naglowek-kod', 'Enter')]);
  await page.waitForTimeout(1500);
  const n = await page.locator('[data-sf-list] > li').count();
  if (!n) fail('znajdź salon', 'brak wyników po wpisaniu kodu w nagłówku');
  await ctx.close();
}

// Kafle promocji i polecanych: klik w dowolnym miejscu (rogi, środek, plakietka) trafia w link kafla.
for (const width of WIDTHS) {
  const { ctx, page } = await open('/', width);
  const dead = await page.evaluate(() => [...document.querySelectorAll('.promo__tile, .featured-tile')].flatMap(t => {
    t.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = t.getBoundingClientRect();
    return [[0.08, 0.08], [0.92, 0.08], [0.5, 0.5], [0.08, 0.92], [0.92, 0.92]].filter(([x, y]) => {
      const px = r.left + r.width * x, py = r.top + r.height * y;
      if (py < 90 || py > innerHeight - 90) return false; // pod nagłówkiem albo pod przyciskiem czatu
      const el = document.elementFromPoint(px, py);
      return !el?.closest('a') && !el?.closest('#liveo-assistant, .assistant-launcher, .country-picker');
    }).map(p => `${t.querySelector('h3')?.textContent} ${p}`);
  }));
  dead.forEach(d => fail(`kafle @${width}`, `klik nie trafia w link: ${d}`));
  await ctx.close();
}

// 5. Panel strefy partnera po wejściu do wersji demo: axe na tabeli cennika i zakładkach.
{
  const { ctx, page, errors } = await open('/strefa-partnera/', 1280);
  await page.locator('[data-demo-login]').click();
  await page.locator('[data-view="panel"]').waitFor({ state: 'visible' });
  await page.addScriptTag({ content: AXE });
  const result = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
    return r.violations.map(v => `${v.id} (${v.impact}): ${v.nodes.length}× — ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`);
  });
  axeRuns++;
  result.forEach(v => fail('strefa partnera (panel demo)', `axe ${v}`));
  errors.forEach(e => fail('strefa partnera (panel demo)', `błąd JS: ${e}`));
  await ctx.close();
}

// 6. Doradca wnętrz na telefonie: kafel mebla z paska pod zdjęciem daje się przeciągnąć palcem na zdjęcie (prawdziwy dotyk
//    przez CDP, mysz tego nie pokaże), a ruch w bok dalej przewija pasek. Zapytania poza dist/ (Worker, płatne) są blokowane.
{
  const { ctx, page } = await open('/doradca-wnetrz/', 360);
  await ctx.route(u => !u.href.startsWith(BASE), r => r.abort());
  await page.evaluate(() => {
    document.querySelectorAll('.country-picker').forEach(e => e.remove());
    document.querySelectorAll('dialog[open]').forEach(d => d.close());
    const c = document.querySelector('[data-consent-photo]');
    c.checked = true;
    c.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.locator('input[data-file]').setInputFiles(join(ROOT, 'tools/data/aranzacje-hd/brando-0.webp'));
  // rozpoznanie pokoju pobiera model z CDN (tu zablokowane), więc pokój wybieramy ręcznie jak klient
  await page.locator('[data-seen-form]').waitFor({ timeout: 20000 });
  await page.evaluate(() => {
    const r = document.querySelector('[data-room-radio]');
    r.checked = true;
    r.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.locator('[data-show-sets]:not([disabled])').click();
  await page.locator('.advisor-offer--set').first().click();
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const swipe = async (path, hold = 0) => {
    await touch('touchStart', ...path[0]);
    if (hold) await page.waitForTimeout(hold); // kafel podnosi się po przytrzymaniu
    for (let n = 1; n < path.length; n++) for (let k = 1; k <= 10; k++) {
      await touch('touchMove', path[n - 1][0] + (path[n][0] - path[n - 1][0]) * k / 10, path[n - 1][1] + (path[n][1] - path[n - 1][1]) * k / 10);
      await page.waitForTimeout(20);
    }
    await touch('touchEnd');
    await page.waitForTimeout(500);
  };
  const mid = l => l.evaluate(e => { e.scrollIntoView({ block: 'center', behavior: 'instant' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  const list = page.locator('[data-studio-offer-list]');
  const t = await mid(page.locator('.advisor-offer[aria-pressed="false"]').first());
  const photo = await page.locator('[data-studio-frame]').evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: Math.max(100, b.bottom - 60) }; });
  await swipe([[t.x, t.y], [t.x, t.y - 40], [photo.x, photo.y]], 340);
  if (await page.locator('.advisor-studio__box-svg').count() !== 1) fail('doradca @360', 'kafel mebla przeciągnięty palcem z paska nie stanął na zdjęciu');
  // na zdjęciu od razu stoi bryła mebla (bez wklejonego zdjęcia, którego nie da się obrócić), w całości w kadrze
  const cut = await page.evaluate(() => {
    const p = document.querySelector('.advisor-studio__box-svg .advisor-studio__face.is-front'), f = document.querySelector('[data-studio-frame]')?.getBoundingClientRect();
    if (!p || !f || document.querySelector('.advisor-studio__box-svg image')) return null;
    const b = p.getBoundingClientRect();
    return { inside: b.width > 20 && b.left >= f.left - 2 && b.right <= f.right + 2 && b.bottom <= f.bottom + 2 };
  });
  if (!cut) fail('doradca @360', 'mebel na zdjęciu klienta nie jest bryłą');
  else if (!cut.inside) fail('doradca @360', 'bryła mebla wychodzi poza kadr zdjęcia klienta');
  // mebel w ręku tuż przy nagłówku i tuż nad dolnym przyciskiem: strona stoi, dopóki widać całe zdjęcie; „Cofnij” oddaje miejsce
  const place = () => page.evaluate(() => JSON.stringify(JSON.parse(sessionStorage.getItem('lv-advisor-state')).studio.boxes));
  const undo = page.locator('[data-studio-back]');
  await page.evaluate(() => scrollTo({ top: scrollY + document.querySelector('[data-studio-frame]').getBoundingClientRect().top - document.querySelector('.site-header').offsetHeight - 12, behavior: 'instant' }));
  await page.waitForTimeout(400);
  const hit = await page.locator('.advisor-studio__hit').evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height, sy: scrollY, vh: innerHeight }; });
  if (Math.min(hit.w, hit.h) < 47) fail('doradca @360', `pole chwytu mebla ma ${Math.round(hit.w)}×${Math.round(hit.h)} px (minimum 48)`);
  const before = await place();
  for (const y of [90, hit.vh - 20]) {
    await touch('touchStart', hit.x, hit.y);
    for (let k = 1; k <= 10; k++) { await touch('touchMove', hit.x + 2 * k, hit.y + (y - hit.y) * k / 10); await page.waitForTimeout(20); }
    await page.waitForTimeout(500);
    if (Math.abs(await page.evaluate(() => scrollY) - hit.sy) > 2) fail('doradca @360', `strona ucieka spod palca podczas przesuwania mebla (palec na y=${Math.round(y)})`);
    await touch('touchEnd');
    await page.waitForTimeout(300);
    if (await place() === before) fail('doradca @360', 'mebel przeciągnięty palcem po zdjęciu nie zmienił miejsca');
    await undo.click();
    await page.waitForTimeout(200);
    if (await place() !== before) fail('doradca @360', '„Cofnij” nie oddaje poprzedniego miejsca mebla');
  }
  const l = await mid(list);
  await swipe([[l.x + 60, l.y], [l.x - 120, l.y]]);
  if (!(await list.evaluate(e => e.scrollLeft) > 0)) fail('doradca @360', 'ruch palcem w bok nie przewija paska mebli');
  if (await page.locator('.advisor-studio__box-svg').count() !== 1) fail('doradca @360', 'przewijanie paska zmieniło meble na zdjęciu');
  // Mebel na gotowej wizualizacji (odpowiedź Workera podstawiona, bez płatnych wywołań): przytrzymany palcem daje się
  // przestawić, strona przy tym stoi, a przycisk zmienia się na „Wstaw w nowym miejscu”
  const room = await page.locator('[data-studio-img]').evaluate(e => e.src);
  // „Wstecz” w pasku kroków, a w trakcie wizualizacji „Przerwij” (Worker tu nie odpowiada wcale): po przerwaniu wraca układ mebli
  const back = page.locator('[data-adv-back]');
  if (!(await back.isVisible()) || (await back.boundingBox()).height < 44) fail('doradca @360', 'w kroku 3 nie widać przycisku „Wstecz” (albo jest mniejszy niż 44 px)');
  const hang = u => /\/wizualizacja\/?$/.test(u.pathname);
  await ctx.route(hang, () => {});
  await page.locator('[data-studio-go]').click();
  const stopBtn = page.locator('.advisor-studio__stop');
  await stopBtn.waitFor({ timeout: 5000 }).catch(() => {});
  if (!(await stopBtn.count()) || !(await back.evaluate(e => e.classList.contains('is-stop')))) fail('doradca @360', 'w trakcie wizualizacji nie ma przycisku „Przerwij”');
  else {
    await stopBtn.click();
    await page.waitForTimeout(300);
    if (await page.locator('[data-studio].is-busy, [data-studio-status].is-error').count() || await page.locator('.advisor-studio__box-svg').count() !== 1)
      fail('doradca @360', '„Przerwij” nie przerywa wizualizacji albo gubi ustawienie mebla');
  }
  await ctx.unroute(hang);
  await ctx.route(u => /\/wizualizacja(\/kropki)?\/?$/.test(u.pathname), r => r.fulfill({
    contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify(r.request().url().includes('kropki') ? { spots: [] } : { image: room }),
  }));
  // drugi mebel (bez wskazanego miejsca) ma zostać na wizualizacji, gdy przestawiamy pierwszy
  await page.locator('.advisor-offer[aria-pressed="false"]:not(:disabled)').first().click();
  await page.locator('[data-studio-go]').click();
  const area = page.locator('.advisor-studio__area').first();
  await area.waitFor({ timeout: 20000 }).catch(() => fail('doradca @360', 'na gotowej wizualizacji nie ma obszaru mebla do chwycenia'));
  if (await area.count()) {
    const m = await mid(area), y0 = await page.evaluate(() => scrollY);
    await touch('touchStart', m.x, m.y);
    await page.waitForTimeout(600); // przytrzymanie (HOLD_MS w advisor.ts)
    for (let k = 1; k <= 10; k++) { await touch('touchMove', m.x + 5 * k, m.y - 3 * k); await page.waitForTimeout(20); }
    await touch('touchEnd');
    await page.waitForTimeout(500);
    if (!(await page.locator('.advisor-studio__box-svg').count())) fail('doradca @360', 'mebel przytrzymany palcem na wizualizacji nie dał się podnieść');
    // tło to wizualizacja bez podniesionego mebla (pozostałe meble zostają na niej prawdziwe), nie puste zdjęcie klienta
    if (!(await page.locator('[data-studio-img]').evaluate(e => e.src)).startsWith('blob:')) fail('doradca @360', 'podczas przestawiania mebla znika wizualizacja z pozostałymi meblami');
    if (await page.evaluate(() => scrollY) !== y0) fail('doradca @360', 'strona przewinęła się podczas przesuwania mebla z wizualizacji');
    if (!/nowym miejscu/i.test(await page.locator('[data-studio-go]').innerText())) fail('doradca @360', 'po przestawieniu mebla przycisk nie mówi „Wstaw w nowym miejscu”');
  }
  await ctx.close();
}

// 7. Salony, powiększenie zdjęcia i wyszukiwarka na telefonie: wynik widać na ekranie po dotknięciu, strzałka i „Wstecz” działają
{
  const { ctx, page, errors } = await open('/gdzie-kupic/', 360);
  await ctx.route(u => !u.href.startsWith(BASE), r => r.abort());
  const clean = () => page.evaluate(() => { document.querySelectorAll('.country-picker, .consent').forEach(e => e.remove()); });
  await clean();
  const field = page.locator('[data-sf-postcode]').first(), title = page.locator('[data-sf-title]').first();
  for (const [q, want] of [['35-060', '35-060'], ['krakow', 'Kraków']]) {
    await field.fill(q);
    await page.locator('.store-finder__submit').first().click();
    await page.waitForTimeout(1500);
    const at = await title.evaluate(e => ({ y: e.getBoundingClientRect().top, t: e.textContent, vh: innerHeight }));
    if (!at.t.includes(want) || at.y < 0 || at.y > at.vh * 0.6) fail('gdzie kupić @360', `po wpisaniu „${q}” wyników nie widać na ekranie (${at.t}, y=${Math.round(at.y)})`);
  }
  await page.goto(`${BASE}/produkt/komoda-milton-ml02/`);
  await clean();
  await page.locator('[data-gallery-item]:not([hidden]) .media').first().click();
  const zoom = page.locator('.zoom'), count = page.locator('.zoom__count > span').first();
  const c0 = await count.textContent();
  await page.locator('.zoom__nav--next').click();
  if (await count.textContent() === c0) fail('karta mebla @360', 'strzałka w powiększeniu nie zmienia zdjęcia');
  await page.locator('.zoom__img').click();
  if (!(await zoom.evaluate(e => e.classList.contains('is-big') && document.elementFromPoint(innerWidth - 40, 40)?.closest('.zoom__close')))) fail('karta mebla @360', 'zdjęcie się nie przybliża albo zasłania przycisk zamknięcia');
  await page.goBack().catch(() => {});
  await page.waitForTimeout(400);
  if (await zoom.isVisible() || !page.url().includes('/produkt/komoda-milton-ml02/')) fail('karta mebla @360', '„Wstecz” przy powiększonym zdjęciu nie zamyka go albo wychodzi ze strony mebla');
  errors.forEach(e => fail('salony i karta mebla @360', `błąd JS: ${e}`));
  await ctx.close();
}

await browser.close();
server.close();

if (failures.length) {
  console.error(`\nKontrola w przeglądarce — ${failures.length} problemów:\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log(`Kontrola w przeglądarce OK — axe-core (WCAG 2.2 AA + dobre praktyki): ${axeRuns} uruchomień (${PAGES.length} szablonów × ${WIDTHS.join(' i ')} px + panel strefy partnera), 0 naruszeń; mega-menu, menu mobilne i „Znajdź salon” działają z klawiatury.`);
