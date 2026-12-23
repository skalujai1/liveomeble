# Doradca wnętrz Liveo

Doradca ma dwie formy:

- **Mały czat** (`widget/`) na każdej stronie. To szybki podgląd: klient wysyła zdjęcie pokoju albo wybiera pomieszczenie i dostaje jeden komplet mebli z jednej kolekcji, dopasowany kolorystycznie. Przycisk „Otwórz pełnego doradcę” przenosi zdjęcie, analizę i ostatni komplet na podstronę (`sessionStorage` `lv-advisor` + `?pokoj=`).
- **Pełny doradca** na stronie `/doradca-wnetrz/` (`src/components/AdvisorTool.astro`, `src/scripts/advisor.ts`). Działa w czterech krokach: zdjęcie, pokój i kolory, porównanie kilku kolekcji z filtrami (ton, budżet, rodzaj mebla, polecenie tekstowe), gdzie kupić. Korzysta z tych samych modułów `engine.js` i `recommender.js`.

- **Kolory, styl i rodzaj pokoju** odczytuje ze zdjęcia przeglądarka klienta (model MobileCLIP + paleta barw). Mały czat nigdy nie wysyła zdjęcia.
- **Meble na zdjęciu klienta** (pełny doradca): za zgodą klienta zdjęcie idzie przez Worker i OpenRouter do modeli AI, najpierw po perspektywę pokoju (`/wizualizacja/kamera`), potem po wizualizację (`/wizualizacja`) i kropki z nazwami mebli (`/wizualizacja/kropki`).
- **Rozmowa tekstowa** idzie przez Cloudflare Worker do OpenRouter (model językowy). Klucz OpenRouter jest tylko w Workerze.
- **Produkty** zawsze pochodzą z lokalnego katalogu (`data/catalog.json`). Model wybiera tylko akcję, np. „pokaż komody do sypialni”, a karty i ceny układa widżet. Model nie może wymyślić produktu ani ceny.
- **Bez Workera** (pusty `chatUrl` albo awaria) widżet działa w trybie lokalnym: rozumie proste polecenia bez AI.

## Struktura

| Ścieżka | Co to jest |
|---|---|
| `widget/liveo-assistant.js` | widżet (Shadow DOM), osadzany jedną linią |
| `widget/liveo-assistant.css` | style widżetu |
| `widget/recommender.js` | dobór kompletów z kolekcji |
| `widget/engine.js`, `widget/prompts.js` | analiza zdjęć w przeglądarce |
| `data/catalog.json` | katalog dla widżetu (generuje `tools/data/export-assistant-catalog.mjs` w roocie repo) |
| `data/wiedza.txt` | baza wiedzy dla modelu językowego (fakty o firmie, zakupach, kontakcie) |
| `data/text-embeddings.json` | gotowe wektory opisów z `widget/prompts.js` (bez nich przeglądarka klienta liczy je sama i pobiera dodatkowe ~43 MB) |
| `worker/` | Cloudflare Worker: widżet → Worker → OpenRouter |
| `tools/build_catalog.py` | stary skrypt pobierający katalog ze starej strony (przejściowy) |
| `server.py`, `index.html` | lokalny podgląd |
| `tools/build-embeddings.html` | przeliczenie `data/text-embeddings.json` po zmianie `widget/prompts.js` (przez `server.py`) |
| `tools/eval.html`, `tools/test-images.json` | test rozpoznawania na 80 zdjęciach: pomieszczenie / nie-pomieszczenie i rodzaj pomieszczenia |

## Osadzenie na stronie

```html
<script>
  window.LiveoAssistantConfig = {
    chatUrl: 'https://liveo-doradca.<subdomena-konta>.workers.dev/chat', // adres Workera
    contactUrl: '/kontakt/',
    storesUrl: '/gdzie-kupic/',
    advisorUrl: '/doradca-wnetrz/', // podstrona pełnego doradcy; pusty = bez przycisku przejścia
    demoSamples: false,
  };
</script>
<script type="module" src="/liveo-assistant/widget/liveo-assistant.js"></script>
```

