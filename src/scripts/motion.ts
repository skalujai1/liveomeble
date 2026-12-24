// Ruch w całym serwisie (kierunek C, poziom „premium”): jeden gest „odsłona” i kilka cichych zachowań.
//  - [data-reveal] — element pojawia się przy pierwszym wejściu w kadr (klasa .is-in; CSS robi resztę).
//  - nagłówek: chowa się przy przewijaniu w dół, wraca w górę; na stronach z hero (.has-overlay)
//    jest przezroczysty nad zdjęciem i dostaje tło (.is-solid) po zjechaniu z hero.
//  - [data-hero] — „kurtyna kolekcji”: slajdy co 7 s, indeks nazw jako sterowanie, pauza (WCAG 2.2.2).
//  - [data-rail] — przeciągany pas kolekcji (przewijanie natywne + strzałki + przeciąganie myszą).
//  - [data-showcase] — lista pomieszczeń podmienia duże zdjęcie przy najechaniu / fokusie.
//  - głębia (3D): kadr klikniętej karty przechodzi w zdjęcie na stronie mebla; reszta głębi (pas kolekcji jak parawan,
//    mapa, paralaksa) to sam CSS w editorial.css. Zdjęcia mebli po najechaniu stoją nieruchomo (decyzja klienta).
// Bez JS wszystko jest widoczne i statyczne; przy prefers-reduced-motion nie ma autoodtwarzania ani animacji.

const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function initReveal() {
  const els = document.querySelectorAll<HTMLElement>('[data-reveal]');
  if (!els.length) return;
  if (reduce() || !('IntersectionObserver' in window)) { els.forEach(el => el.classList.add('is-in')); return; }
  const show = (entries: IntersectionObserverEntry[], obs: IntersectionObserver) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add('is-in');
      obs.unobserve(e.target);
    }
  };
  // zwykłe odsłony startują tuż przed wejściem w kadr: przy szybkim przewijaniu treść już jest, bez pustych miejsc;
  // data-reveal="in-view" (mapa salonów: fala kropek od Raniżowa) czeka, aż element będzie widać, bo jego ruch ma być zobaczony
  const early = new IntersectionObserver(show, { rootMargin: '0px 0px 20% 0px', threshold: 0 });
  const inView = new IntersectionObserver(show, { rootMargin: '0px 0px -10% 0px', threshold: 0.2 });
  els.forEach(el => (el.dataset.reveal === 'in-view' ? inView : early).observe(el));
}

function initHeader() {
  const header = document.querySelector<HTMLElement>('[data-header]');
  if (!header) return;
  const overlay = document.body.classList.contains('has-overlay');
  const hero = overlay ? document.querySelector<HTMLElement>('[data-overlay-hero]') : null;
  let last = scrollY;
  let ticking = false;
  const update = () => {
    ticking = false;
    const y = scrollY;
    const menuOpen = document.documentElement.classList.contains('menu-open') || header.querySelector(':is(.is-open, :popover-open)');
    // chowanie: tylko po wyraźnym ruchu w dół i poza samą górą strony
    if (!menuOpen && y > 240 && y - last > 6) header.classList.add('is-hidden');
    else if (last - y > 6 || y < 120 || menuOpen) header.classList.remove('is-hidden');
    if (hero) {
      header.classList.toggle('is-solid', y > hero.offsetHeight - header.offsetHeight - 8);
      document.body.classList.toggle('at-hero', y < hero.offsetHeight * 0.6);
    }
    last = y;
  };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
  header.addEventListener('focusin', () => header.classList.remove('is-hidden'));
  update();
}

