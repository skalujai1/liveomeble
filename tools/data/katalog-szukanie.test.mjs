// Szukanie w oknie katalogu (src/scripts/catalog-picker.ts) na nazwach z products.json: odmiana, rozmiar, symbol.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findWords, hay } from '../../src/lib/search-words.ts';

const read = f => JSON.parse(readFileSync(new URL(`../../src/data/${f}.json`, import.meta.url), 'utf8'));
const types = new Map(read('types').map(t => [t.id, t]));
const index = read('products').map(p => {
  const t = types.get(p.type);
  return { n: p.name, type: p.type, w: p.dims?.w ?? 0, s: hay([p.name, t.name, t.plural, ...p.variants.map(v => v.colorLabel)].join(' ')) };
});
const kinds = q => { const { hits } = findWords(q, index); assert.ok(hits.length, `„${q}” nic nie znajduje`); return new Set(hits.map(x => x.type)); };

test('odmiana i kolejność słów nie zmieniają rodzaju mebla', () => {
  for (const q of ['biała komoda', 'białą komodę', 'komoda biała']) assert.ok(kinds(q).has('komoda'), q);
  assert.deepEqual(kinds('łóżko 160'), new Set(['lozko']));
  assert.ok(!kinds('szafa').has('rtv'), '„szafa” to nie szafka RTV');
});
test('symbol z kreską, spacją i bez znajduje ten sam mebel', () => {
  const names = q => findWords(q, index).hits.map(x => x.n);
  assert.equal(names('DT01').length, 1);
  for (const q of ['DT-01', 'dt 01']) assert.deepEqual(names(q), names('DT01'), q);
});
