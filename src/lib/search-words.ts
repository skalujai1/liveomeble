// Dopasowanie słów w wyszukiwarkach mebli: pole w nagłówku (scripts/search.ts) i okno katalogu (scripts/catalog-picker.ts).
// Wpisane słowo pasuje całe („szafa” nie trafia w „szafka”) albo jako koniec słowa złożonego („Schrank” w „Kleiderschrank”).
// Dopiero gdy żaden mebel go nie ma, szukamy go na początku słów i skracamy końcówkę: niedokończone słowo, polska odmiana
// („białą”, „kaszmirowa”) i drobna literówka. Nigdy w środku słowa: „Łódź” to nie „młodzieżowy”.
// Liczba to rozmiar z nazwy („łóżko 160”) albo szerokość w cm z dokładnością do 8 cm, a „do 92 cm” to górna granica.

/** n: nazwa, s: tekst do szukania po hay(), w: szerokość w cm (brak albo 0 = nieznana). */
export type Searchable = { n: string; s: string; w?: number };

/** Same słowa i liczby: małe litery, bez ogonków i znaków; „DT-04” i „DT04” to to samo, „G-TE” i „GTE” też. */
export const norm = (s: string) => s.toLocaleLowerCase('pl').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/ß/g, 'ss')
  .replace(/\b(?:([a-z])-(?=[a-z])|([a-z]{1,2})-(?=\d))/g, '$1$2').replace(/[^a-z0-9]+/g, ' ').trim();
/** Tekst mebla do szukania: spacja przed każdym słowem i po nim, więc początek i koniec słowa widać bez wyrażeń. */
export const hay = (s: string) => ` ${norm(s)} `;

// słowa, które nic nie wnoszą do szukania („szafka pod telewizor”, „komoda szer. 90 cm”), także w pozostałych językach strony
const SKIP = new Set(('z ze na do od w we i dla o pod cm szer szerokosc szerokosci meble mebel mebli kolekcja kolekcje kolekcji '
  + 'with and the for in of wide furniture collection mit und fur furs im breit mobel kollektion con y para de en el la ancho muebles coleccion').split(' '));
const MAX = /\b(?:do|max|maks|up to|under|bis|hasta) (\d{2,3})\b/;
// „bez stelaża”: tak opisane meble nie pasują do pytania o stelaż
const WITHOUT = /\b(?:bez|ohne|without|sin) \S+/g;

function parse(q: string) {
  // „szafę”, „białą” to „szafa”, „biała”; „160x200”, „160 na 200 cm”: liczy się szerokość; „92,5” to 92
  const text = norm(q.toLowerCase().replace(/[ęą](?=\s|$)/g, 'a').replace(/(\d)[.,]\d+/g, '$1').replace(/(\d)\s*cm\b/g, '$1 ').replace(/\b(\d{2,3})(?:\s*(?:[x×*/]|na|by|auf|por)\s*\d{2,3})+\b/g, '$1'));
  const max = Number(MAX.exec(text)?.[1] ?? 0);
  const all = text.replace(MAX, '').split(' ').filter(Boolean);
  const words = all.filter(t => !SKIP.has(t));
  return { max, words: words.length || max ? words : all };
}
/** Słowa zapytania bez tych, które nic nie wnoszą („meble do salonu” → „salonu”); same takie słowa zostają. */
export const wordsOf = (q: string) => { const { max, words } = parse(q); return max ? [...words, String(max)] : words; };

const NUMBER = /^\d{2,3}$/;
/** Słowo bez n ostatnich liter („półek” → „półk”); na końcu przymiotnik od koloru („kaszmirowa” → „kaszmir”, „dębowa” → „dąb”). */
const stem = (t: string, n: number) => {
  if (/\d/.test(t)) return t;
  const base = n > 2 ? t.replace(/^debow.*/, 'dab').replace(/^(.{4,})ow(?:y|a|e|ej|ego|emu|ym|ych|ymi)$/, '$1') : t;
  return base !== t ? base : n && /..ek$/.test(t) ? t.replace(/ek$/, 'k') : t.slice(0, Math.max(3, t.length - Math.min(n, 2)));
};

/**
 * Meble pasujące do wszystkich słów zapytania, w kolejności z listy. `score(tekst)`: ile słów zapytania ma podany tekst
 * (po hay), do kolejności wyników i wyboru koloru; `width`: szerokość z zapytania albo 0.
 * `loose = false`: bez skracania słów (zapytanie, które jest już nazwą miasta).
 */
export function findWords<T extends Searchable>(q: string, items: T[], loose = true) {
  const { max, words } = parse(q);
  const without = words.some(t => /^(bez|ohne|without|sin)$/.test(t));
  const texts = items.map(it => (without ? it.s : it.s.replace(WITHOUT, '')));
  const width = max || Number(words.find(t => NUMBER.test(t)) ?? 0);
  /** Każde słowo skrócone najmniej, jak się da, ale co najmniej o `cut` liter. */
  const attempt = (tokens: string[], cut: number) => {
    const test = tokens.map(t => {
      const digit = /\d/.test(t);
      if ((digit || t.length > 2) && texts.some(s => s.includes(` ${t} `))) return (s: string) => s.includes(digit ? ` ${t} ` : `${t} `);
      let n = cut;
      while (loose && n < 3 && !texts.some(s => s.includes(` ${stem(t, n)}`))) n++;
      return (s: string) => s.includes(` ${stem(t, n)}`);
    });
    const wide = (it: T, t: string) => NUMBER.test(t) && !!it.w && Math.abs(Math.round(it.w) - Number(t)) <= 8 && !/ \d{2,3} /.test(hay(it.n));
    return {
      hits: items.filter((it, i) => (!max || (!!it.w && it.w <= max)) && tokens.every((t, k) => test[k](texts[i]) || wide(it, t))),
      score: (s: string) => test.reduce((n, f) => n + (f(s) ? 1 : 0), 0),
      width,
    };
  };
  let found = attempt(words, 0);
  // „DT 04” zamiast „DT04”, „s line” zamiast „S-LINE”
  const joined = words.join(' ').replace(/\b(?:([a-z]) (?=[a-z])|([a-z]{1,2}) (?=\d{1,2}\b))/g, '$1$2').split(' ');
  if (!found.hits.length && joined.length < words.length) found = attempt(joined, 0);
  for (const cut of loose ? [1, 2, 3] : []) if (!found.hits.length) found = attempt(words, cut);
  return found;
}
