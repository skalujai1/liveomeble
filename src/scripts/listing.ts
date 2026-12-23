// Filtry i sortowanie listy mebli w przeglądarce (dane w atrybutach data-* kart).
// Parametry w adresie: klucze ATTR (wiele wartości po przecinku), szer (szerokość do, w cm), sort.
// Tylko atrybuty i kolejność węzłów — bez czytania układu.

/** Pole filtra → atrybut data-* karty; kolory frontu i korpusu są razem, parami, w data-finishes. */
const ATTR: Record<string, string> = { rozmiar: 'size', pokoj: 'rooms', typ: 'type', kolekcja: 'collection', front: 'finishes', korpus: 'finishes', pojemnik: 'storage', dostawa: 'delivery' };
const MULTI = Object.keys(ATTR);
const FILTER_KEYS = [...MULTI, 'szer', 'sort'];

type Filters = { multi: Record<string, string[]>; width: number; sort: string };
/** Szerokość wpisana ręcznie („92”, „92,5 cm”); 0 = bez ograniczenia. */
const cm = (v: unknown) => Math.max(0, parseFloat(String(v ?? '').replace(',', '.')) || 0);
const cmText = (n: number) => String(n).replace('.', ',');

function readUrl(): Filters {
  const sp = new URLSearchParams(location.search);
  const multi: Record<string, string[]> = {};
  for (const k of MULTI) multi[k] = sp.getAll(k).flatMap(v => v.split(',')).map(s => s.trim()).filter(Boolean);
  return { multi, width: cm(sp.get('szer')), sort: sp.get('sort') ?? '' };
}

function readForm(form: HTMLFormElement): Filters {
  const fd = new FormData(form);
  const multi: Record<string, string[]> = {};
  for (const k of MULTI) multi[k] = fd.getAll(k).map(String);
  return { multi, width: cm(fd.get('szer')), sort: String(fd.get('sort') ?? '') };
}

function writeForm(form: HTMLFormElement, f: Filters) {
  form.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(i => { i.checked = (f.multi[i.name] ?? []).includes(i.value); });
  (form.elements.namedItem('szer') as HTMLInputElement).value = f.width ? cmText(f.width) : '';
  // zaznaczona opcja schowana pod „Więcej”: rozwiń tę grupę, żeby wybór był widoczny
  form.querySelectorAll<HTMLDetailsElement>('details.filters__more').forEach(d => { if (d.querySelector('input:checked')) d.open = true; });
  const sort = form.elements.namedItem('sort') as HTMLSelectElement | null; // pole stoi nad kartami, poza formularzem (form=)
  if (sort && f.sort && [...sort.options].some(o => o.value === f.sort)) sort.value = f.sort;
}

/** Wartości mebla w grupie filtrów; kolor frontu tylko z wariantów z wybranym korpusem i odwrotnie. */
function values(el: HTMLElement, key: string, f: Filters) {
  const all = (el.dataset[ATTR[key]] ?? '').split(' ');
  if (ATTR[key] !== 'finishes') return all;
  const i = key === 'front' ? 0 : 1, other = f.multi[i ? 'front' : 'korpus'];
  return all.map(pair => pair.split('|')).filter(p => !other.length || other.includes(p[1 - i])).map(p => p[i]);
}

function matches(el: HTMLElement, f: Filters) {
  return MULTI.every(k => !f.multi[k].length || values(el, k, f).some(v => f.multi[k].includes(v)))
    && (!f.width || (!!el.dataset.width && Number(el.dataset.width) <= f.width)); // mebel bez podanych wymiarów odpada
}

/** Kolor frontu i korpusu w jednym wariancie mebla (pary „front|korpus” z karty). */
function finishOk(pairs: string | undefined, fronts: string[], bodies: string[]) {
  if (!fronts.length && !bodies.length) return true;
  return (pairs ?? '').split(' ').some(pair => {
    const [front, body] = pair.split('|');
    return (!fronts.length || fronts.includes(front)) && (!bodies.length || bodies.includes(body));
  });
}

/** Cena (z promocją) albo szerokość z karty; mebel bez tej liczby idzie na koniec przy obu kierunkach. */
const by = (key: 'price' | 'width', dir: 1 | -1) => (a: HTMLElement, b: HTMLElement) => {
  const [x, y] = [a, b].map(el => (el.dataset[key] ? Number(el.dataset[key]) : null));
  return (x === null ? 1 : 0) - (y === null ? 1 : 0) || dir * ((x ?? 0) - (y ?? 0)) || SORTERS.polecane(a, b);
};
const SORTERS: Record<string, (a: HTMLElement, b: HTMLElement) => number> = {
  polecane: (a, b) => Number(a.dataset.order) - Number(b.dataset.order),
  cena: by('price', 1),
  'cena-malejaco': by('price', -1),
  szerokosc: by('width', 1),
  'szerokosc-malejaco': by('width', -1),
};

