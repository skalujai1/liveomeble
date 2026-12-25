// Język tej budowy strony. Strona polska buduje się z LOCALE = 'pl'; wersje językowe (/en/, /de/, /es/) składa
// tools/i18n/build-locales.mjs: w kopii projektu podmienia LOCALE i kurs EUR, dane i treści na przetłumaczone.
// Plik .js (nie .ts), bo importują go też skrypty w przeglądarce i testy w Node (pricing.js).

/** @typedef {'pl' | 'en' | 'de' | 'es'} Locale */

/** @type {Locale} */
export const LOCALE = 'pl';

/** Języki, które mają gotowe tłumaczenie: przełącznik flag i okno wyboru kraju pokazują tylko je. */
/** @type {Locale[]} */
export const LOCALES = ['pl', 'en', 'de', 'es'];

/** Języki widoczne w Google. Wersja językowa trafia tu dopiero, gdy jej teksty przeczyta osoba, która zna ten język:
 *  setki niesprawdzonych tłumaczeń wystawionych naraz Google może uznać za masową treść bez wartości, a kara obejmuje całą
 *  domenę (developers.google.com/search/docs/essentials/spam-policies). Pozostałe języki działają normalnie (flagi, okno
 *  wyboru kraju), ale mają noindex, nie ma ich w mapie strony i nie wskazuje na nie hreflang.
 *  Jak odsłonić język: tools/i18n/README.md. */
/** @type {Locale[]} */
export const INDEXED = ['pl'];

/** Nazwy języków we własnym języku (przełącznik, czytnik ekranu). */
export const LANG_NAMES = { pl: 'Polski', en: 'English', de: 'Deutsch', es: 'Español' };

/** Atrybut lang, format Intl i og:locale. */
export const HTML_LANG = { pl: 'pl', en: 'en-GB', de: 'de-DE', es: 'es-ES' }[LOCALE];
export const INTL = { pl: 'pl-PL', en: 'en-GB', de: 'de-DE', es: 'es-ES' }[LOCALE];
export const OG_LOCALE = { pl: 'pl_PL', en: 'en_GB', de: 'de_DE', es: 'es_ES' }[LOCALE];

/** Ceny w wersjach obcojęzycznych: złote przeliczone na euro (zł za 1 €). build-locales.mjs wpisuje kurs NBP z dnia budowy;
 *  gdy NBP nie odpowiada, zostaje ten zapasowy. */
export const EUR_RATE = 4.25;
export const EUR_RATE_DATE = '2026-12-09';

/** Przedrostek adresu wersji językowej: '' dla polskiej, '/en' dla angielskiej. */
export const prefix = (/** @type {Locale} */ l) => (l === 'pl' ? '' : `/${l}`);

/** Adres strony w tej wersji językowej: '/produkt/x/' → '/en/produkt/x/'. Pliki (zdjęcia, fonty, skrypty) zostają
 *  wspólne pod tym samym adresem, więc ich nie zmieniamy. */
const ASSET = /^\/(katalog|og|brand|fonts|_astro|liveo-assistant|media|favicon|robots|sitemap|llms)/;
export const localizePath = (/** @type {string} */ p, /** @type {Locale} */ l = LOCALE) =>
  l === 'pl' || !p.startsWith('/') || p.startsWith('//') || ASSET.test(p) || p.startsWith(`/${l}/`) ? p : `/${l}${p}`;
