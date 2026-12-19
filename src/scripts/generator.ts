// Generator aranżacji (/generator/): meble z okna katalogu (scripts/catalog-picker.ts), ustawienia sceny, generowanie
// w Workerze doradcy (POST …/generator z kluczem dostępu), galeria ostatnich 12 wyników w IndexedDB, opisy postów.
// Bez analityki i ciasteczek; jedyne zapytania poza stroną idą do Workera. Klucz w localStorage, nigdy w konsoli.
import { CHAT_URL } from '../config';
import { estimateProgress, loadBar, rememberMs, setLoadBar, typicalMs } from '../lib/load-progress';
import { openCatalogPicker, pieces, type CatalogData, type PickItem, type PickMode } from './catalog-picker';

type Opt = { v: string; label: string; loc?: string; gen?: string; in?: string; tag?: string; phrase?: string; ratio?: string };
type Boot = {
  catalogUrl: string; max: number; maxSet: number;
  rooms: Opt[]; styles: Opt[]; lights: Opt[]; formats: Opt[];
};
type Settings = { room: string; style: string; light: string; aspect: string; quality: string; note: string };
type Result = {
  id: string; created: number; seq: number; image: string; iw: number; ih: number; model: string; ms: number;
  items: PickItem[]; mode: PickMode; settings: Settings;
};

