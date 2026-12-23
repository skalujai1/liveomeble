// Okno katalogu Liveo (natywny <dialog>, showModal): kolekcje od A do Z → meble kolekcji według rodzaju
// („od szaf do kredensów”) z kolorami, wyszukiwarka, „Cała kolekcja” do pomieszczenia i tacka z wyborem.
// Bez kodu konkretnej strony: strona podaje dane (leniwie), bieżący wybór, limity, pomieszczenie i co zrobić po
// zapisaniu. Dziś używa go generator aranżacji (/generator/, scripts/generator.ts); tak samo może go użyć doradca.
// Wygląd: styles/catalog-picker.css (klasy cat-*). Dane: /data/katalog-okna.json (src/pages/data/katalog-okna.json.ts).
// Szukanie rozumie to samo co wyszukiwarka w nagłówku (lib/search-words.ts).
import { findWords, hay, norm, wordsOf } from '../lib/search-words';

export type CatalogVariant = { label: string; hex: string[]; img: string; w: number; h: number; big: string };
export type CatalogProduct = {
  id: string; c: string; code: string; name: string; kind: string; type: string; rooms: string[];
  dims: string; size: string; info?: string; url: string | null; v: CatalogVariant[];
  /** Słowa do szukania spoza karty: cechy („z lustrem”), domowe nazwy („stolik kawowy”), pomieszczenia. */
  k?: string;
};
export type CatalogCollection = {
  slug: string; name: string; count: number; isNew: boolean; finishes: { l: string; hex: string[] }[];
  cover: { i: string; w: number; h: number; s: number }[]; banner: string | null; url: string | null;
  /** Szerszy rząd mebli do nagłówka kolekcji bez zdjęcia aranżacji. */
  line?: { i: string; w: number; h: number; s: number }[];
};
export type CatalogData = { types: { id: string; name: string; plural: string }[]; collections: CatalogCollection[]; products: CatalogProduct[] };

/** Wybrany mebel: komplet danych do kafla, zapytania i opisu posta (bez ponownego wczytywania katalogu). */
export type PickItem = {
  id: string; c: string; cn: string; curl: string | null;
  code: string; name: string; kind: string; type: string; tp: string;
  dims: string; size: string; color: string; hex: string[];
  img: string; w: number; h: number; big: string; url: string | null;
};
export type PickMode = 'manual' | 'collection';

export type PickerOptions = {
  /** Dane katalogu (wywoływane przy otwarciu; strona trzyma pamięć podręczną). */
  load: () => Promise<CatalogData>;
  selected?: PickItem[];
  mode?: PickMode;
  /** Limit mebli wybieranych ręcznie (domyślnie 4) i z przycisku „Cała kolekcja” (domyślnie 6). */
  max?: number;
  maxSet?: number;
  /** Ile mebli wybiera sam przycisk „Cała kolekcja” (domyślnie maxSet); resztę do maxSet można dobrać ręcznie. */
  setSize?: number;
  /** Pomieszczenie dla „Cała kolekcja” (wartość jak w katalogu: salon, sypialnia, mlodziezowy…). */
  room?: { value: string; label: string } | null;
  roomPriority?: Record<string, string[]>;
  title?: string;
  kicker?: string;
  /** Napisy przycisków tacki; saveAndGo: null = bez drugiego przycisku. */
  labels?: { save?: string; saveAndGo?: string | null };
  /** Wymiana jednego mebla (max 1): wybranie innego mebla zastępuje wybrany zamiast blokować przycisk (doradca: „Zastąp mebel”). */
  swap?: boolean;
  /** Element, który otworzył okno (fokus wraca na niego po zamknięciu). */
  opener?: HTMLElement | null;
  onSave: (items: PickItem[], info: { mode: PickMode; go: boolean }) => void;
  /** Gdzie ma wrócić fokus po zamknięciu (wywoływane po onSave; domyślnie opener, jeśli jest jeszcze na stronie). */
  returnFocus?: (saved: boolean) => HTMLElement | SVGElement | null | undefined;
  onClose?: (saved: boolean) => void;
};

/** „Cała kolekcja”: rodzaje mebli w kolejności ważności dla pomieszczenia (po jednym meblu z rodzaju, do 6). */
export const WHOLE_SET_PRIORITY: Record<string, string[]> = {
  salon: ['rtv', 'witryna', 'komoda', 'regal', 'lawa', 'polka', 'szafka', 'kredens'],
  jadalnia: ['stol', 'witryna', 'kredens', 'komoda', 'regal', 'polka'],
  sypialnia: ['lozko', 'szafa', 'szafka_nocna', 'komoda', 'toaletka', 'lustro'],
  przedpokoj: ['szafa', 'szafka_na_buty', 'wieszak', 'lustro', 'komoda', 'szafka'],
  biuro: ['biurko', 'regal', 'szafka', 'polka', 'komoda'],
  mlodziezowy: ['lozko', 'biurko', 'szafa', 'regal', 'polka', 'szafka_nocna'],
  kuchnia: ['kuchnia', 'stol', 'kredens', 'witryna', 'polka'],
};