## Uruchomienie Workera (pierwszy raz)

1. **OpenRouter:** utwórz klucz API na koncie z kredytami i ustaw na nim **limit wydatków odnawiany codziennie**. To twarda ochrona przed nadużyciem; limity zapytań w Workerze działają w trybie „best effort”. W ustawieniach prywatności konta wyłącz dostawców, którzy trenują na danych (obejmuje to czat i model obrazów, których kod nie ogranicza).
2. **Cloudflare:** utwórz token API z uprawnieniem „Edit Cloudflare Workers” i skopiuj ID konta.
3. **GitHub → Settings → Secrets and variables → Actions:** dodaj sekrety `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` i `OPENROUTER_API_KEY`.
4. **Wdrożenie:** push zmian w `liveo-assistant/worker/` na `main` albo ręczne uruchomienie akcji „Doradca wnętrz – Worker”.
5. **Sprawdzenie:** `https://liveo-doradca.<subdomena>.workers.dev/health` ma zwrócić `{"ok":true,"configured":true}`.
6. **Podpięcie:** wpisz ten adres z `/chat` na końcu jako `chatUrl` w konfiguracji widżetu na stronie.

Ustawienia w `worker/wrangler.toml`:
- `ALLOWED_ORIGINS`: domeny, z których widżet może pytać Workera.
- `MODELS`: łańcuch modeli. Pierwszy to główny, kolejne są zapasowe przy błędach 429/5xx, braku odpowiedzi i wycofanym modelu (404). Na wszystkie razem jest 27 s, bo strona czeka 30 s. Przy braku kredytów (402) i wyczerpanym limicie klucza (403 z `limit_source`) Worker od razu przestaje próbować.
- `[[ratelimits]]` (`BURST`): najwyżej 5 zapytań ze zdjęciem na minutę z jednego adresu. Limity godzinne (6 wizualizacji, 30 odczytów kamery i kropek razem) i 20 zapytań na minutę liczy Worker w pamięci; w IPv6 wspólnie dla sieci /64.
- `[observability.logs]`: `invocation_logs = false`, bo dzienniki zapytań Cloudflare zawierają adres IP klienta.
- `KNOWLEDGE_URL`: opcjonalnie adres aktualnej bazy wiedzy na stronie (cache 5 min). Bez tego Worker używa `data/wiedza.txt` z chwili wdrożenia.

## Lokalnie

```bash
# widżet w trybie lokalnym
python3 server.py                      # → http://localhost:5180

# czat z AI: Worker lokalnie (wymaga pliku worker/.dev.vars z OPENROUTER_API_KEY=...)
cd worker && npm install && npx wrangler dev   # → http://127.0.0.1:8787
# potem: http://localhost:5180/?chat=http://127.0.0.1:8787/chat

# po zmianie widget/prompts.js: przelicz wektory, potem sprawdź skuteczność (serwer musi działać)
open http://localhost:5180/tools/build-embeddings.html
open http://localhost:5180/tools/eval.html

# testy Workera
cd worker && npm test
```

`worker/.dev.vars` jest w `.gitignore` i nie trafia do repo.

## Prywatność i AI Act

- Z czatu do OpenRouter trafia tekst rozmowy, skrót katalogu i stan rozmowy (pokój, ostatni komplet, limit ceny), bez zdjęć.
- Zdjęcie pokoju trafia do OpenRouter tylko z pełnego doradcy i tylko przy zaznaczonej zgodzie (`consent: true`, bez niej Worker odpowiada 400): do odczytu perspektywy, wizualizacji i kropek. Worker nie zapisuje zdjęć ani wyników. Kamera i kropki idą tylko do dostawców, którzy nie gromadzą danych (`data_collection: deny`).
- Oba przepływy muszą być opisane w polityce prywatności strony i w treści zgody.
- Worker nie loguje treści rozmów, zdjęć, odczytu pokoju ani adresów IP. W logach są model, status, czas i koszt odpowiedzi, a przy błędzie także komunikat dostawcy.
- Stopka widżetu informuje, że odpowiada asystent AI (art. 50 AI Act).
