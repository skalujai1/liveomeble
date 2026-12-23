// /data/katalog-okna.json — zwięzły katalog dla generatora aranżacji (/generator/) i okna katalogu (scripts/catalog-picker.ts).
// Pod /data/, bo ta ścieżka jest w każdej wersji językowej (/en/data/…, /de/data/…): nazwy, rodzaje i kolory z danych
// strony przetłumaczonych przy budowie wersji (tools/i18n/build-locales.mjs), FLY z ui.json (src/lib/generator-fly.ts).
// Kolekcje od A do Z (polskie sortowanie), meble z prawdziwym packshotem (warianty, w których „packshot” jest zdjęciem
// wnętrza, pomijamy: model nie odróżni na nich mebla), FLY z src/lib/generator-fly.ts. Plik budowany raz, przy buildzie;
// pobierany dopiero przy pierwszym otwarciu katalogu.
//
// Kształt (krótkie klucze, plik ma kilkaset kB):
//   types:       [{ id, name, plural }] w kolejności katalogu „od szaf do kredensów”
//   collections: [{ slug, name, count, isNew, finishes: [{ l, hex }], cover: [{ i, w, h, s }], banner, url, line? }]
//                cover = 2–3 packshoty 480 px w prawdziwych proporcjach wysokości (s = wysokość w % pasa okładki);
//                line = szerszy rząd do nagłówka kolekcji, która nie ma zdjęcia aranżacji (FLY)
//   products:    [{ id, c, code, name, kind, type, rooms, dims, size, info?, url, v: [{ label, hex, img, w, h, big }], k }]
//                k = słowa do szukania z indeksu wyszukiwarki w nagłówku (szukaj.json.ts): cechy, domowe nazwy, pomieszczenia
import type { APIRoute } from 'astro';
import { srcOf, TYPICAL_H, type PublicImage } from '../../lib/images';
import { collections, finishDot, num, products, rooms, types, type Product } from '../../lib/site';
import { FLY, flyCode, flyImage } from '../../lib/generator-fly';
import { GET as searchIndex } from './szukaj.json';

/** Kolejność rodzajów w katalogu: od szaf do kredensów. */
const TYPE_ORDER = ['szafa', 'regal', 'witryna', 'komoda', 'rtv', 'szafka', 'polka', 'lawa', 'stol', 'biurko', 'lozko', 'szafka_nocna', 'toaletka', 'lustro', 'szafka_na_buty', 'wieszak', 'kuchnia', 'kredens'];
const typeRank = (t: string) => { const i = TYPE_ORDER.indexOf(t); return i < 0 ? TYPE_ORDER.length : i; };
/** Pokoje strony (pokoj-mlodziezowy) → wartości generatora (mlodziezowy), jak w doradcy. */
const ROOM_KEY = new Map(rooms.map(r => [r.slug, r.assistantKey]));
// Typowa wysokość (cm), gdy mebel nie ma wymiarów (TYPICAL_H z lib/images): tylko do proporcji okładki, nigdy do opisu.

const dimsText = (d?: { w?: number | null; h?: number | null; d?: number | null } | null) =>
  d?.w && d?.h ? `szer. ${num(d.w)} × wys. ${num(d.h)}${d.d ? ` × gł. ${num(d.d)}` : ''} cm` : '';
const sizeText = (d?: { w?: number | null; h?: number | null; d?: number | null } | null) =>
  d?.w && d?.h ? `${num(d.w)} × ${num(d.h)}${d.d ? ` × ${num(d.d)}` : ''} cm` : '';
const pickWidth = (pub: PublicImage, want: number) => srcOf(pub, want).match(/-(\d+)\.webp$/)![1];
/** Plik o szerokości najbliższej `want` i jego wymiary (do width/height w <img>). */
function imageOf(pub: PublicImage, want: number) {
  const w = Number(pickWidth(pub, want));
  return { src: srcOf(pub, want), w, h: Math.round((w * pub.h) / pub.w) };
}
/** Kropka koloru jak na stronie (lib/site finishDot): [front, korpus] albo [front, dekor nóżek i blatu, '74%']; jeden kolor = [front]. */
const hexOf = (finish: { front?: string | null; body?: string | null; accent?: string | null }) => {
  const d = finishDot(finish);
  return d.cut ? [d.a, d.b, d.cut] : d.a === d.b ? [d.a] : [d.a, d.b];
};

