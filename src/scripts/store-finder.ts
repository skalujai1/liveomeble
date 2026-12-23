// Wyszukiwarka sklepów partnerskich w przeglądarce (kod pocztowy → najbliższe sklepy).
// Kod pocztowy i lokalizacja nie są nigdzie wysyłane: dane sklepów i okręgów pocztowych
// pobieramy w całości (/data/*.json), a odległości liczy src/lib/locator.js.

import { REGION_API } from '../config';
import { INTL, LOCALE } from '../i18n/locale.js';
import { lookupCity, lookupPostcode, lookupPostcodeExact, nearestResellers, postcodeIn } from '../lib/locator.js';
import { rememberPostcode } from '../lib/postcode-guess';

type Store = {
  id: string; name: string; address: string; city: string; district?: string; postcode: string; country: string; voivodeship: string;
  lat: number; lng: number; phone: string | null; email: string | null; collections: string[]; offer: string | null; approx: boolean;
  services: Record<string, boolean>; openingHours: string | null; distanceKm?: number;
  /** Kolekcje ze sklepu internetowego salonu: kolekcja → jej strona w sklepie ('' = nie znamy pewnego adresu); no = wyszukiwanie nic nie znalazło. */
  web?: { site: string; has: Record<string, string>; no: string[] };
};
type Texts = {
  errors: Record<string, string>;
  ipHint: { text: string; action: string; dismiss: string };
  geoLoading: string;
  item: Record<string, any>;
  title: string; titleWithPlace: string; resultsAnnounce: string; resultsAnnounceNone: string;
  stores: { one: string; few: string; many: string };
  myLocation: string;
  collectionNames: Record<string, string>;
  headingLevel: number;
};

const NEARBY_KM = 60;
/** Mebel z wizualizacji doradcy (?m=kolekcja|nazwa|/produkt/…/): salon z wszystkimi kolekcjami albo który mebel gdzie. */
type Piece = { c: string; name: string; url: string };
/** Promień, w którym szukamy salonów z kolekcjami mebli z wizualizacji (sklepy internetowe salonów). */
const PIECES_KM = 150;
const readPieces = (sp: URLSearchParams, names: Record<string, string>): Piece[] =>
  sp.getAll('m').slice(0, 6).map(v => {
    const [c = '', name = '', url = ''] = v.split('|').map(x => x.trim());
    return { c: c.toLowerCase(), name: name.slice(0, 80), url: /^\/(?!\/)[\w\/-]{1,200}$/.test(url) ? url : '' }; // adres na tej stronie (też z przedrostkiem kopii i wersji językowej)
  }).filter(p => p.c in names && p.name);
/** Plik danych pobierany raz; po nieudanym pobraniu następna próba pobiera go od nowa. */
const files = new Map<string, Promise<any>>();
const load = (url: string) => {
  if (!files.has(url)) files.set(url, fetch(url).then(r => { if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); }).catch(e => { files.delete(url); throw e; }));
  return files.get(url)!;
};
const loadStores = (): Promise<Store[]> => load('/data/resellers.json');
const loadPostcodes = () => load('/data/postcodes.json');
// Położenie kodów pocztowych okręgu (/data/kody/NN.json, ok. 7 kB): pobierane przy pierwszym wyszukaniu w okręgu.
const loadCodes = (prefix: string) => load(`/data/kody/${prefix}.json`).catch(() => null);
/** Miejscowości z bazy kodów (ok. 30 kB): dopiero gdy ktoś wpisze nazwę zamiast kodu. */
const loadCities = (): Promise<{ city: string; lat: number; lng: number; codes?: number }[]> =>
  load('/data/miasta.json').then((l: [string, number, number, number?][]) => l.map(([city, lat, lng, codes]) => ({ city, lat, lng, codes })));

const PR = new Intl.PluralRules('pl');
const fill = (tpl: string, v: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m));
const km = (n: number) => n.toLocaleString(INTL, { maximumFractionDigits: 1 });

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: (Node | string | null | false)[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c) node.append(c);
  return node;
}
/** Tekst, w którym kod pocztowy nie łamie się na myślniku („36-” i „130” w dwóch wierszach). */
const withCode = (text: string) => text.split(/(\d{2}-\d{3})/).map((x, i) => (i % 2 ? el('span', { class: 'store-finder__code' }, x) : x));