type Base = { src: string; srcset: string; alt: string; href: string; price: Element | null; dataPrice: string | undefined; promo: string | undefined; off: string; second: boolean };
const base = new WeakMap<HTMLElement, Base>();
/**
 * Filtr koloru: karta pokazuje ten kolor mebla, który pasuje do filtra (zdjęcie, cena i link), a nie zawsze pierwszy.
 * Dane kolorów niosą <template data-look> w karcie (ProductCard). Bez filtra wraca kolor domyślny.
 */
function showLook(card: HTMLElement, f: Filters) {
  const looks = card.querySelectorAll<HTMLTemplateElement>('template[data-look]');
  if (!looks.length) return;
  const fits = (pair: string | undefined) => finishOk(pair, f.multi.front, f.multi.korpus);
  const look = fits(card.dataset.finishes?.split(' ')[0]) ? null : [...looks].find(t => fits(t.dataset.finish)) ?? null;
  if ((card.dataset.shown ?? '') === (look?.dataset.look ?? '')) return;
  const img = card.querySelector<HTMLImageElement>('.media__img');
  const link = card.querySelector<HTMLAnchorElement>('.product-card__link');
  const badge = card.querySelector<HTMLElement>('[data-promo-badge]');
  if (!img || !link) return;
  if (!base.has(card)) {
    base.set(card, {
      src: img.getAttribute('src')!, srcset: img.srcset, alt: img.alt, href: link.getAttribute('href')!, price: card.querySelector('.price'),
      dataPrice: card.dataset.price, promo: card.dataset.promo, off: badge?.textContent ?? '', second: card.classList.contains('product-card--flip'),
    });
  }
  const b = base.get(card)!;
  const setPrice = (el: Element | null) => { const now = card.querySelector('.price'); if (el && now && now !== el) now.replaceWith(el); };
  if (!look) {
    img.srcset = b.srcset; img.src = b.src; img.alt = b.alt;
    link.setAttribute('href', b.href);
    setPrice(b.price);
    if (b.dataPrice === undefined) delete card.dataset.price; else card.dataset.price = b.dataPrice;
    card.dataset.promo = b.promo ?? '0';
    if (badge) { badge.textContent = b.off; badge.hidden = b.promo !== '1'; }
    delete card.dataset.shown;
  } else {
    const d = look.dataset, dir = b.src.slice(0, b.src.lastIndexOf('/') + 1);
    const widths = (d.widths ?? '').split(',').map(Number);
    img.srcset = widths.map(w => `${dir}${d.key}-${w}.webp ${w}w`).join(', ');
    img.src = `${dir}${d.key}-${widths.reduce((x, w) => (Math.abs(w - 1000) < Math.abs(x - 1000) ? w : x), widths[0])}.webp`;
    img.alt = d.alt ?? b.alt;
    link.setAttribute('href', `${b.href.split('?')[0]}?kolor=${d.look}`);
    const own = look.content.querySelector('.price')?.cloneNode(true) as HTMLElement | undefined;
    setPrice(own ?? b.price);
    if (d.price) card.dataset.price = d.price; else delete card.dataset.price;
    card.dataset.promo = d.off ? '1' : '0';
    if (badge) { badge.textContent = d.off ? `−${d.off}%` : ''; badge.hidden = !d.off; }
    // promocja, która skończyła się po zbudowaniu strony: ceny poprawia skrypt PriceBlock.astro (bez importu, żeby ten plik
    // dalej wklejał się w stronę, zob. src/lib/build-perf.mjs)
    if (own) card.dispatchEvent(new CustomEvent('liveo:cena', { bubbles: true }));
    card.dataset.shown = d.look;
  }
  // drugie ujęcie (otwarte drzwi) jest w kolorze domyślnym
  card.classList.toggle('product-card--flip', b.second && !look);
}

const PR = new Intl.PluralRules('pl');