type Variant = { label: string; hex: string[]; img: string; w: number; h: number; big: string };
type Item = {
  id: string; c: string; code: string; name: string; kind: string; type: string; rooms: string[];
  dims: string; size: string; info?: string; url: string | null; v: Variant[];
  /** tylko przy budowie: wysokość (cm) do okładki */
  _h: number; _w: number;
};

// ----- meble z kart produktu ------------------------------------------------------------------------------------
const collectionName = new Map(collections.map(c => [c.slug, c.name]));
const kindOf = (p: Product) => p.name.replace(collectionName.get(p.collection) ?? '', '').replace(p.sku, '').replace(/\s+/g, ' ').trim() || p.name;

// FLY jest też w danych strony (tools/data/karty-dodatkowe.json), ale w generatorze ma własny opis (generator-fly.ts)
const siteItems: Item[] = products.filter(p => p.collection !== FLY.slug && !('accessory' in p && p.accessory)).flatMap(p => {
  const v: Variant[] = p.variants.flatMap(x => {
    const pub = x.images?.packshot as PublicImage | null | undefined;
    if (!pub || x.images?.packshotIsScene) return [];
    const small = imageOf(pub, 480);
    return [{ label: x.colorLabel, hex: hexOf(x.finish), img: small.src, w: small.w, h: small.h, big: srcOf(pub, 1000) }];
  });
  if (!v.length) return [];
  return [{
    id: p.id, c: p.collection, code: p.sku, name: p.name, kind: kindOf(p), type: p.type,
    rooms: p.rooms.map(r => ROOM_KEY.get(r) ?? r), dims: dimsText(p.dims), size: sizeText(p.dims),
    url: `/produkt/${p.slug}/`, v,
    _h: p.dims?.h ?? TYPICAL_H[p.type] ?? 90, _w: p.dims?.w ?? 0,
  }];
});

// ----- FLY ---------------------------------------------------------------------------------------------------------
const flyItems: Item[] = FLY.products.map(f => ({
  id: `fly-${f.n}`, c: FLY.slug, code: flyCode(f.n), name: `${f.kind} ${flyCode(f.n)}`, kind: f.kind, type: f.type,
  rooms: f.rooms, dims: dimsText(f.dims), size: sizeText(f.dims), info: f.info,
  url: (s => (s ? `/produkt/${s}/` : null))(products.find(p => p.collection === FLY.slug && p.sku === f.n)?.slug), // karta mebla na stronie
  v: [{ label: FLY.finish.label, hex: FLY.finish.hex, img: flyImage(f.n, 480), w: f.px480[0], h: f.px480[1], big: flyImage(f.n, 1000) }],
  _h: f.dims?.h ?? TYPICAL_H[f.type] ?? 90, _w: f.dims?.w ?? 0,
}));

const items = [...siteItems, ...flyItems];

