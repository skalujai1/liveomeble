// Pełny doradca wnętrz (/doradca-wnetrz/): cztery kroki — zdjęcie, pokój i kolory, komplety, gdzie kupić.
// Dobór mebli i rozumienie poleceń: te same moduły co mały czat (liveo-assistant/widget/recommender.js).
// Analiza zdjęcia (engine.js: MobileCLIP + paleta barw) ładuje się dopiero przy pierwszym zdjęciu,
// z kopii widżetu w /liveo-assistant/widget/ (tools/sync-assistant.mjs). Zdjęcie nie opuszcza przeglądarki.
// Czat przekazuje tu zdjęcie, analizę i komplet przez sessionStorage „lv-advisor” (liveo-assistant.js, handoff()).
// Strona mebla przekazuje mebel i kolor w adresie (?mebel=<id z katalogu>): mebel czeka na zdjęcie pokoju i trafia prosto do studia.
import {
  ROOMS, TYPES, prefsFromAnalysis, recommendSets, recommendByType, explainSet, formatPrice, parseQuery, catalogSummary, hasPrices,
} from '../../liveo-assistant/widget/recommender.js';

type Room = { slug: string; name: string; accusative: string; genitive: string };
import { track } from './analytics';
import { discountPercent } from '../lib/pricing.js';

