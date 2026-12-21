// Dane i treści strony w jednym miejscu (czytane przy budowie).
// Dane: src/data/*.json (katalog z kart produktu Liveo, salony z liveomeble.pl). Teksty: src/content/pages/*.json.

import { LOCALE } from '../i18n/locale.js';
import collectionsJson from '../data/collections.json';
import finishesJson from '../data/finishes.json';
import metaJson from '../data/meta.json';
import postcodesJson from '../data/postcodes.json';
import productsJson from '../data/products.json';
import promotionsJson from '../data/promotions.json';
import resellersJson from '../data/resellers.json';
import roomsJson from '../data/rooms.json';
import typesJson from '../data/types.json';

import siteJson from '../content/pages/site.json';
import homeJson from '../content/pages/home.json';
import kolekcjeJson from '../content/pages/kolekcje.json';
import mebleJson from '../content/pages/meble.json';
import kategorieJson from '../content/pages/kategorie.json';
import pomieszczeniaJson from '../content/pages/pomieszczenia.json';
import produktJson from '../content/pages/produkt.json';
import gdzieKupicJson from '../content/pages/gdzie-kupic.json';
import dlaPartnerowJson from '../content/pages/dla-partnerow.json';
import strefaPartneraJson from '../content/pages/strefa-partnera.json';
import doradcaJson from '../content/pages/doradca-wnetrz.json';
import oNasJson from '../content/pages/o-nas.json';
import kontaktJson from '../content/pages/kontakt.json';
import poradnikJson from '../content/pages/poradnik.json';
import promocjeJson from '../content/pages/promocje.json';

import { colorInText, fill, listJoin, lowerFirst, plural } from './text';
import { discountPercent, formatPrice, priceFor } from './pricing.js';

// ---------------------------------------------------------------------------
// Typy (luźne — dane przychodzą z JSON-ów)
// ---------------------------------------------------------------------------
export type Product = (typeof productsJson)[number];
export type Variant = Product['variants'][number];
export type Collection = (typeof collectionsJson)[number];
export type FurnitureType = (typeof typesJson)[number];
export type Room = (typeof roomsJson)[number];
export type Finish = (typeof finishesJson)[number];
export type Reseller = (typeof resellersJson)[number];
export type FaqItem = { q: string; a: string };

/** Chwila budowy (rok w stopce, daty w sitemapie). LIVEO_NOW nadpisuje (testy, podgląd). */
export const BUILD_NOW = process.env.LIVEO_NOW ? new Date(process.env.LIVEO_NOW) : new Date();
if (Number.isNaN(+BUILD_NOW)) throw new Error(`LIVEO_NOW: nieprawidłowa data "${process.env.LIVEO_NOW}"`);

// ---------------------------------------------------------------------------
// Treści
// ---------------------------------------------------------------------------
export const site = siteJson;
export const pages = {
  home: homeJson,
  kolekcje: kolekcjeJson,
  meble: mebleJson,
  kategorie: kategorieJson,
  pomieszczenia: pomieszczeniaJson,
  produkt: produktJson,
  gdzieKupic: gdzieKupicJson,
  dlaPartnerow: dlaPartnerowJson,
  strefaPartnera: strefaPartneraJson,
  doradca: doradcaJson,
  oNas: oNasJson,
  kontakt: kontaktJson,
  poradnik: poradnikJson,
  promocje: promocjeJson,
};

/** Sekcja strony po `id` (sekcje są w kolejności wyświetlania). */
export function section<T = any>(page: { sections?: any[] }, id: string): T {
  const s = page.sections?.find(x => x.id === id);
  if (!s) throw new Error(`Brak sekcji "${id}" w treści strony`);
  return s as T;
}

/** Odwołanie „site.forms.consent” → wartość z site.json; zwykły tekst bez zmian. */
export function resolveRef(value: string | undefined): string | undefined {
  if (!value || !/^site\.[\w.]+$/.test(value)) return value;
  return value.split('.').slice(1).reduce((o: any, k) => o?.[k], site) as string | undefined;
}

