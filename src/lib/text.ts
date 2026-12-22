// Pomocnicze funkcje tekstowe: szablony {placeholder}, liczba mnoga, Markdown w liniach, daty.
// Konwencje treści: docs/ia.md, rozdz. 6.1.

import { warsawDay } from './pricing.js';
import { INTL, LOCALE } from '../i18n/locale.js';

const PL: Record<string, string> = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };
/** „Warmińsko-mazurskie” → „warminsko-mazurskie” (kotwice, adresy). */
export const slugify = (s: string) => s.toLowerCase().replace(/[ąćęłńóśźż]/g, c => PL[c]).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);

/** "{name} — {color}" + { name: 'DANTE' } → "DANTE — {color}" (nieznane klucze zostają). */
export function fill(template: string | undefined | null, vars: Record<string, unknown> = {}): string {
  return String(template ?? '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])));
}

const PR = new Intl.PluralRules('pl');
/** plural({one:'{n} mebel',few:'{n} meble',many:'{n} mebli'}, 5) → "5 mebli" */
export function plural(forms: { one: string; few: string; many: string; other?: string }, n: number): string {
  const cat = PR.select(n) as keyof typeof forms;
  return fill(forms[cat] ?? forms.many, { n });
}

/**
 * Pierwsza litera mała, reszta bez zmian: „Szafka RTV” → „szafka RTV”. Skrót na początku zostaje („TV cabinets”),
 * a po niemiecku nic się nie zmienia, bo rzeczowniki pisze się tam wielką literą.
 */
export const lowerFirst = (s: string) => (!s || LOCALE === 'de' || /^\p{Lu}{2}/u.test(s) ? s : s[0].toLocaleLowerCase('pl') + s.slice(1));

// Nazwy własne dekorów, od których zaczyna się etykieta po angielsku („Evoke oak”): w środku zdania też wielką literą.
const DECOR_NAME = /^(April|Artisan|Castello|Cremona|Evoke|Grandson|Magia|Mavelie|Mavuella|Milano|Nagano|Opera|Ribeck|Santana|Sonoma|Tabacco)\b/;
/** Kolor w środku zdania: „dąb cremona torro”, „Eiche Cremona Torro”, „Cremona Torro oak”, „roble Cremona Torro”. */
export const colorInText = (label: string) => (LOCALE === 'pl' ? label.toLocaleLowerCase('pl') : DECOR_NAME.test(label) ? label : lowerFirst(label));
export const upperFirst = (s: string) => (s ? s[0].toLocaleUpperCase('pl') + s.slice(1) : s);

/** „a, b i c” */
export function listJoin(items: string[], last = LOCALE === 'pl' ? ' i ' : LOCALE === 'de' ? ' und ' : LOCALE === 'es' ? ' y ' : ' and '): string {
  const xs = items.filter(Boolean);
  if (xs.length <= 1) return xs.join('');
  return `${xs.slice(0, -1).join(', ')}${last}${xs.at(-1)}`;
}

/** Sierotki: jednoliterowe a, i, o, u, w, z nie zostają na końcu wiersza (twarda spacja po nich), jak w polskim składzie. */
export const sierotki = (s: string) => s.replace(/(?<=^|[\s(„])([aiouwzAIOUWZ]) +(?=\S)/g, '$1\u00a0');

const TODO_RE = /\[(do potwierdzenia|do uzupełnienia|do decyzji|niezweryfikowane)([^\]]*)\]/g;
const LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g;

/**
 * Markdown w jednej linii → bezpieczny HTML: [tekst](/adres/), **pogrubienie**, <br>.
 * Znaczniki [do potwierdzenia…] dostają <mark class="todo">, żeby były widoczne w wersji demo.
 */
export function inlineMd(src: string | undefined | null): string {
  let s = sierotki(escapeHtml(src ?? ''));
  s = s.replace(/ ?&lt;br\s*\/?&gt;/g, ' <br>');
  // Najpierw linki (ich tekst nie zawiera znaczników TODO), potem TODO, potem pogrubienia.
  s = s.replace(LINK_RE, (_m, text, href) => {
    const ext = /^https?:\/\//.test(href);
    return `<a href="${href}"${ext ? ' rel="noopener" target="_blank"' : ''}>${text}</a>`;
  });
  s = s.replace(TODO_RE, m => `<mark class="todo">${m}</mark>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return s;
}

/** Ten sam tekst co inlineMd, ale jako czysty tekst (JSON-LD, meta, aria-label). */
export function plainText(src: string | undefined | null): string {
  return String(src ?? '')
    .replace(LINK_RE, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\s*<br\s*\/?>\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Czy tekst zawiera znacznik do uzupełnienia przez klienta. */
export const hasTodo = (s: string | undefined | null) => /\[(do potwierdzenia|do uzupełnienia|do decyzji)/.test(String(s ?? ''));

/**
 * Zdania tekstu. Granica = . ! ? + spacja + wielka litera (albo cudzysłów), więc skróty
 * typu „ok. 65 cali”, „szer. 160 cm”, „np. biel” nie dzielą zdania.
 */
export function sentences(text: string): string[] {
  const t = text.replace(/\s+/g, ' ').trim();
  return t ? t.split(/(?<=[.!?…])\s+(?=[A-ZĄĆĘŁŃÓŚŹŻ„"(\[])/u) : [];
}

/** Przycina tekst do `max` znaków na granicy zdania; gdy pierwsze zdanie jest za długie — na granicy słowa z „…”. */
export function truncateSentence(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  let out = '';
  for (const s of sentences(t)) {
    const next = out ? `${out} ${s}` : s;
    if (next.length > max) break;
    out = next;
  }
  if (out) return out;
  const cut = t.slice(0, max - 1);
  return cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:–—-]$/, '') + '…';
}

// Zasada serwisu: bez długich myślników. W śródtytule myślnik staje się dwukropkiem („Komoda Dante DT03: wyrafinowany styl”),
// w zdaniu przecinkiem. Po niemiecku bez zmiany wielkości litery po dwukropku (rzeczowniki zostają wielką literą).
const headingText = (s: string) => (LOCALE === 'de' ? s : s.replace(/\s[–—]\s+(\p{Lu})(?=\p{Ll})/u, (_, ch: string) => `: ${ch.toLocaleLowerCase('pl')}`))
  .replace(/\s[–—]\s/g, ': ');
const paragraphText = (s: string) => s.replace(/\s[–—]\s/g, ', ');
/** Długi akapit z karty dzielimy po trzy zdania, żeby dało się go czytać na telefonie. */
const splitParagraph = (s: string) => {
  const ss = sentences(paragraphText(s)), out: string[] = [];
  for (let i = 0; i < ss.length; i += 3) out.push(ss.slice(i, i + 3).join(' '));
  return out;
};

export interface DescriptionSection { heading: string; paragraphs: string[]; items: string[] }
/**
 * Opis mebla z karty Liveo → tytuł, akapity i części ze śródtytułami. Układ wierszy ustala tools/data/opisy.mjs:
 * wiersz bez kropki na końcu to śródtytuł (pierwszy = tytuł opisu), „- …” to punkt listy, reszta to akapity.
 * Opis w jednym wierszu to same akapity.
 */
export function descriptionBlocks(text: string | undefined | null): { lead: string; paragraphs: string[]; sections: DescriptionSection[] } {
  const lines = String(text ?? '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const isHeading = (l: string) => lines.length > 1 && !l.startsWith('- ') && !/[.!?…]["”]?$/.test(l);
  const lead = lines.length && isHeading(lines[0]) ? headingText(lines.shift()!) : '';
  const paragraphs: string[] = [], sections: DescriptionSection[] = [];
  for (const l of lines) {
    const now = sections.at(-1);
    if (l.startsWith('- ')) (now ? now.items : paragraphs).push(paragraphText(l.slice(2)));
    else if (isHeading(l)) sections.push({ heading: headingText(l), paragraphs: [], items: [] });
    else (now ? now.paragraphs : paragraphs).push(...splitParagraph(l));
  }
  return { lead, paragraphs, sections };
}

/** Opis jako zwykły tekst bez śródtytułów (meta description, JSON-LD). */
export function descriptionPlain(text: string | undefined | null): string {
  const d = descriptionBlocks(text);
  return [...d.paragraphs, ...d.sections.flatMap(x => x.paragraphs)].join(' ');
}

/** Pierwsze zdanie tekstu. */
export const firstSentence = (text: string) => sentences(text)[0] ?? '';

const DATE_LONG = new Intl.DateTimeFormat(INTL, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Warsaw' });
const DATE_TIME = new Intl.DateTimeFormat(INTL, {
  day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw',
});

/** "2026-10-30" | Date → „30 października 2026” */
export function dateLong(d: string | Date): string {
  const date = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00Z`) : new Date(d);
  return DATE_LONG.format(date);
}
export const dateTimeLong = (d: string | Date) => DATE_TIME.format(new Date(d));

/**
 * Ostatni dzień promocji (czas polski). endsAt to północ rozpoczynająca pierwszy dzień PO promocji,
 * więc ostatni dzień = dzień chwili tuż przed endsAt.
 */
export function promoLastDay(endsAt: string | null | undefined): string | null {
  if (!endsAt) return null;
  return warsawDay(+new Date(endsAt) - 60_000);
}
