// Prawdziwe 301 ze starych adresów sklepu liveomeble.pl → dist/_redirects dla Cloudflare Pages (limit: 2000 reguł dokładnych
// i 100 z gwiazdką, pilnuje tools/check/run-all.mjs). Strony z meta refresh, które z tych samych par robi Astro, zostają
// dla hostingu bez tego pliku. Reguły działają przed plikami strony, więc żadna nie może objąć adresu nowej strony.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { asciiSlug } from './slug.js';

const SHOP = 'tools/data/ceny-liveomeble.json';
// reszta adresów z list sklepu (23.12.2026): meble bez ceny, których import-ceny.py nie zapisuje, i podstrony „kolekcja + pokój”
const OLD = 'tools/data/stare-adresy.json';
const key = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** „DT-4”, „DT04”, „LI12/140 S.P.” → „dt4”, „dt4”, „li12” */
const model = s => key(String(s ?? '').trim().split(/[\s/]/)[0]).replace(/([a-z])0+(\d)/g, '$1$2');

/** Mebel na nowej stronie, który sprzedaje strona sklepu: ten sam model w tej samej kolekcji, przy łóżkach rozmiar i pojemnik. */
export function productFor(item, products) {
  const code = model(item.model || /(?:^|[\s_])([A-Z]{1,3}\d{1,3})\b/.exec(item.name ?? '')?.[1]);
  if (!code) return null;
  const same = products.filter(p => model(p.sku) === code);
  const inCollection = c => same.filter(p => key(p.collection) === key(c));
  // ławy i stoły (LA03, ST06) sklep trzyma bez kolekcji, a ten sam mebel jest w kilku: decyduje kolekcja z adresu, potem kolor
  const path = new URL(item.url).pathname, words = new Set(path.replace('.html', '').split('-'));
  const colors = p => Math.max(...p.variants.map(v => asciiSlug(v.colorLabel).split('-').filter(w => words.has(w)).length));
  const fromUrl = inCollection(path.split('/')[1]);
  const list = item.collection ? inCollection(item.collection) : fromUrl.length ? fromUrl : same.sort((a, b) => colors(b) - colors(a));
  if (!list.some(p => p.bed?.size)) return list[0] ?? null;
  const label = `${item.model ?? ''} ${item.name ?? ''}`;
  const size = Number(/(?:\/|\b)(80|90|120|140|160|180|200)(?!\d)/.exec(label)?.[1]);
  const beds = list.filter(p => p.bed?.size === size), storage = /POJ|\bS\.?\/?P\b/i.test(label) && !/BEZ POJ/i.test(label);
  return beds.find(p => p.bed.storage === storage) ?? beds[0] ?? null;
}

/** Mebel, po którym jest sam adres: „/sandy/457-421-sandy-s-8-dab-grandson.html” → nazwa „SANDY S8 DAB GRANDSON”, numer koloru 421. */
const oldItem = path => {
  const [, color, name] = /^\/[^/]+\/\d+-(?:(\d+)-)?(.+)\.html$/.exec(path);
  return { url: `https://liveomeble.pl${path}`, id_product_attribute: color, name: name.replace(/-([a-z]{1,2})-(\d+)-/, '-$1$2-').replace(/-/g, ' ').toUpperCase() };
};

/** Pary [stary adres, nowy]: najpierw dokładne, na końcu z gwiazdką (`pages` to strony i kategorie ze starego menu, `old` plik OLD). */
export function redirectRules({ pages, items, old, products, collections }) {
  const exact = new Map(), stars = new Map();
  const roots = new Set(Object.values(pages).map(to => to.split('/')[1]));
  const star = (segment, to) => { if (!roots.has(segment) && !stars.has(`/${segment}/*`)) stars.set(`/${segment}/*`, to); };
  const target = name => {
    const c = collections.find(c => key(name) === key(c.slug) || name.startsWith(`${c.slug}-`));
    return c ? `/kolekcje/${c.slug}/` : /^(eliza|modena)/.test(name) ? '/meble/zestawy-kuchenne/' : '/meble/';
  };
  for (const [from, to] of Object.entries(pages)) {
    exact.set(from, to).set(`${from}/`, to);
    // sklep budował adres mebla z nazwy kategorii: „/75-snobi-” → „/snobi-/134-…-witryna.html”
    const segment = /^\/\d+-([^/]+)$/.exec(from)?.[1];
    if (segment) star(segment, to);
  }
  for (const from of old.filter(p => !p.endsWith('.html'))) exact.set(from, target(from.replace(/^\/\d+-/, '')));
  for (const it of [...items, ...old.filter(p => p.endsWith('.html')).map(oldItem)]) {
    const path = new URL(it.url).pathname, segment = path.split('/')[1];
    star(segment, target(segment));
    const p = productFor(it, products);
    if (!p) continue;
    // Google zna adres bez numeru koloru (canonical w sklepie), a menu i listy sklepu linkowały z numerem
    for (const from of [path, path.replace(`-${it.id_product_attribute}-`, '-')]) exact.set(from, `/produkt/${p.slug}/`);
  }
  for (const c of collections) star(c.slug, `/kolekcje/${c.slug}/`);
  return [...exact, ...stars, ['/poradnik/*', '/blog/:splat']];
}

/** Integracja Astro. W kopiach dla wersji językowych (tools/i18n/build-locales.mjs) nie ma danych sklepu i pliku nie trzeba. */
export function shopRedirects(pages) {
  return {
    name: 'liveo-redirects',
    hooks: {
      'astro:build:done': ({ dir, logger }) => {
        if (!existsSync(SHOP)) return;
        const read = f => JSON.parse(readFileSync(f, 'utf8'));
        const rules = redirectRules({ pages, items: read(SHOP).items, old: read(OLD), products: read('src/data/products.json'), collections: read('src/data/collections.json') });
        writeFileSync(fileURLToPath(new URL('_redirects', dir)), rules.map(([from, to]) => `${from} ${to} 301\n`).join(''));
        logger.info(`_redirects: ${rules.length} reguł`);
      },
    },
  };
}
