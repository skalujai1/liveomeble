// Asystent wnętrz Liveo – mały czat do osadzenia na stronie sklepu.
// To szybki podgląd: klient dodaje zdjęcie albo wybiera pokój i dostaje jeden komplet.
// Pełny doradca (porównanie kolekcji, filtry) jest na osobnej podstronie (CFG.advisorUrl);
// przycisk „Otwórz pełnego doradcę” przenosi tam zdjęcie i wynik (sessionStorage „lv-advisor”).
//
// Osadzenie (jedna linia przed </body>):
//   <script type="module" src="/liveo-assistant/widget/liveo-assistant.js"></script>
//
// Opcjonalna konfiguracja (przed skryptem):
//   <script>window.LiveoAssistantConfig = { chatUrl: 'https://liveo-doradca.<konto>.workers.dev/chat', advisorUrl: '/doradca-wnetrz/' }</script>
//
// chatUrl – adres Workera z modelem językowym (../worker). Pusty = tryb lokalny: proste polecenia
// rozumiane bez AI. Gdy Worker nie odpowie, widżet też wraca do trybu lokalnego.

import { VisionEngine, loadImage } from './engine.js';
import {
  ROOMS, TYPES, NEUTRAL, prefsFromAnalysis, recommendSets, recommendByType, explainSet, formatPrice,
  parseQuery, catalogSummary, hasPrices, discountPercent,
} from './recommender.js';

const HERE = new URL('./', import.meta.url);
const CFG = {
  catalogUrl: new URL('../data/catalog.json', HERE).href,
  embeddingsUrl: new URL('../data/text-embeddings.json', HERE).href,
  cssUrl: new URL('liveo-assistant.css', HERE).href,
  logoUrl: 'https://liveomeble.pl/img/liveo_logo.svg',
  heroUrl: '',          // zdjęcie wnętrza w powitaniu (pobierane dopiero przy pierwszym otwarciu); puste = bez zdjęcia
  contactUrl: 'https://liveomeble.pl/kontakt',
  storesUrl: '/gdzie-kupic/',
  promoUrl: '/promocje/',
  advisorUrl: '',       // podstrona pełnego doradcy; pusty = bez przycisku przejścia
  chatUrl: '',          // Worker z modelem językowym; pusty = tylko tryb lokalny
  chatTimeout: 30000,
  demoSamples: true,    // przykładowe zdjęcia do testów (prototyp)
  ...(window.LiveoAssistantConfig || {}),
};

/** Klucz sessionStorage, przez który czat przekazuje zdjęcie i wynik podstronie doradcy (src/scripts/advisor.ts). */
const HANDOFF_KEY = 'lv-advisor';
/** Klucz sessionStorage z rozmową: przetrwa wejście w kartę mebla i powrót (tekst, pokój, warunki; bez zdjęcia). */
const CHAT_KEY = 'lv-czat';

const unsplash = id => `https://images.unsplash.com/${id}?w=900&q=75&fm=jpg`;
const SAMPLES = [
  { label: 'Salon', url: unsplash('photo-1583847268964-b28dc8f51f92') },
  { label: 'Sypialnia', url: unsplash('photo-1522771739844-6a9f6d5f14af') },
  { label: 'Loft', url: unsplash('photo-1507149833265-60c372daea22') },
  { label: 'Kuchnia', url: unsplash('photo-1556911220-bff31c812dba') },
  { label: 'Podjazd', url: unsplash('photo-1692133188474-8c5591e6a6a8') },
  { label: 'Łazienka', url: unsplash('photo-1584622650111-993a426fbf0a') },
];

