// Zdjęcia katalogu: packshoty wariantów i aranżacje kolekcji z kart produktu Liveo.
// Oryginały są na serwerze Liveo (upload.liveomeble.pl); tools/data/fetch-images.mjs pobiera je przed buildem
// i zapisuje jako WebP w public/katalog/<klucz>-<szerokość>.webp (generate.mjs wpisuje { base, widths, w, h } do danych).
// Brak zdjęcia nigdy nie przerywa budowy — komponent Media.astro pokaże wtedy placeholder.

import type { ImageMetadata } from 'astro';
import { collections, defaultVariant, productsSorted, type Collection, type Product, type Variant } from './site';
import { colorInText } from './text';
import hotspots from '../content/hotspots.json';

/** Gotowe pliki WebP w public/: `${base}-${w}.webp` dla każdej szerokości z `widths`; w × h = oryginał. */
export type PublicImage = { base: string; widths: number[]; w: number; h: number; /** powiększone modelem (tools/data/aranzacje-hd.json) */ ai?: boolean };

export type ImageRef = {
  /** Obraz z src/assets (astro:assets) — dziś nieużywany przez katalog, zostaje dla treści redakcyjnych. */
  src?: ImageMetadata;
  /** Zdjęcie katalogu z public/katalog. */
  pub?: PublicImage;
  /** Identyfikator do raportów (adres pliku). */
  file: string;
  /** Opis po polsku — podstawa tekstu alternatywnego. */
  title?: string;
  /** true = obraz poglądowy (np. aranżacja kolekcji zamiast zdjęcia tego mebla). */
  approximate?: boolean;
  /** Punkt zdjęcia (% szerokości i wysokości), który ma zostać w kadrze po przycięciu (object-position). */
  focus?: [number, number];
  /** true = packshot mebla w miejscu aranżacji (kolekcja bez zdjęć wnętrz): pokazać w całości na lnie, bez przycinania. */
  packshot?: boolean;
};

export const srcsetOf = (img: PublicImage) => img.widths.map(w => `${img.base}-${w}.webp ${w}w`).join(', ');
export const srcOf = (img: PublicImage, prefer = 1000) =>
  `${img.base}-${img.widths.reduce((a, w) => (Math.abs(w - prefer) < Math.abs(a - prefer) ? w : a), img.widths[0])}.webp`;
/** Zdjęcie nadaje się do dużego kadru (hero, pas na pełną szerokość): od 1600 × 900 px. Mniejsze (aranżacje, które
 *  Liveo ma tylko w 720 px) pokazujemy w ramce nie większej niż plik: nigdy rozciągnięte. */
export const isSharp = (p?: PublicImage | null) => !!p && p.w >= 1600 && p.h >= 900;
export const widthOf = (img: ImageRef) => img.pub?.w ?? img.src?.width ?? 0;
export const heightOf = (img: ImageRef) => img.pub?.h ?? img.src?.height ?? 0;

const ref = (pub: PublicImage | null | undefined, title: string, approximate = false): ImageRef | null =>
  pub ? { pub, file: `${pub.base}.webp`, title, approximate } : null;

/** Packshot wariantu; brak własnego zdjęcia → aranżacja z karty (poglądowo) albo null. */
export function packshotFor(p: Product, v: Variant): ImageRef | null {
  const img = v.images?.packshot as PublicImage | null;
  return ref(img, `${p.name}, ${colorInText(v.colorLabel)}`, !!v.images?.packshotIsScene);
}

/**
 * Aranżacja kolekcji. Kadry (wide 16:9, tall 4:5, cinema 2:1, angle 3:2, detail 4:5) to ta sama fotografia
 * przycięta przez CSS (object-fit: cover); kolejne kadry sięgają po kolejne aranżacje z karty.
 */
export type Frame = 'wide' | 'tall' | 'cinema' | 'angle' | 'detail';
const FRAME_INDEX: Record<Frame, number> = { cinema: 0, wide: 0, angle: 1, tall: 2, detail: 3 };
export function collectionImage(c: Collection, frame: Frame = 'wide', offset = 0): ImageRef | null {
  const list = c.arrangements as (PublicImage & { room: string })[];
  if (!list.length) return null;
  const a = list[(FRAME_INDEX[frame] + offset) % list.length];
  return ref(a, `Kolekcja ${c.name} w aranżacji`);
}