// Kropki na meblach w hero: sama kropka i karta z opisem (bez przyciemniania zdjęcia i obrysu mebla), miniatura ładowana
// dopiero przy pierwszym najechaniu,
// a kropki, które wypadłyby pod nazwą kolekcji, przyciskami albo paskiem indeksu, są ukrywane.
function initHotspots() {
  const lists = [...document.querySelectorAll<HTMLElement>('[data-spots]')];
  if (!lists.length) return;
  const header = document.querySelector<HTMLElement>('[data-header]');
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  const GAP = 20;
  // Karta stoi obok mebla (po prawej, lewej, nad albo pod nim) tak, żeby go nie zasłaniała i mieściła się w kadrze;
  // spośród miejsc bez zasłaniania wybiera najbliższe kropce. Liczone w układzie warstwy kropek (bez jej zoomu).
  const place = (list: HTMLElement, spot: HTMLElement, box: number[]) => {
    const card = spot.querySelector<HTMLElement>('.hero-spot__card');
    const line = spot.querySelector<HTMLElement>('.hero-spot__line');
    const slide = list.closest<HTMLElement>('[data-slide]');
    if (!card || !line || !slide) return;
    const W = list.offsetWidth, H = list.offsetHeight, sw = slide.clientWidth, sh = slide.clientHeight;
    const offX = (sw - W) * 0.5, offY = (sh - H) * 0.58; // warstwa jest wyśrodkowana jak kadr zdjęcia (50% 58%)
    const sr = slide.getBoundingClientRect();
    const bar = slide.closest('[data-hero]')?.querySelector<HTMLElement>('.hero-curtain__bar');
    const top = Math.max(16, (header ? header.getBoundingClientRect().bottom - sr.top : 0) + 16);
    const bottom = Math.min(sh - 16, bar ? bar.getBoundingClientRect().top - sr.top - 16 : sh - 16);
    const safe = { l: 16 - offX, r: sw - 16 - offX, t: top - offY, b: bottom - offY };
    const [x1, y1, x2, y2] = box.map((v, i) => (v / 100) * (i % 2 ? H : W));
    const px = spot.offsetLeft, py = spot.offsetTop;
    const w = card.offsetWidth, h = card.offsetHeight;
    const cy = clamp(py - h / 2, safe.t, safe.b - h), cx = clamp(px - w / 2, safe.l, safe.r - w);
    const best = [
      { l: x2 + GAP, t: cy }, { l: x1 - GAP - w, t: cy }, { l: cx, t: y1 - GAP - h }, { l: cx, t: y2 + GAP },
    ].map(c => {
      const L = clamp(c.l, safe.l, safe.r - w), T = clamp(c.t, safe.t, safe.b - h);
      const cover = Math.max(0, Math.min(L + w, x2) - Math.max(L, x1)) * Math.max(0, Math.min(T + h, y2) - Math.max(T, y1));
      const nx = clamp(px, L, L + w), ny = clamp(py, T, T + h);
      return { L, T, cover, nx, ny, d: Math.hypot(nx - px, ny - py) };
    }).sort((a, b) => a.cover - b.cover || a.d - b.d)[0];
    card.style.left = `calc(50% + ${Math.round(best.L - px)}px)`;
    card.style.top = `calc(50% + ${Math.round(best.T - py)}px)`;
    // linia: od brzegu kropki do najbliższego punktu karty
    line.style.width = `${Math.max(0, best.d - 12)}px`;
    line.style.rotate = `${Math.atan2(best.ny - py, best.nx - px)}rad`;
  };
  for (const list of lists) {
    let active: HTMLElement | null = null;
    let auto: HTMLElement | null = null; // karta otwarta sama (nie przez użytkownika)
    let timer = 0, t1 = 0, t2 = 0;
    const off = () => {
      active?.classList.remove('is-active');
      active = null;
    };
    const on = (spot: HTMLElement) => {
      clearTimeout(timer);
      if (active === spot) return;
      active?.classList.remove('is-active');
      // prostokąt mebla (box z hotspots.json) służy tylko do ustawienia karty obok mebla, żeby go nie zasłaniała
      const box = (spot.dataset.box || '').split(' ').map(Number);
      const t = spot.querySelector<HTMLElement>('[data-thumb]');
      if (t?.dataset.thumb) { t.style.backgroundImage = `url("${t.dataset.thumb}")`; delete t.dataset.thumb; }
      place(list, spot, box);
      spot.classList.add('is-active');
      active = spot;
    };
    // zjazd z kropki daje chwilę na dojechanie kursorem do karty (karta stoi obok mebla, nie przy kropce)
    const later = () => { clearTimeout(timer); timer = window.setTimeout(off, 450); };
    list.querySelectorAll<HTMLElement>('.hero-spot').forEach(spot => {
      const link = spot.querySelector<HTMLElement>('.hero-spot__link');
      if (!link) return;
      link.addEventListener('pointerenter', () => { auto = null; on(spot); });
      link.addEventListener('pointerleave', later);
      link.addEventListener('focusin', () => { auto = null; on(spot); });
      link.addEventListener('focusout', () => { clearTimeout(timer); off(); });
    });
    addEventListener('resize', () => { clearTimeout(timer); off(); });
    // Kropka oznaczona w hotspots.json („auto”) sama pokazuje swój mebel w czasie slajdu: gdy kropki już stoją
    // (wejście kończy się po 1,6 s), do chwili przed zmianą slajdu, więc slajd nie trwa dłużej. Ruch użytkownika ma pierwszeństwo.
    const slide = list.closest<HTMLElement>('[data-slide]');
    const stop = () => { clearTimeout(t1); clearTimeout(t2); if (auto && active === auto) off(); auto = null; };
    slide?.addEventListener('slide:show', e => {
      stop();
      const delay = (e as CustomEvent<number>).detail;
      t1 = window.setTimeout(() => {
        if (active || !list.offsetWidth) return; // użytkownik już coś pokazuje albo kropek nie widać (telefon)
        if (slide.querySelector('.media--lqip:not(.is-in)')) return; // zdjęcie jeszcze się wczytuje: karta nie wyprzedza kadru
        auto = list.querySelector<HTMLElement>('.hero-spot[data-auto]:not(.is-covered)') ?? list.querySelector<HTMLElement>('.hero-spot:not(.is-covered)');
        if (auto) on(auto);
      }, 2000);
      t2 = window.setTimeout(stop, delay - 1200);
    });
    slide?.addEventListener('slide:hide', stop);
  }
  const hero = document.querySelector<HTMLElement>('[data-hero]');
  const bar = hero?.querySelector<HTMLElement>('.hero-curtain__bar');
  const rectOf = (els: Element[]) => els.map(el => {
    // nazwa: prostokąt samego tekstu; czcionka ma wysoki zapas nad literami, więc górę obcinamy o 18% wysokości
    if (el.matches('.hero-curtain__name')) { const r = document.createRange(); r.selectNodeContents(el); const b = r.getBoundingClientRect(); return new DOMRect(b.left, b.top + b.height * 0.18, b.width, b.height * 0.82); }
    return el.getBoundingClientRect();
  });
  const layout = () => {
    const top = header ? header.getBoundingClientRect().bottom + 8 : 0;
    const bottom = bar ? bar.getBoundingClientRect().top - 12 : innerHeight;
    for (const list of lists) {
      const slide = list.closest('[data-slide]');
      const copy = slide?.querySelector('.hero-curtain__copy');
      const blocks = copy ? rectOf([copy.querySelector('.hero-curtain__name')!, ...copy.querySelectorAll('.hero-curtain__meta > *, .hero-curtain__cta > *')].filter(Boolean)) : [];
      list.querySelectorAll<HTMLElement>('.hero-spot').forEach(spot => {
        spot.classList.remove('is-covered');
        const d = spot.getBoundingClientRect();
        const hit = d.top < top || d.top > bottom || d.left < 16 || d.left > innerWidth - 16
          || blocks.some(b => d.left > b.left - 28 && d.left < b.right + 28 && d.top > b.top - 28 && d.top < b.bottom + 28);
        spot.classList.toggle('is-covered', hit);
      });
    }
  };
  let raf = 0;
  addEventListener('resize', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(layout); });
  document.fonts?.ready.then(layout);
  layout();
  setTimeout(layout, 1400); // po animacji wejścia tekstu pierwszego slajdu
}

