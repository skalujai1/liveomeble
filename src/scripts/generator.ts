// Generator aranżacji (/generator/): meble z okna katalogu (scripts/catalog-picker.ts), ustawienia sceny, generowanie
// w Workerze doradcy (POST …/generator z kluczem dostępu), ostatnie 12 wyników w IndexedDB, opisy postów.
// Scena pokazuje albo wybrany wynik, albo nowy kadr: makietę z wybranymi meblami na tle w palecie stylu, która
// reaguje na każdą zmianę w panelu i w czasie generowania zamienia się w pokaz postępu.
// Po wejściu na stronę scena zawsze zaczyna od nowego kadru: świeży wynik pokazuje się po generowaniu, a starsze
// otwiera się z galerii (przy jednym komputerze kilka osób nie widzi na starcie cudzej ostatniej aranżacji).
// Wybór mebli i ustawienia trzyma karta przeglądarki (sessionStorage: zostają po odświeżeniu, nowe wejście jest puste).
// Bez analityki i ciasteczek; jedyne zapytania poza stroną idą do Workera. Klucz w localStorage, nigdy w konsoli.
import { CHAT_URL } from '../config';
import { estimateProgress, loadBar, rememberMs, setLoadBar, typicalMs } from '../lib/load-progress';
import { colorInText, lowerFirst } from '../lib/text';
import { dotStyle, openCatalogPicker, pieces, type CatalogData, type PickItem, type PickMode } from './catalog-picker';

type Opt = { v: string; label: string; loc?: string; gen?: string; in?: string; tag?: string; phrase?: string; ratio?: string; sw?: string[] };
type Boot = {
  catalogUrl: string; max: number; maxSet: number; setSize?: number;
  rooms: Opt[]; styles: Opt[]; lights: Opt[]; formats: Opt[];
};
type Settings = { room: string; style: string; light: string; aspect: string; quality: string; note: string };
type Result = {
  id: string; created: number; seq: number; image: string; iw: number; ih: number; model: string; ms: number;
  items: PickItem[]; mode: PickMode; settings: Settings;
  /** Miniatura (JPEG do 360 px) do paska ostatnich aranżacji i poświaty na ścianie; starsze wyniki dostają ją po wczytaniu. */
  thumb?: string;
};

const KEY_STORE = 'liveo-generator-key';
const STATE_STORE = 'liveo-generator-state';
const DB_NAME = 'liveo-generator';
const DB_STORE = 'wyniki';
const KEEP = 12;
const TIMEOUT_MS = 240_000;
// Etapy pokazywane w czasie generowania: opowieść do paska postępu (model nie podaje, co akurat robi).
const PHASES: [number, string][] = [
  [0, 'Czytam zdjęcia mebli'], [0.1, 'Buduję pomieszczenie'], [0.3, 'Ustawiam światło'],
  [0.5, 'Rozstawiam meble'], [0.7, 'Dobieram dodatki'], [0.88, 'Wywołuję kadr'],
];
// Typowa wysokość rodzaju mebla (cm), gdy karta nie ma wymiarów: tylko do proporcji makiety (jak TYPICAL_H w lib/images).
const TYPICAL_H: Record<string, number> = {
  szafa: 205, regal: 190, witryna: 195, komoda: 90, rtv: 52, szafka: 195, polka: 22, lawa: 45, stol: 76, biurko: 76,
  lozko: 95, szafka_nocna: 55, toaletka: 78, lustro: 70, szafka_na_buty: 100, wieszak: 190, kuchnia: 90, kredens: 140,
};
const HANGING = new Set(['polka', 'lustro']);
// Adres Workera: ten sam co czat, ścieżka /generator. Zamiana bez literału zaczynającego się od „/generator”:
// kopia strony na skaluj.ai (tools/deploy/subpath.mjs) dopisuje przedrostek do adresów od korzenia strony,
// a Worker jest na innej domenie.
const GEN_URL = CHAT_URL ? CHAT_URL.replace(/(\/)chat\/?$/, '$1generator') : '';
const KEY_URL = GEN_URL ? `${GEN_URL}/klucz` : '';

const ERRORS: Record<string, string> = {
  unauthorized: 'Nieprawidłowy klucz dostępu.',
  rate_limited: 'Wykorzystany godzinny limit generowania. Spróbuj za kilka minut.',
  no_credits: 'Brak środków na koncie modeli obrazów. Doładuj konto OpenRouter i spróbuj ponownie.',
  rejected: 'Model odrzucił zapytanie. Zmień uwagi albo meble i spróbuj ponownie.',
  unavailable: 'Generator jest chwilowo niedostępny. Spróbuj ponownie za chwilę.',
  network: 'Brak połączenia z generatorem.',
  timeout: 'Generator nie odpowiedział na czas. Spróbuj ponownie za chwilę.',
  origin_not_allowed: 'Ta strona nie ma dostępu do generatora.',
  not_configured: 'Generator nie jest jeszcze skonfigurowany.',
  image: 'Nie udało się wczytać zdjęcia mebla. Sprawdź połączenie i spróbuj ponownie.',
  bad_request: 'Generator nie przyjął zapytania.',
};
const STATUS_ERROR: Record<number, string> = { 401: 'unauthorized', 403: 'unauthorized', 422: 'rejected', 429: 'rate_limited', 503: 'unavailable', 402: 'no_credits' };

class GenError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

// ----- drobne narzędzia ------------------------------------------------------------------------------------------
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
const svg = (tag: string, attrs: Record<string, string | number>) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
};
const icon = (paths: string, cls = 'gen-ico') => {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths}</svg>`;
  return t.content.firstElementChild as SVGElement;
};
const I = {
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  enlarge: '<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>',
};
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* pamięć przeglądarki niedostępna */ } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* jw. */ } },
};
/** Pamięć karty: wybór mebli i ustawienia na czas wizyty (odświeżenie ich nie gubi, nowe wejście zaczyna od zera). */
const tab = {
  get(k: string) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { sessionStorage.setItem(k, v); } catch { /* pamięć karty niedostępna */ } },
};
const upperFirst = (s: string) => (s ? s[0].toLocaleUpperCase('pl') + s.slice(1) : s);
const listJoin = (xs: string[], last = ' i ') => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')}${last}${xs[xs.length - 1]}`);
const unique = <T>(xs: T[]) => [...new Set(xs)];
const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const timeOf = (t: number) => {
  const d = new Date(t);
  const hm = `${d.getHours()}:${pad(d.getMinutes())}`;
  return dayOf(t) === dayOf(Date.now()) ? hm : `${d.getDate()}.${pad(d.getMonth() + 1)} ${hm}`;
};
const slugify = (s: string) => s.toLocaleLowerCase('pl').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** Kolor na kaflu: część, która odróżnia warianty („Dąb cremona torro / antracyt mat” → „antracyt mat”). */
const colourShort = (label: string) => { const i = label.lastIndexOf(' / '); return i > 0 ? label.slice(i + 3) : label; };
/** „Dąb cremona torro / antracyt mat” → „dąb cremona torro i antracyt mat” */
const colourText = (label: string) => colorInText(label).replace(/\s*\/\s*/g, ' i ');