// ---------------------------------------------------------------------------
// Ikony (Lucide, licencja ISC)
// ---------------------------------------------------------------------------
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const I = {
  camera: svg('<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3.2"/>'),
  image: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>'),
  imagePlus: svg('<path d="M16 5h6M19 2v6"/><path d="M21 11.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7.5"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/><circle cx="9" cy="9" r="2"/>'),
  send: svg('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  close: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  restart: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
  expand: svg('<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>'),
  sofa: svg('<path d="M20 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v3"/><path d="M2 16a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v1.5a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5V11a2 2 0 0 0-4 0z"/><path d="M4 18v2M20 18v2"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>'),
  left: svg('<path d="m15 18-6-6 6-6"/>'),
  right: svg('<path d="m9 18 6-6-6-6"/>'),
  arrow: svg('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  lock: svg('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
};

// ---------------------------------------------------------------------------
// Pomocnicze
// ---------------------------------------------------------------------------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Minimalny markdown: **pogrubienie**, akapity. */
const md = text => text.split(/\n+/).map(p => `<p>${esc(p).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')}</p>`).join('');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cap = s => s[0].toUpperCase() + s.slice(1);
const isTouch = matchMedia('(pointer: coarse)').matches;
const FULL = matchMedia('(max-width: 520px)'); // okno na cały ekran, jak w liveo-assistant.css
// "jasne, ciepłe" → "jasnych, ciepłych"
const locative = words => words.map(w => w.replace(/e$/, 'ych')).join(', ');

const PLACES = {
  podjazd: 'podjazd', budynek: 'budynek z zewnątrz', ogrod: 'ogród albo taras',
  samochod: 'samochód lub ulicę', krajobraz: 'krajobraz',
};
const OBJECTS = {
  osoba: 'Widzę na zdjęciu osobę, ale nie widzę wnętrza.',
  zwierze: 'Na tym zdjęciu jest zwierzę, ale nie widzę wnętrza.',
  jedzenie: 'To zdjęcie jedzenia, a nie pomieszczenia.',
  dokument: 'To wygląda na dokument, rysunek albo zrzut ekranu. Do takiego zdjęcia nie dobiorę mebli.',
};

// ---------------------------------------------------------------------------
// Widżet
// ---------------------------------------------------------------------------
class LiveoAssistant {
  constructor() {
    this.products = [];
    this.collections = {};
    this.analysis = null;   // wynik analizy ostatniego zdjęcia
    this.photoUrl = null;   // to zdjęcie jako JPEG (data URL) – do przekazania podstronie
    this.room = null;
    this.prefs = { ...NEUTRAL };
    this.opts = {};         // { budget, maxPrice }
    this.shown = new Set(); // pokazane kolekcje
    this.busy = false;
    this.history = [];      // tekst rozmowy dla modelu językowego (bez zdjęć)
    this.engine = new VisionEngine({
      embeddingsUrl: CFG.embeddingsUrl,
      onProgress: p => this.setStatus(p < 1 ? `Przygotowuję analizę zdjęć… ${Math.round(p * 100)}%` : null),
    });
  }

  // ----- montaż ---------------------------------------------------------------
  mount() {
    // Kroje deklaruje strona (@font-face w <head>); widżet nie pobiera fontów z zewnętrznych serwerów.
    this.host = h('div', { id: 'liveo-assistant', style: 'visibility:hidden' });
    const root = this.host.attachShadow({ mode: 'open' });
    const css = h('link', { rel: 'stylesheet', href: CFG.cssUrl });
    // strona może otworzyć okno dopiero ze stylami: ukryte nie przyjmie fokusu
    css.addEventListener('load', () => {
      this.host.style.removeProperty('visibility');
      window.LiveoAssistant = { open: opener => this.open(opener), close: () => this.close(), instance: this };
    });
    // zerwane połączenie: jedna ponowna próba, bo bez stylów okna nie da się pokazać
    css.addEventListener('error', () => setTimeout(() => { css.href = `${CFG.cssUrl}?r=1`; }, 1500), { once: true });
    root.append(css, this.buildPanel(), this.buildLauncher());
    this.root = root;
    document.body.append(this.host);

    document.addEventListener('keydown', e => { if (e.key === 'Escape' && this.isOpen) this.close(); });
    document.addEventListener('paste', e => this.isOpen && this.onPaste(e));
    FULL.addEventListener('change', () => this.isOpen && this.syncFull());
    // „Wstecz” na telefonie zamyka okno, a nie stronę; „Dalej” otwiera je z powrotem
    addEventListener('popstate', () => {
      if (history.state?.lvChat) this.open();
      else if (this.isOpen && this.inHistory) this.close();
    });
  }

  buildLauncher() {
    this.launcher = h('button', {
      class: 'launcher', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'lv-panel', 'aria-haspopup': 'dialog',
      html: `${I.sofa}<span>Doradca wnętrz</span>`, onclick: () => this.open(),
    });
    return this.launcher;
  }

  buildPanel() {
    this.status = h('p', { class: 'status' });
    this.messages = h('div', { class: 'messages', role: 'log', 'aria-live': 'polite', 'aria-label': 'Rozmowa' });
    this.fileInput = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: e => this.onFiles(e.target.files) });
    this.cameraInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: e => this.onFiles(e.target.files) });
    this.input = h('input', {
      type: 'text', placeholder: 'Napisz, czego szukasz…', 'aria-label': 'Wiadomość', enterkeyhint: 'send', autocomplete: 'off',
      oninput: () => { this.sendBtn.disabled = !this.input.value.trim(); },
    });
    this.sendBtn = h('button', { class: 'send', type: 'submit', 'aria-label': 'Wyślij', disabled: true, html: I.send });
    this.dropzone = h('div', { class: 'dropzone', html: `<div>${I.imagePlus}<b>Upuść zdjęcie tutaj</b><span>dobiorę do niego meble</span></div>` });

    this.panel = h('section', { class: 'panel', id: 'lv-panel', role: 'dialog', 'aria-label': 'Doradca wnętrz Liveo', tabindex: '-1' },
      h('header', { class: 'head' },
        h('img', { class: 'logo', src: CFG.logoUrl, alt: 'Liveo Meble' }),
        h('div', { class: 'titles' }, h('h2', null, 'Doradca wnętrz'), this.status),
        CFG.advisorUrl && h('a', { class: 'icon-btn', href: CFG.advisorUrl, 'aria-label': 'Otwórz pełnego doradcę', title: 'Pełny doradca', html: I.expand,
                                    onclick: e => { e.preventDefault(); this.handoff(); } }),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Zacznij od nowa', title: 'Zacznij od nowa', html: I.restart, onclick: () => this.restart() }),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Zamknij', title: 'Zamknij', html: I.close, onclick: () => this.close() })),
      this.messages,
      h('div', { class: 'composer' },
        h('form', { onsubmit: e => { e.preventDefault(); this.onText(); } },
          h('button', { class: 'attach', type: 'button', 'aria-label': 'Dodaj zdjęcie', title: 'Dodaj zdjęcie', html: I.imagePlus,
                        onclick: () => this.fileInput.click() }),
          this.input, this.sendBtn),
        h('p', { class: 'fineprint' }, CFG.chatUrl
          ? 'AI może się mylić · zdjęcia zostają na Twoim urządzeniu'
          : 'Wersja testowa · zdjęcia zostają na Twoim urządzeniu')),
      this.fileInput, this.cameraInput, this.dropzone);

    // przeciągnij i upuść
    let depth = 0;
    const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
    this.panel.addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; this.dropzone.classList.add('show'); } });
    this.panel.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; this.dropzone.classList.remove('show'); } });
    this.panel.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
    this.panel.addEventListener('drop', e => {
      e.preventDefault(); depth = 0; this.dropzone.classList.remove('show');
      this.onFiles(e.dataTransfer.files);
    });
    return this.panel;
  }

  // ----- otwieranie -----------------------------------------------------------
  get isOpen() { return this.panel.classList.contains('open'); }

  /** @param {Element} [opener] kliknięty przycisk strony: po zamknięciu fokus wraca na niego */
  open(opener = document.activeElement) {
    if (!this.isOpen) this.opener = opener;
    this.panel.classList.add('open');
    this.host.setAttribute('data-open', ''); // strona nie chowa otwartego okna razem z przyciskiem (editorial.css .at-hero)
    this.launcher.setAttribute('aria-expanded', 'true');
    this.syncFull();
    if (!this.started) {
      this.started = true;
      const saved = this.saved();
      if (saved) this.restore(saved); else this.greet();
    }
    // na dotyku fokus dostaje okno, nie pole: klawiatura ekranowa nie wyskakuje
    if (isTouch) this.panel.focus({ preventScroll: true });
    else setTimeout(() => this.input.focus({ preventScroll: true }), 300);
  }

  close() {
    this.panel.classList.remove('open');
    this.host.removeAttribute('data-open');
    this.launcher.setAttribute('aria-expanded', 'false');
    this.syncFull();
    const o = this.opener;
    (o?.isConnected && o !== document.body && o !== this.host ? o : this.launcher).focus({ preventScroll: true });
    if (history.state?.lvChat) history.back();
  }

  /** Okno na cały ekran: strona pod nim się nie przewija i nie łapie fokusu, a „Wstecz” ma co zamknąć. */
  syncFull() {
    const full = this.isOpen && FULL.matches;
    document.documentElement.style.overflow = full ? 'hidden' : '';
    for (const el of document.body.children) if (el !== this.host) el.inert = full;
    if (full) this.panel.setAttribute('aria-modal', 'true'); else this.panel.removeAttribute('aria-modal');
    if (full && !history.state?.lvChat) history.pushState({ ...history.state, lvChat: true }, '');
    this.inHistory = this.isOpen && !!history.state?.lvChat;
  }

  restart() {
    if (this.busy) return;
    this.messages.replaceChildren();
    Object.assign(this, { analysis: null, photoUrl: null, room: null, prefs: { ...NEUTRAL }, opts: {}, shown: new Set(), busy: false, history: [], current: null });
    try { sessionStorage.removeItem(CHAT_KEY); } catch { /* pamięć zablokowana */ }
    this.greet();
  }

  /** Katalog pobieramy raz; po błędzie następne pytanie próbuje od nowa. */
  loadCatalog() {
    return this.catalogReady ??= fetch(CFG.catalogUrl)
      .then(res => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json(); })
      .then(data => { this.products = data.products; this.collections = data.collections || {}; })
      .catch(err => { this.catalogReady = null; throw err; });
  }

  /** false = mebli nie ma skąd wziąć: klient dostaje komunikat i kafle, którymi spróbuje jeszcze raz. */
  async hasCatalog() {
    try { await this.loadCatalog(); return true; } catch (err) { console.warn('[Liveo]', err); }
    await this.say('Nie udało się wczytać mebli. Sprawdź połączenie z internetem i spróbuj ponownie.');
    this.chips(this.roomChips(undefined, [this.photoChip(false)]));
    return false;
  }

  // ----- rozmowa po przejściu na inną stronę ------------------------------------------
  save() {
    const { history, room, prefs, opts, shown } = this;
    try { sessionStorage.setItem(CHAT_KEY, JSON.stringify({ history, room, prefs, opts, shown: [...shown] })); } catch { /* pamięć pełna albo zablokowana: rozmowa działa dalej */ }
  }

  saved() {
    try { const s = JSON.parse(sessionStorage.getItem(CHAT_KEY)); return s?.history?.length ? s : null; } catch { return null; }
  }

  /** Odtwarza teksty rozmowy, a pod właściwą wiadomością ostatnio pokazane meble. */
  async restore(saved) {
    this.busy = true; // do wczytania katalogu nowe pytanie wskoczyłoby przed starą rozmowę
    const ok = await this.loadCatalog().then(() => true, () => false);
    this.busy = false;
    Object.assign(this, saved, { shown: new Set(saved.shown) });
    const last = saved.history.at(-1), withItems = saved.history.filter(m => m.show).at(-1);
    let el;
    for (const m of saved.history) {
      el = this.add(h('div', { class: `msg ${m.role === 'user' ? 'user' : 'bot'}`, html: md(m.content) }), { scroll: false });
      if (!ok || m !== withItems) continue;
      const { type, collection } = m.show;
      if (type) this.typeResult(type, this.itemsOf(type));
      else {
        const set = recommendSets(this.products, this.room, this.prefs, this.opts).find(s => s.collection === collection);
        if (set) this.setResult(this.current = set, false);
      }
    }
    if (last !== withItems || !this.messages.querySelector('.chips')) this.runAction(null);
    this.scrollTo(el);
  }

  setStatus(text) {
    this.status.textContent = text || '';
  }

  // ----- przejście na podstronę ----------------------------------------------------
  /** Zapisuje zdjęcie, analizę i ostatni komplet, a potem otwiera pełnego doradcę. */
  handoff() {
    const state = { v: 1, room: this.room, collection: this.current?.collection || null, analysis: this.analysis, opts: this.opts };
    const save = withPhoto => {
      try { sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ ...state, photo: withPhoto ? this.photoUrl : null })); return true; } catch { return false; }
    };
    if (!save(true)) save(false); // za duże zdjęcie albo tryb prywatny – przekazujemy chociaż wynik
    const url = new URL(CFG.advisorUrl, location.href);
    if (this.room) url.searchParams.set('pokoj', this.room);
    location.href = url.href;
  }

  // ----- wiadomości -----------------------------------------------------------
  add(el, { scroll = true } = {}) {
    this.messages.append(el);
    if (scroll) this.scrollTo(el);
    return el;
  }

  /** Przewija tak, żeby początek nowej wiadomości był widoczny. */
  scrollTo(el) {
    const box = this.messages;
    box.scrollTop = Math.min(el.offsetTop - 12, box.scrollHeight - box.clientHeight);
  }

  bot(html, extra) {
    return this.add(h('div', { class: 'msg bot' }, h('div', { html }), extra));
  }

  /** `show` = meble pod tą wiadomością ({ type } albo { collection }), do odtworzenia rozmowy. */
  async say(text, extra, show) {
    const typing = this.add(h('div', { class: 'msg bot typing', 'aria-label': 'Doradca pisze' }, h('i'), h('i'), h('i')));
    await sleep(Math.min(900, 280 + text.length * 4));
    typing.remove();
    this.remember('assistant', text, show);
    return this.bot(md(text), extra);
  }

  user(text) {
    this.remember('user', text);
    this.add(h('div', { class: 'msg user' }, text));
  }

  remember(role, content, show) {
    this.history.push({ role, content: String(content).slice(0, 1000), show });
    if (this.history.length > 16) this.history.splice(0, this.history.length - 16);
    this.save();
  }

  userPhoto(src) {
    this.add(h('div', { class: 'msg user photo' }, h('img', { src, alt: 'Twoje zdjęcie' })));
  }

  clearChips() { this.messages.querySelectorAll('.chips').forEach(c => c.remove()); }

  /** Szybkie odpowiedzi pod ostatnią wiadomością. `grid` = kafle w dwóch kolumnach (pomieszczenia). */
  chips(items, label, { grid = false } = {}) {
    this.clearChips();
    const box = h('div', { class: 'chips' + (grid ? ' grid' : '') }, label && h('p', { class: 'chips-label' }, label));
    for (const c of items.filter(Boolean)) {
      const el = c.href
        ? h('a', { class: 'chip', href: c.href, target: '_blank', rel: 'noopener' }, c.label)
        : h('button', { class: 'chip' + (c.primary ? ' primary' : ''), type: 'button', onclick: () => {
            if (this.busy) return;
            if (!c.keep) box.remove(); // "Dodaj zdjęcie" zostaje – klient może zamknąć wybór pliku
            if (c.echo !== false) this.user(c.echo || c.label);
            c.run();
          } }, c.icon && h('span', { html: c.icon, style: 'display:contents' }), c.label);
      box.append(el);
    }
    this.add(box, { scroll: false });
    // przyciski w widoku, ale początek ostatniej odpowiedzi nie ucieka za górną krawędź
    const m = this.messages, bots = m.querySelectorAll('.msg.bot'), last = bots[bots.length - 1];
    m.scrollTop = Math.max(m.scrollTop, Math.min(m.scrollHeight - m.clientHeight, last ? last.offsetTop - 12 : Infinity));
    return box;
  }

  /** Pomieszczenia, do których katalog ma meble (przed wczytaniem katalogu – wszystkie). */
  availableRooms() {
    if (!this.products.length) return Object.keys(ROOMS);
    return Object.keys(ROOMS).filter(k => this.products.some(p => (p.rooms?.length ? p.rooms.includes(k) : ROOMS[k].types.includes(p.type))));
  }

  roomChips(keys = Object.keys(ROOMS), extra = []) {
    const available = this.availableRooms();
    const order = [...new Set([...keys, ...Object.keys(ROOMS)])].filter(k => available.includes(k));
    return [...extra, ...order.map(k => ({ label: ROOMS[k].label, run: () => this.showRoom(k) }))];
  }

  photoChip(primary = true) {
    return { label: 'Dodaj zdjęcie', icon: I.camera, primary, echo: false, keep: true, run: () => this.pickPhoto() };
  }

  pickPhoto() { (isTouch ? this.cameraInput : this.fileInput).click(); }

  // ----- powitanie ------------------------------------------------------------
  greet() {
    this.add(this.buildUpload(), { scroll: false });
    // pokoje z katalogu – po jego wczytaniu (bez czekania, gdy katalog się nie wczyta)
    const showRooms = () => this.chips(this.roomChips(), 'Nie masz zdjęcia? Wybierz pomieszczenie');
    this.loadCatalog().then(showRooms, showRooms);
  }

  buildUpload() {
    const card = h('div', { class: 'upload' },
      CFG.heroUrl && h('img', { class: 'upload-photo', src: CFG.heroUrl, alt: '', decoding: 'async', onerror: e => e.target.remove() }),
      h('p', { class: 'upload-title' }, 'Pokaż mi swój pokój'),
      h('p', { class: 'upload-lead' }, 'Dobiorę komplet mebli z jednej kolekcji w kolorach Twojego wnętrza.'),
      h('div', { class: 'actions' },
        isTouch && h('button', { class: 'btn', type: 'button', html: `${I.camera}<span>Zrób zdjęcie</span>`, onclick: () => this.cameraInput.click() }),
        h('button', { class: 'btn' + (isTouch ? ' ghost' : ''), type: 'button', html: isTouch ? '<span>Z galerii</span>' : `${I.camera}<span>Dodaj zdjęcie</span>`,
                      onclick: () => this.fileInput.click() })),
      CFG.demoSamples && h('div', { class: 'samples' },
        h('span', null, 'Albo sprawdź, jak to działa, na przykładzie:'),
        h('div', { class: 'row' }, SAMPLES.map(s => h('button', { class: 'sample', type: 'button', 'aria-label': `Przykład: ${s.label}`,
          onclick: () => this.analyzePhoto(s.url) }, h('img', { src: s.url.replace('w=900', 'w=300'), alt: '', loading: 'lazy' }), h('span', null, s.label))))));
    return h('div', { class: 'msg wide' }, card);
  }

  // ----- zdjęcia --------------------------------------------------------------
  onFiles(files) {
    const list = [...(files || [])];
    this.fileInput.value = this.cameraInput.value = '';
    if (!list.length) return;
    const img = list.find(f => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
    if (!img) {
      this.say('To chyba nie jest zdjęcie. Wyślij plik JPG, PNG albo WEBP.');
      return;
    }
    this.analyzePhoto(img);
  }

  onPaste(e) {
    const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
    if (file) { e.preventDefault(); this.analyzePhoto(file); }
  }

  progress(labels) {
    const items = labels.map(l => h('li', null, h('span', { class: 'ic' }), h('span', null, l)));
    const el = this.add(h('div', { class: 'msg bot' }, h('ul', { class: 'steps', 'aria-label': 'Analiza zdjęcia' }, items)));
    const step = i => items.forEach((li, j) => {
      li.classList.toggle('done', j < i);
      li.classList.toggle('active', j === i);
      li.querySelector('.ic').innerHTML = j < i ? I.check : '';
    });
    const note = (i, text) => {
      let n = items[i].querySelector('.pct');
      if (!n) items[i].append((n = h('span', { class: 'pct' })));
      n.textContent = text ? ` · ${text}` : '';
    };
    return { el, step, note };
  }

  async analyzePhoto(source) {
    if (this.busy) return;
    this.busy = true;
    this.clearChips();
    try {
      let canvas;
      try {
        canvas = await loadImage(source, 1024);
      } catch {
        await this.say('Nie udało mi się otworzyć tego zdjęcia. Jeśli to plik HEIC z iPhone’a, wyślij go jako JPG albo zrób zrzut ekranu zdjęcia.');
        this.chips([this.photoChip(), ...this.roomChips().slice(0, 3)]);
        return;
      }
      this.photoUrl = canvas.toDataURL('image/jpeg', 0.82);
      this.userPhoto(this.photoUrl);

      const p = this.progress(['Wczytuję zdjęcie', 'Sprawdzam, co jest na zdjęciu', 'Rozpoznaję styl i kolory', 'Dobieram meble Liveo']);
      p.step(0);
      await sleep(350);
      p.step(1);
      const onProg = this.engine.onProgress;
      if (!this.engine.ready) {
        p.note(1, 'pierwsze uruchomienie');
        this.engine.onProgress = v => { onProg(v); p.note(1, v < 1 ? `pobieram model ${Math.round(v * 100)}%` : ''); };
      }
      let analysis;
      const t0 = performance.now();
      try {
        [analysis] = await Promise.all([this.engine.analyze(canvas), this.loadCatalog()]);
      } catch (err) {
        console.error('[Liveo]', err);
        p.el.remove();
        await this.say('Nie udało mi się teraz przeanalizować zdjęcia. Sprawdź połączenie z internetem i spróbuj ponownie albo wybierz pomieszczenie:');
        this.chips(this.roomChips(undefined, [this.photoChip()]));
        return;
      } finally {
        this.engine.onProgress = onProg;
        p.note(1, '');
      }
      await sleep(Math.max(0, 600 - (performance.now() - t0)));

      const d = analysis.decision;
      if (d.type === 'room') {
        p.step(2); await sleep(450);
        p.step(3); await sleep(450);
      }
      p.el.remove();
      this.respond(analysis);
    } finally {
      this.busy = false;
    }
  }

  async respond(a) {
    const d = a.decision;
    const notRoom = { label: 'To jest pomieszczenie', run: () => this.askRoom(a) };
    switch (d.type) {
      case 'room':
        return this.showRoom(d.room, { analysis: a, alternatives: d.alternatives, confidence: d.confidence });

      case 'reject': {
        const place = PLACES[d.scene.key];
        const head = place
          ? `Wygląda na to, że to zdjęcie przedstawia **${place}**.`
          : OBJECTS[d.scene.key] || 'Na tym zdjęciu nie widzę wnętrza.';
        const extra = d.scene.key === 'ogrod' ? ' Nie mamy w ofercie mebli ogrodowych.' : '';
        await this.say(`${head}\nTutaj nie pomogę: Liveo tworzy meble do wnętrz.${extra} Wyślij zdjęcie pomieszczenia, które chcesz urządzić, np. salonu, sypialni albo przedpokoju.`);
        return this.chips([this.photoChip(), notRoom]);
      }

      case 'nofurn': {
        const what = d.scene.key === 'garaz' ? '**garaż**, a tutaj nasze meble raczej się nie sprawdzą' : '**łazienka**, a w ofercie Liveo nie ma mebli łazienkowych';
        await this.say(`To ${what}.\nChętnie za to doradzę przy salonie, sypialni, jadalni, przedpokoju czy domowym biurze.`);
        return this.chips(this.roomChips(undefined, [this.photoChip()]));
      }

      case 'product':
        this.analysis = a;
        await this.say('Widzę na zdjęciu pojedynczy mebel. Najlepiej działam ze zdjęciem całego pomieszczenia, ale mogę dobrać meble w podobnej kolorystyce. Do jakiego pomieszczenia szukasz?');
        return this.askRoomChips(a, d.suggestions);

      case 'ask':
      default:
        await this.say(d.reason === 'empty'
          ? 'To **puste pomieszczenie**, dobry moment na urządzanie. Powiedz mi, czym ma być:'
          : 'Nie mam pewności, jakie to pomieszczenie. Podpowiesz?');
        return this.askRoomChips(a, d.suggestions, true);
    }
  }

  async askRoom(a) {
    await this.say('Jasne, przepraszam za pomyłkę. Jakie to pomieszczenie?');
    this.askRoomChips(a);
  }

  askRoomChips(a, suggestions, withNotRoom = false) {
    const chips = this.roomChips(suggestions).map(c => ({ ...c, run: () => this.showRoom(roomKeyOf(c.label), { analysis: a, confirmed: true }) }));
    if (withNotRoom) chips.push({ label: 'To nie jest pomieszczenie', run: () => this.say('W porządku. Wyślij zdjęcie wnętrza, które urządzasz, a dobiorę do niego meble.').then(() => this.chips([this.photoChip()])) });
    this.chips(chips, null, { grid: true });
  }

  // ----- propozycje -----------------------------------------------------------
  async showRoom(room, { analysis = null, alternatives = [], confidence = 1, confirmed = false, opts = {}, tone = 0 } = {}) {
    const r = ROOMS[room];
    this.room = room;
    this.analysis = analysis; // bez zdjęcia → neutralne preferencje
    if (!analysis) this.photoUrl = null;
    this.prefs = prefsFromAnalysis(analysis);
    if (tone) this.adjustTone(tone);
    this.opts = { ...opts };
    this.shown = new Set();

    if (analysis && !confirmed) {
      const style = analysis.styles[0];
      const pal = analysis.palette;
      const styleTxt = style.p > 0.3 ? ` w stylu **${style.label}**` : '';
      const doubt = confidence < 0.6 && alternatives[0] ? `\nJeśli to raczej ${ROOMS[alternatives[0]].name}, kliknij niżej, a przełączę propozycje.` : '';
      this.groupStart = await this.say(`Widzę **${r.acc}**${styleTxt}, w ${locative(pal.words)} barwach.${doubt}`, swatches(pal));
    } else if (analysis) {
      this.groupStart = await this.say(`Dobrze, urządzamy **${r.acc}**. Dopasuję meble do kolorów z Twojego zdjęcia.`, swatches(analysis.palette));
    }
    this.alternatives = analysis && !confirmed ? alternatives : [];
    return this.showSet({ first: true });
  }

  async showSet({ first = false, cheaper = false, intro } = {}) {
    if (!await this.hasCatalog()) return;
    const hasPhoto = !!this.analysis;
    let sets = recommendSets(this.products, this.room, this.prefs, { skip: this.shown, ...this.opts });
    const than = this.current?.avg ?? null; // null = nie ma z czym porównać: bieżący komplet nie ma żadnej ceny
    if (cheaper) sets = sets.filter(s => s.complete && (than == null || s.avg < than));
    const set = sets[0];
    if (!set && cheaper) {
      if (this.current) this.shown.add(this.current.collection);
      await this.say('Tańszego kompletu z podanymi cenami nie mam.');
      return this.chips([{ label: 'Inna kolekcja', echo: 'Pokaż inną kolekcję', run: () => this.showSet() }, ...this.roomChips()]);
    }
    if (!set) {
      if (this.shown.size) {
        await this.say('To już wszystkie kolekcje, które pasują do tych założeń. Zacząć od najlepiej dopasowanej?');
        this.shown = new Set();
        return this.chips([{ label: 'Tak, pokaż od początku', primary: true, run: () => this.showSet() }, this.photoChip(false)]);
      }
      await this.say('Nie znalazłem mebli spełniających te warunki. Spróbuj wybrać inne pomieszczenie.');
      this.opts = {};
      return this.chips(this.roomChips([this.room]).slice(0, 4));
    }
    this.shown.add(set.collection);
    this.current = set;

    const r = ROOMS[this.room];
    const limit = this.opts.maxPrice ? ` (każdy mebel do ${formatPrice(this.opts.maxPrice)})` : '';
    const color = (set.color ? ` w kolorze **${set.color.label.toLowerCase()}**` : '') + limit;
    const why = explainSet(set, this.prefs, hasPhoto);
    const lead = intro || (cheaper ? `${than == null ? 'Komplet z podanymi cenami' : 'Tańsza propozycja'}: kolekcja **${set.collection}**${color}.` : first
      ? (hasPhoto ? `Proponuję meble z kolekcji **${set.collection}**${color}. ${why}`
                  : `Propozycja do ${r.gen}: kolekcja **${set.collection}**${color}. Meble z jednej kolekcji dobrze do siebie pasują.`)
      : `A może kolekcja **${set.collection}**${color}? ${why}`);
    const msg = await this.say(lead, null, { collection: set.collection });
    this.setResult(set, first && !hasPhoto);
    this.scrollTo(this.groupStart || msg);
    this.groupStart = null;
  }

  setResult(set, suggestPhoto) {
    this.add(this.buildCards(set.items), { scroll: false });
    this.add(this.buildSetSummary(set), { scroll: false });
    if (CFG.advisorUrl) this.add(this.buildHandoff(), { scroll: false });
    this.setChips(suggestPhoto);
  }

  setChips(suggestPhoto) {
    const alt = this.alternatives?.[0];
    this.chips([
      { label: 'Inna kolekcja', echo: 'Pokaż inną kolekcję', run: () => this.showSet() },
      alt && { label: `To jednak ${ROOMS[alt].name}`, run: () => { this.alternatives = []; this.showRoom(alt, { analysis: this.analysis, confirmed: true }); } },
      suggestPhoto ? this.photoChip(false) : { label: 'Nowe zdjęcie', icon: I.camera, echo: false, keep: true, run: () => this.pickPhoto() },
    ]);
  }

  adjustTone(dir) {
    const p = this.prefs;
    p.light = Math.min(1, Math.max(0, p.light + dir * 0.28));
    if (dir < 0) p.black = Math.min(1, p.black + 0.2);
  }

  async shiftTone(dir) {
    this.adjustTone(dir);
    this.shown = new Set();
    await this.showSet({ intro: dir > 0 ? 'Oto jaśniejsza propozycja:' : 'Oto ciemniejsza, bardziej wyrazista propozycja:' });
  }

  itemsOf(type) { return recommendByType(this.products, type, this.prefs, { ...this.opts, room: this.room }); }

  async showType(type) {
    if (!await this.hasCatalog()) return;
    const items = this.itemsOf(type);
    const name = TYPES[type][1][0].toLowerCase() + TYPES[type][1].slice(1); // „szafki RTV”, nie „szafki rtv”
    if (!items.length) {
      await this.say(`Nie znalazłem: ${name}${this.opts.maxPrice ? ` do ${formatPrice(this.opts.maxPrice)}` : ''}.`);
      return this.chips(this.opts.maxPrice
        ? [{ label: 'Pokaż bez limitu ceny', run: () => { delete this.opts.maxPrice; this.showType(type); } }, this.photoChip(false)]
        : this.roomChips(undefined, [this.photoChip()]));
    }
    const budget = this.opts.maxPrice ? ` do ${formatPrice(this.opts.maxPrice)}` : '';
    const msg = await this.say(this.analysis
      ? `${cap(name)}${budget}, które najlepiej pasują do Twojego wnętrza:`
      : `${cap(name)}${budget}, oto moje propozycje:`, null, { type });
    this.typeResult(type, items);
    this.scrollTo(msg);
  }

  typeResult(type, items) {
    this.add(this.buildCards(items), { scroll: false });
    const others = (this.room ? ROOMS[this.room].types : []).filter(t => t !== type && this.products.some(p => p.type === t)).slice(0, 2);
    this.chips([
      this.room && { label: 'Pokaż cały komplet', run: () => { this.shown = new Set(); this.showSet({ first: true }); } },
      ...others.map(t => ({ label: TYPES[t][1], run: () => this.showType(t) })),
      { label: 'Nowe zdjęcie', icon: I.camera, echo: false, keep: true, run: () => this.pickPhoto() },
    ]);
  }

  // ----- karty ----------------------------------------------------------------
  buildCards(items) {
    const cards = h('div', { class: 'cards' }, items.map((p, i) => this.buildCard(p, i)));
    const prev = h('button', { class: 'nav-btn prev', type: 'button', 'aria-label': 'Poprzednie', html: I.left, hidden: true,
                               onclick: () => cards.scrollBy({ left: -cards.clientWidth * 0.8, behavior: 'smooth' }) });
    const next = h('button', { class: 'nav-btn next', type: 'button', 'aria-label': 'Następne', html: I.right,
                               onclick: () => cards.scrollBy({ left: cards.clientWidth * 0.8, behavior: 'smooth' }) });
    const sync = () => {
      prev.hidden = cards.scrollLeft < 8;
      next.hidden = cards.scrollLeft + cards.clientWidth >= cards.scrollWidth - 8;
    };
    cards.addEventListener('scroll', sync, { passive: true });
    setTimeout(sync, 50);
    const note = items.every(p => p.price == null) && h('p', { class: 'reco-note' }, 'Ceny podaje salon partnerski. ',
      CFG.storesUrl && h('a', { href: CFG.storesUrl }, 'Znajdź salon'));
    return h('div', { class: 'msg wide' }, h('div', { class: 'reco' }, prev, cards, next), note);
  }

  buildCard(p, i) {
    const off = discountPercent(p);
    const name = p.model !== p.collection ? p.model : p.name;
    return h('a', { class: 'card', href: p.url, title: p.name, style: `animation-delay:${i * 60}ms` },
      h('div', { class: 'pic' },
        h('img', { src: p.img, alt: '', loading: 'lazy' }),
        off >= 5 && h('span', { class: 'badge' }, `−${off}%`)),
      h('span', { class: 'name' }, name),
      p.color && h('span', { class: 'color' }, p.color.label),
      p.price != null && h('span', { class: 'price' + (p.regular ? ' on-sale' : '') }, h('b', null, formatPrice(p.price)), p.regular && h('s', null, formatPrice(p.regular))),
      // Omnibus: przekreślona cena zawsze razem z najniższą ceną z 30 dni przed obniżką
      p.regular && h('span', { class: 'lowest' }, `Najniższa z 30 dni: ${formatPrice(p.lowest30 ?? p.regular)}`));
  }

  buildSetSummary(set) {
    const url = this.collections[set.collection] || ROOM_URLS[this.room];
    return h('div', { class: 'msg wide' }, h('div', { class: 'set-sum' },
      set.complete
        ? h('span', null, `${set.items.length} ${set.items.length < 5 ? 'meble' : 'mebli'} razem `, h('b', null, formatPrice(set.total)))
        : h('span', null, `${set.items.length} ${set.items.length < 5 ? 'meble' : 'mebli'} z kolekcji `, h('b', null, set.collection)),
      url && h('a', { href: url }, `Kolekcja ${set.collection}`)));
  }

  buildHandoff() {
    return h('div', { class: 'msg wide' },
      h('a', { class: 'handoff', href: CFG.advisorUrl, onclick: e => { e.preventDefault(); this.handoff(); } },
        h('span', null, h('b', null, 'Otwórz pełnego doradcę'), h('small', null, 'Porównanie kolekcji, ton i rodzaj mebla')),
        h('span', { html: I.arrow, style: 'display:contents' })));
  }

  // ----- tekst ----------------------------------------------------------------
  async onText() {
    const text = this.input.value.trim();
    if (!text || this.busy) return;
    this.input.value = '';
    this.sendBtn.disabled = true;
    this.clearChips();
    this.user(text);
    if (!await this.hasCatalog()) return;
    if (CFG.chatUrl) {
      const answer = await this.askAI();
      if (answer && !answer.action && parseQuery(text).promo) return this.chips([{ label: 'Zobacz promocje', href: CFG.promoUrl }, this.photoChip(false)]);
      if (answer) return this.runAction(answer.action);
    }
    return this.localReply(parseQuery(text, { prices: hasPrices(this.products) }));
  }

  // ----- model językowy (Worker → OpenRouter) ------------------------------------
  /** Wysyła rozmowę do Workera. Zwraca { reply, action } albo null (wtedy tryb lokalny). */
  async askAI() {
    this.busy = true;
    const typing = this.add(h('div', { class: 'msg bot typing', 'aria-label': 'Doradca pisze' }, h('i'), h('i'), h('i')));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CFG.chatTimeout);
    try {
      const res = await fetch(CFG.chatUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: this.history.slice(-12).map(({ role, content }) => ({ role, content })), context: this.aiContext() }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (typeof data.reply !== 'string' || !data.reply.trim()) throw new Error('pusta odpowiedź');
      typing.remove();
      this.remember('assistant', data.reply);
      this.bot(md(data.reply));
      return { reply: data.reply, action: data.action || null };
    } catch (err) {
      typing.remove();
      console.warn('[Liveo] asystent AI niedostępny – tryb lokalny', err);
      return null;
    } finally {
      clearTimeout(timer);
      this.busy = false;
    }
  }

  /** Krótki opis oferty i stanu rozmowy – model widzi tylko to, co jest w katalogu. */
  aiContext() {
    const s = this.current;
    return {
      catalog: catalogSummary(this.products),
      state: {
        room: this.room,
        lastSet: s ? `${s.collection}${s.color ? ` (${s.color.label})` : ''}: ${s.items.map(p => `${p.name}${p.price != null ? ` ${formatPrice(p.price)}` : ''}`).join('; ')}`.slice(0, 600) : null,
        hasPhoto: !!this.analysis,
        maxPrice: this.opts.maxPrice || null,
      },
    };
  }

  /** Wykonuje akcję wybraną przez model – produkty zawsze pochodzą z lokalnego katalogu. */
  async runAction(a) {
    const roomFor = type => Object.keys(ROOMS).find(k => ROOMS[k].types.includes(type));
    // starszy Worker podaje rodzaj, którego nie ma w katalogu
    if (a?.furnitureType === 'zestaw_kuchenny') a = { ...a, furnitureType: 'kuchnia' };
    // bez cen w katalogu (karty Liveo ich nie mają) limit ceny od modelu niczego by nie zawęził, a dopisałby „do … zł”
    const priceOpts = a?.maxPrice && hasPrices(this.products) ? { maxPrice: a.maxPrice } : {};
    switch (a?.type) {
      case 'room':
        if (ROOMS[a.room]) return this.showRoom(a.room, { analysis: this.analysis, confirmed: !!this.analysis, opts: priceOpts });
        break;
      case 'furniture':
        if (TYPES[a.furnitureType]) {
          if (ROOMS[a.room]) this.room = a.room;
          else if (!this.room || !ROOMS[this.room].types.includes(a.furnitureType)) this.room = roomFor(a.furnitureType) || this.room;
          this.opts = priceOpts;
          return this.showType(a.furnitureType);
        }
        break;
      case 'more':
        if (this.room) {
          if (a.tone) return this.shiftTone(a.tone === 'lighter' ? 1 : -1);
          if (a.cheaper && hasPrices(this.products)) { this.opts.budget = true; return this.showSet({ cheaper: true }); }
          return this.showSet();
        }
        return this.chips(this.roomChips(undefined, [this.photoChip()]), 'Do jakiego pomieszczenia?', { grid: true });
      case 'photo':
        return this.chips([this.photoChip(), ...this.roomChips().slice(0, 3)]);
      case 'stores':
        return this.chips([{ label: 'Znajdź salon', href: CFG.storesUrl }, this.photoChip(false)]);
      case 'contact':
        return this.chips([{ label: 'Kontakt z Liveo', href: CFG.contactUrl }, this.photoChip(false)]);
    }
    return this.chips(this.room
      ? [{ label: 'Inna kolekcja', echo: 'Pokaż inną kolekcję', run: () => this.showSet() }, this.photoChip(false)]
      : this.roomChips(undefined, [this.photoChip()]));
  }

  // ----- tryb lokalny (bez modelu językowego) -------------------------------------
  async localReply(q) {
    const service = async () => {
      await this.say('Dostawę, montaż i reklamacje załatwia salon, w którym kupujesz mebel. Do Liveo napiszesz albo zadzwonisz przez stronę Kontakt.');
      return this.chips([{ label: 'Znajdź salon', href: CFG.storesUrl }, { label: 'Kontakt z Liveo', href: CFG.contactUrl }]);
    };
    if (q.service) return service();
    if (q.stores) {
      await this.say('Meble Liveo kupisz w salonach partnerskich. Wpisz kod pocztowy albo miasto, a zobaczysz najbliższe.');
      return this.runAction({ type: 'stores' });
    }
    if (q.promo) {
      await this.say('Wszystkie przecenione meble są na stronie Promocje.');
      return this.chips([{ label: 'Zobacz promocje', href: CFG.promoUrl }, this.photoChip(false)]);
    }
    if (q.noPrice && !q.room && !q.type && !q.next && !q.lighter && !q.darker) {
      await this.say('Ceny podaje salon partnerski, więc nie dobieram mebli po cenie. Mogę pokazać komplet do pokoju, jaśniejsze albo ciemniejsze meble.');
      return this.chips(this.room ? [{ label: 'Inna kolekcja', run: () => this.showSet() }, this.photoChip(false)] : this.roomChips(undefined, [this.photoChip()]));
    }
    if (q.nofurn) {
      await this.say(q.nofurn === 'lazienka'
        ? 'W ofercie Liveo nie ma mebli łazienkowych, ale chętnie pomogę urządzić inne pomieszczenie.'
        : 'Do garażu nasze meble raczej się nie sprawdzą. Mogę za to pomóc z innym pomieszczeniem.');
      return this.chips(this.roomChips(undefined, [this.photoChip()]));
    }
    if (q.outdoor && !q.room) {
      await this.say('Liveo tworzy meble do wnętrz, nie mamy mebli ogrodowych ani balkonowych. Chętnie pomogę za to w domu.');
      return this.chips(this.roomChips(undefined, [this.photoChip()]));
    }
    const tone = q.lighter ? 1 : q.darker ? -1 : 0;
    // nowe pytanie o pomieszczenie / rodzaj mebla zaczyna od czystych warunków,
    // a "tańsze", "inna kolekcja" itp. zachowują wcześniejszy budżet
    const opts = q.room || q.type ? {} : { ...this.opts };
    if (q.maxPrice) opts.maxPrice = q.maxPrice;
    if (q.budget && !q.maxPrice) opts.budget = true;

    if (q.room && q.room !== this.room) {
      if (q.type) {
        Object.assign(this, { room: q.room, opts, prefs: prefsFromAnalysis(this.analysis) });
        if (tone) this.adjustTone(tone);
        return this.showType(q.type);
      }
      return this.showRoom(q.room, { analysis: this.analysis, confirmed: !!this.analysis, opts, tone });
    }
    this.opts = opts;
    if (tone) this.adjustTone(tone);
    if (q.type) {
      if (!ROOMS[this.room]?.types.includes(q.type)) this.room = Object.keys(ROOMS).find(k => ROOMS[k].types.includes(q.type));
      return this.showType(q.type);
    }
    if (q.next || q.budget || q.maxPrice || q.lighter || q.darker) {
      if (!this.room) {
        await this.say('Jasne. Do jakiego pomieszczenia szukasz mebli?');
        return this.chips(this.roomChips(undefined, [this.photoChip()]));
      }
      if (!q.next) this.shown = new Set();
      return this.showSet({ cheaper: q.budget && !q.maxPrice });
    }
    if (q.info) return service();
    if (q.greet) {
      await this.say('Dzień dobry. Wyślij zdjęcie pomieszczenia albo napisz, czego szukasz, np. „biała komoda do sypialni”.');
      return this.chips(this.roomChips(undefined, [this.photoChip()]));
    }
    if (q.thanks) {
      await this.say('Cała przyjemność po mojej stronie. Gdyby coś jeszcze, jestem tutaj.');
      return this.chips([this.photoChip(false), this.room && { label: 'Inna kolekcja', run: () => this.showSet() }]);
    }
    if (q.room) return this.showSet({ first: true });
    await this.say(q.help
      ? 'Wyślij mi zdjęcie pomieszczenia: rozpoznam, jakie to wnętrze, jaki ma styl i kolory, i pokażę pasujące meble Liveo. Możesz też pisać, np. „szafa do przedpokoju”, „inna kolekcja”, „jaśniejsze”.'
      : 'Najlepiej rozumiem zdjęcia wnętrz i krótkie polecenia, np. „komoda do salonu” albo „pokaż jaśniejsze”.');
    return this.chips(this.roomChips(undefined, [this.photoChip()]));
  }
}

const ROOM_URLS = {
  salon: 'https://liveomeble.pl/4-pokoj-dzienny', jadalnia: 'https://liveomeble.pl/5-jadalnia',
  kuchnia: 'https://liveomeble.pl/143-zestawy-kuchenne', mlodziezowy: 'https://liveomeble.pl/7-pokoj-mlodziezowy',
  sypialnia: 'https://liveomeble.pl/8-sypialnia', przedpokoj: 'https://liveomeble.pl/9-przedpokoj', biuro: 'https://liveomeble.pl/10-biuro',
};

const roomKeyOf = label => Object.keys(ROOMS).find(k => ROOMS[k].label === label);

function swatches(pal) {
  if (!pal?.colors?.length) return null;
  return h('div', { class: 'swatches', 'aria-label': 'Kolory Twojego wnętrza' },
    pal.colors.slice(0, 5).map(c => h('span', { style: `background:${c.hex};flex-grow:${Math.max(1, Math.round(c.share * 100))}`, title: c.hex })),
    h('small', null, 'kolory z Twojego zdjęcia'));
}

// ---------------------------------------------------------------------------
const start = () => new LiveoAssistant().mount();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