// ---------------------------------------------------------------------------
// Dane
// ---------------------------------------------------------------------------
export const meta = metaJson;
export const finishes = finishesJson;
export const boardFinishes = finishes.filter(f => f.group === 'board');
export const collections = [...collectionsJson].sort((a, b) => a.order - b.order);
/** Kolekcje alfabetycznie (19.12, prośba Liveo): listy, menu, filtry i pola wyboru na całej stronie. Kolejność `order`
 *  zostaje tylko tam, gdzie wybiera zdjęcia (nagłówek strony głównej, zdjęcia pomieszczeń i rodzajów, obraz OG). */
export const byCollectionName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'pl');
export const collectionsAZ = [...collections].sort(byCollectionName);
export const types = [...typesJson].sort((a, b) => a.order - b.order);
export const rooms = [...roomsJson].sort((a, b) => a.order - b.order);
export const products = productsJson;
export const resellers = resellersJson;
export const postcodes = postcodesJson;

const byKey = <T, K extends keyof T>(list: T[], key: K) => new Map(list.map(x => [x[key] as unknown as string, x]));
export const finishById = byKey(finishes, 'id');
export const collectionBySlug = byKey(collections, 'slug');
export const typeById = byKey(types, 'id');
export const typeBySlug = byKey(types, 'slug');
export const roomBySlug = byKey(rooms, 'slug');
export const productBySlug = byKey(products, 'slug');

export const collectionOf = (p: Product) => collectionBySlug.get(p.collection)!;
export const typeOf = (p: Product) => typeById.get(p.type)!;

/** Kolejność „polecane”: kolejność kolekcji, potem rodzaju mebla, potem szerokość. */
const productOrder = (p: Product) => [collectionOf(p).order, typeOf(p).order, p.dims.w ?? 0] as const;
export const productsSorted = [...products].sort((a, b) => {
  const x = productOrder(a), y = productOrder(b);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || a.name.localeCompare(b.name, 'pl');
});
export const productsByCollection = (slug: string) => productsSorted.filter(p => p.collection === slug);
export const productsByType = (id: string) => productsSorted.filter(p => p.type === id);
export const productsByRoom = (slug: string) => productsSorted.filter(p => p.rooms.includes(slug));

// ---------------------------------------------------------------------------
// Adresy
// ---------------------------------------------------------------------------
export const url = {
  home: '/',
  collections: '/kolekcje/',
  collection: (slug: string) => `/kolekcje/${slug}/`,
  products: '/meble/',
  promotions: '/promocje/',
  category: (typeSlug: string) => `/meble/${typeSlug}/`,
  rooms: '/pomieszczenia/',
  room: (slug: string) => `/pomieszczenia/${slug}/`,
  product: (slug: string, code?: string) => `/produkt/${slug}/${code ? `?kolor=${encodeURIComponent(code)}` : ''}`,
  stores: (collection?: string) => `/gdzie-kupic/${collection ? `?kolekcja=${collection}` : ''}`,
  advisor: '/doradca-wnetrz/',
  guides: '/blog/',
  guide: (slug: string) => `/blog/${slug}/`,
  partners: '/dla-partnerow/',
  partnerZone: '/strefa-partnera/',
  about: '/o-nas/',
  contact: '/kontakt/',
};

// ---------------------------------------------------------------------------
// Produkty: warianty, opisy, ceny. Ceny: sklep liveomeble.pl (tools/data/import-ceny.py), promocje → promotions.json.
// ---------------------------------------------------------------------------

/** Domyślny wariant: pierwszy (generator stawia na początku wariant z własnym zdjęciem). */
export function defaultVariant(p: Product): Variant {
  return p.variants[0];
}

/** Promocje (ze sklepu liveomeble.pl, docelowo z Navireo). */
export const promotions = promotionsJson as Parameters<typeof priceFor>[2];

export type PriceInfo = ReturnType<typeof priceFor>;
/** Cena wariantu w chwili budowy albo null, gdy dla wariantu nie ma ceny (cenę poda salon partnerski). */
export function priceAt(p: Product, code?: string, now: Date = BUILD_NOW): PriceInfo | null {
  const v = p.variants.find(x => x.code === code) ?? defaultVariant(p);
  if ((v as { basePrice?: number }).basePrice == null) return null;
  return priceFor(p, v.code, promotions, now);
}
export { discountPercent, formatPrice };

/** Meble w promocji: od największego rabatu. Liczy się domyślny kolor, bo to jego cenę pokazuje karta. */
export const promoProducts = productsSorted
  .map(product => ({ product, off: discountPercent(priceAt(product)) }))
  .filter(x => x.off > 0)
  .sort((a, b) => b.off - a.off);
