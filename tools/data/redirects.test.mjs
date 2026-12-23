// Stare adresy sklepu liveomeble.pl → nowe (src/lib/redirects.mjs), na prawdziwych danych.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { redirectRules } from '../../src/lib/redirects.mjs';

const read = f => JSON.parse(readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8'));
const items = read('tools/data/ceny-liveomeble.json').items, old = read('tools/data/stare-adresy.json'), products = read('src/data/products.json'), collections = read('src/data/collections.json');
const pages = { '/5-jadalnia': '/pomieszczenia/jadalnia/', '/75-snobi-': '/kolekcje/snobi/', '/51-kolekcje': '/kolekcje/', '/357-promocje': '/promocje/' };
const rules = redirectRules({ pages, items, old, products, collections });
/** Pierwsza pasująca reguła, jak w Cloudflare Pages. */
const to = path => rules.find(([from]) => (from.endsWith('*') ? path.startsWith(from.slice(0, -1)) : path === from))?.[1];

test('mebel ze sklepu prowadzi do tego samego mebla, z numerem koloru w adresie i bez', () => {
  assert.equal(to('/aris/31-5419-aris-as01-dab-eczarny-polysk-rtv-kpl.html'), '/produkt/szafka-rtv-aris-as01/');
  assert.equal(to('/irma/465-irma-im05-kredens-dabbialy-polysk.html'), '/produkt/kredens-irma-im05/');
  assert.equal(to('/ate/755-2804-ate-at15-loze-160-z-pojemnikiem-na-posciel.html'), '/produkt/lozko-160-z-pojemnikiem-ate-at15/');
  assert.equal(to('/alvaro/2120-alvaro-av03-komoda.html'), '/produkt/komoda-alvaro-av03/'); // bez ceny w sklepie
  assert.equal(to('/sandy/457-421-sandy-s-8-dab-grandson-polka-wiszaca-kpl.html'), '/produkt/polka-wiszaca-sandy-s08/');
  assert.equal(to('/lionel/723-lionel-li12-loze-160-bez-pojemnika-na-posciel.html'), '/produkt/lozko-160-lionel-li12/');
  assert.equal(to('/lawy-i-stoly/1469-3715-la01-lawa-rozkladana-orzech-opera.html'), '/produkt/lawa-rozkladana-vero-la01/'); // ta sama ława w innych kolekcjach
});

test('reszta: kolekcja albo lista mebli, a strony nowego serwisu zostają bez reguły', () => {
  assert.equal(to('/5-jadalnia'), '/pomieszczenia/jadalnia/');
  assert.equal(to('/5-jadalnia/'), '/pomieszczenia/jadalnia/');
  assert.equal(to('/snobi-/999-nieznany.html'), '/kolekcje/snobi/');
  assert.equal(to('/290-aris-jadalnia-'), '/kolekcje/aris/');
  assert.equal(to('/145-modena'), '/meble/zestawy-kuchenne/');
  assert.equal(to('/gray/627-4751-gray-gr04-kredens.html'), '/meble/');
  assert.equal(to('/poradnik/wysokosc-lawy/'), '/blog/:splat');
  for (const p of ['/', '/kolekcje/aris/', '/promocje/', '/meble/komody/', '/produkt/kredens-irma-im05/']) assert.equal(to(p), undefined);
});

test('każdy adres ze sklepu ma regułę, a plik mieści się w limicie Cloudflare Pages', () => {
  assert.deepEqual([...items.map(i => new URL(i.url).pathname), ...old].filter(p => !to(p)), []);
  const stars = rules.filter(([from]) => from.endsWith('*')).length;
  assert.ok(stars <= 100 && rules.length - stars <= 2000, `${rules.length - stars} + ${stars}`);
});
