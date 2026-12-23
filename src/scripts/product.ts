// Karta mebla: przełącznik koloru (radio). Bez JS warianty są zwykłą listą.
// Zmiana koloru podmienia zdjęcie, opis wariantu i ?kolor= w adresie (canonical zostaje bez parametru).
// Miniatury pod zdjęciem pokazują wybrany widok w miejscu zdjęcia głównego (nie otwierają pliku w nowej karcie).

export function initProductPage() {
  const root = document.querySelector<HTMLElement>('[data-product-page]');
  if (!root) return;
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fadeIn = (img: HTMLElement | null) => { if (img && !still()) img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: 'ease-out' }); };

  // Miniatury: zdjęcie z klikniętej miniatury trafia do dużego kadru tego samego koloru; zaznaczenie przez aria-current.
  root.addEventListener('click', e => {
    const link = (e.target as Element).closest?.<HTMLAnchorElement>('[data-gallery-thumbs] a');
    const list = link?.closest<HTMLElement>('[data-gallery-thumbs]');
    const thumb = link?.querySelector('img');
    const main = list && root.querySelector<HTMLImageElement>(`[data-gallery-item][data-variant="${list.dataset.variant}"] .media__img`);
    if (!link || !list || !thumb || !main) return;
    e.preventDefault();
    list.querySelectorAll('a[aria-current]').forEach(a => a.removeAttribute('aria-current'));
    link.setAttribute('aria-current', 'true');
    if ((main.currentSrc || main.src) === link.href) return;
    main.removeAttribute('srcset');
    main.src = link.getAttribute('href')!;
    main.alt = thumb.alt;
    for (const k of ['width', 'height']) main.setAttribute(k, thumb.getAttribute(k) ?? '');
    fadeIn(main);
  });

  /** Przesunięcie palcem w bok: 1 = następne, -1 = poprzednie. Ruch w górę i w dół to dalej przewijanie strony. */
  const swipe = (el: HTMLElement, go: (dir: 1 | -1, e: TouchEvent) => void) => {
    let x = 0, y = 0, one = false;
    el.addEventListener('touchstart', e => { one = e.touches.length === 1; x = e.touches[0].clientX; y = e.touches[0].clientY; }, { passive: true });
    el.addEventListener('touchend', e => {
      const dx = e.changedTouches[0].clientX - x, dy = e.changedTouches[0].clientY - y;
      if (one && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1, e);
    }, { passive: true });
  };
  root.querySelectorAll<HTMLElement>('[data-gallery-item]').forEach(item => swipe(item, dir => {
    const thumbs = [...root.querySelectorAll<HTMLAnchorElement>(`[data-gallery-thumbs][data-variant="${item.dataset.variant}"] a`)];
    if (thumbs.length > 1) thumbs[(Math.max(0, thumbs.findIndex(a => a.hasAttribute('aria-current'))) + dir + thumbs.length) % thumbs.length].click();
  }));

  // Powiększenie: zdjęcie główne albo rysunek wymiarowy na cały ekran (natywny <dialog>: Esc i fokus obsługuje przeglądarka).
  // Strzałki i klawisze ←/→ przechodzą po zdjęciach wybranego koloru (miniatury pod zdjęciem głównym).
  let dlg: HTMLDialogElement | null = null;
  const zoom = (shots: { src: string; alt: string }[], i: number, ev: MouseEvent) => {
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.className = 'zoom';
      dlg.innerHTML = '<button class="zoom__close" type="button" data-zoom-close aria-label="Zamknij powiększenie"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg></button>'
        + '<button class="zoom__nav zoom__nav--prev" type="button" data-zoom-step="-1" aria-label="Poprzednie zdjęcie"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg></button>'
        + '<button class="zoom__nav zoom__nav--next" type="button" data-zoom-step="1" aria-label="Następne zdjęcie"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>'
        + '<p class="zoom__count"><span aria-live="polite"></span><span class="zoom__tip"></span></p>';
      // obraz tworzony w skrypcie (bez pustego <img> w kodzie), wstawiony między strzałki
      const el = document.createElement('img');
      el.className = 'zoom__img';
      dlg.querySelector('.zoom__nav--next')!.before(el);
      document.body.append(dlg);
      swipe(dlg, dir => { if (!dlg!.classList.contains('is-big')) dlg!.querySelector<HTMLElement>(`[data-zoom-step="${dir}"]:not([hidden])`)?.click(); });
      dlg.querySelector('.zoom__tip')!.textContent = matchMedia('(hover: none)').matches ? 'Dotknij zdjęcia, żeby je przybliżyć' : 'Kliknij zdjęcie, żeby je przybliżyć';
      // „Wstecz” (także gest na telefonie) zamyka powiększenie, a nie stronę mebla
      dlg.addEventListener('close', () => { if (history.state?.zoom) history.back(); });
      addEventListener('popstate', () => { if (dlg!.open) dlg!.close(); });
    }
    const d = dlg;
    const img = d.querySelector<HTMLImageElement>('.zoom__img')!;
    const count = d.querySelector<HTMLElement>('.zoom__count > span')!;
    /** Nie ma czego przybliżać: zdjęcie stoi już w pełnym rozmiarze pliku albo się nie wczytało. */
    const full = () => img.naturalWidth <= img.offsetWidth * 1.1;
    /** Przybliżenie do pełnej rozdzielczości: dotknięte miejsce zostaje pod palcem, palec przesuwa kadr, mysz prowadzi go sama. */
    const big = (on: boolean, e?: MouseEvent) => {
      if (on && full()) return;
      const r = img.getBoundingClientRect(), fx = e ? (e.clientX - r.left) / r.width : 0.5, fy = e ? (e.clientY - r.top) / r.height : 0.5;
      img.style.setProperty('--w', `${img.naturalWidth}px`);
      d.classList.toggle('is-big', on);
      if (on) d.scrollTo(img.offsetLeft + fx * img.offsetWidth - d.clientWidth / 2, img.offsetTop + fy * img.offsetHeight - d.clientHeight / 2);
    };
    d.onpointermove = e => {
      if (e.pointerType === 'mouse' && d.classList.contains('is-big')) d.scrollTo((d.scrollWidth - d.clientWidth) * e.clientX / innerWidth, (d.scrollHeight - d.clientHeight) * e.clientY / innerHeight);
    };
    const show = (n: number) => {
      big(false);
      i = (n + shots.length) % shots.length;
      // bez przybliżenia zdjęcie nie jest przyciskiem i nie ma podpowiedzi
      img.onload = img.onerror = () => {
        big(false);
        d.classList.toggle('is-full', full());
        img.tabIndex = full() ? -1 : 0;
        if (full()) img.removeAttribute('role'); else img.setAttribute('role', 'button');
      };
      img.src = shots[i].src;
      img.alt = shots[i].alt;
      d.setAttribute('aria-label', shots[i].alt);
      count.textContent = shots.length > 1 ? `${i + 1} / ${shots.length}` : '';
      fadeIn(img);
    };
    d.querySelectorAll<HTMLElement>('.zoom__nav').forEach(b => { b.hidden = shots.length < 2; });
    d.onclick = e => {
      const t = e.target as Element;
      const step = t.closest<HTMLElement>('[data-zoom-step]');
      if (step) show(i + Number(step.dataset.zoomStep));
      else if (t === img) big(!d.classList.contains('is-big'), e);
      else if (t === d || t.closest('[data-zoom-close]')) d.close();
    };
    d.onkeydown = e => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target === img) { e.preventDefault(); big(!d.classList.contains('is-big')); }
      if (shots.length < 2 || d.classList.contains('is-big')) return; // przybliżone zdjęcie strzałki przesuwają
      if (e.key === 'ArrowRight') show(i + 1);
      if (e.key === 'ArrowLeft') show(i - 1);
    };
    show(i);
    history.pushState({ ...history.state, zoom: true }, '');
    d.showModal();
    // Safari po dotknięciu i kliknięciu rysuje ramkę fokusu na krzyżyku; po otwarciu z klawiatury (detail = 0) ramka zostaje
    if (ev.detail) { const x = d.querySelector<HTMLElement>('.zoom__close')!; x.blur(); x.focus({ focusVisible: false } as FocusOptions); }
  };
  const canZoom = typeof HTMLDialogElement !== 'undefined';
  root.addEventListener('click', e => {
    const hit = (e.target as Element).closest?.('[data-gallery-zoom], [data-gallery-item] .media');
    const item = hit?.closest<HTMLElement>('[data-gallery-item]');
    const main = item?.querySelector<HTMLImageElement>('.media__img');
    if (!item || !main || !canZoom) return;
    const thumbs = [...root.querySelectorAll<HTMLAnchorElement>(`[data-gallery-thumbs][data-variant="${item.dataset.variant}"] a`)];
    zoom(thumbs.length
      ? thumbs.map(a => ({ src: a.getAttribute('href')!, alt: a.querySelector('img')?.alt ?? '' }))
      : [{ src: main.srcset.split(',').pop()?.trim().split(' ')[0] || main.currentSrc || main.src, alt: main.alt }],
    Math.max(0, thumbs.findIndex(a => a.hasAttribute('aria-current'))), e);
  });
  // Rysunek wymiarowy (sekcja „Wymiary”): bez JS zwykły link do pliku
  document.querySelector<HTMLAnchorElement>('[data-drawing-zoom]')?.addEventListener('click', e => {
    if (!canZoom) return;
    e.preventDefault();
    const a = e.currentTarget as HTMLAnchorElement;
    zoom([{ src: a.getAttribute('href')!, alt: a.querySelector('img')!.alt }], 0, e);
  });

  const picker = root.querySelector<HTMLFieldSetElement>('[data-variant-picker]');
  if (!picker) return;
  const def = root.dataset.defaultVariant ?? '';
  const title = picker.querySelector<HTMLElement>('[data-color-title]');
  const radios = [...picker.querySelectorAll<HTMLInputElement>('input[name="kolor"]')];

  const select = (code: string, { updateUrl = true } = {}) => {
    const radio = radios.find(r => r.value === code);
    if (!radio) return;
    radio.checked = true;
    document.querySelectorAll<HTMLElement>('[data-gallery-item], [data-variant-only]').forEach(f => {
      const on = f.dataset.variant === code;
      if (f.hasAttribute('data-gallery-item')) f.classList.toggle('is-active', on);
      else f.hidden = !on;
    });
    // zmiana koloru przez użytkownika: nowe zdjęcie wchodzi łagodnym przenikaniem (mebel stoi nieruchomo)
    if (updateUrl) fadeIn(root.querySelector<HTMLElement>('[data-gallery-item].is-active .media__img'));
    if (title?.dataset.template) title.textContent = title.dataset.template.replace('{colorLabel}', radio.dataset.label ?? code);
    // inny rozmiar albo wersja otwiera się w tym samym kolorze
    root.querySelectorAll<HTMLAnchorElement>('.versions__link').forEach(a => a.setAttribute('href', a.pathname + (code === def ? '' : `?kolor=${code}`)));
    if (updateUrl) {
      const u = new URL(location.href);
      if (code === def) u.searchParams.delete('kolor');
      else u.searchParams.set('kolor', code);
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    }
  };

  picker.addEventListener('change', e => select((e.target as HTMLInputElement).value));
  const fromUrl = new URLSearchParams(location.search).get('kolor');
  if (fromUrl && fromUrl !== def && radios.some(r => r.value === fromUrl)) {
    select(fromUrl, { updateUrl: false });
    const robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (robots) robots.content = 'noindex, follow';
  }
}
