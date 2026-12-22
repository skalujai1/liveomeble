// Opisy marketingowe z kart produktu Liveo: literówki, interpunkcja i układ (używa generate.mjs, testy: opisy.test.mjs).
//
// Karta trzyma opis w jednej komórce arkusza, więc śródtytuły i listy zalet kleją się w niej z tekstem:
// „…przytulny charakter. Design, który przyciąga spojrzenia Znakiem rozpoznawczym komody jest…”. Tu wracają do osobnych
// wierszy: śródtytuł bez kropki, akapit, a po „Najważniejsze zalety” punkty zaczynające się od „- ”. Taki tekst rozumie
// descriptionBlocks() w src/lib/text.ts. Opis bez śródtytułów zostaje jednym wierszem. Treści nie zmieniamy.

const L = 'a-ząćęłńóśźż', U = 'A-ZĄĆĘŁŃÓŚŹŻ';
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Zamiana całych słów: „w opcj” nie rusza „w opcji”. */
export function fixTypos(text, pairs) {
  let t = String(text);
  for (const [from, to] of pairs) if (t.includes(from)) t = t.replace(new RegExp(`(?<![${L}${U}])${esc(from)}(?![${L}${U}])`, 'gu'), to);
  return t;
}

/** Interpunkcja: odstęp po kropce i przecinku, bez odstępu przed nimi i w nawiasach. */
export function punctuation(text) {
  return String(text).replace(/\s+/g, ' ').trim()
    .replace(new RegExp(`([${L}0-9)])\\.(?=[${U}][${L}])`, 'g'), '$1. ')
    .replace(new RegExp(`([${L}]),(?=[${L}])`, 'g'), '$1, ').replace(/(cm|mm|kg),(?=\d)/g, '$1, ')
    .replace(/\s+([,.;:!?])(?!\d)/g, '$1').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
}

// Wielka litera w środku zdania, która nie zaczyna nowego zdania: nazwy dekorów, szkła i marek, zwroty grzecznościowe.
const NAMES = /^(Mavelie|Evoke|Cremona|Torro|Cotta|Craft|Opera|Organic|Antisol|Swarovski\w*|Dojo|April|Grandson|Dąb|Dębu|Czarny|Liveo|Raniż\w*|Polsc\w*|Tw[oó][ij]\w*|Ci|Cię|Ciebie|Tobie|Was|Wasz\w*|L[Ee][Dd][\w-]*)$/;
// Słowo tuż przed nazwą kolekcji, które należy do zdania („…, witryna VENA VN05 doskonale…”), a nie kończy śródtytułu.
const NOUN = /(?<![a-ząćęłńóśźż])(?:kolekcj\w*|seri\w*|model\w*|komod\w*|szaf\w*|RTV|witryn\w*|kredens\w*|rega[łl]\w*|łó[żz]\w*|ław\w*|st[óo][łl]\w*|półk\w*|biurk\w*|toaletk\w*|bieliźniark\w*|lustr\w*|wieszak\w*|mebl\w*|nocn\w*|wisząc\w*|wysok\w*|nisk\w*|lew\w*|praw\w*|rozkładan\w*|z|i|oraz|że|to|jak|dla)$/i;

/**
 * Śródtytuł na początku zdania albo null. `collections` = nazwy kolekcji z kart; `titled` = opis z tytułem („ALVARO AV02 –
 * elegancja, która porządkuje przestrzeń”): tylko w takich opisach nowe zdanie po śródtytule zaczyna się od nazwy kolekcji.
 */
export function splitHeading(sentence, collections = [], titled = false) {
  const own = new Set(collections.map(c => c.toLowerCase()));
  for (const m of sentence.matchAll(new RegExp(`(?<=[${L}${U}0-9%!?”] )(?=([${U}][${L}${U}-]*)(\\s+[A-Z]{1,3}\\d{1,3})?)`, 'gu'))) {
    const [, word, code] = m, head = sentence.slice(0, m.index).trim(), rest = sentence.slice(m.index);
    if (head.length < 14 || head.length > 110 || rest.length < 25) continue;
    // Śródtytuł może się kończyć nazwą kolekcji („Idealne uzupełnienie kolekcji VENA”), ale nie innym słowem wielkimi literami („RTV”).
    const last = head.split(' ').at(-1);
    if (new RegExp(`[${U}]$`).test(last) && !(titled && own.has(last.toLowerCase()) && /kolekcj\S*$/.test(head.split(' ').at(-2) ?? ''))) continue;
    if (own.has(word.toLowerCase())) {
      if (!titled || !code || NOUN.test(head)) continue;
    } else if (NAMES.test(word) || !/[a-ząćęłńóśźż]/.test(word)) continue; // nazwa albo kod („GT-7”, „B08”)
    return [head, rest];
  }
  return null;
}

const LIST = /^(Najważniejsze zalety|Zalety produktu):\s*/;
const SENTENCE = new RegExp(`(?<=[.!?…])\\s+(?=[${U}„¶]|- [${U}])`, 'u');

/** Opis w wierszach: śródtytuły, akapity i punkty; bez śródtytułów jeden wiersz. */
export function structure(text, collections = []) {
  const lines = [], titled = /^[^.!?]{3,70} – [^.!?]{8,}/.test(String(text));
  let para = [], list = false;
  const flush = () => { if (para.length) lines.push(para.join(' ')); para = []; };
  const item = s => lines.push(`- ${s.replace(/^-\s*/, '').replace(/\.$/, '')}`);
  for (let s of String(text).split(SENTENCE)) {
    if (LIST.test(s)) { flush(); lines.push('Najważniejsze zalety'); list = true; s = s.replace(LIST, ''); if (!s) continue; }
    if (s.startsWith('¶')) { list = false; s = s.slice(1); } // znak z literowki.json: tu kończy się lista zalet
    if (list) { item(s); continue; }
    for (let h; (h = splitHeading(s, collections, titled));) { flush(); lines.push(h[0]); s = h[1]; }
    para.push(s);
  }
  flush();
  return lines.length > 1 ? lines.join('\n') : String(text);
}