// ----- okładki kolekcji: wysoki mebel, niski i średni, w prawdziwych proporcjach -----------------------------------
// Pas okładki (CSS: .cat-cover__row) ma szerokość 1,585 swojej wysokości (w nagłówku kolekcji bez zdjęcia ok. 3,1),
// odstęp między meblami to 4% szerokości pasa.
const ROW_RATIO = 1.585;
const HERO_RATIO = 3.1;
function cover(list: Item[], forced?: string[], rowRatio = ROW_RATIO, max = 3) {
  const GAP = 0.04 * rowRatio;
  const counts = new Map<string, number>();
  for (const it of list) for (const v of it.v) counts.set(v.label, (counts.get(v.label) ?? 0) + 1);
  const finish = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  const of = (types: string[], score: (x: Item) => number, used: Item[]) => {
    for (const t of types) {
      const cands = list.filter(x => x.type === t && !used.includes(x)).sort((a, b) => score(a) - score(b));
      if (cands.length) return cands[0];
    }
    return null;
  };
  let picks: Item[];
  if (forced) picks = forced.map(code => list.find(x => x.id === code)).filter((x): x is Item => !!x);
  else {
    picks = [];
    // wysoki: witryna, regał, szafa albo wysoka szafka (od 150 cm), najwyższa i raczej wąska
    const tall = of(['witryna', 'regal', 'szafa', 'szafka'], x => (x._h >= 150 ? 0 : 1000) - x._h + (x._w > 110 ? 50 : 0), picks);
    if (tall && tall._h >= 150) picks.push(tall);
    // niski i szeroki: szafka RTV, ława, stół, łóżko, biurko (węższy z pierwszego dostępnego rodzaju)
    const low = of(['rtv', 'lawa', 'stol', 'lozko', 'biurko', 'kuchnia'], x => x._w, picks);
    if (low) picks.push(low);
    // średni: komoda, kredens, szafka nocna, toaletka, szafka (najwęższa)
    const mid = of(['komoda', 'kredens', 'szafka_nocna', 'toaletka', 'szafka', 'regal', 'witryna', 'szafa'], x => x._w, picks);
    if (mid) picks.push(mid);
    for (const x of [...list].sort((a, b) => typeRank(a.type) - typeRank(b.type))) {
      if (picks.length >= 2) break;
      if (!picks.includes(x)) picks.push(x);
    }
  }
  const shown = picks.slice(0, max).map(x => {
    const v = x.v.find(y => y.label === finish) ?? x.v[0];
    return { x, v, a: v.w / v.h };
  });
  const maxH = Math.max(...shown.map(s => s.x._h));
  const sum = shown.reduce((t, s) => t + s.x._h * s.a, 0);
  const k = Math.min(1 / maxH, (rowRatio - GAP * (shown.length - 1)) / sum);
  return shown.map(s => ({ i: s.v.img, w: s.v.w, h: s.v.h, s: Math.round(k * s.x._h * 1000) / 10 }));
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'pl');
const sortItems = (a: Item, b: Item) => typeRank(a.type) - typeRank(b.type) || a._w - b._w || a.name.localeCompare(b.name, 'pl');

const siteCollections = collections.flatMap(c => {
  const list = siteItems.filter(x => x.c === c.slug).sort(sortItems);
  if (!list.length) return []; // np. kolekcja z samymi zestawami kuchennymi bez packshotu
  const arr = (c.arrangements as PublicImage[])[0];
  return [{
    slug: c.slug, name: c.name, count: list.length, isNew: !!c.isNew,
    finishes: c.finishes.filter(f => list.some(x => x.v.some(v => v.label === f.label))).map(f => ({ l: f.label, hex: hexOf(f) })),
    cover: cover(list),
    banner: arr ? srcOf(arr, 1280) : null,
    url: `/kolekcje/${c.slug}/`,
  }];
});
const flyCollection = {
  slug: FLY.slug, name: FLY.name, count: flyItems.length, isNew: FLY.isNew,
  finishes: [{ l: FLY.finish.label, hex: FLY.finish.hex }],
  cover: cover(flyItems, FLY.cover.map(n => `fly-${n}`)),
  // bez zdjęcia aranżacji: w nagłówku kolekcji szerszy rząd mebli
  line: cover(flyItems, FLY.line.map(n => `fly-${n}`), HERO_RATIO, FLY.line.length),
  banner: null, url: FLY.url,
};

const allCollections = [...siteCollections, flyCollection].sort(byName);
const order = new Map(allCollections.map((c, i) => [c.slug, i]));
const allProducts = items
  .filter(x => order.has(x.c))
  .sort((a, b) => order.get(a.c)! - order.get(b.c)! || sortItems(a, b))
  .map(({ _h, _w, ...x }) => x);

export const GET: APIRoute = async ctx => {
  const { meble } = await (await searchIndex(ctx)).json() as { meble: { u: string; k: string }[] };
  const words = new Map(meble.map(m => [m.u, m.k]));
  return new Response(
    JSON.stringify({
      types: TYPE_ORDER.map(id => types.find(t => t.id === id)).filter(Boolean).map(t => ({ id: t!.id, name: t!.name, plural: t!.plural })),
      collections: allCollections,
      products: allProducts.map(p => ({ ...p, k: words.get(p.url ?? '') })),
    }),
    { headers: { 'Content-Type': 'application/json; charset=utf-8' } },
  );
};
