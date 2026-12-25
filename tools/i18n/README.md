# Wersje językowe (EN, DE, ES)

Strona po polsku zostaje bez zmian pod `/`. Wersje językowe powstają pod `/en/`, `/de/` i `/es/` z tych samych szablonów,
z przetłumaczonymi danymi i treściami (nie z tłumaczenia gotowego HTML-a), więc alty, opisy meta, JSON-LD i tytuły
stron tłumaczą się same.

## Kroki

1. `node tools/i18n/split.mjs` — teksty z `src/data` i `src/content` w częściach po ~4500 słów → `tools/i18n/parts/`
   (spis w `parts/index.json`). Część 1 to słowniczek (kolory, rodzaje mebli, nazwy produktów, etykiety) — tłumaczona
   pierwsza i podawana jako słownik do kolejnych.
2. Tłumaczenie części → `tools/i18n/<lang>/part-XX.json` (obiekt `{ "tekst PL": "tłumaczenie" }`, te same klucze co w części)
   albo, dla części z plikami `.md`, przetłumaczony plik pod tą samą ścieżką w `tools/i18n/<lang>/` (np.
   `tools/i18n/en/src/content/poradnik/jak-dobrac-szafke-rtv.md`).
3. `node tools/i18n/ui-extract.mjs` — napisy interfejsu wpisane w kod (komponenty, strony, skrypty) → `parts/ui.json`;
   tłumaczenie → `tools/i18n/<lang>/ui.json` (`{ "plik": { "napis": "tłumaczenie" } }`), podmieniane w kopii projektu
   przed budową (szablony z `${…}` tłumaczą się raz dla wszystkich stron).
4. `npm run build` — po stronie polskiej `tools/i18n/build-locales.mjs` buduje każdy język, który ma katalog
   `tools/i18n/<lang>/`: kopia projektu w `.i18n/<lang>/` z `LOCALE` = język, kursem EUR z NBP (zapasowo
   `src/i18n/locale.js`), przetłumaczonymi danymi i treściami → `dist/<lang>/` (linki z przedrostkiem `/<lang>`,
   zdjęcia i fonty wspólne).
5. `node tools/i18n/leftovers.mjs <lang>` — co na stronach języka zostało identyczne jak po polsku (do dotłumaczenia).
   `node tools/i18n/polskie.mjs <lang>` — szuka polskich słów w gotowych plikach (strony, dane, skrypty), także w kawałkach
   szablonów („do ${…}”), których porównanie nie pokaże. Po budowie robi to też `tools/check/run-all.mjs` (ostrzeżenie).
   Ostatnie poprawki na gotowym tekście (opcjonalnie): `tools/i18n/<lang>/out.json` (`{ "tekst": "tłumaczenie" }`).

Nowy język: dodać go do `LOCALES` w `src/i18n/locale.js` (flagi, okno wyboru kraju) i katalog z tłumaczeniami. Google zobaczy go
dopiero po dopisaniu do `INDEXED` (niżej).

## Google: język odsłaniamy po sprawdzeniu

Dziś w Google jest tylko polska wersja (`INDEXED = ['pl']` w `src/i18n/locale.js`). Angielska, niemiecka i hiszpańska działają normalnie,
ale mają `noindex`, nie ma ich w mapie strony i polskie strony nie wskazują na nie przez `hreflang`. Powód: to prawie 1900 stron
przetłumaczonych bez kontroli osoby znającej język, a [Google może ukarać całą domenę](https://developers.google.com/search/docs/essentials/spam-policies)
za masowe treści, które nic nie dają czytelnikowi.

Jak odsłonić język (np. niemiecki):

1. Osoba, która zna język, czyta w całości słowniczek (`part-01.json`: nazwy, kolory i etykiety, które powtarzają się na wszystkich kartach),
   a na podglądzie: stronę główną, doradcę, „Gdzie kupić”, kontakt, blog, regulamin i politykę prywatności. Opisy mebli i kolekcji
   (`part-02.json` i dalsze): po kilka z każdej części, a gdy trafia się błąd, całą część.
2. Poprawki trafiają do `tools/i18n/de/` (`part-*.json`, `ui.json`, `out.json`, pliki `.md`).
3. Dopisać `'de'` do `INDEXED` i zbudować stronę. Wraca indeksowanie, `hreflang` i osobna mapa strony; `tools/check/run-all.mjs` pilnuje,
   żeby języki spoza listy zostały ukryte.
4. Po publikacji zgłosić mapę w Search Console i przez kilka tygodni patrzeć na „Strony” i „Skuteczność”. Kolejny język dopiero potem, po jednym.

Nie blokować ukrytych języków w `robots.txt`: Google musi otworzyć stronę, żeby zobaczyć na niej `noindex`.

## Zasady tłumaczenia

- Język: angielski brytyjski (EN), niemiecki standardowy z formą „Sie” (DE), hiszpański z Hiszpanii z formą „tú”
  i cudzysłowami «» (ES). Naturalnie, jak sklep meblowy, nie dosłownie.
- Bez zmian: nazwy kolekcji i kody (DANTE, DT12, AS01 D/C KPL), marka Liveo, adresy, e-maile, telefony, liczby, jednostki
  (cm, mm, kg), znaczniki `{name}`, `{count}` itp., znaczniki HTML i Markdown (linki, pogrubienia, nagłówki, tabele),
  front matter `.md` — tłumaczymy tylko wartości tekstowe (title, description itp.), nie klucze, daty ani ścieżki.
- Kolory i materiały zawsze jak w słowniczku (część 1), np. „dąb evoke” → „Evoke oak”.
- Formy gramatyczne (`genitive`, `accusative`, `genitivePlural`) tłumaczymy na naturalny odpowiednik w danym języku
  (w EN zwykle ta sama forma co mianownik).
- Znaczniki wersji roboczej `[do potwierdzenia]`, `[do uzupełnienia]` zostają bez zmian.
- Tekst techniczny (identyfikator, nazwa pliku, angielskie słowo-klucz) zostaje bez zmian.
