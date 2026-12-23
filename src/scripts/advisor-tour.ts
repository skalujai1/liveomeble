// Samouczek doradcy wnętrz (src/components/AdvisorTour.astro): okno z czterema krokami.
// Otwiera się samo przy pierwszym wejściu na doradcę (potem zapamiętane w localStorage, wspólne dla wszystkich wersji
// językowych), gdy doradca stoi na kroku 1 i żadne inne okno (np. wybór kraju) nie jest otwarte. Przycisk „Jak to
// działa?” w pasku doradcy otwiera je w każdej chwili. Bez analityki i bez zapytań do sieci.

const KEY = 'liveo-doradca-samouczek';
const BOTS = /bot|crawl|spider|slurp|lighthouse|pagespeed|headless/i;

const seenAlready = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return true; } };
const markSeen = () => { try { localStorage.setItem(KEY, '1'); } catch { /* pamięć przeglądarki niedostępna */ } };

export function initAdvisorTour() {
  const dlg = document.querySelector<HTMLDialogElement>('[data-adv-tour]');
  if (!dlg || typeof dlg.showModal !== 'function') return;
  const slides = [...dlg.querySelectorAll<HTMLElement>('[data-tour-slide]')];
  const dots = [...dlg.querySelectorAll<HTMLButtonElement>('[data-tour-go]')];
  const next = dlg.querySelector<HTMLButtonElement>('[data-tour-next]')!;
  const prev = dlg.querySelector<HTMLButtonElement>('[data-tour-prev]')!;
  const skip = dlg.querySelector<HTMLElement>('[data-tour-skip]');
  const nextLabel = next.textContent?.trim() || '';
  const lastLabel = next.dataset.last || nextLabel;
  const live = dlg.querySelector<HTMLElement>('[data-tour-live]')!;
  let at = 0;
  let opener: HTMLElement | null = null;

  /** Pokazuje krok n. Kroki leżą w jednej komórce siatki (okno ma stałą wysokość), widoczny jest tylko ten z klasą
   *  is-active; jego animacje startują od nowa przy każdym wejściu (klasa dokładana po wymuszonym przeliczeniu). */
  const show = (n: number) => {
    at = Math.max(0, Math.min(slides.length - 1, n));
    slides.forEach((s, i) => {
      const on = i === at;
      s.classList.remove('is-active');
      s.setAttribute('aria-hidden', String(!on));
      if (on) { void s.offsetWidth; s.classList.add('is-active'); }
    });
    dots.forEach((d, i) => (i === at ? d.setAttribute('aria-current', 'step') : d.removeAttribute('aria-current')));
    // „Pomiń” tylko na pierwszym kroku, potem „Wstecz” (zamknąć można zawsze krzyżykiem albo Escape)
    if (document.activeElement === (at === 0 ? prev : skip)) next.focus({ preventScroll: true }); // znikający przycisk nie gubi fokusu
    prev.hidden = at === 0;
    if (skip) skip.hidden = at !== 0;
    next.textContent = at === slides.length - 1 ? lastLabel : nextLabel;
    next.classList.toggle('is-last', at === slides.length - 1);
    // przy otwarciu okno czyta się samo
    live.textContent = dlg.open ? [...slides[at].querySelectorAll('.adv-tour__n, .adv-tour__step, .adv-tour__text')].map(el => el.textContent).join('. ') : '';
  };

  const open = (from: HTMLElement | null) => {
    if (dlg.open) return;
    opener = from;
    show(0);
    markSeen();
    dlg.showModal();
    next.focus({ preventScroll: true });
  };

  dlg.addEventListener('close', () => {
    markSeen();
    // fokus wraca na przycisk „Jak to działa?” albo na początek narzędzia (nagłówek kroku 1)
    const back = opener ?? document.querySelector<HTMLElement>('#krok-1');
    back?.focus({ preventScroll: true });
    opener = null;
  });
  // klik w tło (poza oknem) zamyka jak „Pomiń”
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  dlg.querySelectorAll<HTMLElement>('[data-tour-close]').forEach(b => b.addEventListener('click', () => dlg.close()));
  next.addEventListener('click', () => (at === slides.length - 1 ? dlg.close() : show(at + 1)));
  prev.addEventListener('click', () => show(at - 1));
  dots.forEach((d, i) => d.addEventListener('click', () => show(i)));
  dlg.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight') { e.preventDefault(); if (at < slides.length - 1) show(at + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (at > 0) show(at - 1); }
  });
  // przesunięcie palcem po rysunku: następny albo poprzedni krok
  let x0: number | null = null;
  dlg.addEventListener('touchstart', e => { x0 = e.touches[0]?.clientX ?? null; }, { passive: true });
  dlg.addEventListener('touchend', e => {
    if (x0 === null) return;
    const dx = (e.changedTouches[0]?.clientX ?? x0) - x0;
    x0 = null;
    if (Math.abs(dx) < 50) return;
    if (dx < 0 && at < slides.length - 1) show(at + 1);
    else if (dx > 0 && at > 0) show(at - 1);
  }, { passive: true });

  document.querySelectorAll<HTMLElement>('[data-adv-tour-open]').forEach(b => b.addEventListener('click', () => open(b)));

  // ----- pierwsze wejście ------------------------------------------------------------------------------------------
  if (seenAlready() || BOTS.test(navigator.userAgent)) return;
  let leaving = false;
  addEventListener('pagehide', () => { leaving = true; });
  addEventListener('beforeunload', () => { leaving = true; });
  const tryOpen = () => {
    if (leaving || dlg.open || seenAlready()) return;
    // doradca wrócił do zapisanego stanu albo dostał zdjęcie z czatu (krok 1 schowany): samouczek już niepotrzebny
    const step1 = document.querySelector<HTMLElement>('[data-panel="0"]');
    if (step1?.hidden) { markSeen(); return; }
    // najpierw okno wyboru kraju (może przenieść na inną wersję językową), dopiero potem samouczek
    const other = document.querySelector<HTMLDialogElement>('dialog[open]');
    if (other) { other.addEventListener('close', () => window.setTimeout(tryOpen, 500), { once: true }); return; }
    if (document.hidden) { document.addEventListener('visibilitychange', () => window.setTimeout(tryOpen, 400), { once: true }); return; }
    open(null);
  };
  window.setTimeout(tryOpen, 900);
}