function initHero() {
  document.querySelectorAll<HTMLElement>('[data-hero]').forEach(hero => {
    const slides = [...hero.querySelectorAll<HTMLElement>('[data-slide]')];
    const dots = [...hero.querySelectorAll<HTMLButtonElement>('[data-slide-to]')];
    const pause = hero.querySelector<HTMLButtonElement>('[data-hero-pause]');
    if (slides.length < 2) return;
    const DELAY = Number(hero.dataset.delay) || 7000;
    let i = 0;
    let timer = 0;
    let stopped = reduce();
    let held = false; // najechanie / fokus — chwilowo, bez zmiany przycisku pauzy
    // zdjęcia kolejnych slajdów czekają w data-src (HeroPicture priority=false): pobieramy bieżący i następny slajd
    const wake = (s?: HTMLElement) => s?.querySelectorAll<HTMLImageElement | HTMLSourceElement>('[data-src], [data-srcset]').forEach(el => {
      if (el.dataset.srcset) { el.srcset = el.dataset.srcset; delete el.dataset.srcset; }
      if (el instanceof HTMLImageElement && el.dataset.src) { el.loading = 'eager'; el.src = el.dataset.src; delete el.dataset.src; }
    });

    const show = (n: number, focusSlide = false) => {
      const next = (n + slides.length) % slides.length;
      if (next === i) return;
      wake(slides[next]);
      wake(slides[(next + 1) % slides.length]);
      slides[i].classList.remove('is-active', 'is-intro');
      slides[i].classList.add('is-leaving');
      slides[i].dispatchEvent(new Event('slide:hide'));
      const prev = slides[i];
      setTimeout(() => prev.classList.remove('is-leaving'), 1400);
      i = next;
      slides.forEach((s, k) => {
        s.classList.toggle('is-active', k === i);
        s.toggleAttribute('inert', k !== i);
        s.setAttribute('aria-hidden', String(k !== i));
      });
      dots.forEach((d, k) => d.setAttribute('aria-current', k === i ? 'true' : 'false'));
      // aktywna nazwa zawsze widoczna w przewijanym indeksie (telefon)
      const list = dots[i]?.closest('ol');
      if (list && list.scrollWidth > list.clientWidth) list.scrollTo({ left: dots[i].offsetLeft - 16, behavior: reduce() ? 'auto' : 'smooth' });
      hero.style.setProperty('--slide', String(i));
      if (focusSlide) slides[i].querySelector<HTMLElement>('a')?.focus({ preventScroll: true });
      schedule();
      announce();
    };
    // kropki slajdu (initHotspots) pokazują mebel tylko przy pracującej karuzeli
    const announce = () => { if (!stopped) slides[i].dispatchEvent(new CustomEvent('slide:show', { detail: DELAY })); };
    const schedule = () => {
      clearTimeout(timer);
      // restart paska postępu (animacja CSS na aktywnej pozycji indeksu)
      hero.classList.remove('is-ticking'); void hero.offsetWidth; hero.classList.add('is-ticking');
      if (!stopped && !held) timer = window.setTimeout(() => show(i + 1), DELAY);
    };
    const setStopped = (v: boolean) => {
      stopped = v;
      hero.classList.toggle('is-paused', v);
      if (pause) {
        pause.setAttribute('aria-pressed', String(v));
        pause.querySelector('[data-label]')!.textContent = v ? 'Odtwórz' : 'Wstrzymaj';
      }
      schedule();
    };
    const hold = (v: boolean) => { held = v; hero.classList.toggle('is-held', v); schedule(); };

    // indeks to linki do kolekcji (bez JS); z JS przełączają slajd, a do kolekcji prowadzi przycisk w slajdzie
    dots.forEach((d, k) => {
      d.addEventListener('click', e => { e.preventDefault(); show(k); });
      // zdjęcie slajdu rusza już przy najechaniu na nazwę kolekcji albo fokusie: klik pokazuje gotowy kadr
      d.addEventListener('pointerenter', () => wake(slides[k]));
      d.addEventListener('focus', () => wake(slides[k]));
    });
    pause?.addEventListener('click', () => setStopped(!stopped));
    hero.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') hold(true); });
    hero.addEventListener('pointerleave', () => hold(false));
    hero.addEventListener('focusin', () => hold(true));
    hero.addEventListener('focusout', e => { if (!hero.contains(e.relatedTarget as Node)) hold(false); });
    document.addEventListener('visibilitychange', () => (document.hidden ? clearTimeout(timer) : schedule()));
    hero.addEventListener('keydown', e => {
      if (!(e.target as Element).closest('[data-slide-to]')) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); show(i + 1); dots[i].focus(); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); show(i - 1); dots[i].focus(); }
    });
    // przesunięcie palcem na telefonie
    let x0 = 0, y0 = 0;
    hero.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
    hero.addEventListener('touchend', e => {
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) show(i + (dx < 0 ? 1 : -1));
    }, { passive: true });

    // wejście na stronę ma własną, spokojną animację „ostrość” zamiast odsłony ze szczeliny (decyzje Michała 24 i 25.11:
    // bez białego błysku, ale z animacją); zwykły ruch slajdów wraca od pierwszej zmiany slajdu
    slides[i].classList.add('is-intro');
    hero.classList.add('is-live');
    setStopped(stopped);
    announce();
    // następny slajd dopiero po wczytaniu strony, żeby nie odbierał łącza pierwszemu zdjęciu (LCP)
    if (document.readyState === 'complete') wake(slides[1]);
    else addEventListener('load', () => wake(slides[1]), { once: true });
  });
}

