// Wyszukiwarka w nagłówku: jedno pole na meble i salony. Kod pocztowy (np. 35-060) wysyła formularz do „Gdzie kupić”,
// nazwa, symbol albo kolor („DT04”, „biała komoda”) od razu pokazuje pasujące meble z miniaturami, a ogólne hasło
// („komody”, „dante”, „promocje”) zaczyna się od przejścia do listy. Dopasowanie słów: src/lib/search-words.ts.
// Indeks /data/szukaj.json (src/pages/data/szukaj.json.ts) pobiera się przy pierwszym otwarciu. Ctrl/Cmd+K otwiera pole.
import { LOCALE } from '../i18n/locale.js';
import { polishCity, postcodeIn } from '../lib/locator.js';
import { findWords, hay, norm, wordsOf } from '../lib/search-words';

type Raw = { n: string; u: string; i: string; d: string; a: string; v?: [label: string, codes: string, kolor: string, img: string][]; m: string; o: string; w: number; t: string; k: string };
type Item = Raw & { s: string; type: string; name: string; looks: string[] };
type Page = { l: string; u: string; t?: string; names: string[][] };

/** „komodę” i „komod” to „komoda”, ale „biuro” to nie „biurko”. */
const same = (t: string, w: string) => t === w || (w.startsWith(t) ? t.length > 3 && w.length - t.length < 2 : t.length > 3 && w.length <= t.length && w.startsWith(t.slice(0, -1)));
/** Jak dobrze zapytanie pasuje do nazwy strony: 3 = to ta nazwa, 2 = w odmianie, 1 = jej część („rtv”), 0 = wcale. */
const fit = (q: string[], name: string[]) => {
  if (!q.every(t => name.some(w => same(t, w)))) return 0;
  return q.length < name.length ? 1 : q.every(t => name.includes(t)) ? 3 : 2;
};
const PR = new Intl.PluralRules('pl');

