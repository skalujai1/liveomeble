// Sprawdzanie pól formularzy (src/scripts/forms.ts): wersja polska i wersje językowe (sklep spoza Polski).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValid } from '../../src/scripts/forms.ts';

const check = (kind, abroad, good, bad) => {
  for (const v of good) assert.equal(isValid(kind, v, abroad), true, `${kind} „${v}” powinno przejść`);
  for (const v of bad) assert.equal(isValid(kind, v, abroad), false, `${kind} „${v}” nie powinno przejść`);
};

test('NIP: kreski, spacje i „PL” nie przeszkadzają, suma kontrolna obowiązuje', () => {
  check('nip', false, ['5260001246', '526-000-12-46', 'PL 526-000-12-46', 'pl5260001246'], ['1234567890', '526000124', 'DE123456789', 'abc']);
});
test('NIP w wersjach językowych: także numer VAT', () => {
  check('nip', true, ['5260001246', 'DE123456789', 'DE 123 456 789', 'ATU12345678', 'SI12345678', 'B12345678'], ['1234567890', 'PL1234567890', 'DE12', 'nie mam NIP']);
});
test('kod pocztowy: polski wszędzie, zagraniczny tylko w wersjach językowych', () => {
  check('postcode', false, ['35-060', '35060', '35 060'], ['1010', '35-06', 'SW1A 1AA']);
  check('postcode', true, ['35-060', '1010', '10115', 'SW1A 1AA', '1234 AB'], ['1', 'Berlin', '--']);
});
test('adres strony: bez „https://” też przechodzi, e-mail nie', () => {
  check('url', false, ['sklep.pl', 'www.sklep.pl', 'https://sklep.pl', 'http://www.sklep.pl/x?a=1', 'www.moebel-mueller.de', 'instagram.com/@sklep'], ['sklep', 'www.', 'jan@sklep.pl', 'nie mamy strony']);
});
