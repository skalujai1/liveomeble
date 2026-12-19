// Katalog PDF do pobrania ze strony. Plik, obrazy okładki i dane (liczba stron, rozmiar, data wydania) tworzy
// `node tools/katalog-pdf.mjs --site` w public/pobierz/ (krok „katalog” w npm run prepare:site). Bez tych plików
// `catalog` jest null i strona nie pokazuje ani sekcji „Pobierz katalog”, ani linku w stopce.
// Wersje językowe budują się w kopii projektu bez public/pobierz, więc pliki czytamy z LIVEO_PUBLIC (jak HeroPicture).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INTL } from '../i18n/locale.js';

const DIR = join(process.env.LIVEO_PUBLIC ?? join(process.cwd(), 'public'), 'pobierz');
export const CATALOG_PATH = '/pobierz/katalog-liveo.pdf';

type Meta = { file: string; bytes: number; pages: number; collections: number; products: number; date: string };
function read(): Meta | null {
  try {
    const m = JSON.parse(readFileSync(join(DIR, 'katalog-liveo.json'), 'utf8')) as Meta;
    return existsSync(join(DIR, m.file)) && existsSync(join(DIR, 'katalog-okladka-640.webp')) ? m : null;
  } catch { return null; }
}
const meta = read();

export const catalog = meta && {
  ...meta,
  href: `/pobierz/${meta.file}`,
  /** Nazwa pliku po pobraniu, z miesiącem wydania: Katalog-Liveo-2026-12.pdf */
  downloadName: `Katalog-Liveo-${meta.date.slice(0, 7)}.pdf`,
  /** „18 MB” */
  size: `${new Intl.NumberFormat(INTL, { maximumFractionDigits: 0 }).format(meta.bytes / 1048576)} MB`,
  /** „grudzień 2026” w języku strony */
  edition: new Intl.DateTimeFormat(INTL, { month: 'long', year: 'numeric', timeZone: 'Europe/Warsaw' }).format(new Date(`${meta.date}T12:00:00Z`)),
  /** Obraz strony katalogu: okladka (640, 1280), spis i aranzacje (480, 960) */
  image: (name: 'okladka' | 'spis' | 'aranzacje', w: number) => `/pobierz/katalog-${name}-${w}.webp`,
};
