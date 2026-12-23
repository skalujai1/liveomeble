// @ts-check
import { readdirSync } from 'node:fs';
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { satteri } from '@astrojs/markdown-satteri';
import { headingIdsAscii, keyTakeawayClass, scrollableTables } from './src/lib/markdown-plugins.mjs';
import { sitemapLastmod } from './tools/sitemap-lastmod.mjs';
import { buildPerf } from './src/lib/build-perf.mjs';
import { shopRedirects } from './src/lib/redirects.mjs';

const lastmod = sitemapLastmod();
// Poza mapą strony: strefa partnera i generator aranżacji (noindex, nofollow) oraz 404.
const NOT_IN_SITEMAP = /\/(strefa-partnera|generator|404)\/?$/;

// Stare adresy liveomeble.pl → nowe: kategorie i strony z menu sklepu (docs/ia.md, rozdz. 8). Na hostingu statycznym Astro
// tworzy z nich strony z meta refresh + canonical, a na Cloudflare Pages działają prawdziwe 301 z dist/_redirects
// (src/lib/redirects.mjs: te same pary i adresy mebli). Materace, stelaże i oświetlenie LED nie mają tu odpowiednika: 404.
const OLD_URLS = {
  '/4-pokoj-dzienny': '/pomieszczenia/salon/',
  '/5-jadalnia': '/pomieszczenia/jadalnia/',
  '/8-sypialnia': '/pomieszczenia/sypialnia/',
  '/7-pokoj-mlodziezowy': '/pomieszczenia/pokoj-mlodziezowy/',
  '/9-przedpokoj': '/pomieszczenia/przedpokoj/',
  '/10-biuro': '/pomieszczenia/biuro/',
  // Kategorie i kolekcje ze starej strony liveomeble.pl (lista z jej menu, 28.10.2026) → odpowiedniki na nowej.
  '/11-rodzaj-mebla': '/meble/',
  '/133-regaly': '/meble/regaly/',
  '/134-witryny': '/meble/witryny/',
  '/135-komody': '/meble/komody/',
  '/136-szafy': '/meble/szafy/',
  '/137-rtv': '/meble/szafki-rtv/',
  '/138-lozka': '/meble/lozka/',
  '/139-szafki-nocne': '/meble/szafki-nocne/',
  '/140-biurka': '/meble/biurka/',
  '/143-kuchnie': '/meble/zestawy-kuchenne/',
  '/143-zestawy-kuchenne': '/meble/zestawy-kuchenne/',
  '/235-kredensy': '/meble/kredensy/',
  '/236-lawy-i-stoly': '/meble/stoly/',
  '/268-remi': '/kolekcje/remi/',
  '/3-pomieszczenia': '/pomieszczenia/',
  '/314-s-line': '/kolekcje/s-line/',
  '/352-ate': '/kolekcje/ate/',
  '/357-promocje': '/promocje/',
  '/440-montana-': '/kolekcje/montana/',
  '/443-kris': '/kolekcje/kris/',
  '/447-vero': '/kolekcje/vero/',
  '/455-aston': '/kolekcje/aston/',
  '/469-mati': '/kolekcje/mati/',
  '/475-intenso': '/kolekcje/intenso/',
  '/479-polki-wiszace-': '/meble/polki/',
  '/485-ferro': '/kolekcje/ferro/',
  '/491-milton': '/kolekcje/milton/',
  '/501-vigo': '/kolekcje/vigo/',
  '/503-dante-': '/kolekcje/dante/',
  '/509-luxor': '/kolekcje/luxor/',
  '/51-kolekcje': '/kolekcje/',
  '/52-aris': '/kolekcje/aris/',
  '/55-besto': '/kolekcje/besto/',
  '/57-brando': '/kolekcje/brando/',
  '/6-kuchnia': '/pomieszczenia/kuchnia/',
  '/60-dorian': '/kolekcje/dorian/',
  '/61-forrest': '/kolekcje/forrest/',
  '/62-g-te': '/kolekcje/g-te/',
  '/64-irma': '/kolekcje/irma/',
  '/65-ivo': '/kolekcje/ivo/',
  '/66-kubo': '/kolekcje/kubo/',
  '/67-lionel': '/kolekcje/lionel/',
  '/69-marco': '/kolekcje/marco/',
  '/70-naomi': '/kolekcje/naomi/',
  '/72-noel': '/kolekcje/noel/',
  '/73-prisco': '/kolekcje/prisco/',
  '/74-sandy': '/kolekcje/sandy/',
  '/75-snobi-': '/kolekcje/snobi/',
  '/78-york': '/kolekcje/york/',
  '/522-pandora': '/kolekcje/pandora/',
  '/524-margo': '/kolekcje/margo/',
  '/526-vena': '/kolekcje/vena/',
  '/530-alvaro': '/kolekcje/alvaro/',
  // kolekcje, których nie ma na nowej stronie
  '/435-tahoe': '/meble/',
  '/508-pati-': '/meble/zestawy-kuchenne/',
  '/520-timo': '/meble/',
  '/521-ray': '/meble/',
  '/523-fresco': '/meble/szafy/',
  '/58-colin': '/meble/',
  '/63-gray': '/meble/',
  '/68-loft': '/meble/',
  '/142-akcesoria': '/meble/',
  '/350-nowosci': '/kolekcje/',
  '/460-wyprzedaze-': '/promocje/',
  '/464-bestsellery': '/meble/',
  '/salony-partnerskie': '/gdzie-kupic/',
  '/content/6-o-nas': '/o-nas/',
  '/content/8-katalogi': '/kolekcje/',
  '/content/10-polityka-prywatnosci': '/polityka-prywatnosci/',
  '/content/11-gwarancja': '/kontakt/',
  '/content/12-reklamacja': '/kontakt/',
  '/content/13-informacje-o-liveo-meble': '/o-nas/',
  '/content/16-nota-prawna-': '/regulamin/',
  '/content/19-aktualnosci': '/blog/',
  '/content/20-regulacje-i-bezpieczenstwo': '/blog/jak-zlozyc-meble-z-paczek/',
  // Działają w sklepie, choć nie ma ich w menu (23.12.2026)
  '/aktualnosci': '/blog/',
  '/nowe-produkty': '/kolekcje/',
  '/233-polki': '/meble/polki/',
};

