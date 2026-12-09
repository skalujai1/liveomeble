# Wersje językowe (EN, DE)

Strona po polsku zostaje bez zmian pod `/`. Wersje językowe powstają pod `/en/` i `/de/` z tych samych szablonów,
z przetłumaczonymi danymi i treściami (nie z tłumaczenia gotowego HTML-a), więc alty, opisy meta, JSON-LD i tytuły
stron tłumaczą się same.

## Kroki

1. `node tools/i18n/split.mjs` — teksty z `src/data` i `src/content` w częściach po ~4500 słów → `tools/i18n/parts/`
   (spis w `parts/index.json`). Część 1 to słowniczek (kolory, rodzaje mebli, nazwy produktów, etykiety) — tłumaczona
   pierwsza i podawana jako słownik do kolejnych.
2. Tłumaczenie części → `tools/i18n/<lang>/part-XX.json` (obiekt `{ "tekst PL": "tłumaczenie" }`, te same klucze co w części)
   albo, dla części z plikami `.md`, przetłumaczony plik pod tą samą ścieżką w `tools/i18n/<lang>/` (np.
   `tools/i18n/en/src/content/poradnik/jak-dobrac-szafke-rtv.md`).
3. Budowa wersji językowej (dane i treści podmienione z tłumaczeń, ceny w EUR) i ostatnia mała część: napisy z komponentów
   (`node tools/i18n/extract.mjs` na zbudowanej wersji językowej pokazuje, co zostało po polsku).

## Zasady tłumaczenia

- Język: angielski brytyjski (EN), niemiecki standardowy z formą „Sie” (DE). Naturalnie, jak sklep meblowy, nie dosłownie.
- Bez zmian: nazwy kolekcji i kody (DANTE, DT12, AS01 D/C KPL), marka Liveo, adresy, e-maile, telefony, liczby, jednostki
  (cm, mm, kg), znaczniki `{name}`, `{count}` itp., znaczniki HTML i Markdown (linki, pogrubienia, nagłówki, tabele),
  front matter `.md` — tłumaczymy tylko wartości tekstowe (title, description itp.), nie klucze, daty ani ścieżki.
- Kolory i materiały zawsze jak w słowniczku (część 1), np. „dąb evoke” → „Evoke oak”.
- Formy gramatyczne (`genitive`, `accusative`, `genitivePlural`) tłumaczymy na naturalny odpowiednik w danym języku
  (w EN zwykle ta sama forma co mianownik).
- Znaczniki wersji roboczej `[do potwierdzenia]`, `[do uzupełnienia]` zostają bez zmian.
- Tekst techniczny (identyfikator, nazwa pliku, angielskie słowo-klucz) zostaje bez zmian.