/** Typowa wysokość rodzaju mebla w cm, gdy karta nie podaje wymiarów (rząd mebli w nagłówku, okładki generatora). */
export const TYPICAL_H: Record<string, number> = {
  szafa: 205, regal: 190, witryna: 195, komoda: 90, rtv: 52, szafka: 195, polka: 22, lawa: 45, stol: 76, biurko: 76,
  lozko: 95, szafka_nocna: 55, toaletka: 78, lustro: 70, szafka_na_buty: 100, wieszak: 190, kuchnia: 90, kredens: 140,
};
const TALL_TYPES = ['witryna', 'regal', 'szafa', 'szafka', 'wieszak'];
const ratioOf = (img: ImageRef) => img.pub!.w / img.pub!.h;
/** Packshoty mebli kolekcji (wariant domyślny), bez zdjęć poglądowych. */
const collectionShots = (c: Collection) => productsSorted
  .filter(p => p.collection === c.slug)
  .map(p => ({ p, img: packshotFor(p, defaultVariant(p)) }))
  .filter((x): x is { p: Product; img: ImageRef } => !!x.img?.pub && !x.img.approximate);

/**
 * Kolekcja bez zdjęć aranżacji (FLY, zanim Liveo przyśle zdjęcia wnętrz): packshot jej mebla w miejscu aranżacji.
 * Do pionowego kadru wysoka witryna albo szafa, do poziomego szafka RTV albo komoda, do zbliżenia komoda;
 * w obrębie rodzaju mebel o proporcjach najbliższych kadrowi. Pokazywany w całości na lnie (`packshot: true`).
 */
const FRAME_PICK: Record<Frame, { types: string[]; ratio: number }> = {
  cinema: { types: ['rtv', 'komoda'], ratio: 2 }, wide: { types: ['rtv', 'komoda'], ratio: 16 / 9 },
  angle: { types: ['komoda', 'rtv'], ratio: 3 / 2 }, tall: { types: TALL_TYPES, ratio: 0.45 }, detail: { types: ['komoda'], ratio: 0.8 },
};
export function collectionPackshot(c: Collection, frame: Frame = 'wide'): ImageRef | null {
  const { types, ratio } = FRAME_PICK[frame];
  const score = (x: { p: Product; img: ImageRef }) =>
    (types.includes(x.p.type) ? types.indexOf(x.p.type) : 10) + Math.abs(Math.log(ratioOf(x.img) / ratio));
  const best = collectionShots(c).sort((a, b) => score(a) - score(b))[0];
  return best ? { ...best.img, packshot: true } : null;
}
/** Zdjęcie kolekcji do kadru: aranżacja, a bez aranżacji packshot jej mebla (`packshot: true`). */
export const collectionShot = (c: Collection, frame: Frame = 'wide'): ImageRef | null =>
  collectionImage(c, frame) ?? collectionPackshot(c, frame);

/**
 * Rząd mebli w nagłówku kolekcji bez aranżacji: po jednym meblu z rodzaju (wysokie i niskie na przemian, jak w katalogu),
 * w proporcjach wysokości (wymiar z karty, bez niego typowa wysokość rodzaju). `f` to część szerokości rzędu,
 * `f3` to samo w rzędzie na telefonie (trzy środkowe meble; 0 = mebel ukryty na telefonie).
 */
const LINE_TYPES = ['szafka', 'witryna', 'komoda', 'rtv', 'szafa', 'regal', 'stol', 'lawa'];
export function collectionLine(c: Collection, max = 5) {
  const shots = collectionShots(c);
  const pickOf = (t: string) => shots.filter(x => x.p.type === t)
    .sort((a, b) => (TALL_TYPES.includes(t) ? ratioOf(a.img) - ratioOf(b.img) : Math.abs(Math.log(ratioOf(a.img) / 1.5)) - Math.abs(Math.log(ratioOf(b.img) / 1.5))))[0];
  const picks = LINE_TYPES.map(pickOf).filter((x): x is { p: Product; img: ImageRef } => !!x).slice(0, max);
  if (!picks.length) return [];
  const h = (x: { p: Product }) => (x.p.dims as { h?: number | null } | undefined)?.h || TYPICAL_H[x.p.type] || 90;
  const top = Math.max(...picks.map(h));
  const units = picks.map(x => (h(x) / top) * ratioOf(x.img));
  const phone = picks.length > 3 ? [1, 2, 3] : picks.map((_, i) => i);
  const sum = units.reduce((a, b) => a + b, 0);
  const sum3 = phone.reduce((a, i) => a + units[i], 0);
  return picks.map((x, i) => ({
    product: x.p, img: x.img,
    f: Math.round((units[i] / sum) * 1e4) / 1e4,
    f3: phone.includes(i) ? Math.round((units[i] / sum3) * 1e4) / 1e4 : 0,
  }));
}

