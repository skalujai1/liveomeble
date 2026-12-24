// Pełny doradca wnętrz (/doradca-wnetrz/): cztery kroki — zdjęcie, pokój i kolory, komplety, gdzie kupić.
// Dobór mebli i rozumienie poleceń: te same moduły co mały czat (liveo-assistant/widget/recommender.js).
// Analiza zdjęcia (engine.js: MobileCLIP + paleta barw) ładuje się dopiero przy pierwszym zdjęciu,
// z kopii widżetu w /liveo-assistant/widget/ (tools/sync-assistant.mjs) i działa w przeglądarce. Poza nią zdjęcie wychodzi
// tylko przez sendPhoto: za zgodą, gdy w studiu jest już mebel (perspektywa pokoju), i do wizualizacji.
// Czat przekazuje tu zdjęcie, analizę i komplet przez sessionStorage „lv-advisor” (liveo-assistant.js, handoff()).
// Strona mebla przekazuje mebel i kolor w adresie (?mebel=<id z katalogu>): mebel czeka na zdjęcie pokoju i trafia prosto do studia.
import {
  ROOMS, TYPES, prefsFromAnalysis, recommendSets, recommendByType, explainSet, formatPrice, parseQuery, catalogSummary, hasPrices,
} from '../../liveo-assistant/widget/recommender.js';

type Room = { slug: string; name: string; accusative: string; genitive: string };
import { track } from './analytics';
import type { CatalogData, PickItem } from './catalog-picker';
import { discountPercent } from '../lib/pricing.js';
import { estimateProgress, loadBar, rememberMs, setLoadBar, typicalMs } from '../lib/load-progress';
import { normalizePostcode } from '../lib/locator.js';
import { guessPostcode, postcodeConsent, rememberPostcode } from '../lib/postcode-guess';
import { cutout } from '../lib/cutout.js';
import { eraseMask, patchPhoto } from '../lib/erase-piece.js';
import { stepHistory } from '../lib/step-history.js';
import {
  DEFAULT_CAMERA, SCALE_LIMITS, TOUCH_CM, WALL_HOLD_CM, basePoint, clampAnchor, cleanCamera, cropBack, describeBox, dimsFor, elevationFor, frameFor, freeSpot,
  freeStanding, guideSvg, insideRoom, keepInFrame, keepTouching, moveBy, nearestInLine, normTurn, placeAt, placeBase, placeOnWall, scaledCamera, shapes, snap, swapInPlace, toFrame, toWall, view,
  wallPointOf,
} from '../lib/room-box.js';

type Boot = {
  engineUrl: string; catalogUrl: string; embeddingsUrl: string; chatUrl: string; pickerUrl?: string; namesUrl?: string;
  rooms: Record<string, Room>; finishDots: Record<string, string>;
  visual?: Record<string, any>; product?: Record<string, string>; consent?: { required: string };
};
type Product = {
  id?: string; imgBig?: string; name: string; collection: string; model: string; type: string; rooms?: string[]; price: number | null; regular: number | null;
  lowest30?: number | null; url: string; img: string; color?: { label: string } | null; dims?: string;
};
type Catalog = { products: Product[]; collections: Record<string, string> };
type Set_ = { collection: string; color: { label: string } | null; items: Product[]; all?: Product[]; total: number };
// bryła mebla na zdjęciu (src/lib/room-box.js): kotwica w % zdjęcia, obrót, wymiary w cm, wysokość nad podłogą
type Box = { ax: number; ay: number; turn: number; w: number; h: number; d: number; e?: number };
type Cam = { horizon: number; height: number; fov: number; vp: number; walls?: { back: number[] | null; left: number[] | null; right: number[] | null } };
type View = ReturnType<typeof view>;
type Frame = ReturnType<typeof frameFor>;

const HANDOFF_KEY = 'lv-advisor';
// Stan doradcy na czas karty przeglądarki: po wejściu w mebel i powrocie strzałką „wstecz” wraca zdjęcie, komplety i wizualizacja.
const STATE_KEY = 'lv-advisor-state';
const BUDGETS = [500, 800, 1000, 1500, 2000];
const PLACES: Record<string, string> = {
  podjazd: 'podjazd', budynek: 'budynek z zewnątrz', ogrod: 'ogród albo taras', samochod: 'samochód lub ulicę', krajobraz: 'krajobraz',
};
const OBJECTS: Record<string, string> = {
  osoba: 'Widzę na zdjęciu osobę, ale nie widzę wnętrza.',
  zwierze: 'Na tym zdjęciu jest zwierzę, ale nie widzę wnętrza.',
  jedzenie: 'To zdjęcie jedzenia, a nie pomieszczenia.',
  dokument: 'To wygląda na dokument, rysunek albo zrzut ekranu. Do takiego zdjęcia nie dobiorę mebli.',
};

