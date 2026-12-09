#!/usr/bin/env node
// Napisy interfejsu wpisane w kod (komponenty .astro, strony, układ, skrypty i biblioteki w src/) → tools/i18n/parts/ui.json
// jako lista { f: plik, s: napis }. Tłumaczenie: tools/i18n/<lang>/ui.json { "plik": { "napis": "tłumaczenie" } }.
// build-locales.mjs podmienia te napisy w kopii projektu przed budową, więc szablony z wstawkami
// („Wyznacz trasę do: ${r.name} (otwiera mapę w nowej karcie)”) i skrypty w przeglądarce tłumaczą się raz dla wszystkich stron.
//
//   node tools/i18n/ui-extract.mjs
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const list = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? list(join(d, e.name)) : [join(d, e.name)]);
const PLD = /[ĄĆĘŁŃÓŚŹŻąćęłńóśźż]/;
// częste polskie słowa bez ogonków (żeby złapać „Kolekcje”, „Szukaj”, „Kontakt”…)
const PLW = /\b(i|w|z|na|do|od|po|dla|lub|albo|oraz|nie|jest|to|ze|za|przy|bez|pod|nad|kolekcj\w*|meble|mebl\w*|szukaj|kontakt|salon\w*|sklep\w*|strona|strony|kolor\w*|wymiar\w*|pokaz|wiecej|zamknij|otworz|menu|doradca|blog|cena|ceny|produkt\w*|pomieszczen\w*|szafk\w*|komod\w*|witryn\w*|szaf\w*|stol\w*|lozk\w*|biurk\w*|wysylk\w*|dostaw\w*|zobacz|sprawdz|wyslij|napisz|zadzwon|kod|adres|telefon|imie|nazwisko|firma|wiadomosc|zgod\w*|akceptuj\w*|ustawienia|tak|nie)\b/i;
const CODE = /[{};=<>]|=>|\(\)|^[a-z0-9_.:/#?&=-]+$|^[A-Za-z]+[A-Z][a-z]\w*$|^(\.|#|@|--|\[)/;
export function isUi(s) {
  const t = s.replace(/\$\{[^}]*\}/g, ' ').replace(/<[^>]+>/g, ' ').trim();
  if (t.length < 2 || !/[A-Za-zĄ-ż]{2}/.test(t)) return false;
  if (/^(https?:|mailto:|tel:|\/|\.\.?\/|data:)/.test(t)) return false;
  if (PLD.test(t)) return true;
  if (CODE.test(t)) return false;
  return PLW.test(t) && /[a-z]{3}/.test(t);
}
const found = new Map(); // plik → Set(napisów)
const add = (f, s) => { if (!isUi(s)) return; const r = relative(ROOT, f).replace(/\\/g, '/'); if (!found.has(r)) found.set(r, new Set()); found.get(r).add(s); };
const LIT = /(?<![\w$])(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`)/g;
const strings = (f, code) => { for (const m of code.matchAll(LIT)) { const s = m[1] ?? m[2] ?? m[3]; if (s) add(f, s); } };
for (const f of list(join(ROOT, 'src')).filter(f => /\.(astro|ts|js|mjs)$/.test(f) && !/[\\/](content|data)[\\/]|\.d\.ts$|\.test\./.test(f))) {
  const src = readFileSync(f, 'utf8');
  if (!f.endsWith('.astro')) { strings(f, src.replace(/\/\*[\s\S]*?\*\/|(^|[^:\\])\/\/.*$/gm, '$1')); continue; }
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(src);
  const front = m ? m[1] : '', tpl = m ? src.slice(m[0].length) : src;
  strings(f, front.replace(/\/\*[\s\S]*?\*\/|(^|[^:\\])\/\/.*$/gm, '$1'));
  // szablon: <script> i <style> osobno, wyrażenia {…} jako kod, tekst między znacznikami i wartości atrybutów jako tekst
  const noComments = tpl.replace(/<!--[\s\S]*?-->/g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  for (const s of noComments.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) strings(f, s[1].replace(/\/\*[\s\S]*?\*\/|(^|[^:\\])\/\/.*$/gm, '$1'));
  const html = noComments.replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/g, '');
  for (const e of html.matchAll(/\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g)) strings(f, e[1]);
  for (const t of html.replace(/\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g, '\u0001').matchAll(/>([^<>\u0001]+)</g)) { const s = t[1].trim(); if (s) add(f, s); }
  for (const a of html.matchAll(/\s(?:aria-label|title|alt|placeholder|data-[a-z-]+)="([^"{}]+)"/g)) add(f, a[1]);
}
const out = [...found.entries()].flatMap(([f, ss]) => [...ss].map(s => ({ f, s })));
writeFileSync(join(ROOT, 'tools/i18n/parts/ui.json'), JSON.stringify(out, null, 1));
const words = out.reduce((n, x) => n + x.s.split(/\s+/).length, 0);
console.log(`Napisy interfejsu: ${out.length} w ${found.size} plikach, ok. ${words} słów → tools/i18n/parts/ui.json`);
for (const [f, ss] of [...found.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, 12)) console.log(String(ss.size).padStart(4), f);