/** Zdjęcie mebla jako data URL (Worker dostaje obrazy w treści zapytania). */
async function toDataUrl(src: string) {
  const res = await fetch(src);
  if (!res.ok) throw new GenError('image', ERRORS.image);
  const blob = await res.blob();
  return await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = bad; r.readAsDataURL(blob); });
}
/** Rozmiar gotowego zdjęcia i jego miniatura (JPEG, dłuższy bok do `max` px); przy błędzie zera i pusty napis. */
const inspect = (src: string, max = 360) => new Promise<{ w: number; h: number; thumb: string }>(ok => {
  const img = new Image();
  img.onload = () => {
    const w = img.naturalWidth, hh = img.naturalHeight;
    let thumb = '';
    try {
      const k = Math.min(1, max / Math.max(w, hh, 1));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(hh * k));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      thumb = c.toDataURL('image/jpeg', 0.8);
    } catch { thumb = ''; }
    ok({ w, h: hh, thumb });
  };
  img.onerror = () => ok({ w: 0, h: 0, thumb: '' });
  img.src = src;
});
/** Wysokość mebla w cm: z wymiarów karty („wys. 193,5”), inaczej typowa dla rodzaju. */
const heightOf = (it: PickItem) => {
  const m = /wys\.\s*([\d.,]+)/.exec(it.dims || '');
  const v = m ? parseFloat(m[1].replace(',', '.')) : 0;
  return v > 0 ? v : TYPICAL_H[it.type] ?? 90;
};

// ----- IndexedDB: ostatnie wyniki (strona działa i bez niej) -------------------------------------------------------
const db = (() => {
  let p: Promise<IDBDatabase | null> | null = null;
  const open = () => (p ??= new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { try { req.result.createObjectStore(DB_STORE, { keyPath: 'id' }); } catch { /* już jest */ } };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  }));
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T | null> => {
    const d = await open();
    if (!d) return null;
    return new Promise(resolve => {
      try {
        const tx = d.transaction(DB_STORE, mode);
        const req = fn(tx.objectStore(DB_STORE));
        tx.oncomplete = () => resolve(((req && req.result) ?? true) as T);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch { resolve(null); }
    });
  };
  return {
    all: () => run<Result[]>('readonly', s => s.getAll()),
    put: (r: Result) => run('readwrite', s => s.put(r)),
    del: (id: string) => run('readwrite', s => s.delete(id)),
  };
})();

