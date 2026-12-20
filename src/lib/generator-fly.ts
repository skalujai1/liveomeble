// Kolekcja FLY (nowość, jeszcze bez kart produktu na stronie) dla generatora aranżacji (/generator/).
// Nazwy i podział robocze, wymiary nieznane: czekamy na dane od Liveo. Po ich przyjściu wystarczy uzupełnić `dims`
// (cm) i `kind`, a gdy FLY wejdzie do src/data (karty produktu), usunąć ten plik i dopisek w src/pages/data/katalog-okna.json.ts.
//
// Zdjęcia: public/media/generator/fly/fly-NN-{480,1000}.webp — zamknięte ujęcie 3/4 z prawej z renderów Liveo
// (archiwum FLY01…FLY12; tam, gdzie 02.jpg to front z otwartymi drzwiami, wzięte 03.jpg), przycięte z białego
// marginesu i wpasowane w kwadrat z równym białym marginesem 4% (dłuższy bok 480 albo 1000 px), WebP q82.

export type FlyProduct = {
  /** Numer z archiwum: FLY01 → '01'. */
  n: string;
  type: string;
  /** Rodzaj mebla do nazwy: „Szafka RTV” → „Szafka RTV FLY 01”. */
  kind: string;
  /** Krótki opis na karcie katalogu, dopóki nie ma wymiarów. */
  info: string;
  /** Pomieszczenia w wartościach generatora (salon, jadalnia, sypialnia…). */
  rooms: string[];
  /** Wymiary w cm (nieznane: null). */
  dims: { w: number; h: number; d: number } | null;
  /** Wymiary plików 480 i 1000 px (szerokość × wysokość). */
  px480: [number, number];
  px1000: [number, number];
};

const DAY = ['salon', 'jadalnia'];
const WITH_BEDROOM = ['salon', 'jadalnia', 'sypialnia'];

export const FLY = {
  slug: 'fly',
  name: 'FLY',
  isNew: true,
  /** Strona kolekcji (od 19.12.2026, robocze nazwy z karty dodatkowej). */
  url: '/kolekcje/fly/' as string | null, // strona kolekcji (dane z tools/data/karty-dodatkowe.json)
  finish: { label: 'Dąb Mavuella', hex: ['#c8ae86'] },
  note: 'Nazwy i wymiary robocze: czekamy na dane od Liveo.',
  products: [
    { n: '01', type: 'rtv', kind: 'Szafka RTV', info: '6 szuflad', rooms: DAY, dims: null, px480: [480, 221], px1000: [1000, 461] },
    { n: '02', type: 'komoda', kind: 'Komoda', info: '3 szuflady, troje drzwi', rooms: WITH_BEDROOM, dims: null, px480: [480, 321], px1000: [1000, 669] },
    { n: '03', type: 'komoda', kind: 'Komoda z witryną', info: 'Przeszklony środek', rooms: WITH_BEDROOM, dims: null, px480: [480, 321], px1000: [1000, 669] },
    { n: '04', type: 'komoda', kind: 'Komoda z półkami', info: 'Otwarte półki z lewej', rooms: WITH_BEDROOM, dims: null, px480: [480, 414], px1000: [1000, 862] },
    { n: '05', type: 'komoda', kind: 'Komoda mała', info: '2 szuflady, dwoje drzwi', rooms: WITH_BEDROOM, dims: null, px480: [436, 480], px1000: [908, 1000] },
    { n: '06', type: 'witryna', kind: 'Witryna niska', info: 'Przeszklona góra', rooms: DAY, dims: null, px480: [357, 480], px1000: [744, 1000] },
    { n: '07', type: 'witryna', kind: 'Witryna', info: 'Wysoka, przeszklona', rooms: DAY, dims: null, px480: [197, 480], px1000: [410, 1000] },
    { n: '08', type: 'witryna', kind: 'Witryna', info: 'Wersja lustrzana FLY 07', rooms: DAY, dims: null, px480: [196, 480], px1000: [410, 1000] },
    { n: '09', type: 'szafka', kind: 'Szafka wysoka', info: 'Wysoka i wąska', rooms: DAY, dims: null, px480: [196, 480], px1000: [410, 1000] },
    { n: '10', type: 'szafka', kind: 'Szafka wysoka', info: 'Wersja lustrzana FLY 09', rooms: DAY, dims: null, px480: [196, 480], px1000: [410, 1000] },
    { n: '11', type: 'szafa', kind: 'Szafa', info: 'Dwoje drzwi', rooms: WITH_BEDROOM, dims: null, px480: [277, 480], px1000: [577, 1000] },
    { n: '12', type: 'polka', kind: 'Półka', info: 'Wisząca', rooms: DAY, dims: null, px480: [480, 112], px1000: [1000, 234] },
  ] as FlyProduct[],
  /** Okładka kolekcji w katalogu generatora: wysoka witryna, szafka RTV, komoda. */
  cover: ['07', '01', '02'],
  /** Nagłówek kolekcji (FLY nie ma jeszcze zdjęć aranżacji): szerszy rząd mebli. */
  line: ['09', '07', '03', '01', '11'],
};

export const flyCode = (n: string) => `FLY ${n}`;
export const flyImage = (n: string, width: 480 | 1000) => `/media/generator/fly/fly-${n}-${width}.webp`;