function initRails() {
  document.querySelectorAll<HTMLElement>('[data-rail]').forEach(rail => {
    const track = rail.querySelector<HTMLElement>('[data-rail-track]');
    if (!track) return;
    const prev = rail.querySelector<HTMLButtonElement>('[data-rail-prev]');
    const next = rail.querySelector<HTMLButtonElement>('[data-rail-next]');
    const step = () => (track.firstElementChild as HTMLElement | null)?.getBoundingClientRect().width ?? track.clientWidth * 0.8;
    const sync = () => {
      if (prev) prev.disabled = track.scrollLeft < 4;
      if (next) next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
      rail.style.setProperty('--progress', String(track.scrollLeft / Math.max(1, track.scrollWidth - track.clientWidth)));
    };
    prev?.addEventListener('click', () => track.scrollBy({ left: -step(), behavior: reduce() ? 'auto' : 'smooth' }));
    next?.addEventListener('click', () => track.scrollBy({ left: step(), behavior: reduce() ? 'auto' : 'smooth' }));
    track.addEventListener('scroll', sync, { passive: true });
    // Tab po karcie ukrytej za krawędzią: cała wjeżdża w pasek (klik myszą go nie rusza)
    track.addEventListener('focusin', e => { const el = e.target as Element; if (el.matches(':focus-visible')) el.scrollIntoView({ inline: 'start', block: 'nearest' }); });
    addEventListener('resize', sync, { passive: true });
    sync();

    // przeciąganie myszą (dotyk i trackpad przewijają natywnie)
    let down = false, moved = false, sx = 0, sl = 0;
    track.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      down = true; moved = false; sx = e.clientX; sl = track.scrollLeft;
    });
    addEventListener('pointermove', e => {
      if (!down) return;
      const dx = e.clientX - sx;
      if (!moved && Math.abs(dx) < 6) return;
      if (!moved) { moved = true; track.classList.add('is-dragging'); }
      track.scrollLeft = sl - dx;
    });
    addEventListener('pointerup', () => {
      if (!down) return;
      down = false;
      track.classList.remove('is-dragging');
    });
    // po przeciągnięciu kliknięcie nie otwiera linku
    track.addEventListener('click', e => { if (moved) { e.preventDefault(); moved = false; } }, true);
  });
}