// ----- tekst ---------------------------------------------------------------------------------------------------------
const plural = (n: number, one: string, few: string, many: string) => {
  if (n === 1) return one;
  const d = n % 10, t = n % 100;
  return d >= 2 && d <= 4 && !(t >= 12 && t <= 14) ? few : many;
};
/** 1 mebel, 2 meble, 5 mebli, 12 mebli, 22 meble */
export const pieces = (n: number) => `${n} ${plural(n, 'mebel', 'meble', 'mebli')}`;
const colours = (n: number) => `${n} ${plural(n, 'kolor', 'kolory', 'kolorów')}`;
const collectionsN = (n: number) => `${n} ${plural(n, 'kolekcja', 'kolekcje', 'kolekcji')}`;
const compact = (s: string) => norm(s).replace(/ /g, '');
const initial = (name: string) => name.charAt(0).toLocaleUpperCase('pl');
/** „Dąb cremona torro / antracyt mat”, „Dąb cremona torro / biały mat” → „antracyt mat”, „biały mat” (wspólny korpus
 *  widać na kółku koloru); etykieta bez wspólnego początku zostaje cała. */
function shortLabels(labels: string[]) {
  const out = new Map<string, string>();
  const heads = new Map<string, number>();
  for (const l of labels) { const i = l.indexOf(' / '); if (i > 0) heads.set(l.slice(0, i), (heads.get(l.slice(0, i)) ?? 0) + 1); }
  for (const l of labels) {
    const i = l.indexOf(' / ');
    const tail = i > 0 && (heads.get(l.slice(0, i)) ?? 0) > 1 ? l.slice(i + 3) : l;
    out.set(l, tail.charAt(0).toLocaleUpperCase('pl') + tail.slice(1));
  }
  return out;
}

