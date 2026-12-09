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

  // Powiększenie: zdjęcie główne otwiera się na cały ekran (natywny <dialog>: Esc i fokus obsługuje przeglądarka).
  // Strzałki i klawisze ←/→ przechodzą po zdjęciach wybranego koloru (miniatury pod zdjęciem głównym).
  let dlg: HTMLDialogElement | null = null;
  const zoom = (item: HTMLElement) => {
    const main = item.querySelector<HTMLImageElement>('.media__img');
    if (!main) return;
    const thumbs = [...root.querySelectorAll<HTMLAnchorElement>(`[data-gallery-thumbs][data-variant="${item.dataset.variant}"] a`)];
    const shots = thumbs.length
      ? thumbs.map(a => ({ src: a.getAttribute('href')!, alt: a.querySelector('img')?.alt ?? '' }))
      : [{ src: main.srcset.split(',').pop()?.trim().split(' ')[0] || main.currentSrc || main.src, alt: main.alt }];
    let i = Math.max(0, thumbs.findIndex(a => a.hasAttribute('aria-current')));
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.className = 'zoom';
      dlg.innerHTML = '<button class="zoom__close" type="button" data-zoom-close aria-label="Zamknij powiększenie"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg></button>'
        + '<button class="zoom__nav zoom__nav--prev" type="button" data-zoom-step="-1" aria-label="Poprzednie zdjęcie"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg></button>'
        + '<button class="zoom__nav zoom__nav--next" type="button" data-zoom-step="1" aria-label="Następne zdjęcie"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>'
        + '<p class="zoom__count" aria-live="polite"></p>';
      // obraz tworzony w skrypcie (bez pustego <img> w kodzie), wstawiony między strzałki
      const el = document.createElement('img');
      el.className = 'zoom__img';
      dlg.querySelector('.zoom__nav--next')!.before(el);
      document.body.append(dlg);
    }
    const d = dlg;
    const img = d.querySelector<HTMLImageElement>('.zoom__img')!;
    const count = d.querySelector<HTMLElement>('.zoom__count')!;
    const show = (n: number) => {
      i = (n + shots.length) % shots.length;
      img.src = shots[i].src;
      img.alt = shots[i].alt;
      count.textContent = shots.length > 1 ? `${i + 1} / ${shots.length}` : '';
      fadeIn(img);
    };
    d.querySelectorAll<HTMLElement>('.zoom__nav').forEach(b => { b.hidden = shots.length < 2; });
    d.onclick = e => {
      const t = e.target as Element;
      const step = t.closest<HTMLElement>('[data-zoom-step]');
      if (step) show(i + Number(step.dataset.zoomStep));
      else if (t === d || t.closest('[data-zoom-close]')) d.close();
    };
    d.onkeydown = e => {
      if (shots.length < 2) return;
      if (e.key === 'ArrowRight') show(i + 1);
      if (e.key === 'ArrowLeft') show(i - 1);
    };
    show(i);
    d.showModal();
  };
  root.addEventListener('click', e => {
    const hit = (e.target as Element).closest?.('[data-gallery-zoom], [data-gallery-item] .media');
    const item = hit?.closest<HTMLElement>('[data-gallery-item]');
    if (item && typeof HTMLDialogElement !== 'undefined') zoom(item);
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
