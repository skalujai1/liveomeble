// Pozwala uruchomić wszystkie testy danych poleceniem:  node --test tools/data/
// Node 22+ traktuje katalog jako moduł i wczytuje ten plik (Node 20 sam znajduje *.test.mjs).
// Dynamiczny import działa zarówno w CommonJS, jak i w ESM ("type": "module").
import('node:fs').then(fs => { for (const f of fs.readdirSync('tools/data')) if (f.endsWith('.test.mjs')) import(`./${f}`); });
