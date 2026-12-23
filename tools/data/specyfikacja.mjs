// Wiersze „Wykonanie i materiały” z pól karty produktu Liveo (używa generate.mjs, testy: specyfikacja.test.mjs).
//
// Karty wypełniało wiele osób, więc to samo jest w nich zapisane na kilka sposobów i w różnych rodzajach gramatycznych
// („PROWADNICE KULKOWA”, „KULKOWA PEŁNY WYSÓW”, „KULKOWA Z PEŁNYM WYSUWEM”; „UCHWYT FREZOWANY”, „FREZOWANY”, „FREZ”).
// Tu sprowadzamy je do jednej, poprawnej formy. Niczego nie dopisujemy: liczby, materiały i barwy są z karty; pomijamy
// tylko powtórzenia i kod zamówieniowy oświetlenia. Wartość, której nie rozpoznajemy, zostaje tak, jak w karcie.

const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
/** „16 mm/22 mm” → „16 mm / 22 mm”, „1418 x 291” → „1418 × 291”, „mdf18” → „MDF 18”, „PVC” → „PCV”. */
export const spacing = s => String(s)
  .replace(/\bmdf\s*(?=\d)/gi, 'MDF ').replace(/\bPVC\b/g, 'PCV')
  .replace(/(\d)\s*[xX]\s*(?=\d)/g, '$1 × ').replace(/\s*\/\s*/g, ' / ').replace(/\s+/g, ' ').trim();
const kg = v => (v ? `obciążenie do ${String(Math.round(v * 10) / 10).replace('.', ',')} kg` : null);
const szt = n => (n ? `${n} szt.` : null);
const plural = (n, one, few, many) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);

/** Prowadnice szuflad. */
export function runners(raw) {
  const s = String(raw).toLowerCase();
  const full = /pełn/.test(s) ? ' z pełnym wysuwem' : '';
  if (/hamulc/.test(s)) return 'prowadnice z hamulcem i samodociągiem';
  if (/kulkow/.test(s)) return `prowadnice kulkowe${full}`;
  if (/rolkow/.test(s)) return `prowadnice rolkowe${full}`;
  if (/teleskop/.test(s)) return `prowadnice teleskopowe${full}`;
  return /^prowadnic/.test(s) ? raw : `prowadnice ${raw}`;
}

export function handle(raw) {
  const s = String(raw).toLowerCase();
  if (/bezuchwyt/.test(s)) return 'bez uchwytów';
  if (/kryszta/.test(s)) return 'gałki z kryształem, chromowane';
  const size = /(\d+)\s*(?:mm)?\s*[x/]\s*(\d+)\s*mm/.exec(s);
  const kind = /frez/.test(s) ? 'frezowane' : /alumini/.test(s) ? 'aluminiowe' : /metal/.test(s) ? 'metalowe' : /plastik/.test(s) ? 'plastikowe' : null;
  if (!kind) return raw;
  return [kind, /jednopunkt/.test(s) && 'jednopunktowe', size && (/x/.test(size[0]) ? `${size[1]} × ${size[2]} mm` : `${size[1]} mm i ${size[2]} mm`)].filter(Boolean).join(', ');
}

export function legs(raw, height) {
  const s = String(raw).toLowerCase();
  const h = height ? `wysokość ${String(height).replace('.', ',').replace(/\s*-\s*/, '–')} cm` : null;
  let base = raw;
  const board = /płyta wiórowa\s*(laminowana)?\s*(\d+)\s*mm/.exec(s);
  if (board) base = `płyta wiórowa ${board[1] ? 'laminowana ' : ''}${board[2]} mm, ślizgacze`;
  else if (/kółk/.test(s)) { const n = /(\d+)\s*kółk/.exec(s)?.[1], stop = /(\d+)\s*x?\s*hamul/.exec(s)?.[1]; base = `${n} ${plural(+n, 'kółko', 'kółka', 'kółek')}${stop ? `, ${stop} z hamulcem` : ''}`; }
  else if (/ślizgacz/.test(s)) base = /plastik/.test(s) ? 'plastikowe ślizgacze' : 'ślizgacze';
  else if (/cokół/.test(s)) base = 'cokół';
  else if (/walec/.test(s)) base = `plastikowe stopki w kształcie walca${/średnica (\d+)/.test(s) ? `, średnica ${/średnica (\d+)/.exec(s)[1]} cm` : ''}`;
  else {
    const kind = /chromowan/.test(s) ? 'drewniane z chromowaną wstawką' : /stopk/.test(s) ? 'plastikowe stopki' : /metal/.test(s) ? 'metalowe' : /plastik/.test(s) ? 'plastikowe' : null;
    if (kind) base = [kind, /bez regulacji/.test(s) ? 'bez regulacji' : /regulow|z regulacj/.test(s) ? 'regulowane' : null].filter(Boolean).join(', ');
  }
  return [base, h].filter(Boolean).join(', ');
}

