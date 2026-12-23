// /data/szukaj.json — lekki indeks mebli dla wyszukiwarki w nagłówku (nazwa, adres, miniatura, słowa do szukania:
// symbole, EAN, kolory, kolekcja, rodzaj i cechy: lustro, podświetlenie, pojemnik na pościel) i lista stron, do których
// prowadzą ogólne hasła („komody”, „dante”, „promocje”). Pobierany dopiero przy pierwszym otwarciu wyszukiwarki.
import type { APIRoute } from 'astro';
import { packshotFor, srcOf } from '../../lib/images';
import { places } from '../../lib/places';
import { collectionsAZ, colorCount, num, pages, productsSorted, promoProducts, resellers, rooms, typeOf, types, url, type Variant } from '../../lib/site';

/** Cechy z karty (products.json features) → słowa, których klient szuka. */
const FEATURES: Record<string, string> = {
  lustro: 'z lustrem z lustrami lustro lustrzana',
  led: 'podświetlenie oświetlenie LED podświetlana podświetlany',
  pojemnik: 'z pojemnikiem na pościel',
  rozkladany: 'rozkładany rozkładana',
};

/** Rodzaj mebla (types.json) → domowe nazwy, po przecinku. */
const SYNONYMS: Record<string, string> = {
  rtv: 'szafka pod telewizor, szafka TV, stolik RTV',
  regal: 'biblioteczka, regał na książki',
  szafka_nocna: 'stolik nocny',
  lawa: 'stolik kawowy, stolik, ławka',
  stol: 'stół do jadalni',
  wieszak: 'garderoba',
};

const words = (t: { plural: string; name: string }) => `${t.plural} ${t.name}`;
const codes = (v: Variant) => [v.sku, v.ean].filter(Boolean).join(' ');

/** Ogólne hasło → strona z listą mebli (l: napis, u: adres, k: nazwy po przecinku, t: jak pole t mebli tego rodzaju). */
const strony = [
  ...types.filter(t => productsSorted.some(p => p.type === t.id)).map(t => ({ l: t.plural, u: url.category(t.slug), t: words(t), k: [t.plural, t.name, t.genitivePlural, SYNONYMS[t.id]].filter(Boolean).join() })),
  ...collectionsAZ.map(c => ({ l: `Kolekcja ${c.name}`, u: url.collection(c.slug), k: c.name })),
  ...rooms.map(r => ({ l: pages.pomieszczenia.items.find(i => i.slug === r.slug)?.h1 ?? r.name, u: url.room(r.slug), k: [r.name, r.shortName, r.genitive].join() })),
  ...(promoProducts.length ? [{ l: 'Promocje', u: url.promotions, k: 'promocje, promocja, wyprzedaż, przecena, rabat' }] : []),
  { l: 'Wszystkie meble', u: url.products, k: 'meble, mebel, wszystkie' },
  { l: 'Wszystkie kolekcje', u: url.collections, k: 'kolekcje' },
  { l: 'Doradca wnętrz', u: url.advisor, k: 'doradca wnętrz, wizualizacja' },
  { l: 'Gdzie kupić', u: url.stores(), k: 'gdzie kupić, salony, sklepy, salon meblowy' },
];

export const GET: APIRoute = () =>
  new Response(
    JSON.stringify({
      // „Kraków” w wyszukiwarce prowadzi do najbliższych salonów: miasta z salonem i większe miasta
      miasta: [...new Set([...places.filter(p => p.town && !/^(Biała|Czarne|Wysoka)$/.test(p.city)).sort((a, b) => b.codes - a.codes).map(p => p.city), ...resellers.map(r => r.city)])],
      strony,
      meble: productsSorted.map(p => {
        const img = packshotFor(p, p.variants[0]);
        const type = typeOf(p);
        // pozostałe kolory z własnym zdjęciem: „szara komoda” pokazuje i otwiera szarą
        const v = p.variants.slice(1).flatMap(x => { const i = packshotFor(p, x); return i?.pub && !i.approximate ? [[x.colorLabel, codes(x), x.code, srcOf(i.pub, 480)]] : []; });
        const shown = new Set([p.variants[0].code, ...v.map(x => x[2])]);
        return {
          n: p.name,
          u: url.product(p.slug),
          i: img?.pub ? srcOf(img.pub, 480) : '',
          d: p.variants[0].colorLabel, // kolor na miniaturze: przy „biała komoda” najpierw komody białe na zdjęciu
          a: codes(p.variants[0]),
          ...(v.length ? { v } : {}),
          m: p.dims.w ? `szer. ${num(p.dims.w)} cm` : '',
          o: p.variants.length > 1 ? colorCount(p) : p.variants[0].colorLabel,
          w: p.dims.w ?? 0, // „komoda 120”: szerokość w cm, z tolerancją (lib/search-words.ts)
          t: words(type),
          k: [...p.rooms.map(r => rooms.find(x => x.slug === r)?.name), p.sku, ...p.variants.filter(x => !shown.has(x.code)).map(x => `${x.colorLabel} ${codes(x)}`), SYNONYMS[type.id], p.bed?.storage && 'ze stelażem', ...(p.features ?? []).map(f => FEATURES[f])].filter(Boolean).join(' '),
        };
      }),
    }),
    { headers: { 'Content-Type': 'application/json; charset=utf-8' } },
  );
