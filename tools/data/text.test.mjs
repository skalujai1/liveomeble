// Opis mebla z karty w wierszach (tools/data/opisy.mjs) → tytuł, akapity i części ze śródtytułami na stronie mebla.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bindShortWords } from '../../src/lib/build-perf.mjs';
import { colorInText, descriptionBlocks, descriptionPlain, lowerFirst } from '../../src/lib/text.ts';

const OPIS = [
  'Komoda Dante DT03 – Wyrafinowany styl i praktyczność w jednym',
  'Odkryj harmonię. Drugie zdanie. Trzecie zdanie – z wtrąceniem. Czwarte zdanie.',
  'Design, który przyciąga spojrzenia',
  'Fronty są frezowane.',
  'Najważniejsze zalety',
  '- pojemne szuflady – cztery sztuki',
  '- metalowe nóżki',
].join('\n');

test('descriptionBlocks: tytuł, akapity po trzy zdania, śródtytuły i lista', () => {
  const d = descriptionBlocks(OPIS);
  assert.equal(d.lead, 'Komoda Dante DT03: wyrafinowany styl i praktyczność w jednym');
  assert.deepEqual(d.paragraphs, ['Odkryj harmonię. Drugie zdanie. Trzecie zdanie, z wtrąceniem.', 'Czwarte zdanie.']);
  assert.deepEqual(d.sections, [
    { heading: 'Design, który przyciąga spojrzenia', paragraphs: ['Fronty są frezowane.'], items: [] },
    { heading: 'Najważniejsze zalety', paragraphs: [], items: ['pojemne szuflady, cztery sztuki', 'metalowe nóżki'] },
  ]);
});
test('descriptionBlocks: zwykły opis w jednym wierszu to same akapity, pusty nie daje nic', () => {
  assert.deepEqual(descriptionBlocks('Szafka RTV ARIS AS01 to szeroka szafka telewizyjna. Ma dwie szuflady.'),
    { lead: '', paragraphs: ['Szafka RTV ARIS AS01 to szeroka szafka telewizyjna. Ma dwie szuflady.'], sections: [] });
  assert.deepEqual(descriptionBlocks('').paragraphs, []);
  assert.deepEqual(descriptionBlocks(null).sections, []);
});
test('descriptionPlain: tekst do meta i JSON-LD zaczyna się od zdania, a nie od tytułu', () => {
  assert.equal(descriptionPlain(OPIS), 'Odkryj harmonię. Drugie zdanie. Trzecie zdanie, z wtrąceniem. Czwarte zdanie. Fronty są frezowane.');
});
test('wielkość liter: skrót na początku zostaje, kolor w zdaniu małą literą', () => {
  assert.equal(lowerFirst('Szafka RTV'), 'szafka RTV');
  assert.equal(lowerFirst('RTV i audio'), 'RTV i audio');
  assert.equal(colorInText('Dąb cremona torro / Czarny'), 'dąb cremona torro / czarny');
});
test('bindShortWords: pojedyncze litery nie zostają na końcu wiersza, bez ruszania skryptów i atrybutów', () => {
  const page = body => `<html lang="pl"><title>Meble z drewna</title><body>${body}</body></html>`;
  assert.equal(bindShortWords(page('<p title="z a">ściany z telewizorem i <b>ława</b></p><script>const a = "w x";</script>')),
    page('<p title="z a">ściany z\u00a0telewizorem i\u00a0<b>ława</b></p><script>const a = "w x";</script>'));
  assert.equal(bindShortWords(page('<p>to samo (w salonie)</p>')), page('<p>to samo (w\u00a0salonie)</p>'));
  assert.equal(bindShortWords(page('<p>Materiały do sprzedaży, co i na co</p>')), page('<p>Materiały do\u00a0sprzedaży, co i\u00a0na\u00a0co</p>'));
  assert.equal(bindShortWords('<html lang="en-GB"><p>a table</p></html>'), '<html lang="en-GB"><p>a table</p></html>');
});