// ----- DOM -----------------------------------------------------------------------------------------------------------
type Kid = Node | string | number | null | undefined | false | Kid[];
function h(tag: string, attrs?: Record<string, unknown> | null, ...kids: Kid[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  const add = (kid: Kid) => {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) kid.forEach(add);
    else el.append(kid instanceof Node ? kid : String(kid));
  };
  kids.forEach(add);
  return el;
}
const icon = (paths: string, cls = 'cat-ico') => {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths}</svg>`;
  return t.content.firstElementChild as SVGElement;
};
const I = {
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  check: '<path d="M5 12.5 10 17 19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  set: '<rect x="3.5" y="9" width="7" height="11"/><rect x="13.5" y="13" width="7" height="7"/><path d="M13.5 4.5h7M17 1v7"/>',
};
/** Kółko koloru: jedna płyta albo dwie (korpus / front) jako połówki. */
/** Kropka koloru: [front, korpus] albo [front, dekor nóżek i blatu, '74%'] (pages/data/katalog-okna.json.ts). */
export const dotStyle = (hex: string[]) => `--c1:${hex[0] ?? '#d6cfc5'};--c2:${hex[1] ?? hex[0] ?? '#d6cfc5'}${hex[2] ? `;--cut:${hex[2]}` : ''}`;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let openNow = false;

/** Otwiera katalog. Krzyżyk (na dotyku także „Wstecz”) zapisuje zmieniony wybór jak „Zapisz wybór”, Esc na klawiaturze go porzuca.
 *  Wymiana jednego mebla (swap) działa tylko z przycisku. */
export function openCatalogPicker(opts: PickerOptions): void {
  if (openNow) return;
  openNow = true;
  const max = opts.max ?? 4;
  const maxSet = opts.maxSet ?? 6;
  const setSize = Math.min(opts.setSize ?? maxSet, maxSet);
  const room = opts.room ?? { value: 'salon', label: 'Salon' };
  const priority = opts.roomPriority ?? WHOLE_SET_PRIORITY;
  const labels = { save: 'Zapisz wybór', saveAndGo: 'Zapisz i generuj' as string | null, ...opts.labels };
  const opener = opts.opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  let draft: PickItem[] = (opts.selected ?? []).map(x => ({ ...x }));
  let mode: PickMode = opts.mode ?? (draft.length > max ? 'collection' : 'manual');
  let undo: { draft: PickItem[]; mode: PickMode } | null = null; // wybór sprzed „Cała kolekcja”, do następnej zmiany mebli
  const touch = matchMedia('(pointer: coarse)').matches;
  const key = () => JSON.stringify(draft.map(x => [x.id, x.color]));
  const start = key();
  const keep = () => { if (!opts.swap && key() !== start) saved = { go: false }; };
  let data: CatalogData | null = null;
  type View = { kind: 'collections' } | { kind: 'collection'; slug: string } | { kind: 'search' };
  let view: View = { kind: 'collections' };
  let before: View = view; // widok sprzed wyszukiwania
  let finish: string | null = null; // kolor wybrany w widoku kolekcji
  let gridScroll = 0;
  let saved: { go: boolean } | null = null;
  const chosen = new Map<string, number>(); // mebel → wariant pokazany na karcie
  const hinted = new Map<string, number>(); // to samo z wpisanego koloru („biała komoda”), tylko w wynikach wyszukiwania
  let index: { p: CatalogProduct; n: string; s: string; w: number }[] = [];
  const limit = () => (mode === 'collection' ? maxSet : max);
  const limitMsg = () => `Najwyżej ${pieces(limit())} w kadrze. Usuń jeden, żeby dodać inny.`;
  const swapping = () => !!opts.swap && limit() === 1;

  // ----- szkielet okna ---------------------------------------------------------------------------------------------
  const live = h('p', { class: 'visually-hidden', role: 'status' });
  let liveT = 0;
  const say = (msg: string) => { clearTimeout(liveT); live.textContent = ''; liveT = window.setTimeout(() => { live.textContent = msg; }, 60); };

  // pełna podpowiedź nie mieści się w polu na telefonie
  const wide = matchMedia('(min-width: 37.5rem)').matches;
  const search = h('input', {
    class: 'cat-search__input', type: 'search', placeholder: wide ? 'Szukaj kolekcji albo mebla, np. DANTE, DT01, witryna' : 'Szukaj: DANTE, DT01, witryna',
    'aria-label': 'Szukaj kolekcji albo mebla', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search',
  }) as HTMLInputElement;
  const searchClear = h('button', {
    class: 'cat-search__clear', type: 'button', 'aria-label': 'Wyczyść wyszukiwanie', title: 'Wyczyść', hidden: true,
    onclick: () => { search.value = ''; runSearch(); search.focus(); },
  }, icon(I.x));
  const body = h('div', { class: 'cat__body' });
  const trayList = h('ul', { class: 'cat-tray__list', 'aria-label': 'Wybrane meble' });
  const trayCount = h('b', { class: 'cat-tray__count' });
  const trayNote = h('p', { class: 'cat-tray__note' });
  const clearBtn = h('button', { class: 'cat-link cat-tray__clear', type: 'button', onclick: () => { draft = []; mode = 'manual'; undo = null; say('Wybór wyczyszczony.'); sync(); } }, 'Wyczyść');
  const undoBtn = h('button', { class: 'cat-link', type: 'button', onclick: undoWhole }, 'Cofnij');
  const saveBtn = h('button', { class: 'cat-btn cat-btn--line', type: 'button', onclick: () => finishWith(false) }, labels.save) as HTMLButtonElement;
  const goBtn = labels.saveAndGo ? h('button', { class: 'cat-btn cat-btn--dark', type: 'button', onclick: () => finishWith(true) }, labels.saveAndGo, icon('<path d="M5 12h13M13 6l6 6-6 6"/>')) as HTMLButtonElement : null;

  const dlg = h('dialog', { class: 'cat', 'aria-labelledby': 'cat-title' }) as HTMLDialogElement;
  dlg.append(h('div', { class: 'cat__sheet' },
    h('header', { class: 'cat__head' },
      h('div', { class: 'cat__brand' },
        h('p', { class: 'cat__kicker' }, opts.kicker ?? 'Kolekcje od A do Z'),
        h('h2', { class: 'cat__title', id: 'cat-title' }, opts.title ?? 'Katalog Liveo')),
      h('div', { class: 'cat-search' }, icon(I.search, 'cat-ico cat-search__ico'), search, searchClear),
      h('button', { class: 'cat__close', type: 'button', 'aria-label': 'Zamknij katalog', title: 'Zamknij', onclick: () => { keep(); dlg.close(); } }, icon(I.x))),
    body,
    h('footer', { class: 'cat-tray' },
      h('div', { class: 'cat-tray__sel' },
        h('p', { class: 'cat-tray__label' }, h('span', null, 'Wybrane meble'), trayCount, clearBtn),
        trayList,
        trayNote),
      h('div', { class: 'cat-tray__actions' }, saveBtn, goBtn)),
    live));

  function finishWith(go: boolean) {
    if ((go || opts.swap) && !draft.length) return;
    saved = { go };
    dlg.close();
  }
  dlg.addEventListener('cancel', () => { if (touch) keep(); });
  dlg.addEventListener('close', () => {
    clearTimeout(liveT);
    clearTimeout(searchT);
    dlg.remove();
    openNow = false;
    document.documentElement.classList.remove('cat-open');
    if (saved) opts.onSave(draft.map(x => ({ ...x })), { mode: draft.length ? mode : 'manual', go: saved.go });
    const target = opts.returnFocus?.(!!saved) ?? (opener?.isConnected ? opener : null);
    target?.focus({ preventScroll: false });
    opts.onClose?.(!!saved);
  });
  // Tab z ostatniego elementu wraca na pierwszy (i odwrotnie): fokus nie ucieka do paska przeglądarki
  dlg.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const all = [...dlg.querySelectorAll<HTMLElement>('button, input, a[href], textarea, select, [tabindex]:not([tabindex="-1"])')]
      .filter(el => !(el as HTMLButtonElement).disabled && !el.hidden && el.getClientRects().length > 0);
    if (!all.length) return;
    const first = all[0], last = all[all.length - 1];
    const at = document.activeElement;
    if (!e.shiftKey && (at === last || !dlg.contains(at))) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && (at === first || !dlg.contains(at))) { e.preventDefault(); last.focus(); }
  });
  // Esc w polu wyszukiwania z tekstem czyści pole zamiast zamykać okno
  search.addEventListener('keydown', e => {
    if (e.key === 'Escape' && search.value) { e.preventDefault(); e.stopPropagation(); search.value = ''; runSearch(); }
  });
  let searchT = 0;
  search.addEventListener('input', () => { searchClear.hidden = !search.value; clearTimeout(searchT); searchT = window.setTimeout(runSearch, 140); });

  document.body.append(dlg);
  document.documentElement.classList.add('cat-open');
  dlg.showModal();
  // na komputerze od razu pole wyszukiwania; na telefonie bez klawiatury na pół ekranu
  if (matchMedia('(min-width: 48rem) and (pointer: fine)').matches) search.focus();
  else (dlg.querySelector('.cat__close') as HTMLElement).focus({ focusVisible: touch ? false : undefined } as FocusOptions); // Safari po dotknięciu rysowało ramkę

  renderTray();
  loadData();
  function loadData() {
    skeleton();
    opts.load().then(d => {
      data = d;
      index = d.products.map(p => {
        const c = coll(p.c), t = type(p.type);
        return { p, n: p.name, s: hay([p.name, p.code, t?.name, t?.plural, c?.name, ...p.v.map(v => v.label), p.k].filter(Boolean).join(' ')), w: parseFloat(p.size.replace(',', '.')) || 0 };
      });
      // karty pokazują kolor wybranego mebla
      for (const it of draft) {
        const p = product(it.id);
        const i = p ? p.v.findIndex(v => v.label === it.color) : -1;
        if (i >= 0) chosen.set(it.id, i);
      }
      if (search.value.trim()) runSearch(); else render();
    }).catch(() => {
      if (!dlg.open) return;
      body.replaceChildren(h('div', { class: 'cat-fail', role: 'alert' },
        h('p', { class: 'cat-fail__title' }, 'Nie udało się wczytać katalogu.'),
        h('p', null, 'Sprawdź połączenie z internetem i spróbuj ponownie.'),
        h('button', { class: 'cat-btn cat-btn--line', type: 'button', onclick: loadData }, 'Spróbuj ponownie')));
    });
  }

  // ----- dane ------------------------------------------------------------------------------------------------------
  const coll = (slug: string) => data?.collections.find(c => c.slug === slug);
  const type = (id: string) => data?.types.find(t => t.id === id);
  const product = (id: string) => data?.products.find(p => p.id === id);
  const picked = (id: string) => draft.find(x => x.id === id);
  function variantOf(p: CatalogProduct) {
    const it = picked(p.id);
    if (it) { const i = p.v.findIndex(v => v.label === it.color); if (i >= 0) return i; }
    return hinted.get(p.id) ?? chosen.get(p.id) ?? 0;
  }
  function snap(p: CatalogProduct, vi: number): PickItem {
    const c = coll(p.c), v = p.v[vi] ?? p.v[0];
    return {
      id: p.id, c: p.c, cn: c?.name ?? p.c.toUpperCase(), curl: c?.url ?? null,
      code: p.code, name: p.name, kind: p.kind, type: p.type, tp: type(p.type)?.plural ?? p.kind,
      dims: p.dims, size: p.size, color: v.label, hex: v.hex, img: v.img, w: v.w, h: v.h, big: v.big, url: p.url,
    };
  }

  // ----- widoki ----------------------------------------------------------------------------------------------------
  function skeleton() {
    body.replaceChildren(h('div', { class: 'cat-view', 'aria-busy': 'true' },
      h('div', { class: 'cat-intro' }, h('p', { class: 'cat-intro__title cat-skel cat-skel--text' }, 'Kolekcje')),
      h('ul', { class: 'cat-colls', 'aria-label': 'Wczytywanie katalogu' },
        Array.from({ length: 8 }, () => h('li', { class: 'cat-coll' }, h('span', { class: 'cat-cover cat-skel' }), h('span', { class: 'cat-skel cat-skel--line' }))))));
  }

  function render(focusTitle = false) {
    if (!data) return;
    const v = view;
    hinted.clear();
    let el: HTMLElement;
    if (v.kind === 'collection') el = renderCollection(coll(v.slug)!);
    else if (v.kind === 'search') el = renderSearch(search.value.trim());
    else el = renderCollections();
    body.replaceChildren(el);
    if (focusTitle) body.querySelector<HTMLElement>('[data-view-title]')?.focus({ preventScroll: true });
  }

  function cover(c: CatalogCollection, cls = 'cat-cover', items = c.cover) {
    return h('span', { class: cls, 'aria-hidden': 'true' },
      h('span', { class: 'cat-cover__row' }, items.map(k =>
        h('img', { src: k.i, width: k.w, height: k.h, alt: '', loading: 'lazy', decoding: 'async', style: `--s:${k.s}%` }))));
  }
  function collTile(c: CatalogCollection) {
    const n = draft.filter(x => x.c === c.slug).length;
    return h('li', { class: 'cat-coll', 'data-letter': initial(c.name), 'data-coll': c.slug },
      h('button', { class: 'cat-coll__btn', type: 'button', onclick: () => openCollection(c.slug) },
        cover(c),
        c.isNew ? h('span', { class: 'cat-badge' }, 'Nowość') : null,
        h('span', { class: 'cat-coll__text' },
          h('span', { class: 'cat-coll__name' }, c.name),
          h('span', { class: 'cat-coll__meta' }, `${pieces(c.count)} · ${colours(c.finishes.length)}`)),
        h('span', { class: 'cat-coll__picked', hidden: !n }, n ? `W wyborze: ${n}` : '')));
  }

  function renderCollections() {
    const list = data!.collections;
    const letters = [...new Set(list.map(c => initial(c.name)))];
    const grid = h('ul', { class: 'cat-colls' }, list.map(collTile));
    const jump = (l: string) => {
      const target = grid.querySelector<HTMLElement>(`[data-letter="${l}"]`);
      if (!target) return;
      target.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
      target.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    };
    const el = h('div', { class: 'cat-view cat-view--grid' },
      h('div', { class: 'cat-intro' },
        h('h3', { class: 'cat-intro__title', tabindex: '-1', 'data-view-title': '' }, 'Kolekcje'),
        h('p', { class: 'cat-intro__meta' }, `${collectionsN(list.length)} od A do Z. Najpierw kolekcja, potem meble.`)),
      h('nav', { class: 'cat-az', 'aria-label': 'Kolekcje według pierwszej litery' },
        letters.map(l => h('button', { class: 'cat-az__btn', type: 'button', 'aria-label': `Kolekcje na literę ${l}`, onclick: () => jump(l) }, l))),
      grid);
    return el;
  }

  function openCollection(slug: string) {
    if (view.kind === 'collections') gridScroll = body.scrollTop;
    if (search.value) { search.value = ''; searchClear.hidden = true; }
    view = { kind: 'collection', slug };
    finish = null;
    render(true);
    body.scrollTop = 0;
    const c = coll(slug);
    if (c) say(`Kolekcja ${c.name}: ${pieces(c.count)}.`);
  }
  function backToCollections() {
    view = { kind: 'collections' };
    render();
    body.scrollTop = gridScroll;
    const slugWas = (before.kind === 'collection' && before.slug) || '';
    const tile = body.querySelector<HTMLElement>(`[data-coll="${slugWas}"] button`) ?? body.querySelector<HTMLElement>('[data-view-title]');
    tile?.focus({ preventScroll: true });
  }

  function renderCollection(c: CatalogCollection) {
    before = { kind: 'collection', slug: c.slug };
    const list = data!.products.filter(p => p.c === c.slug);
    const order = data!.types.map(t => t.id);
    const groups = [
      ...data!.types.map(t => ({ id: t.id, title: t.plural, items: list.filter(p => p.type === t.id) })),
      // rodzaj spoza listy (nowy w danych): na końcu, pod własną nazwą
      ...[...new Set(list.filter(p => !order.includes(p.type)).map(p => p.type))].map(id => ({ id, title: list.find(p => p.type === id)!.kind, items: list.filter(p => p.type === id) })),
    ].filter(g => g.items.length);
    const meta = `${pieces(c.count)} · ${colours(c.finishes.length)}`;
    // „Cała kolekcja”: na komputerze w przyklejonym pasku (pod ręką przy przewijaniu), na telefonie pod nagłówkiem
    const whole = (where: string) => h('button', { class: `cat-whole cat-whole--${where}`, type: 'button', onclick: () => wholeCollection(c) },
      icon(I.set), h('span', null, 'Cała kolekcja do pomieszczenia: ', h('b', null, room.label)));
    const title = h('h3', { class: 'cat-hero__name', tabindex: '-1', 'data-view-title': '' }, c.name);
    const hero = c.banner
      ? h('div', { class: 'cat-hero' },
          h('img', { class: 'cat-hero__img', src: c.banner, alt: '', width: 1280, height: 768, loading: 'lazy', decoding: 'async' }),
          h('div', { class: 'cat-hero__text' }, h('p', { class: 'cat-kicker' }, 'Kolekcja'), title, h('p', { class: 'cat-hero__meta' }, meta)))
      : h('div', { class: 'cat-hero cat-hero--plain' },
          h('div', { class: 'cat-hero__text' },
            h('p', { class: 'cat-kicker' }, c.isNew ? 'Nowa kolekcja' : 'Kolekcja'), title, h('p', { class: 'cat-hero__meta' }, meta)),
          cover(c, 'cat-cover cat-cover--hero', c.line ?? c.cover));
    const short = shortLabels(c.finishes.map(f => f.l));
    const finishes = c.finishes.length > 1
      ? h('div', { class: 'cat-finishes', role: 'group', 'aria-label': 'Kolor mebli w kolekcji' },
          h('span', { class: 'cat-label', 'aria-hidden': 'true' }, 'Kolor'),
          c.finishes.map(f => h('button', {
            class: 'cat-finish', type: 'button', 'aria-pressed': String(finish === f.l), 'data-finish': f.l,
            'aria-label': f.l, title: f.l, onclick: () => setFinish(c, f.l),
          }, h('i', { class: 'cat-swatch', style: dotStyle(f.hex), 'aria-hidden': 'true' }), short.get(f.l) ?? f.l)))
      : h('p', { class: 'cat-finishes cat-finishes--one' },
          h('span', { class: 'cat-label' }, 'Kolor'),
          h('span', { class: 'cat-finish cat-finish--static' }, h('i', { class: 'cat-swatch', style: dotStyle(c.finishes[0]?.hex ?? []), 'aria-hidden': 'true' }), c.finishes[0]?.l ?? ''));
    return h('div', { class: 'cat-view cat-view--coll' },
      h('div', { class: 'cat-sub' },
        h('nav', { class: 'cat-crumbs', 'aria-label': 'Ścieżka w katalogu' },
          h('button', { class: 'cat-crumbs__back', type: 'button', onclick: backToCollections }, icon(I.back), 'Kolekcje'),
          h('span', { class: 'cat-crumbs__sep', 'aria-hidden': 'true' }, '/'),
          h('span', { class: 'cat-crumbs__here', 'aria-current': 'page' }, c.name)),
        opts.swap ? null : whole('bar')),
      hero,
      h('div', { class: 'cat-tools' }, finishes, opts.swap ? null : whole('tools')),
      groups.map(g => h('section', { class: 'cat-sec', 'aria-label': `${g.title}: ${pieces(g.items.length)}` },
        h('h4', { class: 'cat-sec__title' }, g.title, ' ', h('span', { class: 'cat-sec__n' }, `· ${g.items.length}`)),
        h('ul', { class: 'cat-grid' }, g.items.map(p => card(p))))));
  }

  function setFinish(c: CatalogCollection, label: string) {
    finish = finish === label ? null : label;
    if (finish) {
      for (const p of data!.products.filter(x => x.c === c.slug)) {
        const i = p.v.findIndex(v => v.label === finish);
        if (i < 0) continue;
        chosen.set(p.id, i);
        const k = draft.findIndex(x => x.id === p.id);
        if (k >= 0) draft[k] = snap(p, i); // wybrany mebel zmienia kolor razem z kartą
      }
      say(`Kolor: ${finish}.`);
    }
    body.querySelectorAll<HTMLElement>('.cat-finish[data-finish]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.finish === finish)));
    sync();
  }

  function wholeCollection(c: CatalogCollection) {
    const list = data!.products.filter(p => p.c === c.slug);
    const prio = priority[room.value] ?? priority.salon ?? [];
    const rank = (p: CatalogProduct) => (p.rooms.includes(room.value) ? 0 : 2) + (finish && p.v.some(v => v.label === finish) ? 0 : 1);
    const picks: CatalogProduct[] = [];
    for (const t of prio) {
      if (picks.length >= setSize) break;
      const cands = list.filter(p => p.type === t).map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i);
      if (cands.length) picks.push(cands[0].p);
    }
    // za mało mebli tego pomieszczenia: dobieramy z kolekcji w kolejności katalogu
    for (const t of data!.types.map(x => x.id)) {
      if (picks.length >= 2) break;
      const p = list.find(x => x.type === t && !picks.includes(x));
      if (p) picks.push(p);
    }
    if (!picks.length) return;
    // jeden kolor dla całego kompletu: wybrany w kolekcji albo ten, który ma najwięcej wybranych mebli
    const counts = new Map<string, number>();
    for (const p of picks) for (const v of p.v) counts.set(v.label, (counts.get(v.label) ?? 0) + 1);
    const label = finish ?? [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    undo ??= draft.length ? { draft, mode } : null;
    draft = picks.map(p => {
      const i = Math.max(0, p.v.findIndex(v => v.label === label));
      chosen.set(p.id, i);
      return snap(p, i);
    });
    mode = 'collection';
    say(undo ? `Kolekcja ${c.name} zastąpiła poprzedni wybór. Wybrane meble: ${draft.length}.` : `Kolekcja ${c.name}, pomieszczenie: ${room.label}. Wybrane meble: ${draft.length}.`);
    sync();
  }
  function undoWhole() {
    if (!undo) return;
    ({ draft, mode } = undo);
    undo = null;
    say(`Przywrócono poprzedni wybór. Wybrane meble: ${draft.length}.`);
    sync();
    body.querySelector<HTMLElement>('[data-view-title]')?.focus({ preventScroll: true }); // przycisk właśnie zniknął
  }

  function card(p: CatalogProduct, withCollection = false) {
    const vi = variantOf(p);
    const v = p.v[vi] ?? p.v[0];
    const on = !!picked(p.id);
    const c = coll(p.c);
    const dots = p.v.length > 1
      ? h('div', { class: 'cat-dots', role: 'group', 'aria-label': `Kolory: ${p.name}` },
          p.v.map((x, i) => h('button', {
            class: 'cat-dot', type: 'button', 'aria-pressed': String(i === vi), 'aria-label': x.label, title: x.label, 'data-vi': i,
            onclick: () => pickVariant(p, i),
          }, h('i', { style: dotStyle(x.hex) }))))
      : h('div', { class: 'cat-dots' }, h('span', { class: 'cat-dot cat-dot--static', title: v.label }, h('i', { style: dotStyle(v.hex) })));
    return h('li', { class: `cat-card${on ? ' is-picked' : ''}`, 'data-id': p.id },
      h('div', { class: 'cat-card__media' },
        h('img', { class: 'cat-card__img', src: v.img, width: v.w, height: v.h, alt: '', loading: 'lazy', decoding: 'async' }),
        h('span', { class: 'cat-card__check', 'aria-hidden': 'true' }, icon(I.check))),
      h('div', { class: 'cat-card__body' },
        h('p', { class: 'cat-card__code' }, withCollection && c && !p.code.startsWith(c.name) ? `${c.name} · ${p.code}` : p.code),
        h('p', { class: 'cat-card__name' }, p.kind),
        h('p', { class: 'cat-card__size' }, p.size || p.info || 'Wymiary wkrótce'),
        dots,
        h('p', { class: 'cat-card__color' }, v.label),
        h('button', { class: 'cat-add', type: 'button', 'aria-pressed': String(on), onclick: () => toggle(p) },
          icon(on ? I.check : I.plus), h('span', { class: 'cat-add__text' }, on ? 'Wybrane' : 'Dodaj'),
          h('span', { class: 'visually-hidden' }, `: ${p.name}`))));
  }

  /** Karta po zmianie koloru albo wyboru: bez przebudowy (fokus zostaje na klikniętym kółku). */
  function paintCard(el: HTMLElement, p: CatalogProduct) {
    const vi = variantOf(p);
    const v = p.v[vi] ?? p.v[0];
    const on = !!picked(p.id);
    const full = draft.length >= limit();
    el.classList.toggle('is-picked', on);
    const img = el.querySelector<HTMLImageElement>('.cat-card__img')!;
    if (img.getAttribute('src') !== v.img) {
      img.setAttribute('width', String(v.w));
      img.setAttribute('height', String(v.h));
      img.src = v.img;
    }
    el.querySelectorAll<HTMLElement>('.cat-dot[data-vi]').forEach(d => d.setAttribute('aria-pressed', String(Number(d.dataset.vi) === vi)));
    el.querySelector('.cat-card__color')!.textContent = v.label;
    const add = el.querySelector<HTMLButtonElement>('.cat-add')!;
    add.setAttribute('aria-pressed', String(on));
    add.disabled = !on && full && !swapping();
    add.title = !on && full && !swapping() ? limitMsg() : '';
    add.querySelector('svg')!.replaceWith(icon(on ? I.check : I.plus));
    add.querySelector('.cat-add__text')!.textContent = on ? 'Wybrane' : 'Dodaj';
  }

  function pickVariant(p: CatalogProduct, i: number) {
    chosen.set(p.id, i);
    hinted.delete(p.id);
    const k = draft.findIndex(x => x.id === p.id);
    if (k >= 0) draft[k] = snap(p, i);
    sync();
  }

  function toggle(p: CatalogProduct) {
    const k = draft.findIndex(x => x.id === p.id);
    if (k >= 0) {
      draft.splice(k, 1);
      if (!draft.length) mode = 'manual';
      say(`Usunięto: ${p.name}. Wybrane meble: ${draft.length} z ${limit()}.`);
    } else if (draft.length >= limit() && swapping()) {
      draft = [snap(p, variantOf(p))];
      say(`Wybrano: ${p.name}.`);
    } else if (draft.length >= limit()) {
      say(limitMsg());
      return;
    } else {
      draft.push(snap(p, variantOf(p)));
      say(`Dodano: ${p.name}. Wybrane meble: ${draft.length} z ${limit()}.`);
    }
    undo = null;
    sync();
  }

  function renderSearch(q: string) {
    const qc = wordsOf(q).join('');
    const { hits: found, score } = findWords(q, index);
    // nazwa i symbol wpisane jednym ciągiem („fly01” dla FLY 01); same znaki („?”) nie znajdują nic
    const hits = (!qc ? [] : found.length || qc.length < 3 ? found : index.filter(x => compact(x.n).includes(qc))).map(x => x.p);
    for (const p of hits) {
      const n = p.v.map(v => score(hay(v.label))), i = n.indexOf(Math.max(...n));
      if (n[i] > n[chosen.get(p.id) ?? 0]) hinted.set(p.id, i);
    }
    const colls = data!.collections.filter(c => qc && compact(c.name).includes(qc));
    const groups = data!.collections.map(c => ({ c, items: hits.filter(p => p.c === c.slug) })).filter(g => g.items.length);
    const typeRank = new Map(data!.types.map((t, i) => [t.id, i]));
    // „lustro”: najpierw lustra, dopiero potem szafy z lustrem
    const asked = (p: CatalogProduct) => score(hay(`${type(p.type)?.name} ${type(p.type)?.plural}`));
    for (const g of groups) g.items.sort((a, b) => asked(b) - asked(a) || (typeRank.get(a.type) ?? 99) - (typeRank.get(b.type) ?? 99));
    groups.sort((a, b) => asked(b.items[0]) - asked(a.items[0]));
    const summary = hits.length
      ? `${pieces(hits.length)} w ${groups.length} ${groups.length === 1 ? 'kolekcji' : 'kolekcjach'}`
      : `Brak wyników dla „${q}”. Wpisz nazwę kolekcji, symbol (np. DT01) albo rodzaj mebla.`;
    return h('div', { class: 'cat-view cat-view--search' },
      h('div', { class: 'cat-intro' },
        h('h3', { class: 'cat-intro__title', tabindex: '-1', 'data-view-title': '' }, 'Wyniki wyszukiwania'),
        h('p', { class: 'cat-intro__meta' }, summary)),
      colls.length ? h('ul', { class: 'cat-colls cat-colls--found', 'aria-label': 'Kolekcje' }, colls.map(collTile)) : null,
      groups.map(g => h('section', { class: 'cat-sec', 'aria-label': `${g.c.name}: ${pieces(g.items.length)}` },
        h('div', { class: 'cat-sec__head' },
          h('h4', { class: 'cat-sec__title cat-sec__title--coll' }, g.c.name, ' ', h('span', { class: 'cat-sec__n' }, `· ${pieces(g.items.length)}`)),
          h('button', { class: 'cat-link', type: 'button', onclick: () => openCollection(g.c.slug) }, 'Otwórz kolekcję')),
        h('ul', { class: 'cat-grid' }, g.items.map(p => card(p, true))))));
  }
  function runSearch() {
    searchClear.hidden = !search.value;
    if (!data) return;
    const q = search.value.trim();
    if (q) {
      if (view.kind !== 'search') { before = view; if (view.kind === 'collections') gridScroll = body.scrollTop; }
      view = { kind: 'search' };
      render();
      body.scrollTop = 0;
      const n = body.querySelectorAll('.cat-card').length;
      say(n ? `Wyniki: ${pieces(n)}.` : 'Brak wyników.');
    } else if (view.kind === 'search') {
      view = before.kind === 'search' ? { kind: 'collections' } : before;
      render();
      if (view.kind === 'collections') body.scrollTop = gridScroll;
    }
  }

  // ----- tacka i synchronizacja -----------------------------------------------------------------------------------
  function renderTray() {
    const n = draft.length, lim = limit();
    trayList.replaceChildren(
      ...draft.map(it => h('li', { class: 'cat-thumb' },
        h('img', { src: it.img, alt: '', width: it.w, height: it.h, decoding: 'async' }),
        h('span', { class: 'cat-thumb__code', 'aria-hidden': 'true' }, it.code),
        h('button', { class: 'cat-thumb__x', type: 'button', 'aria-label': `Usuń z wyboru: ${it.name}, ${it.color}`, title: 'Usuń z wyboru', onclick: () => remove(it.id) }, icon(I.x)))),
      ...Array.from({ length: Math.max(0, lim - n) }, () => h('li', { class: 'cat-thumb is-empty', 'aria-hidden': 'true' })));
    trayList.classList.toggle('is-many', lim > 6); // generator: do 10 miniatur w jednym rzędzie
    trayCount.textContent = `${n} z ${lim}`;
    trayNote.textContent = undo ? 'Kolekcja zastąpiła poprzedni wybór.' : swapping()
      ? (n ? 'Kliknięcie innego mebla zmienia wybór.' : 'Wybierz jeden mebel. Stanie w miejscu obecnego.')
      : n >= lim ? limitMsg() : n ? (mode === 'collection' ? `Komplet z kolekcji: do ${pieces(maxSet)} w kadrze.` : '') : 'Dodaj meble z kolekcji albo całą kolekcję do pomieszczenia.';
    if (undo) trayNote.append(' ', undoBtn);
    clearBtn.hidden = !n;
    if (goBtn) goBtn.disabled = !n;
    if (opts.swap) saveBtn.disabled = !n; // wymiana bez wybranego mebla nic by nie zmieniła
  }
  function remove(id: string) {
    const it = picked(id);
    draft = draft.filter(x => x.id !== id);
    undo = null;
    if (!draft.length) mode = 'manual';
    if (it) say(`Usunięto: ${it.name}. Wybrane meble: ${draft.length} z ${limit()}.`);
    sync();
    // fokus nie ginie razem z usuniętą miniaturą
    (trayList.querySelector<HTMLElement>('.cat-thumb__x') ?? search).focus({ preventScroll: true });
  }
  function sync() {
    renderTray();
    if (!data) return;
    body.querySelectorAll<HTMLElement>('.cat-card').forEach(el => { const p = product(el.dataset.id!); if (p) paintCard(el, p); });
    body.querySelectorAll<HTMLElement>('.cat-coll[data-coll]').forEach(el => {
      const n = draft.filter(x => x.c === el.dataset.coll).length;
      const tag = el.querySelector<HTMLElement>('.cat-coll__picked');
      if (tag) { tag.hidden = !n; tag.textContent = n ? `W wyborze: ${n}` : ''; }
    });
  }
}
