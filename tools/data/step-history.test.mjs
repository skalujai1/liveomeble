// Test „Wstecz” w doradcy (src/lib/step-history.js) na udawanej historii przeglądarki.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepHistory } from '../../src/lib/step-history.js';

/** Karta przeglądarki: wpis 0 to inna strona, wpis 1 to doradca. Powrót dochodzi później (tick), jak w przeglądarce. */
function tab(search = '') {
  const pages = [{ url: 'poza' }, { url: `https://x.pl/doradca-wnetrz/${search}`, state: null }];
  let i = 1, on = null, step = 0;
  const queue = [];
  const land = d => { i = Math.min(pages.length - 1, Math.max(0, i + d)); if (i) on({ state: pages[i].state }); };
  const history = {
    get state() { return pages[i].state; },
    pushState(state, _t, url) { pages.splice(i + 1, Infinity, { state, url: `https://x.pl${url}` }); i++; },
    replaceState(state, _t, url) { pages[i] = { state, url: `https://x.pl${url}` }; },
    go(d) { queue.push(d); },
  };
  const win = { history, location: { get href() { return pages[i].url; } }, addEventListener: (_n, f) => { on = f; } };
  const tick = () => { while (queue.length) land(queue.shift()); };
  const t = {
    can: () => true,
    tick, to(k, wait = true) { step = k; h.follow(); if (wait) tick(); },
    start(k) { h.useParams(); step = k; h.settle(); },
    back() { land(-1); tick(); }, forward() { land(1); tick(); },
    anchor() { pages.splice(i + 1, Infinity, { state: null, url: `${pages[i].url}#tresc` }); i++; on({ state: null }); },
    get step() { return step; }, get left() { return i === 0; }, get at() { return i; }, get url() { return pages[i].url; },
  };
  const h = stepHistory(win, () => step, k => { step = t.can(k) ? k : 0; h.follow(); });
  return t;
}

test('„Wstecz” cofa po kroku, a z pierwszego kroku wychodzi ze strony', () => {
  const t = tab();
  t.to(1); t.to(2); t.to(3);
  const seen = [];
  for (let n = 0; n < 4; n++) { t.back(); seen.push(t.left ? 'poza' : t.step); }
  assert.deepEqual(seen, [2, 1, 0, 'poza']);
});

test('cofnięcie przyciskiem albo zakładką nie zostawia pustych wpisów, także przy szybkim klikaniu', () => {
  const t = tab();
  t.to(1); t.to(2); t.to(3);
  t.to(1);
  assert.equal(t.at, 2);
  t.to(2); t.to(3);
  t.to(2, false); t.to(1, false); t.to(0, false); t.tick(); // trzy kliknięcia, zanim przeglądarka wykona pierwszy powrót
  assert.deepEqual([t.step, t.at], [0, 1]);
  t.back();
  assert.ok(t.left);
});

test('krok ustawiony przez stronę nie dokłada wpisu, a cofnięcie poniżej niego zostaje na miejscu', () => {
  const t = tab('?pokoj=salon&utm_source=x');
  t.start(2);
  assert.deepEqual([t.at, t.url], [1, 'https://x.pl/doradca-wnetrz/?utm_source=x']);
  t.to(0);
  assert.equal(t.at, 1);
  t.to(1); t.back();
  assert.equal(t.step, 0);
});

test('„Zacznij od nowa” i kotwica: „Wstecz” i „Dalej” nie otwierają kroku bez zdjęcia ani nie wychodzą za daleko', () => {
  const t = tab();
  t.to(1); t.to(2);
  t.anchor();
  assert.equal(t.step, 2);
  t.can = k => k === 0; // po „Zacznij od nowa” dalsze kroki są zamknięte
  t.to(0);
  assert.deepEqual([t.step, t.at], [0, 1]);
  t.forward();
  assert.deepEqual([t.step, t.at], [0, 1]);
});