/** Aranżacja z kart po nazwie pliku (np. „d1c8d91c6a-aris_02_2160px”) — zdjęcia nagłówków poradnika. */
export function arrangementByName(name: string, title = ''): ImageRef | null {
  for (const c of collections) {
    const a = (c.arrangements as (PublicImage & { room: string })[]).find(x => x.base.split('/').pop() === name);
    if (a) return ref(a, title || `Kolekcja ${c.name} w aranżacji`);
  }
  return null;
}

const bare = (s: string) => decodeURIComponent(s).toLowerCase().replace(/[^a-z0-9]/g, '');
/** Aranżacje, na których są meble tej kolekcji. Karty IRMA podają też zdjęcia G-TE (wspólny stół i ława): plik bez nazwy
 *  kolekcji, który ma w danych także inna kolekcja, należy do tamtej. */
function ownArrangements(c: Collection) {
  return (c.arrangements as (PublicImage & { room: string; url: string })[]).filter(a => bare(a.url).includes(bare(c.name))
    || !collections.some(x => x !== c && (x.arrangements as { url: string }[]).some(y => y.url === a.url)));
}

/** Wszystkie aranżacje kolekcji (galeria na stronie kolekcji). */
export function collectionImages(c: Collection): ImageRef[] {
  return ownArrangements(c).map(a => ref(a, `Kolekcja ${c.name} w aranżacji`)!);
}

/** Aranżacja pomieszczenia: zdjęcie z kart, na którym jest to pomieszczenie (kolejne `index` — inne kolekcje). */
export function roomImage(roomSlug: string, _frame: 'wide' | 'tall' = 'wide', index = 0): ImageRef | null {
  // duże kadry (nagłówki, pasy na pełną szerokość): tylko zdjęcia od 1600 px; mniejsze dopiero, gdy innych nie ma
  const of = (onlySharp: boolean) => collections.flatMap(c => ownArrangements(c)
    .filter(a => a.room === roomSlug && (!onlySharp || (isSharp(a) && !a.ai))).slice(0, 1).map(a => ({ a, c })));
  const sharp = of(true);
  const hits = sharp.length ? sharp : of(false);
  if (hits.length) {
    const { a, c } = hits[index % hits.length];
    return ref(a, `Kolekcja ${c.name} ${roomLocative(roomSlug)}`);
  }
  // pomieszczenie bez otagowanej aranżacji: najpierw zdjęcie wskazane ręcznie (żeby dwa pokoje nie dostały
  // tego samego kadru co salon), dopiero potem aranżacja kolekcji z meblami do tego pomieszczenia (poglądowo)
  const pick = ROOM_PICKS[roomSlug];
  const picked = pick && arrangementByName(pick.name, pick.title);
  if (pick && !picked) console.warn(`[images] ROOM_PICKS: brak aranżacji „${pick.name}” dla pomieszczenia ${roomSlug} — po zmianie kart popraw nazwę pliku`);
  if (picked) return { ...picked, approximate: pick.approximate };
  const withRoom = collections.filter(x => x.rooms.includes(roomSlug) && x.arrangements.length);
  const c = withRoom[index % Math.max(1, withRoom.length)];
  return c ? { ...collectionImage(c, 'wide')!, approximate: true } : null;
}
/** Aranżacje z kart Liveo dla pomieszczeń, których generator nie rozpoznaje na zdjęciach (nazwa pliku bez szerokości). */
const ROOM_PICKS: Record<string, { name: string; title: string; approximate: boolean }> = {
  // pokój z biurkiem i toaletką z kolekcji REMI — to jest pokój młodzieżowy
  'pokoj-mlodziezowy': { name: 'ba8c0c0ff7-remi_03_bialy-evoke_2160px', title: 'Kolekcja REMI w pokoju młodzieżowym', approximate: false },
  // kącik do pracy z kolekcji KUBO; meble „do biura” są też z innych kolekcji, więc zdjęcie zostaje poglądowe
  biuro: { name: '6fb6de67ee-kubo_01_2160px', title: 'Biurko z kolekcji KUBO', approximate: true },
};
const LOC: Record<string, string> = {
  salon: 'w salonie', jadalnia: 'w jadalni', sypialnia: 'w sypialni', 'pokoj-mlodziezowy': 'w pokoju młodzieżowym',
  przedpokoj: 'w przedpokoju', biuro: 'w domowym biurze', kuchnia: 'w kuchni',
};
const roomLocative = (slug: string) => LOC[slug] ?? '';

