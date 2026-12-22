// Wybór kraju i języka (components/CountryPicker.astro, components/LangSwitch.astro).
// Pierwsze wejście: okno „Skąd oglądasz stronę?” z podpowiedzią z języka przeglądarki. Wybór trafia do localStorage
// i przenosi na tę samą stronę w wybranym języku; Escape albo zamknięcie = zostaje bieżący język. Kolejne wejścia:
// strona w innym języku niż zapamiętany przenosi do zapamiętanego. Klik w flagę w nagłówku zmienia zapamiętany język.
const KEY = 'liveo-lang';
const BOTS = /bot|crawl|spider|slurp|lighthouse|pagespeed|headless/i;

const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const save = (l: string) => { try { localStorage.setItem(KEY, l); } catch { /* tryb prywatny: bez zapamiętania */ } };

export function initCountry() {
  const run = () => {
    const here = (document.documentElement.lang || 'pl').slice(0, 2);
    const links = new Map([...document.querySelectorAll<HTMLAnchorElement>('[data-lang-link]')].map(a => [a.dataset.langLink as string, a]));
    if (links.size < 2) return;
    const go = (l: string) => {
      save(l);
      const a = links.get(l);
      if (a && l !== here) location.assign(a.href + location.search + location.hash);
    };
    // flaga zostawia filtry, kolor mebla i kod pocztowy z adresu
    links.forEach((a, l) => a.addEventListener('click', () => { save(l); if (l !== here) a.href = a.pathname + location.search + location.hash; }));

    const saved = read();
    if (saved && links.has(saved)) { if (saved !== here) go(saved); return; }
    if (BOTS.test(navigator.userAgent)) return;
    const dlg = document.querySelector<HTMLDialogElement>('[data-country-picker]');
    if (!dlg || typeof dlg.showModal !== 'function') return;

    // podpowiedź z języka przeglądarki (pl, de — także de-AT i de-CH, en-GB, es, reszta: inny kraj)
    const nav = (navigator.language || '').toLowerCase();
    const guess = nav.startsWith('pl') ? 'PL' : nav.startsWith('de') ? 'DE' : nav === 'en-gb' ? 'GB' : nav.startsWith('es') && dlg.querySelector('[data-country="ES"]') ? 'ES' : 'XX';
    const hint = dlg.querySelector<HTMLButtonElement>(`[data-country="${guess}"]`);
    hint?.setAttribute('data-guess', '');
    dlg.addEventListener('close', () => { const l = dlg.returnValue; go(l && links.has(l) ? l : here); }, { once: true });
    // klik w tło poza oknem = zostaję przy bieżącym języku
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(''); });
    dlg.showModal();
    hint?.focus();
  };
  const d = document as Document & { prerendering?: boolean };
  if (d.prerendering) d.addEventListener('prerenderingchange', run, { once: true });
  else run();
}