const KEY_STORE = 'liveo-generator-key';
const STATE_STORE = 'liveo-generator-state';
const DB_NAME = 'liveo-generator';
const DB_STORE = 'wyniki';
const KEEP = 12;
const TIMEOUT_MS = 240_000;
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
const icon = (paths: string, cls = 'gen-ico') => {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths}</svg>`;
  return t.content.firstElementChild as SVGElement;
};
const I = {
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  text: '<path d="M5 6h14M5 11h14M5 16h9"/>',
  again: '<path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5"/>',
  use: '<path d="M4 7h10M4 12h7M4 17h10M17 9l3 3-3 3"/>',
  trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>',
  check: '<path d="M5 12.5 10 17 19 7.5"/>',
};
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* pamięć przeglądarki niedostępna */ } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* jw. */ } },
};
const lowerFirst = (s: string) => (s ? s[0].toLocaleLowerCase('pl') + s.slice(1) : s);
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
const colourText = (label: string) => lowerFirst(label.replace(/\s*\/\s*/g, ' i '));

/** Zdjęcie mebla jako data URL (Worker dostaje obrazy w treści zapytania). */
async function toDataUrl(src: string) {
  const res = await fetch(src);
  if (!res.ok) throw new GenError('image', ERRORS.image);
  const blob = await res.blob();
  return await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = bad; r.readAsDataURL(blob); });
}
const imageSize = (src: string) => new Promise<{ w: number; h: number }>(ok => {
  const img = new Image();
  img.onload = () => ok({ w: img.naturalWidth || 4, h: img.naturalHeight || 5 });
  img.onerror = () => ok({ w: 0, h: 0 });
  img.src = src;
});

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
  const need = $('[data-gen-need]');
  const keySaved = $('[data-gen-key-saved]');
  const keyForm = $<HTMLFormElement>('[data-gen-key-form]');
  const keyInput = $<HTMLInputElement>('#gen-key-input');
  const keyMsg = $('[data-gen-key-msg]');
  const keyChange = $<HTMLButtonElement>('[data-gen-key-change]');
  const keyCancel = $<HTMLButtonElement>('[data-gen-key-cancel]');
  const stage = $('[data-gen-stage]');
  const stageTitle = $('#gen-podglad');
  const frame = $('[data-gen-frame]');
  const empty = $('[data-gen-empty]');
  const formatLabel = $('[data-gen-format-label]');
  const resultBar = $('[data-gen-result]');
  const resultMeta = $('[data-gen-result-meta]');
  const caption = $('[data-gen-caption]');
  const captionText = $<HTMLTextAreaElement>('[data-gen-caption-text]');
  const copyBtn = $<HTMLButtonElement>('[data-gen-copy]');
  const copyOk = $('[data-gen-copy-ok]');
  const gallery = $('[data-gen-gallery]');
  const list = $('[data-gen-list]');
  const galleryCount = $('[data-gen-gallery-count]');
  const live = $('[data-gen-live]');

  const sel = { items: [] as PickItem[], mode: 'manual' as PickMode };
  let results: Result[] = [];
  let activeId: string | null = null;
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
  const saveState = () => store.set(STATE_STORE, JSON.stringify({ items: sel.items, mode: sel.mode, settings: settings() }));
  const paintNote = () => { noteCount.textContent = `${note.value.length} / 300`; };
  // zmiana ustawień: pusty podgląd od razu pokazuje wybrany format (wynik i generowanie mają własny)
  form.addEventListener('change', () => { saveState(); if (frame.dataset.state === 'empty') paintStage(); else paintFormat(); });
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
    tiles.classList.toggle('is-six', slots > 4);
    tiles.replaceChildren(...Array.from({ length: slots }, (_, i) => {
      const it = sel.items[i];
      if (!it) {
        return h('li', { class: 'gen-tile is-empty' },
          h('button', { class: 'gen-tile__add', type: 'button', 'data-slot': i, onclick: () => openPicker({ slot: i, kind: 'slot' }) },
            h('span', { class: 'gen-tile__plus', 'aria-hidden': 'true' }, '+'),
            h('span', { class: 'gen-tile__label' }, 'Dodaj mebel')));
      }
      return h('li', { class: 'gen-tile' },
        h('button', { class: 'gen-tile__open', type: 'button', 'data-slot': i, 'aria-label': `${it.name}, ${it.color}. Zmień w katalogu`, onclick: () => openPicker({ slot: i, kind: 'slot' }) },
          h('span', { class: 'gen-tile__media' }, h('img', { src: it.img, alt: '', width: it.w, height: it.h, decoding: 'async' })),
          h('span', { class: 'gen-tile__text', 'aria-hidden': 'true' },
            h('span', { class: 'gen-tile__name' }, it.kind),
            h('span', { class: 'gen-tile__code' }, it.code),
            h('span', { class: 'gen-tile__color' }, h('i', { style: `--c1:${it.hex[0] ?? '#d6cfc5'};--c2:${it.hex[1] ?? it.hex[0] ?? '#d6cfc5'}` }), colourShort(it.color)))),
        h('button', { class: 'gen-tile__x', type: 'button', 'aria-label': `Usuń: ${it.name}`, title: 'Usuń', onclick: () => removeItem(i) }, icon(I.x)));
    }));
    count.textContent = `${n} z ${slots}`;
    changeBtn.hidden = !n;
    clearBtn.hidden = !n;
    paintGo();
    paintSteps();
  }
  /** Pusty podgląd prowadzi przez kroki: po wyborze mebli pierwszy krok jest odhaczony i mówi, co wybrano. */
  const step1 = $('[data-gen-step="1"]');
  const step1Text = step1.querySelector<HTMLElement>('[data-gen-step-text]')!;
  const step1Default = step1Text.textContent || '';
  const openBtn = $<HTMLButtonElement>('[data-gen-open]');
  function paintSteps() {
    const n = sel.items.length;
    step1.classList.toggle('is-done', n > 0);
    step1Text.textContent = n ? `${upperFirst(pieces(n))}: ${listJoin(unique(sel.items.map(i => lowerFirst(i.kind))))}.` : step1Default;
    openBtn.textContent = n ? 'Zmień meble' : 'Otwórz katalog';
  }
  function removeItem(i: number) {
    const it = sel.items[i];
    sel.items.splice(i, 1);
    if (!sel.items.length) sel.mode = 'manual';
    renderTiles();
    saveState();
    if (it) say(`Usunięto: ${it.name}.`);
    (tiles.querySelector<HTMLElement>(`[data-slot="${Math.min(i, sel.items.length)}"]`) ?? tiles.querySelector<HTMLElement>('button'))?.focus();
  }
  clearBtn.addEventListener('click', () => {
    sel.items = []; sel.mode = 'manual';
    renderTiles(); saveState(); say('Wybór mebli wyczyszczony.');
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
      room: { value: room.v, label: room.label },
      kicker: 'Meble do aranżacji',
      title: 'Katalog Liveo',
      labels: { save: 'Zapisz wybór', saveAndGo: 'Zapisz i generuj' },
      onSave: (items, info) => {
        sel.items = items;
        sel.mode = items.length ? info.mode : 'manual';
        renderTiles();
        saveState();
        say(items.length ? `Wybrane meble: ${items.length}.` : 'Wybór mebli wyczyszczony.');
        if (info.go) window.setTimeout(() => void generate(sel.items, settings(), sel.mode), 0);
      },
      returnFocus: () => {
        if (lastOpener.kind === 'change' && !changeBtn.hidden) return changeBtn;
        if (lastOpener.kind === 'empty' && !empty.hidden) return $('[data-gen-open]');
        return tiles.querySelector<HTMLElement>(`[data-slot="${Math.min(lastOpener.slot, Math.max(0, slotsNow() - 1))}"]`) ?? tiles.querySelector<HTMLElement>('button');
      },
    });
  }

  // ----- przycisk „Generuj” --------------------------------------------------------------------------------------
  function paintGo() {
    goBtn.disabled = !!busy || !sel.items.length;
    goBtn.setAttribute('aria-busy', String(!!busy));
    goText.textContent = busy ? 'Generuję…' : 'Generuj aranżację';
    need.hidden = !!sel.items.length || !!busy;
  }
  goBtn.addEventListener('click', () => void generate(sel.items, settings(), sel.mode));

  // ----- generowanie ---------------------------------------------------------------------------------------------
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
        // bad_request: krótki opis z Workera („od 1 do 6 mebli”) jako zdanie
        const msg = code === 'bad_request' ? (workerMsg ? upperFirst(workerMsg.trim()).replace(/([^.!?…])$/, '$1.') : ERRORS.bad_request) : ERRORS[code] ?? ERRORS.unavailable;
        throw new GenError(code, msg);
      }
      const image = data.image as string;
      clearInterval(busy.timer);
      rememberMs('generator', Date.now() - busy.started);
      setLoadBar(frame.querySelector('.gen-busy .load-bar'), 1);
      const [size] = await Promise.all([imageSize(image), new Promise(r => setTimeout(r, 350))]); // pełny pasek widać chwilę
      const [aw, ah] = s.aspect.split(':').map(Number);
      const created = Date.now();
      const day = dayOf(created);
      const seq = 1 + Math.max(0, ...results.filter(r => dayOf(r.created) === day).map(r => r.seq));
      const r: Result = {
        id: `${created.toString(36)}-${Math.random().toString(36).slice(2, 7)}`, created, seq, image,
        iw: size.w || aw * 100, ih: size.h || ah * 100,
        model: typeof data.model === 'string' ? data.model : '', ms: typeof data.ms === 'number' ? data.ms : Math.round(performance.now() - t0),
        items: busy.items, mode, settings: s,
      };
      results = [r, ...results];
      activeId = r.id;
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
      paintGo();
      paintStage();
      renderGallery();
    }
  }
  function paintProgress() {
    if (busy) setLoadBar(frame.querySelector('.gen-busy .load-bar'), estimateProgress(Date.now() - busy.started, busy.typ));
  }

  // ----- scena: pusty stan, generowanie, wynik, błąd -------------------------------------------------------------
  const ratioOf = (aspect: string) => { const [w, h] = aspect.split(':').map(Number); return w && h ? { w, h } : { w: 4, h: 5 }; };
  function setFrameRatio(w: number, h: number) {
    frame.style.setProperty('--ar', `${w} / ${h}`);
    frame.style.setProperty('--arn', String(w / h));
    frame.dataset.shape = w / h > 1.2 ? 'wide' : w / h < 0.7 ? 'tall' : 'mid';
  }
  const active = () => results.find(r => r.id === activeId) ?? null;
  function paintFormat() {
    const fmt = opt(B.formats, radio('aspect'));
    formatLabel.textContent = `${fmt.label} · ${fmt.ratio}`;
  }
  function paintStage() {
    const s = settings();
    paintFormat();
    frame.querySelectorAll('.gen-state').forEach(el => el.remove());
    const r = active();
    let state: 'empty' | 'busy' | 'error' | 'result' = 'empty';
    if (busy) {
      state = 'busy';
      const { w, h: hh } = ratioOf(busy.settings.aspect);
      setFrameRatio(w, hh);
      frame.append(h('div', { class: 'gen-state gen-busy' },
        h('div', { class: 'gen-busy__shine', 'aria-hidden': 'true' }),
        h('div', { class: 'gen-busy__body' },
          h('p', { class: 'gen-busy__title' }, 'Generuję aranżację'),
          loadBar('Postęp generowania', estimateProgress(Date.now() - busy.started, busy.typ)),
          h('ul', { class: 'gen-busy__items', 'aria-label': 'Meble w kadrze' },
            busy.items.map(it => h('li', null, h('img', { src: it.img, alt: it.name, width: it.w, height: it.h, decoding: 'async' })))))));
    } else if (failure) {
      state = 'error';
      const { w, h: hh } = ratioOf(failure.settings.aspect);
      setFrameRatio(w, hh);
      const f = failure;
      frame.append(h('div', { class: 'gen-state gen-error', role: 'alert' },
        icon(I.alert, 'gen-ico gen-error__ico'),
        h('p', { class: 'gen-error__title' }, 'Nie udało się wygenerować'),
        h('p', { class: 'gen-error__msg' }, f.message),
        h('div', { class: 'gen-error__actions' },
          f.code === 'unauthorized'
            ? h('button', { class: 'gen-btn gen-btn--dark', type: 'button', onclick: () => askForKey('Wklej poprawny klucz dostępu i zapisz.') }, 'Zmień klucz')
            : h('button', { class: 'gen-btn gen-btn--dark', type: 'button', onclick: () => void generate(f.items, f.settings, f.mode) }, 'Spróbuj ponownie'),
          r ? h('button', { class: 'gen-btn gen-btn--line', type: 'button', onclick: () => { failure = null; paintStage(); } }, 'Pokaż ostatni wynik') : null)));
    } else if (r) {
      state = 'result';
      setFrameRatio(r.iw, r.ih);
      frame.append(h('figure', { class: 'gen-state gen-shot' },
        h('img', { class: 'gen-shot__img', src: r.image, alt: altOf(r), width: r.iw, height: r.ih, decoding: 'async' })));
    } else {
      const { w, h: hh } = ratioOf(s.aspect);
      setFrameRatio(w, hh);
    }
    empty.hidden = state !== 'empty';
    frame.dataset.state = state;
    stage.classList.toggle('has-result', state === 'result');
    paintResultBar(state === 'result' ? r : null);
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
      paintStage();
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
      (list.querySelector<HTMLElement>('.gen-card__open') ?? goBtn).focus({ preventScroll: true });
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

  // ----- galeria -----------------------------------------------------------------------------------------------
  const actBtn = (what: string, label: string, ico: string, r: Result, extra: Record<string, unknown> = {}) =>
    h('button', { class: `gen-act gen-act--${what}`, type: 'button', 'data-act': what, onclick: (e: Event) => act(what, r, e.currentTarget as HTMLButtonElement), ...extra },
      icon(ico), h('span', { class: 'gen-act__text' }, label));
  function renderGallery() {
    gallery.hidden = !results.length;
    galleryCount.textContent = `${results.length} z ${KEEP}`;
    list.replaceChildren(...results.map(r => {
      const on = r.id === activeId && !failure && !busy;
      const meta = metaOf(r);
      return h('li', { class: `gen-card${on ? ' is-active' : ''}` },
        h('button', { class: 'gen-card__open', type: 'button', 'aria-label': `Pokaż na podglądzie: ${meta.slice(0, 3).join(', ')}, ${meta[4]}`, 'aria-pressed': String(on), onclick: () => act('show', r) },
          h('span', { class: 'gen-card__mat' }, h('img', { src: r.image, alt: '', width: r.iw, height: r.ih, loading: 'lazy', decoding: 'async' })),
          on ? h('span', { class: 'gen-card__flag' }, 'Na podglądzie') : null),
        h('p', { class: 'gen-card__meta' }, h('b', null, meta[0]), h('span', null, `${meta[1]} · ${meta[2]}`), h('span', null, `${meta[3]} · ${meta[4]}`)),
        h('div', { class: 'gen-card__acts' },
          actBtn('download', 'Pobierz', I.down, r),
          actBtn('caption', 'Opis posta', I.text, r),
          actBtn('again', 'Jeszcze raz', I.again, r, { disabled: !!busy }),
          actBtn('use', 'Użyj ustawień', I.use, r),
          actBtn('delete', 'Usuń', I.trash, r)));
    }));
    resultBar.querySelectorAll<HTMLButtonElement>('[data-act="again"]').forEach(b => { b.disabled = !!busy; });
  }

  // ----- start -------------------------------------------------------------------------------------------------
  try {
    const saved = JSON.parse(store.get(STATE_STORE) || 'null');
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
    if (!activeId) activeId = results[0]?.id ?? null;
    paintStage();
    renderGallery();
  });
}

