// „Wykonanie i materiały”: jeden zapis tej samej cechy, bez dopisywania danych (specyfikacja.mjs) i stan prawdziwych danych.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { back, glass, handle, legs, light, runners, slats, spacing, wardrobe } from './specyfikacja.mjs';

const products = JSON.parse(fs.readFileSync(new URL('../../src/data/products.json', import.meta.url), 'utf8'));

test('prowadnice i uchwyty: ta sama cecha, jeden zapis', () => {
  for (const s of ['KULKOWA PEŁNY WYSÓW', 'Prowadnica kulkowa z pełnym wysuwem']) assert.equal(runners(s), 'prowadnice kulkowe z pełnym wysuwem');
  assert.equal(runners('PROWADNICE KULKOWA'), 'prowadnice kulkowe');
  for (const s of ['UCHWYT FREZOWANY', 'frez']) assert.equal(handle(s), 'frezowane');
  assert.equal(handle('bezuchwytowe'), 'bez uchwytów');
});
test('nóżki, szkło, plecy i drążki', () => {
  assert.equal(legs('PLASTIKOWE BEZ REGULACJI', 12), 'plastikowe, bez regulacji, wysokość 12 cm');
  assert.equal(legs('4 kółka 2 x hamulec', null), '4 kółka, 2 z hamulcem');
  assert.equal(glass('HARTOWANE BEZBARWNE', '4'), 'szkło hartowane bezbarwne 4 mm');
  assert.equal(glass('hartowane antisol grafit', '4 MM'), 'szkło hartowane antisol grafit 4 mm');
  assert.equal(back('HDF 2,5 mm lakierowana', 'biały'), 'HDF 2,5 mm, lakierowane, kolor biały');
  for (const s of ['drążek na wieszaki 2x', '2 szt. drązek na ubrania']) assert.equal(wardrobe(s), '2 drążki na wieszaki');
});
test('oświetlenie i stelaż', () => {
  assert.equal(light('W OPCJI', 'taśma LED COB ciepła'), 'w opcji, taśma LED COB, barwa biała ciepła');
  assert.equal(light('', 'taśma LED'), null);
  assert.equal(slats('tak', 'metalowy', 'lamelowy 2x24'), 'metalowy, lamelowy, 2 × 24 lamele');
  assert.equal(slats('NIE', '', ''), 'nie należy do zestawu');
  assert.equal(slats('', 'METALOWY', 'LAMELOWY 2X24'), null);
  assert.equal(spacing('mdf18 mm/22 mm'), 'MDF 18 mm / 22 mm');
});
test('specyfikacje w danych: polskie znaki, bez kodów i bez dziesiątek zapisów tej samej cechy', () => {
  const by = {};
  for (const p of products) for (const r of p.specs) (by[r.label] ??= new Set()).add(r.value);
  assert.ok(by['Uchwyty'].size <= 10 && by['Szuflady'].size <= 30 && by['Nóżki'].size <= 32);
  for (const [label, set] of Object.entries(by)) for (const v of set) {
    assert.match(v, /^[A-ZĄĆĘŁŃÓŚŹŻ0-9]/, `${label}: ${v}`);
    assert.doesNotMatch(v, /\s{2}|undefined|NaN|,\s*,/, `${label}: ${v}`);
  }
});
