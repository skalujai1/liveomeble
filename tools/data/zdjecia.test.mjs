import { test } from 'node:test';
import assert from 'node:assert/strict';
import { photoPicker } from './zdjecia.mjs';

test('zdjęcia wariantu: bez innego modelu tej samej kolekcji i bez powtórzeń', () => {
  const k = (collection, model) => ({ collection, model });
  const photosOf = photoPicker([k('DANTE', 'DT02'), k('DANTE', 'DT22'), k('ATE', 'AT11'), k('ATE', 'AT12'), k('PANDORA', 'PA08')],
    { 'DT02 X': ['https://x/DT02_b.jpg'] }, u => u.replace('http:', 'https:'));
  const of = (coll, model, ...photos) => photosOf(k(coll, model), { symbol: `${model} KPL`, photos: photos.map(f => `http://x/${f}`) }).map(u => u.split('/').pop());
  assert.deepEqual(of('DANTE', 'DT22', 'DT22_AZ_a.jpg', 'DT2_AC_a.jpg', 'DT22_AZ_a.jpg'), ['DT22_AZ_a.jpg']);
  assert.deepEqual(of('ATE', 'AT12', 'AT11_AT12_a.jpg'), ['AT11_AT12_a.jpg']); // kod mebla też jest w nazwie
  assert.deepEqual(of('PANDORA', 'PA08', 'PA0_c.jpg', 'wizualizacja.jpg'), ['PA0_c.jpg', 'wizualizacja.jpg']); // PA0 to nie jest inny mebel
  assert.deepEqual(photosOf(k('DANTE', 'DT02'), { symbol: 'DT02 X', photos: ['http://x/DT01_b.jpg'] }), ['https://x/DT02_b.jpg']);
});