type Boot = {
  engineUrl: string; catalogUrl: string; embeddingsUrl: string; chatUrl: string;
  rooms: Record<string, Room>; finishHex: Record<string, string>;
  visual?: Record<string, any>; product?: Record<string, string>; consent?: { required: string };
};
type Product = {
  id?: string; imgBig?: string; name: string; collection: string; model: string; type: string; rooms?: string[]; price: number | null; regular: number | null;
  lowest30?: number | null; url: string; img: string; color?: { label: string } | null; dims?: string;
};
type Catalog = { products: Product[]; collections: Record<string, string> };
type Set_ = { collection: string; color: { label: string } | null; items: Product[]; total: number };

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
const pieces = (n: number) => `${n} ${n === 1 ? 'mebel' : n < 5 ? 'meble' : 'mebli'}`;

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
  // Na telefonie ustawienia zwinięte, żeby komplety były od razu pod polem polecenia.
  const settings = root.querySelector<HTMLDetailsElement>('[data-settings]');
  if (settings) settings.open = matchMedia('(min-width: 64rem)').matches;

  const S = {
    step: 0, reached: 0, busy: false,
    photo: null as string | null,
    analysis: null as any,
    room: null as string | null,
    tone: 0,
    maxPrice: null as number | null,
    cheaper: false,
    type: '',
    main: null as string | null,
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
  const catalog = () => (catalogP ??= fetch(boot.catalogUrl)
    .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then((c: Catalog) => { productsCache = c.products; collectionsCache = c.collections || {}; return c; })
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

  function go(step: number, { focus = true } = {}) {
    S.step = step;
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
    if (nav.getBoundingClientRect().top < 0) root.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    title.focus({ preventScroll: true });
  }

  tabs.forEach((t, i) => t.addEventListener('click', () => {
    if (!canOpen(i) || i === S.step) return;
    go(i);
    if (i === 2) renderResults();
  }));
  root.addEventListener('click', e => {
    const el = (e.target as Element).closest<HTMLElement>('[data-go]');
    if (!el) return;
    const i = Number(el.dataset.go);
    go(i);
    if (i === 2) renderResults();
  });

  // ----- krok 1: zdjęcie albo pomieszczenie ---------------------------------------------
  if (isTouch) {
    $<HTMLButtonElement>('[data-pick="camera"]').hidden = false;
    const gallery = $<HTMLButtonElement>('[data-pick="file"]');
    gallery.textContent = gallery.dataset.labelTouch || gallery.textContent;
    gallery.classList.replace('btn--primary', 'btn--secondary');
    $$('[data-desktop-only]').forEach(el => { el.hidden = true; });
  }
  // Zgoda na przetwarzanie zdjęcia jest w polu zdjęcia; bez niej nie otwieramy wyboru pliku (polityka: #wizualizacja-ai)
  const consentBox = $<HTMLInputElement>('[data-consent-photo]');
  const needConsent = () => {
    if (consentBox.checked) return false;
    showDropError(boot.consent?.required || 'Zaznacz zgodę na przetwarzanie zdjęcia.', { consent: true });
    consentBox.focus();
    return true;
  };
  consentBox.addEventListener('change', () => { if (consentBox.checked) { dropError.hidden = true; clearTimeout(dropErrorTimer); } });
  $('[data-pick="camera"]').addEventListener('click', () => { if (!needConsent()) cameraInput.click(); });
  $('[data-pick="file"]').addEventListener('click', () => { if (!needConsent()) fileInput.click(); });
  for (const input of [fileInput, cameraInput]) {
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) onPhoto(file);
    });
  }
  let depth = 0;
  const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types || [])].includes('Files');
  drop.addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; drop.classList.add('is-over'); } });
  drop.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; drop.classList.remove('is-over'); } });
  drop.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  drop.addEventListener('drop', e => {
    e.preventDefault(); depth = 0; drop.classList.remove('is-over');
    const file = [...(e.dataTransfer?.files || [])][0];
    if (file) onPhoto(file);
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
    if (S.busy || needConsent()) return;
    if (!file.type.startsWith('image/') && !/\.(heic|heif)$/i.test(file.name)) {
      showDropError('To nie jest zdjęcie. Wybierz plik JPG, PNG albo WEBP.');
      return;
    }
    S.busy = true;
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
      mark(1);
      engine ??= new m.VisionEngine({ embeddingsUrl: boot.embeddingsUrl });
      if (!engine.ready) note(' · pierwsze uruchomienie, pobieram model');
      engine.onProgress = (v: number) => note(v < 1 ? ` · pobieram model ${Math.round(v * 100)}%` : '');
      let analysis: any;
      try {
        [analysis] = await Promise.all([engine.analyze(canvas), catalog()]);
      } catch (err) {
        console.error('[Liveo]', err);
        progress.hidden = true;
        seenLead.textContent = 'Nie udało się teraz przeanalizować zdjęcia. Sprawdź połączenie z internetem i spróbuj ponownie albo wybierz pomieszczenie poniżej.';
        seenForm.hidden = false;
        return;
      } finally {
        note('');
      }
      mark(2);
      await sleep(400);
      mark(3);
      S.analysis = analysis;
      const d = analysis.decision;
      if (d.type === 'room') S.room = d.room;
      renderSeen();
      if (want) await openStudioWithWant();
    } finally {
      S.busy = false;
      drop.removeAttribute('aria-busy');
    }
  }

  // ----- krok 2: co widzi doradca ------------------------------------------------
  function setPhoto() {
    const frame = $('[data-photo-frame]');
    frame.querySelector('img')?.remove();
    $('[data-photo-empty]').hidden = !!S.photo;
    if (S.photo) frame.prepend(h('img', { class: 'advisor-photo__img', src: S.photo, alt: 'Twoje zdjęcie pokoju' }));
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
      return;
    }
    const products = productsCache;
    let lead = '';
    if (!a) {
      lead = 'Bez zdjęcia doradca dobiera meble w uniwersalnej, jasnej kolorystyce. Zdjęcie możesz dodać w każdej chwili.';
    } else {
      const d = a.decision;
      const style = a.styles?.[0];
      const styleTxt = style && style.p > 0.3 ? ` w stylu **${style.label}**` : '';
      const pal = a.palette ? `, w ${locative(a.palette.words)} barwach` : '';
      switch (d.type) {
        case 'room':
          if (d.room === 'kuchnia' && boot.rooms.jadalnia) {
            // Kuchni nie ma na liście pomieszczeń; stoły i kredensy z jadalni pasują do kuchni z częścią jadalną.
            lead = `Widzę **kuchnię**${styleTxt}${pal}. Do kuchni z częścią jadalną pasują meble z jadalni, czyli stoły i kredensy, więc zaznaczyłem jadalnię.`;
            S.room = 'jadalnia';
          } else if (!boot.rooms[d.room] || (products.length && !availableRoom(d.room, products))) {
            lead = `Widzę **${ROOMS[d.room]?.acc ?? 'pomieszczenie'}**, ale nie mam do tego pomieszczenia propozycji. Wybierz inne poniżej.`;
            S.room = null;
          } else {
            const alt = d.confidence < 0.6 && d.alternatives?.[0] && boot.rooms[d.alternatives[0]] ? ` Jeśli to raczej ${ROOMS[d.alternatives[0]].name}, wybierz to poniżej.` : '';
            lead = `Widzę **${ROOMS[d.room].acc}**${styleTxt}${pal}.${alt}`;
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

  $('[data-force-room]').addEventListener('click', () => { problem.hidden = true; seenForm.hidden = false; });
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
    if (!S.room) return;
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
    if (!types.includes(S.type)) S.type = '';
  }

  function syncControls() {
    $$<HTMLInputElement>('[data-room-radio]').forEach(r => { r.checked = r.value === S.room; });
    $$<HTMLInputElement>('[data-tone-radio]').forEach(r => { r.checked = Number(r.value) === S.tone; });
    showSetsBtn.disabled = !S.room;
    if (S.room) fRoom.value = S.room;
    if (S.maxPrice && ![...fBudget.options].some(o => o.value === String(S.maxPrice))) {
      fBudget.append(h('option', { value: S.maxPrice }, `do ${formatPrice(S.maxPrice)}`));
    }
    fBudget.value = S.maxPrice ? String(S.maxPrice) : '';
    fCheaper.checked = S.cheaper;
    fillTypes();
    tabs.forEach((t, i) => { t.disabled = !canOpen(i); });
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
    $('[data-summary-room]').replaceChildren(h('b', null, room), h('span', null, S.analysis ? 'kolory z Twojego zdjęcia' : 'bez zdjęcia'));
    renderPalette($('[data-summary-palette]'), S.analysis?.palette);
  }

  function card(p: Product) {
    const off = discountPercent(p);
    const name = p.model !== p.collection ? p.model : p.name;
    return h('li', { class: 'product-card advisor-card' },
      h('a', { class: 'product-card__link', href: p.url },
        h('div', { class: 'media media--contain', style: '--media-ratio: 1' },
          h('img', { class: 'media__img', src: p.img, alt: '', loading: 'lazy', decoding: 'async', width: 480, height: 480 })),
        h('h4', { class: 'product-card__title' }, name)),
      p.color && h('p', { class: 'product-card__meta' }, p.color.label),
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
  // Zdjęcie wysyłamy wyłącznie po kliknięciu „Wstaw do zdjęcia” i przy zaznaczonej zgodzie.
  const MAX_PICK = 3;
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
  const stDownload = $<HTMLAnchorElement>('[data-studio-download]');
  const stOffer = $('[data-studio-offer]');
  const stOfferTitle = $('[data-studio-offer-title]');
  const stOfferList = $('[data-studio-offer-list]');
  let offer: { title: string; items: Product[] } = { title: '', items: [] }; // meble z bieżącego kompletu (renderResults)
  const stHint = $('[data-studio-hint]');
  const stHintText = stHint.textContent || '';
  const stFrame = $('[data-studio-frame]');
  const stPins = $('[data-studio-pins]');
  const stCoach = $('[data-studio-coach]');
  const stCoachTitle = $('[data-studio-coach-title]');
  const stLive = $('[data-studio-live]');
  type At = { x: number; y: number }; // środek mebla w % szerokości i wysokości zdjęcia
  const ST = {
    picked: [] as Product[], result: null as string | null, spots: [] as { n: number; x: number; y: number }[], forPhoto: '', busy: false, showOriginal: false, made: [] as Product[],
    place: {} as Record<string, At>, // miejsca wskazane przez klienta (adres mebla → pozycja), wysyłane z wizualizacją
  };
  const nameOf = (p: Product) => p.model || p.name;
  const pct = (v: number) => Math.round(Math.min(98, Math.max(2, v)) * 10) / 10;
  const cleanAt = (v: any): At | null => (v && Number.isFinite(v.x) && Number.isFinite(v.y) ? { x: pct(v.x), y: pct(v.y) } : null);
  const icon = (d: string) => { const s = h('span', { class: 'advisor-studio__ico', 'aria-hidden': 'true' }); s.innerHTML = `<svg class="ico" viewBox="0 0 24 24">${d}</svg>`; return s; };
  const CHECK_ICON = '<path d="M20 6 9 17l-5-5"/>';
  const MOVE_ICON = '<path d="M12 3v18M3 12h18M12 3 9 6M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>';
  const svg = (html: string) => { const t = document.createElement('template'); t.innerHTML = html; return t.content.firstElementChild as Element; };
  const grip = () => svg('<svg class="advisor-studio__grip" viewBox="0 0 14 24" aria-hidden="true"><circle cx="4" cy="6" r="1.5"/><circle cx="10" cy="6" r="1.5"/><circle cx="4" cy="12" r="1.5"/><circle cx="10" cy="12" r="1.5"/><circle cx="4" cy="18" r="1.5"/><circle cx="10" cy="18" r="1.5"/></svg>');
  const moveIcon = () => svg(`<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${MOVE_ICON}</svg>`);
  // podpowiedź „przesuń mebel”: pasek pod zdjęciem i dymek przy ostatnio postawionym meblu, do pierwszego przesunięcia albo zamknięcia
  let coachOff = false, coachUrl = '', coachT = 0, liveT = 0;
  let fresh: { url: string; kind: 'new' | 'drop' } | null = null; // mebel właśnie postawiony albo upuszczony: jednorazowa animacja
  const labelOf = (p: Product) => `${ST.picked.findIndex(x => x.url === p.url) + 1}. ${nameOf(p)}`;
  /** Komunikat dla czytników ekranu (uprzejmy): postawienie, przesunięcie i zdjęcie mebla ze zdjęcia. */
  const say = (p: Product, text?: string) => {
    if (!text) return;
    const msg = `${labelOf(p)}: ${text}`;
    clearTimeout(liveT);
    stLive.textContent = '';
    liveT = window.setTimeout(() => { stLive.textContent = msg; }, 250); // seria strzałek daje jeden komunikat
  };
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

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
  function renderOffer() {
    stOffer.hidden = !offer.items.length;
    if (!offer.items.length) return;
    stOfferTitle.textContent = offer.title;
    const full = ST.picked.length >= MAX_PICK;
    stOfferList.replaceChildren(...offer.items.map(p => {
      const on = ST.picked.some(x => x.url === p.url);
      const mark = h('span', { class: 'advisor-offer__state', 'aria-hidden': 'true' });
      mark.innerHTML = `<svg class="ico" viewBox="0 0 24 24">${on ? '<path d="M20 6 9 17l-5-5"/>' : '<path d="M12 5v14M5 12h14"/>'}</svg>`;
      return h('li', null, h('button', {
        class: 'advisor-offer', type: 'button', 'aria-pressed': String(on), disabled: ST.busy || (!on && full),
        title: on ? `${nameOf(p)}: usuń z pokoju` : full ? V.full || 'Masz już 3 meble' : `${nameOf(p)}: dodaj do pokoju`,
        onclick: () => togglePick(p),
      },
        h('span', { class: 'advisor-offer__pic' }, h('img', { src: p.img, alt: '', width: 120, height: 120, loading: 'lazy', decoding: 'async' })),
        h('span', { class: 'advisor-offer__name' }, nameOf(p)),
        mark));
    }), h('li', null, h('button', { class: 'advisor-offer advisor-offer--more', type: 'button', onclick: () => results.scrollIntoView({ block: 'start', behavior: 'smooth' }) },
      h('span', { class: 'advisor-offer__name' }, V.offerMore || 'Inne meble niżej'))));
  }
  function focusOffer() {
    stOffer.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    stOfferList.querySelector<HTMLButtonElement>('.advisor-offer[aria-pressed="false"]:not(:disabled)')?.focus({ preventScroll: true });
  }
  function togglePick(p: Product) {
    const i = ST.picked.findIndex(x => x.url === p.url);
    if (i >= 0 && want?.url === p.url) { want = null; paintWant(); } // usunięty ręcznie: nie wraca przy następnym zdjęciu
    if (i >= 0) { ST.picked.splice(i, 1); delete ST.place[p.url]; }
    else if (ST.picked.length < MAX_PICK) ST.picked.push(p);
    updateStudio();
  }
  function updateStudio() {
    if (!S.photo || !visUrl) { studio.hidden = true; return; }
    if (ST.forPhoto !== S.photo) Object.assign(ST, { picked: want ? [want] : [], place: {}, result: null, spots: [], made: [], forPhoto: S.photo, showOriginal: false }), coachOff = false, coachUrl = '';
    studio.hidden = false;
    stHint.textContent = (want && ST.picked.some(x => x.url === want!.url) && !ST.result && W.studioHint) || stHintText;
    paintStage();
    // zawsze trzy miejsca o stałej wysokości: dodanie mebla wypełnia miejsce, panel nie rośnie;
    // miniaturę mebla można przeciągnąć na zdjęcie (albo kliknąć: kółko staje na środku i można je przesunąć)
    stPicked.replaceChildren(...ST.picked.map((p, i) => h('li', null,
      h('button', {
        class: `advisor-studio__token${ST.place[p.url] ? ' is-placed' : ''}`, type: 'button', 'data-token': p.url, disabled: ST.busy,
        'aria-label': `${i + 1}. ${nameOf(p)}: ${V.placeLabel}`, title: V.placeLabel,
        onpointerdown: (e: PointerEvent) => startDrag(e, p, 'token'), onclick: () => placeByClick(p),
      },
        grip(),
        h('img', { src: p.img, alt: '', width: 56, height: 56, loading: 'lazy', draggable: 'false' }),
        ST.place[p.url] ? icon(CHECK_ICON) : null),
      h('span', null, h('b', { title: p.color ? `${nameOf(p)}, ${p.color.label}` : null }, `${i + 1}. ${nameOf(p)}`),
        ST.place[p.url] ? h('small', { class: 'is-placed' }, V.placed) : h('small', null, V.unplaced || p.color?.label || '')),
      h('button', { class: 'link-button', type: 'button', onclick: () => togglePick(p), disabled: ST.busy }, V.remove || 'Usuń'))),
    ...Array.from({ length: MAX_PICK - ST.picked.length }, () => h('li', { class: 'is-empty' },
      h('button', { class: 'advisor-studio__slot-btn', type: 'button', disabled: ST.busy || !offer.items.length, onclick: focusOffer },
        h('span', { class: 'advisor-studio__slot', 'aria-hidden': 'true' }, '+'), h('span', null, V.empty || 'Dodaj mebel')))));
    renderOffer();
    stConsent.hidden = consentBox.checked;
    stGo.disabled = ST.busy || !ST.picked.length;
    stGo.textContent = `${V.go || 'Wstaw do zdjęcia'}${ST.picked.length ? ` (${ST.picked.length})` : ''}`;
    stToggle.hidden = !ST.result || ST.busy;
    stToggle.textContent = ST.showOriginal ? V.showResult || 'Pokaż wizualizację' : V.showOriginal || 'Pokaż moje zdjęcie';
    stDownload.hidden = !ST.result || ST.busy;
    if (ST.result) stDownload.href = ST.result;
    paintCoach();
    paintAddButtons();
    saveState();
  }
  /** Kadr studia: zdjęcie albo wizualizacja, kropki na wizualizacji, kółka wybranych miejsc na zdjęciu klienta. */
  function paintStage() {
    const showing = ST.result && !ST.showOriginal ? ST.result : S.photo!;
    if (stImg.src !== showing) stImg.src = showing;
    stImg.alt = ST.result && !ST.showOriginal ? `Wizualizacja: ${ST.made.map(nameOf).join(', ')} we wnętrzu z Twojego zdjęcia` : 'Twoje zdjęcie pokoju';
    // kropki tylko na wizualizacji: numer jak na liście, nazwa po najechaniu, klik prowadzi do mebla
    stSpots.replaceChildren(...(ST.result && !ST.showOriginal ? ST.spots : []).map(sp => {
      const p = ST.made[sp.n - 1];
      return p ? h('li', { class: `advisor-studio__spot${sp.x > 55 ? ' is-left' : ''}`, style: `--x:${sp.x}%;--y:${sp.y}%` },
        h('a', { href: p.url, 'aria-label': `${sp.n}. ${nameOf(p)}` },
          h('span', { class: 'advisor-studio__dot', 'aria-hidden': 'true' }, String(sp.n)),
          h('span', { class: 'advisor-studio__label', 'aria-hidden': 'true' }, nameOf(p), h('small', null, 'Zobacz mebel →')))) : null;
    }).filter(Boolean) as HTMLElement[]);
    if (!(drag?.on && drag.kind === 'pin')) renderPins(); // przesuwane kółko zostaje w ręku do puszczenia
  }
  function renderPins() {
    const on = !ST.result || ST.showOriginal; // meble leżą na zdjęciu klienta, nie na gotowej wizualizacji
    const placed = on ? ST.picked.filter(p => ST.place[p.url]) : [];
    const coachAt = coachOff || ST.busy ? '' : placed.some(p => p.url === coachUrl) ? coachUrl : placed[0]?.url || '';
    stPins.hidden = !on;
    stPins.replaceChildren(...placed.map(p => {
      const at = ST.place[p.url], n = ST.picked.indexOf(p) + 1, label = `${n}. ${nameOf(p)}`;
      const grab = (e: PointerEvent) => startDrag(e, p, 'pin');
      const el = h('div', { class: 'advisor-studio__pin', style: `--x:${at.x}%;--y:${at.y}%`, 'data-pin': p.url },
        h('div', { class: 'advisor-studio__pin-body' },
          h('button', {
            class: 'advisor-studio__pin-handle', type: 'button', 'aria-label': `${label}: ${V.pinMove}`, title: `${label}: ${V.coach}`, disabled: ST.busy,
            onpointerdown: grab, onkeydown: (e: KeyboardEvent) => pinKey(e, p),
          },
            h('img', { src: p.img, alt: '', width: 120, height: 120, draggable: 'false' }),
            h('span', { class: 'advisor-studio__pin-n', 'aria-hidden': 'true' }, String(n))),
          h('span', { class: 'advisor-studio__pin-tag' },
            h('span', { class: 'advisor-studio__pin-grab', 'aria-hidden': 'true', onpointerdown: grab }, moveIcon(), h('span', null, nameOf(p))),
            h('button', { class: 'advisor-studio__pin-x', type: 'button', 'aria-label': `${V.pinRemove}: ${label}`, title: V.pinRemove, disabled: ST.busy, onclick: () => unplace(p) },
              icon('<path d="M6 6l12 12M18 6 6 18"/>'))),
          coachAt === p.url ? h('span', { class: 'advisor-studio__pin-coach', 'aria-hidden': 'true' }, V.coach) : null));
      edge(el, at);
      if (fresh?.url === p.url) el.classList.add(fresh.kind === 'new' ? 'is-new' : 'is-settling');
      return el;
    }));
    fresh = null;
  }
  /** Przy krawędziach zdjęcia etykieta i dymek zmieniają stronę, żeby nie wyszły poza kadr (progi w pikselach kadru). */
  function edge(el: HTMLElement, at: At) {
    const c = contentRect(), x = (at.x / 100) * c.width, y = (at.y / 100) * c.height;
    el.classList.toggle('is-top', c.height ? y < 78 : at.y < 22);
    el.classList.toggle('is-low', c.height ? c.height - y < 72 : at.y > 78);
    el.classList.toggle('is-left', c.width ? x < 108 && at.x <= 50 : at.x < 20);
    el.classList.toggle('is-right', c.width ? c.width - x < 108 && at.x > 50 : at.x > 80);
    // odległość środka mebla od bocznych krawędzi kadru: etykieta przy samej krawędzi dosuwa się do niej, zamiast się ucinać
    if (c.width) { el.style.setProperty('--dl', `${Math.round(x)}px`); el.style.setProperty('--dr', `${Math.round(c.width - x)}px`); }
  }
  /** Pasek pod zdjęciem: co można zrobić (przeciągnąć z listy albo przesunąć) i że to opcjonalne. */
  function paintCoach() {
    const show = !coachOff && !!ST.picked.length && !ST.busy && !(ST.result && !ST.showOriginal);
    if (show) stCoachTitle.textContent = (ST.picked.some(p => ST.place[p.url]) ? V.hintMove : V.hintDrag) || '';
    if (!coachT) stCoach.hidden = !show;
  }
  /** Pierwsze udane przesunięcie (albo „×”): podpowiedź zrobiła swoje, pasek gaśnie, dymek znika. */
  function coachDone(fade = true) {
    if (coachOff) return;
    coachOff = true;
    stPins.querySelectorAll('.advisor-studio__pin-coach').forEach(el => el.remove());
    if (!fade || reducedMotion() || stCoach.hidden) { stCoach.hidden = true; return; }
    stCoach.classList.add('is-leaving');
    coachT = window.setTimeout(() => { coachT = 0; stCoach.hidden = true; stCoach.classList.remove('is-leaving'); }, 340);
  }
  $('[data-studio-coach-close]').addEventListener('click', () => {
    coachDone(false);
    (stPins.querySelector<HTMLElement>('.advisor-studio__pin-handle') ?? stPicked.querySelector<HTMLElement>('[data-token]') ?? stGo).focus({ preventScroll: true });
  });
  const pinOf = (p: Product) => [...stPins.querySelectorAll<HTMLElement>('[data-pin]')].find(el => el.dataset.pin === p.url) ?? null;
  const tokenOf = (p: Product) => [...stPicked.querySelectorAll<HTMLElement>('[data-token]')].find(el => el.dataset.token === p.url) ?? null;

  /** Obszar samego obrazu (object-fit: contain zostawia pasy po bokach albo u góry i dołu) we współrzędnych okna. */
  function contentRect() {
    const r = stImg.getBoundingClientRect();
    const nw = stImg.naturalWidth || r.width || 1, nh = stImg.naturalHeight || r.height || 1;
    const k = Math.min(r.width / nw, r.height / nh), w = nw * k, hh = nh * k;
    return { left: r.left + (r.width - w) / 2, top: r.top + (r.height - hh) / 2, width: w, height: hh };
  }
  /** Warstwy kropek i kółek leżą dokładnie na obrazie: pozycje w % liczą się od jego krawędzi, nie od ramki. */
  function fitLayers() {
    const c = contentRect(), f = stFrame.getBoundingClientRect();
    if (!c.width || !c.height) return;
    const s = stFrame.style;
    s.setProperty('--cx', `${c.left - f.left}px`);
    s.setProperty('--cy', `${c.top - f.top}px`);
    s.setProperty('--cw', `${c.width}px`);
    s.setProperty('--ch', `${c.height}px`);
    stPins.querySelectorAll<HTMLElement>('[data-pin]').forEach(el => { const at = ST.place[el.dataset.pin!]; if (at) edge(el, at); });
  }
  stImg.addEventListener('load', fitLayers);
  if ('ResizeObserver' in window) new ResizeObserver(fitLayers).observe(stImg);

  // ----- przeciąganie: miniatura z listy na zdjęcie albo kółko po zdjęciu (mysz, dotyk, rysik) --------------------
  type Drag = { p: Product; kind: 'token' | 'pin'; id: number; x0: number; y0: number; x: number; y: number; ox: number; oy: number; on: boolean; ghost: HTMLElement | null; pin: HTMLElement | null; at: At | null };
  let drag: Drag | null = null;
  let dragEnd = { url: '', t: 0 }, scrollV = 0, scrollRaf = 0;
  function startDrag(e: PointerEvent, p: Product, kind: Drag['kind']) {
    if (drag || ST.busy || e.button !== 0 || !e.isPrimary) return;
    e.preventDefault(); // bez zaznaczania tekstu i bez przeciągania samego obrazka przez przeglądarkę
    const pin = kind === 'pin' ? (e.currentTarget as HTMLElement).closest<HTMLElement>('.advisor-studio__pin') : null;
    // mebel na zdjęciu łapany za brzeg krążka albo za etykietę nie przeskakuje środkiem pod palec
    const at0 = kind === 'pin' ? ST.place[p.url] : null, c = contentRect();
    const ox = at0 ? e.clientX - (c.left + (at0.x / 100) * c.width) : 0, oy = at0 ? e.clientY - (c.top + (at0.y / 100) * c.height) : 0;
    drag = { p, kind, id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, ox, oy, on: false, ghost: null, pin, at: null };
    addEventListener('pointermove', onDragMove, { passive: false });
    addEventListener('pointerup', onDragEnd);
    addEventListener('pointercancel', onDragEnd);
  }
  function onDragMove(e: PointerEvent) {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.on) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return; // drobny ruch przy kliknięciu to jeszcze nie przeciąganie
      d.on = true;
      if (ST.result && !ST.showOriginal) { ST.showOriginal = true; paintStage(); } // kółka stawiamy na zdjęciu klienta
      studio.classList.add('is-placing');
      document.documentElement.classList.add('is-dragging-furniture');
      if (d.kind === 'token') {
        studio.classList.add('is-from-list');
        tokenOf(d.p)?.closest('li')?.classList.add('is-lifted');
        d.ghost = document.body.appendChild(h('div', { class: 'advisor-studio__ghost', 'aria-hidden': 'true' },
          h('span', { class: 'advisor-studio__pin-handle' }, h('img', { src: d.p.img, alt: '', draggable: 'false' }))));
      } else d.pin?.classList.add('is-dragging');
    }
    e.preventDefault();
    d.x = e.clientX; d.y = e.clientY;
    moveDrag();
  }
  function moveDrag() {
    const d = drag;
    if (!d) return;
    const c = contentRect();
    const px = d.x - d.ox, py = d.y - d.oy;
    const inside = px >= c.left && px <= c.left + c.width && py >= c.top && py <= c.top + c.height;
    // mebel na zdjęciu nie wychodzi poza kadr; miniatura liczy się dopiero nad zdjęciem
    d.at = c.width && (d.kind === 'pin' || inside) ? { x: pct(((px - c.left) / c.width) * 100), y: pct(((py - c.top) / c.height) * 100) } : null;
    studio.classList.toggle('is-over', !!d.at);
    if (d.ghost) d.ghost.style.transform = `translate(${d.x}px, ${d.y}px)`;
    if (d.pin && d.at) { d.pin.style.setProperty('--x', `${d.at.x}%`); d.pin.style.setProperty('--y', `${d.at.y}%`); }
    // przy krawędzi okna strona przewija się sama: na telefonie zdjęcie i lista mebli nie mieszczą się naraz
    const edge = 72;
    scrollV = d.y < edge ? -Math.ceil((edge - d.y) / 5) : d.y > innerHeight - edge ? Math.ceil((d.y - innerHeight + edge) / 5) : 0;
    if (scrollV && !scrollRaf) scrollRaf = requestAnimationFrame(function step() {
      if (!drag?.on || !scrollV) { scrollRaf = 0; return; }
      scrollBy(0, scrollV);
      moveDrag();
      scrollRaf = requestAnimationFrame(step);
    });
  }
  function onDragEnd(e: PointerEvent) {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    drag = null;
    removeEventListener('pointermove', onDragMove);
    removeEventListener('pointerup', onDragEnd);
    removeEventListener('pointercancel', onDragEnd);
    cancelAnimationFrame(scrollRaf);
    scrollRaf = 0; scrollV = 0;
    studio.classList.remove('is-placing', 'is-over', 'is-from-list');
    document.documentElement.classList.remove('is-dragging-furniture');
    d.ghost?.remove();
    if (!d.on) return; // zwykłe kliknięcie obsługuje onclick
    dragEnd = { url: d.p.url, t: performance.now() }; // klik, który kończy to przeciąganie, nie stawia kółka drugi raz
    if (e.type === 'pointerup' && d.at && ST.picked.some(x => x.url === d.p.url)) {
      const isNew = !ST.place[d.p.url];
      ST.place[d.p.url] = d.at;
      fresh = { url: d.p.url, kind: isNew ? 'new' : 'drop' };
      if (isNew) coachUrl = d.p.url;
      else if (d.kind === 'pin') coachDone();
      say(d.p, isNew ? V.saidPlaced : V.saidMoved);
    }
    updateStudio();
  }
  /** Klik (albo Enter) na miniaturze: kółko w wolnym miejscu na środku zdjęcia, fokus na nim, dalej strzałki albo palec. */
  function placeByClick(p: Product) {
    if ((dragEnd.url === p.url && performance.now() - dragEnd.t < 400) || ST.busy) return; // klik zaraz po upuszczeniu tej miniatury to koniec przeciągania
    if (!ST.place[p.url]) {
      const taken = Object.values(ST.place);
      const spots: At[] = [{ x: 50, y: 72 }, { x: 28, y: 72 }, { x: 72, y: 72 }, { x: 50, y: 55 }, { x: 30, y: 56 }, { x: 70, y: 56 }];
      ST.place[p.url] = spots.find(s => taken.every(t => Math.hypot(t.x - s.x, t.y - s.y) > 12)) ?? spots[0];
      fresh = { url: p.url, kind: 'new' };
      coachUrl = p.url;
      say(p, V.saidPlaced);
    }
    if (ST.result) ST.showOriginal = true;
    updateStudio();
    stFrame.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    pinOf(p)?.querySelector<HTMLElement>('.advisor-studio__pin-handle')?.focus({ preventScroll: true });
  }
  function pinKey(e: KeyboardEvent, p: Product) {
    const at = ST.place[p.url];
    if (!at) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); unplace(p); return; }
    const step = e.shiftKey ? 10 : 2;
    const mv = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, number[]>)[e.key];
    if (!mv) return;
    e.preventDefault();
    const next = { x: pct(at.x + mv[0]), y: pct(at.y + mv[1]) };
    ST.place[p.url] = next;
    const el = (e.currentTarget as HTMLElement).closest<HTMLElement>('.advisor-studio__pin');
    el?.style.setProperty('--x', `${next.x}%`);
    el?.style.setProperty('--y', `${next.y}%`);
    if (el) { el.classList.remove('is-new', 'is-settling'); edge(el, next); }
    coachDone();
    say(p, V.saidMoved);
    saveState();
  }
  function unplace(p: Product) {
    say(p, V.saidRemoved);
    delete ST.place[p.url];
    updateStudio();
    tokenOf(p)?.focus({ preventScroll: true }); // fokus wraca do miniatury mebla na liście
  }
  /** Kopia zdjęcia z ponumerowanymi kółkami w wybranych miejscach (numer = kolejność mebla): obraz 2 dla modelu. */
  const guideImage = (src: string, placed: (At | null)[]) => new Promise<string | null>(ok => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d');
      if (!g || !c.width) { ok(null); return; }
      g.drawImage(img, 0, 0);
      const r = Math.max(14, Math.round(Math.min(c.width, c.height) * 0.045));
      placed.forEach((at, i) => {
        if (!at) return;
        const x = (at.x / 100) * c.width, y = (at.y / 100) * c.height;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fillStyle = '#e0263a';
        g.fill();
        g.lineWidth = Math.max(3, r * 0.18);
        g.strokeStyle = '#fff';
        g.stroke();
        g.fillStyle = '#fff';
        g.font = `bold ${Math.round(r * 1.15)}px sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(i + 1), x, y + r * 0.05);
      });
      ok(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => ok(null);
    img.src = src;
  });
  const toDataUrl = async (src: string) => {
    const res = await fetch(src);
    if (!res.ok) throw new Error('img');
    const blob = await res.blob();
    return await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = bad; r.readAsDataURL(blob); });
  };
  const aspectOf = (src: string) => new Promise<string>(ok => {
    const img = new Image();
    img.onload = () => {
      const r = img.naturalWidth / Math.max(1, img.naturalHeight);
      const opts: [string, number][] = [['1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['3:2', 1.5], ['2:3', 2 / 3], ['16:9', 16 / 9], ['9:16', 9 / 16]];
      ok(opts.reduce((a, b) => (Math.abs(b[1] - r) < Math.abs(a[1] - r) ? b : a))[0]);
    };
    img.onerror = () => ok('4:3');
    img.src = src;
  });
  const status = (text: string, kind: 'loading' | 'error' | '' = '') => {
    stStatus.hidden = !text;
    stStatus.className = `advisor-studio__status${kind ? ` is-${kind}` : ''}`;
    stStatus.replaceChildren(...(kind === 'loading' ? [h('span', { class: 'advisor-vis__spinner', 'aria-hidden': 'true' })] : []), text);
    studio.classList.toggle('is-busy', kind === 'loading');
  };

  async function generate() {
    if (ST.busy || !S.photo || !ST.picked.length) return;
    if (!consentBox.checked) { status(V.consentNeeded || 'Zaznacz zgodę.', 'error'); stConsentCheck.focus(); return; }
    const picked = [...ST.picked];
    ST.busy = true;
    ST.showOriginal = true; // w trakcie: oryginał pod przyciemnieniem
    updateStudio();
    status(V.loading || 'Wstawiam meble do Twojego zdjęcia.', 'loading');
    studio.scrollIntoView({ block: 'start', behavior: 'smooth' });
    // miejsca wskazane kółkami: pozycja przy meblu i kopia zdjęcia z ponumerowanymi kółkami (bez kółek zapytanie jak dawniej)
    const placed = picked.map(p => ST.place[p.url] ?? null);
    const marks = placed.flatMap((at, i) => (at ? [{ n: i + 1, x: at.x, y: at.y }] : []));
    try {
      const items = await Promise.all(picked.map(async (p, i) => ({
        image: await toDataUrl(p.imgBig || p.img), // packshot 1000 px: przy miniaturze 480 px model gubił detale (uchwyty, frezy), wizualizacje były gorsze
        name: nameOf(p),
        dims: p.dims || '',
        ...(placed[i] ? { place: placed[i] } : {}),
      })));
      const guide = marks.length ? await guideImage(S.photo, placed) : null;
      const res = await fetch(visUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room: S.photo, ...(guide ? { guide } : {}), items, aspect: await aspectOf(S.photo), consent: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.image !== 'string') {
        if (data.detail) console.warn('[Liveo] wizualizacja:', data.detail);
        const msg = V.errors?.[data.error] || V.errors?.default || 'Wizualizacja jest chwilowo niedostępna.';
        throw new Error(data.detail ? `${msg} (${data.detail})` : msg);
      }
      // kropki od razu tam, gdzie klient postawił kółka; po chwili poprawia je model, który widzi gotowy obraz
      Object.assign(ST, { result: data.image, spots: marks, made: picked, showOriginal: false });
      status('');
      track('wizualizacja_ai', { mebli: picked.length });
      void loadSpots(data.image, picked, marks); // kropki po chwili, obraz już widać
    } catch (err) {
      ST.showOriginal = !ST.result;
      status((err as Error).message || 'Wizualizacja jest chwilowo niedostępna.', 'error');
    } finally {
      ST.busy = false;
      updateStudio();
    }
  }
  async function loadSpots(image: string, picked: Product[], marks: { n: number; x: number; y: number }[] = []) {
    try {
      const res = await fetch(`${visUrl}/kropki`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image, names: picked.map(nameOf), consent: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (ST.result !== image || !Array.isArray(data.spots)) return; // w międzyczasie nowa wizualizacja
      // mebel, którego model nie odnalazł na obrazie, zostaje z kropką w miejscu kółka
      ST.spots = [...data.spots, ...marks.filter(m => !data.spots.some((s: { n: number }) => s.n === m.n))];
      updateStudio();
    } catch { /* bez kropek obraz dalej jest użyteczny */ }
  }
  stGo.addEventListener('click', () => void generate());
  stConsentCheck.addEventListener('change', () => {
    consentBox.checked = stConsentCheck.checked; // ta sama zgoda co w polu zdjęcia
    if (stConsentCheck.checked && !stStatus.classList.contains('is-loading')) status('');
    updateStudio();
  });
  stToggle.addEventListener('click', () => { ST.showOriginal = !ST.showOriginal; updateStudio(); });
  // komplety rysują się od nowa przy każdej zmianie filtrów: odśwież studio i przyciski „+”
  new MutationObserver(() => updateStudio()).observe(results, { childList: true });

  /** Kółko koloru mebli; kolor dwóch płyt („Biały mat / dąb naturalny”) jako dwie połówki. */
  function finishChip(color: { label: string } | null) {
    if (!color) return null;
    const hex = color.label.split('/').map(s => boot.finishHex[s.trim().toLocaleLowerCase('pl')]).filter(Boolean);
    const [a = '#d6cfc5', b = a] = hex;
    return h('span', { class: 'advisor-finish' }, h('i', { style: `--c:${a};--c2:${b}` }), color.label);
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
    const main = sets.find(s => s.collection === S.main) ?? sets[0];
    S.main = main.collection;
    const alts = sets.filter(s => s !== main);
    const why = explainSet(main, p, !!S.analysis);
    const href = collectionsCache[main.collection];
    offer = { title: (V.offerTitle || 'Dodaj z kompletu {collection}').replace('{collection}', main.collection), items: main.items };

    const mainEl = h('article', { class: 'advisor-set', 'aria-labelledby': 'komplet-tytul' },
      h('header', { class: 'advisor-set__head' },
        h('div', null,
          h('h3', { class: 'advisor-set__title', id: 'komplet-tytul', tabindex: '-1' }, `Kolekcja ${main.collection}`),
          h('p', { class: 'advisor-set__why' }, why || `Meble z jednej kolekcji ${forWhom}.`)),
        h('div', { class: 'advisor-match' },
          S.analysis?.palette && h('span', { class: 'advisor-match__room' }, h('span', { class: 'advisor-palette advisor-palette--small', 'aria-hidden': 'true' }), 'Twój pokój'),
          S.analysis?.palette && h('span', { class: 'advisor-match__sep', 'aria-hidden': 'true' }),
          finishChip(main.color))),
      h('ul', { class: 'product-grid advisor-grid' }, main.items.map(card)),
      h('footer', { class: 'advisor-set__foot' },
        h('div', { class: 'advisor-set__actions' },
          href && h('a', { class: 'btn btn--secondary', href }, `Cała kolekcja ${main.collection}`),
          h('button', { class: 'btn btn--primary', type: 'button', onclick: () => { S.reached = 3; go(3); } }, `Gdzie kupić ${main.collection}`))));
    const pal = mainEl.querySelector<HTMLElement>('.advisor-match .advisor-palette');
    if (pal) renderPalette(pal, S.analysis.palette);

    const shown = alts.slice(0, S.alts);
    const altsEl = shown.length ? h('section', { class: 'advisor-alts', 'aria-labelledby': 'inne-tytul' },
      h('h3', { class: 'advisor-alts__title', id: 'inne-tytul' }, `Też pasują ${forWhom}`),
      h('ul', { class: 'advisor-alts__list' }, shown.map(s => h('li', { class: 'advisor-alt' },
        h('div', { class: 'advisor-alt__thumbs', 'aria-hidden': 'true' }, s.items.slice(0, 4).map(it => h('img', { src: it.img, alt: '', loading: 'lazy', width: 160, height: 160 }))),
        h('div', { class: 'advisor-alt__body' },
          h('p', { class: 'advisor-alt__name' }, `Kolekcja ${s.collection}`),
          h('p', { class: 'advisor-alt__meta' }, finishChip(s.color), h('span', null, pieces(s.items.length)))),
        h('button', { class: 'btn btn--secondary', type: 'button', onclick: () => pickSet(s.collection) }, 'Pokaż ten komplet')))),
      alts.length > shown.length && h('button', { class: 'link-button advisor-alts__more', type: 'button', onclick: () => { S.alts += 2; renderResults(); } },
        `Pokaż kolejne kolekcje (${alts.length - shown.length})`)) : null;

    results.replaceChildren(mainEl, altsEl ?? '');
    renderChosen(main);
  }

  function pickSet(collection: string) {
    S.main = collection;
    renderResults().then(() => {
      const t = results.querySelector<HTMLElement>('#komplet-tytul');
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
    try { await catalog(); } catch { /* renderResults pokaże komunikat */ }
    if (boot.chatUrl) {
      const ai = await askAI(text);
      if (ai) {
        reply(ai.reply, true);
        return applyAction(ai.action);
      }
    }
    applyLocal(text);
  }

  async function askAI(text: string): Promise<{ reply: string; action: any } | null> {
    S.ai.push({ role: 'user', content: text.slice(0, 1000) });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    askForm.setAttribute('aria-busy', 'true');
    try {
      const main = S.main ? `${S.main}` : null;
      const res = await fetch(boot.chatUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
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
      askForm.removeAttribute('aria-busy');
    }
  }

  function applyAction(a: any) {
    // Bez cen w katalogu model też nie zawęża po cenie (inaczej tytuł „Komody do 1000 zł” sugerowałby cenę).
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

  const NO_PRICE = 'Ceny podaje salon partnerski, więc doradca nie dobiera mebli po cenie.';
  function applyLocal(text: string) {
    const q = parseQuery(text, { prices: hasPrices(productsCache) });
    if (q.nofurn) return reply(q.nofurn === 'lazienka' ? 'W ofercie Liveo nie ma mebli łazienkowych.' : 'Do garażu nasze meble raczej się nie sprawdzą.');
    if (q.outdoor && !q.room) return reply('Liveo tworzy meble do wnętrz i nie ma w ofercie mebli ogrodowych ani balkonowych.');
    if (q.info) return reply('W sprawach zamówień, dostawy, montażu i gwarancji pomoże obsługa klienta Liveo.', false, { label: 'Kontakt z Liveo', href: '/kontakt/' });

    const done: string[] = [];
    if (q.room && boot.rooms[q.room] && availableRoom(q.room, productsCache)) {
      if (q.room !== S.room) { Object.assign(S, { room: q.room, type: '', main: null }); S.skip.clear(); }
      done.push(boot.rooms[q.room].name.toLocaleLowerCase('pl'));
    }
    if (q.type && TYPES[q.type]) {
      if (!S.room || !ROOMS[S.room].types.includes(q.type)) {
        const other = Object.keys(boot.rooms).find(k => ROOMS[k]?.types.includes(q.type) && availableRoom(k, productsCache));
        if (other) { S.room = other; done.push(boot.rooms[other].name.toLocaleLowerCase('pl')); }
      }
      if (S.room && ROOMS[S.room].types.includes(q.type)) { S.type = q.type; done.push(TYPES[q.type][1].toLocaleLowerCase('pl')); }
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
      h('p', { class: 'advisor-chosen__meta' }, finishChip(set.color), h('span', null, pieces(set.items.length))),
      h('div', { class: 'advisor-chosen__thumbs', 'aria-hidden': 'true' }, set.items.slice(0, 6).map(it => h('img', { src: it.img, alt: '', loading: 'lazy', width: 160, height: 160 }))),
      h('button', { class: 'link-button', type: 'button', 'data-go': '2' }, 'Wróć do kompletów'));
    const select = root.querySelector<HTMLSelectElement>('#doradca-sklepy [data-sf-collection]');
    const slug = slugOf(set.collection);
    if (select && [...select.options].some(o => o.value === slug)) select.value = slug;
  }

  // ----- pamięć stanu w karcie (sessionStorage, tylko ta przeglądarka; znika po zamknięciu karty) -------------
  let saved = '';
  const shrink = (src: string) => new Promise<string>(ok => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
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
    try {
      if (!S.photo && !S.room) { sessionStorage.removeItem(STATE_KEY); return; }
      if (ST.result && resultSmall?.from !== ST.result) {
        const from = ST.result;
        void shrink(from).then(to => { resultSmall = { from, to }; saveState(); });
      }
      const state = {
        v: 1, step: S.step, reached: S.reached, photo: S.photo, analysis: S.analysis, room: S.room, tone: S.tone, type: S.type, main: S.main,
        consent: consentBox.checked,
        studio: { picked: ST.picked, place: ST.place, made: ST.made, spots: ST.spots, result: resultSmall?.from === ST.result ? resultSmall.to : null },
      };
      const json = JSON.stringify(state);
      if (json !== saved) { sessionStorage.setItem(STATE_KEY, json); saved = json; }
    } catch { /* brak miejsca albo tryb prywatny: bez pamięci stanu */ }
  }
  let restoring = false;
  async function restoreState(): Promise<boolean> {
    let st: any = null;
    try { st = JSON.parse(sessionStorage.getItem(STATE_KEY) || 'null'); } catch { /* */ }
    if (st?.v !== 1 || (!st.photo && !st.room)) return false;
    restoring = true;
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
    if (S.photo && Array.isArray(t.picked)) {
      const picked: Product[] = t.picked.slice(0, MAX_PICK);
      const place: Record<string, At> = {};
      for (const p of picked) { const at = cleanAt(t.place?.[p?.url]); if (at) place[p.url] = at; }
      Object.assign(ST, {
        forPhoto: S.photo, picked, place, made: Array.isArray(t.made) ? t.made : [],
        spots: Array.isArray(t.spots) ? t.spots : [], result: typeof t.result === 'string' && t.result.startsWith('data:image/') ? t.result : null, showOriginal: false,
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
    $('[data-pick-meta]').textContent = [want.color?.label, want.dims].filter(Boolean).join(' · ');
  }
  const dropWantParam = () => {
    const u = new URL(location.href);
    if (!u.searchParams.has('mebel')) return;
    u.searchParams.delete('mebel');
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  };
  $('[data-pick-remove]').addEventListener('click', () => { want = null; paintWant(); dropWantParam(); });

  /** Zdjęcie już jest: pokój z analizy albo z mebla, komplet z jego kolekcji jako pierwszy, mebel w studiu. */
  async function openStudioWithWant({ focus = true } = {}): Promise<boolean> {
    if (!want || !S.photo || !visUrl) return false;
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
    // studio zna już to zdjęcie (np. po powrocie do doradcy z kolejnym meblem): mebel dochodzi na koniec listy,
    // żeby numery wcześniejszych mebli zgadzały się z kropkami na gotowej wizualizacji; przy komplecie trzech ustępuje ostatni
    if (ST.forPhoto === S.photo && !ST.picked.some(x => x.url === want!.url)) {
      if (ST.picked.length >= MAX_PICK) { const out = ST.picked.pop(); if (out) delete ST.place[out.url]; }
      ST.picked.push(want);
    }
    updateStudio();
    dropWantParam(); // mebel jest w studiu i w pamięci karty: odświeżenie strony nie dokłada go drugi raz
    studio.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    return true;
  }

  async function startWithWant(id: string) {
    paintWant(true); // od razu układ „wybrany mebel”, bez mignięcia przykładowego wnętrza
    const restored = await restoreState(); // zdjęcie pokoju z tej karty przeglądarki, jeśli już było
    try {
      const data = await catalog();
      want = data.products.find(p => p.id === id) ?? null;
    } catch { want = null; }
    paintWant();
    if (!want) { dropWantParam(); return; }
    track('doradca_mebel_z_karty', { mebel: nameOf(want) });
    if (await openStudioWithWant({ focus: false })) return;
    if (restored || S.step !== 0) go(0, { focus: false }); // brak zdjęcia pokoju: zaczynamy od jego dodania
  }

  // ----- od nowa --------------------------------------------------------------------
  $$('[data-restart]').forEach(b => b.addEventListener('click', () => {
    Object.assign(S, { reached: 0, photo: null, analysis: null, room: null, tone: 0, maxPrice: null, cheaper: false, type: '', main: null, alts: 2 });
    S.skip.clear();
    results.replaceChildren();
    askReply.hidden = true;
    renderSeen();
    history.replaceState(null, '', location.pathname + location.hash);
    want = null;
    paintWant();
    Object.assign(ST, { picked: [], place: {}, made: [], spots: [], result: null, forPhoto: '' });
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
