// Dopasowanie słów w wyszukiwarkach mebli (src/lib/search-words.ts). Uruchomienie: node --test tools/data/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findWords, hay, wordsOf } from '../../src/lib/search-words.ts';

const mebel = (n, k = '', w = 0) => ({ n, s: hay(`${n} ${k}`), w });
const MEBLE = [
  mebel('Komoda DANTE DT04', 'Komody Salon Pokój młodzieżowy Dąb cremona torro / biały mat', 140.5),
  mebel('Komoda G-TE GT02', 'Komody Salon Dąb / czarny połysk', 92),
  mebel('Szafka RTV DANTE DT01', 'Szafki RTV szafka pod telewizor, szafka TV Kaszmir', 164.5),
  mebel('Szafa DANTE DT17', 'Szafy z lustrem z lustrami Szary mat', 185),
  mebel('Łóżko 160 z pojemnikiem ATE AT15', 'Łóżka ze stelażem', 168),
  mebel('Łóżko 160 bez stelaża ATE AT15', 'Łóżka', 168),
  mebel('Łóżko 140 z pojemnikiem ATE AT15', 'Łóżka ze stelażem', 148),
  mebel('Szafka nocna DANTE DT21', 'Szafki nocne stolik nocny', 56),
  mebel('Kleiderschrank REMI RM10', 'Kleiderschränke', 78),
  mebel('Schrank DANTE DT15', 'Schränke', 70.5),
];
const nazwy = (q, loose) => findWords(q, MEBLE, loose).hits.map(x => x.n.replace(/^(\S+).* (\S+)$/, '$1 $2')).join(', ');
const rowne = (oczekiwane, ...pytania) => { for (const q of pytania) assert.equal(nazwy(q), oczekiwane, q); };

test('słowo od początku, polska odmiana, bez ogonków, literówka na końcu', () => {
  rowne('Komoda DT04, Komoda GT02', 'komoda', 'komody', 'komodę', 'Komód', 'komod');
  rowne('Komoda DT04', 'biała komoda', 'białą komodę', 'biale komody', 'dębowa komoda dante');
  rowne('Szafka DT01', 'szafka pod telewizor', 'szafka tv', 'telewizor', 'kaszmirowa szafka');
  rowne('Szafa DT17', 'szafa', 'szafę', 'szafa z lustrem');
  rowne('Szafka DT01, Szafka DT21', 'szafka', 'szafek'); // nie szafy
  rowne('Szafka DT21', 'nocna', 'stolik nocny');
  rowne('Kleiderschrank RM10, Schrank DT15', 'Schrank'); // niemieckie słowo złożone
  rowne('Kleiderschrank RM10', 'Kleiderschränke');
});
test('nigdy w środku słowa: „Łódź” to nie „młodzieżowy”', () => {
  assert.equal(nazwy('Łódź', false), '');
  rowne('', 'Łódź', 'xqzwy');
});
test('rozmiary i symbole', () => {
  rowne('Łóżko AT15, Łóżko AT15', 'łóżko 160', 'łóżko 160 cm', 'lozko 160x200', 'łóżko 160 × 200 cm', 'łóżko 160 na 200');
  rowne('Komoda GT02', 'komoda 90', 'komoda szer. 92 cm', 'komoda do 92,5 cm', 'gte', 'g-te');
  rowne('Komoda DT04', 'DT04', 'dt-04', 'DT 04');
  assert.equal(findWords('regał do 92 cm', MEBLE).width, 92);
});
test('stelaż: „bez stelaża” nie pasuje do pytania o stelaż', () => {
  assert.deepEqual(findWords('łóżko ze stelażem', MEBLE).hits.map(x => x.n), ['Łóżko 160 z pojemnikiem ATE AT15', 'Łóżko 140 z pojemnikiem ATE AT15']);
  assert.deepEqual(findWords('łóżko bez stelaża', MEBLE).hits.map(x => x.n), ['Łóżko 160 bez stelaża ATE AT15']);
});
test('kolor z zapytania wskazuje kolor mebla', () => {
  const { score } = findWords('biała komoda', MEBLE);
  assert.ok(score(hay('Dąb cremona torro / biały mat')) > score(hay('Dąb cremona torro / szary mat')));
});
test('słowa bez znaczenia odpadają, ale nie wszystkie naraz', () => {
  assert.deepEqual(wordsOf('meble do salonu'), ['salonu']);
  assert.deepEqual(wordsOf('meble'), ['meble']);
});