// Poradnik przemianowany na blog (11.2026): stare adresy /poradnik/... przekierowują na /blog/...
const POST_URLS = Object.fromEntries([
  ['/poradnik/', '/blog/'],
  ...readdirSync('src/content/poradnik').filter(f => f.endsWith('.md')).map(f => [`/poradnik/${f.slice(0, -3)}/`, `/blog/${f.slice(0, -3)}/`]),
]);

export default defineConfig({
  site: 'https://liveomeble.pl',
  // Każda wersja językowa ma własną pamięć podręczną (tools/i18n/build-locales.mjs): wspólna mieszałaby wpisy bloga
  // i regulamin między językami, gdy budują się naraz.
  cacheDir: process.env.LIVEO_CACHE_DIR || './node_modules/.astro',
  redirects: Object.fromEntries(Object.entries({ ...OLD_URLS, ...POST_URLS }).map(([from, to]) => [from, { status: 301, destination: to }])),
  output: 'static',
  trailingSlash: 'always',
  build: {
    format: 'directory',
    // Cały CSS jest mały (tokeny + baza) — wstawiony w <head> nie blokuje renderowania osobnym żądaniem.
    inlineStylesheets: 'always',
  },
  devToolbar: { enabled: false },
  // Bez podanych wersji minifikator CSS usuwa -webkit-backdrop-filter, a Safari przed 18 zna tylko zapis z przedrostkiem.
  // kopie językowe (build-locales.mjs) mają wspólne node_modules: własna pamięć podręczna, żeby mogły budować się równolegle
  ...(process.env.LIVEO_PUBLIC ? { cacheDir: './.cache' } : {}),
  vite: { ...(process.env.LIVEO_PUBLIC ? { cacheDir: './.cache/vite' } : {}), build: { cssTarget: ['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4'] } },
  markdown: {
    processor: satteri({
      // Teksty mają polskie cudzysłowy „…” — bez automatycznej typografii (FAQ musi być słowo w słowo jak w JSON-LD).
      features: { smartPunctuation: false },
      hastPlugins: [headingIdsAscii(), keyTakeawayClass(), scrollableTables()],
    }),
  },
  image: {
    // Rendery i zdjęcia lokalne (src/assets) — bez zdalnych domen.
    domains: [],
  },
  integrations: [
    // po budowie: CSS przycięty do strony i modulepreload skryptów (src/lib/build-perf.mjs)
    buildPerf(),
    shopRedirects(OLD_URLS),
    sitemap({
      filter: page => !NOT_IN_SITEMAP.test(new URL(page).pathname),
      serialize(item) {
        item.lastmod = lastmod.get(new URL(item.url).pathname);
        return item;
      },
    }),
  ],
});
