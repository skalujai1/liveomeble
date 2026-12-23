// Dobór mebli w czacie i w pełnym doradcy (liveo-assistant/widget/recommender.js): ceny, budżet i rozumienie poleceń.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NEUTRAL, ROOMS, catalogSummary, discountPercent, parseQuery, recommendByType, recommendSets } from '../../liveo-assistant/widget/recommender.js';
import { discountPercent as onSite } from '../../src/lib/pricing.js';

const { products } = JSON.parse(readFileSync(new URL('../../liveo-assistant/data/catalog.json', import.meta.url), 'utf8'));
const color = { label: 'Dąb', light: 0.6, wood: true, black: false, gloss: false };
const item = (collection, type, price) => ({ collection, type, price, color, model: `${type} ${collection}`, name: type, rooms: ['salon'], bestseller: false });
const set = (collection, ...prices) => prices.map((p, i) => item(collection, ['rtv', 'komoda', 'witryna'][i], p));

test('mebel bez ceny nie mieści się w limicie', () => {
  const own = [...set('A', 300, null, 400), ...set('B', null, null, null)];
  assert.deepEqual(recommendByType(own, 'komoda', NEUTRAL, { maxPrice: 500 }), []);
  assert.deepEqual(recommendSets(own, 'salon', NEUTRAL, { maxPrice: 500 }).map(s => [s.collection, s.items.length, s.all.length]), [['A', 2, 2]]);
  for (const type of ['komoda', 'rtv', 'szafa']) assert.ok(recommendByType(products, type, NEUTRAL, { maxPrice: 800 }).every(p => p.price <= 800), type);
});

test('suma kompletu tylko z pełnych cen, „tańsze” bez kompletów bez ceny na czele', () => {
  const own = [...set('PELNY', 300, 500, 400), ...set('CZESC', 100, null, null), ...set('BRAK', null, null, null), ...set('TANI', 200, 200, 200)];
  const by = Object.fromEntries(recommendSets(own, 'salon', NEUTRAL).map(s => [s.collection, s]));
  assert.deepEqual([by.PELNY.complete, by.PELNY.total, by.PELNY.avg], [true, 1200, 400]);
  assert.deepEqual([by.CZESC.complete, by.CZESC.avg], [false, 100]);
  assert.deepEqual([by.BRAK.complete, by.BRAK.avg], [false, null]);
  assert.deepEqual(recommendSets(own, 'salon', NEUTRAL, { budget: true }).slice(0, 2).map(s => s.collection), ['TANI', 'PELNY']);
  assert.deepEqual(recommendByType(own, 'komoda', NEUTRAL, { budget: true }).map(p => p.price), [200, 500, null, null]);
  for (const room of Object.keys(ROOMS)) {
    const cheap = recommendSets(products, room, NEUTRAL, { budget: true });
    assert.equal(cheap.findLastIndex(s => s.complete), cheap.filter(s => s.complete).length - 1, `${room}: komplety z pełnymi cenami najpierw`);
  }
});

test('rabat w czacie taki sam jak na stronie', () => {
  for (const p of products) assert.equal(discountPercent(p), onSite(p), p.id);
  assert.equal(discountPercent({ price: 651, regular: 949, lowest30: 615 }), 0);
});

test('skrót katalogu dla modelu ma wszystkie kolekcje', () => {
  const lines = catalogSummary(products).split('\n');
  assert.deepEqual(lines.map(l => l.split(':')[0]), [...new Set(products.map(p => p.collection))]);
  assert.match(lines.at(-1), /cen[ęy]/, 'ostatnia linia nie jest ucięta');
});

test('polecenia: cena to nie wymiar, osoby ani dni', () => {
  const price = t => parseQuery(t).maxPrice;
  for (const [t, v] of [['komoda do 1000 zł', 1000], ['do 1 500 zł', 1500], ['stół do 2.500 zł', 2500], ['do 499,99 zł', 499], ['budżet 3000', 3000], ['od 500 do 1000 zł', 1000], ['szafa wysoka do 900 zł', 900], ['komplet do 3000 całość', 3000]]) assert.equal(price(t), v, t);
  for (const t of ['szafa do 240 cm', 'szafa do 250cm', 'stół do 6 osób', 'stół do 12 osób', 'salon do 15 m2', 'pokój do 12,5 m', 'pokój do 20 metrów', 'biurko do 120 x 60', 'łóżko dla dziecka do 12 lat', 'dostawa do 14 dni', 'szafa o wysokości do 240', 'komoda szer. max 120', 'szafa do 180 szerokości']) assert.equal(price(t), null, t);
});

test('polecenia: sklep, reklamacja, promocje i rodzaj mebla', () => {
  const q = t => parseQuery(t);
  for (const t of ['Czy macie salon w Krakowie?', 'Gdzie jest najbliższy salon w Rzeszowie?', 'Gdzie mogę kupić wasze meble?', 'jest salon Liveo w Tarnowie?', 'gdzie są wasze sklepy partnerskie?']) assert.ok(q(t).stores, t);
  for (const t of ['meble do salonu w stylu loft', 'Co macie do salonu w jasnym drewnie?', 'Mam salon w bloku', 'gdzie postawić komodę w salonie', 'komoda do salonu w kolorze białym', 'To jest salon z aneksem, co proponujesz?', 'u mnie jest mały salon']) assert.ok(!q(t).stores && q(t).room === 'salon', t);
  for (const t of ['Chcę zareklamować komodę, przyszła porysowana', 'Ile trwa dostawa szafy?', 'jest na to gwarancja?']) assert.ok(q(t).service && q(t).info, t);
  for (const t of ['Chcę zamówić komodę do salonu', 'szafka pod telefon', 'widziałam komodę w reklamie']) assert.ok(!q(t).service, t);
  assert.ok(q('Jakie macie promocje?').promo);
  for (const t of ['coś taniego do biura', 'macie coś tańszego?', 'a taniej?']) assert.ok(q(t).budget, t);
  for (const [t, type] of [['co polecasz do małego salonu', undefined], ['poleć coś ładnego', undefined], ['półeczka', 'polka'], ['półki', 'polka'], ['szafka na buty', 'szafka_na_buty'], ['mam butelki', undefined], ['zestaw kuchenny 240 cm', 'kuchnia'], ['zestawy kuchenne', 'kuchnia']]) assert.equal(q(t).type, type, t);
  for (const t of ['pokaż inne kolekcje', 'inna kolekcja', 'coś z innej kolekcji']) assert.ok(q(t).next, t);
  assert.ok(products.some(p => p.type === 'kuchnia'), 'katalog nazywa zestawy kuchenne „kuchnia”');
});
