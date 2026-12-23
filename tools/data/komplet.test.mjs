// Karta mebla: komplet idzie za kolorem, a para lewa/prawa znajduje się po wymiarach, kolorach i nazwie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { kompletFor, sidesOf } from '../../src/lib/komplet.js';

const v = (code, front, body) => ({ code, finish: { front, body } });
const m = (slug, type, ...variants) => ({ slug, type, variants });

test('komplet: najpierw ten sam kolor, potem ten sam korpus; po jednym z każdego innego rodzaju; najwyżej 4', () => {
  const bialy = v('bialy-dab', 'bialy', 'dab'), szary = v('szary-dab', 'szary', 'dab'), czarny = v('czarny', 'czarny', 'czarny');
  const family = [
    m('komoda-2', 'komoda', szary, bialy), m('witryna-1', 'witryna', bialy, szary), m('witryna-2', 'witryna', bialy, szary),
    m('polka', 'polka', bialy), m('stol', 'stol', czarny), m('rtv', 'rtv', bialy, szary),
  ];
  const show = c => kompletFor(family, c, 'komoda').map(x => `${x.product.slug} ${x.look.code}`);
  assert.deepEqual(show(szary), ['witryna-1 szary-dab', 'rtv szary-dab', 'komoda-2 szary-dab', 'witryna-2 szary-dab']);
  assert.deepEqual(show(bialy), ['witryna-1 bialy-dab', 'polka bialy-dab', 'rtv bialy-dab', 'komoda-2 bialy-dab']);
  assert.deepEqual(show(czarny).slice(0, 1), ['stol czarny']);
  assert.deepEqual(kompletFor([], bialy, 'komoda'), []);
});

test('lewa i prawa w danych sklepu: każda para ma dokładnie dwa meble i jest symetryczna', () => {
  const read = f => JSON.parse(readFileSync(new URL(`../../src/data/${f}.json`, import.meta.url), 'utf8'));
  const products = read('products'), names = Object.fromEntries(read('collections').map(c => [c.slug, c.name]));
  const of = p => sidesOf(products, p, names[p.collection]).map(x => x.sku);
  for (const p of products) {
    const s = of(p);
    if (s.length === 1) continue;
    assert.equal(s.length, 2, `${p.name}: ${s}`);
    assert.match(p.name, / (lew|praw)[yae] /);
    assert.deepEqual(of(products.find(x => x.sku !== p.sku && x.collection === p.collection && s.includes(x.sku))), s);
  }
  assert.deepEqual(of(products.find(p => p.slug === 'witryna-kris-ks05')), ['KS05', 'KS06']);
});