function initShowcase() {
  document.querySelectorAll<HTMLElement>('[data-showcase]').forEach(box => {
    const items = [...box.querySelectorAll<HTMLElement>('[data-showcase-item]')];
    const pics = [...box.querySelectorAll<HTMLElement>('[data-showcase-pic]')];
    const set = (k: number) => {
      items.forEach((it, j) => it.classList.toggle('is-active', j === k));
      pics.forEach((p, j) => p.classList.toggle('is-active', j === k));
    };
    items.forEach((it, k) => {
      it.addEventListener('pointerenter', () => set(k));
      it.addEventListener('focusin', () => set(k));
    });
  });
}

// Karta mebla: drugi widok (np. z otwartymi drzwiami) ładowany dopiero przy pierwszym najechaniu myszą.
function initCardFlip() {
  if (!matchMedia('(hover: hover)').matches) return;
  document.addEventListener('pointerover', e => {
    const card = (e.target as Element).closest?.<HTMLElement>('.product-card--flip, .featured-tile--flip');
    if (!card || card.dataset.flip) return;
    card.dataset.flip = '1';
    const el = card.querySelector<HTMLElement>('.product-card__second[data-src], .featured-tile__room[data-src]');
    if (!el) return;
    const src = el.dataset.src!;
    el.removeAttribute('data-src');
    const img = new Image();
    img.onload = () => { el.style.backgroundImage = `url("${src}")`; card.classList.add('is-ready'); };
    img.src = src;
  }, { passive: true });
}

