// Kroki doradcy w historii przeglądarki: „Wstecz” cofa o krok, a nie wyrzuca ze strony.
// Wpis pamięta swój krok i kroki wpisów przed nim (droga), więc cofnięcie przyciskiem albo zakładką wraca po tych samych
// wpisach i nie zostawia pustych. Najpierw zmienia się krok na stronie, a historia idzie za nim (follow), dlatego po
// wpisie, który nie pasuje (inny dokument, kotwica, szybkie klikanie), sama się wyrównuje.

/**
 * @param {Window} win
 * @param {() => number} current  krok widoczny na stronie
 * @param {(step: number) => void} onPop  „Wstecz” albo „Dalej” w przeglądarce prowadzi do kroku `step`
 */
export function stepHistory(win, current, onPop) {
  const { history, location } = win;
  const read = s => (typeof s?.krok === 'number' ? { krok: s.krok, droga: Array.isArray(s.droga) ? s.droga : [] } : null);
  let at = { krok: 0, droga: [] }, moving = false, used = false;

  function write(entry, push = false) {
    at = entry;
    const u = new URL(location.href);
    if (used) { u.searchParams.delete('mebel'); u.searchParams.delete('pokoj'); }
    history[push ? 'pushState' : 'replaceState']({ ...history.state, ...entry }, '', u.pathname + u.search + u.hash);
  }

  /** Klient zmienił krok: wyższy krok to nowy wpis, niższy wraca do swojego wpisu. */
  function follow() {
    if (moving) return; // trwa powrót do wpisu, popstate wyrówna resztę
    const step = current(), back = at.droga.filter(k => k >= step).length;
    if (step < at.krok && back) { moving = true; history.go(-back); }
    else if (step > at.krok) write({ krok: step, droga: [...at.droga, at.krok] }, true);
    else write({ krok: step, droga: at.droga });
  }

  win.addEventListener('popstate', e => {
    const to = read(e.state);
    if (!to) { write(at); return; } // kotwica („Przejdź do treści”) dokłada wpis bez kroku
    at = to;
    if (moving) { moving = false; follow(); return; }
    if (to.krok !== current()) onPop(to.krok);
  });

  const kept = read(history.state);
  if (kept) at = kept; else write(at);

  return {
    follow,
    /** Krok ustawiony przez stronę (wejście z linku, odtworzenie stanu): bez nowego wpisu. */
    settle() { const step = current(); write({ krok: step, droga: at.droga.filter(k => k < step) }); },
    /** Mebel albo pokój z adresu już wzięty: ten i kolejne wpisy bez ?mebel= i ?pokoj=. */
    useParams() { used = true; write(at); },
  };
}