/** Kolekcje z co najmniej 3 meblami w promocji, od największego typowego rabatu (mediana): jedna mocno przeceniona
 *  półka nie wystawia na początek kolekcji, w której reszta staniała o 3%. */
export const promoCollections = collections
  .map(collection => ({ collection, items: promoProducts.filter(x => x.product.collection === collection.slug) }))
  .filter(x => x.items.length >= 3)
  .map(({ collection, items }) => ({ collection, count: items.length, off: items[0].off, typical: items[items.length >> 1].off }))
  .sort((a, b) => b.typical - a.typical);

// mebel bez wymiarów w karcie (FLY, zanim Liveo przyśle kartę): zamiast liczb prośba o sprawdzenie w salonie
const pendingDims = (p: Product) => 'dimsPending' in p && !!p.dimsPending;
export const dims = (p: Product) => (pendingDims(p) ? site.dims.pending : fill(site.dims.format, { w: num(p.dims.w), h: num(p.dims.h), d: num(p.dims.d) }));
export const dimsLong = (p: Product) => (pendingDims(p) ? site.dims.pending
  : fill(p.dims.d ? site.dims.formatLong : site.dims.formatLongNoDepth, { w: num(p.dims.w), h: num(p.dims.h), d: num(p.dims.d) }));
/** 39.5 → „39,5”, 41.480000000000004 → „41,48”; brak → „—”. */
export const num = (n: number | null | undefined) => (n == null ? '—' : String(Math.round(n * 100) / 100).replace('.', LOCALE === 'en' ? '.' : ','));

export const colorCount = (p: Product) => plural(site.plural.colors, p.variants.length);
export const colorsCount = (n: number) => plural(site.plural.colors, n);
export const productCount = (n: number) => plural(site.plural.products, n);

/**
 * Kropka koloru (front po lewej, korpus po prawej). Gdy front i korpus są z tego samego dekoru, a drugi dekor z nazwy koloru
 * to blat, nóżki albo uchwyty („dąb evoke / czarny”), widać go w mniejszym wycinku: kropka nie udaje czarnego korpusu.
 */
export function finishDot(f: { front?: string | null; body?: string | null; accent?: string | null }): { a: string; b: string; cut: string | null } {
  const hex = (id?: string | null) => (id && finishById.get(id)?.hex) || '#ccc';
  const body = f.body ?? f.front;
  const accent = f.accent && f.front === body && f.accent !== f.front && finishById.has(f.accent) ? f.accent : null;
  return { a: hex(f.front), b: hex(accent ?? body), cut: accent ? '74%' : null };
}
/** Styl kropki dla kółek z `linear-gradient(135deg, var(--c) var(--cut, 50%), var(--c2) 0)`. */
export const dotStyle = (f: Parameters<typeof finishDot>[0]) => {
  const d = finishDot(f);
  return `--c: ${d.a}; --c2: ${d.b}${d.cut ? `; --cut: ${d.cut}` : ''}`;
};

/** Kolory płyt wariantu (korpus, front, akcent) — do filtra „Kolor”. */
export function variantBoardColors(v: Variant): string[] {
  const f = v.finish as Record<string, string | null | undefined>;
  return [...new Set([f.front, f.body, f.accent].filter((x): x is string => !!x && finishById.has(x)))];
}

// ---------------------------------------------------------------------------
// Teksty złożone z danych
// ---------------------------------------------------------------------------
export const roomsList = (slugs: string[]) =>
  rooms.filter(r => slugs.includes(r.slug)).map(r => lowerFirst(r.name)).join(', ');
export const finishLabels = (c: Collection) => c.finishes.map(f => f.label).join(', ');
export const finishLabelsSentence = (c: Collection) => listJoin(c.finishes.map(f => colorInText(f.label)));
export const typePluralList = (typeIds: string[]) =>
  listJoin(types.filter(t => typeIds.includes(t.id)).map(t => lowerFirst(t.plural)));
export const collectionNames = (slugs: string[]) =>
  listJoin(collections.filter(c => slugs.includes(c.slug)).map(c => c.name));

export const styleOf = (c: Collection) => (site.styles as Record<string, { label: string; in: string }>)[c.style];

export const year = BUILD_NOW.getUTCFullYear();