export function initSearch() {
  const form = document.getElementById('naglowek-szukaj') as (HTMLFormElement & { showPopover?: () => void }) | null;
  const input = form?.querySelector<HTMLInputElement>('input[name="kod"]');
  const box = form?.querySelector<HTMLElement>('[data-search-results]');
  const status = form?.querySelector<HTMLElement>('[data-search-status]');
  if (!form || !input || !box || !status) return;

  const forms = JSON.parse(form.dataset.forms ?? '{}') as Record<string, string>;
  const countText = (n: number) => (forms[PR.select(n)] ?? forms.many ?? '{n}').replace('{n}', String(n));

  let items: Item[] | null = null, pages: Page[] = [], cities: string[] = [], every = '';
  let loading: Promise<void> | null = null;
  const load = () => (loading ??= fetch('/data/szukaj.json')
    .then(r => r.json())
    .then((d: { meble: Raw[]; miasta: string[]; strony: (Omit<Page, 'names'> & { k: string })[] }) => {
      cities = d.miasta;
      pages = d.strony.map(p => ({ ...p, names: p.k.split(',').map(wordsOf) }));
      items = d.meble.map(x => {
        const looks = [[x.d, x.a], ...(x.v ?? [])].map(v => hay(`${v[0]} ${v[1]}`));
        return { ...x, type: hay(x.t), name: hay(x.n), looks, s: hay([x.n, x.t, x.k, ...looks].join(' ')) };
      });
    })
    .catch(() => { loading = null; }));

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') => {
    const e = document.createElement(tag); e.className = cls; if (text) e.textContent = text; return e;
  };

  const render = async () => {
    const q = input.value.trim(), code = postcodeIn(q, LOCALE !== 'pl');
    if (q && !code && !items) {
      await load();
      if (input.value.trim() !== q) return;
    }
    box.replaceChildren();
    status.textContent = '';
    if (!q) return;
    // czytnik słyszy to, co widać: liczbę mebli albo propozycje i komunikaty
    const say = (text = [...box.children].map(x => x.textContent).join(', ')) => { status.textContent = text; };
    const link = (text: string, href: string) => { const a = el('a', 'site-search__postcode', text); a.href = href; box.append(a); };
    if (code) {
      const b = el('button', 'site-search__postcode', `Pokaż salony przy ${q}`);
      b.type = 'submit';
      box.append(b);
      return say();
    }
    if (!items) {
      box.append(el('p', 'site-search__empty', 'Nie udało się wczytać mebli. Spróbuj ponownie.'));
      return say();
    }
    // miasto („Kraków”, „salon Rzeszów”, „Warschau”): link do salonów; początek nazwy i odmiana („w Krakowie”) tylko wtedy,
    // gdy nie pasuje żaden mebel
    const town = norm(polishCity(norm(q.split(',')[0]).replace(/\bwlkp?$/, 'wielk').replace(/^(?:(?:w|we|in|en|salon\w*|sklep\w*|mebl\w*|mobelh\w*|store\w*|showroom\w*|tienda\w*) )+/, '')));
    const towns = (list: string[]) => list.slice(0, 4).forEach(c => link(`Pokaż salony: ${c}`, `/gdzie-kupic/?kod=${encodeURIComponent(c)}`));
    const exact = cities.filter(c => norm(c) === town);
    towns(exact);
    // ogólne hasło: przejście do rodzaju mebli, kolekcji albo pomieszczenia
    const words = wordsOf(q);
    const lists = exact.length ? [] : pages.map(p => ({ p, n: Math.max(...p.names.map(x => fit(words, x))) }));
    const top = Math.max(0, ...lists.map(x => x.n)), first = top ? lists.filter(x => x.n === top).slice(0, 3).map(x => x.p) : [];
    first.forEach(p => link(p.l, p.u));

    const { hits: found, score, width } = findWords(q, items, !exact.length);
    const far = (it: Item) => (it.w && it.w <= width ? 0 : 1000) + Math.abs(it.w - width);
    const hits = found
      .map(it => {
        // kolor z zapytania: ten, którego nazwa ma najwięcej wpisanych słów, przy remisie domyślny
        const n = it.looks.map(score), best = Math.max(...n);
        return { it, v: it.v?.[n.indexOf(best) - 1], rank: (first.some(p => p.t === it.t) ? 4 : 0) + 3 * score(it.type) + 2 * score(it.name) + best };
      })
      .sort((a, b) => b.rank - a.rank || (width ? far(a.it) - far(b.it) : 0));
    if (!hits.length) {
      const stem = town.replace(/(iu|ach|ie|u|i|y)$/, '');
      if (!box.childElementCount && town.length > 2) towns(cities.filter(c => norm(c).startsWith(town) || (stem.length > 3 && norm(c).startsWith(stem) && norm(c).length - stem.length < 4)));
      if (!box.childElementCount) {
        const p = el('p', 'site-search__empty', `Brak mebli dla „${q}”. Wpisz nazwę kolekcji, rodzaj albo symbol, np. DT04, albo kod pocztowy.`);
        const a = el('a', 'link', 'Zobacz wszystkie meble');
        a.href = '/meble/';
        p.append(' ', a);
        box.append(p);
      }
      return say();
    }
    say(countText(hits.length));
    const ul = el('ul', 'site-search__list');
    for (const { it, v } of every === q ? hits : hits.slice(0, 6)) {
      const li = el('li', '');
      const a = el('a', 'site-search__item');
      a.href = v ? `${it.u}?kolor=${encodeURIComponent(v[2])}` : it.u;
      const pic = el('span', 'site-search__thumb');
      if (it.i) { const img = new Image(); img.src = v?.[3] ?? it.i; img.alt = ''; img.loading = 'lazy'; pic.append(img); }
      const txt = el('span', 'site-search__text');
      txt.append(el('b', '', it.n), el('small', '', [it.m, v?.[0] ?? it.o].filter(Boolean).join(' · ')));
      a.append(pic, txt);
      li.append(a);
      ul.append(li);
    }
    box.append(ul);
    if (hits.length > 6 && every !== q) {
      const b = el('button', 'site-search__postcode', `Pokaż wszystkie: ${countText(hits.length)}`);
      b.type = 'button';
      b.addEventListener('click', () => expand(q, 6));
      box.append(b);
    }
  };

  const expand = (q: string, i: number) => { every = q; void render(); box.querySelectorAll<HTMLElement>('.site-search__item')[i]?.focus(); };

  let t = 0;
  input.addEventListener('input', () => { clearTimeout(t); t = window.setTimeout(render, 110); });
  input.addEventListener('focus', () => void load(), { once: true });
  form.addEventListener('submit', async e => {
    const q = input.value.trim(), code = postcodeIn(q, LOCALE !== 'pl');
    if (code) input.value = code;
    if (!q || code) return; // kod pocztowy: zwykła wysyłka do „Gdzie kupić”
    e.preventDefault();
    // Enter otwiera to, co pasuje do obecnego zapytania: przejście do listy albo jedyny mebel; z kilku pozycji wybiera klient
    clearTimeout(t);
    await render();
    const links = box.querySelectorAll<HTMLAnchorElement>('a');
    if (input.value.trim() !== q || !links.length || box.querySelector('.site-search__empty')) return;
    const lists = box.querySelectorAll('a.site-search__postcode').length;
    if (lists > 1) links[0].focus();
    else if (!lists && links.length > 1) expand(q, 0);
    else location.href = links[0].href;
  });
  // strzałki: z pola do wyników i między wynikami
  form.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const links = [...box.querySelectorAll<HTMLAnchorElement>('a')];
    if (!links.length) return;
    const i = links.indexOf(document.activeElement as HTMLAnchorElement);
    e.preventDefault();
    if (e.key === 'ArrowDown') links[Math.min(i + 1, links.length - 1)].focus();
    else if (i <= 0) input.focus();
    else links[i - 1].focus();
  });
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && form.showPopover && getComputedStyle(form.previousElementSibling as Element).display !== 'none') {
      e.preventDefault();
      try { form.showPopover(); } catch { /* już otwarte */ }
      input.focus();
    }
  });
}
