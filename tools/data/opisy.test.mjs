// Opisy z kart: literówki, interpunkcja, śródtytuły i listy (opisy.mjs) oraz stan prawdziwych danych po generate.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fixTypos, punctuation, splitHeading, structure } from './opisy.mjs';

const KOLEKCJE = ['ALVARO', 'VENA', 'ARIS', 'DANTE'];
const products = JSON.parse(fs.readFileSync(new URL('../../src/data/products.json', import.meta.url), 'utf8'));

test('fixTypos zamienia całe słowa', () => {
  assert.equal(fixTypos('oświetlenie w opcj', [['w opcj', 'w opcji']]), 'oświetlenie w opcji');
  assert.equal(fixTypos('oświetlenie w opcji', [['w opcj', 'w opcji']]), 'oświetlenie w opcji');
});
test('punctuation: odstępy po znakach, bez odstępu przed nimi', () => {
  assert.equal(punctuation('do sypialni,wnętrze jest duże.Materac ( 160 cm ) osobno .'), 'do sypialni, wnętrze jest duże. Materac (160 cm) osobno.');
  assert.equal(punctuation('szerokość 162,4 cm'), 'szerokość 162,4 cm');
});
test('splitHeading: śródtytuł przed zdaniem, także przed nazwą mebla; nazwy dekorów i kodów nie dzielą zdania', () => {
  assert.deepEqual(splitHeading('Design, który przyciąga spojrzenia Znakiem rozpoznawczym komody jest listwa.', KOLEKCJE),
    ['Design, który przyciąga spojrzenia', 'Znakiem rozpoznawczym komody jest listwa.']);
  assert.deepEqual(splitHeading('Stwórz wnętrze pełne harmonii ALVARO AV01 doskonale odnajdzie się w salonie.', KOLEKCJE, true),
    ['Stwórz wnętrze pełne harmonii', 'ALVARO AV01 doskonale odnajdzie się w salonie.']);
  assert.deepEqual(splitHeading('Idealne uzupełnienie kolekcji VENA Półka VENA VN08 doskonale prezentuje się nad komodą.', KOLEKCJE, true),
    ['Idealne uzupełnienie kolekcji VENA', 'Półka VENA VN08 doskonale prezentuje się nad komodą.']);
  assert.equal(splitHeading('Korpus w ciepłym kolorze dębu Mavelie pasuje do jasnych ścian.', KOLEKCJE), null);
  assert.equal(splitHeading('Główna część witryny jest opcjonalnie podświetlana LED-owo i ma szklane półki.', KOLEKCJE), null);
  assert.equal(splitHeading('Zestaw szafkę RTV Komodę i witrynę z tej samej kolekcji.', KOLEKCJE, true), null);
});
test('structure: opis bez śródtytułów zostaje jednym wierszem', () => {
  const t = 'Komoda BRANDO B-3 wpasuje się w niemal każdą aranżację. Ociepli wnętrze.';
  assert.equal(structure(t, KOLEKCJE), t);
});
test('opisy w danych: śródtytuły tylko tam, gdzie są w karcie, bez pustych wierszy i sklejonych zdań', () => {
  const lines = products.flatMap(p => p.variants.flatMap(v => (v.description ? v.description.split('\n').map(l => [p.slug, l]) : [])));
  assert.ok(lines.length > 700);
  for (const [slug, l] of lines) {
    assert.ok(l.trim() && l === l.trim(), `${slug}: pusty wiersz albo spacja na końcu`);
    assert.doesNotMatch(l, /[a-ząćęłńóśźż]\.[A-ZĄĆĘŁŃÓŚŹŻ][a-z]/, `${slug}: brak odstępu po kropce`);
    assert.doesNotMatch(l, /https?:/, `${slug}: link w opisie`);
  }
  const withHeadings = new Set(products.filter(p => p.description?.includes('\n')).map(p => p.collection));
  assert.deepEqual([...withHeadings].sort(), ['alvaro', 'dante', 'vena']);
});