// ----- strona -----------------------------------------------------------------------------------------------------
export function initGenerator() {
  const root = document.querySelector<HTMLElement>('[data-gen]');
  const bootEl = document.querySelector('script[data-gen-boot]');
  if (!root || !bootEl) return;
  const B: Boot = JSON.parse(bootEl.textContent || '{}');
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const opt = (list: Opt[], v: string) => list.find(o => o.v === v) ?? list[0];

  const form = $<HTMLFormElement>('[data-gen-form]');
  const tiles = $('[data-gen-tiles]');
  const count = $('[data-gen-count]');
  const changeBtn = $<HTMLButtonElement>('[data-gen-change]');
  const clearBtn = $<HTMLButtonElement>('[data-gen-clear]');
  const note = $<HTMLTextAreaElement>('[data-gen-note]');
  const noteCount = $('[data-gen-note-count]');
  const goBtn = $<HTMLButtonElement>('[data-gen-go]');
  const goText = goBtn.querySelector<HTMLElement>('[data-gen-go-text]')!;
  const kbd = goBtn.querySelector<HTMLElement>('[data-gen-kbd]');
  const need = $('[data-gen-need]');
  const keySaved = $('[data-gen-key-saved]');
  const keyForm = $<HTMLFormElement>('[data-gen-key-form]');
  const keyInput = $<HTMLInputElement>('#gen-key-input');
  const keyMsg = $('[data-gen-key-msg]');
  const keyChange = $<HTMLButtonElement>('[data-gen-key-change]');
  const keyCancel = $<HTMLButtonElement>('[data-gen-key-cancel]');
  const teamNote = $('[data-gen-team]');
  const stage = $('[data-gen-stage]');
  const stageTitle = $('#gen-podglad');
  const frame = $('[data-gen-frame]');
  const glow = $('[data-gen-glow]');
  const empty = $('[data-gen-empty]');
  const openBtn = $<HTMLButtonElement>('[data-gen-open]');
  const formatLabel = $('[data-gen-format-label]');
  const resultBar = $('[data-gen-result]');
  const resultMeta = $('[data-gen-result-meta]');
  const caption = $('[data-gen-caption]');
  const captionClose = $<HTMLButtonElement>('[data-gen-caption-close]');
  const captionText = $<HTMLTextAreaElement>('[data-gen-caption-text]');
  const copyBtn = $<HTMLButtonElement>('[data-gen-copy]');
  const copyOk = $('[data-gen-copy-ok]');
  const gallery = $('[data-gen-gallery]');
  const list = $('[data-gen-list]');
  const galleryCount = $('[data-gen-gallery-count]');
  const live = $('[data-gen-live]');

  const sel = { items: [] as PickItem[], mode: 'manual' as PickMode };
  let results: Result[] = [];
  let activeId: string | null = null; // null = nowy kadr (makieta), inaczej wynik pokazany na scenie
  let freshId: string | null = null; // wynik, który właśnie przyszedł: pokazuje się z „wywołaniem”
  let freshImg: HTMLImageElement | null = null; // jego zdjęcie, już zdekodowane
  let busy: null | { started: number; settings: Settings; items: PickItem[]; timer: number; typ: number } = null;
  let failure: null | { message: string; code: string; settings: Settings; items: PickItem[]; mode: PickMode } = null;
  let captionOpen = false;
  let captionVariant: 'short' | 'long' | 'ask' = 'short';

  let liveT = 0;
  const say = (msg: string) => { clearTimeout(liveT); live.textContent = ''; liveT = window.setTimeout(() => { live.textContent = msg; }, 80); };

  // ----- katalog (leniwie, raz) ----------------------------------------------------------------------------------
  let catalogP: Promise<CatalogData> | null = null;
  const loadCatalog = () => (catalogP ??= fetch(B.catalogUrl)
    .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<CatalogData>; })
    .then(d => { refreshItems(d); return d; })
    .catch(err => { catalogP = null; throw err; }));
  /** Wybór zapisany w przeglądarce przy starszej wersji katalogu: świeże zdjęcia, nazwy i wymiary (po id i kolorze). */
  function refreshItems(d: CatalogData) {
    const byId = new Map(d.products.map(p => [p.id, p]));
    let changed = false;
    sel.items = sel.items.map(it => {
      const p = byId.get(it.id);
      if (!p) return it;
      const v = p.v.find(x => x.label === it.color) ?? p.v[0];
      const c = d.collections.find(x => x.slug === p.c);
      const next: PickItem = {
        ...it, cn: c?.name ?? it.cn, curl: c?.url ?? null, code: p.code, name: p.name, kind: p.kind, type: p.type,
        tp: d.types.find(t => t.id === p.type)?.plural ?? it.tp, dims: p.dims, size: p.size, color: v.label, hex: v.hex,
        img: v.img, w: v.w, h: v.h, big: v.big, url: p.url,
      };
      if (JSON.stringify(next) !== JSON.stringify(it)) changed = true;
      return next;
    });
    if (changed) { renderTiles(); saveState(); }
  }

  // ----- ustawienia ----------------------------------------------------------------------------------------------
  const radio = (name: string) => form.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? '';
  const setRadio = (name: string, v: string) => {
    const el = [...form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)].find(x => x.value === v);
    if (el) el.checked = true;
  };
  const settings = (): Settings => ({
    room: radio('room'), style: radio('style'), light: radio('light'), aspect: radio('aspect'),
    quality: 'high', note: note.value.trim().slice(0, 300), // jakość dotyczy tylko zapasowego modelu OpenAI
  });
  const applySettings = (s: Partial<Settings>) => {
    if (s.room) setRadio('room', s.room);
    if (s.style) setRadio('style', s.style);
    if (s.light) setRadio('light', s.light);
    if (s.aspect) setRadio('aspect', s.aspect);
    if (typeof s.note === 'string') note.value = s.note.slice(0, 300);
    paintNote();
  };
  const saveState = () => tab.set(STATE_STORE, JSON.stringify({ items: sel.items, mode: sel.mode, settings: settings() }));
  const paintNote = () => { noteCount.textContent = `${note.value.length} / 300`; };
  // zmiana pomieszczenia, stylu, światła albo formatu: scena pokazuje nowy kadr z tymi ustawieniami (wynik zostaje
  // w pasku ostatnich aranżacji); uwagi go nie przełączają, bo często opisują poprawkę do oglądanego zdjęcia
  form.addEventListener('change', e => {
    saveState();
    if ((e.target as HTMLElement).matches('input[type="radio"]')) showDraft();
  });
  form.addEventListener('submit', e => e.preventDefault());
  note.addEventListener('input', () => { paintNote(); saveState(); });

  // ----- klucz dostępu ---------------------------------------------------------------------------------------------
  const getKey = () => store.get(KEY_STORE) || '';
  function paintKey(msg = '', kind: '' | 'error' | 'ok' | 'busy' = '') {
    const has = !!getKey();
    const editing = keyForm.dataset.editing === '1';
    keySaved.hidden = !has || editing;
    keyForm.hidden = has && !editing;
    keyCancel.hidden = !has || !editing;
    teamNote.hidden = has;
    keyMsg.textContent = msg;
    keyMsg.className = `gen-key__msg${kind ? ` is-${kind}` : ''}`;
    paintGo();
  }
  async function checkKey(key: string): Promise<'ok' | 'bad' | 'origin' | 'limited' | 'offline' | 'unknown'> {
    if (!KEY_URL) return 'unknown';
    try {
      const res = await fetch(KEY_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) });
      if (res.ok) return 'ok';
      const data = await res.json().catch(() => ({} as Record<string, unknown>));
      if (data.error === 'origin_not_allowed') return 'origin';
      if (res.status === 429) return 'limited';
      if (res.status === 401 || res.status === 403) return 'bad';
      return 'unknown'; // np. Worker bez tej ścieżki: klucz sprawdzi pierwsze generowanie
    } catch { return 'offline'; }
  }
  async function saveKey(key: string, { fromLink = false } = {}) {
    key = key.trim();
    if (!key) { paintKey('Wklej klucz dostępu.', 'error'); keyInput.focus(); return false; }
    paintKey('Sprawdzam klucz…', 'busy');
    const state = await checkKey(key);
    if (state === 'bad') {
      if (fromLink) store.del(KEY_STORE);
      keyForm.dataset.editing = '1';
      paintKey(ERRORS.unauthorized, 'error');
      return false;
    }
    if (state === 'origin') { keyForm.dataset.editing = '1'; paintKey(ERRORS.origin_not_allowed, 'error'); return false; }
    if (state === 'limited' && !fromLink) { paintKey('Za dużo prób klucza. Spróbuj ponownie za kilka minut.', 'error'); return false; }
    if (state === 'offline' && !fromLink) { paintKey(ERRORS.network, 'error'); return false; }
    store.set(KEY_STORE, key);
    keyInput.value = '';
    keyForm.dataset.editing = '0';
    const unchecked = state === 'offline' || state === 'limited';
    paintKey(unchecked ? 'Klucz zapisany. Nie udało się go teraz sprawdzić: sprawdzi go pierwsze generowanie.' : '', unchecked ? 'error' : 'ok');
    say('Klucz dostępu zapisany.');
    return true;
  }
  keyForm.addEventListener('submit', e => { e.preventDefault(); void saveKey(keyInput.value); });
  keyChange.addEventListener('click', () => {
    keyForm.dataset.editing = '1';
    paintKey();
    keyInput.focus();
  });
  keyCancel.addEventListener('click', () => {
    keyForm.dataset.editing = '0';
    keyInput.value = '';
    paintKey();
    keyChange.focus();
  });
  function askForKey(msg: string) {
    keyForm.dataset.editing = '1';
    paintKey(msg, 'error');
    keyInput.focus({ preventScroll: true });
    keyInput.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
    say(msg);
  }
  // klucz z linku: #klucz=… zapisany od razu, adres bez klucza (nie zostaje w historii ani w zakładce).
  // Także gdy link wklejono w karcie z otwartym generatorem (zmienia się tylko #, strona się nie przeładowuje).
  function keyFromHash() {
    let k: string | null = null;
    try { k = new URLSearchParams(location.hash.replace(/^#/, '')).get('klucz'); } catch { k = null; }
    if (k == null) return;
    history.replaceState(history.state, '', location.pathname + location.search);
    if (k.trim()) { store.set(KEY_STORE, k.trim()); void saveKey(k, { fromLink: true }); }
  }
  keyFromHash();
  addEventListener('hashchange', keyFromHash);

  // ----- meble w panelu ------------------------------------------------------------------------------------------
  const slotsNow = () => (sel.mode === 'collection' || sel.items.length > B.max ? B.maxSet : B.max);
  let lastOpener: { slot: number; kind: 'slot' | 'change' | 'empty' } = { slot: 0, kind: 'slot' };
  function renderTiles() {
    const n = sel.items.length, slots = slotsNow();
    tiles.classList.toggle('is-six', slots > 4 && slots <= 6); // 5–6 miejsc: 3 kolumny; 4 albo 10: 4 kolumny
    const kids = sel.items.map((it, i) => h('li', { class: 'gen-tile' },
      h('button', { class: 'gen-tile__open', type: 'button', 'data-slot': i, 'aria-label': `${it.name}, ${it.color}. Zmień w katalogu`, title: `${it.name} · ${it.color}`, onclick: () => openPicker({ slot: i, kind: 'slot' }) },
        h('span', { class: 'gen-tile__media' },
          h('img', { src: it.img, alt: '', width: it.w, height: it.h, decoding: 'async' }),
          h('i', { class: 'gen-tile__dot', style: dotStyle(it.hex) })),
        h('span', { class: 'gen-tile__text', 'aria-hidden': 'true' },
          h('span', { class: 'gen-tile__name' }, it.kind),
          h('span', { class: 'gen-tile__code' }, it.code))),
      h('button', { class: 'gen-tile__x', type: 'button', 'aria-label': `Usuń: ${it.name}`, title: 'Usuń', onclick: () => removeItem(i) }, icon(I.x))));
    // jeden kafel „dodaj” za wybranymi meblami; bez mebli szeroki, z zaproszeniem do katalogu
    if (!n) {
      kids.push(h('li', { class: 'gen-tile is-empty is-wide' },
        h('button', { class: 'gen-tile__add', type: 'button', 'data-slot': 0, onclick: () => openPicker({ slot: 0, kind: 'slot' }) },
          h('span', { class: 'gen-tile__plus', 'aria-hidden': 'true' }, '+'),
          h('span', { class: 'gen-tile__label' }, 'Wybierz meble z katalogu'))));
    } else if (n < slots) {
      kids.push(h('li', { class: 'gen-tile is-empty' },
        h('button', { class: 'gen-tile__add', type: 'button', 'data-slot': n, 'aria-label': 'Dodaj mebel', title: 'Dodaj mebel', onclick: () => openPicker({ slot: n, kind: 'slot' }) },
          h('span', { class: 'gen-tile__plus', 'aria-hidden': 'true' }, '+'))));
    }
    tiles.replaceChildren(...kids);
    count.textContent = `${n} z ${slots}`;
    changeBtn.hidden = !n;
    clearBtn.hidden = !n;
    paintGo();
  }
  function removeItem(i: number) {
    const it = sel.items[i];
    sel.items.splice(i, 1);
    if (!sel.items.length) sel.mode = 'manual';
    renderTiles();
    saveState();
    showDraft();
    if (it) say(`Usunięto: ${it.name}.`);
    (tiles.querySelector<HTMLElement>(`[data-slot="${Math.min(i, sel.items.length)}"]`) ?? tiles.querySelector<HTMLElement>('button'))?.focus();
  }
  clearBtn.addEventListener('click', () => {
    sel.items = []; sel.mode = 'manual';
    renderTiles(); saveState(); showDraft(); say('Wybór mebli wyczyszczony.');
    tiles.querySelector<HTMLElement>('button')?.focus();
  });
  changeBtn.addEventListener('click', () => openPicker({ slot: 0, kind: 'change' }));
  openBtn.addEventListener('click', () => openPicker({ slot: 0, kind: 'empty' }));

  function openPicker(from: typeof lastOpener) {
    lastOpener = from;
    const room = opt(B.rooms, radio('room'));
    openCatalogPicker({
      load: loadCatalog,
      selected: sel.items,
      mode: sel.mode,
      max: B.max,
      maxSet: B.maxSet,
      setSize: B.setSize,
      room: { value: room.v, label: room.label },
      kicker: 'Meble do aranżacji',
      title: 'Katalog Liveo',
      labels: { save: 'Zapisz wybór', saveAndGo: busy ? null : 'Zapisz i generuj' },
      onSave: (items, info) => {
        sel.items = items;
        sel.mode = items.length ? info.mode : 'manual';
        renderTiles();
        saveState();
        showDraft();
        say(items.length ? `Wybrane meble: ${items.length}.` : 'Wybór mebli wyczyszczony.');
        if (info.go) window.setTimeout(() => void generate(sel.items, settings(), sel.mode), 0);
      },
      returnFocus: () => {
        if (lastOpener.kind === 'change' && !changeBtn.hidden) return changeBtn;
        if (lastOpener.kind === 'empty' && !empty.inert) return openBtn;
        return tiles.querySelector<HTMLElement>(`[data-slot="${Math.min(lastOpener.slot, sel.items.length)}"]`) ?? tiles.querySelector<HTMLElement>('button');
      },
    });
  }

  // ----- przycisk „Generuj” --------------------------------------------------------------------------------------
  function paintGo() {
    goBtn.disabled = !!busy || !sel.items.length;
    goBtn.setAttribute('aria-busy', String(!!busy));
    if (!busy) { goText.textContent = 'Generuj aranżację'; goBtn.style.removeProperty('--gp'); }
    need.hidden = !!sel.items.length || !!busy;
  }
  goBtn.addEventListener('click', () => void generate(sel.items, settings(), sel.mode));
  // ⌘↵ / Ctrl+Enter generuje z dowolnego miejsca strony (poza otwartym oknem katalogu); Esc zamyka opis posta
  if (kbd) kbd.textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ ↵' : 'Ctrl ↵';
  document.addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (!sel.items.length) { say('Najpierw dodaj meble.'); return; }
      void generate(sel.items, settings(), sel.mode);
    } else if (e.key === 'Escape' && captionOpen) closeCaption();
  });

  // ----- generowanie ---------------------------------------------------------------------------------------------
  /** Wyjście w trakcie gubi opłacone zdjęcie: przeglądarka pyta (słuchacz tylko na czas generowania, żeby nie blokował szybkiego „Wstecz”). */
  const holdPage = (e: BeforeUnloadEvent) => e.preventDefault();
  async function generate(items: PickItem[], s: Settings, mode: PickMode) {
    if (busy || !items.length) return;
    if (!GEN_URL) { failure = { message: ERRORS.not_configured, code: 'not_configured', settings: s, items, mode }; paintStage(); return; }
    const key = getKey();
    if (!key) { askForKey('Najpierw wklej i zapisz klucz dostępu.'); return; }
    failure = null;
    captionOpen = false;
    // pasek z procentem szacowanym z czasu (model nie podaje postępu): typowy czas to mediana ostatnich generacji tu
    busy = { started: Date.now(), settings: s, items: items.map(x => ({ ...x })), timer: 0, typ: typicalMs('generator', 35000) };
    busy.timer = window.setInterval(paintProgress, 200);
    addEventListener('beforeunload', holdPage);
    goText.textContent = 'Generuję…';
    // wyłączony przycisk gubi fokus: klawiatura i czytnik ekranu przechodzą do podglądu
    if (document.activeElement === goBtn || document.activeElement === document.body) stageTitle.focus({ preventScroll: true });
    paintGo();
    paintStage();
    say('Generuję aranżację. Zwykle 30–60 s.');
    if (matchMedia('(max-width: 63.99rem)').matches) stage.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
    const t0 = performance.now();
    try {
      const payload = await Promise.all(items.map(async it => ({ image: await toDataUrl(it.big), name: it.name, type: it.type, dims: it.dims, color: it.color })));
      let res: Response;
      try {
        res = await fetch(GEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key, items: payload, room: s.room, style: s.style, light: s.light, aspect: s.aspect, quality: s.quality, note: s.note }),
          signal: 'timeout' in AbortSignal ? AbortSignal.timeout(TIMEOUT_MS) : undefined,
        });
      } catch (err) {
        const name = (err as Error)?.name;
        throw new GenError(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network', name === 'TimeoutError' || name === 'AbortError' ? ERRORS.timeout : ERRORS.network);
      }
      const data = await res.json().catch(() => ({} as Record<string, unknown>));
      // Worker przyjął klucz (odpowiedź inna niż 401/403): stary komunikat o złym kluczu znika
      if (res.status !== 401 && res.status !== 403 && keyMsg.textContent === ERRORS.unauthorized) { keyForm.dataset.editing = '0'; paintKey(); }
      if (!res.ok || typeof data.image !== 'string' || !data.image) {
        const code = typeof data.error === 'string' && data.error ? data.error : STATUS_ERROR[res.status] ?? (res.status === 400 ? 'bad_request' : 'unavailable');
        const workerMsg = [data.message, data.detail].find(x => typeof x === 'string' && x) as string | undefined;
        // bad_request: krótki opis z Workera („od 1 do 10 mebli”) jako zdanie
        const msg = code === 'bad_request' ? (workerMsg ? upperFirst(workerMsg.trim()).replace(/([^.!?…])$/, '$1.') : ERRORS.bad_request) : ERRORS[code] ?? ERRORS.unavailable;
        throw new GenError(code, msg);
      }
      const image = data.image as string;
      clearInterval(busy.timer);
      rememberMs('generator', Date.now() - busy.started);
      setProgress(1);
      const [size] = await Promise.all([inspect(image), new Promise(r => setTimeout(r, 350))]); // pełny pasek widać chwilę
      if (!size.w) throw new GenError('unavailable', ERRORS.unavailable); // ucięty albo zepsuty obraz
      const created = Date.now();
      const day = dayOf(created);
      const seq = 1 + Math.max(0, ...results.filter(r => dayOf(r.created) === day).map(r => r.seq));
      const r: Result = {
        id: `${created.toString(36)}-${Math.random().toString(36).slice(2, 7)}`, created, seq, image,
        iw: size.w, ih: size.h,
        model: typeof data.model === 'string' ? data.model : '', ms: typeof data.ms === 'number' ? data.ms : Math.round(performance.now() - t0),
        items: busy.items, mode, settings: s, ...(size.thumb ? { thumb: size.thumb } : {}),
      };
      // zdjęcie dekoduje się, zanim trafi do kadru: „wywołanie” zaczyna się od gotowych pikseli, bez mignięcia pustym kadrem
      const shot = shotImg(r);
      await shot.decode().catch(() => {});
      results = [r, ...results];
      activeId = r.id;
      freshId = r.id;
      freshImg = shot;
      void db.put(r);
      for (const old of results.slice(KEEP)) void db.del(old.id);
      results = results.slice(0, KEEP);
      say('Aranżacja gotowa.');
    } catch (err) {
      const e = err instanceof GenError ? err : new GenError('unavailable', ERRORS.unavailable);
      failure = { message: e.message, code: e.code, settings: s, items, mode }; // komunikat czyta czytnik ekranu (role="alert" na karcie błędu)
      if (e.code === 'unauthorized') { keyForm.dataset.editing = '1'; paintKey(ERRORS.unauthorized, 'error'); }
    } finally {
      if (busy) clearInterval(busy.timer);
      busy = null;
      removeEventListener('beforeunload', holdPage);
      paintGo();
      paintStage();
      freshId = null;
      freshImg = null;
      // karta w tle: tytuł mówi, że zdjęcie czeka; wraca do zwykłego po powrocie na kartę
      document.title = document.hidden && !failure ? `Gotowe · ${TITLE}` : TITLE;
      renderGallery();
    }
  }
  /** Postęp 0–1 na pasku w kadrze, w rozpuszczaniu mebli (--gp), na przycisku i w nazwie etapu. */
  function setProgress(p: number) {
    const el = frame.querySelector<HTMLElement>('.gen-busy:not(.is-leaving)');
    setLoadBar(el?.querySelector('.load-bar'), p);
    el?.style.setProperty('--gp', p.toFixed(4));
    document.title = `${Math.floor(p * 100)}% · ${TITLE}`;
    goBtn.style.setProperty('--gp', p.toFixed(4));
    goText.textContent = `Generuję… ${Math.floor(p * 100)}%`;
    const phrase = el?.querySelector<HTMLElement>('.gen-canvas__phrase');
    const text = [...PHASES].reverse().find(([from]) => p >= from)?.[1] ?? PHASES[0][1];
    if (phrase && phrase.textContent !== text) {
      phrase.textContent = text;
      phrase.classList.remove('is-swap');
      void phrase.offsetWidth; // animacja zmiany etapu od początku
      phrase.classList.add('is-swap');
    }
  }
  function paintProgress() {
    if (busy) setProgress(estimateProgress(Date.now() - busy.started, busy.typ));
  }

  // ----- scena: pusty kadr, makieta (nowy kadr), generowanie, wynik, błąd ---------------------------------------
  const ratioOf = (aspect: string) => { const [w, h] = aspect.split(':').map(Number); return w && h ? { w, h } : { w: 4, h: 5 }; };
  function setFrameRatio(w: number, h: number) {
    frame.style.setProperty('--arn', (w / h).toFixed(4));
    frame.dataset.shape = w / h > 1.2 ? 'wide' : w / h < 0.7 ? 'tall' : 'mid';
  }
  // Pasek wyniku pojawia się i znika pod sceną, więc na szerokim ekranie kadr zmienia rozmiar: przechodzi do nowego
  // płynnie (FLIP), bez skoku w chwili, gdy pokazuje się gotowe zdjęcie. Na telefonie scena ma wysokość kadru: bez tego.
  const fit = frame.parentElement!;
  const wide = matchMedia('(min-width: 64rem)');
  const measure = () => {
    const r = fit.getBoundingClientRect();
    return { w: frame.offsetWidth, h: frame.offsetHeight, fw: r.width, fh: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, vw: innerWidth, vh: innerHeight };
  };
  let box = measure();
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(() => {
      const prev = box, now = (box = measure());
      const moved = Math.abs(now.fh - prev.fh) > 1 || Math.abs(now.fw - prev.fw) > 1;
      if (!moved || !wide.matches || now.vw !== prev.vw || now.vh !== prev.vh || reduced() || !prev.w || !now.w) return;
      frame.animate(
        [{ transform: `translate(${(prev.cx - now.cx).toFixed(1)}px, ${(prev.cy - now.cy).toFixed(1)}px) scale(${(prev.w / now.w).toFixed(4)}, ${(prev.h / now.h).toFixed(4)})` }, { transform: 'none' }],
        { duration: 820, easing: 'cubic-bezier(0.65, 0, 0.35, 1)' });
    });
    ro.observe(fit);
    ro.observe(frame);
  }
  const active = () => results.find(r => r.id === activeId) ?? null;
  function paintFormat() {
    const fmt = opt(B.formats, radio('aspect'));
    formatLabel.textContent = `${fmt.label} · ${fmt.ratio}`;
  }
  const palette = (style: string) => { const sw = opt(B.styles, style).sw ?? []; return [sw[0] ?? '#ebe4d8', sw[1] ?? '#b8977a', sw[2] ?? '#3b3936']; };

  const TITLE = document.title;
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !busy) document.title = TITLE; });
  let lastFloor = 0.6; // linia podłogi ostatnio zbudowanego układu mebli (dla rysunku pomieszczenia)
  /** Podłoga pomieszczenia w perspektywie: deski zbiegające się do punktu nad linią podłogi; rysują się z postępem. */
  function roomEl(ratio: number, floor: number) {
    const W = Math.round(1000 * ratio), fy = Math.round(floor * 1000), vy = fy - 230, cx = W / 2;
    const spread = (1000 - vy) / (fy - vy);
    const lines: Node[] = [svg('path', { d: `M0 ${fy}H${W}`, pathLength: 1, style: '--a:0.04' })];
    for (let j = -8; j <= 8; j++) {
      const x = cx + (j * W) / 12;
      lines.push(svg('path', { d: `M${x.toFixed(1)} ${fy}L${(cx + (x - cx) * spread).toFixed(1)} 1000`, pathLength: 1, style: `--a:${(0.07 + Math.abs(j) * 0.018).toFixed(3)}` }));
    }
    const el = svg('svg', { class: 'gen-room', viewBox: `0 0 ${W} 1000`, preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' });
    el.append(...lines);
    return el;
  }
  /** Meble na linii podłogi w prawdziwych proporcjach wysokości; przy wielu meblach w wąskim kadrze dwa rzędy. */
  function piecesEl(items: PickItem[], ratio: number, still: boolean) {
    const GAP = 0.08;
    const heights = items.map(heightOf), top = Math.max(...heights, 1);
    const units = items.map((it, i) => ({ it, rel: heights[i] / top, wide: (it.w / Math.max(1, it.h)) * (heights[i] / top), i }));
    const widthOf = (row: typeof units) => row.reduce((a, u) => a + u.wide, 0) + GAP * Math.max(0, row.length - 1);
    // jeden rząd albo dwa: wybieramy układ, w którym meble wychodzą większe (wysokość rzędu jako ułamek kadru)
    let rows = [units];
    if (units.length > 2) {
      let best = units.length, bestMax = Infinity;
      for (let k = 1; k < units.length; k++) {
        const m = Math.max(widthOf(units.slice(0, k)), widthOf(units.slice(k)));
        if (m < bestMax) { bestMax = m; best = k; }
      }
      const one = Math.min(0.52, (0.84 * ratio) / widthOf(units));
      const two = Math.min(0.27, (0.84 * ratio) / bestMax);
      if (two > one) rows = [units.slice(0, best), units.slice(best)];
    }
    // linia podłogi dolnego rzędu jako ułamek wysokości kadru (obszar mebli to 15–75% wysokości, rzędy w jego środku)
    const rowH = rows.length > 1 ? Math.min(0.27, (0.84 * ratio) / Math.max(...rows.map(widthOf))) : Math.min(0.52, (0.84 * ratio) / widthOf(units));
    const stack = rows.length * rowH + (rows.length - 1) * 0.04;
    lastFloor = 0.45 + stack / 2;
    return h('ul', { class: `gen-pieces${still ? ' is-still' : ''}`, 'aria-label': 'Meble w kadrze' }, rows.map(row =>
      h('li', { class: 'gen-pieces__row', style: `--fit:${widthOf(row).toFixed(3)};--rh:${rows.length > 1 ? 27 : 52}` }, row.map(u =>
        h('img', {
          src: u.it.img, alt: u.it.name, width: u.it.w, height: u.it.h, decoding: 'sync', style: `--h:${u.rel.toFixed(3)};--i:${u.i}`,
          'data-hang': (HANGING.has(u.it.type) || /wisz[aą]c/i.test(u.it.name)) && u.rel < 0.45 ? '' : null,
        })))));
  }
  const piecesKey = (items: PickItem[], aspect: string) => `${aspect}|${items.map(i => `${i.id}:${i.color}`).join(',')}`;

  /** Płótno kadru: paleta stylu, światło, meble; `busy` dokłada rysunek podłogi, etap i pasek postępu. */
  function canvasEl(kind: 'ready' | 'busy', items: PickItem[], s: Settings, still: boolean) {
    const [s1, s2, s3] = palette(s.style);
    const { w, h: hh } = ratioOf(s.aspect);
    const fmt = opt(B.formats, s.aspect);
    const list = piecesEl(items, w / hh, still), floor = lastFloor;
    const el = h('div', { class: `gen-state gen-canvas gen-${kind}`, 'data-light': s.light, 'data-key': piecesKey(items, s.aspect), style: `--s1:${s1};--s2:${s2};--s3:${s3};--floor:${floor.toFixed(4)}` },
      h('div', { class: 'gen-canvas__aura', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
      h('div', { class: 'gen-canvas__light', 'aria-hidden': 'true' }, h('i', { 'data-l': 'dzien' }), h('i', { 'data-l': 'zlota' }), h('i', { 'data-l': 'wieczor' })),
      kind === 'busy' ? [roomEl(w / hh, floor), h('div', { class: 'gen-canvas__patch', 'aria-hidden': 'true' })] : null,
      list,
      kind === 'busy' ? h('div', { class: 'gen-canvas__wash', 'aria-hidden': 'true' }) : null,
      h('p', { class: 'gen-canvas__top' }, h('span', null, collectionsOf({ items }).join(' · ')), h('span', null, `${fmt.label} · ${fmt.ratio}`)),
      h('div', { class: 'gen-canvas__foot' },
        h('div', { class: 'gen-canvas__text' },
          h('p', { class: 'gen-canvas__kicker' }, kind === 'busy' ? 'Generuję aranżację' : `Nowy kadr · ${pieces(items.length)}`),
          h('p', { class: 'gen-canvas__phrase', 'aria-hidden': kind === 'busy' ? 'true' : null }, kind === 'busy' ? PHASES[0][1] : upperFirst(listJoin(unique(items.map(i => lowerFirst(i.kind)))))),
          h('p', { class: 'gen-canvas__meta' }, metaLine(s))),
        kind === 'busy' && busy ? loadBar('Postęp generowania', estimateProgress(Date.now() - busy.started, busy.typ)) : null));
    return el;
  }
  const metaLine = (s: Settings) => [opt(B.rooms, s.room).label, opt(B.styles, s.style).label, opt(B.lights, s.light).label].join(' · ');
  /** Makieta już na scenie: zmiana stylu, światła i formatu przemalowuje ją w miejscu (płynne przejścia zamiast przebudowy). */
  function updateReady(el: HTMLElement, items: PickItem[], s: Settings) {
    const [s1, s2, s3] = palette(s.style);
    el.style.setProperty('--s1', s1); el.style.setProperty('--s2', s2); el.style.setProperty('--s3', s3);
    el.dataset.light = s.light;
    const key = piecesKey(items, s.aspect);
    const { w, h: hh } = ratioOf(s.aspect);
    if (el.dataset.key !== key) {
      const sameItems = el.dataset.key?.split('|')[1] === key.split('|')[1];
      el.querySelector('.gen-pieces')?.replaceWith(piecesEl(items, w / hh, sameItems));
      el.dataset.key = key;
    }
    const fmt = opt(B.formats, s.aspect);
    const top = el.querySelectorAll('.gen-canvas__top span');
    top[0].textContent = collectionsOf({ items }).join(' · ');
    top[1].textContent = `${fmt.label} · ${fmt.ratio}`;
    el.querySelector('.gen-canvas__kicker')!.textContent = `Nowy kadr · ${pieces(items.length)}`;
    el.querySelector('.gen-canvas__phrase')!.textContent = upperFirst(listJoin(unique(items.map(i => lowerFirst(i.kind)))));
    el.querySelector('.gen-canvas__meta')!.textContent = metaLine(s);
  }
  /** Nowy stan na wierzch; poprzedni zostaje pod spodem, aż nowy się pojawi (bez mignięcia tła kadru). */
  function swapState(next: HTMLElement | null, holdMs = 480) {
    const old = [...frame.querySelectorAll<HTMLElement>('.gen-state:not(.is-leaving)')];
    if (next) frame.append(next);
    for (const el of old) {
      if (!next || reduced()) { el.remove(); continue; }
      el.classList.add('is-leaving');
      el.setAttribute('aria-hidden', 'true');
      el.inert = true;
      window.setTimeout(() => el.remove(), holdMs);
    }
  }
  /** Poświata na ścianie: paleta stylu, a przy gotowym zdjęciu jego miniatura (zostaje w tle na czas wygaszania). */
  function setGlow(image: string | null, style = settings().style) {
    palette(style).forEach((c, i) => glow.style.setProperty(`--g${i + 1}`, c));
    if (image) glow.style.setProperty('--gimg', `url("${image}")`);
    glow.classList.toggle('has-img', !!image);
  }
  function paintStage() {
    const s = settings();
    paintFormat();
    const r = active();
    const live = frame.querySelector<HTMLElement>('.gen-state:not(.is-leaving)');
    let state: 'empty' | 'ready' | 'busy' | 'error' | 'result' = 'empty';
    if (busy) {
      state = 'busy';
      if (!live?.classList.contains('gen-busy')) {
        const { w, h: hh } = ratioOf(busy.settings.aspect);
        setFrameRatio(w, hh);
        // z makiety tych samych mebli przechodzimy bez ponownego wjazdu packshotów
        const still = !!live?.classList.contains('gen-ready') && live.dataset.key === piecesKey(busy.items, busy.settings.aspect);
        swapState(canvasEl('busy', busy.items, busy.settings, still));
        setGlow(null, busy.settings.style);
      }
    } else if (failure) {
      state = 'error';
      const { w, h: hh } = ratioOf(failure.settings.aspect);
      setFrameRatio(w, hh);
      const f = failure;
      swapState(h('div', { class: 'gen-state gen-error', role: 'alert' },
        icon(I.alert, 'gen-ico gen-error__ico'),
        h('p', { class: 'gen-error__title' }, 'Nie udało się wygenerować'),
        h('p', { class: 'gen-error__msg' }, f.message),
        h('div', { class: 'gen-error__actions' },
          f.code === 'unauthorized'
            ? h('button', { class: 'gen-btn gen-btn--dark', type: 'button', onclick: () => askForKey('Wklej poprawny klucz dostępu i zapisz.') }, 'Zmień klucz')
            : h('button', { class: 'gen-btn gen-btn--dark', type: 'button', onclick: () => void generate(f.items, f.settings, f.mode) }, 'Spróbuj ponownie'),
          results.length ? h('button', { class: 'gen-btn gen-btn--line', type: 'button', onclick: () => { failure = null; activeId ??= results[0].id; paintStage(); renderGallery(); } }, 'Pokaż ostatni wynik') : null)));
      setGlow(null, f.settings.style);
    } else if (r) {
      state = 'result';
      if (live?.dataset.id !== r.id) {
        setFrameRatio(r.iw, r.ih);
        const fresh = freshId === r.id;
        swapState(h('figure', { class: `gen-state gen-shot${fresh ? ' is-new' : ''}`, 'data-id': r.id },
          fresh && freshImg ? freshImg : shotImg(r),
          h('button', { class: 'gen-shot__zoom', type: 'button', 'aria-label': 'Powiększ aranżację', title: 'Powiększ', onclick: () => zoom(r) }, h('span', null, icon(I.enlarge)))),
          fresh ? 1700 : 480);
      }
      setGlow(r.thumb || null, r.settings.style);
    } else if (sel.items.length) {
      state = 'ready';
      const { w, h: hh } = ratioOf(s.aspect);
      setFrameRatio(w, hh);
      if (live?.classList.contains('gen-ready')) updateReady(live, sel.items, s);
      else swapState(canvasEl('ready', sel.items, s, false));
      setGlow(null, s.style);
    } else {
      const { w, h: hh } = ratioOf(s.aspect);
      setFrameRatio(w, hh);
      swapState(null);
      setGlow(null);
    }
    // pusty kadr to to samo płótno: bierze paletę stylu i światło z panelu; znika dopiero pod nowym stanem
    palette(s.style).forEach((c, i) => empty.style.setProperty(`--s${i + 1}`, c));
    empty.dataset.light = s.light;
    empty.inert = state !== 'empty';
    if (state === 'empty') empty.hidden = false;
    else if (!empty.hidden) {
      if (reduced()) empty.hidden = true;
      else window.setTimeout(() => { if (frame.dataset.state !== 'empty') empty.hidden = true; }, 480);
    }
    frame.dataset.state = state;
    stage.classList.toggle('has-result', state === 'result');
    paintResultBar(state === 'result' ? r : null);
  }
  // decoding="sync": przy asynchronicznym dekodowaniu przeglądarka pomija obraz na klatkę, gdy kadr zmienia rozmiar
  // (pasek wyniku pod sceną), i zdjęcie albo meble znikają na mgnienie
  const shotImg = (r: Result) => h('img', { class: 'gen-shot__img', src: r.image, alt: altOf(r), width: r.iw, height: r.ih, decoding: 'sync' }) as HTMLImageElement;
  /** Zmiana w panelu: scena wraca do nowego kadru (albo odświeża makietę, jeśli już ją pokazuje). */
  function showDraft() {
    if (busy) return;
    const was = activeId;
    activeId = null;
    failure = null;
    captionOpen = false;
    paintStage();
    if (was) renderGallery();
  }
  /** Gotowe zdjęcie na cały ekran (sprawdzenie szczegółów przed publikacją); klik albo Esc zamyka. */
  function zoom(r: Result) {
    const back = document.activeElement as HTMLElement | null;
    const dlg = h('dialog', { class: 'gen-zoom', 'aria-label': 'Powiększenie aranżacji' },
      h('img', { src: r.image, alt: altOf(r), width: r.iw, height: r.ih }),
      h('button', { class: 'gen-zoom__close', type: 'button', 'aria-label': 'Zamknij powiększenie', title: 'Zamknij' }, icon(I.x))) as HTMLDialogElement;
    dlg.addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', () => { dlg.remove(); document.documentElement.classList.remove('gen-zoomed'); back?.focus({ preventScroll: true }); });
    document.body.append(dlg);
    document.documentElement.classList.add('gen-zoomed');
    dlg.showModal();
  }
  const collectionsOf = (r: { items: PickItem[] }) => unique(r.items.map(i => i.cn));
  const altOf = (r: Result) => `Aranżacja: ${listJoin(r.items.map(i => i.name))}, ${lowerFirst(opt(B.rooms, r.settings.room).label)}, styl ${lowerFirst(opt(B.styles, r.settings.style).label)}`;
  const metaOf = (r: Result) => {
    const fmt = opt(B.formats, r.settings.aspect);
    return [collectionsOf(r).join(', '), opt(B.rooms, r.settings.room).label, opt(B.styles, r.settings.style).label, `${fmt.label} ${fmt.ratio}`, timeOf(r.created)];
  };

  function paintResultBar(r: Result | null) {
    resultBar.hidden = !r;
    if (!r) { caption.hidden = true; return; }
    const m = metaOf(r);
    resultMeta.replaceChildren(h('b', null, m[0]), h('span', null, m.slice(1).join(' · ')));
    caption.hidden = !captionOpen;
    resultBar.querySelector('[data-act="caption"]')?.setAttribute('aria-expanded', String(captionOpen));
    if (captionOpen) paintCaption(r);
  }
  function closeCaption() {
    if (!captionOpen) return;
    captionOpen = false;
    paintStage();
    resultBar.querySelector<HTMLElement>('[data-act="caption"]')?.focus({ preventScroll: true });
  }
  captionClose.addEventListener('click', closeCaption);
  resultBar.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-act]');
    const r = active();
    if (!b || !r) return;
    act(b.dataset.act!, r, b);
  });

  // ----- akcje wyniku (pod sceną i w galerii) -------------------------------------------------------------------
  const deleteArmed = new Map<string, number>();
  function act(what: string, r: Result, btn?: HTMLButtonElement) {
    if (what === 'download') void download(r);
    else if (what === 'caption') {
      const was = activeId === r.id && captionOpen;
      activeId = r.id;
      failure = null;
      captionOpen = !was;
      paintStage();
      renderGallery();
      if (captionOpen) {
        caption.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
        captionText.focus({ preventScroll: true });
      }
    } else if (what === 'again') void generate(r.items, r.settings, r.mode);
    else if (what === 'use') {
      sel.items = r.items.map(x => ({ ...x }));
      sel.mode = r.mode;
      applySettings(r.settings);
      renderTiles();
      saveState();
      showDraft();
      say('Meble i ustawienia wczytane do panelu.');
      if (matchMedia('(max-width: 63.99rem)').matches) $('[data-gen-panel]').scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
    } else if (what === 'delete') {
      // pierwsze kliknięcie pyta, drugie (w ciągu 4 s) usuwa
      if (!deleteArmed.has(r.id) && btn) {
        const label = btn.querySelector('.gen-act__text');
        const old = label?.textContent ?? '';
        if (label) label.textContent = 'Na pewno?';
        btn.classList.add('is-armed');
        deleteArmed.set(r.id, window.setTimeout(() => {
          deleteArmed.delete(r.id);
          if (label) label.textContent = old;
          btn.classList.remove('is-armed');
        }, 4000));
        return;
      }
      clearTimeout(deleteArmed.get(r.id));
      deleteArmed.delete(r.id);
      results = results.filter(x => x.id !== r.id);
      void db.del(r.id);
      if (activeId === r.id) { activeId = results[0]?.id ?? null; captionOpen = false; }
      paintStage();
      renderGallery();
      say('Aranżacja usunięta.');
      (list.querySelector<HTMLElement>('.gen-thumb:not(.gen-thumb--new) .gen-thumb__open') ?? goBtn).focus({ preventScroll: true });
    } else if (what === 'show') {
      activeId = r.id;
      failure = null;
      captionOpen = false;
      paintStage();
      renderGallery();
      stage.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
    }
  }

  async function download(r: Result) {
    const name = `liveo-${unique(r.items.map(i => slugify(i.c))).slice(0, 3).join('-')}-${slugify(r.settings.style)}-${dayOf(r.created)}-${r.seq}.jpg`;
    let blob: Blob;
    try {
      blob = await (await fetch(r.image)).blob();
      if (blob.type !== 'image/jpeg') blob = await toJpeg(r.image);
    } catch {
      say('Nie udało się przygotować pliku.');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name, hidden: true });
    document.body.append(a);
    (a as HTMLAnchorElement).click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    say(`Pobieranie: ${name}`);
  }
  const toJpeg = (src: string) => new Promise<Blob>((ok, bad) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d');
      if (!g) return bad(new Error('canvas'));
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0);
      c.toBlob(b => (b ? ok(b) : bad(new Error('jpeg'))), 'image/jpeg', 0.92);
    };
    img.onerror = () => bad(new Error('img'));
    img.src = src;
  });

  // ----- opis posta --------------------------------------------------------------------------------------------
  function captions(r: Result) {
    const s = r.settings;
    const room = opt(B.rooms, s.room), style = opt(B.styles, s.style), light = opt(B.lights, s.light);
    const colls = unique(r.items.map(i => i.c)).map(c => r.items.find(i => i.c === c)!);
    const names = listJoin(colls.map(c => c.cn));
    // rodzaje mebli: ten sam rodzaj dwa razy → liczba mnoga („witryny”)
    const kinds = new Map<string, { n: number; tp: string }>();
    for (const it of r.items) { const k = kinds.get(it.kind); kinds.set(it.kind, { n: (k?.n ?? 0) + 1, tp: it.tp }); }
    const kindList = [...kinds].map(([kind, k]) => (k.n > 1 ? lowerFirst(k.tp) : lowerFirst(kind)));
    const many = r.items.length > 1;
    const colours = unique(r.items.map(i => i.color));
    const inColour = colours.length === 1 ? ` w kolorze ${colourText(colours[0])}` : '';
    const roomStyle = `${room.label} ${style.in}`;
    const links = colls.filter(c => c.curl).map(c => `Kolekcja ${c.cn}: https://liveomeble.pl/kolekcje/${c.c}/`);
    const tags = unique(['#liveo', '#meble', `#${room.tag}`, `#${style.tag}`, '#wnetrza']).join(' ');
    const tail = (...lines: string[]) => [...lines.filter(Boolean), links.join('\n'), tags].filter(Boolean).join('\n\n');

    const short = tail(`${roomStyle} z meblami ${names}: ${listJoin(kindList)}${inColour}.`);
    const lead = `${roomStyle}, ${light.phrase}.`;
    const body = colls.length > 1
      ? `${upperFirst(listJoin(kindList))} z kolekcji ${names} łączą się w jedno spokojne wnętrze.`
      : many
        ? `${upperFirst(listJoin(kindList))} z kolekcji ${names}${inColour} tworzą spójny komplet: meble z jednej kolekcji łatwo zestawić w gotowe wnętrze.`
        : `${upperFirst(kindList[0])} z kolekcji ${names}${inColour} gra tu główną rolę.`;
    const long = tail(`${lead} ${body}`, 'Meble Liveo kupisz w salonach partnerskich w całej Polsce.');
    const uniqueKinds = unique(r.items.map(i => lowerFirst(i.kind)));
    const question = uniqueKinds.length > 1
      ? `${upperFirst(listJoin(uniqueKinds, ' czy '))}: od którego mebla zaczynacie urządzanie ${room.gen}? Dajcie znać w komentarzu.`
      : `${upperFirst(uniqueKinds[0])}${inColour} pasuje do waszego wnętrza? Dajcie znać w komentarzu.`;
    const ask = tail(`${roomStyle} z meblami ${names}. ${question}`);
    return { short, long, ask };
  }
  function paintCaption(r: Result) {
    const c = captions(r);
    captionText.value = c[captionVariant];
    copyOk.textContent = '';
    caption.querySelectorAll<HTMLInputElement>('input[name="wariant"]').forEach(x => { x.checked = x.value === captionVariant; });
  }
  caption.addEventListener('change', e => {
    const t = e.target as HTMLInputElement;
    if (t.name !== 'wariant') return;
    captionVariant = t.value as typeof captionVariant;
    const r = active();
    if (r) paintCaption(r);
  });
  copyBtn.addEventListener('click', async () => {
    const text = captionText.value;
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      try { captionText.select(); ok = document.execCommand('copy'); } catch { ok = false; }
    }
    copyOk.textContent = ok ? 'Skopiowano do schowka.' : 'Nie udało się skopiować. Zaznacz tekst i skopiuj ręcznie.';
    copyOk.className = `gen-caption__ok${ok ? '' : ' is-error'}`;
  });

  // ----- ostatnie aranżacje: pasek miniatur pod sceną (akcje wyniku są w pasku nad nim) -----------------------------
  function renderGallery() {
    gallery.hidden = !results.length;
    galleryCount.textContent = `${results.length} z ${KEEP}`;
    const draft = !activeId && !failure;
    list.replaceChildren(
      h('li', { class: `gen-thumb gen-thumb--new${draft ? ' is-active' : ''}` },
        h('button', { class: 'gen-thumb__open', type: 'button', 'aria-label': 'Nowy kadr', title: 'Nowy kadr', 'aria-pressed': String(draft), onclick: () => { showDraft(); renderGallery(); } }, icon(I.plus))),
      ...results.map(r => {
        const on = r.id === activeId && !failure;
        const meta = metaOf(r);
        return h('li', { class: `gen-thumb${on ? ' is-active' : ''}` },
          h('button', { class: 'gen-thumb__open', type: 'button', 'aria-label': `Pokaż na podglądzie: ${meta.slice(0, 3).join(', ')}, ${meta[4]}`, title: `${meta.slice(0, 3).join(' · ')} · ${meta[4]}`, 'aria-pressed': String(on), onclick: () => act('show', r) },
            h('img', { src: r.thumb || r.image, alt: '', width: r.iw, height: r.ih, loading: 'lazy', decoding: 'async' })));
      }));
    resultBar.querySelectorAll<HTMLButtonElement>('[data-act="again"]').forEach(b => { b.disabled = !!busy; });
  }
  /** Starsze wyniki bez miniatury: po jednej, w tle; miniatura trafia też do IndexedDB. */
  async function backfillThumbs() {
    for (const r of results.filter(x => !x.thumb)) {
      const { thumb } = await inspect(r.image);
      if (!thumb || !results.includes(r)) continue;
      r.thumb = thumb;
      void db.put(r);
      renderGallery();
      if (r.id === activeId && frame.dataset.state === 'result') setGlow(thumb);
    }
  }

  // ----- start -------------------------------------------------------------------------------------------------
  try {
    store.del(STATE_STORE); // stan z localStorage sprzed 21.12.2026 (przechodził na każde następne wejście)
    const saved = JSON.parse(tab.get(STATE_STORE) || 'null');
    if (saved && Array.isArray(saved.items)) {
      sel.items = saved.items.filter((x: PickItem) => x && typeof x.id === 'string' && typeof x.img === 'string').slice(0, B.maxSet);
      sel.mode = saved.mode === 'collection' && sel.items.length ? 'collection' : 'manual';
      if (sel.mode === 'manual') sel.items = sel.items.slice(0, B.max);
    }
    if (saved?.settings) applySettings(saved.settings);
  } catch { /* stan z innej wersji: zaczynamy od zera */ }
  paintNote();
  renderTiles();
  paintKey();
  paintStage();
  renderGallery();
  root.classList.add('is-ready');
  void db.all().then(all => {
    if (!all?.length) return;
    const known = new Set(results.map(r => r.id));
    const sorted = [...results, ...all.filter(r => r && r.id && !known.has(r.id) && typeof r.image === 'string')].sort((a, b) => b.created - a.created);
    for (const old of sorted.slice(KEEP)) void db.del(old.id);
    results = sorted.slice(0, KEEP);
    // bez automatycznego wyboru ostatniego wyniku: scena zostaje przy nowym kadrze, wyniki czekają w galerii
    paintStage();
    renderGallery();
    void backfillThumbs();
  });
}