// ---------------------------------------------------------------------------
function h(tag: string, attrs?: Record<string, any> | null, ...kids: any[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const bold = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const locative = (words: string[]) => words.map(w => w.replace(/e$/, 'ych')).join(', ');
const slugOf = (collection: string) => collection.toLocaleLowerCase('pl');
const pieces = (n: number) => `${n} ${n === 1 ? 'mebel' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'meble' : 'mebli'}`;

export function initAdvisor() {
  const root = document.querySelector<HTMLElement>('[data-advisor]');
  const bootEl = root?.querySelector('script[data-advisor-boot]');
  if (!root || !bootEl) return;
  const boot: Boot = JSON.parse(bootEl.textContent || '{}');
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const $$ = <T extends HTMLElement = HTMLElement>(sel: string) => [...root.querySelectorAll<T>(sel)];

  const nav = $('.advisor-steps');
  const tabs = $$<HTMLButtonElement>('[data-step-tab]');
  const panels = $$('[data-panel]');
  const labels = tabs.map(t => t.querySelector('.advisor-steps__label')!.lastChild!.textContent || '');
  const fileInput = $<HTMLInputElement>('[data-file]');
  const cameraInput = $<HTMLInputElement>('[data-camera]');
  const drop = $('[data-drop]');
  const dropError = $('[data-drop-error]');
  const progress = $('[data-progress]');
  const seenLead = $('[data-seen-lead]');
  const seenForm = $('[data-seen-form]');
  const problem = $('[data-problem]');
  const showSetsBtn = $<HTMLButtonElement>('[data-show-sets]');
  const results = $('[data-results]');
  const fRoom = $<HTMLSelectElement>('[data-f-room]');
  const fBudget = $<HTMLSelectElement>('[data-f-budget]');
  const fType = $<HTMLSelectElement>('[data-f-type]');
  const fCheaper = $<HTMLInputElement>('[data-f-cheaper]');
  const askForm = $<HTMLFormElement>('[data-ask]');
  const askReply = $('[data-ask-reply]');
  const isTouch = matchMedia('(pointer: coarse)').matches;

  const S = {
    step: 0, reached: 0,
    photo: null as string | null,
    analysis: null as any,
    room: null as string | null,
    tone: 0,
    maxPrice: null as number | null,
    cheaper: false,
    type: '',
    main: null as string | null,
    /** Kolekcja rozwinięta na liście pod narzędziem (null: wszystkie zwinięte). */
    open: null as string | null,
    skip: new Set<string>(),
    alts: 2,
    ai: [] as { role: 'user' | 'assistant'; content: string }[],
  };
  // Mebel przekazany ze strony mebla (?mebel=): czeka na zdjęcie pokoju i trafia do studia jako pierwszy (niżej: startWithWant)
  let want: Product | null = null;
  const W = boot.product || {};

  // ----- dane i silnik (leniwie) ------------------------------------------------
  let productsCache: Product[] = [];
  let collectionsCache: Record<string, string> = {};
  let catalogP: Promise<Catalog> | null = null;
  // Wersje /en/ i /de/: katalog doradcy jest po polsku (silnik czyta polskie nazwy), więc nazwy, kolory i wymiary do
  // wyświetlenia przychodzą z /data/doradca-nazwy.json w języku strony; bez nich (błąd sieci) zostają polskie
  const LANG = (document.documentElement.lang || 'pl').slice(0, 2);
  // Zdania o zdjęciu w wersjach obcojęzycznych: pomieszczenie z danych strony (boot.rooms, przetłumaczone przy budowie
  // wersji), styl i barwy z analizy zdjęcia (polskie słowa silnika) z tych tabel; po polsku jak dotąd.
  const roomAcc = (k: string) => (LANG === 'pl' ? ROOMS[k]?.acc : boot.rooms[k]?.accusative) ?? ROOMS[k]?.acc;
  const roomName = (k: string) => (LANG === 'pl' ? ROOMS[k]?.name : boot.rooms[k]?.accusative) ?? ROOMS[k]?.name;
  const STYLE_LOC: Record<string, Record<string, string>> = {
    en: { nowoczesnym: 'modern', skandynawskim: 'Scandinavian', 'industrialnym (loft)': 'industrial (loft)', klasycznym: 'classic', glamour: 'glamour', boho: 'boho' },
    de: { nowoczesnym: 'Modern', skandynawskim: 'Skandinavisch', 'industrialnym (loft)': 'Industrial (Loft)', klasycznym: 'Klassisch', glamour: 'Glamour', boho: 'Boho' },
    es: { nowoczesnym: 'moderno', skandynawskim: 'escandinavo', 'industrialnym (loft)': 'industrial (loft)', klasycznym: 'clásico', glamour: 'glamour', boho: 'boho' },
  };
  const PALETTE_LOC: Record<string, Record<string, string>> = {
    en: { ciepłe: 'warm', jasne: 'light', ciemne: 'dark', chłodne: 'cool', neutralne: 'neutral', stonowane: 'muted' },
    de: { ciepłe: 'warmen', jasne: 'hellen', ciemne: 'dunklen', chłodne: 'kühlen', neutralne: 'neutralen', stonowane: 'gedeckten' },
    es: { ciepłe: 'cálidos', jasne: 'claros', ciemne: 'oscuros', chłodne: 'fríos', neutralne: 'neutros', stonowane: 'apagados' },
  };
  const styleName = (label: string) => STYLE_LOC[LANG]?.[label] ?? label;
  const paletteText = (words: string[]) => (LANG === 'pl' ? locative(words) : words.map(w => PALETTE_LOC[LANG]?.[w] ?? w).join(', '));
  const LOC = new Map<string, [string, string, string]>(); // id mebla → [nazwa, kolor, wymiary]
  const colorLoc = new Map<string, string>(); // etykieta koloru z katalogu → w języku strony
  const localNames = (): Promise<Record<string, [string, string, string]>> => (LANG === 'pl' || !boot.namesUrl ? Promise.resolve({})
    : fetch(boot.namesUrl).then(r => (r.ok ? r.json() : {})).catch(() => ({})));
  const catalog = () => (catalogP ??= Promise.all([
    fetch(boot.catalogUrl).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }),
    localNames(),
  ])
    .then(([c, names]: [Catalog, Record<string, [string, string, string]>]) => {
      productsCache = c.products; collectionsCache = c.collections || {};
      for (const p of c.products) {
        const n = p.id ? names[p.id] : undefined;
        if (!Array.isArray(n)) continue;
        LOC.set(p.id!, n);
        if (p.color?.label && n[1]) colorLoc.set(p.color.label, n[1]);
      }
      return c;
    })
    .catch(err => { catalogP = null; throw err; }));
  let engineP: Promise<any> | null = null;
  const engineModule = () => (engineP ??= import(/* @vite-ignore */ boot.engineUrl).catch(err => { engineP = null; throw err; }));
  let engine: any = null;

  const availableRoom = (key: string | null | undefined, products: Product[]) =>
    !!key && !!boot.rooms[key] && products.some(p => (p.rooms?.length ? p.rooms.includes(key) : ROOMS[key]?.types.includes(p.type)));
  const roomKeyFromParam = (v: string | null) => {
    if (!v) return null;
    if (boot.rooms[v]) return v;
    return Object.keys(boot.rooms).find(k => boot.rooms[k].slug === v) ?? null;
  };

  // ----- kroki -------------------------------------------------------------------
  function canOpen(i: number) {
    if (i === 0) return true;
    if (i === 1) return S.reached >= 1;
    return !!S.room && S.reached >= i;
  }

  // Wstecz: krok do tyłu. W trakcie wizualizacji (stop != null) ten sam przycisk i przycisk przy pasku postępu ją przerywają.
  const backBtn = $<HTMLButtonElement>('[data-adv-back]');
  let stop: AbortController | null = null;
  // Jeden znacznik bieżącego zdjęcia i przebiegu. Nowe zdjęcie i „Zacznij od nowa” zaczynają nowy przebieg (newRun), więc
  // spóźniona analiza (run) i zapytania ze zdjęciem (net) niczego już nie zmieniają. Cofnięta zgoda przerywa same wysyłki (cutNet).
  let picks = 0, run = 0, net = new AbortController();
  function cutNet() {
    stop?.abort();
    stop = null;
    net.abort();
    net = new AbortController();
    camAsked = '';
  }
  function newRun(n = ++picks) {
    run = n;
    cutNet();
    status('');
  }
  function paintBack() {
    backBtn.hidden = S.step === 0 && !stop;
    backBtn.classList.toggle('is-stop', !!stop);
    backBtn.querySelector('[data-adv-back-text]')!.textContent = stop ? 'Przerwij' : 'Wstecz';
  }
  backBtn.addEventListener('click', () => {
    if (stop) { stop.abort(); return; }
    openStep(Math.max(0, S.step - 1));
  });
  // „Wstecz” w przeglądarce (na telefonie gest) cofa o krok; po „Zacznij od nowa” dalsze kroki są zamknięte
  const steps = stepHistory(window, () => S.step, k => {
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]'); // otwarte okno katalogu: „Wstecz” zamyka tylko je
    if (dialog) { dialog.close(); steps.follow(); return; }
    stop?.abort();
    openStep(canOpen(k) ? k : 0);
  });
  function openStep(i: number) {
    go(i);
    if (i === 2) renderResults();
  }

  /** `focus: false`: krok ustawia strona (wejście z linku, odtworzony stan), nie klient. */
  function go(step: number, { focus = true } = {}) {
    S.step = step;
    if (focus) steps.follow(); else steps.settle();
    paintBack();
    queueMicrotask(saveState);
    S.reached = Math.max(S.reached, step);
    panels.forEach((p, i) => { p.hidden = i !== step; });
    tabs.forEach((t, i) => {
      t.disabled = !canOpen(i);
      if (i === step) t.setAttribute('aria-current', 'step'); else t.removeAttribute('aria-current');
      t.parentElement!.classList.toggle('is-done', i < S.reached && i !== step);
    });
    nav.style.setProperty('--i', String(step));
    $('[data-step-n]').textContent = String(step + 1);
    $('[data-step-label]').textContent = labels[step];
    if (!focus) return;
    const title = panels[step].querySelector<HTMLElement>('.advisor-panel__title')!;
    toTop();
    title.focus({ preventScroll: true });
  }
  /** Nowy krok zawsze od góry strony. Po zmianie panelu strona bywa dużo krótsza i przeglądarka (zakotwiczenie przewijania,
   *  powrót z aparatu na telefonie) zostawiała widok przy pytaniach (FAQ). Od razu, po klatce i po chwili, chyba że
   *  w tym czasie ktoś sam przewija. Bez płynnego przewijania: z dołu długiej strony trwałoby za długo. */
  function toTop() {
    let own = false;
    const stop = () => { own = true; };
    const opts = { once: true, passive: true } as const;
    addEventListener('touchstart', stop, opts);
    addEventListener('wheel', stop, opts);
    addEventListener('keydown', stop, { once: true });
    const up = () => { if (!own && scrollY > 0) scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior }); };
    up();
    requestAnimationFrame(up);
    setTimeout(() => {
      up();
      removeEventListener('touchstart', stop);
      removeEventListener('wheel', stop);
      removeEventListener('keydown', stop);
    }, 400);
  }

  tabs.forEach((t, i) => t.addEventListener('click', () => {
    if (canOpen(i) && i !== S.step) openStep(i);
  }));
  root.addEventListener('click', e => {
    const el = (e.target as Element).closest<HTMLElement>('[data-go]');
    if (el) openStep(Number(el.dataset.go));
  });

  // ----- krok 1: zdjęcie albo pomieszczenie ---------------------------------------------
  // Przyciski zdjęcia są w pustym kadrze i na dole pulpitu (styles/advisor-app.css); na dotyku aparat i galeria
  // (przycisk aparatu pokazuje sam CSS, żeby układ nie skakał po wczytaniu skryptu)
  if (isTouch) {
    $$<HTMLButtonElement>('[data-pick="file"]').forEach(b => {
      const text = b.querySelector('[data-pick-text]') ?? b;
      text.textContent = b.dataset.labelTouch || text.textContent;
      b.classList.add('is-touch');
    });
    $$('[data-desktop-only]').forEach(el => { el.hidden = true; });
  }
  // Zgoda na przetwarzanie zdjęcia jest w polu zdjęcia; bez niej nie otwieramy wyboru pliku (polityka: #wizualizacja-ai)
  const consentBox = $<HTMLInputElement>('[data-consent-photo]');
  let waiting: File | null = null; // zdjęcie upuszczone albo wklejone przed zgodą: rusza po jej zaznaczeniu
  /** Cała treść zgody w oknie, nad przyklejonym paskiem przycisków (sam focus przewijał tylko tyle, żeby pole było pod nim). */
  const showConsent = (box: HTMLInputElement) => {
    box.closest('.advisor-consent')!.scrollIntoView({ block: 'nearest' });
    box.focus({ preventScroll: true });
  };
  const needConsent = (file?: File) => {
    if (consentBox.checked) return false;
    if (file) waiting = file;
    showDropError(boot.consent?.required || 'Zaznacz zgodę na przetwarzanie zdjęcia.', { consent: true });
    showConsent(consentBox);
    return true;
  };
  consentBox.addEventListener('change', () => {
    if (consentBox.checked) {
      dropError.hidden = true;
      clearTimeout(dropErrorTimer);
      if (waiting) void onPhoto(waiting);
    } else {
      waiting = null;
      cutNet();
    }
    updateStudio();
    saveState(); // wycofana zgoda nie wraca po odświeżeniu, także bez zdjęcia
  });
  $$('[data-pick="camera"]').forEach(b => b.addEventListener('click', () => { if (!needConsent()) cameraInput.click(); }));
  $$('[data-pick="file"]').forEach(b => b.addEventListener('click', () => { if (!needConsent()) fileInput.click(); }));
  for (const input of [fileInput, cameraInput]) {
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) onPhoto(file);
    });
  }
  let depth = 0;
  let ownDrag = false; // obrazek przeciągany z tej strony (np. zdjęcie mebla) przeglądarka też zgłasza jako plik
  document.addEventListener('dragstart', () => { ownDrag = true; });
  document.addEventListener('dragend', () => { ownDrag = false; });
  const hasFiles = (e: DragEvent) => !ownDrag && [...(e.dataTransfer?.types || [])].includes('Files');
  const isPhoto = (f: File) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name);
  const NOT_PHOTO = 'To nie jest zdjęcie. Wybierz plik JPG, PNG albo WEBP.';
  drop.addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; drop.classList.add('is-over'); } });
  drop.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; drop.classList.remove('is-over'); } });
  // Plik upuszczony gdziekolwiek na stronie to zdjęcie pokoju: bez tego przeglądarka otwiera go zamiast doradcy.
  document.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener('drop', e => {
    depth = 0;
    drop.classList.remove('is-over');
    if (e.defaultPrevented || !hasFiles(e)) return;
    e.preventDefault();
    const file = e.dataTransfer?.files[0];
    if (!file) return;
    if (S.step !== 0) {
      if (!isPhoto(file)) { status(NOT_PHOTO, 'error'); return; }
      go(0); // tam są zgoda i komunikaty o zdjęciu
    }
    void onPhoto(file);
  });
  document.addEventListener('paste', e => {
    if (S.step !== 0) return;
    const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
    if (file) { e.preventDefault(); onPhoto(file); }
  });
  // Kafle pomieszczeń bez zdjęcia to zwykłe linki do stron pomieszczeń (wszystkie meble do pokoju ze wszystkich
  // kolekcji). Doradca dobiera komplet z jednej kolekcji tylko do zdjęcia albo pokoju z czatu (?pokoj=).

  // Komunikat leży kartą na zdjęciu (nie wydłuża panelu), znika sam po kilku sekundach albo po zaznaczeniu zgody.
  // Przy braku zgody pole zgody dostaje krótkie podświetlenie, żeby było wiadomo, czego dotyczy.
  let dropErrorTimer = 0;
  function showDropError(text: string, { consent = false } = {}) {
    clearTimeout(dropErrorTimer);
    dropError.querySelector('[data-drop-error-text]')!.textContent = text;
    dropError.hidden = false;
    dropErrorTimer = window.setTimeout(() => { dropError.hidden = true; }, consent ? 5000 : 9000);
    if (consent) {
      const box = consentBox.closest<HTMLElement>('.advisor-consent');
      box?.classList.remove('is-attention');
      void box?.offsetWidth; // ponowne kliknięcie znów uruchamia podświetlenie
      box?.classList.add('is-attention');
    }
  }

  async function startWithRoom(key: string, { focus = true } = {}) {
    Object.assign(S, { photo: null, analysis: null, room: key, tone: 0, type: '', main: null, maxPrice: null, cheaper: false });
    S.skip.clear();
    renderSeen();
    S.reached = Math.max(S.reached, 2);
    go(2, { focus });
    await renderResults();
  }

  async function onPhoto(file: File) {
    if (!isPhoto(file)) { showDropError(NOT_PHOTO); return; }
    if (needConsent(file)) return;
    waiting = null;
    // Numer próby, nie blokada: liczy się ostatnio wybrane zdjęcie. Przebieg zaczyna się dopiero, gdy plik da się otworzyć,
    // więc zły plik nie przerywa analizy ani wizualizacji poprzedniego zdjęcia.
    const my = ++picks;
    let slow = 0;
    dropError.hidden = true;
    drop.setAttribute('aria-busy', 'true');
    try {
      let m: any;
      try {
        m = await engineModule();
      } catch {
        showDropError('Nie udało się uruchomić analizy zdjęć. Sprawdź połączenie z internetem albo wybierz pomieszczenie obok.');
        return;
      }
      let canvas: HTMLCanvasElement;
      try {
        canvas = await m.loadImage(file, 1024);
      } catch {
        showDropError('Nie udało się otworzyć tego zdjęcia. Jeśli to plik HEIC z iPhone’a, zapisz go jako JPG albo zrób zrzut ekranu zdjęcia.');
        return;
      }
      if (my < run) return;
      newRun(my);
      Object.assign(S, { photo: canvas.toDataURL('image/jpeg', 0.82), analysis: null, room: null, tone: 0, type: '', main: null });
      S.skip.clear();
      S.reached = 1; // nowe zdjęcie: komplety trzeba wyliczyć od nowa
      renderSeen({ analyzing: true });
      go(1);

      const items = [...progress.querySelectorAll('li')];
      const mark = (i: number) => items.forEach((li, j) => { li.classList.toggle('is-done', j < i); li.classList.toggle('is-active', j === i); });
      const note = (text: string) => { items[1].querySelector('.advisor-progress__note')!.textContent = text; };
      mark(0);
      await sleep(300);
      if (my !== run) return;
      mark(1);
      engine ??= new m.VisionEngine({ embeddingsUrl: boot.embeddingsUrl });
      note(engine.ready ? '' : ' · pierwsze uruchomienie, pobieram model');
      engine.onProgress = (v: number) => note(v < 1 ? ` · pobieram model ${Math.round(v * 100)}%` : '');
      // wolne łącze: pokój można wybrać samemu, analiza trwa dalej w tle
      slow = window.setTimeout(() => {
        if (my !== run) return;
        seenLead.textContent = 'Analiza trwa dłużej niż zwykle. Możesz poczekać albo wybrać pomieszczenie poniżej.';
        seenForm.hidden = false;
        syncControls();
      }, 15000);
      let analysis: any;
      try {
        [analysis] = await Promise.all([engine.analyze(canvas), catalog()]);
      } catch (err) {
        console.error('[Liveo]', err);
        if (my !== run) return;
        progress.hidden = true;
        seenLead.textContent = 'Nie udało się teraz przeanalizować zdjęcia. Sprawdź połączenie z internetem i spróbuj ponownie albo wybierz pomieszczenie poniżej.';
        seenForm.hidden = false;
        syncControls();
        return;
      }
      if (my !== run) return;
      clearTimeout(slow);
      note('');
      mark(2);
      await sleep(400);
      if (my !== run) return;
      mark(3);
      S.analysis = analysis;
      const d = analysis.decision;
      if (d.type === 'room') S.room ??= d.room; // pokój wybrany w trakcie długiej analizy zostaje
      renderSeen();
      if (want && S.step === 1) await openStudioWithWant();
    } finally {
      clearTimeout(slow);
      if (my === picks) drop.removeAttribute('aria-busy');
    }
  }

  // ----- krok 2: co widzi doradca ------------------------------------------------
  function setPhoto() {
    const frame = $('[data-photo-frame]');
    frame.querySelector('img')?.remove();
    $('[data-photo-empty]').hidden = !!S.photo;
    frame.classList.toggle('is-empty', !S.photo);
    if (!S.photo) { frame.style.removeProperty('--ar'); return; }
    // kadr w proporcjach zdjęcia (na ścianie jak odbitka, bez pasów)
    const img = h('img', { class: 'advisor-photo__img', src: S.photo, alt: 'Twoje zdjęcie pokoju' }) as HTMLImageElement;
    const fit = () => { if (img.naturalWidth) frame.style.setProperty('--ar', String(img.naturalWidth / img.naturalHeight)); };
    img.addEventListener('load', fit);
    frame.prepend(img);
    fit();
  }

  function renderPalette(el: HTMLElement, pal: any) {
    el.replaceChildren(...(pal?.colors || []).slice(0, 5).map((c: any) =>
      h('span', { style: `background:${c.hex};flex-grow:${Math.max(1, Math.round(c.share * 100))}` })));
    el.hidden = !pal?.colors?.length;
  }

  function renderSeen({ analyzing = false } = {}) {
    setPhoto();
    const a = S.analysis;
    renderPalette($('[data-palette]'), a?.palette);
    $('[data-palette-caption]').hidden = !a?.palette;
    progress.hidden = !analyzing;
    problem.hidden = true;
    seenForm.hidden = analyzing;
    if (analyzing) {
      seenLead.textContent = 'Analizuję zdjęcie w Twojej przeglądarce…';
      syncControls(); // pokój z poprzedniego zdjęcia nie zostaje zaznaczony
      return;
    }
    const products = productsCache;
    let lead = '';
    if (!a && S.photo) {
      lead = 'Nie mam pewności, jakie to pomieszczenie. Wybierz je poniżej.';
    } else if (!a) {
      lead = 'Bez zdjęcia doradca dobiera meble w uniwersalnej, jasnej kolorystyce. Zdjęcie możesz dodać w każdej chwili.';
    } else {
      const d = a.decision;
      const style = a.styles?.[0];
      const styleTxt = style && style.p > 0.3 ? ` w stylu **${styleName(style.label)}**` : '';
      const pal = a.palette ? `, w ${paletteText(a.palette.words)} barwach` : '';
      switch (d.type) {
        case 'room':
          if (!boot.rooms[d.room] || (products.length && !availableRoom(d.room, products))) {
            lead = `Widzę **${roomAcc(d.room) ?? 'pomieszczenie'}**, ale nie mam do tego pomieszczenia propozycji. Wybierz inne poniżej.`;
            if (S.room === d.room) S.room = null;
          } else {
            const alt = d.confidence < 0.6 && d.alternatives?.[0] && boot.rooms[d.alternatives[0]] ? ` Jeśli to raczej ${roomName(d.alternatives[0])}, wybierz to poniżej.` : '';
            lead = `Widzę **${roomAcc(d.room)}**${styleTxt}${pal}.${alt}`;
          }
          break;
        case 'ask':
          lead = d.reason === 'empty' ? `To **puste pomieszczenie**${pal}. Wybierz, czym ma być.` : 'Nie mam pewności, jakie to pomieszczenie. Wybierz je poniżej.';
          break;
        case 'product':
          lead = 'Widzę na zdjęciu pojedynczy mebel. Najlepiej działam ze zdjęciem całego pomieszczenia, ale mogę dobrać meble w podobnej kolorystyce. Wybierz pomieszczenie.';
          break;
        case 'nofurn':
          lead = d.scene?.key === 'garaz'
            ? 'To **garaż**, tutaj nasze meble raczej się nie sprawdzą. Dodaj zdjęcie innego pomieszczenia.'
            : 'To **łazienka**, a w ofercie Liveo nie ma mebli łazienkowych. Dodaj zdjęcie innego pomieszczenia.';
          seenForm.hidden = true;
          problem.hidden = false;
          break;
        case 'reject':
        default: {
          const place = PLACES[d.scene?.key];
          lead = `${place ? `Wygląda na to, że to zdjęcie przedstawia **${place}**.` : OBJECTS[d.scene?.key] || 'Na tym zdjęciu nie widzę wnętrza.'} Liveo tworzy meble do wnętrz. Dodaj zdjęcie pomieszczenia, które urządzasz.`;
          seenForm.hidden = true;
          problem.hidden = false;
        }
      }
    }
    seenLead.innerHTML = bold(lead);
    syncControls();
  }

  $('[data-force-room]').addEventListener('click', () => { problem.hidden = true; seenForm.hidden = false; syncControls(); });
  $$<HTMLInputElement>('[data-room-radio]').forEach(r => r.addEventListener('change', () => {
    S.room = r.value; S.type = ''; S.main = null; S.skip.clear();
    syncControls();
  }));
  $$<HTMLInputElement>('[data-tone-radio]').forEach(r => r.addEventListener('change', () => {
    S.tone = Number(r.value); S.main = null;
    syncControls();
    if (S.step === 2) renderResults();
  }));
  showSetsBtn.addEventListener('click', () => {
    if (!S.room) { // wysokie zdjęcie na telefonie: lista pomieszczeń jest pod ekranem
      const first = $<HTMLInputElement>('[data-room-radio]');
      first.closest('fieldset')!.scrollIntoView({ block: 'center' });
      first.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
      return;
    }
    S.main = null;
    S.reached = Math.max(S.reached, 2);
    go(2);
    renderResults();
  });

  // ----- krok 3: komplety i filtry ------------------------------------------------

  function fillTypes() {
    const types: string[] = S.room ? ROOMS[S.room].types.filter((t: string) => productsCache.some(p => p.type === t)) : [];
    const keep = fType.value;
    fType.replaceChildren(h('option', { value: '' }, 'Cały komplet'), ...types.map(t => h('option', { value: t }, TYPES[t][1])));
    fType.value = types.includes(S.type) ? S.type : types.includes(keep) && keep === S.type ? keep : '';
    if (productsCache.length && !types.includes(S.type)) S.type = ''; // bez katalogu (odtwarzanie stanu) rodzaju nie da się ocenić
  }

  function syncControls() {
    $$<HTMLInputElement>('[data-room-radio]').forEach(r => { r.checked = r.value === S.room; });
    $$<HTMLInputElement>('[data-tone-radio]').forEach(r => { r.checked = Number(r.value) === S.tone; });
    showSetsBtn.disabled = !S.room && seenForm.hidden; // w czasie analizy i przy zdjęciu bez wnętrza listy pomieszczeń nie widać
    showSetsBtn.textContent = S.room || seenForm.hidden ? 'Pokaż komplety' : 'Wybierz pomieszczenie';
    if (S.room) fRoom.value = S.room;
    if (S.maxPrice && ![...fBudget.options].some(o => o.value === String(S.maxPrice))) {
      fBudget.append(h('option', { value: S.maxPrice }, `do ${formatPrice(S.maxPrice)}`));
    }
    fBudget.value = S.maxPrice ? String(S.maxPrice) : '';
    fCheaper.checked = S.cheaper;
    fillTypes();
    tabs.forEach((t, i) => { t.disabled = !canOpen(i); });
    saveState();
  }

  fRoom.addEventListener('change', () => { S.room = fRoom.value; S.type = ''; S.main = null; S.skip.clear(); renderResults(); });
  fBudget.addEventListener('change', () => { S.maxPrice = fBudget.value ? Number(fBudget.value) : null; S.main = null; renderResults(); });
  fType.addEventListener('change', () => { S.type = fType.value; renderResults(); });
  fCheaper.addEventListener('change', () => { S.cheaper = fCheaper.checked; S.main = null; renderResults(); });

  function prefs() {
    const p = prefsFromAnalysis(S.analysis);
    if (S.tone) {
      p.light = clamp(p.light + S.tone * 0.28);
      if (S.tone < 0) p.black = clamp(p.black + 0.2);
    }
    return p;
  }

  function renderSummary() {
    const thumb = $('[data-summary-thumb]');
    thumb.hidden = !S.photo;
    thumb.style.backgroundImage = S.photo ? `url("${S.photo}")` : '';
    const room = S.room ? boot.rooms[S.room]?.name ?? ROOMS[S.room]?.label : '';
    $('[data-summary-room]').replaceChildren(h('b', null, room), h('span', null, S.analysis ? 'kolory z Twojego zdjęcia' : S.photo ? 'Twoje zdjęcie' : 'bez zdjęcia'));
    renderPalette($('[data-summary-palette]'), S.analysis?.palette);
  }

  function card(p: Product) {
    const off = discountPercent(p);
    const name = LOC.get(p.id ?? '')?.[0] ?? (p.model !== p.collection ? p.model : p.name);
    return h('li', { class: 'product-card advisor-card' },
      h('a', { class: 'product-card__link', href: p.url },
        h('div', { class: 'media media--contain', style: '--media-ratio: 1' },
          h('img', { class: 'media__img', src: p.img, alt: '', loading: 'lazy', decoding: 'async', width: 480, height: 480 })),
        h('h4', { class: 'product-card__title' }, name)),
      p.color && h('p', { class: 'product-card__meta' }, colorOf(p)),
      p.price == null ? null : h('div', { class: 'price price--card' + (p.regular ? ' price--promo' : '') },
        h('p', { class: 'price__main' },
          h('span', { class: 'price__current' }, formatPrice(p.price)),
          p.regular && h('s', { class: 'price__regular' }, h('span', { class: 'visually-hidden' }, 'Cena regularna: '), formatPrice(p.regular))),
        p.regular && h('p', { class: 'price__lowest' }, `Najniższa cena z 30 dni przed obniżką: ${formatPrice(p.lowest30 ?? p.regular)}`)),
      off >= 5 && h('p', { class: 'product-card__badges' }, h('span', { class: 'badge badge--promo' }, `−${off}%`)),
      addButton(p));
  }

  // ----- studio wizualizacji: zdjęcie klienta na górze, do 3 mebli dodanych plusem, kropki z nazwą i linkiem ---------
  // Worker /wizualizacja → OpenRouter (model obrazów, potem model, który zaznacza, gdzie stoją meble).
  // Zdjęcie wychodzi tylko przy zaznaczonej zgodzie (sendPhoto): po wybraniu pierwszego mebla Worker raz na zdjęcie odczytuje
  // z niego ustawienia aparatu (/wizualizacja/kamera), żeby bryły mebli stały w perspektywie, a po „Wstaw do zdjęcia” wstawia meble.
  // Meble przeciągnięte na zdjęcie to szare bryły w prawdziwej wielkości (src/lib/room-box.js): rosną i maleją z głębią,
  // obracają się do ściany, dosuwają do sąsiadów; model obrazów dostaje kopię zdjęcia z bryłami i ich obrys w procentach.
  const MAX_PICK = 3;
  const SNAP_CM = 12; // bryły bliżej niż tyle cm od sąsiada dosuwają się do niego (tyły w jednej linii, boki stykają się)
  const visUrl = boot.chatUrl ? boot.chatUrl.replace(/\/chat\/?$/, '/wizualizacja') : '';
  const V = boot.visual || {};
  const studio = $('[data-studio]');
  const stImg = $<HTMLImageElement>('[data-studio-img]');
  const stSpots = $('[data-studio-spots]');
  const stStatus = $('[data-studio-status]');
  const stPicked = $('[data-studio-picked]');
  const stConsent = $('[data-studio-consent]');
  const stConsentCheck = $<HTMLInputElement>('[data-studio-consent-check]');
  const stGo = $<HTMLButtonElement>('[data-studio-go]');
  const stToggle = $<HTMLButtonElement>('[data-studio-toggle]');
  const stFix = $<HTMLFormElement>('[data-studio-fix]');
  const stFixInput = $<HTMLInputElement>('[data-studio-fix-input]');
  const stUndo = $<HTMLButtonElement>('[data-studio-undo]');
  const stDownload = $<HTMLAnchorElement>('[data-studio-download]');
  const stOffer = $('[data-studio-offer]');
  const stOfferTitle = $('[data-studio-offer-title]');
  const stOfferList = $('[data-studio-offer-list]');
  // pasek pod zdjęciem (renderResults): 3 najlepiej dopasowane kolekcje (sets) albo lista mebli jednego rodzaju (items)
  let offer: { title: string; items: Product[]; sets?: Set_[] } = { title: '', items: [] };
  /** Kolekcja rozwinięta w pasku pod zdjęciem (null: karty kolekcji). */
  let offerOpen: string | null = null;
  /** Wszystkie dopasowane kolekcje z ostatniego renderResults (rozwinięcie kolekcji spoza pierwszej trójki). */
  let lastSets: Set_[] = [];
  const stHint = $('[data-studio-hint]');
  const stHintText = stHint.textContent || '';
  const stFrame = $('[data-studio-frame]');
  const stBoxes = $('[data-studio-boxes]');
  const stCoach = $('[data-studio-coach]');
  const stCoachTitle = $('[data-studio-coach-title]');
  const stCoachSub = $('[data-studio-coach-sub]');
  // Na komputerze podpowiedź leży u góry ściany (pas pod kadrem ma stałą wysokość, kadr się nie zmienia), nie w kadrze:
  // przy pionowym zdjęciu byłaby wąską kolumną przez całe zdjęcie. Na telefonie pod kadrem
  const coachHome = stCoach.parentElement as HTMLElement;
  const coachWide = matchMedia('(min-width: 64rem)');
  const placeCoach = () => { if (coachWide.matches) stFrame.closest('.adv-wall')!.append(stCoach); else coachHome.prepend(stCoach); };
  coachWide.addEventListener('change', placeCoach);
  placeCoach();
  const stLive = $('[data-studio-live]');
  const stScale = $('[data-studio-scale]');
  const stScaleInput = $<HTMLInputElement>('[data-studio-scale-input]');
  const stScaleOut = $('[data-studio-scale-value]');
  const stScaleSteps = $$<HTMLButtonElement>('[data-studio-scale-step]');
  const stTurn = $('[data-studio-turn]');
  const stTurnInput = $<HTMLInputElement>('[data-studio-turn-input]');
  const stTurnOut = $('[data-studio-turn-value]');
  const stTurnLabel = $('[data-studio-turn-label]');
  const stTurnSteps = $$<HTMLButtonElement>('[data-studio-turn-step]');
  const stBuy = $<HTMLFormElement>('[data-studio-buy]');
  const stBuyCode = $<HTMLInputElement>('[data-studio-buy-code]');
  const stBuyCol = $<HTMLInputElement>('[data-studio-buy-collection]');
  const stBuyInfo = $('[data-studio-buy-info]');
  const ST = {
    picked: [] as Product[], result: null as string | null, spots: [] as Spot[], forPhoto: '', busy: false, showOriginal: false, made: [] as Product[],
    boxes: {} as Record<string, Box>, // bryły mebli na zdjęciu klienta (adres mebla → bryła), wysyłane z wizualizacją
    cam: undefined as Cam | null | undefined, // aparat zdjęcia z Workera: undefined = jeszcze nie pytaliśmy, null = bez odpowiedzi (typowe ustawienia)
    scale: 100, // suwak „Wielkość mebli na zdjęciu” (%)
    // wynik sprzed ostatniej poprawki („Cofnij poprawkę”)
    prev: null as { result: string; spots: Spot[] } | null,
    sig: '', // ustawienie brył, z którego powstała wizualizacja (sigNow); inne ustawienie tych samych mebli = „Wstaw w nowym miejscu”
  };
  // ----- cofanie zmian na zdjęciu (przycisk na kadrze, Ctrl+Z): lista mebli, ich miejsca i obrót, suwak wielkości -----
  type Snap = { picked: Product[]; boxes: Record<string, Box>; scale: number; cam: Cam | null | undefined };
  const stBack = $<HTMLButtonElement>('[data-studio-back]');
  const hist: Snap[] = [];
  let histKey = '', histT = 0;
  const snapNow = (): Snap => ({ picked: [...ST.picked], boxes: { ...ST.boxes }, scale: ST.scale, cam: ST.cam });
  /** Układ z `was`. Odczyt kamery zostaje: bryły ustawione przed nim przechodzą do nowego widoku tak samo jak w chwili odczytu. */
  function restore(was: Snap) {
    const { cam } = ST;
    Object.assign(ST, was);
    const before = viewNow();
    ST.cam = cam;
    if (was.cam !== cam) rebase(before);
  }
  const paintBackMove = () => { stBack.hidden = !hist.length || ST.busy || (!!ST.result && !ST.showOriginal); };
  /** Zapamiętuje stan sprzed zmiany. Seria tej samej zmiany (`key`: suwak, strzałki) to jeden krok cofania. */
  function mark(key = '', before = snapNow()) {
    const now = performance.now();
    if (!key || key !== histKey || now - histT > 1200) { hist.push(before); if (hist.length > 30) hist.shift(); }
    histKey = key; histT = now;
    tapMove = '';
    paintBackMove();
    closeNote();
  }
  function undoMove() {
    if (stBack.hidden || drag) return;
    closeNote();
    histKey = '';
    restore(hist.pop()!);
    if (!ST.boxes[sel]) sel = '';
    hintFor = '';
    updateStudio();
    stLive.textContent = V.saidUndone || '';
  }
  stBack.addEventListener('click', () => { undoMove(); if (stBack.hidden) stGo.focus({ preventScroll: true }); });
  // na całym dokumencie: po dodaniu albo usunięciu mebla fokus bywa poza studiem (przycisk z fokusem rysuje się od nowa)
  document.addEventListener('keydown', k => {
    const el = k.composedPath()[0] as HTMLElement;
    if (!(k.ctrlKey || k.metaKey) || k.shiftKey || k.altKey || k.key.toLowerCase() !== 'z' || !stBack.getClientRects().length || document.querySelector('dialog[open]')) return;
    if (el.matches?.('textarea, input:not([type="range"], [type="checkbox"], [type="radio"])')) return; // w polu tekstowym cofa się tekst
    k.preventDefault();
    undoMove();
  });
  const nameOf = (p: Product) => LOC.get(p.id ?? '')?.[0] || p.model || p.name;
  /** Kolor do wyświetlenia (w języku strony); do Workera idzie etykieta z katalogu (p.color.label). */
  const colorName = (label: string) => colorLoc.get(label) ?? label;
  const colorOf = (p: Product) => (p.color?.label ? colorName(p.color.label) : '');
  const dimsOf = (p: Product) => LOC.get(p.id ?? '')?.[2] || p.dims || '';
  // na etykiecie bryły nazwa bez kolekcji („Szafka RTV ALVARO AV01” → „Szafka RTV AV01”), pełna jest na liście i dla czytników
  const shortName = (p: Product) => nameOf(p).split(/\s+/).filter(w => w.toLocaleUpperCase('pl') !== p.collection.toLocaleUpperCase('pl')).join(' ') || nameOf(p);
  const sizeOf = (b: Box) => `${Math.round(b.w)} × ${Math.round(b.h)} cm`;
  const fmt = (s: string | undefined, vars: Record<string, string | number>) => (s || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  const turnName = (turn: number) => {
    const t = normTurn(turn);
    return (t === 90 ? V.turnLeft : t === -90 ? V.turnRight : t === 0 ? V.turnFront : t === 180 ? V.turnAway : fmt(V.turnDeg, { deg: (t + 360) % 360 })) || '';
  };
  // bryła mebla z katalogu: wymiary z karty (brakujące typowe dla rodzaju), półka i lustro wiszą nad podłogą
  const baseBox = (p: Product): Box => ({ ax: 50, ay: 78, turn: 0, ...dimsFor(p.type, p.dims || ''), e: elevationFor(p.type) });
  const clampN = (v: number, lo: number, hi: number) => Math.min(Math.max(lo, hi), Math.max(lo, v));
  const icon = (d: string) => { const s = h('span', { class: 'advisor-studio__ico', 'aria-hidden': 'true' }); s.innerHTML = `<svg class="ico" viewBox="0 0 24 24">${d}</svg>`; return s; };
  const CHECK_ICON = '<path d="M20 6 9 17l-5-5"/>';
  const ROTATE_ICON = '<path d="M20 4v5h-5"/><path d="M19.4 9A8 8 0 1 0 20 14"/>';
  const CLOSE_ICON = '<path d="M6 6l12 12M18 6 6 18"/>';
  const SWAP_ICON = '<path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4"/>';
  const svgEl = (html: string) => { const t = document.createElement('template'); t.innerHTML = html; return t.content.firstElementChild as Element; };
  const grip = () => svgEl('<svg class="advisor-studio__grip" viewBox="0 0 14 24" aria-hidden="true"><circle cx="4" cy="6" r="1.5"/><circle cx="10" cy="6" r="1.5"/><circle cx="4" cy="12" r="1.5"/><circle cx="10" cy="12" r="1.5"/><circle cx="4" cy="18" r="1.5"/><circle cx="10" cy="18" r="1.5"/></svg>');
  // podpowiedź pod zdjęciem: co można zrobić (przeciągnąć z listy albo przesunąć bryłę), do pierwszego przesunięcia albo zamknięcia
  // trzy podpowiedzi: „boxes” (bryły na zdjęciu klienta), „lift” (mebel na wizualizacji da się chwycić), „again” (mebel
  // przestawiony po wizualizacji: co dalej); każda gaśnie osobno, po zrobieniu tego, o czym mówi, albo po „×”
  type CoachMode = 'boxes' | 'lift' | 'again' | '';
  const coachOff = new Set<CoachMode>();
  let coachMode: CoachMode = '', coachT = 0, liveT = 0;
  let fresh = ''; // bryła właśnie postawiona kliknięciem: jednorazowe pojawienie się
  let turnFor = ''; // bryła, którą obraca suwak obrotu, gdy żadna nie jest wybrana (ostatnio postawiona albo przesunięta)
  const labelOf = (p: Product) => `${ST.picked.findIndex(x => x.url === p.url) + 1}. ${nameOf(p)}`;
  /** Komunikat dla czytników ekranu (uprzejmy): postawienie, przesunięcie, obrót i zdjęcie bryły ze zdjęcia. */
  const say = (p: Product, text?: string, extra = '') => {
    if (!text) return;
    const msg = `${labelOf(p)}: ${text}${extra ? ` ${extra}.` : ''}`;
    clearTimeout(liveT);
    stLive.textContent = '';
    liveT = window.setTimeout(() => { stLive.textContent = msg; }, 250); // seria strzałek daje jeden komunikat
  };
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** Telefon i tablet bez myszy: meble z listy stawiamy dotknięciem, nie przeciąganiem (lista bywa daleko pod zdjęciem). */
  const touchUI = () => matchMedia('(hover: none) and (pointer: coarse)').matches;
  /** Ustawienie brył wybranych mebli i suwak wielkości (z dokładnością do 0,1, bez szumu przeliczeń). */
  const sigOf = (layout: unknown) => JSON.stringify(layout, (_k, v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v));
  const sigNow = () => sigOf([ST.picked.map(p => [p.url, ST.boxes[p.url] ?? null]), ST.scale]);
  /** Te same meble co na wizualizacji, ale ustawione inaczej: przycisk mówi „Wstaw w nowym miejscu”. */
  const moved = () => !!ST.result && !!ST.sig && ST.sig !== sigNow() && ST.made.length === ST.picked.length && ST.made.every((p, i) => p.url === ST.picked[i].url);

  function addButton(p: Product) {
    if (!S.photo || !visUrl) return null;
    return h('button', { class: 'advisor-card__add', type: 'button', 'data-add': p.url, onclick: () => togglePick(p) });
  }
  function paintAddButtons() {
    const full = ST.picked.length >= MAX_PICK;
    root.querySelectorAll<HTMLButtonElement>('[data-add]').forEach(b => {
      const on = ST.picked.some(x => x.url === b.dataset.add);
      b.setAttribute('aria-pressed', String(on));
      b.disabled = !on && (full || ST.busy);
      b.textContent = on ? V.added || '✓ W pokoju' : full ? V.full || 'Masz już 3 meble' : V.add || '+ Dodaj do pokoju';
    });
  }
  /** Pasek mebli z kompletu w studiu: miniatura i nazwa, klik dodaje albo usuwa z pokoju (jak „+” przy kartach). */
  /** Meble według rodzaju w kolejności rodzajów pomieszczenia (salon: RTV, komody, witryny…), nieznane na końcu. */
  function typeGroups(list: Product[]) {
    const order: string[] = S.room ? ROOMS[S.room]?.types ?? [] : [];
    const rank = (t: string) => { const i = order.indexOf(t); return i < 0 ? 99 : i; };
    const groups = new Map<string, Product[]>();
    for (const p of [...list].sort((a, b) => rank(a.type) - rank(b.type))) {
      if (!groups.has(p.type)) groups.set(p.type, []);
      groups.get(p.type)!.push(p);
    }
    return [...groups].map(([type, items]) => ({ type, label: (TYPES as Record<string, string[]>)[type]?.[1] ?? type, items }));
  }
  const offerTile = (p: Product) => {
    const on = ST.picked.some(x => x.url === p.url), full = ST.picked.length >= MAX_PICK;
    const mark = h('span', { class: 'advisor-offer__state', 'aria-hidden': 'true' });
    mark.innerHTML = `<svg class="ico" viewBox="0 0 24 24">${on ? '<path d="M20 6 9 17l-5-5"/>' : '<path d="M12 5v14M5 12h14"/>'}</svg>`;
    return h('li', null, h('button', {
      class: 'advisor-offer', type: 'button', 'aria-pressed': String(on), disabled: ST.busy || (!on && full),
      title: on ? `${nameOf(p)}: usuń z pokoju` : full ? V.full || 'Masz już 3 meble' : `${nameOf(p)}: dodaj do pokoju`,
      // kafel z paska pod zdjęciem też da się pociągnąć na zdjęcie (na telefonie lista wybranych mebli jest poza ekranem);
      // klik zaraz po upuszczeniu to koniec przeciągania, nie zdjęcie mebla z listy
      onpointerdown: (e: PointerEvent) => startDrag(e, p, 'offer'),
      onclick: () => { if (!(dragEnd.url === p.url && performance.now() - dragEnd.t < 400)) tapOffer(p); },
    },
      h('span', { class: 'advisor-offer__pic' }, h('img', { src: p.img, alt: '', width: 120, height: 120, loading: 'lazy', decoding: 'async', draggable: 'false' })),
      h('span', { class: 'advisor-offer__name' }, shortName(p)),
      mark));
  };
  /** Dotknięty kafel zostaje pod palcem, choć podpowiedź nad paskiem (telefon) właśnie się pojawia albo znika. */
  function tapOffer(p: Product) {
    const y = stOfferList.getBoundingClientRect().top;
    togglePick(p);
    scrollBy({ top: stOfferList.getBoundingClientRect().top - y, behavior: 'instant' });
  }
  /** Ostatni kafel paska: cały katalog Liveo (okno jak w generatorze), bez danych okna przewinięcie do kolekcji niżej. */
  const offerMore = () => h('li', null, pickerOn
    ? h('button', { class: 'advisor-offer advisor-offer--more', type: 'button', disabled: ST.busy, onclick: (e: MouseEvent) => void openPicker(e.currentTarget as HTMLElement) },
      h('span', { class: 'advisor-offer__name' }, 'Cały katalog Liveo'))
    : h('button', { class: 'advisor-offer advisor-offer--more', type: 'button', onclick: () => results.scrollIntoView({ block: 'start', behavior: 'smooth' }) },
      h('span', { class: 'advisor-offer__name' }, V.offerMore || 'Inne meble niżej')));
  /** Pasek pod zdjęciem: najpierw karty 3 najlepiej dopasowanych kolekcji; kliknięta rozwija się w meble według rodzaju
   *  (wszystkie meble kolekcji pasujące do pokoju). Wysokość paska jest stała, więc kadr się nie zmienia. */
  function renderOffer() {
    const sets = offer.sets ?? [];
    stOffer.hidden = !sets.length && !offer.items.length;
    if (stOffer.hidden) return;
    const set = sets.find(x => x.collection === offerOpen) ?? null;
    if (sets.length && !set) {
      stOfferTitle.textContent = 'Kolekcje do Twojego pokoju';
      stOfferList.replaceChildren(...sets.map((x, i) => {
        const list = x.all ?? x.items;
        return h('li', { class: 'advisor-offer-set' }, h('button', {
          class: 'advisor-offer advisor-offer--set', type: 'button', 'aria-expanded': 'false', 'data-offer-set': x.collection,
          onclick: () => {
            offerOpen = x.collection;
            renderOffer();
            stOfferList.querySelector<HTMLElement>('.advisor-offer--back')?.focus({ preventScroll: true });
          },
        },
          h('span', { class: 'advisor-offer__thumbs', 'aria-hidden': 'true' }, list.slice(0, 3).map(it => h('img', { src: it.img, alt: '', width: 80, height: 80, loading: 'lazy', decoding: 'async' }))),
          h('span', { class: 'advisor-offer__name' }, x.collection),
          h('span', { class: 'advisor-offer__meta' }, i === 0 ? ['Najlepiej dopasowana', ' · '] : null, pieces(list.length))));
      }), offerMore());
      stOfferList.scrollLeft = 0;
      return;
    }
    const list = set ? set.all ?? set.items : offer.items;
    stOfferTitle.textContent = set ? (V.offerTitle || 'Dodaj z kolekcji {collection}').replace('{collection}', set.collection) : offer.title;
    const tiles: HTMLElement[] = [];
    if (set) {
      const back = h('button', {
        class: 'advisor-offer advisor-offer--back', type: 'button', 'aria-expanded': 'true',
        onclick: () => {
          offerOpen = null;
          renderOffer();
          stOfferList.querySelector<HTMLElement>(`[data-offer-set="${CSS.escape(set.collection)}"]`)?.focus({ preventScroll: true });
        },
      }, h('span', { class: 'advisor-offer__name' }, 'Kolekcje'), h('span', { class: 'advisor-offer__meta' }, `${set.collection} · ${pieces(list.length)}`));
      back.insertAdjacentHTML('afterbegin', '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>');
      tiles.push(h('li', null, back));
    }
    for (const g of typeGroups(list)) {
      if (set) tiles.push(h('li', { class: 'advisor-offer-type' }, h('span', null, g.label)));
      tiles.push(...g.items.map(offerTile));
    }
    tiles.push(offerMore());
    stOfferList.replaceChildren(...tiles);
  }
  function focusOffer() {
    (stOffer.hidden ? results : stOffer).scrollIntoView({ block: 'nearest' });
    stOfferList.querySelector<HTMLButtonElement>('.advisor-offer:is(.advisor-offer--set, [aria-pressed="false"]):not(:disabled)')?.focus({ preventScroll: true, focusVisible: true } as FocusOptions); // ramka także po kliknięciu myszą: widać, co dalej
  }
  function togglePick(p: Product) {
    const i = ST.picked.findIndex(x => x.url === p.url);
    if (i >= 0 && want?.url === p.url) { want = null; paintWant(); } // usunięty ręcznie: nie wraca przy następnym zdjęciu
    if (i >= 0 || ST.picked.length < MAX_PICK) mark();
    if (i >= 0) { ST.picked.splice(i, 1); delete ST.boxes[p.url]; }
    else if (ST.picked.length < MAX_PICK) ST.picked.push(p);
    updateStudio();
  }
  // ----- „Dodaj mebel”: okno katalogu Liveo jak w generatorze (scripts/catalog-picker.ts, dane /data/katalog-okna.json) -----
  // We wszystkich wersjach językowych: dane okna (/data/katalog-okna.json) i jego napisy są tłumaczone przy budowie wersji
  const pickerOn = !!boot.pickerUrl;
  let pickerData: Promise<CatalogData> | null = null;
  const loadPicker = () => (pickerData ??= fetch(boot.pickerUrl!).then(r => {
    if (!r.ok) throw new Error(String(r.status));
    return r.json() as Promise<CatalogData>;
  }).catch(err => { pickerData = null; throw err; }));
  const slugOfUrl = (u: string | null | undefined) => String(u || '').split(/[?#]/)[0].split('/').filter(Boolean).pop() || ''; // adres mebla niesie kolor: ?kolor=
  /** Ten sam packshot w innym rozmiarze („…_a-480.webp”, „…_a-1000.webp”): wariant koloru bez względu na język etykiety. */
  const imgKey = (u: string | null | undefined) => String(u || '').replace(/-\d+\.webp$/, '');
  /** Mebel doradcy → pozycja okna (ten sam mebel w tym samym kolorze); null, gdy okno go nie zna. */
  function toPick(d: CatalogData, p: Product): PickItem | null {
    const slug = slugOfUrl(p.url);
    const cp = d.products.find(x => x.id === slug || slugOfUrl(x.url) === slug);
    if (!cp) return null;
    const byImg = cp.v.findIndex(x => imgKey(x.img) === imgKey(p.img));
    const v = cp.v[byImg >= 0 ? byImg : Math.max(0, cp.v.findIndex(x => x.label === colorOf(p)))] ?? cp.v[0];
    const c = d.collections.find(x => x.slug === cp.c), t = d.types.find(x => x.id === cp.type);
    return {
      id: cp.id, c: cp.c, cn: c?.name ?? cp.c.toUpperCase(), curl: c?.url ?? null, code: cp.code, name: cp.name, kind: cp.kind, type: cp.type,
      tp: t?.plural ?? cp.kind, dims: cp.dims, size: cp.size, color: v.label, hex: v.hex, img: v.img, w: v.w, h: v.h, big: v.big, url: cp.url,
    };
  }
  /** Pozycja okna → mebel doradcy: z katalogu doradcy (ten sam mebel i kolor), inaczej z danych okna (bez ceny). */
  function fromPick(it: PickItem): Product {
    const same = productsCache.filter(p => slugOfUrl(p.url) === it.id);
    const hit = same.find(p => imgKey(p.img) === imgKey(it.img)) ?? same.find(p => colorOf(p) === it.color);
    if (hit) return hit;
    const base = same[0];
    return {
      id: `${it.id}--${slugOf(it.color).replace(/[^a-z0-9ąćęłńóśźż]+/g, '-')}`, name: it.name, model: it.name, collection: base?.collection ?? it.cn,
      type: base?.type ?? it.type, rooms: base?.rooms, price: null, regular: null, url: base?.url ?? it.url ?? '', img: it.img, imgBig: it.big,
      color: { label: it.color }, dims: it.dims || base?.dims,
    };
  }
  /** Zapis z okna: nowa lista mebli (bryły zostają przy meblach, które zostały), „Zapisz i wstaw” od razu generuje. */
  function applyPicked(items: PickItem[], go: boolean, keep: Product[]) {
    const next = [...keep, ...items.map(fromPick)].slice(0, MAX_PICK);
    mark();
    const urls = new Set(next.map(p => p.url));
    for (const p of ST.picked) {
      if (urls.has(p.url)) continue;
      delete ST.boxes[p.url];
      if (want?.url === p.url) { want = null; paintWant(); }
    }
    ST.picked = next;
    updateStudio();
    if (go && next.length) void generate();
  }
  async function openPicker(opener: HTMLElement) {
    if (ST.busy || opener.getAttribute('aria-busy') === 'true') return;
    opener.setAttribute('aria-busy', 'true');
    try {
      const [mod, d] = await Promise.all([import('./catalog-picker'), loadPicker(), catalog()]);
      // mebel spoza katalogu okna zostaje na liście (okno go nie pokaże, więc nie mogłoby go usunąć ani zachować)
      const keep = ST.picked.filter(p => !toPick(d, p));
      const room = S.room && boot.rooms[S.room] ? { value: S.room, label: boot.rooms[S.room].name } : null;
      mod.openCatalogPicker({
        load: () => Promise.resolve(d),
        selected: ST.picked.map(p => toPick(d, p)).filter((x): x is PickItem => !!x),
        max: MAX_PICK - keep.length,
        maxSet: MAX_PICK - keep.length,
        room,
        kicker: 'Meble do Twojego pokoju',
        title: 'Katalog Liveo',
        labels: { save: 'Zapisz wybór', saveAndGo: 'Zapisz i wstaw do zdjęcia' },
        opener,
        onSave: (items, info) => applyPicked(items, info.go, keep),
        returnFocus: () => stPicked.querySelector<HTMLElement>('.advisor-studio__slot-btn') ?? stGo,
      });
    } catch {
      focusOffer(); // bez okna (np. brak sieci): jak dotąd, meble kompletu pod zdjęciem
    } finally {
      opener.removeAttribute('aria-busy');
    }
  }
  // ----- „Zastąp mebel” (przycisk na etykiecie bryły): okno katalogu na jeden mebel, nowy staje w miejscu starego -----
  let swapped = ''; // mebel wstawiony ostatnią zamianą: na jego bryłę wraca fokus po zamknięciu okna
  async function openReplace(old: Product, opener: HTMLElement) {
    if (ST.busy || opener.getAttribute('aria-busy') === 'true') return;
    opener.setAttribute('aria-busy', 'true');
    try {
      const [mod, d] = await Promise.all([import('./catalog-picker'), loadPicker(), catalog()]);
      const room = S.room && boot.rooms[S.room] ? { value: S.room, label: boot.rooms[S.room].name } : null;
      swapped = '';
      mod.openCatalogPicker({
        load: () => Promise.resolve(d),
        selected: [],
        max: 1,
        maxSet: 1,
        swap: true,
        room,
        kicker: fmt(V.replaceKicker || 'Zamiast: {name}', { name: labelOf(old) }),
        title: 'Katalog Liveo',
        labels: { save: V.replaceSave || 'Zastąp', saveAndGo: V.replaceGo || 'Zastąp i wstaw do zdjęcia' },
        opener,
        onSave: (items, info) => { if (items[0]) replacePiece(old, fromPick(items[0]), info.go); },
        returnFocus: saved => (ST.busy ? null : boxEls.get(saved && swapped ? swapped : old.url)?.g) ?? stGo, // przycisk zamiany jest tylko na etykiecie wybranego mebla
      });
    } catch { /* bez okna (np. brak sieci): bryła zostaje bez zmian */ } finally {
      opener.removeAttribute('aria-busy');
    }
  }
  /** Zamiana mebla: nowy na tym samym miejscu listy (ten sam numer) i w miejscu bryły starego (swapInPlace: tył w tej samej
   *  linii, bok przy sąsiedzie). Mebel wiszący zamiast stojącego (albo odwrotnie) staje na wolnym miejscu, jak po kliknięciu.
   *  Mebel, który już jest na liście, przenosi się na miejsce zastępowanego. */
  function replacePiece(old: Product, next: Product, go: boolean) {
    if (ST.busy || !ST.picked.some(q => q.url === old.url)) return;
    const was = ST.boxes[old.url], vw = viewNow();
    mark();
    // elementy bryły powstaną od nowa (nowy podgląd mebla, nowe podpisy), także przy tym samym meblu w innym kolorze
    for (const u of [old.url, next.url]) {
      const el = boxEls.get(u);
      if (el) { el.svg.remove(); el.chip.remove(); boxEls.delete(u); }
    }
    if (next.url !== old.url) { ST.picked = ST.picked.filter(q => q.url !== next.url); delete ST.boxes[next.url]; }
    ST.picked[ST.picked.findIndex(q => q.url === old.url)] = next;
    delete ST.boxes[old.url];
    if (want && (want.url === old.url || want.url === next.url)) { want = null; paintWant(); }
    if (sel === old.url) sel = '';
    if (was && vw) {
      const others = othersOf(next);
      const size = dimsFor(next.type, next.dims || ''), e = elevationFor(next.type);
      let b: Box;
      if ((e > 0) !== onWall(was)) b = freeSpot(vw, baseBox(next), others);
      else {
        // półka zamiast półki zostaje na swojej wysokości, lustro zamiast półki wisi na typowej wysokości lustra
        b = swapInPlace(vw, was, { ...size, e: e > 0 && next.type === old.type ? was.e : e }, others, isFree(next));
        const wp = onWall(b) ? wallPointOf(vw, b) : null;
        if (wp) b = placeOnWall(vw, b, wp[0], wp[1], others);
      }
      ST.boxes[next.url] = settle(vw, next, b).box;
      fresh = next.url;
      turnFor = next.url;
      swapped = next.url;
    }
    say(next, V.saidReplaced || 'zamiana gotowa, bryła stoi w miejscu poprzedniej.');
    updateStudio();
    if (go) void generate();
  }
  function updateStudio() {
    for (const p of ST.picked) void cutOf(p.imgBig || p.img, p.type); // kolor bryły gotowy, zanim mebel stanie na zdjęciu klienta
    if (!S.photo || !visUrl) { studio.hidden = true; return; }
    if (ST.forPhoto !== S.photo) Object.assign(ST, { picked: want ? [want] : [], boxes: {}, cam: undefined, scale: 100, result: null, spots: [], made: [], forPhoto: S.photo, showOriginal: false, prev: null, sig: '' }), coachOff.clear(), hist.length = 0;
    studio.hidden = false;
    ensurePhotoSize();
    askCamera();
    stHint.textContent = (want && ST.picked.some(x => x.url === want!.url) && !ST.result && W.studioHint) || stHintText;
    // przed bryłami: ich etykiety omijają „Cofnij” i podpowiedź
    paintBackMove();
    paintCoach();
    paintStage();
    // listy rysują się od nowa razem z przyciskiem, który miał fokus: klawiatura zostaje na przycisku o tym samym numerze
    // (mysz i palec nie, bo fokus na liście odznaczyłby właśnie upuszczony mebel)
    const held = document.activeElement as HTMLElement | null;
    const list = held?.matches(':focus-visible') ? [stOfferList, stPicked].find(l => l.contains(held)) : undefined;
    const nth = list ? [...list.querySelectorAll('button')].indexOf(held as HTMLButtonElement) : 0;
    // zawsze trzy miejsca o stałej wysokości: dodanie mebla wypełnia miejsce, panel nie rośnie;
    // miniaturę mebla można przeciągnąć na zdjęcie (albo kliknąć: bryła staje na wolnym miejscu i można ją przesunąć)
    // na telefonie lista jest daleko pod zdjęciem i przeciągnąć się nie da: dotknięcie całego wiersza stawia bryłę na zdjęciu
    // i przewija do zdjęcia (placeByClick), a napisy mówią „dotknij” zamiast „przeciągnij”
    const touch = touchUI(), placeLabel = (touch && V.placeLabelTouch) || V.placeLabel;
    stPicked.replaceChildren(...ST.picked.map((p, i) => h('li', {
      onclick: (e: MouseEvent) => { if (!(e.target as Element).closest('button')) placeByClick(p); },
    },
      h('button', {
        class: `advisor-studio__token${ST.boxes[p.url] ? ' is-placed' : ''}`, type: 'button', 'data-token': p.url, disabled: ST.busy,
        'aria-label': `${i + 1}. ${nameOf(p)}: ${placeLabel}`, title: placeLabel,
        onpointerdown: (e: PointerEvent) => startDrag(e, p, 'token'), onclick: () => placeByClick(p),
      },
        grip(),
        h('img', { src: p.img, alt: '', width: 56, height: 56, loading: 'lazy', draggable: 'false' }),
        ST.boxes[p.url] ? icon(CHECK_ICON) : null),
      h('span', null, h('b', { title: p.color ? `${nameOf(p)}, ${colorOf(p)}` : null }, `${i + 1}. ${nameOf(p)}`),
        ST.boxes[p.url] ? h('small', { class: 'is-placed' }, V.placed) : h('small', null, (touch && V.unplacedTouch) || V.unplaced || colorOf(p))),
      h('button', { class: 'link-button', type: 'button', onclick: () => togglePick(p), disabled: ST.busy }, V.remove || 'Usuń'))),
    ...Array.from({ length: MAX_PICK - ST.picked.length }, () => h('li', { class: 'is-empty' },
      h('button', {
        class: 'advisor-studio__slot-btn', type: 'button', disabled: ST.busy || (!pickerOn && !offer.items.length),
        onclick: (e: MouseEvent) => (pickerOn ? void openPicker(e.currentTarget as HTMLElement) : focusOffer()),
        // dane okna (ok. 280 kB) wczytują się już przy najechaniu, więc okno otwiera się od razu
        onpointerenter: () => { if (pickerOn) loadPicker().catch(() => {}); },
        onfocus: () => { if (pickerOn) loadPicker().catch(() => {}); },
      },
        h('span', { class: 'advisor-studio__slot', 'aria-hidden': 'true' }, '+'), h('span', null, V.empty || 'Dodaj mebel')))));
    renderOffer();
    if (list) {
      const all = [...list.querySelectorAll('button')], on = (b: HTMLButtonElement) => !b.disabled;
      (all.slice(nth).find(on) ?? all.slice(0, nth).reverse().find(on))?.focus({ preventScroll: true });
    }
    stConsent.hidden = stConsentCheck.checked = consentBox.checked;
    stToggle.hidden = !ST.result || ST.busy;
    stToggle.textContent = ST.showOriginal ? V.showResult || 'Pokaż wizualizację' : V.showOriginal || 'Pokaż moje zdjęcie';
    stDownload.hidden = !ST.result || ST.busy;
    stFix.hidden = !ST.result || ST.showOriginal || ST.busy;
    stUndo.hidden = !ST.prev;
    if (ST.result) stDownload.href = ST.result;
    paintScale();
    paintAddButtons();
    paintGo();
    saveState();
  }
  /** Główny przycisk: po każdej zmianie układu (także suwakiem i strzałkami, stąd wywołanie w saveState). */
  function paintGo() {
    const again = moved(), n = ST.picked.length;
    stGo.disabled = ST.busy;
    stGo.textContent = n ? `${(again && V.goAgain) || V.go || 'Wstaw do zdjęcia'} (${n})` : 'Wybierz meble';
    stGo.classList.toggle('is-nudge', again); // przycisk raz się odzywa, gdy mebel zmienił miejsce
  }
  /** Kadr studia: zdjęcie albo wizualizacja, kropki na wizualizacji, bryły wybranych mebli na zdjęciu klienta. */
  // ----- gdzie kupić te meble: zaraz pod wizualizacją kod pocztowy → strona salonów z kolekcją z wizualizacji ------
  const locUrl = boot.chatUrl ? boot.chatUrl.replace(/\/chat\/?$/, '/lokalizacja') : '';
  let buyGuess: 'idle' | 'busy' | 'done' = 'idle', buyTyped = false;
  function paintBuy() {
    const show = !!ST.result && !ST.showOriginal && !ST.busy;
    stBuy.hidden = !show;
    if (!show) return;
    // jedna kolekcja na wizualizacji: salony z tą kolekcją; kilka kolekcji: wszystkie salony
    const slugs = [...new Set(ST.made.map(p => (collectionsCache[p.collection] || '').split('/').filter(Boolean).pop() || ''))];
    stBuyCol.value = slugs.length === 1 ? slugs[0] : '';
    stBuyCol.disabled = !stBuyCol.value;
    // meble z wizualizacji dla strony salonów (store-finder.ts): salon z wszystkimi kolekcjami albo który mebel gdzie
    stBuy.querySelectorAll('input[name="m"]').forEach(x => x.remove());
    for (const p of ST.made) {
      const slug = (collectionsCache[p.collection] || '').split('/').filter(Boolean).pop() || slugOf(p.collection);
      stBuy.append(h('input', { type: 'hidden', name: 'm', value: `${slug}|${nameOf(p)}|${p.url}` }));
    }
    void fillBuy();
  }
  /** Kod w polu po zgodzie w cookies (lib/postcode-guess.ts): zapamiętany wpisany wcześniej albo z przybliżonej lokalizacji. */
  async function fillBuy() {
    if (buyGuess !== 'idle' || buyTyped || stBuyCode.value) return;
    buyGuess = 'busy';
    const asked = postcodeConsent();
    const g = await guessPostcode(locUrl).catch(() => null);
    buyGuess = asked ? 'done' : 'idle'; // bez zgody spróbujemy jeszcze raz po decyzji w banerze
    if (!g || buyTyped || stBuyCode.value) return;
    stBuyCode.value = g.code;
    stBuyInfo.textContent = g.source === 'ip' ? V.buyGuessed || '' : '';
    stBuyInfo.hidden = !stBuyInfo.textContent;
  }
  document.addEventListener('liveo:consent', () => { if (!stBuy.hidden) void fillBuy(); });
  stBuyCode.addEventListener('input', () => {
    buyTyped = true;
    stBuyCode.removeAttribute('aria-invalid');
    stBuyInfo.hidden = true;
  });
  stBuy.addEventListener('submit', e => {
    const code = normalizePostcode(stBuyCode.value);
    if (!code) {
      e.preventDefault();
      stBuyInfo.textContent = V.buyInvalid || '';
      stBuyInfo.hidden = false;
      stBuyCode.setAttribute('aria-invalid', 'true');
      stBuyCode.focus();
      return;
    }
    stBuyCode.value = code;
    rememberPostcode(code);
    track('doradca_gdzie_kupic', { kolekcja: stBuyCol.value || 'wszystkie' });
  });
  // ----- przestawianie po wizualizacji: meble, które stoją na swoich miejscach, zostają na zdjęciu prawdziwe ----------
  // Bryłą jest tylko mebel wybrany, przestawiony albo dodany później. Tło to wizualizacja, w której w miejsce tego mebla
  // wróciło zdjęcie klienta (lib/erase-piece.js); liczy się raz na zestaw zdjętych mebli, do tego czasu widać poprzednie.
  type Shot = { src: string; gone: string[] };
  let shots = new Map<string, Shot>(), shotsOf: { result: string | null; spots: Spot[] } = { result: null, spots: [] }, shotNow: Shot | null = null;
  const editing = () => !!ST.result && ST.showOriginal;
  /** Układ, z którego powstała wizualizacja (ST.sig): bryły mebli i suwak wielkości. */
  function madeLayout(): { boxes: Map<string, Box | null>; scale: number } {
    try {
      const [list, scale] = JSON.parse(ST.sig);
      return { boxes: new Map(list), scale };
    } catch { return { boxes: new Map(), scale: 0 }; }
  }
  /** Mebel z wizualizacji stoi tam, gdzie na niej (ustawienie i wielkość bez zmian). */
  function inPlace(p: Product) {
    const { boxes, scale } = madeLayout(), a = boxes.get(p.url), b = ST.boxes[p.url] ?? null;
    if (a === undefined || !ST.picked.some(q => q.url === p.url)) return false;
    if (!a && !b) return true; // ustawił go model i nikt go nie ruszał: suwak wielkości dotyczy tylko brył
    return scale === ST.scale && (!!a && !!b && (['ax', 'ay', 'turn', 'w', 'h', 'd', 'e'] as const).every(k => Math.abs((a[k] || 0) - (b[k] || 0)) < 0.11));
  }
  const active = (p: Product) => !!ST.boxes[p.url] && (sel === p.url || (!!drag?.on && drag.p.url === p.url) || (turnFor === p.url && stTurn.contains(document.activeElement)));
  function paintBackdrop() {
    if (!editing() || !S.photo || ST.forPhoto !== S.photo) return;
    if (shotsOf.result !== ST.result || shotsOf.spots !== ST.spots) {
      for (const s of shots.values()) if (s.src.startsWith('blob:')) URL.revokeObjectURL(s.src);
      shots = new Map([['', { src: ST.result!, gone: [] }]]);
      shotsOf = { result: ST.result, spots: ST.spots };
      shotNow = null;
    }
    const gone = ST.made.filter(p => active(p) || !inPlace(p)).map(p => p.url), key = gone.join(' ');
    if (!shots.has(key)) {
      const mine = shots, was = shotNow ?? shots.get('')!;
      shots.set(key, was); // liczy się: na razie zostaje to, co widać
      void withoutPieces(gone).catch(() => ({ src: S.photo!, gone: ST.made.map(p => p.url) })).then(shot => { // bez obrazu: samo zdjęcie i bryły
        if (shots !== mine) { if (shot.src.startsWith('blob:')) URL.revokeObjectURL(shot.src); return; }
        shots.set(key, shot);
        paintBoxes();
      });
    }
    shotNow = shots.get(key)!;
    if (stImg.src !== shotNow.src) stImg.src = shotNow.src;
  }
  /** Wizualizacja bez mebli `gone`. */
  async function withoutPieces(gone: string[]): Promise<Shot> {
    if (ST.made.every(p => gone.includes(p.url))) return { src: S.photo!, gone }; // nic nie zostaje: samo zdjęcie klienta
    const { boxes, scale } = madeLayout(), spots = ST.spots, made = ST.made;
    const [photo, shot] = await Promise.all([loadImg(S.photo!), loadImg(ST.result!)]);
    const w = shot.naturalWidth, hh = shot.naturalHeight, W = 192, H = Math.max(2, Math.round((W * hh) / w));
    const vw = view(W, H, scaledCamera(ST.cam || DEFAULT_CAMERA, scale || 100));
    const pixels = (cw: number, ch: number, draw: (g: CanvasRenderingContext2D) => void) => {
      const g = canvasOf(cw, ch).getContext('2d', { willReadFrequently: true })!;
      g.imageSmoothingQuality = 'high';
      draw(g);
      return g.getImageData(0, 0, cw, ch);
    };
    // bryły od najdalszej: zdejmowane na czerwono, stojące na niebiesko; bliższa zasłania dalszą tak jak na wizualizacji
    let lost = false;
    const plan = pixels(W, H, g => {
      g.lineJoin = 'round';
      g.lineWidth = 1;
      const all = made.flatMap((p, i) => {
        const b = boxes.get(p.url) ?? pieceAt(vw, p, spots.find(s => s.n === i + 1)), s = b && shapes(vw, b);
        if (!s && gone.includes(p.url)) lost = true;
        return s ? [{ s, off: gone.includes(p.url) }] : [];
      });
      for (const { s, off } of all.sort((a, b) => b.s.dist - a.s.dist)) {
        g.fillStyle = g.strokeStyle = off ? '#f00' : '#00f';
        for (const f of s.faces) {
          g.beginPath();
          for (const q of f.pts) g.lineTo(q[0], q[1]);
          g.closePath();
          g.fill();
          g.stroke();
        }
      }
    }).data;
    const pick = (c: number) => Uint8Array.from({ length: W * H }, (_v, i) => (plan[i * 4 + c] > 127 ? 1 : 0));
    const small = (img: HTMLImageElement) => pixels(W, H, g => g.drawImage(img, 0, 0, W, H)).data;
    const m = eraseMask(small(photo), small(shot), W, H, pick(0), pick(2), lost);
    const out = pixels(w, hh, g => g.drawImage(shot, 0, 0));
    patchPhoto(out.data, pixels(w, hh, g => g.drawImage(photo, 0, 0, w, hh)).data, w, hh, m, W, H);
    const c = canvasOf(w, hh);
    c.getContext('2d')!.putImageData(out, 0, 0);
    const blob = await new Promise<Blob | null>(ok => c.toBlob(ok, 'image/jpeg', 0.92));
    if (!blob) throw new Error('blob');
    const src = URL.createObjectURL(blob);
    await loadImg(src); // podmiana bez mignięcia
    return { src, gone };
  }
  /** Mebel, który model ustawił sam: bryła w jego wielkości wokół kropki z numerem. */
  function pieceAt(vw: View, p: Product, sp?: Spot): Box | null {
    if (!sp) return null;
    const base = baseBox(p), u = (sp.x / 100) * vw.width, v = (sp.y / 100) * vw.height;
    const put = (y: number) => (onWall(base) ? placeOnWall(vw, base, u, y) : placeBase(vw, base, u, y));
    const r = shapes(vw, put(v))?.bbox;
    return r ? put(v + (r.y1 - r.y0) / 2) : null;
  }
  function paintStage() {
    paintBuy();
    const showing = ST.result && !ST.showOriginal ? ST.result : S.photo!;
    if (editing()) paintBackdrop(); else if (stImg.src !== showing) stImg.src = showing;
    stImg.alt = ST.result && !ST.showOriginal ? `Wizualizacja: ${ST.made.map(nameOf).join(', ')} we wnętrzu z Twojego zdjęcia` : 'Twoje zdjęcie pokoju';
    // kropki tylko na wizualizacji: numer jak na liście, nazwa po najechaniu, klik prowadzi do mebla.
    // Mebel da się też chwycić i przestawić (startDrag z lift): za obszar jego bryły (pod kropkami; gdy model ustawił
    // mebel sam, za pole wokół kropki) albo za samą kropkę. Myszą od razu, palcem po przytrzymaniu.
    // W trakcie takiego przeciągania warstwa zostaje w DOM (usunięty element pod palcem przerywa dotyk), tylko gaśnie.
    if (drag?.lift) return renderBoxes();
    const shown = (ST.result && !ST.showOriginal ? ST.spots : []).flatMap(sp => {
      const p = ST.made[sp.n - 1];
      return p ? [{ sp, p, lift: ST.picked.some(x => x.url === p.url) }] : [];
    });
    const grab = (p: Product) => (e: PointerEvent) => startDrag(e, p, 'box', true);
    const areaOf = (sp: Spot) => (sp.r ? (sp.r[2] - sp.r[0]) * (sp.r[3] - sp.r[1]) : 0);
    stSpots.classList.toggle('is-hinting', !coachOff.has('lift')); // do pierwszego podniesienia narożniki mebli raz mrugają
    stSpots.replaceChildren(...shown.filter(s => s.lift).sort((a, b) => areaOf(b.sp) - areaOf(a.sp)).map(({ sp, p }) => h('li', {
      class: `advisor-studio__area${sp.r ? '' : ' is-dot'}`, 'aria-hidden': 'true', title: liftTipText(), onpointerdown: grab(p),
      style: sp.r ? `left:${sp.r[0]}%;top:${sp.r[1]}%;width:${sp.r[2] - sp.r[0]}%;height:${sp.r[3] - sp.r[1]}%` : `left:${sp.x}%;top:${sp.y}%`,
    })), ...shown.map(({ sp, p, lift }) => {
      return h('li', { class: `advisor-studio__spot${sp.x > 55 ? ' is-left' : ''}`, style: `--x:${sp.x}%;--y:${sp.y}%`, onpointerenter: (e: PointerEvent) => fitCard(e.currentTarget as HTMLElement), onfocusin: (e: FocusEvent) => fitCard(e.currentTarget as HTMLElement) },
        h('a', {
          href: p.url, 'aria-label': `${sp.n}. ${nameOf(p)}`, draggable: 'false', onpointerdown: lift ? grab(p) : null,
          // klik, który kończy przeciąganie zaczęte na kropce, nie otwiera strony mebla; pierwsze dotknięcie palcem pokazuje
          // kartę mebla, dopiero następne (karty albo kropki) otwiera stronę. Klawiatura (detail 0) otwiera ją od razu
          onclick: (e: MouseEvent) => {
            const li = (e.currentTarget as HTMLElement).closest('li')!, first = touchUI() && e.detail > 0 && !li.classList.contains('is-open');
            if (first || (dragEnd.url === p.url && performance.now() - dragEnd.t < 400)) e.preventDefault();
            if (first) li.classList.add('is-open');
          },
        },
          h('span', { class: 'advisor-studio__dot', 'aria-hidden': 'true' }, String(sp.n)),
          // karta jak przy kropkach na stronie głównej: zdjęcie mebla, nazwa, wymiary, link
          h('span', { class: 'advisor-studio__label', 'aria-hidden': 'true' },
            p.img ? h('img', { class: 'advisor-studio__label-img', src: p.img, alt: '', width: 72, height: 72, loading: 'lazy', decoding: 'async' }) : null,
            h('span', { class: 'advisor-studio__label-text' },
              h('span', { class: 'advisor-studio__label-name' }, nameOf(p)),
              p.dims ? h('span', { class: 'advisor-studio__label-spec' }, p.dims) : null,
              h('small', null, 'Zobacz mebel →')))));
    }));
    renderBoxes();
  }
  /** Karta mebla przy kropce przesuwa się tak, żeby cała była w kadrze (na telefonie ucinała ją krawędź zdjęcia). */
  function fitCard(li: HTMLElement) {
    const card = li.querySelector<HTMLElement>('.advisor-studio__label')!;
    card.style.translate = '';
    const r = card.getBoundingClientRect(), f = stFrame.getBoundingClientRect();
    card.style.translate = `${clampN(r.left, f.left + 6, f.right - r.width - 6) - r.left}px calc(-50% + ${clampN(r.top, f.top + 6, f.bottom - r.height - 6) - r.top}px)`;
  }
  document.addEventListener('pointerdown', e => stSpots.querySelectorAll('.is-open').forEach(li => { if (!li.contains(e.target as Node)) li.classList.remove('is-open'); }));
  /** Pasek pod zdjęciem: co można zrobić (przeciągnąć z listy albo przesunąć bryłę) i że to opcjonalne. */
  function paintCoach() {
    if (coachT) return; // poprzednia podpowiedź właśnie gaśnie: następna po niej
    const onResult = !!ST.result && !ST.showOriginal;
    const mode: CoachMode = ST.busy || !ST.picked.length ? ''
      : onResult ? (ST.spots.some(sp => ST.picked.some(p => p.url === ST.made[sp.n - 1]?.url)) ? 'lift' : '')
        : moved() ? 'again' : 'boxes';
    const show = !!mode && !coachOff.has(mode);
    if (show) {
      coachMode = mode;
      stCoachTitle.textContent = (mode === 'lift' ? (touchUI() && V.hintLiftTouch) || V.hintLift : mode === 'again' ? V.hintAgain
        : ST.picked.some(p => ST.boxes[p.url]) ? V.hintMove : (touchUI() && V.hintDragTouch) || V.hintDrag) || '';
      stCoachSub.textContent = (mode === 'lift' ? V.hintLiftSub : mode === 'again' ? '' : V.hintOptional) || '';
    }
    stCoach.hidden = !show;
  }
  /** Podpowiedź zrobiła swoje (pierwsze przesunięcie bryły, pierwszy mebel podniesiony z wizualizacji) albo „×”: gaśnie.
   *  Obrót jej nie gasi: na telefonie leży nad suwakami i znikając, wysunęłaby suwak spod palca. */
  function coachDone(fade = true, mode: CoachMode = 'boxes') {
    if (!mode || coachOff.has(mode)) return;
    coachOff.add(mode);
    if (coachMode !== mode || stCoach.hidden || coachT) return;
    if (!fade || reducedMotion()) return paintCoach();
    stCoach.classList.add('is-leaving');
    coachT = window.setTimeout(() => { coachT = 0; stCoach.classList.remove('is-leaving'); paintCoach(); }, 340);
  }
  $('[data-studio-coach-close]').addEventListener('click', () => {
    coachDone(false, coachMode);
    (stBoxes.querySelector<HTMLElement>('.advisor-studio__box') ?? stPicked.querySelector<HTMLElement>('[data-token]') ?? stGo).focus({ preventScroll: true });
  });
  const tokenOf = (p: Product) => [...stPicked.querySelectorAll<HTMLElement>('[data-token]')].find(el => el.dataset.token === p.url) ?? null;

  /** Obszar samego obrazu (object-fit: contain zostawia pasy po bokach albo u góry i dołu) we współrzędnych okna. */
  function contentRect() {
    const r = stImg.getBoundingClientRect();
    const nw = stImg.naturalWidth || r.width || 1, nh = stImg.naturalHeight || r.height || 1;
    const k = Math.min(r.width / nw, r.height / nh), w = nw * k, hh = nh * k;
    return { left: r.left + (r.width - w) / 2, top: r.top + (r.height - hh) / 2, width: w, height: hh };
  }
  /** Warstwy kropek i brył leżą dokładnie na obrazie: pozycje liczą się od jego krawędzi, nie od ramki. */
  function fitLayers() {
    const c = contentRect(), f = stFrame.getBoundingClientRect();
    if (!c.width || !c.height) return;
    const s = stFrame.style;
    // kadr w proporcjach obrazu (styles/advisor-app.css): na ścianie bez pasów; warstwy i tak liczą się od samego obrazu
    if (stImg.naturalWidth && stImg.naturalHeight) s.setProperty('--ar', String(stImg.naturalWidth / stImg.naturalHeight));
    s.setProperty('--cx', `${c.left - f.left}px`);
    s.setProperty('--cy', `${c.top - f.top}px`);
    s.setProperty('--cw', `${c.width}px`);
    s.setProperty('--ch', `${c.height}px`);
    paintBoxes(); // etykiety brył i numery mają stałą wielkość na ekranie
  }
  stImg.addEventListener('load', fitLayers);
  if ('ResizeObserver' in window) new ResizeObserver(fitLayers).observe(stImg);

  // ----- aparat zdjęcia: bryły w perspektywie --------------------------------------------------------------------
  // Do odpowiedzi Workera (albo bez niej) typowe ustawienia aparatu z telefonu; suwak „Wielkość mebli na zdjęciu”
  // poprawia wysokość aparatu, czyli skalę wszystkich brył naraz. Bryły zapisujemy w procentach zdjęcia, więc zmiana
  // aparatu albo suwaka nie przesuwa ich, tylko zmienia ich wielkość.
  let photoDim = { src: '', w: 0, h: 0 }, sizing = '', camAsked = '';
  const effCam = (): Cam => scaledCamera(ST.cam || DEFAULT_CAMERA, ST.scale);
  /** Wymiary zdjęcia klienta w pikselach (bryły są w jego perspektywie, także gdy kadr pokazuje wizualizację). */
  const photoSize = () => (S.photo && photoDim.src === S.photo ? photoDim : null);
  const viewNow = (): View | null => { const d = photoSize(); return d ? view(d.w, d.h, effCam()) : null; };
  function ensurePhotoSize() {
    const src = S.photo;
    if (!src || photoDim.src === src || sizing === src) return;
    sizing = src;
    const img = new Image();
    img.onload = () => {
      sizing = '';
      if (S.photo !== src) return;
      photoDim = { src, w: img.naturalWidth, h: img.naturalHeight };
      keepMade(() => rebase(null));
      renderBoxes();
    };
    img.onerror = () => { sizing = ''; };
    img.src = src;
  }
  /** Jedyna droga zdjęcia do Workera. Bez aktualnej zgody nic nie wychodzi; nowe zdjęcie, „Zacznij od nowa” i cofnięcie zgody
   *  przerywają zapytania w drodze (cutNet), więc `signal` trzeba wziąć przed pierwszym await. */
  function sendPhoto(path: string, body: object, signal: AbortSignal): Promise<Response> {
    if (!consentBox.checked) return Promise.reject(new DOMException('brak zgody', 'AbortError'));
    return fetch(visUrl + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, consent: true }), signal,
    });
  }
  /** Raz na zdjęcie, tylko przy zgodzie i dopiero, gdy klient wybrał mebel do wstawienia: tyle mówi treść zgody.
   *  Nie w trakcie odtwarzania stanu karty: zapisana kamera wraca razem z bryłami. */
  function askCamera() {
    const photo = S.photo;
    if (!photo || !visUrl || restoring || !consentBox.checked || !ST.picked.length || ST.cam !== undefined || camAsked === photo) return;
    camAsked = photo;
    const { signal } = net;
    void (async () => {
      let cam: Cam | null = null;
      try {
        const res = await sendPhoto('/kamera', { image: await shrink(photo, 1024) }, signal);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.camera && typeof data.camera === 'object') cam = cleanCamera(data.camera);
      } catch { return; } // zerwane zapytanie (sieć, wyjście na stronę mebla): typowe ustawienia, następne wejście zapyta jeszcze raz
      if (signal.aborted || ST.forPhoto !== photo || ST.cam !== undefined) return;
      const before = viewNow();
      keepMade(() => { ST.cam = cam; rebase(before); });
      renderBoxes();
      saveState();
    })();
  }
  /** Bryły przeliczone przez program (odczyt aparatu, wymiary zdjęcia), nie przestawione przez klienta: meble dalej stoją jak na wizualizacji. */
  function keepMade(change: () => void) {
    const still = ST.made.filter(p => inPlace(p));
    change();
    if (!still.length) return;
    const { boxes, scale } = madeLayout();
    for (const p of still) boxes.set(p.url, ST.boxes[p.url] ?? null);
    ST.sig = sigOf([[...boxes], scale]);
  }
  /** Po zmianie aparatu albo suwaka: kotwice brył na podłodze pod (nowym) horyzontem, stykające się bryły dalej się stykają. */
  function rebase(before: View | null) {
    const after = viewNow();
    if (!after) return;
    const urls = ST.picked.map(p => p.url).filter(u => ST.boxes[u]);
    const old = urls.map(u => ST.boxes[u]);
    const kept = before ? keepTouching(before, after, old) : old;
    urls.forEach((u, i) => { ST.boxes[u] = clampAnchor(after, kept[i] || old[i]); });
    // po nowym odczycie kamery (inne ściany) meble stojące zostają w pokoju
    urls.forEach(u => { ST.boxes[u] = insideRoom(after, ST.boxes[u], urls.filter(x => x !== u).map(x => ST.boxes[x])); });
    urls.forEach(u => { if (!onWall(ST.boxes[u])) ST.boxes[u] = keepInFrame(after, ST.boxes[u]); }); // większy mebel nie wychodzi za zdjęcie
    // meble wiszące na ścianach nowego widoku (np. gdy model kamery podał, gdzie są ściany), w tym samym miejscu zdjęcia
    urls.forEach(u => {
      const b = ST.boxes[u];
      const wp = onWall(b) ? wallPointOf(after, b) : null;
      if (wp) ST.boxes[u] = placeOnWall(after, b, wp[0], wp[1], urls.filter(x => x !== u).map(x => ST.boxes[x]));
    });
  }
  function setScale(v: number) {
    const next = clampN(Math.round(v / 5) * 5, SCALE_LIMITS[0], SCALE_LIMITS[1]);
    if (next === ST.scale) return paintScale();
    mark('scale');
    const before = viewNow();
    ST.scale = next;
    rebase(before);
    paintBoxes();
    paintScale();
  }
  /** Suwak wielkości pod zdjęciem: tylko gdy na zdjęciu klienta stoi jakaś bryła. */
  function paintScale() {
    stScale.hidden = ST.busy || !!(ST.result && !ST.showOriginal) || !ST.picked.some(p => ST.boxes[p.url]);
    stScaleInput.value = String(ST.scale);
    stScaleOut.textContent = `${ST.scale}%`;
    stScaleSteps.forEach(b => { const up = Number(b.dataset.studioScaleStep) > 0; b.disabled = up ? ST.scale >= SCALE_LIMITS[1] : ST.scale <= SCALE_LIMITS[0]; });
  }
  // palec zaczął na suwaku, ale przewija stronę: przeglądarka zdążyła zmienić wartość, więc wraca układ sprzed dotknięcia
  for (const el of [stScaleInput, stTurnInput]) {
    let was: Snap | null = null, old: Snap[] = [];
    el.addEventListener('pointerdown', () => { was = snapNow(); old = [...hist]; histKey = ''; });
    el.addEventListener('pointercancel', () => {
      if (!was) return;
      restore(was);
      hist.splice(0, hist.length, ...old);
      was = null;
      histKey = hintFor = '';
      updateStudio();
    });
  }
  stScaleInput.addEventListener('input', () => setScale(Number(stScaleInput.value)));
  stScaleInput.addEventListener('change', () => saveState());
  stScaleSteps.forEach(b => b.addEventListener('click', () => { setScale(ST.scale + Number(b.dataset.studioScaleStep)); saveState(); }));

  // ----- bryły na zdjęciu: SVG na całym kadrze (viewBox = piksele zdjęcia), ściany od najdalszej, etykieta nad bryłą ------
  type BoxEl = {
    svg: SVGSVGElement; g: SVGGElement; faces: SVGGElement; edges: SVGGElement; tags: SVGGElement; mark: SVGGElement; hit: SVGPathElement; tintSrc: string;
    chip: HTMLElement; num: HTMLElement; name: HTMLElement; size: HTMLElement; rot: HTMLButtonElement; swap: HTMLButtonElement; del: HTMLButtonElement; hint: HTMLElement;
  };
  const boxEls = new Map<string, BoxEl>();
  let sel = ''; // bryła wybrana (fokus, dotknięcie, przeciąganie): obrys w kolorze mosiądzu
  let hintFor = '', hintText = '', hintT = 0; // podpis „Styka się z 2” / „Odstęp 24 cm” przy ostatnio przesuniętej bryle
  const SVGNS = 'http://www.w3.org/2000/svg';
  const sv = (tag: string, attrs: Record<string, string | number>) => {
    const el = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  };
  const othersOf = (p: Product) => ST.picked.filter(q => q.url !== p.url && ST.boxes[q.url]).map(q => ST.boxes[q.url]);
  // półka i lustro wiszą na ścianie: jeżdżą po ścianach pokoju, obrót wynika ze ściany, dosuwają się tylko do innych wiszących
  const onWall = (b: Box | null | undefined) => !!b && (b.e || 0) > 0;
  // ława i stół stoją swobodnie: nie dosuwają się do ścian ani do sąsiadów i inne meble nie dosuwają się do nich
  const isFree = (p: Product) => freeStanding(p.type);
  // meble, których podgląd (packshot) idzie do modelu w bryle na obrazie z bryłami
  const PIC_TYPES = new Set(['polka', 'lustro']);
  const snapTargets = (p: Product, b: Box) => (onWall(b) ? othersOf(p).filter(onWall)
    : ST.picked.filter(q => q.url !== p.url && ST.boxes[q.url] && !isFree(q)).map(q => ST.boxes[q.url]));
  /** Dosunięcie do sąsiadów, a mebla stojącego także do ściany, gdy stoi przy niej (toWall: tylko ze ścianami z kamery).
   *  `hold`: bryła była dosunięta do ściany w poprzednim kroku przeciągania, więc odkleja się dopiero dalej (bez skakania). */
  // Mebel stojący nie wychodzi za ściany pokoju (insideRoom), także ława i stół, które się do nich nie dosuwają
  // i nie wychodzi za zdjęcie (keepInFrame): przy krawędzi kadr ucinał go w pół
  const settle = (vw: View, p: Product, b: Box, hold = false): { box: Box; wall: string | null } => {
    if (!onWall(b)) b = keepInFrame(vw, b);
    if (isFree(p) && !onWall(b)) return { box: insideRoom(vw, b, othersOf(p)), wall: null };
    const s1 = snap(vw, b, snapTargets(p, b), SNAP_CM).box;
    if (onWall(s1)) return { box: keepInFrame(vw, s1, othersOf(p)), wall: null };
    const t = toWall(vw, s1, othersOf(p), hold ? WALL_HOLD_CM : undefined);
    return t.wall ? t : { box: insideRoom(vw, t.box, othersOf(p)), wall: null };
  };
  function makeBox(p: Product): BoxEl {
    // ściany rysują się od nowa przy każdym ruchu; palec trzyma stały, przezroczysty obrys bryły (hit), bo zdjęty z DOM
    // element pod palcem przerywa przeciąganie dotykiem (pointercancel)
    // w środku: ściany bryły, krawędzie, podpisy ścian, numer
    const g = sv('g', { class: 'advisor-studio__box', tabindex: 0, role: 'button' }) as SVGGElement;
    const shape = sv('g', { class: 'advisor-studio__shape' });
    const faces = sv('g', {}) as SVGGElement, edges = sv('g', {}) as SVGGElement, mark = sv('g', { class: 'advisor-studio__badge' }) as SVGGElement;
    const tags = sv('g', { class: 'advisor-studio__tags', 'aria-hidden': 'true' }) as SVGGElement; // „przód”, „tył”, „bok” na ścianach bryły
    shape.append(faces, edges, tags, mark);
    const hit = sv('path', { class: 'advisor-studio__hit' }) as SVGPathElement;
    const svg = sv('svg', { class: 'advisor-studio__box-svg', 'data-box': p.url }) as SVGSVGElement;
    g.append(shape, hit);
    svg.append(g);
    const grab = (e: PointerEvent) => startDrag(e, p, 'box');
    hit.addEventListener('pointerdown', grab);
    g.addEventListener('keydown', e => boxKey(e, p));
    g.addEventListener('focus', () => select(p.url));
    const num = h('b', { class: 'advisor-studio__chip-n' });
    const name = h('span', { class: 'advisor-studio__chip-name' });
    const size = h('span', { class: 'advisor-studio__chip-size' });
    // obrót na zdjęciu: dotknięcie obraca o 45°, pociągnięcie przycisku w bok płynnie (spin); dokładny kąt daje suwak pod zdjęciem
    const rot = h('button', {
      class: 'advisor-studio__chip-btn is-turn', type: 'button', hidden: onWall(baseBox(p)), onpointerdown: (e: PointerEvent) => spin(e, p),
      onclick: () => { if (performance.now() - spunAt > 300) rotate(p, 45); },
    }, icon(ROTATE_ICON)) as HTMLButtonElement;
    // zamiana: okno katalogu na jeden mebel, nowy staje w miejscu tego (tylko tam, gdzie jest okno katalogu)
    const swap = h('button', { class: 'advisor-studio__chip-btn', type: 'button', 'data-swap': '', onclick: (e: MouseEvent) => void openReplace(p, e.currentTarget as HTMLElement), hidden: !pickerOn }, icon(SWAP_ICON)) as HTMLButtonElement;
    const del = h('button', { class: 'advisor-studio__chip-btn', type: 'button', onclick: () => unplace(p) }, icon(CLOSE_ICON)) as HTMLButtonElement;
    const hint = h('span', { class: 'advisor-studio__chip-hint', 'aria-hidden': 'true', hidden: true });
    const chip = h('div', { class: 'advisor-studio__chip', 'data-chip': p.url },
      h('span', { class: 'advisor-studio__chip-grab', 'aria-hidden': 'true', onpointerdown: grab }, num, name, size), rot, swap, del, hint);
    chip.addEventListener('focusin', () => select(p.url));
    for (const el of [svg, chip]) el.addEventListener('animationend', () => el.classList.remove('is-new'));
    return { svg, g, faces, edges, tags, mark, hit, chip, num, name, size, rot, swap, del, hint, tintSrc: '' };
  }
  /** Mebel wycięty z białego tła zdjęcia katalogowego (raz na zdjęcie): sam mebel jako obraz i jego średni kolor.
   *  null, gdy zdjęcie nie jest packshotem na bieli (kuchnia w aranżacji): zostaje bryła. undefined, gdy się nie wczytało. */
  type Cut = { src: string; w: number; h: number; rgb: number[] };
  const cuts = new Map<string, Promise<Cut | null | undefined>>();
  const HOLE_TYPES = new Set(['stol', 'lawa', 'biurko', 'toaletka']); // meble na nogach: prześwit pod blatem to tło
  function cutOf(src: string, type: string) {
    let job = cuts.get(src);
    if (!job) cuts.set(src, job = (async () => {
      try {
        const img = new Image();
        img.decoding = 'async';
        img.src = src;
        await img.decode();
        const k = Math.min(1, 720 / Math.max(img.naturalWidth, img.naturalHeight)); // dość na ekran telefonu i komputera
        const W = Math.round(img.naturalWidth * k), H = Math.round(img.naturalHeight * k);
        const cv = document.createElement('canvas');
        cv.width = W; cv.height = H;
        const cx = cv.getContext('2d', { willReadFrequently: true })!;
        cx.fillStyle = '#fff';
        cx.fillRect(0, 0, W, H);
        cx.drawImage(img, 0, 0, W, H);
        const data = cx.getImageData(0, 0, W, H);
        const r = cutout(data.data, W, H, { holes: HOLE_TYPES.has(type) });
        if (r.kept > 0.95 || r.x1 <= r.x0 || r.y1 <= r.y0) return null;
        const w = r.x1 - r.x0 + 1, hh = r.y1 - r.y0 + 1;
        cv.width = w; cv.height = hh; // sam mebel, bez pustych marginesów zdjęcia
        cx.putImageData(data, -r.x0, -r.y0);
        return { src: cv.toDataURL('image/png'), w, h: hh, rgb: r.rgb };
      } catch { cuts.delete(src); }
    })());
    return job;
  }
  /** Bryła w kolorze mebla (średni kolor jego zdjęcia): front, jaśniejszy wierzch, ciemniejsze boki. Do tego czasu szara. */
  function tint(el: BoxEl, p: Product) {
    const src = p.imgBig || p.img;
    if (el.tintSrc === src) return;
    el.tintSrc = src;
    void cutOf(src, p.type).then(cut => {
      if (el.tintSrc !== src) return;
      if (cut === undefined) el.tintSrc = ''; // chwilowy brak sieci: następne rysowanie spróbuje jeszcze raz
      if (!cut) return;
      const tone = (f: number) => `rgb(${cut.rgb.map(v => Math.round(f > 1 ? 255 - (255 - v) / f : v * f)).join(' ')})`;
      for (const [k, f] of [['front', 1], ['top', 1.35], ['side', 0.78]] as const) el.svg.style.setProperty(`--lv-${k}`, tone(f));
      el.svg.classList.add('is-tinted');
    });
  }
  /** Bryły wybranych mebli na zdjęciu klienta (nie na gotowej wizualizacji). Elementy powstają raz na mebel, potem są
   *  tylko przerysowywane, więc fokus i przeciąganie trwają. Kolejność w DOM = numer mebla (kolejność klawisza Tab). */
  function renderBoxes() {
    const on = !ST.result || ST.showOriginal;
    const placed = on ? ST.picked.filter(p => ST.boxes[p.url]) : [];
    for (const [url, el] of boxEls) if (!placed.some(p => p.url === url)) { el.svg.remove(); el.chip.remove(); boxEls.delete(url); }
    const els = placed.flatMap(p => {
      let el = boxEls.get(p.url);
      if (!el) { el = makeBox(p); boxEls.set(p.url, el); }
      return [el.svg, el.chip];
    });
    if (els.length !== stBoxes.children.length || els.some((el, i) => stBoxes.children[i] !== el)) stBoxes.replaceChildren(...els);
    stBoxes.hidden = !placed.length;
    paintBoxes();
  }
  const pts = (f: { pts: number[][] }) => f.pts.map(q => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(' ');
  /** Rysuje bryły mebli w perspektywie zdjęcia (ściany, krawędzie, numer na froncie) i etykiety nad nimi (bez nachodzenia).
   *  Po wizualizacji mebel stojący na swoim miejscu jest na niej prawdziwy: jego bryła jest niewidoczna, ale dalej łapie palec i fokus. */
  function paintBoxes() {
    paintBackdrop();
    paintTurn();
    const d = photoSize(), c = contentRect();
    if (!d || !c.width || stBoxes.hidden) return;
    const vw = view(d.w, d.h, effCam());
    const k = d.w / c.width; // piksele zdjęcia na piksel ekranu: numer i etykieta mają stałą wielkość na ekranie
    stBoxes.classList.toggle('is-compact', c.width < 480); // wąskie zdjęcie (telefon): na etykiecie numer i wymiary, nazwy są na liście
    const rows = ST.picked.flatMap((p, i) => {
      const el = boxEls.get(p.url), box = ST.boxes[p.url];
      return el && box ? [{ p, n: i + 1, el, box, s: shapes(vw, box), lay: null as { x0: number; y0: number; x1: number; y1: number; cx: number } | null }] : [];
    });
    for (const row of rows) {
      const { p, n, el, box, s } = row;
      tint(el, p);
      el.svg.setAttribute('viewBox', `0 0 ${d.w} ${d.h}`);
      const busy = ST.busy;
      el.g.setAttribute('tabindex', busy ? '-1' : '0');
      el.g.setAttribute('aria-label', `${n}. ${nameOf(p)}, ${sizeOf(box)}, ${turnName(box.turn)}: ${V.boxMove || ''}`);
      el.svg.classList.toggle('is-selected', sel === p.url);
      const held = !!drag?.on && drag.p.url === p.url;
      el.svg.classList.toggle('is-dragging', held);
      el.chip.classList.toggle('is-held', held);
      el.chip.classList.toggle('is-selected', sel === p.url);
      if (fresh === p.url) { el.svg.classList.add('is-new'); el.chip.classList.add('is-new'); }
      if (!s) { el.svg.style.display = 'none'; el.chip.hidden = true; continue; }
      el.svg.style.display = '';
      el.svg.classList.toggle('is-real', editing() && !active(p) && inPlace(p) && !shotNow?.gone.includes(p.url));
      row.lay = { ...s.bbox, cx: s.top ? s.top[0] : (s.bbox.x0 + s.bbox.x1) / 2 };
      // bryła: ściany z jasną obwódką (czytelne na ciemnym zdjęciu), ciemne krawędzie na wierzchu, numer na froncie;
      // kolory ścian w CSS: szare, a po wycięciu zdjęcia w kolorze mebla (front jaśniejszy od boków)
      el.faces.replaceChildren(...s.faces.map(f => sv('polygon', { class: `advisor-studio__face is-${f.kind}`, points: pts(f) })));
      el.edges.replaceChildren(...s.faces.map(f => sv('polygon', { class: 'advisor-studio__edge', points: pts(f) })));
      const at = s.front || s.top || [(s.bbox.x0 + s.bbox.x1) / 2, (s.bbox.y0 + s.bbox.y1) / 2];
      el.mark.replaceChildren(sv('circle', { cx: at[0].toFixed(1), cy: at[1].toFixed(1), r: (10 * k).toFixed(1) }),
        Object.assign(sv('text', { x: at[0].toFixed(1), y: at[1].toFixed(1), dy: '0.35em', 'font-size': (12 * k).toFixed(1) }), { textContent: String(n) }));
      // pole chwytu nie mniejsze niż 48 px na ekranie (niska szafka na telefonie miała 40 px)
      const { x0, y0, x1, y1 } = s.bbox, px = Math.max(0, (48 * k - x1 + x0) / 2), py = Math.max(0, (48 * k - y1 + y0) / 2);
      el.hit.setAttribute('d', px || py ? `M${x0 - px},${y0 - py}H${x1 + px}V${y1 + py}H${x0 - px}Z` : s.faces.map(f => `M${pts(f)}Z`).join(''));
      // podpisy ścian: widać, czy mebel stoi przodem, bokiem czy tyłem (tylko na ścianach dość dużych na ekranie)
      el.tags.replaceChildren(...s.faces.flatMap(f => {
        const word = f.kind === 'front' ? V.faceFront : f.kind === 'back' ? V.faceBack : f.kind === 'left' || f.kind === 'right' ? V.faceSide : '';
        if (!word) return [];
        const xs = f.pts.map(q => q[0]), ys = f.pts.map(q => q[1]);
        const wide = (Math.max(...xs) - Math.min(...xs)) / k, high = (Math.max(...ys) - Math.min(...ys)) / k;
        if (wide < 34 || high < (f.kind === 'front' ? 46 : 18)) return [];
        const cx = xs.reduce((a, b) => a + b, 0) / xs.length, cy0 = ys.reduce((a, b) => a + b, 0) / ys.length;
        const cy = f.kind === 'front' ? Math.min(Math.max(...ys) - 9 * k, cy0 + 19 * k) : cy0; // na froncie pod numerem
        return [Object.assign(sv('text', { x: cx.toFixed(1), y: cy.toFixed(1), dy: '0.35em', 'font-size': (9.5 * k).toFixed(1), 'stroke-width': (3 * k).toFixed(1) }),
          { textContent: word.toLocaleUpperCase('pl') })];
      }));
      for (const [part, text] of [[el.num, `${n}.`], [el.name, shortName(p)], [el.size, sizeOf(box)]] as const) if (part.textContent !== text) part.textContent = text;
      el.rot.disabled = el.swap.disabled = el.del.disabled = busy;
      el.rot.title = fmt(V.rotate, { turn: turnName(box.turn) });
      el.rot.setAttribute('aria-label', `${labelOf(p)}: ${el.rot.title}`);
      el.swap.title = V.boxReplace || 'Zastąp innym meblem';
      el.swap.setAttribute('aria-label', `${el.swap.title}: ${labelOf(p)}`);
      el.del.title = V.boxRemove || '';
      el.del.setAttribute('aria-label', `${V.boxRemove}: ${labelOf(p)}`);
      el.hint.textContent = hintFor === p.url ? hintText : '';
      el.hint.hidden = hintFor !== p.url || !hintText;
    }
    fresh = '';
    // bliższa bryła zasłania dalszą
    [...rows].filter(r => r.s).sort((a, b) => b.s!.dist - a.s!.dist).forEach((r, i) => { r.el.svg.style.zIndex = String(i + 1); });
    // etykieta nad bryłą (przy górnej krawędzi zdjęcia pod nią); bliższa bryła ma pierwszeństwo, następne nie nachodzą
    const W = c.width, H = c.height, taken = [stBack, stCoach].filter(el => !el.hidden).map(el => el.getBoundingClientRect())
      .map(r => ({ x: r.left - c.left, y: r.top - c.top, w: r.width, h: r.height }));
    for (const { p, el, lay } of [...rows].filter(r => r.s && r.lay).sort((a, b) => a.s!.dist - b.s!.dist)) {
      // w trakcie przeciągania widać tylko etykietę mebla w ręku: reszta nie zasłania pokoju i nie skacze przed palcem
      el.chip.hidden = !!drag?.on && drag.p.url !== p.url;
      if (el.chip.hidden) continue;
      const cw = el.chip.offsetWidth, chh = el.chip.offsetHeight, gap = 8;
      const cx = lay!.cx / k, y0 = lay!.y0 / k, y1 = lay!.y1 / k;
      const left = clampN(cx - cw / 2, 4, W - cw - 4);
      let top = y0 - chh - gap, below = false;
      const fits = y1 + gap + chh <= H - 4; // pod meblem jest miejsce: spychana etykieta nie kładzie się na nim (niskiej półki nie dałoby się chwycić)
      if (top < 4) { below = true; top = fits ? y1 + gap : y0 + gap; }
      const avoid = fits ? [...taken, { x: lay!.x0 / k, y: y0, w: (lay!.x1 - lay!.x0) / k, h: y1 - y0 + 4 }] : taken;
      for (let i = 0; i < 4; i++) {
        const hit = avoid.find(r => left < r.x + r.w + 4 && left + cw + 4 > r.x && top < r.y + r.h + 4 && top + chh + 4 > r.y);
        if (!hit) break;
        top = below ? hit.y + hit.h + 4 : hit.y - chh - 4;
        if (top < 4) { below = true; top = hit.y + hit.h + 4; }
      }
      top = clampN(top, 4, H - chh - 4);
      taken.push({ x: left, y: top, w: cw, h: chh });
      el.chip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
      el.chip.classList.toggle('is-below', below);
    }
  }
  function select(url: string) {
    if (sel === url) return;
    sel = url;
    if (url) turnFor = url;
    paintTurn();
    for (const [u, el] of boxEls) { el.svg.classList.toggle('is-selected', u === url); el.chip.classList.toggle('is-selected', u === url); }
    paintBoxes(); // etykieta wybranego mebla jest szersza (wymiary, przyciski), pozostałe to sam numer albo nazwa
  }
  // Mebel wybrany zwykłym dotknięciem (nie przeciągnięty) przechodzi w miejsce dotknięte potem na pustej części zdjęcia:
  // to samo co przeciąganie, dla kogoś, kto przeciągać nie może. Ruch palca to przewijanie strony i nic nie zmienia.
  let tapMove = '', aim: { p: Product; x: number; y: number } | null = null;
  stFrame.addEventListener('pointerdown', e => {
    closeNote();
    aim = null;
    if ((e.target as Element).closest('.advisor-studio__box, .advisor-studio__chip, button')) return;
    const p = sel && sel === tapMove && boxEls.has(sel) && !ST.busy && e.button === 0 && e.isPrimary ? ST.picked.find(q => q.url === sel) : null;
    if (p) aim = { p, x: e.clientX, y: e.clientY }; else select('');
  });
  stFrame.addEventListener('pointercancel', () => { aim = null; });
  stFrame.addEventListener('pointerup', e => {
    const a = aim, vw = viewNow(), c = contentRect(), box = a && ST.boxes[a.p.url];
    aim = null;
    if (!a || !box || !vw || !c.width || Math.hypot(e.clientX - a.x, e.clientY - a.y) >= 10) return;
    const k = vw.width / c.width, u = clampN(a.x - c.left, 0, c.width) * k, v = clampN(a.y - c.top, 0, c.height) * k;
    mark();
    ST.boxes[a.p.url] = settle(vw, a.p, onWall(box) ? placeOnWall(vw, box, u, v, othersOf(a.p)) : placeBase(vw, box, u, v)).box;
    afterMove(vw, a.p);
    boxEls.get(a.p.url)?.g.focus({ preventScroll: true });
  });
  /** Po przesunięciu bez przeciągania (strzałki, wskazane miejsce): podpis z odstępem, komunikat, zapis. */
  function afterMove(vw: View, p: Product) {
    const rel = relation(vw, p);
    hint(p, rel);
    paintBoxes();
    coachDone();
    say(p, V.saidMoved, rel);
    saveState();
  }
  // Safari nie daje fokusu klikniętemu przyciskowi, tylko jego przodkowi (main): to nie jest wyjście ze zdjęcia
  document.addEventListener('focusin', e => { const t = e.target as Element; if (sel && !t.closest?.('[data-studio-boxes]') && !t.contains(stBoxes)) select(''); });
  /** Podpis przy bryle: z kim się styka albo jaki ma odstęp od sąsiada w jednej linii (cm). */
  function relation(vw: View, p: Product) {
    const box = ST.boxes[p.url];
    const near = box ? nearestInLine(vw, box, ST.picked.map(q => ST.boxes[q.url] ?? null)) : null;
    if (!near) return '';
    const n = near.i + 1;
    if (Math.abs(near.gap) <= TOUCH_CM) return fmt(V.touching, { n });
    if (near.gap < 0) return fmt(V.overlap, { n });
    return near.gap <= 150 ? fmt(V.gap, { cm: near.gap }) : '';
  }
  /** Podpis na etykiecie bryły: na żywo w trakcie przeciągania, potem jeszcze chwilę. */
  function hint(p: Product, text: string, live = false) {
    clearTimeout(hintT);
    hintFor = text ? p.url : '';
    hintText = text;
    const el = boxEls.get(p.url);
    if (el) { el.hint.textContent = text; el.hint.hidden = !text; }
    if (text && !live) hintT = window.setTimeout(() => { hintFor = ''; hintText = ''; boxEls.forEach(x => { x.hint.hidden = true; }); }, 2600);
  }

  // ----- przeciąganie: miniatura z listy albo kafel z paska na zdjęcie, bryła po zdjęciu (mysz, dotyk, rysik) -------
  // `lift`: mebel chwycony na gotowej wizualizacji (obszar bryły albo kropka). Palcem podnosi się dopiero po przytrzymaniu
  // (`wait`, HOLD_MS; pierścień `ring` pod palcem pokazuje, ile jeszcze), bo zwykły ruch palca po zdjęciu przewija stronę.
  // Tak samo kafel z paska (OFFER_HOLD_MS): zwykły ruch przewija pasek albo stronę. `px`, `py`: róg zdjęcia w chwili chwytu.
  type Drag = { p: Product; before: Snap; wasResult?: boolean; px: number; py: number; tight?: boolean; calm?: number; kind: 'token' | 'box' | 'offer'; src: HTMLElement | null; touch: boolean; added?: boolean; lift?: boolean; wait?: boolean; link?: boolean; hold?: number; ring?: HTMLElement | null; id: number; x0: number; y0: number; x: number; y: number; on: boolean; ghost: HTMLElement | null; start: Box | null; over: boolean; held?: boolean };
  let drag: Drag | null = null;
  let moveRaf = 0;
  /** Ruch rysuje się raz na klatkę: ekrany 120 Hz i myszy 1000 Hz wysyłają kilka zdarzeń na klatkę. */
  const queueMove = () => { if (drag?.on && !moveRaf) moveRaf = requestAnimationFrame(() => { moveRaf = 0; if (drag?.on) moveDrag(); }); };
  /** Pas okna, w którym widać zdjęcie: od dołu nagłówka do przyklejonego przycisku na dole ekranu (telefon). */
  function viewBand() {
    const foot = coachWide.matches ? null : stGo.closest('.adv-foot')?.getBoundingClientRect(), head = document.querySelector<HTMLElement>('.site-header');
    return {
      top: Math.max(head?.getBoundingClientRect().bottom ?? 0, head?.offsetHeight ?? 0), // schowany nagłówek wraca przy przewijaniu w górę
      bottom: foot && foot.top < innerHeight && foot.bottom >= innerHeight - 1 ? foot.top : innerHeight,
    };
  }
  /** Zdjęcie całe w oknie (za wysokie: jego dół, czyli podłoga). Dla mebla chwyconego z listy albo paska i po dotknięciu miniatury. */
  function bringPhoto() {
    const f = stFrame.getBoundingClientRect(), b = viewBand(), gap = 8;
    const top = coachWide.matches && !stCoach.hidden ? Math.min(f.top, stCoach.getBoundingClientRect().top) : f.top; // podpowiedź na komputerze zaczyna się nad zdjęciem
    const by = f.bottom - top > b.bottom - b.top - 2 * gap || f.bottom > b.bottom - gap ? f.bottom - b.bottom + gap : Math.min(0, top - b.top - gap);
    if (Math.abs(by) > 4) scrollBy({ top: by, behavior: reducedMotion() ? 'instant' : 'smooth' });
  }
  const onDragKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && drag) { e.preventDefault(); e.stopPropagation(); endDrag(false); } };
  let dragEnd = { url: '', t: 0 }, scrollV = 0, scrollRaf = 0;
  const HOLD_MS = 380; // tyle samo trwa rysowanie pierścienia (editorial.css: studio-hold)
  const OFFER_HOLD_MS = 250;
  const liftTipText = () => (touchUI() && V.liftTipTouch) || V.liftTip || '';
  // Strona nie przewija się, gdy palec trzyma mebel: touch-action: none nie wszędzie działa na elementach wewnątrz SVG,
  // a mebel z wizualizacji i kafel z paska nie mają go wcale (do przytrzymania palec ma przewijać stronę).
  for (const el of [stFrame, stOfferList]) {
    el.addEventListener('touchmove', e => { if (drag && !drag.wait && e.cancelable) e.preventDefault(); }, { passive: false });
    el.addEventListener('contextmenu', e => { if (drag) e.preventDefault(); }); // długie dotknięcie: bez menu linku i obrazka
  }
  /** Dymek przy palcu po zwykłym dotknięciu mebla na wizualizacji: jak go przesunąć. */
  function liftTip(x: number, y: number) {
    const f = stFrame.getBoundingClientRect();
    stFrame.querySelector('.advisor-studio__tip')?.remove();
    const tip = stFrame.appendChild(h('p', { class: 'advisor-studio__tip', 'aria-hidden': 'true' }, liftTipText()));
    const half = tip.offsetWidth / 2 + 6;
    tip.style.left = `${clampN(x - f.left, half, f.width - half)}px`;
    tip.style.top = `${Math.max(tip.offsetHeight + 6, y - f.top - 36)}px`;
    window.setTimeout(() => tip.remove(), 2200);
  }
  function startDrag(e: PointerEvent, p: Product, kind: Drag['kind'], lift = false) {
    if (drag || ST.busy || e.button !== 0 || !e.isPrimary) return;
    // palcem z listy się nie przeciąga (na telefonie zdjęcie jest daleko nad listą): dotknięcie to klik, który stawia bryłę
    if (kind === 'token' && e.pointerType === 'touch') return;
    e.preventDefault(); // bez zaznaczania tekstu i bez przeciągania samego obrazka przez przeglądarkę
    if (kind === 'box' && !lift) { select(p.url); boxEls.get(p.url)?.g.focus({ preventScroll: true }); }
    tapMove = '';
    const start = ST.boxes[p.url] ? { ...ST.boxes[p.url] } : null, touch = e.pointerType === 'touch', src = e.currentTarget as HTMLElement | null, at = contentRect();
    if (kind !== 'box') void cutOf(p.imgBig || p.img, p.type); // wycinanie zaczyna się, zanim mebel dojedzie nad zdjęcie
    drag = { p, kind, before: snapNow(), px: at.left, py: at.top, src: src?.closest('li') ?? null, touch, lift, wait: touch && (lift || kind === 'offer'), link: lift && src?.tagName === 'A', id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, on: false, ghost: null, start, over: false };
    if (drag.wait) {
      if (lift) drag.ring = document.body.appendChild(h('span', { class: 'advisor-studio__hold', 'aria-hidden': 'true', style: `transform:translate(${e.clientX}px,${e.clientY}px)` },
        svgEl('<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21"/><circle cx="24" cy="24" r="21" pathLength="1"/></svg>')));
      drag.hold = window.setTimeout(() => {
        const d = drag;
        if (!d?.wait) return;
        const c = contentRect();
        Object.assign(d, { wait: false, x0: d.x, y0: d.y, px: c.left, py: c.top }); // mebel jedzie od miejsca, w którym palec go podniósł
        navigator.vibrate?.(12);
        if (!d.lift) { d.src?.classList.add('is-armed'); return; } // kafel czeka na pierwszy ruch: puszczony bez niego jest zwykłym dotknięciem
        d.ring?.classList.add('is-armed');
        beginDrag(d);
        moveDrag();
      }, lift ? HOLD_MS : OFFER_HOLD_MS);
    }
    addEventListener('pointermove', onDragMove, { passive: false });
    addEventListener('pointerup', onDragEnd);
    addEventListener('pointercancel', onDragEnd);
    addEventListener('keydown', onDragKey, true);
    addEventListener('scroll', queueMove, { passive: true }); // strona jedzie pod palcem: mebel dalej stoi pod palcem
  }
  function onDragMove(e: PointerEvent) {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    if (e.pointerType === 'mouse' && !e.buttons) return endDrag(true); // przycisk puszczony poza oknem przeglądarki
    if (!d.on) {
      const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
      if (d.wait) { // palec jeszcze nie przytrzymał mebla: ruch to przewijanie strony, nie przeciąganie
        d.x = e.clientX; d.y = e.clientY;
        if (Math.hypot(dx, dy) > 10) endDrag(false);
        return;
      }
      if (Math.hypot(dx, dy) < (d.kind === 'box' ? 4 : 6)) return; // drobny ruch przy kliknięciu to jeszcze nie przeciąganie
      beginDrag(d);
    }
    e.preventDefault();
    d.x = e.clientX; d.y = e.clientY;
    queueMove();
  }
  /** Początek przeciągania: mebel w ręku to bryła, pozostałe zostają (na gotowej wizualizacji jako prawdziwe meble). */
  function beginDrag(d: Drag) {
    d.on = true;
    d.wasResult = !!ST.result && !ST.showOriginal;
    if (d.lift) { stSpots.classList.add('is-lifting'); coachDone(true, 'lift'); }
    if (d.wasResult) { ST.showOriginal = true; paintStage(); }
    if (d.lift) {
      const vw = viewNow(), c = contentRect();
      if (!d.start && vw && c.width) { // mebel, który model ustawił sam: jego bryła staje spodem pod palcem
        const k = vw.width / c.width, from = baseBox(d.p), u = (d.x - c.left) * k, v = (d.y - c.top) * k;
        d.start = ST.boxes[d.p.url] = settle(vw, d.p, onWall(from) ? placeOnWall(vw, from, u, v, othersOf(d.p)) : placeBase(vw, from, u, v)).box;
      }
      select(d.p.url);
    }
    studio.classList.add('is-placing');
    document.documentElement.classList.add('is-dragging-furniture');
    if (d.kind !== 'box') {
      // mebel z paska jest wybrany na czas przeciągania (bryła rysuje się tylko dla wybranych); upuszczony obok zdjęcia wraca
      if (d.kind === 'offer' && !ST.picked.some(x => x.url === d.p.url)) { ST.picked.push(d.p); d.added = true; }
      select(d.p.url);
      studio.classList.add('is-from-list');
      d.calm = performance.now() + 900;
      bringPhoto(); // zdjęcie samo wjeżdża na ekran
      (d.kind === 'offer' ? d.src : tokenOf(d.p)?.closest('li'))?.classList.add('is-lifted');
      d.ghost = document.body.appendChild(h('div', { class: 'advisor-studio__ghost', 'aria-hidden': 'true' }, h('img', { src: d.p.img, alt: '', draggable: 'false' })));
      void cutOf(d.p.imgBig || d.p.img, d.p.type).then(cut => {
        if (!cut || !d.ghost) return;
        d.ghost.classList.add('is-cut'); // w ręku sam mebel, bez białego kwadratu
        d.ghost.querySelector('img')!.src = cut.src;
      });
    }
  }
  /** Bryła pod palcem: z listy spodem w punkcie palca, po zdjęciu o tyle, o ile przesunął się palec; przy sąsiedzie dosuwa się.
   *  Półka i lustro jeżdżą po ścianie (placeOnWall): palec trzyma środek ich dolnej krawędzi na ścianie. */
  function moveDrag() {
    const d = drag;
    if (!d || (d.kind === 'box' && !d.start)) return;
    const c = contentRect(), dim = photoSize();
    const pad = d.touch ? 28 : 0; // palcem trudno trafić w krawędź: tuż obok zdjęcia mebel też na nim staje
    const inside = d.x >= c.left - pad && d.x <= c.left + c.width + pad && d.y >= c.top - pad && d.y <= c.top + c.height + pad;
    if (dim && c.width) {
      const vw = view(dim.w, dim.h, effCam()), k = dim.w / c.width;
      const from = d.start ?? baseBox(d.p), wall = onWall(from), others = othersOf(d.p);
      const put = (u: number, v: number) => (wall ? placeOnWall(vw, from, u, v, others) : placeBase(vw, from, u, v));
      const b0 = d.kind === 'box' ? (wall ? wallPointOf(vw, from) : basePoint(vw, from)) : null;
      // droga palca po zdjęciu, nie po oknie: strona może się w tym czasie przewinąć
      const du = (d.x - d.x0 - c.left + d.px) * k, dv = (d.y - d.y0 - c.top + d.py) * k;
      const raw = d.kind === 'box' ? (b0 ? put(b0[0] + du, b0[1] + dv) : moveBy(vw, from, du, dv))
        : inside ? put(clampN(d.x - c.left, 0, c.width) * k, clampN(d.y - c.top, 0, c.height) * k) : null;
      if (raw) { const s = settle(vw, d.p, raw, d.held); ST.boxes[d.p.url] = s.box; d.held = !!s.wall; }
      else if (d.start) ST.boxes[d.p.url] = d.start; // miniatura poza zdjęciem: bryła wraca na swoje miejsce
      else delete ST.boxes[d.p.url];
      d.over = !!raw;
      renderBoxes();
      const rel = raw ? relation(vw, d.p) : '', tight = !!raw && (!!d.held || (!!rel && rel.startsWith((V.touching || '').split('{')[0])));
      hint(d.p, rel, true);
      if (d.touch && tight && !d.tight) navigator.vibrate?.(8); // dosunął się do ściany albo do sąsiada
      d.tight = tight;
    }
    studio.classList.toggle('is-over', d.kind !== 'box' && inside);
    if (d.ghost) { d.ghost.style.transform = `translate(${d.x}px, ${d.y}px)`; d.ghost.hidden = d.over; }
    // przy krawędzi okna strona przewija się sama, ale tylko tyle, ile brakuje do całego zdjęcia: wcześniej uciekała
    // spod palca także wtedy, gdy zdjęcie było całe widoczne, i mebel znikał z ekranu
    const edge = 96, f = stFrame.getBoundingClientRect(), band = viewBand(), over = band.top + 8 - f.top, under = f.bottom + 8 - band.bottom;
    // (nie w trakcie wjazdu zdjęcia: krok przy krawędzi przerywałby płynne przewijanie z bringPhoto w połowie)
    scrollV = performance.now() < (d.calm ?? 0) ? 0 : over > 0 && d.y < band.top + edge ? -Math.min(over, Math.ceil(Math.min(edge, band.top + edge - d.y) / 5))
      : under > 0 && d.y > band.bottom - edge ? Math.min(under, Math.ceil(Math.min(edge, d.y - band.bottom + edge) / 5)) : 0;
    if (scrollV && !scrollRaf) scrollRaf = requestAnimationFrame(function step() {
      if (!drag?.on || !scrollV) { scrollRaf = 0; return; }
      scrollBy({ top: scrollV, behavior: 'instant' }); // „instant”: przy scroll-behavior: smooth (base.css) każda klatka zaczynała animację od nowa i strona stała
      moveDrag();
      scrollRaf = requestAnimationFrame(step);
    });
  }
  function onDragEnd(e: PointerEvent) {
    if (drag && e.pointerId === drag.id) endDrag(e.type === 'pointerup');
  }
  /** `up`: palec albo mysz puściły mebel (inaczej dotyk przerwany albo ruch przed przytrzymaniem). */
  function endDrag(up: boolean) {
    const d = drag;
    if (!d) return;
    if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; if (up && d.on) moveDrag(); } // ostatni ruch przed puszczeniem
    drag = null;
    clearTimeout(d.hold);
    d.ring?.remove();
    stSpots.classList.remove('is-lifting');
    removeEventListener('pointermove', onDragMove);
    removeEventListener('pointerup', onDragEnd);
    removeEventListener('pointercancel', onDragEnd);
    removeEventListener('keydown', onDragKey, true);
    removeEventListener('scroll', queueMove);
    cancelAnimationFrame(scrollRaf);
    scrollRaf = 0; scrollV = 0;
    studio.classList.remove('is-placing', 'is-over', 'is-from-list');
    document.documentElement.classList.remove('is-dragging-furniture');
    d.ghost?.remove();
    d.src?.classList.remove('is-lifted', 'is-armed');
    if (!d.on) { // zwykłe kliknięcie: miniatura ma onclick, bryła została wybrana; mebel na wizualizacji mówi, jak go przesunąć
      if (d.lift && up && !d.link) liftTip(d.x, d.y);
      if (d.kind === 'box' && !d.lift && up) tapMove = d.p.url;
      // po dłuższym przytrzymaniu przeglądarka nie wysyła kliknięcia, a kafel ma się wybrać tak samo
      if (d.kind === 'offer' && d.touch && up && !d.wait) { dragEnd = { url: d.p.url, t: performance.now() }; tapOffer(d.p); }
      return;
    }
    dragEnd = { url: d.p.url, t: performance.now() }; // klik, który kończy to przeciąganie, nie stawia bryły drugi raz
    const vw = viewNow();
    if (up && d.over && ST.boxes[d.p.url] && ST.picked.some(x => x.url === d.p.url) && vw) {
      mark('', d.before);
      turnFor = d.p.url;
      select(d.p.url); // upuszczony mebel jest wybrany: suwak obrotu dotyczy jego (półka i lustro: bez suwaka)
      const rel = relation(vw, d.p);
      if (d.kind === 'box') coachDone();
      say(d.p, d.start ? V.saidMoved : V.saidPlaced, rel);
      hint(d.p, rel);
    } else {
      // upuszczenie obok zdjęcia, Esc albo przerwany dotyk: wszystko jak przed chwytem, z wizualizacją na ekranie włącznie
      restore(d.before);
      if (d.wasResult) ST.showOriginal = false;
      if (!ST.boxes[d.p.url] && sel === d.p.url) sel = '';
      hint(d.p, '');
    }
    updateStudio();
  }
  /** Klik (albo Enter) na miniaturze: bryła na wolnym miejscu podłogi (obok innej bryły), fokus na niej, dalej strzałki albo palec. */
  function placeByClick(p: Product) {
    if ((dragEnd.url === p.url && performance.now() - dragEnd.t < 400) || ST.busy) return; // klik zaraz po upuszczeniu tej miniatury to koniec przeciągania
    const vw = viewNow();
    if (!ST.boxes[p.url] && vw) {
      mark();
      ST.boxes[p.url] = freeSpot(vw, baseBox(p), othersOf(p));
      fresh = p.url;
      turnFor = p.url;
      const rel = relation(vw, p);
      say(p, V.saidPlaced, rel);
      hint(p, rel);
    }
    if (ST.result) ST.showOriginal = true;
    select(p.url);
    updateStudio();
    tapMove = p.url;
    bringPhoto();
    boxEls.get(p.url)?.g.focus({ preventScroll: true });
  }
  /** Klawiatura na bryle: strzałki przesuwają o 1 % zdjęcia (z Shift o 5 %), R obraca, Delete i Backspace zdejmują. */
  function boxKey(e: KeyboardEvent, p: Product) {
    const box = ST.boxes[p.url], vw = viewNow();
    if (!box || !vw || ST.busy || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); unplace(p); return; }
    if ((e.key === 'r' || e.key === 'R') && !onWall(box)) { e.preventDefault(); rotate(p, e.shiftKey ? -15 : 15); return; }
    const step = e.shiftKey ? 5 : 1;
    const mv = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, number[]>)[e.key];
    if (!mv) return;
    e.preventDefault();
    const du = (mv[0] / 100) * vw.width, dv = (mv[1] / 100) * vw.height, wp = onWall(box) ? wallPointOf(vw, box) : null;
    const others = othersOf(p);
    const raw = wp ? keepInFrame(vw, placeOnWall(vw, box, wp[0] + du, wp[1] + dv, others), others) : insideRoom(vw, keepInFrame(vw, moveBy(vw, box, du, dv)), others);
    const snapped = settle(vw, p, raw).box;
    // przyciąganie nie cofa ruchu z klawiatury: dosuniętą bryłę da się odsunąć o 1 %
    const along = (b: Box) => (b.ax - box.ax) * mv[0] + (b.ay - box.ay) * mv[1];
    const next = along(snapped) >= along(raw) / 2 ? snapped : raw;
    // przy ścianie albo krawędzi zdjęcia mebel stoi w miejscu (różnica to samo zaokrąglenie): bez kroku „Cofnij”
    if (Math.hypot(next.ax - box.ax, next.ay - box.ay) < 0.2 && next.turn === box.turn && next.e === box.e) return;
    mark(`key ${p.url}`);
    ST.boxes[p.url] = next;
    afterMove(vw, p);
  }
  /** Obrót bryły o krok (R, Shift+R, przyciski przy suwaku). */
  function rotate(p: Product, step: number) {
    const box = ST.boxes[p.url];
    if (!box) return;
    setTurn(p, box.turn + step, true);
    saveState();
  }
  let spunAt = -1e4;
  /** Przycisk obrotu na etykiecie pociągnięty w bok: mebel obraca się na żywo, piksel to stopień (co 5°). */
  function spin(e: PointerEvent, p: Product) {
    const box = ST.boxes[p.url], btn = e.currentTarget as HTMLElement;
    if (!box || ST.busy || drag || e.button !== 0 || !e.isPrimary) return;
    const x0 = e.clientX, from = box.turn;
    let on = false;
    btn.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      if (!on && Math.abs(m.clientX - x0) < 6) return;
      on = true;
      setTurn(p, Math.round((from + m.clientX - x0) / 5) * 5);
    };
    const end = () => {
      btn.removeEventListener('pointermove', move);
      btn.removeEventListener('pointerup', end);
      btn.removeEventListener('pointercancel', end);
      if (on) { spunAt = performance.now(); saveState(); }
    };
    btn.addEventListener('pointermove', move);
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointercancel', end);
  }
  let turned: { box: Box; from: Box } | null = null; // ostatni obrót: jego wynik i miejsce sprzed serii obrotów
  /** Obrót bryły o dowolny kąt (suwak 0–360°): przy kątach prostych (±4°) przyciąga do nich, a wtedy dosuwa się do ściany
   *  i do sąsiadów; przy innych kątach mebel stoi swobodnie, tyle że odsunięty od ściany, żeby róg w nią nie wchodził.
   *  Każdy kolejny kąt liczy się od miejsca sprzed serii, więc po powrocie do 0° mebel znów stoi pod ścianą. Mebel wiszący obraca się sam według ściany, na której wisi. */
  function setTurn(p: Product, deg: number, announce = false) {
    const box = ST.boxes[p.url], vw = viewNow();
    if (!box || !vw || ST.busy || onWall(box)) return;
    let t = normTurn(deg);
    const right = [0, 90, -90, 180].find(r => Math.abs(normTurn(t - r)) <= 4);
    if (right !== undefined) t = right;
    if (t !== box.turn) {
      mark(`turn ${p.url}`);
      const from = turned?.box === box ? turned.from : box, next = { ...from, turn: t };
      ST.boxes[p.url] = right !== undefined ? settle(vw, p, next).box : insideRoom(vw, keepInFrame(vw, next), othersOf(p));
      turned = { box: ST.boxes[p.url], from };
    }
    turnFor = p.url;
    const rel = relation(vw, p);
    hint(p, rel || `${(normTurn(ST.boxes[p.url].turn) + 360) % 360}°`, false);
    paintBoxes();
    if (announce) say(p, fmt(V.saidTurned, { turn: turnName(ST.boxes[p.url].turn) }), rel);
  }
  /** Suwak obrotu pod zdjęciem: dla wybranej (albo ostatnio postawionej) bryły mebla stojącego. */
  function paintTurn() {
    const p = ST.picked.find(q => q.url === (sel || turnFor));
    const box = p ? ST.boxes[p.url] : null;
    const show = !!p && !!box && !onWall(box) && !ST.busy && !(ST.result && !ST.showOriginal);
    stTurn.hidden = !show;
    if (!show || !p || !box) return;
    const deg = (normTurn(box.turn) + 360) % 360;
    if (document.activeElement !== stTurnInput || Number(stTurnInput.value) % 360 !== deg) stTurnInput.value = String(deg);
    stTurnOut.textContent = `${deg}°`;
    stTurnLabel.textContent = fmt(V.turnLabel, { name: labelOf(p) });
  }
  const turnProduct = () => ST.picked.find(q => q.url === (sel || turnFor));
  stTurnInput.addEventListener('input', () => { const p = turnProduct(); if (p) setTurn(p, Number(stTurnInput.value)); });
  stTurnInput.addEventListener('change', () => { const p = turnProduct(); if (p) { setTurn(p, Number(stTurnInput.value), true); saveState(); } });
  stTurnSteps.forEach(b => b.addEventListener('click', () => { const p = turnProduct(); if (p) rotate(p, Number(b.dataset.studioTurnStep)); }));
  function unplace(p: Product) {
    say(p, V.saidRemoved);
    mark();
    delete ST.boxes[p.url];
    if (sel === p.url) sel = '';
    updateStudio();
    tokenOf(p)?.focus({ preventScroll: true }); // fokus wraca do miniatury mebla na liście
  }

  // ----- wysyłka do Workera ------------------------------------------------------------------------------------------
  const loadImg = (src: string) => new Promise<HTMLImageElement>((ok, bad) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => bad(new Error('img'));
    img.src = src;
  });
  const canvasOf = (w: number, hh: number) => Object.assign(document.createElement('canvas'), { width: w, height: hh });
  /** Zdjęcie w kadrze o proporcjach dla modelu (frameFor): na marginesach rozciągnięte i rozmyte krawędzie zdjęcia, bez czarnych pasów. */
  function framed(src: CanvasImageSource, fr: Frame) {
    const c = canvasOf(fr.width, fr.height), g = c.getContext('2d')!;
    const { x, y, w, h: hh } = fr;
    if (x) { g.drawImage(src, 0, 0, 1, hh, 0, y, x, hh); g.drawImage(src, w - 1, 0, 1, hh, x + w, y, fr.width - x - w, hh); }
    if (y) { g.drawImage(src, 0, 0, w, 1, x, 0, w, y); g.drawImage(src, 0, hh - 1, w, 1, x, y + hh, w, fr.height - y - hh); }
    g.drawImage(src, x, y, w, hh);
    // rozmycie marginesów pomniejszeniem i powiększeniem (bez filtrów canvas, których nie ma każda przeglądarka)
    const small = canvasOf(Math.max(1, Math.round(fr.width / 24)), Math.max(1, Math.round(fr.height / 24)));
    small.getContext('2d')!.drawImage(c, 0, 0, small.width, small.height);
    g.save();
    g.beginPath();
    if (x) { g.rect(0, 0, x, fr.height); g.rect(x + w, 0, fr.width - x - w, fr.height); }
    if (y) { g.rect(0, 0, fr.width, y); g.rect(0, y + hh, fr.width, fr.height - y - hh); }
    g.clip();
    g.imageSmoothingQuality = 'high';
    g.drawImage(small, 0, 0, fr.width, fr.height);
    g.restore();
    return c;
  }
  /** Obraz 2 dla modelu: zdjęcie z bryłami (guideSvg, numery jak w zapytaniu) w tym samym kadrze i rozmiarze co zdjęcie pokoju.
   *  `pics` (indeksy jak `boxes`): packshot w bryle, jak w studiu; `pics: true` w wyniku, gdy podgląd naprawdę jest na obrazie. */
  async function guideImage(photo: HTMLImageElement, fr: Frame, cam: Cam, boxes: (Box | null)[], pics: (string | null)[] = []) {
    const draw = async (svg: string) => {
      const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      try {
        const over = await loadImg(url);
        await over.decode?.().catch(() => {});
        const c = canvasOf(fr.w, fr.h), g = c.getContext('2d')!;
        g.drawImage(photo, 0, 0, fr.w, fr.h);
        g.drawImage(over, 0, 0, fr.w, fr.h);
        return (fr.x || fr.y ? framed(c, fr) : c).toDataURL('image/jpeg', 0.85);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    const withPics = pics.some(Boolean) ? guideSvg(fr.w, fr.h, cam, boxes, pics) : '';
    // podgląd tylko w bryle stojącej frontem do zdjęcia; gdy przeglądarka nie odda obrazu z podglądem, same bryły
    if (withPics.includes('<image ')) try { return { src: await draw(withPics), pics: true }; } catch { /* dalej bez podglądu */ }
    try {
      return { src: await draw(guideSvg(fr.w, fr.h, cam, boxes)), pics: false };
    } catch {
      return null; // bez obrazu z bryłami Worker bierze same miejsca brył
    }
  }
  /** Gotowy obraz z modelu (kadr z marginesami) przycięty z powrotem do kadru zdjęcia klienta. */
  async function cropToPhoto(src: string, fr: Frame) {
    if (!fr.x && !fr.y) return src;
    try {
      const img = await loadImg(src);
      const r = cropBack(fr, img.naturalWidth, img.naturalHeight);
      const c = canvasOf(Math.round(r.w), Math.round(r.h));
      c.getContext('2d')!.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.92);
    } catch {
      return src;
    }
  }
  const toDataUrl = async (src: string, signal: AbortSignal) => {
    const res = await fetch(src, { signal });
    if (!res.ok) throw fail();
    const blob = await res.blob();
    return await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = bad; r.readAsDataURL(blob); });
  };
  /** Mebel dla modelu obrazów. */
  const itemOf = async (p: Product, signal: AbortSignal) => ({
    image: await toDataUrl(p.imgBig || p.img, signal), // packshot 1000 px: przy miniaturze 480 px model gubił detale (uchwyty, frezy), wizualizacje były gorsze
    name: nameOf(p),
    dims: p.dims || '',
    // wykończenie (np. „Orzech ciemny / dąb milano”): model nie bierze odblasku na blacie za biały kolor
    ...(p.color?.label ? { finish: p.color.label } : {}),
  });
  /** Karta na zdjęciu: pasek wizualizacji albo komunikat, który znika po dotknięciu zdjęcia, zmianie układu lub „×” (closeNote). */
  const status = (text: string, kind: 'loading' | 'error' | '' = '') => {
    stStatus.hidden = !text;
    stStatus.className = `advisor-studio__status${kind ? ` is-${kind}` : ''}`;
    // w trakcie wizualizacji: napis i pasek z szacowanym procentem (lib/load-progress.ts) zamiast kółka
    stStatus.replaceChildren(...(kind === 'loading'
      ? [h('span', { class: 'advisor-studio__status-text' }, text), loadBar(V.progressLabel || 'Postęp wizualizacji'),
        h('button', { class: 'advisor-studio__stop', type: 'button', onclick: () => stop?.abort() }, 'Przerwij')]
      : [text, h('button', {
        class: 'advisor-studio__coach-x', type: 'button', 'aria-label': V.noteClose || 'Zamknij komunikat',
        onclick: () => { closeNote(); stGo.focus({ preventScroll: true }); },
      }, icon(CLOSE_ICON))]));
    studio.classList.toggle('is-busy', kind === 'loading');
  };
  function closeNote() { if (!stStatus.hidden && !stStatus.classList.contains('is-loading')) status(''); }

  // błąd z gotowym zdaniem dla klienta; każdy inny (sieć, przeglądarka) pokazujemy jako kłopot z połączeniem
  const fail = (key = 'default') => Object.assign(new Error(V.errors?.[key] || V.errors?.default || 'Wizualizacja jest chwilowo niedostępna.'), { ours: true });
  const askBeforeLeaving = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
  /** Wspólna droga wizualizacji i poprawki (płatne zapytanie, ok. pół minuty): pasek, „Przerwij”, limit czasu, komunikaty.
   *  `body` składa zapytanie, `done` przyjmuje gotowy obraz w kadrze zdjęcia. */
  async function visualize(loading: string, wasOriginal: boolean, body: (signal: AbortSignal) => Promise<{ fr: Frame; data: object }>, done: (image: string) => void) {
    const { signal: sent } = net, ctrl = stop = new AbortController();
    let late = false, made = false;
    const limit = window.setTimeout(() => { late = true; ctrl.abort(); }, 270_000); // Worker czeka do 240 s, reszta na wysłanie zdjęć z telefonu
    addEventListener('beforeunload', askBeforeLeaving); // tylko na ten czas: stały słuchacz wyłącza szybki powrót strzałką (bfcache)
    paintBack();
    ST.busy = true;
    updateStudio();
    status(loading, 'loading');
    // procent szacowany z czasu (model nie podaje postępu): typowy czas to mediana ostatnich wizualizacji w tej przeglądarce
    const t0 = performance.now(), typ = typicalMs('doradca', 30000);
    const bar = () => stStatus.querySelector('.load-bar');
    const tick = window.setInterval(() => setLoadBar(bar(), estimateProgress(performance.now() - t0, typ)), 200);
    try {
      const { fr, data: query } = await body(ctrl.signal);
      // profil jakości: ten sam model obrazów co na stronie Liveo także w kopii na skaluj.ai (bez szybkiego demo tej domeny)
      const res = await sendPhoto('', { ...query, aspect: fr.aspect, profile: 'quality' }, ctrl.signal);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.image !== 'string') {
        if (data.detail) console.warn('[Liveo] wizualizacja:', data.detail);
        throw fail(data.error);
      }
      const image = await cropToPhoto(data.image, fr);
      await loadImg(image).catch(() => { throw fail(); }); // pusty albo ucięty obraz
      ctrl.signal.throwIfAborted();
      stop = null; // wynik już jest: nie ma czego przerywać
      paintBack();
      clearInterval(tick);
      rememberMs('doradca', performance.now() - t0);
      setLoadBar(bar(), 1);
      await sleep(350); // pełny pasek widać chwilę, zanim pokaże się wynik
      sent.throwIfAborted();
      status('');
      done(image);
      made = true;
    } catch (err) {
      const cancelled = sent.aborted || (ctrl.signal.aborted && !late);
      // przerwane przez klienta: wraca układ sprzed startu (meble na zdjęciu), bez komunikatu o błędzie
      ST.showOriginal = (cancelled && wasOriginal) || !ST.result;
      if (cancelled) status('');
      else {
        console.warn('[Liveo] wizualizacja:', err);
        status((late ? fail('timeout') : (err as { ours?: boolean }).ours ? err as Error : fail('network')).message, 'error');
      }
    } finally {
      clearTimeout(limit);
      clearInterval(tick);
      removeEventListener('beforeunload', askBeforeLeaving);
      stop = null;
      paintBack();
      ST.busy = false;
      updateStudio();
      if (made) stLive.textContent = stImg.alt;
      // przycisk, który miał fokus, na czas wizualizacji zgasł. Nie pole poprawki: na telefonie wysunęłoby klawiaturę na obraz
      if (document.activeElement === document.body) (made ? stToggle : stGo).focus({ preventScroll: true });
    }
  }
  /** Bez aktualnej zgody ani wizualizacja, ani poprawka nie ruszają; pole zgody jest wtedy w pulpicie. */
  const noConsent = () => {
    if (consentBox.checked) return false;
    status(V.consentNeeded || 'Zaznacz zgodę.', 'error');
    showConsent(stConsentCheck);
    return true;
  };

  async function generate() {
    if (ST.busy || !S.photo || !ST.picked.length || noConsent()) return;
    const picked = [...ST.picked], photoSrc = S.photo;
    const boxes = picked.map(p => ST.boxes[p.url] ?? null), cam = effCam();
    const wasOriginal = ST.showOriginal;
    let regions: Region[] = [];
    ST.showOriginal = true; // w trakcie: oryginał pod przyciemnieniem
    const work = visualize(V.loading || 'Wstawiam meble do Twojego zdjęcia.', wasOriginal, async signal => {
      // kadr w proporcjach, które przyjmuje model: inne zdjęcie dostaje marginesy, a wynik przycinamy z powrotem
      const photo = await loadImg(photoSrc);
      const fr = frameFor(photo.naturalWidth, photo.naturalHeight);
      const vw = view(fr.w, fr.h, cam);
      // obrys brył w procentach zdjęcia (wynik przycinamy do kadru zdjęcia): kropki mebli z bryłą stają w ich obrębie
      regions = boxes.map(b => (b ? describeBox(vw, b) : null));
      // bryły: obrys na zdjęciu w procentach kadru i kierunek frontu; mebel bez bryły model ustawia sam
      const items = await Promise.all(picked.map(async (p, i) => {
        const box = boxes[i] ? toFrame(describeBox(vw, boxes[i]!), fr) : null;
        return { ...await itemOf(p, signal), ...(box ? { box } : {}) };
      }));
      const room = fr.x || fr.y ? framed(photo, fr).toDataURL('image/jpeg', 0.9) : photoSrc;
      // podgląd mebla w bryle tylko dla półek i luster (testy 20–21.12: półki w rozmiarze bryły, ława z podglądem za mała)
      const pics = picked.map((p, i) => (boxes[i] && PIC_TYPES.has(p.type) ? items[i].image : null));
      const guide = items.some(it => it.box) ? await guideImage(photo, fr, cam, boxes, pics) : null;
      return { fr, data: { room, ...(guide ? { guide: guide.src } : {}), ...(guide?.pics ? { guidePics: true } : {}), items } };
    }, image => {
      // kropki tylko tam, gdzie lokalizator widzi mebel na gotowym obrazie (nie w miejscu bryły, gdy model postawił mebel gdzie indziej)
      Object.assign(ST, { result: image, spots: [], made: picked, showOriginal: false, prev: null, sig: sigNow() });
      coachOff.delete('again');
      track('wizualizacja_ai', { mebli: picked.length, bryly: boxes.filter(Boolean).length });
      void loadSpots(image, picked, regions); // kropki po chwili, obraz już widać
    });
    studio.scrollIntoView({ block: 'start', behavior: 'smooth' });
    await work;
  }
  /** `r`: obrys bryły mebla w % zdjęcia [x0, y0, x1, y1] (za ten obszar można chwycić mebel na wizualizacji). */
  type Spot = { n: number; x: number; y: number; r?: number[] };
  type Region = ReturnType<typeof describeBox>;
  /** Kropka mebla z bryłą: punkt z lokalizatora tylko w obrębie bryły (z zapasem), inaczej środek frontu bryły. Model
   *  wstawia mebel w miejsce bryły, a lokalizator szuka po nazwie i myli go z podobnym meblem, który już stał na zdjęciu
   *  (19.12: kropka „Witryna DT13” na istniejącej szafie z przeszkleniem, a nowa witryna stała przy lewej krawędzi). */
  function spotsInBoxes(located: Spot[], regions: Region[], count: number): Spot[] {
    const PAD = 6, at = (v: number) => Math.round(Math.min(97, Math.max(3, v)) * 10) / 10;
    const out: Spot[] = [];
    for (let i = 0; i < count; i++) {
      const n = i + 1, sp = located.find(s => s.n === n), r = regions[i];
      if (!r) { if (sp) out.push(sp); continue; }
      const rr = [r.x0, r.y0, r.x1, r.y1];
      if (sp && sp.x >= r.x0 - PAD && sp.x <= r.x1 + PAD && sp.y >= r.y0 - PAD && sp.y <= r.y1 + PAD) { out.push({ ...sp, r: rr }); continue; }
      const f = r.front ?? r;
      out.push({ n, x: at((f.x0 + f.x1) / 2), y: at((f.y0 + f.y1) / 2), r: rr });
    }
    return out;
  }
  async function loadSpots(image: string, picked: Product[], regions: Region[] = []) {
    let located: Spot[] = [];
    try {
      const res = await sendPhoto('/kropki', { image, names: picked.map(nameOf) }, net.signal);
      const data = await res.json().catch(() => ({}));
      if (Array.isArray(data.spots)) located = data.spots;
    } catch { /* bez lokalizatora albo bez zgody: kropki mebli z bryłą i tak staną na bryłach */ }
    const spots = spotsInBoxes(located, regions, picked.length);
    if (ST.prev?.result === image) ST.prev.spots = spots; // poprawka była szybsza: kropki wrócą z „Cofnij poprawkę”
    if (ST.result !== image) return; // w międzyczasie nowa wizualizacja
    ST.spots = spots;
    updateStudio();
  }
  /** Poprawka klienta na gotowej wizualizacji: wynik wraca do modelu z jednym zdaniem; zmienia się tylko to (Worker: fix). */
  async function refine(text: string) {
    if (ST.busy || !ST.result || !ST.made.length || noConsent()) return;
    const before = ST.result, picked = [...ST.made];
    await visualize(V.fixLoading || 'Poprawiam wizualizację.', false, async signal => {
      const shot = await loadImg(before);
      const fr = frameFor(shot.naturalWidth, shot.naturalHeight);
      const room = fr.x || fr.y ? framed(shot, fr).toDataURL('image/jpeg', 0.9) : before;
      return { fr, data: { room, items: await Promise.all(picked.map(p => itemOf(p, signal))), fix: text } };
    }, image => {
      Object.assign(ST, { result: image, spots: [], showOriginal: false, prev: { result: before, spots: ST.spots } });
      stFixInput.value = '';
      void loadSpots(image, picked); // meble mogły się przesunąć: kropki tylko tam, gdzie lokalizator je widzi
    });
  }
  stFix.addEventListener('submit', e => {
    e.preventDefault();
    const text = stFixInput.value.trim();
    if (!text) { status(V.fixEmpty || 'Napisz, co poprawić.', 'error'); stFixInput.focus(); return; }
    void refine(text);
  });
  stUndo.addEventListener('click', () => {
    if (!ST.prev || ST.busy) return;
    Object.assign(ST, { result: ST.prev.result, spots: ST.prev.spots, showOriginal: false, prev: null });
    status('');
    updateStudio();
    stFixInput.focus();
  });
  stGo.addEventListener('click', () => { if (ST.picked.length) void generate(); else focusOffer(); });
  stConsentCheck.addEventListener('change', () => {
    consentBox.checked = stConsentCheck.checked; // ta sama zgoda co w polu zdjęcia
    closeNote();
    consentBox.dispatchEvent(new Event('change'));
  });
  stToggle.addEventListener('click', () => {
    ST.showOriginal = !ST.showOriginal;
    updateStudio();
    // „Przesuń meble”: pierwsza bryła jest wybrana i ma fokus, dalej palec, mysz albo strzałki
    const p = ST.showOriginal ? ST.picked.find(q => ST.boxes[q.url]) : null;
    if (p) { select(p.url); boxEls.get(p.url)?.g.focus({ preventScroll: true }); }
  });
  // komplety rysują się od nowa przy każdej zmianie filtrów: odśwież studio i przyciski „+”
  new MutationObserver(() => updateStudio()).observe(results, { childList: true });

  /** Kółko koloru mebli; kolor dwóch płyt („Biały mat / dąb naturalny”) jako dwie części, jak na kartach mebli. */
  function finishChip(color: { label: string } | null) {
    if (!color) return null;
    // klucze boot.finishDots są w języku strony, tak jak etykieta do wyświetlenia
    const label = colorName(color.label);
    return h('span', { class: 'advisor-finish' }, h('i', { style: boot.finishDots[label] ?? '--c: #d6cfc5' }), label);
  }

  function emptyState(text: string, action?: { label: string; run: () => void }) {
    results.replaceChildren(h('div', { class: 'advisor-empty' },
      h('p', null, text),
      action && h('button', { class: 'btn btn--secondary', type: 'button', onclick: action.run }, action.label)));
  }

  async function renderResults() {
    if (!S.room) return;
    let data: Catalog;
    try {
      data = await catalog();
    } catch {
      emptyState('Nie udało się wczytać katalogu mebli. Sprawdź połączenie z internetem.', { label: 'Spróbuj ponownie', run: renderResults });
      return;
    }
    // Katalog z kart Liveo nie ma cen: limit ceny (np. przekazany z czatu) niczego by nie zawęził, a dopisałby „do … zł” w tytułach.
    if (!hasPrices(data.products)) { S.maxPrice = null; S.cheaper = false; }
    syncControls();
    renderSummary();
    const room = boot.rooms[S.room];
    const forWhom = S.analysis ? 'do Twojego wnętrza' : `do ${room?.genitive ?? ROOMS[S.room].gen}`;
    const p = prefs();

    if (S.type) {
      const items = recommendByType(data.products, S.type, p, { room: S.room, maxPrice: S.maxPrice ?? undefined, budget: S.cheaper, limit: 8 }) as Product[];
      if (!items.length) return emptyState(`Nie ma takich mebli${S.maxPrice ? ` do ${formatPrice(S.maxPrice)}` : ''}.`, S.maxPrice ? { label: 'Usuń limit ceny', run: () => { S.maxPrice = null; renderResults(); } } : undefined);
      offer = { title: V.offerTitleType || 'Dodaj z listy', items };
      results.replaceChildren(h('div', null,
        h('h3', { class: 'advisor-results__title' }, `${TYPES[S.type][1]}${S.maxPrice ? ` do ${formatPrice(S.maxPrice)}` : ''}, które najlepiej pasują ${forWhom}`),
        h('ul', { class: 'product-grid advisor-grid' }, items.map(card)),
        h('p', { class: 'advisor-results__back' }, h('button', { class: 'link-button', type: 'button', onclick: () => { S.type = ''; renderResults(); } }, 'Wróć do całych kompletów'))));
      return;
    }

    const sets = recommendSets(data.products, S.room, p, { skip: S.skip, maxPrice: S.maxPrice ?? undefined, budget: S.cheaper }) as Set_[];
    if (!sets.length) {
      if (S.skip.size) return emptyState('To już wszystkie kolekcje, które pasują do tych ustawień.', { label: 'Pokaż od najlepiej dopasowanej', run: () => { S.skip.clear(); renderResults(); } });
      return emptyState(`Nie ma kompletów${S.maxPrice ? ` z meblami do ${formatPrice(S.maxPrice)}` : ''} do tego pomieszczenia.`, S.maxPrice ? { label: 'Usuń limit ceny', run: () => { S.maxPrice = null; renderResults(); } } : undefined);
    }
    lastSets = sets;
    const main = sets.find(s => s.collection === S.main) ?? sets[0];
    S.main = main.collection;
    // pasek pod zdjęciem: 3 najlepiej dopasowane kolekcje (i wybrana, jeśli jest spoza trójki)
    const top = sets.slice(0, 3);
    if (!top.includes(main)) top.push(main);
    if (offerOpen && !top.some(s => s.collection === offerOpen)) offerOpen = null;
    offer = { title: (V.offerTitle || 'Dodaj z kolekcji {collection}').replace('{collection}', main.collection), items: main.all ?? main.items, sets: top };

    // Lista kolekcji: najpierw 3 najlepiej dopasowane jako zwinięte karty; kliknięta rozwija się (jedna naraz) we wszystkie
    // meble kolekcji pasujące do pokoju, według rodzaju. „Pokaż wszystkie kolekcje” dokłada pozostałe karty.
    const allShown = sets.length > 3 && S.alts >= 999;
    const shown = allShown ? sets : top;
    const chevron = () => {
      const c = h('span', { class: 'advisor-coll__chev', 'aria-hidden': 'true' });
      c.innerHTML = '<svg class="ico" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>';
      return c;
    };
    const collItem = (s: Set_, i: number) => {
      const list = s.all ?? s.items;
      const open = S.open === s.collection;
      const id = `kolekcja-${slugOf(s.collection).replace(/[^a-z0-9]+/g, '-')}`;
      const href = collectionsCache[s.collection];
      const body = h('div', { class: 'advisor-coll__body', id: `${id}-meble`, hidden: !open },
        h('p', { class: 'advisor-set__why' }, explainSet(s, p, !!S.analysis) || `Meble z jednej kolekcji ${forWhom}.`),
        // rodzaje obok siebie (np. 1 szafka RTV, 2 komody, 1 witryna w jednym rzędzie), każdy z nagłówkiem
        h('div', { class: 'advisor-coll__groups' }, typeGroups(list).map(g => h('section', { class: 'advisor-coll__group', 'aria-label': g.label, style: `--n:${Math.min(g.items.length, 5)}` },
          h('h4', { class: 'advisor-coll__type' }, g.label, h('span', null, String(g.items.length))),
          h('ul', { class: 'product-grid advisor-grid' }, g.items.map(card))))),
        h('footer', { class: 'advisor-set__foot' },
          h('div', { class: 'advisor-set__actions' },
            href && h('a', { class: 'btn btn--secondary', href }, `Cała kolekcja ${s.collection}`),
            h('button', { class: 'btn btn--primary', type: 'button', onclick: () => { S.main = s.collection; renderChosen(s); S.reached = 3; go(3); } }, `Gdzie kupić ${s.collection}`))));
      return h('li', { class: `advisor-coll${open ? ' is-open' : ''}` },
        h('button', {
          class: 'advisor-coll__head', type: 'button', 'aria-expanded': String(open), 'aria-controls': `${id}-meble`, 'data-coll': s.collection,
          onclick: () => toggleColl(s.collection),
        },
          h('span', { class: 'advisor-coll__thumbs', 'aria-hidden': 'true' }, list.slice(0, 4).map(it => h('img', { src: it.img, alt: '', loading: 'lazy', width: 160, height: 160 }))),
          h('span', { class: 'advisor-coll__text' },
            i === 0 ? h('span', { class: 'advisor-set__kicker' }, 'Najlepiej dopasowana') : null,
            h('span', { class: 'advisor-coll__name', id }, `Kolekcja ${s.collection}`),
            h('span', { class: 'advisor-coll__meta' }, finishChip(s.color), h('span', null, pieces(list.length)))),
          chevron()),
        body);
    };
    const toggleAll = () => {
      S.alts = allShown ? 2 : 999;
      renderResults().then(() => {
        const b = results.querySelector<HTMLElement>('.advisor-alts__toggle');
        if (!b) return;
        b.focus({ preventScroll: true });
        if (allShown) b.scrollIntoView({ block: 'nearest' });
      });
    };
    const more = sets.length > 3 ? h('button', { class: 'advisor-alts__toggle', type: 'button', 'aria-expanded': String(allShown), 'aria-controls': 'kolekcje-lista', onclick: toggleAll },
      h('span', null, allShown ? 'Zwiń listę kolekcji' : `Pokaż wszystkie kolekcje (${sets.length - shown.length})`), chevron()) : null;
    const listEl = h('section', { class: 'advisor-colls', 'aria-labelledby': 'kolekcje-tytul' },
      h('h3', { class: 'advisor-alts__title', id: 'kolekcje-tytul' }, `Kolekcje, które najlepiej pasują ${forWhom}`),
      h('ol', { class: 'advisor-colls__list', id: 'kolekcje-lista' }, shown.map(collItem)),
      more);
    results.replaceChildren(listEl);
    renderChosen(main);
  }

  /** Rozwinięcie kolekcji na liście (jedna naraz); rozwinięta staje się wybranym kompletem (krok 4, „Gdzie kupić”). */
  function toggleColl(collection: string) {
    S.open = S.open === collection ? null : collection;
    if (S.open) S.main = collection;
    results.querySelectorAll<HTMLElement>('.advisor-coll').forEach(li => {
      const head = li.querySelector<HTMLElement>('.advisor-coll__head')!, body = li.querySelector<HTMLElement>('.advisor-coll__body')!;
      const on = head.dataset.coll === S.open;
      li.classList.toggle('is-open', on);
      head.setAttribute('aria-expanded', String(on));
      body.hidden = !on;
    });
    const set = lastSets.find(s => s.collection === S.main);
    if (set) renderChosen(set);
    const head = results.querySelector<HTMLElement>(`.advisor-coll__head[data-coll="${CSS.escape(collection)}"]`);
    if (S.open && head && head.getBoundingClientRect().top < 0) head.scrollIntoView({ block: 'start' });
    saveState();
  }

  function pickSet(collection: string) {
    S.main = collection;
    S.open = collection;
    renderResults().then(() => {
      const t = results.querySelector<HTMLElement>(`.advisor-coll__head[data-coll="${CSS.escape(collection)}"]`);
      if (!t) return;
      if (t.getBoundingClientRect().top < 0) t.scrollIntoView({ block: 'center' });
      t.focus({ preventScroll: true });
    });
  }

  // ----- polecenia tekstowe ------------------------------------------------------
  function reply(text: string, ai = false, link?: { label: string; href: string }) {
    askReply.innerHTML = (ai ? '<span class="advisor-ask__ai">Asystent AI</span> ' : '') + bold(text);
    if (link) askReply.append(' ', h('a', { href: link.href }, link.label));
    askReply.hidden = false;
  }

  askForm.addEventListener('submit', e => {
    e.preventDefault();
    const input = askForm.elements.namedItem('q') as HTMLInputElement;
    const text = input.value.trim();
    if (text) onAsk(text);
  });
  $$<HTMLButtonElement>('[data-example]').forEach(b => b.addEventListener('click', () => {
    (askForm.elements.namedItem('q') as HTMLInputElement).value = b.textContent || '';
    onAsk(b.textContent || '');
  }));

  async function onAsk(text: string) {
    if (askForm.getAttribute('aria-busy') === 'true') return; // jedno pytanie naraz: każde jest płatne
    askForm.setAttribute('aria-busy', 'true');
    reply('Szukam…');
    try {
      try { await catalog(); } catch { /* renderResults pokaże komunikat */ }
      if (boot.chatUrl) {
        const ai = await askAI(text);
        if (ai) {
          reply(ai.reply, true, LANG === 'pl' && !ai.action && parseQuery(text).promo ? { label: 'Zobacz promocje', href: '/promocje/' } : undefined);
          return applyAction(ai.action);
        }
      }
      // Tryb lokalny rozumie tylko polskie słowa (recommender.js parseQuery)
      if (LANG !== 'pl') return reply('Asystent jest chwilowo niedostępny. Wybierz rodzaj mebla i kolory w ustawieniach poniżej.');
      applyLocal(text);
    } finally {
      askForm.removeAttribute('aria-busy');
    }
  }

  async function askAI(text: string): Promise<{ reply: string; action: any } | null> {
    S.ai.push({ role: 'user', content: text.slice(0, 1000) });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const main = S.main ? `${S.main}` : null;
      const res = await fetch(boot.chatUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lang: LANG,
          messages: S.ai.slice(-8),
          context: { catalog: catalogSummary(productsCache), state: { room: S.room, lastSet: main, hasPhoto: !!S.analysis, maxPrice: S.maxPrice } },
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (typeof data.reply !== 'string' || !data.reply.trim()) throw new Error('pusta odpowiedź');
      S.ai.push({ role: 'assistant', content: data.reply.slice(0, 1000) });
      return { reply: data.reply, action: data.action || null };
    } catch (err) {
      S.ai.pop();
      console.warn('[Liveo] asystent AI niedostępny — tryb lokalny', err);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function applyAction(a: any) {
    // Bez cen w katalogu model też nie zawęża po cenie (inaczej tytuł „Komody do 1000 zł” sugerowałby cenę).
    if (a?.furnitureType === 'zestaw_kuchenny') a = { ...a, furnitureType: 'kuchnia' }; // nazwa z dawnego Workera
    if (a && !hasPrices(productsCache)) a = { ...a, maxPrice: null, cheaper: false };
    switch (a?.type) {
      case 'room':
        if (boot.rooms[a.room]) Object.assign(S, { room: a.room, type: '', main: null, maxPrice: a.maxPrice || S.maxPrice });
        break;
      case 'furniture':
        if (TYPES[a.furnitureType]) {
          const room = boot.rooms[a.room] ? a.room : S.room && ROOMS[S.room].types.includes(a.furnitureType) ? S.room
            : Object.keys(boot.rooms).find(k => ROOMS[k]?.types.includes(a.furnitureType)) ?? S.room;
          Object.assign(S, { room, type: a.furnitureType, maxPrice: a.maxPrice || S.maxPrice });
        }
        break;
      case 'more':
        if (a.tone) S.tone = a.tone === 'lighter' ? 1 : -1;
        if (a.cheaper) S.cheaper = true;
        if (!a.tone && !a.cheaper && S.main) S.skip.add(S.main);
        S.main = null;
        break;
      case 'photo':
        return go(0);
      case 'stores':
        S.reached = 3;
        return go(3);
      case 'contact':
        askReply.append(' ', h('a', { href: '/kontakt/' }, 'Kontakt z Liveo'));
        return;
    }
    renderResults();
  }

  const lowerFirst = (s: string) => s.charAt(0).toLocaleLowerCase('pl') + s.slice(1); // „szafki RTV”, nie „szafki rtv”
  const NO_PRICE = 'Ceny podaje salon partnerski, więc doradca nie dobiera mebli po cenie.';
  function applyLocal(text: string) {
    const q = parseQuery(text, { prices: hasPrices(productsCache) });
    const service = () => reply('Dostawę, montaż i reklamacje załatwia salon, w którym kupujesz mebel. Do Liveo napiszesz albo zadzwonisz przez stronę Kontakt.', false, { label: 'Kontakt z Liveo', href: '/kontakt/' });
    if (q.service) return service();
    if (q.stores) return reply('Meble Liveo kupisz w salonach partnerskich. Wpisz kod pocztowy albo miasto, a zobaczysz najbliższe.', false, { label: 'Znajdź salon', href: '/gdzie-kupic/' });
    if (q.nofurn) return reply(q.nofurn === 'lazienka' ? 'W ofercie Liveo nie ma mebli łazienkowych.' : 'Do garażu nasze meble raczej się nie sprawdzą.');
    if (q.outdoor && !q.room) return reply('Liveo tworzy meble do wnętrz i nie ma w ofercie mebli ogrodowych ani balkonowych.');
    if (q.promo && !q.type && !q.room) return reply('Meble w niższych cenach są na stronie Promocje.', false, { label: 'Zobacz promocje', href: '/promocje/' });
    if (q.info && !q.type && !q.room) return service();

    const done: string[] = [];
    if (q.room && boot.rooms[q.room] && availableRoom(q.room, productsCache)) {
      if (q.room !== S.room) { Object.assign(S, { room: q.room, type: '', main: null }); S.skip.clear(); }
      done.push(lowerFirst(boot.rooms[q.room].name));
    }
    if (q.type && TYPES[q.type]) {
      if (!S.room || !ROOMS[S.room].types.includes(q.type)) {
        const other = Object.keys(boot.rooms).find(k => ROOMS[k]?.types.includes(q.type) && availableRoom(k, productsCache));
        if (other) { S.room = other; done.push(lowerFirst(boot.rooms[other].name)); }
      }
      if (S.room && ROOMS[S.room].types.includes(q.type)) { S.type = q.type; done.push(lowerFirst(TYPES[q.type][1])); }
    }
    if (q.maxPrice) { S.maxPrice = q.maxPrice; S.main = null; done.push(`do ${formatPrice(q.maxPrice)} za mebel`); }
    if (q.budget && !q.maxPrice) { S.cheaper = true; S.main = null; done.push('najpierw tańsze'); }
    if (q.lighter || q.darker) { S.tone = q.lighter ? 1 : -1; S.main = null; done.push(q.lighter ? 'jaśniejsze meble' : 'ciemniejsze meble'); }
    if (q.next && !q.type) {
      if (S.main) S.skip.add(S.main);
      S.main = null;
      done.push('inna kolekcja');
    }
    if (!done.length) {
      if (q.noPrice) return reply(`${NO_PRICE} Mogę zawęzić meble do pomieszczenia, rodzaju albo tonu.`, false, { label: 'Gdzie kupić', href: '/gdzie-kupic/' });
      return reply(q.greet || q.thanks || q.help
        ? 'Napisz, czego szukasz, np. „biała komoda”, „jaśniejsze” albo „szafa do przedpokoju”. Możesz też użyć ustawień poniżej.'
        : 'Nie zrozumiałem tego polecenia. Spróbuj np. „biała komoda”, „jaśniejsze” albo „szafa do przedpokoju”.');
    }
    reply(`Ustawiam: ${done.join(', ')}.${q.noPrice ? ` ${NO_PRICE}` : ''}`);
    renderResults();
  }

  // ----- krok 4: gdzie kupić -------------------------------------------------------
  function renderChosen(set: Set_) {
    $('[data-chosen]').replaceChildren(
      h('p', { class: 'advisor-chosen__title' }, `Twój komplet: kolekcja ${set.collection}`),
      h('p', { class: 'advisor-chosen__meta' }, finishChip(set.color), h('span', null, pieces((set.all ?? set.items).length))),
      h('div', { class: 'advisor-chosen__thumbs', 'aria-hidden': 'true' }, set.items.slice(0, 6).map(it => h('img', { src: it.img, alt: '', loading: 'lazy', width: 160, height: 160 }))),
      h('button', { class: 'link-button', type: 'button', 'data-go': '2' }, 'Wróć do kompletów'));
    const select = root.querySelector<HTMLSelectElement>('#doradca-sklepy [data-sf-collection]');
    const slug = slugOf(set.collection);
    if (select && [...select.options].some(o => o.value === slug)) select.value = slug;
  }

  // ----- pamięć stanu w karcie (sessionStorage, tylko ta przeglądarka; znika po zamknięciu karty) -------------
  let saved = '';
  const shrink = (src: string, max = 1280) => new Promise<string>(ok => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      ok(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => ok(src);
    img.src = src;
  });
  let resultSmall: { from: string; to: string } | null = null;
  function saveState() {
    if (restoring) return;
    paintGo();
    try {
      if (!S.photo && !S.room) { sessionStorage.removeItem(STATE_KEY); return; }
      if (ST.result && resultSmall?.from !== ST.result) {
        const from = ST.result;
        void shrink(from).then(to => { resultSmall = { from, to }; saveState(); });
      }
      const state = {
        v: 1, step: S.step, reached: S.reached, photo: S.photo, analysis: S.analysis, room: S.room, tone: S.tone, type: S.type, main: S.main,
        consent: consentBox.checked,
        // studio jeszcze z poprzedniego zdjęcia (nowe jest w analizie): nie zapisujemy go przy nowym
        studio: ST.forPhoto !== S.photo ? null : {
          picked: ST.picked, boxes: ST.boxes, cam: ST.cam, scale: ST.scale, made: ST.made, spots: ST.spots, sig: ST.sig,
          result: resultSmall?.from === ST.result ? resultSmall.to : null,
        },
      };
      const json = JSON.stringify(state);
      if (json !== saved) { sessionStorage.setItem(STATE_KEY, json); saved = json; }
    } catch { /* brak miejsca albo tryb prywatny: bez pamięci stanu */ }
  }
  let restoring = false;
  const cleanBox = (b: any): Box | null => (b && [b.ax, b.ay, b.w, b.h, b.d].every(Number.isFinite) && b.w > 0 && b.h > 0 && b.d > 0
    ? { ax: b.ax, ay: b.ay, turn: Number.isFinite(b.turn) ? normTurn(b.turn) : 0, w: b.w, h: b.h, d: b.d, e: Number(b.e) > 0 ? Number(b.e) : 0 } : null);
  // zapis sprzed brył (do 19.12.2026): kółko w miejscu mebla, { x, y } w % zdjęcia
  const cleanAt = (v: any) => (v && Number.isFinite(v.x) && Number.isFinite(v.y) ? { x: Math.min(98, Math.max(2, v.x)), y: Math.min(98, Math.max(2, v.y)) } : null);
  async function restoreState(): Promise<boolean> {
    let st: any = null;
    try { st = JSON.parse(sessionStorage.getItem(STATE_KEY) || 'null'); } catch { /* */ }
    if (st?.v !== 1 || (!st.photo && !st.room)) return false;
    restoring = true;
    const my = run;
    Object.assign(S, {
      photo: typeof st.photo === 'string' && st.photo.startsWith('data:image/') ? st.photo : null,
      analysis: st.analysis || null, room: boot.rooms[st.room] ? st.room : null, tone: Number(st.tone) || 0,
      type: typeof st.type === 'string' ? st.type : '', main: st.main || null, reached: Number(st.reached) || 0,
    });
    if (st.consent) consentBox.checked = true;
    renderSeen();
    const step = Math.min(Number(st.step) || 0, S.room ? 3 : S.photo ? 1 : 0);
    go(step, { focus: false });
    if (S.room) await renderResults();
    const t = st.studio || {};
    if (my === run && S.photo && Array.isArray(t.picked)) { // w czasie wczytywania katalogu klient mógł już dodać inne zdjęcie
      const picked: Product[] = t.picked.slice(0, MAX_PICK);
      const cam: Cam | null | undefined = t.cam === null ? null : t.cam && typeof t.cam === 'object' ? cleanCamera(t.cam) : undefined;
      const scale = clampN(Number(t.scale) || 100, SCALE_LIMITS[0], SCALE_LIMITS[1]);
      // kotwica bryły w % zdjęcia nie zależy od jego wymiarów (widok 100 × 100 = procenty); resztę poprawia rebase po wczytaniu zdjęcia
      const pv = view(100, 100, scaledCamera(cam || DEFAULT_CAMERA, scale));
      const boxes: Record<string, Box> = {};
      for (const p of picked) {
        const b = cleanBox(t.boxes?.[p?.url]), at = b ? null : cleanAt(t.place?.[p?.url]);
        if (b) boxes[p.url] = b;
        else if (at) boxes[p.url] = placeAt(pv, baseBox(p), at.x, at.y);
      }
      Object.assign(ST, {
        forPhoto: S.photo, picked, boxes, cam, scale, made: Array.isArray(t.made) ? t.made : [],
        spots: Array.isArray(t.spots) ? t.spots : [], sig: typeof t.sig === 'string' ? t.sig : '', result: typeof t.result === 'string' && t.result.startsWith('data:image/') ? t.result : null, showOriginal: false,
      });
      if (ST.result) resultSmall = { from: ST.result, to: ST.result };
    }
    restoring = false;
    updateStudio();
    return true;
  }

  // ----- wejście ze strony mebla: ?mebel=<id z katalogu doradcy, czyli slug--kod koloru> ---------------------------
  // Mebel czeka na zdjęcie pokoju (krok 1 pokazuje go zamiast przykładowego wnętrza), a po zdjęciu trafia prosto do
  // studia jako pierwszy z trzech. Gdy w tej karcie przeglądarki jest już zdjęcie pokoju, mebel od razu dołącza do studia.
  const wantId = new URLSearchParams(location.search).get('mebel');
  const startBox = $('.advisor-start');
  const pickCard = $('[data-pick-card]');
  const dropTitle = $('.advisor-drop__title');
  const dropLead = $('.advisor-drop__lead');
  const dropTexts = { title: dropTitle.textContent || '', lead: dropLead.textContent || '' };

  function paintWant(loading = false) {
    const on = !!want || loading;
    startBox.classList.toggle('is-pick', on);
    pickCard.hidden = !on;
    dropTitle.textContent = on ? W.title || dropTexts.title : dropTexts.title;
    dropLead.textContent = on ? W.lead || dropTexts.lead : dropTexts.lead;
    if (!want) return;
    // zdjęcie tworzymy dopiero z adresem (bez pustego <img> w HTML); większy packshot do dużego kadru, do modelu AI idzie miniatura
    const big = want.imgBig || want.img;
    const frame = $('[data-pick-frame]');
    const img = frame.querySelector('img') ?? frame.appendChild(h('img', { alt: '', width: 1000, height: 750, decoding: 'async' }) as HTMLImageElement);
    if (img.getAttribute('src') !== big) img.src = big;
    const link = $<HTMLAnchorElement>('[data-pick-link]');
    link.textContent = nameOf(want);
    link.href = want.url;
    $('[data-pick-meta]').textContent = [colorOf(want), dimsOf(want)].filter(Boolean).join(' · ');
  }
  $('[data-pick-remove]').addEventListener('click', () => { want = null; paintWant(); steps.useParams(); });

  /** Zdjęcie już jest: pokój z analizy albo z mebla, komplet z jego kolekcji jako pierwszy, mebel w studiu. */
  async function openStudioWithWant({ focus = true } = {}): Promise<boolean> {
    if (!want || !S.photo || !visUrl) return false;
    const my = run;
    const kind = S.analysis?.decision?.type;
    // zdjęcie, które nie pokazuje pokoju (ulica, łazienka, sam mebel): zostajemy przy komunikacie z kroku 2
    if (S.analysis && kind !== 'room' && kind !== 'ask') return false;
    try { await catalog(); } catch { return false; }
    if (!S.room || !availableRoom(S.room, productsCache)) {
      S.room = (want.rooms || []).find(k => availableRoom(k, productsCache)) ?? Object.keys(boot.rooms).find(k => availableRoom(k, productsCache)) ?? null;
    }
    if (!S.room) return false;
    Object.assign(S, { main: want.collection, type: '' });
    S.reached = Math.max(S.reached, 2);
    go(2, { focus });
    await renderResults();
    if (my !== run) return true; // w międzyczasie inne zdjęcie: mebel wejdzie do studia po jego analizie
    // studio zna już to zdjęcie (np. po powrocie do doradcy z kolejnym meblem): mebel dochodzi na koniec listy,
    // żeby numery wcześniejszych mebli zgadzały się z kropkami na gotowej wizualizacji; przy komplecie trzech ustępuje ostatni
    if (ST.forPhoto === S.photo && !ST.picked.some(x => x.url === want!.url)) {
      mark(); // „Cofnij” oddaje mebel, który ustąpił miejsca
      const out = ST.picked.length >= MAX_PICK ? ST.picked.pop() : undefined;
      if (out) {
        delete ST.boxes[out.url];
        status(fmt(V.swappedOut, { out: nameOf(out), in: nameOf(want) }));
      }
      ST.picked.push(want);
    }
    updateStudio();
    steps.useParams(); // mebel jest w studiu i w pamięci karty: odświeżenie strony nie dokłada go drugi raz
    studio.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    return true;
  }

  async function startWithWant(id: string) {
    const my = run;
    paintWant(true); // od razu układ „wybrany mebel”, bez mignięcia przykładowego wnętrza
    const restored = await restoreState(); // zdjęcie pokoju z tej karty przeglądarki, jeśli już było
    try {
      const data = await catalog();
      want = data.products.find(p => p.id === id) ?? null;
    } catch { want = null; }
    paintWant();
    if (!want) { steps.useParams(); return; }
    track('doradca_mebel_z_karty', { mebel: want.model || want.name });
    if (my !== run) return; // klient zdążył dodać zdjęcie: mebel wejdzie do studia po jego analizie
    if (await openStudioWithWant({ focus: false })) return;
    if (restored || S.step !== 0) go(0, { focus: false }); // brak zdjęcia pokoju: zaczynamy od jego dodania
  }

  // ----- od nowa --------------------------------------------------------------------
  $$('[data-restart]').forEach(b => b.addEventListener('click', () => {
    newRun();
    Object.assign(S, { reached: 0, photo: null, analysis: null, room: null, tone: 0, maxPrice: null, cheaper: false, type: '', main: null, open: null, alts: 2 });
    S.skip.clear();
    results.replaceChildren();
    askReply.hidden = true;
    renderSeen();
    want = null;
    steps.useParams();
    paintWant();
    Object.assign(ST, { picked: [], boxes: {}, cam: undefined, scale: 100, made: [], spots: [], result: null, forPhoto: '' });
    updateStudio();
    try { sessionStorage.removeItem(STATE_KEY); } catch { /* */ }
    go(0);
  }));

  // ----- wejście z czatu albo z linku ?pokoj= ---------------------------------------------
  let handoff: any = null;
  try {
    handoff = JSON.parse(sessionStorage.getItem(HANDOFF_KEY) || 'null');
    sessionStorage.removeItem(HANDOFF_KEY);
  } catch { /* tryb prywatny */ }
  const roomParam = roomKeyFromParam(new URLSearchParams(location.search).get('pokoj'));
  if (handoff || roomParam) steps.useParams(); // odświeżenie strony odtwarza stan karty, zamiast zaczynać pokój od nowa
  if (handoff?.v === 1 && (handoff.analysis || handoff.room)) {
    Object.assign(S, {
      photo: typeof handoff.photo === 'string' && handoff.photo.startsWith('data:image/') ? handoff.photo : null,
      analysis: handoff.analysis || null,
      room: boot.rooms[handoff.room] ? handoff.room : roomParam,
      main: handoff.collection || null,
      maxPrice: Number(handoff.opts?.maxPrice) || null,
      cheaper: !!handoff.opts?.budget,
    });
    S.reached = S.room ? 2 : 1;
    renderSeen();
    go(S.room ? 2 : 1, { focus: false });
    if (S.room) renderResults();
  } else if (roomParam) {
    startWithRoom(roomParam, { focus: false });
  } else if (wantId && visUrl) {
    void startWithWant(wantId);
  } else {
    void restoreState();
  }
  // powrót strzałką z pamięci podręcznej przeglądarki (bfcache): strona jest jak była, tylko odśwież studio
  addEventListener('pageshow', e => { if ((e as PageTransitionEvent).persisted) updateStudio(); });
  // katalog w czasie bezczynności — pierwsze kliknięcie pokoju pokazuje wynik od razu
  const idle = (window as any).requestIdleCallback as ((cb: () => void) => void) | undefined;
  (idle ?? setTimeout)(() => { catalog().catch(() => {}); });
}