// Przejścia „kadr w kadr” (View Transitions między dokumentami). Nazwę przejścia dostaje tylko kliknięty kadr, w chwili
// przejścia: karta mebla → zdjęcie główne na stronie mebla („mebel”), zdjęcie kolekcji z rozkładówki albo pasa → hero
// kolekcji („kolekcja”). Stałe nazwy na wszystkich kadrach były drogie: przeglądarka fotografuje i animuje każdy z nich.
// Drugą stronę pary (hero kolekcji, powrót strona mebla → lista) ustawia skrypt w <head> (BaseLayout), bo musi zdążyć
// przed pierwszą klatką nowej strony.
function initMorph() {
  if (!('onpageswap' in window) || reduce()) return;
  let frame: HTMLElement | null = null;
  let name = '';
  document.addEventListener('click', e => {
    const t = e.target as Element;
    // tylko linki do mebla (kafel „Polecane” ma też link „Gdzie kupić”); adresy w serwisie są względne od korzenia
    const card = t.closest?.('a[href^="/produkt/"]')?.closest('.product-card, .featured-tile');
    // zdjęcie albo przycisk „Zobacz kolekcję” w rozkładówce, karta w pasie kolekcji
    const coll = t.closest?.('.spread__fig--angle, .spread__cta .btn, .rail__link')?.closest('.spread, .rail__link');
    frame = card?.querySelector<HTMLElement>('.product-card__frame, .featured-tile__media')
      ?? coll?.querySelector<HTMLElement>('.spread__fig--angle, .rail__pic') ?? null;
    name = card ? 'mebel' : 'kolekcja';
  }, true);
  addEventListener('pageswap', e => {
    const ev = e as Event & { viewTransition?: { finished: Promise<void> }; activation?: { entry?: { url?: string } } };
    const vt = ev.viewTransition;
    if (!vt) return;
    const f = frame;
    // lista po powrocie wie, której karcie nadać nazwę; hero kolekcji wie, że przyjmuje kliknięte zdjęcie
    const to = ev.activation?.entry?.url;
    try {
      sessionStorage.setItem('lv-morph', location.pathname);
      sessionStorage.setItem('lv-kolekcja', f && name === 'kolekcja' && to ? new URL(to).pathname : '');
    } catch { /* tryb prywatny */ }
    if (!f) return;
    // nazwa musi być jedna na stronę: zdjęcie główne (strona mebla → inny mebel z kompletu) oddaje ją karcie
    const owners = name === 'mebel' ? [...document.querySelectorAll<HTMLElement>('.gallery__item .media')] : [];
    owners.forEach(m => { m.style.viewTransitionName = 'none'; });
    f.style.viewTransitionName = name;
    // po powrocie z pamięci podręcznej (bfcache) strona ma być w stanie wyjściowym
    const reset = () => { f.style.viewTransitionName = ''; owners.forEach(m => { m.style.viewTransitionName = ''; }); };
    vt.finished.then(reset, reset);
  });
}

// Zdjęcie hero na telefonie (HeroPicture): najpierw lżejszy plik, pełny zestaw czeka w data-hd-srcset. Podmieniamy go
// po wczytaniu strony, w wolnej chwili przeglądarki; przy włączonym oszczędzaniu danych zostaje lżejszy plik.
function initHeroHd() {
  const sources = document.querySelectorAll<HTMLSourceElement>('source[data-hd-srcset]');
  if (!sources.length || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const swap = () => sources.forEach(s => { s.srcset = s.dataset.hdSrcset ?? s.srcset; delete s.dataset.hdSrcset; });
  const idle = (cb: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(cb, { timeout: 1500 }) : setTimeout(cb, 200));
  // Po fontach i 1,5 s po load: ostry plik ma przyjść po LCP (napis w hero rysowany fontem z sieci). Wcześniej, przy
  // szybkim łączu, pobieranie HD zaczynało się przed LCP i Lighthouse liczył je do czasu LCP (PageSpeed, 18.12.2026).
  const start = () => document.fonts.ready.then(() => setTimeout(() => idle(swap), 1500));
  if (document.readyState === 'complete') start();
  else addEventListener('load', start, { once: true });
}

export function initMotion() {
  document.documentElement.classList.add('motion-ready');
  initHeroHd();
  initReveal();
  initHeader();
  initHotspots(); // przed initHero: słucha zdarzeń slajdów
  initHero();
  initCardFlip();
  initMorph();
  initRails();
  initShowcase();
}