function setupFinder(root: HTMLElement) {
  const form = root.querySelector<HTMLFormElement>('[data-sf-form]')!;
  const input = root.querySelector<HTMLInputElement>('[data-sf-postcode]')!;
  const select = root.querySelector<HTMLSelectElement>('[data-sf-collection]')!;
  const error = root.querySelector<HTMLElement>('[data-sf-error]')!;
  const status = root.querySelector<HTMLElement>('[data-sf-status]')!;
  const results = root.querySelector<HTMLElement>('[data-sf-results]')!;
  const title = root.querySelector<HTMLElement>('[data-sf-title]')!;
  const note = root.querySelector<HTMLElement>('[data-sf-note]')!;
  const list = root.querySelector<HTMLOListElement>('[data-sf-list]')!;
  const moreBtn = root.querySelector<HTMLButtonElement>('[data-sf-more]')!;
  const moreLink = root.querySelector<HTMLAnchorElement>('[data-sf-more-link]');
  const geoWrap = root.querySelector<HTMLElement>('[data-sf-geo-wrap]');
  const geoBtn = root.querySelector<HTMLButtonElement>('[data-sf-geo]');
  const ipHint = root.querySelector<HTMLElement>('[data-sf-ip]');
  const map = root.querySelector<SVGSVGElement>('[data-sf-map] svg');
  const t: Texts = JSON.parse(root.querySelector('[data-sf-texts]')?.textContent || '{}');
  const limit = Number(root.dataset.limit) || 5;
  const syncUrl = root.dataset.syncUrl === '1';
  let all: Store[] = [];
  let shown = 0;
  const pieces = readPieces(new URLSearchParams(location.search), t.collectionNames);
  const piecesBox = pieces.length ? el('div', { class: 'store-finder__pieces', 'aria-live': 'polite' }) : null;
  if (piecesBox) note.after(piecesBox);

  // Przycisk jest widoczny od razu (bez przesunięcia układu); bez JS ukrywa go CSS (.no-js), bez API — tutaj.
  if (geoWrap && !('geolocation' in navigator)) geoWrap.hidden = true;
  const warm = () => { Promise.all([loadStores(), loadPostcodes()]).catch(() => {}); };
  form.addEventListener('focusin', warm, { once: true });
  form.addEventListener('pointerenter', warm, { once: true });

  const showError = (msg: string | null) => {
    error.textContent = msg ?? '';
    error.hidden = !msg;
    if (msg) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  };
  const say = (msg: string) => { status.textContent = msg; };

  const storeItem = (s: Store, collection: string) => {
    const it = t.item;
    const H = `h${Math.min(6, t.headingLevel)}` as 'h3';
    const addr = `${s.address}, ${s.postcode} ${s.city}${s.country === 'SI' ? ', Słowenia' : ''}`;
    const services = Object.entries(s.services).filter(([, on]) => on).map(([k]) => it.services[k]).filter(Boolean);
    const name = (c: string) => t.collectionNames[c] ?? c.toUpperCase();
    // kolekcje alfabetycznie, jak na całej stronie: ze sklepu internetowego salonu, gdy go sprawdziliśmy, inaczej z listy Liveo
    const linkList = (list: string[]) => {
      const span = el('span', { class: 'store__collections-list' });
      [...list].sort((a, b) => name(a).localeCompare(name(b), 'pl')).forEach((c, i) => {
        if (i) span.append(', ');
        span.append(el('a', { href: `/kolekcje/${c}/` }, name(c)));
      });
      return span;
    };
    const web = s.web;
    const mine = pieces.filter(p => web && p.c in web.has);
    const highlight = pieces.length ? (mine.length ? el('p', { class: 'store__highlight store__highlight--web' }, fill(it.piecesInStore, { list: mine.map(p => p.name).join(', ') })) : null)
      : !collection ? null
      : web && collection in web.has ? el('p', { class: 'store__highlight store__highlight--web' }, `${fill(it.webHas, { collection: name(collection) })} `,
        web.has[collection] && el('a', { href: web.has[collection], target: '_blank', rel: 'noopener' }, it.webProof))
      : web?.no.includes(collection) ? el('p', { class: 'store__highlight store__highlight--no' }, fill(it.webNo, { collection: name(collection) }))
      : el('p', { class: 'store__highlight' }, fill(it.highlight, { collection: name(collection) }));
    const route = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr)}`;
    return el('li', { class: 'store', 'data-store-id': s.id },
      el(H, { class: 'store__name' }, s.name),
      s.distanceKm != null && !(s.approx && s.distanceKm < 1) ? el('p', { class: 'store__distance' }, fill(it.distance, { km: km(s.distanceKm) })) : null,
      highlight,
      el('p', { class: 'store__address' }, ...withCode(addr)),
      s.offer ? el('p', { class: 'store__offer' }, s.offer) : null,
      s.approx ? el('p', { class: 'store__approx' }, it.approx) : null,
      web ? el('p', { class: 'store__collections' }, `${it.webList}: `, linkList(Object.keys(web.has)), ' · ', el('a', { href: web.site, target: '_blank', rel: 'noopener' }, it.webSite))
        : s.collections.length < Object.keys(t.collectionNames).length ? el('p', { class: 'store__collections' }, `${it.collections}: `, linkList(s.collections)) : null,
      services.length ? el('p', { class: 'store__services' }, services.join(' · ')) : null,
      s.openingHours ? el('p', { class: 'store__hours' }, `${it.hours}: ${s.openingHours}`) : null,
      el('p', { class: 'store__actions' },
        el('a', { href: route, target: '_blank', rel: 'noopener', 'aria-label': fill(it.routeAria, { name: s.name }) }, it.route),
        s.phone ? el('a', { href: `tel:${s.phone.replace(/\s/g, '')}` }, `${it.phone}: ${s.phone}`) : null,
        s.email ? el('a', { href: `mailto:${s.email}` }, it.email) : null,
      ),
    );
  };

  const renderMore = (collection: string) => {
    const next = all.slice(shown, shown + limit);
    list.append(...next.map(s => storeItem(s, collection)));
    shown += next.length;
    moreBtn.hidden = !!moreLink || shown >= all.length;
    if (map) {
      const ids = new Set(all.slice(0, shown).map(s => s.id));
      map.querySelectorAll<SVGCircleElement>('[data-store-ids]').forEach(c => c.classList.toggle('is-result', c.dataset.storeIds!.split(' ').some(id => ids.has(id))));
      map.classList.add('has-results');
    }
  };

  const markMe = (lat: number, lng: number) => {
    const me = map?.querySelector<SVGCircleElement>('[data-map-me]');
    if (!map || !me) return;
    const d = map.dataset;
    me.setAttribute('cx', ((lng - Number(d.mapLng0)) * Number(d.mapKx)).toFixed(1));
    me.setAttribute('cy', ((Number(d.mapLat0) - lat) * Number(d.mapKy)).toFixed(1));
    me.classList.add('is-visible');
  };

  /** Meble z wizualizacji: najbliższy salon z wszystkimi ich kolekcjami w sklepie internetowym, a gdy go nie ma, dla każdego
   *  mebla najbliższy salon z jego kolekcją. Te salony idą na początek listy, reszta dalej od najbliższego. */
  const planPieces = (stores: Store[]): Store[] => {
    if (!piecesBox) return stores;
    const it = t.item;
    const has = (s: Store, c: string) => !!s.web && c in s.web.has;
    const near = stores.filter(s => s.distanceKm! <= PIECES_KM);
    const cols = [...new Set(pieces.map(p => p.c))];
    const best = near.find(s => cols.every(c => has(s, c))) ?? null;
    const per = pieces.map(p => ({ p, s: best ?? near.find(s => has(s, p.c)) ?? null }));
    const pinned = [...new Set(per.map(x => x.s).filter((s): s is Store => !!s))].sort((a, b) => a.distanceKm! - b.distanceKm!);
    const where = (s: Store) => `${s.city}, ${km(s.distanceKm!)} km`;
    piecesBox.replaceChildren(
      el('p', { class: 'store-finder__pieces-title' }, it.piecesTitle),
      el('p', { class: 'store-finder__pieces-lead' }, best ? fill(it.piecesAll, { name: best.name, city: best.city, km: km(best.distanceKm!) }) : fill(it.piecesSplit, { km: PIECES_KM })),
      el('ul', { class: 'store-finder__pieces-list' }, ...per.map(({ p, s }) => {
        const li = el('li', {}, p.url ? el('a', { href: p.url }, p.name) : p.name);
        if (!s) li.append(': ', fill(it.pieceNone, { km: PIECES_KM, collection: t.collectionNames[p.c] ?? p.c.toUpperCase() }));
        else {
          // jeden salon dla wszystkich: jego nazwa jest już w zdaniu wyżej, przy meblu tylko link do karty na stronie salonu
          if (!best) li.append(': ', el('b', {}, s.name), ` (${where(s)})`);
          const proof = s.web!.has[p.c];
          if (proof) li.append(best ? ': ' : ' · ', el('a', { href: proof, target: '_blank', rel: 'noopener' }, it.webProof));
        }
        return li;
      })),
      el('p', { class: 'store-finder__pieces-note' }, it.piecesNote));
    return [...pinned, ...stores.filter(s => !pinned.includes(s))];
  };

  /** Ostatnie miejsce (kod, miasto albo lokalizacja z przeglądarki): zmiana kolekcji szuka od niego jeszcze raz. */
  let last: { point: { lat: number; lng: number }; place: string; kod: string } | null = null;
  const syncAddress = (kod: string) => {
    if (!syncUrl) return;
    const sp = new URLSearchParams(location.search);
    if (kod) sp.set('kod', kod); else sp.delete('kod');
    if (select.value) sp.set('kolekcja', select.value); else sp.delete('kolekcja');
    const qs = sp.toString();
    history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}`);
  };
  /** Na telefonie wyniki są pod formularzem, poza ekranem: bez przewinięcia wyglądało, jakby przycisk nic nie robił. */
  const reveal = (focus: boolean) => {
    const top = title.getBoundingClientRect().top;
    // wąski ekran zawsze: przeglądarka mogła właśnie dojeżdżać do pola, w którym ktoś pisał
    if (innerWidth < 960 || top < 80 || top > innerHeight * 0.5) title.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    if (focus) title.focus({ preventScroll: true });
  };

  /** Zwraca true, gdy są wyniki. */
  const search = async (point: { lat: number; lng: number }, place: string, collection: string, kod = '') => {
    let stores: Store[];
    try { stores = await loadStores(); } catch { return fail(t.errors.loadFailed), false; }
    last = { point, place, kod };
    const withCollection = nearestResellers(stores, point, { collection: collection || undefined, limit: null }) as Store[];
    note.hidden = true;
    if (collection && !withCollection.length) {
      all = nearestResellers(stores, point, { limit: null }) as Store[];
      note.textContent = fill(t.errors.noneAtAll, { collection: t.collectionNames[collection] ?? collection });
      note.hidden = false;
      collection = '';
    } else {
      all = withCollection;
      if (collection && all[0] && all[0].distanceKm! > NEARBY_KM) {
        note.textContent = fill(t.errors.noneNearby, { km: NEARBY_KM, collection: t.collectionNames[collection] ?? collection });
        note.hidden = false;
      }
    }
    // Baza salonów (liveomeble.pl) nie podaje kolekcji salonu: przy wybranej kolekcji jasno, skąd wiemy (sklepy internetowe
    // salonów) i że w pozostałych trzeba zapytać; do tego najbliższy salon, który ma ją w sklepie internetowym: do PIECES_KM
    // pierwszy na liście (na karcie mebla są tylko 3 salony), dalszy tylko w zdaniu, a przy meblach z wizualizacji układa planPieces.
    if (collection && note.hidden) {
      const nearestWeb = all.find(s => s.web && collection in s.web.has);
      const first = nearestWeb && !piecesBox && nearestWeb.distanceKm! <= PIECES_KM;
      if (first) all = [nearestWeb, ...all.filter(s => s !== nearestWeb)];
      const values = { collection: t.collectionNames[collection] ?? collection };
      note.textContent = [
        fill(t.item.collectionNote, values),
        nearestWeb ? fill(first ? t.item.nearestWebFirst : t.item.nearestWeb, { ...values, name: nearestWeb.name, city: nearestWeb.city, km: km(nearestWeb.distanceKm!) }) : '',
      ].filter(Boolean).join(' ');
      note.hidden = false;
    }
    if (piecesBox) all = planPieces(all);
    list.replaceChildren();
    shown = 0;
    title.replaceChildren(...withCode(place ? fill(t.titleWithPlace, { place }) : t.title));
    results.hidden = false;
    renderMore(collection);
    markMe(point.lat, point.lng);
    if (moreLink) {
      const u = new URL(moreLink.href, location.href);
      if (collection) u.searchParams.set('kolekcja', collection);
      if (kod) u.searchParams.set('kod', kod); else u.searchParams.delete('kod');
      moreLink.href = u.pathname + u.search;
    }
    // lista pokazuje wszystkie salony od najbliższego, więc w komunikacie liczy się okolica, a nie cała baza
    const n = all.filter(s => s.distanceKm! <= NEARBY_KM).length;
    const nearest = Math.min(...all.map(s => s.distanceKm!));
    if (all.length) say(fill(n ? t.resultsAnnounce : t.resultsAnnounceNone, { km: NEARBY_KM, distance: km(nearest), count: fill(t.stores[PR.select(n) as 'one'] ?? t.stores.many, { n }) }));
    return true;
  };

  /** Błąd zabiera też wyniki poprzedniego szukania: inaczej pod komunikatem stały salony z innego miasta. */
  const fail = (msg: string) => {
    showError(msg);
    results.hidden = true;
    last = null;
    say('');
    input.focus();
  };
  /** Numer ostatniego szukania: spóźniona odpowiedź na wcześniejsze (wolna sieć, lokalizacja) nie nadpisuje nowszego. */
  let turn = 0;
  /** Kod pocztowy albo miasto z pola. Zwraca true, gdy są wyniki. */
  const runPostcode = async () => {
    const my = ++turn, text = input.value;
    // kod po nazwie („Kąty 05-400”) też się liczy
    const code = postcodeIn(text.replace(/^.*\D(?=\d{2}\s?[-–]\s?\d{3}(?!\d))/, ''), LOCALE !== 'pl');
    if (code) rememberPostcode(code); // po zgodzie w cookies: ten sam kod w polu pod wizualizacją doradcy
    if (!code && !/\p{L}{2}/u.test(text)) return fail(t.errors.invalid), false;
    let stores, places;
    try { [stores, places] = await Promise.all([loadStores(), code ? loadPostcodes() : loadCities()]); } catch { if (my === turn) fail(t.errors.loadFailed); return false; }
    if (my !== turn) return false;
    if (!code) {
      const town = lookupCity(text, stores, places);
      if (!town) return fail(t.errors.unknownCity), false;
      showError(null);
      input.value = town.city;
      syncAddress(town.city);
      return search(town, town.city, select.value, town.city);
    }
    input.value = code;
    const hit = lookupPostcode(code, places);
    if (!hit) return fail(t.errors.unknown), false;
    showError(null);
    // dokładne położenie miejscowości z kodu (plik okręgu); bez niego środek okręgu jak dawniej
    const exact = lookupPostcodeExact(code, await loadCodes(code.slice(0, 2)));
    if (my !== turn) return false;
    syncAddress(code);
    return search(exact ?? hit, exact?.place ? `${code} (${exact.place})` : `${code} (${hit.region})`, select.value, code);
  };

  form.addEventListener('submit', e => {
    e.preventDefault();
    void runPostcode().then(ok => { if (ok) reveal(true); });
  });
  input.addEventListener('input', () => { if (!error.hidden) showError(null); });
  select.addEventListener('change', () => {
    if (results.hidden || !last) return;
    syncAddress(last.kod);
    void search(last.point, last.place, select.value, last.kod);
  });
  moreBtn.addEventListener('click', () => {
    const n = list.children.length;
    renderMore(select.value);
    // przycisk zjeżdża za nowe salony (na końcu listy znika): fokus na pierwszy z nich
    const first = list.children[n] as HTMLElement | undefined;
    if (first) { first.tabIndex = -1; first.focus({ preventScroll: true }); }
  });

  geoBtn?.addEventListener('click', () => {
    const my = ++turn;
    showError(null);
    say(t.geoLoading);
    geoBtn.disabled = true;
    navigator.geolocation.getCurrentPosition(
      pos => {
        geoBtn.disabled = false;
        if (my !== turn) return;
        input.value = '';
        syncAddress(''); // w adresie nie zostaje kod z poprzedniego szukania
        void search({ lat: pos.coords.latitude, lng: pos.coords.longitude }, t.myLocation, select.value).then(ok => { if (ok) reveal(true); });
      },
      err => {
        geoBtn.disabled = false;
        if (my === turn) say(err.code === err.PERMISSION_DENIED ? t.errors.geoDenied : t.errors.geoUnavailable);
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
    );
  });

  // Wejście z linku (np. z karty mebla): /gdzie-kupic/?kod=35-060&kolekcja=dante
  const sp = new URLSearchParams(location.search);
  const presetCollection = sp.get('kolekcja');
  if (presetCollection && [...select.options].some(o => o.value === presetCollection)) select.value = presetCollection;
  const presetCode = sp.get('kod');
  if (syncUrl && presetCode) {
    input.value = presetCode;
    // wejście z wyszukiwarki albo z miasta: od razu wyniki; po odświeżeniu i „Wstecz” przeglądarka sama wraca na miejsce
    const fresh = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'navigate';
    void runPostcode().then(ok => { if (ok && fresh) reveal(false); });
  }
  if (syncUrl && (presetCode || presetCollection)) {
    const robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (robots) robots.content = 'noindex, follow';
  }

  // Podpowiedź regionu z IP — tylko tekst, kod wpisuje klient.
  if (REGION_API && ipHint) {
    fetch(REGION_API).then(r => (r.ok ? r.json() : null)).then(j => {
      if (j?.country === 'PL' && j.region) {
        ipHint.textContent = fill(t.ipHint.text, { region: j.region });
        ipHint.hidden = false;
      }
    }).catch(() => {});
  }
}

export function initStoreFinders() {
  document.querySelectorAll<HTMLElement>('[data-store-finder]').forEach(setupFinder);
}
