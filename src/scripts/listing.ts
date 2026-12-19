// Filtry i sortowanie listy mebli w przeglądarce (dane w atrybutach data-* kart).
// Parametry w adresie: pokoj, typ, kolekcja, front, korpus (wiele wartości po przecinku), dostawa=72h, sort.
// Tylko atrybuty i kolejność węzłów — bez czytania układu.

const MULTI = ['pokoj', 'typ', 'kolekcja', 'front', 'korpus'] as const;
const FILTER_KEYS = [...MULTI, 'dostawa', 'sort'];

type Filters = { multi: Record<string, string[]>; dostawa: boolean; sort: string };

function readUrl(): Filters {
  const sp = new URLSearchParams(location.search);
  const multi: Record<string, string[]> = {};
  for (const k of MULTI) multi[k] = sp.getAll(k).flatMap(v => v.split(',')).map(s => s.trim()).filter(Boolean);
  return { multi, dostawa: sp.get('dostawa') === '72h', sort: sp.get('sort') ?? '' };
}

function readForm(form: HTMLFormElement): Filters {
  const fd = new FormData(form);
  const multi: Record<string, string[]> = {};
  for (const k of MULTI) multi[k] = fd.getAll(k).map(String);
  return { multi, dostawa: fd.get('dostawa') === '72h', sort: String(fd.get('sort') ?? '') };
}

function writeForm(form: HTMLFormElement, f: Filters) {
  form.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(i => {
    i.checked = i.name === 'dostawa' ? f.dostawa : (f.multi[i.name] ?? []).includes(i.value);
  });
  // zaznaczona opcja schowana pod „Więcej”: rozwiń tę grupę, żeby wybór był widoczny
  form.querySelectorAll<HTMLDetailsElement>('details.filters__more').forEach(d => { if (d.querySelector('input:checked')) d.open = true; });
  const sort = form.querySelector<HTMLSelectElement>('[data-listing-sort]');
  if (sort && f.sort && [...sort.options].some(o => o.value === f.sort)) sort.value = f.sort;
}

function matches(el: HTMLElement, f: Filters) {
  const d = el.dataset;
  const any = (attr: string | undefined, wanted: string[]) => !wanted.length || (attr ?? '').split(' ').some(x => wanted.includes(x));
  return any(d.rooms, f.multi.pokoj)
    && any(d.type, f.multi.typ)
    && any(d.collection, f.multi.kolekcja)
    && finishOk(d.finishes, f.multi.front, f.multi.korpus)
    && (!f.dostawa || d.delivery === '72h');
}

/** Kolor frontu i korpusu w jednym wariancie mebla (pary „front|korpus” z karty). */
function finishOk(pairs: string | undefined, fronts: string[], bodies: string[]) {
  if (!fronts.length && !bodies.length) return true;
  return (pairs ?? '').split(' ').some(pair => {
    const [front, body] = pair.split('|');
    return (!fronts.length || fronts.includes(front)) && (!bodies.length || bodies.includes(body));
  });
}

const SORTERS: Record<string, (a: HTMLElement, b: HTMLElement) => number> = {
  polecane: (a, b) => Number(a.dataset.order) - Number(b.dataset.order),
  szerokosc: (a, b) => Number(a.dataset.width) - Number(b.dataset.width) || SORTERS.polecane(a, b),
  'szerokosc-malejaco': (a, b) => Number(b.dataset.width) - Number(a.dataset.width) || SORTERS.polecane(a, b),
};

const PR = new Intl.PluralRules('pl');

function setupListing(root: HTMLElement) {
  const form = root.querySelector<HTMLFormElement>('[data-listing-form]');
  const list = root.querySelector<HTMLElement>('[data-listing-list]');
  const count = root.querySelector<HTMLElement>('[data-listing-count]');
  const empty = root.querySelector<HTMLElement>('[data-listing-empty]');
  const toggle = root.querySelector<HTMLButtonElement>('[data-listing-toggle]');
  const more = root.querySelector<HTMLButtonElement>('[data-listing-more]');
  if (!form || !list) return;
  const items = [...list.querySelectorAll<HTMLElement>('[data-listing-item]')];
  const forms = JSON.parse(count?.dataset.forms ?? '{}');
  root.classList.add('listing--js');

  if (toggle) {
    toggle.hidden = false;
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(open));
      form.classList.toggle('is-open', open);
    });
  }

  // „Pokaż więcej”: lista pokazuje po PAGE pasujących mebli (wcześniej wszystkie naraz: 469 kart na /meble/).
  // Wszystkie karty zostają w kodzie strony; filtry i sortowanie działają na całym katalogu.
  const PAGE = 24;
  let limit = PAGE;
  let matched = new Set<HTMLElement>(items);
  const paint = () => {
    let i = 0;
    for (const el of list.children as HTMLCollectionOf<HTMLElement>) {
      if (!matched.has(el)) { el.hidden = true; continue; }
      el.hidden = i >= limit;
      i++;
    }
    if (more) {
      const rest = matched.size - limit;
      more.hidden = rest <= 0;
      more.textContent = `Pokaż więcej (${rest > PAGE ? `${PAGE} z ${rest}` : rest})`;
    }
  };
  more?.addEventListener('click', () => {
    const first = [...list.children].filter(el => matched.has(el as HTMLElement))[limit] as HTMLElement | undefined;
    limit += PAGE;
    paint();
    first?.querySelector<HTMLAnchorElement>('a')?.focus({ preventScroll: true });
  });

  const apply = (f: Filters, { updateUrl = true } = {}) => {
    let shown = 0;
    matched = new Set();
    for (const el of items) {
      const ok = matches(el, f);
      if (ok) { matched.add(el); shown++; }
    }
    const sorter = SORTERS[f.sort] ?? SORTERS.polecane;
    const sorted = [...items].sort(sorter);
    if (sorted.some((el, i) => list.children[i] !== el)) list.append(...sorted);
    limit = PAGE;
    paint();
    if (count) {
      const tpl = forms[PR.select(shown)] ?? forms.many ?? '{n}';
      const text = tpl.replace('{n}', String(shown));
      if (count.textContent !== text) count.textContent = text;
    }
    if (empty) empty.hidden = shown > 0;
    if (updateUrl) {
      const sp = new URLSearchParams(location.search);
      FILTER_KEYS.forEach(k => sp.delete(k));
      for (const k of MULTI) if (f.multi[k].length) sp.set(k, f.multi[k].join(','));
      if (f.dostawa) sp.set('dostawa', '72h');
      if (f.sort && f.sort !== 'polecane') sp.set('sort', f.sort);
      const qs = sp.toString().replace(/%2C/g, ',');
      history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
      markNoindex(!!qs);
    }
  };

  paint();
  const fromUrl = readUrl();
  const hasParams = FILTER_KEYS.some(k => new URLSearchParams(location.search).has(k));
  if (hasParams) {
    writeForm(form, fromUrl);
    apply(readForm(form), { updateUrl: false });
    markNoindex(true);
  }

  form.addEventListener('change', () => apply(readForm(form)));
  form.addEventListener('submit', e => {
    e.preventDefault();
    apply(readForm(form));
  });
  const clear = () => {
    form.reset();
    // reset() przywraca stan z HTML — jawnie kolejność „Polecane”
    writeForm(form, { multi: { pokoj: [], typ: [], kolekcja: [], front: [], korpus: [] }, dostawa: false, sort: 'polecane' });
    apply(readForm(form));
  };
  root.querySelectorAll('[data-listing-clear]').forEach(b => b.addEventListener('click', e => { e.preventDefault(); clear(); }));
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