function setupListing(root: HTMLElement) {
  const form = root.querySelector<HTMLFormElement>('[data-listing-form]');
  const list = root.querySelector<HTMLElement>('[data-listing-list]');
  const count = root.querySelector<HTMLElement>('[data-listing-count]');
  const empty = root.querySelector<HTMLElement>('[data-listing-empty]');
  const toggle = root.querySelector<HTMLButtonElement>('[data-listing-toggle]');
  const more = root.querySelector<HTMLButtonElement>('[data-listing-more]');
  const status = root.querySelector<HTMLElement>('[data-listing-status]');
  const active = root.querySelector<HTMLElement>('[data-listing-active]');
  const submit = root.querySelector<HTMLButtonElement>('[data-listing-submit]');
  if (!form || !list) return;
  const items = [...list.querySelectorAll<HTMLElement>('[data-listing-item]')];
  const forms = JSON.parse(count?.dataset.forms ?? '{}');
  const T = JSON.parse(root.dataset.texts ?? '{}') as { open: string; apply: string; remove: string; status: string; clear: string; width: string };
  const countText = (n: number) => (forms[PR.select(n)] ?? forms.many ?? '{n}').replace('{n}', String(n));
  root.classList.add('listing--js');

  const setOpen = (open: boolean) => {
    toggle?.setAttribute('aria-expanded', String(open));
    form.classList.toggle('is-open', open);
  };
  toggle?.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    setOpen(open);
    if (open) root.scrollIntoView({ block: 'start' }); // przycisk bywa przy dole ekranu, a panel otwiera się pod nim
  });
  /** Gdzie idzie fokus, gdy znika klikany przycisk: „Filtry” na telefonie, pierwsze pole filtrów na komputerze. */
  const home = () => (toggle?.offsetParent ? toggle : form.querySelector<HTMLElement>('input[type=checkbox]:enabled'));

  // Wybrane filtry nad kartami: nazwa i krzyżyk; przy kolorach i materacu także nazwa grupy, bo dekor bywa ten sam,
  // a „140 cm” to nie szerokość mebla. Od dwóch filtrów także „Wyczyść filtry”.
  const chips = (inputs: HTMLInputElement[]) => {
    if (!active) return;
    active.hidden = !inputs.length;
    active.replaceChildren(...inputs.map(input => {
      const name = input.name === 'szer' ? T.width.replace('{n}', cmText(cm(input.value)))
        : input.closest('label')?.querySelector('span:last-child')?.firstChild?.textContent?.trim() ?? input.value; // dalej w tym samym polu stoi liczba mebli
      const group = input.closest('fieldset')?.querySelector('legend')?.textContent?.trim();
      const label = group && /^(front|korpus|rozmiar)$/.test(input.name) ? `${group}: ${name}` : name;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'listing__chip';
      chip.setAttribute('aria-label', T.remove.replace('{label}', label));
      chip.append(label);
      chip.insertAdjacentHTML('beforeend', '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>');
      chip.addEventListener('click', () => {
        const i = [...active.children].indexOf(chip);
        if (input.name === 'szer') input.value = ''; else input.checked = false;
        apply(readForm(form));
        // fokus zostaje na pasku: następny filtr
        const left = active.querySelectorAll<HTMLElement>('.listing__chip');
        (left[Math.min(i, left.length - 1)] ?? home())?.focus({ preventScroll: true });
      });
      return chip;
    }));
    if (inputs.length < 2) return;
    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'btn btn--text';
    all.textContent = T.clear;
    all.addEventListener('click', () => { clear(); home()?.focus({ preventScroll: true }); });
    active.append(all);
  };

  /** Liczby przy opcjach: ile mebli zostanie, gdy w tej grupie wybrać tylko tę opcję. Bez mebli: opcja wyłączona. */
  const counts = (f: Filters) => {
    for (const key of MULTI) {
      const boxes = form.querySelectorAll<HTMLInputElement>(`input[name="${key}"]`);
      if (!boxes.length) continue;
      const rest = { ...f, multi: { ...f.multi, [key]: [] } }, n = new Map<string, number>();
      for (const el of items) if (matches(el, rest)) for (const v of new Set(values(el, key, f))) n.set(v, (n.get(v) ?? 0) + 1);
      boxes.forEach(box => {
        const c = n.get(box.value) ?? 0;
        box.closest('label')!.querySelector('small')!.textContent = String(c);
        box.disabled = !c && !box.checked && box !== document.activeElement; // wyłączone pole gubi fokus
      });
    }
  };

  // „Pokaż więcej”: lista pokazuje po PAGE pasujących mebli (wcześniej wszystkie naraz: 469 kart na /meble/).
  // Wszystkie karty zostają w kodzie strony; filtry i sortowanie działają na całym katalogu.
  const PAGE = 24;
  let limit = Number(history.state?.limit) || PAGE; // po odświeżeniu i „Wstecz” wraca tyle kart, ile było rozwiniętych
  let matched = new Set<HTMLElement>(items);
  const paint = () => {
    let i = 0;
    for (const el of list.children as HTMLCollectionOf<HTMLElement>) {
      if (!matched.has(el)) { el.hidden = true; continue; }
      el.hidden = i >= limit;
      i++;
    }
    const rest = matched.size > limit;
    if (more) more.hidden = !rest;
    if (status) {
      status.hidden = matched.size <= PAGE;
      status.textContent = T.status.replace('{shown}', String(Math.min(limit, matched.size))).replace('{total}', countText(matched.size));
    }
  };
  more?.addEventListener('click', () => {
    const first = [...list.children].filter(el => matched.has(el as HTMLElement))[limit] as HTMLElement | undefined;
    limit += PAGE;
    history.replaceState({ ...history.state, limit }, '');
    paint();
    first?.querySelector<HTMLAnchorElement>('a')?.focus({ preventScroll: true });
  });

  let last: Filters;
  const apply = (f: Filters, { updateUrl = true } = {}) => {
    last = f;
    let shown = 0;
    matched = new Set();
    for (const el of items) {
      const ok = matches(el, f);
      if (ok) { matched.add(el); shown++; showLook(el, f); }
    }
    const sorter = SORTERS[f.sort] ?? SORTERS.polecane;
    const sorted = [...items].sort(sorter);
    if (sorted.some((el, i) => list.children[i] !== el)) list.append(...sorted);
    if (updateUrl) limit = PAGE;
    paint();
    const text = countText(shown);
    if (count && count.textContent !== text) count.textContent = text;
    if (submit) { submit.textContent = T.apply.replace('{count}', text); submit.disabled = !shown; }
    // po wyborze najpierw nowa lista na ekranie, liczby przy opcjach zaraz po niej: na telefonie dotknięcie nie czeka na liczenie
    if (updateUrl) requestAnimationFrame(() => setTimeout(() => { if (f === last) counts(f); }));
    else counts(f);
    const on = [...form.querySelectorAll<HTMLInputElement>('input')].filter(i => (i.name === 'szer' ? f.width : i.checked));
    chips(on);
    const label = toggle?.querySelector('[data-listing-toggle-label]');
    if (label) label.textContent = on.length ? `${T.open} (${on.length})` : T.open;
    if (empty) empty.hidden = shown > 0;
    if (updateUrl) {
      const sp = new URLSearchParams(location.search);
      FILTER_KEYS.forEach(k => sp.delete(k));
      for (const k of MULTI) if (f.multi[k].length) sp.set(k, f.multi[k].join(','));
      if (f.width) sp.set('szer', String(f.width));
      if (f.sort && f.sort !== 'polecane') sp.set('sort', f.sort);
      const qs = sp.toString().replace(/%2C/g, ',');
      history.replaceState({ ...history.state, limit }, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
      markNoindex(!!qs);
    }
  };

  paint();
  if (submit) submit.textContent = T.apply.replace('{count}', countText(items.length));
  const fromUrl = readUrl();
  const hasParams = FILTER_KEYS.some(k => new URLSearchParams(location.search).has(k));
  if (hasParams) {
    writeForm(form, fromUrl);
    apply(readForm(form), { updateUrl: false });
    markNoindex(true);
  }

  form.addEventListener('change', e => {
    const t = e.target as HTMLInputElement;
    if (t.name === 'szer') return; // liczy się przy wpisywaniu; drugi raz przy wyjściu z pola podmieniłby pasek filtrów pod palcem
    apply(readForm(form));
    // Komputer: kolumna filtrów jest dużo dłuższa niż wyniki; gdy zostały nad oknem, wróć do nich (nie przy wyborze klawiaturą)
    if (!toggle?.offsetParent && !t.matches(':focus-visible') && list.getBoundingClientRect().bottom < innerHeight / 2) root.scrollIntoView({ block: 'start' });
  });
  let typing = 0;
  (form.elements.namedItem('szer') as HTMLInputElement).addEventListener('input', () => { clearTimeout(typing); typing = window.setTimeout(() => apply(readForm(form)), 400); });
  root.querySelector('[data-listing-sort]')?.addEventListener('change', () => apply(readForm(form)));
  // „Pokaż N mebli” w panelu na telefonie: zwija filtry i wraca do początku listy
  form.addEventListener('submit', e => {
    e.preventDefault();
    apply(readForm(form));
    setOpen(false);
    toggle?.focus({ preventScroll: true });
    root.scrollIntoView({ block: 'start' });
  });
  const clear = () => {
    form.reset();
    // reset() przywraca stan z HTML — jawnie kolejność „Polecane”
    writeForm(form, { multi: {}, width: 0, sort: 'polecane' });
    apply(readForm(form));
  };
  root.querySelectorAll('[data-listing-clear]').forEach(b => b.addEventListener('click', e => {
    e.preventDefault();
    clear();
    // przycisk z pustej listy właśnie zniknął
    if (empty?.contains(b)) (toggle?.offsetParent ? toggle : list.querySelector<HTMLElement>('[data-listing-item]:not([hidden]) .product-card__link'))?.focus();
  }));
}

/** Adres z parametrami filtrów nie powinien trafić do indeksu (canonical i tak wskazuje stronę bazową). */
function markNoindex(on: boolean) {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'robots';
    document.head.append(meta);
  }
  meta.dataset.original ??= meta.content;
  meta.content = on ? 'noindex, follow' : meta.dataset.original;
}

export function initListings() {
  document.querySelectorAll<HTMLElement>('[data-listing]').forEach(setupListing);
}