/** Szkło: rodzaj z karty w jednej kolejności, grubość zawsze w milimetrach („HARTOWANE BEZBARWNE”, 4 → „szkło hartowane bezbarwne 4 mm”). */
export function glass(raw, mm) {
  const s = String(raw).toLowerCase();
  const parts = ['szkło', /hartowan/.test(s) && 'hartowane', /float/.test(s) && 'float', /brąz/.test(s) ? 'antisol brąz' : /grafit/.test(s) ? 'antisol grafit' : /biał/.test(s) ? 'białe' : /bezbar|bezbaw/.test(s) ? 'bezbarwne' : null];
  const t = /([\d,.]+)/.exec(String(mm ?? ''))?.[1];
  return [...parts.filter(Boolean), t && `${t.replace('.', ',')} mm`].filter(Boolean).join(' ');
}

/** Plecy: wykończenie i kolor. Karty mają kolor raz w polu koloru, raz w wykończeniu, a wykończenie w trzech rodzajach. */
export function back(finish, color) {
  const f = String(finish ?? '').toLowerCase(), c = String(color ?? '').toLowerCase();
  const all = `${f} ${c}`;
  const hdf = /hdf\s*([\d,]+)?\s*(mm)?/.exec(f);
  const kinds = [hdf && (hdf[1] ? `HDF ${hdf[1]} mm` : 'HDF'), /l[ai]+k?ierowan/.test(all) && 'lakierowane', /laminat/.test(all) && 'laminat'].filter(Boolean);
  const strip = t => t.replace(/płyta|hdf\s*[\d,]*\s*(mm)?|dekor|l[ai]+k?ierowan\w*|laminat/g, ' ').replace(/^[\s/,]+|[\s/,]+$/g, '').replace(/\s+/g, ' ').trim();
  const col = strip(c) || strip(f);
  return [...kinds, col && `kolor ${col}`].filter(Boolean).join(', ') || null;
}

/** Wyposażenie szafy: „DRĄŻEK NA WIESZAKI 2X”, „1 X DRĄŻEK”, „2 SZT. DRĄZEK NA UBRANIA” → „2 drążki na wieszaki”. */
export function wardrobe(raw) {
  const s = String(raw).toLowerCase();
  const loose = /(\d+)\s*półk\w*\s*luźn/.exec(s);
  const rest = loose ? s.replace(loose[0], ' ') : s;
  const n = Number(/(\d+)/.exec(rest)?.[1] ?? 0);
  if (/dr[ąa][żz]/.test(rest)) {
    const rail = n ? `${n} ${plural(n, 'drążek', 'drążki', 'drążków')} na wieszaki` : 'drążek na wieszaki';
    return loose ? `${rail} i ${loose[1]} ${plural(+loose[1], 'luźna półka', 'luźne półki', 'luźnych półek')}` : rail;
  }
  if (/wieszak/.test(rest) && n) return `${n} ${plural(n, 'wieszak', 'wieszaki', 'wieszaków')}`;
  return raw;
}

/** Oświetlenie: w opcji albo w standardzie, rodzaj i barwa; bez kodu zamówieniowego zestawu. */
export function light(availability, type) {
  const a = String(availability ?? ''), s = String(type ?? '').toLowerCase();
  if (!a) return null;
  const when = /opcj|option/i.test(a) ? 'w opcji' : /standard/i.test(a) ? 'w standardzie' : a;
  const tone = /neutraln/.test(s) ? 'biała neutralna' : /zimn/.test(s) ? 'biała zimna' : /ciepł/.test(s) ? 'biała ciepła' : null;
  const points = /(\d+)\s*(?:pkt|punktow)/.exec(s)?.[1];
  const kind = /płomień/.test(s) ? 'dekoracyjny płomień'
    : /dojo/.test(s) ? `zestaw punktowy Dojo 3D z wyłącznikiem (${points} ${plural(+points, 'punkt', 'punkty', 'punktów')})`
    : /halo/.test(s) ? `zestaw LED Halo (${points} ${plural(+points, 'punkt', 'punkty', 'punktów')})`
    : /cob|ocb/.test(s) ? 'taśma LED COB'
    : /taśma led/.test(s) ? (/punktow/.test(s) ? 'taśma LED i oświetlenie punktowe' : 'taśma LED')
    : /jednopunkt/.test(s) ? 'jednopunktowe' : /punktow/.test(s) ? 'punktowe' : null;
  return [when, kind, tone && `barwa ${tone}`].filter(Boolean).join(', ');
}