/** Packshot reprezentujący rodzaj mebla (mega-menu, kafle kategorii): pierwszy mebel tego rodzaju z własnym zdjęciem. */
export function typeImage(typeId: string, list: Product[] = productsSorted): ImageRef | null {
  const p = list.find(x => x.type === typeId && x.variants[0].images?.packshot && !x.variants[0].images.packshotIsScene)
    ?? list.find(x => x.type === typeId);
  return p ? packshotFor(p, p.variants[0]) : null;
}

/** Lista plików (do raportu w kontroli buildu). */
export const availableRenders: string[] = [];

/** Zdjęcie aranżacji do nagłówka strony rodzaju mebla: aranżacja z typowego dla rodzaju pomieszczenia, z kolekcji,
 *  która ma meble tego rodzaju (półki i szafki RTV w salonie, łóżka w sypialni, wieszaki w przedpokoju itd.). */
const TYPE_ROOM: Record<string, string> = {
  rtv: 'salon', komoda: 'salon', witryna: 'salon', kredens: 'jadalnia', regal: 'salon', szafka: 'salon', polka: 'salon',
  lawa: 'salon', stol: 'jadalnia', lozko: 'sypialnia', szafka_nocna: 'sypialnia', szafa: 'sypialnia', toaletka: 'pokoj-mlodziezowy',
  lustro: 'przedpokoj', biurko: 'biuro', szafka_na_buty: 'przedpokoj', wieszak: 'przedpokoj', kuchnia: 'kuchnia',
};
export function typeSceneImage(typeId: string, list: Product[]): ImageRef | null {
  // Najpierw zdjęcie, o którym wiemy, że ten rodzaj mebla na nim jest: kropki z hero (hotspots.json) wskazują
  // mebel i jego miejsce w kadrze. Nagłówek „Komody” pokazywał wcześniej szafkę RTV (2.12.2026).
  const spotted = (Object.entries(hotspots) as [string, { image?: string; spots?: { sku: string; x: number; y: number }[] }][])
    .flatMap(([slug, h]) => {
      const c = collections.find(x => x.slug === slug);
      const a = c && (c.arrangements as PublicImage[]).find(x => x.base.split('/').pop() === h.image);
      const s = a && (h.spots ?? []).find(sp => list.some(p => p.sku === sp.sku && p.collection === slug && p.type === typeId));
      return c && a && s ? [{ c, a, s }] : [];
    });
  if (spotted.length) {
    const i = Object.keys(TYPE_ROOM).indexOf(typeId);
    const { c, a, s } = spotted[Math.max(0, i) % spotted.length];
    return { ...ref(a, `Kolekcja ${c.name} w aranżacji`)!, focus: [s.x, s.y] };
  }
  const room = TYPE_ROOM[typeId] ?? 'salon';
  const withType = new Set(list.filter(p => p.type === typeId).map(p => p.collection));
  const order = [...collections].sort((a, b) => Number(withType.has(b.slug)) - Number(withType.has(a.slug)));
  // różne rodzaje z tego samego pokoju dostają różne zdjęcia (przesunięcie według kolejności rodzaju)
  const shift = Object.keys(TYPE_ROOM).filter(k => TYPE_ROOM[k] === room).indexOf(typeId);
  const hits = order.filter(c => withType.has(c.slug)).flatMap(c => (c.arrangements as (PublicImage & { room: string })[])
    .filter(a => a.room === room && isSharp(a) && !a.ai).slice(0, 1).map(a => ({ a, c })));
  if (hits.length) {
    const { a, c } = hits[Math.max(0, shift) % hits.length];
    return ref(a, `Kolekcja ${c.name} ${roomLocative(room)}`);
  }
  return roomImage(room, 'wide', Math.max(0, shift));
}