/** Stelaż łóżka: materiał i rodzaj z trzech pól karty bez powtórzeń. Bez pola „STELAŻ” sam materiał nic nie mówi. */
export function slats(yes, material, type) {
  if (!String(yes ?? '').trim()) return null;
  if (/^nie$/i.test(yes.trim())) return 'nie należy do zestawu';
  const s = [yes, material, type].filter(Boolean).join(' ').toLowerCase();
  const count = /(\d+)\s*x\s*(\d+)/.exec(s);
  const kind = /drewno/.test(s) ? 'metalowo-drewniany' : /metalow/.test(s) ? 'metalowy' : null;
  const out = [kind, /lamelow/.test(s) && 'lamelowy', count && `${count[1]} × ${count[2]} lamele`].filter(Boolean).join(', ');
  return out || 'tak';
}

const NONE = /^(nie|-|brak|false|true)$/i;
/**
 * Wszystkie wiersze specyfikacji mebla. `tidy` = porządkowanie zapisu z generate.mjs (małe litery, literówki, jednostki),
 * `mirror` = opis lustra z generate.mjs.
 */
export function specRows(m, { tidy, mirror }) {
  const t = v => { if (v == null || v === '' || NONE.test(String(v).trim())) return null; return spacing(tidy(v)); };
  // wykończenie, które tylko powtarza materiał („MDF 18 mm”, „mdf”), pomijamy
  const board = (what, finish, color) => {
    const a = t(what), b = t(finish), c = t(color)?.replace(/^(.+) \/ \1$/, '$1');
    return [a, b && !(a && a.toLowerCase().includes(b.toLowerCase()) && /^mdf$/i.test(b)) ? b : null, c].filter(Boolean);
  };
  const rows = [
    ['Korpus', board(m.body, m.bodyFinish)],
    ['Fronty', board(m.front, m.frontFinish)],
    ['Blat', board(m.top, m.topFinish, m.topColor)],
    ['Blat stołu / ławy', [!m.top && t(m.tableTop)]],
    ['Plecy (część widoczna)', [(t(m.backFinish) || t(m.backColor)) && back(t(m.backFinish), t(m.backColor))]],
    // „wewnętrzne”, bo „Półki” to też rodzaj mebla: po niemiecku „Wandregale” zamiast „Einlegeböden”
    ['Półki wewnętrzne', [szt(m.shelfQty), t(m.shelf), kg(m.shelfLoad)]],
    ['Półki szklane', [szt(m.glassShelfQty), t(m.glassShelf) && glass(t(m.glassShelf), m.glassShelfMm), kg(m.glassShelfLoad)]],
    ['Przeszklenie frontu', [t(m.glassFront) && glass(t(m.glassFront), m.glassFrontMm)]],
    ['Lustro', [m.mirror && !NONE.test(m.mirror) && spacing(tidy(mirror(m.mirror)))]],
    ['Wyposażenie szafy', [t(m.wardrobe) && wardrobe(tidy(m.wardrobe))]],
    ['Szuflady', [szt(m.drawers), t(m.runners) && runners(tidy(m.runners)), t(m.drawerBottom) && `dno: ${t(m.drawerBottom).replace(/^HDF, /, 'HDF ')}`]],
    ['Uchwyty', [t(m.handle) && handle(tidy(m.handle))]],
    ['Nóżki', [t(m.legs) && legs(tidy(m.legs), m.legH)]],
    ['Cokół', [t(m.plinth), t(m.plinthFinish)]],
    ['Oświetlenie LED', [t(m.light) && light(m.light, m.lightType && tidy(m.lightType))]],
    ['Rama łóżka', [t(m.bedFrame)]],
    ['Pojemnik na pościel', [t(m.bedStorage)]],
    ['Stelaż', [slats(m.slats, m.slatsMaterial, m.slatsType)]],
    ['Rozkładany', [t(m.extendable)]],
    // „TAK” w kolumnie mechanizmu powtarza tylko wiersz „Rozkładany”
    ['Mechanizm rozkładania', [t(m.tableRunner) && !/^tak$/i.test(m.tableRunner) && runners(tidy(m.tableRunner))]],
  ];
  return rows.map(([label, vals]) => ({ label, value: cap([...new Set(vals.filter(Boolean))].join(', ')) })).filter(r => r.value);
}
