# Do potwierdzenia z klientem

Lista otwartych pytań i założeń przyjętych na czas prac na danych demonstracyjnych.

## Dane, ceny i sklepy partnerskie

1. **Kuchnia** — na razie nie modelujemy kuchni (zestawy i szafki kuchenne): w danych jest 6 pomieszczeń
   (salon, jadalnia, sypialnia, pokój młodzieżowy, przedpokój, domowe biuro). Czy kuchnie mają być na nowej stronie?
   Doradca wnętrz nadal ma przycisk „Kuchnia” — przy danych demo pokazuje tylko stoły i kredensy.
2. **Ceny wariantów kolorystycznych** — w danych demo kolor nie zmienia ceny. Czy w Navireo warianty
   (np. biały połysk, złote dodatki) mają osobne ceny? Struktura to obsługuje (`variants[].basePrice`).
3. **Promocje z Navireo** — przyjęto: rabat procentowy albo cena promocyjna; zakres: kolekcja / typ mebla / indeks;
   promocje się **nie łączą** (wygrywa najkorzystniejsza dla klienta); cena po rabacie zaokrąglana **w dół** do pełnych złotych.
   Do potwierdzenia: czy tak liczy ERP i w jakiej strefie czasowej zapisuje daty.
4. **Omnibus (najniższa cena z 30 dni)** — czy Navireo przechowuje historię cen detalicznych? Jeśli nie,
   strona powinna zapisywać każdą zmianę ceny przy synchronizacji (zalecane).
5. **Widełki cen** dla typów spoza briefu przyjęto roboczo: kredens 1099–2199 zł, toaletka 599–1199 zł,
   szafka na buty 399–999 zł, wieszak 199–499 zł.
6. **Stany magazynowe** — przyjęto statusy: dostępny / na zamówienie (z czasem realizacji) / wyprzedany.
   Doradca wnętrz nie poleca wariantów wyprzedanych. Czy pokazywać je na stronie produktu?
7. **Sklepy partnerskie** — potrzebna lista: nazwa, adres, kod, współrzędne, kolekcje na ekspozycji, usługi
   (montaż, dostawa), godziny otwarcia; zgoda partnerów na publikację; czy pokazujemy telefon i e-mail.
8. **Kody pocztowe**: wyszukiwanie salonu korzysta z bazy GeoNames (pełny kod → miejscowość, licencja CC BY 4.0), a dla kodu
   spoza bazy z przybliżonego środka okręgu (2 pierwsze cyfry). Prefiks 79 przyjęto jako nieużywany.
9. **Nazwy mebli** — konwencja demo: „<Typ> <szerokość> <KOLEKCJA>” (np. „Szafka RTV 160 OLMO”). Jak nazywa meble ERP?
10. **Montaż** — w danych demo wszystkie meble są „do samodzielnego montażu”. Czy są wyjątki (np. meble składane fabrycznie)?

## Marka i materiały

11. **Logo w SVG** — wersja podstawowa, znak, wersja na ciemne tło; zasady użycia (pole ochronne, minimalny rozmiar).
12. **Kolory i fonty marki** — czy jest księga znaku? Jeśli tak: kolory i fonty (z licencją webową). Paleta i fonty strony to decyzja projektowa,
    ale powinny zgadzać się z marką. Fonty muszą mieć polskie znaki.
13. **Zdjęcia** — aranżacje każdej kolekcji (min. jedno duże zdjęcie poziome i jedno pionowe na kolekcję), zdjęcia każdego mebla w każdym kolorze
    na jasnym tle, detale (uchwyty, okucia, nóżki), zdjęcia z zakładu do strony „O nas” — w wysokiej rozdzielczości, z prawem do użycia
    na stronie i przez partnerów. Bez zdjęć stockowych ludzi. Do czasu zdjęć strona używa renderów 3D z danych.
14. **Excel z meblami** — dla każdego mebla: indeks, nazwa, kolekcja, rodzaj, kolory (z indeksami), wymiary szer. × wys. × gł., waga, opis,
    cechy (okucia, materiały, grubość płyty), montaż, liczba paczek, pomieszczenia.
15. **Prawdziwe kolekcje** — nazwy, opisy i skład kolekcji. Kolekcje demo (OLMO, TALVE, NOKTA, SOLMA, LIRAN, MELVA, BRISO, VERNO) są fikcyjne.

## Navireo, ceny i promocje

16. **Dostęp do Navireo** — kontakt do wdrożeniowca, decyzja o sposobie dostępu (Sfera, widoki SQL, eksport plików), środowisko testowe.
    Pełna lista pytań: [`navireo-integracja.md`, rozdz. 13](navireo-integracja.md#13-pytania-do-wdrożeniowca-navireo).
17. **Promocje producenta w sklepach** — czy promocja ustawiona w Navireo obowiązuje automatycznie u partnerów? Jeśli nie, strona musi to
    jasno mówić (teksty na `/promocje/` i przy cenie są przygotowane ze znacznikiem [do potwierdzenia]).
18. **Status ceny na stronie** — „cena producenta”, „cena sugerowana” czy cena sprzedaży? Decyzja z prawnikiem — wpływa na teksty przy cenie,
    sposób pokazywania promocji (Omnibus) i dane strukturalne.
19. **Ceny partnerskie** — struktura cenników partnerów; czy partner widzi w strefie ilości w magazynie, czy tylko status dostępności.
20. **Osoby po stronie Liveo** — kto odbiera alerty (nieudana synchronizacja, błąd zamówienia), kto jest opiekunem handlowym partnerów.

## Sklepy partnerskie (uzupełnienie pkt 7)

21. **Kolekcje w sklepach** — która kolekcja jest w którym sklepie; na ekspozycji czy tylko na zamówienie; czy sklep może zamówić każdą kolekcję.
22. **Aktualizacja danych sklepów** — kto zmienia godziny, kolekcje i usługi: Liveo czy partner w strefie partnera?
23. **Warunki współpracy B2B** — co można podać publicznie na `/dla-partnerow/` (ekspozycja, minimalne zamówienie, regiony, sklepy internetowe)
    i w jakim czasie odpowiadacie na zgłoszenie sklepu.
    Jak partnerzy dziś składają zamówienia (mail, telefon, opiekun)? Na stronie jest ogólnie: „U handlowca Liveo”.
24. **Materiały dla partnerów** — format zdjęć i pliku produktowego, zasady licencji.

## Fakty o firmie (strona „O nas”, stopka, dane strukturalne)

25. **Dane rejestrowe** — NIP, KRS, REGON; czy podawać kapitał zakładowy. Adres (ul. Borki 5, 36-130 Raniżów), telefon i e-mail
    wzięte ze starej strony liveomeble.pl — potwierdzić, że są aktualne.
26. **Historia i liczby** — rok założenia (w wyszukiwarce: „od lat 90.” [niezweryfikowane]), zatrudnienie (w wyszukiwarce: „ok. 400 pracowników”
    [niezweryfikowane]). Potwierdzić ze źródłem albo nie publikujemy.
27. **Produkcja** — czy cała produkcja jest w Raniżowie; materiały (rodzaj i grubość płyt, klasa emisji formaldehydu), okucia (np. ciche domyki —
    w których meblach), kontrola jakości. Certyfikaty i nagrody — tylko z dokumentem.
28. **Gwarancja i reklamacje** — czy jest gwarancja producenta i na jakich warunkach; jak klient zgłasza reklamację (przez sklep czy bezpośrednio);
    proces dosyłania brakujących części i gdzie jest numer na etykiecie paczki.
29. **Dostawa i montaż** — kto dostarcza meble klientowi; czy wszystkie meble są w paczkach do samodzielnego montażu.
30. **Ciągłość kolekcji** — jak długo kolekcje są w ofercie (czy można dokupić mebel po kilku latach).

## Kontakt

31. **Dane kontaktowe** — telefon, e-mail ogólny i działu handlowego, godziny pracy biura, czas odpowiedzi; czy w Raniżowie jest ekspozycja dla klientów.
32. **Odbiorcy formularzy** — na jakie adresy trafiają wiadomości z formularza kontaktowego i zgłoszenia sklepu.
33. **Social media**: wpisane 9.12.2026: Facebook `MebleLIVEO` i Instagram `liveomeble`, te same, do których linkuje liveomeble.pl (stopka i `sameAs`). Do dopisania, jeśli prowadzicie inne (YouTube, TikTok, Pinterest).

## Strona, domena, prawo

34. **Domena i DNS** — czy zostaje liveomeble.pl; kto zarządza DNS; dostęp do panelu domeny.
35. **Hosting** — rekomendujemy hosting statyczny z CDN + Cloudflare Worker dla API. Konto Cloudflare zakłada Liveo (właściciel) czy wykonawca?
36. **Stare adresy**: menu sklepu, podstrony kolekcji i strony mebli mają już przekierowania 301 (`ia.md`, rozdz. 8). Dostęp do Google Search Console pokaże, czy Google zna jeszcze inne.
37. **Języki** — tylko polski czy także inne (np. dla partnerów z zagranicy)?
38. **Sprzedaż online B2C** — decyzja i orientacyjny termin (architektura przewiduje koszyk, `ia.md`, rozdz. 9).
39. **Teksty prawne** — weryfikacja wzorów (`src/content/legal/`) przez prawnika; czy Liveo ma inspektora ochrony danych; umowy powierzenia
    z dostawcami (hosting, Cloudflare, poczta, OpenRouter i dostawca modelu AI); podstawa przekazania danych poza EOG.
40. **Analityka** — czy w ogóle (wpływa na baner cookie i wynik PageSpeed); jeśli tak, które narzędzie. Rekomendacja: na start bez analityki
    albo narzędzie bez plików cookie.
41. **Doradca wnętrz** — zgoda na model AI przez OpenRouter (koszt, limit wydatków, dostawca modelu i kraj przetwarzania), konto OpenRouter na Liveo.
    Przed startem: pliki modelu analizy obrazu i biblioteka hostowane na naszym serwerze (dziś widżet pobiera je z zewnętrznego CDN).
42. **Roboty AI** — czy zgadzacie się na użycie treści strony do trenowania modeli (GPTBot, ClaudeBot, Google-Extended, CCBot)?
    Boty wyszukiwania AI (OAI-SearchBot, PerplexityBot) rekomendujemy wpuścić — od nich zależy, czy strona pojawi się jako źródło w ChatGPT i Perplexity.
43. **Autor poradników** — „Redakcja Liveo” czy konkretna osoba (imię, rola); kto zatwierdza treści przed publikacją.
44. **Ton komunikacji** — akceptacja zasad i słownika z `brief.md`, rozdz. 6.

## Ze starej strony liveomeble.pl (21.10.2026)

45. Czy przenosimy prawdziwą listę salonów partnerskich ze starej strony (za zgodą partnerów) w miejsce danych przykładowych?
46. Czy publikujemy przedstawicieli handlowych (imię, telefon, e-mail, województwa) w strefie „Dla partnerów”?
47. Meble tapicerowane oraz materace i stelaże — czy wchodzą do nowej strony (dziś modelujemy tylko meble skrzyniowe)?
48. Czy deklaracje „lata 90.” i „blisko 400 pracowników” możemy podać na stronie (aktualność liczby)?
49. Meble do obiektów użyteczności publicznej (kontrakty) — osobna sekcja B2B?

## Promocje (17.12.2026)

50. W sklepie 21 mebli ma cenę „promocyjną” nie niższą niż najniższa cena z 30 dni (prawie całe BESTO, część INTENSO i KUBO, MG01, LA11). Na stronie nie
    pokazujemy przy nich rabatu ani nie dajemy ich na listę promocji. Czy te ceny w sklepie są poprawne?
51. Czy promocje mają daty końca? Sklep ich nie podaje, więc strona też ich nie pokazuje.

## Start na liveomeble.pl (23.12.2026)

52. Regulamin § 5 pkt 2 (ceny) i § 6 pkt 4 (zdjęcie w doradcy) oraz polityka prywatności (kod pocztowy i miasto, podpowiedź z adresu IP, doradca i wizualizacja AI, tabela i akapit o plikach
    cookie) opisują już to, co robi strona. Prawnik musi zatwierdzić te zmiany. Akapit o plikach cookie i wiersz o statystykach trzeba zmienić jeszcze raz przy włączeniu Google Analytics:
    Google dostanie wtedy także adres wyników z wpisanym kodem albo miastem, więc trzeba to dopisać albo wyciąć je z adresu wysyłanego do Google.
53. Teksty o cenie mówią na razie neutralnie „podana przez Liveo” (bez adresu sklepu, bo po starcie strona odsyłałaby do samej siebie). Nazwa ceny: pkt 18.
54. Stara strona ma podstrony „Gwarancja”, „Nota prawna” i „Regulacje i bezpieczeństwo”, których nowa nie ma (przekierowujemy je do kontaktu, regulaminu i poradnika o montażu).
    Czy ich treść ma wejść na nową stronę?
55. Stary sklep ma logowanie (`/logowanie`). Czy są tam konta albo zamówienia, które trzeba obsłużyć przed przełączeniem domeny? Na nowej stronie nie ma odpowiednika.
56. Meble, których nie ma na nowej stronie, a są w starym sklepie: GRAY, COLIN, PATI, TIMO, FRESCO, RAY, LOFT, TAHOE, kuchnie ELIZA i MODENA oraz pojedyncze szafki TIFFANY.
    Wycofane czy brakuje kart produktu?

## Karty produktu do sprawdzenia w Liveo (23.12.2026)

57. **Cena 13 łóżek bez pojemnika**: ATE AT15 bez stelaża (120, 140, 160, 180), IRMA IM16, LIONEL LI12 i YORK Y18 bez pojemnika (140, 160, 180). Sklep ma tylko strony
    wersji „z pojemnikiem na pościel”, więc przy tych łóżkach strona pokazuje „Cena wkrótce”. Jakie są ich ceny? W LIONEL i YORK indeks w sklepie jest zapisany jak wersja
    bez pojemnika, a nazwa, nazwa B2B i adres mówią „z pojemnikiem”: która wersja jest prawdziwa?
58. **LIONEL LI12 z pojemnikiem**: opis w karcie mówił, że stelaż nie należy do zestawu, a pola karty, paczki i sklep podają stelaż w standardzie. Pokazujemy stelaż. Czy słusznie?
59. **Niepełne paczki szaf MONTANA MT02, MT03 i MT04**: karta ma po 2 paczki (razem 53,8, 66,8 i 80,6 kg), lżejsze niż sam mebel, a sklep podaje po 3 (79,5, 95,85 i 123,1 kg). Strona nie
    podaje przy nich paczek. Jakie wymiary, wagę i EAN ma trzecia paczka (w numeracji brakuje 5902505058478, 5902505058508 i 5902505058539)?
60. **Inne paczki**: FERRO FE18/160 z pojemnikiem, EAN 5902505062437: karta ma 1,097 × 7 × 60 cm, najpewniej 179 cm (strona pokazuje „brak danych”); MATI MI18/180: trzy pierwsze paczki bez
    wymiarów i wagi oraz brak wagi netto łóżka; KUBO KB06, EAN 5902505050793: brak wagi; IRMA IM16/160 z pojemnikiem: EAN 5902505032157 przy dwóch paczkach (druga to chyba 5902505032102);
    DANTE DT21 i DT22: karta ma 3 i 4 paczki, sklep 4 i 5.
61. **MATI MI02**: karta podaje wysokość 62 cm i 4 paczki, a sklep 66 cm (nóżki 15 cm) i 3 paczki. Na stronie zostały dane z karty. Co jest prawdziwe?
62. **MILTON ST10**: karta ma netto 56,2 i brutto 53,45 kg, a ten sam stół w FERRO (EAN 5902505062819) odwrotnie. Zostawiliśmy zapis z karty, prosimy o poprawkę.
63. **Rysunki IRMA IM04 i IM05**: podają głębokość 405 mm, a IM04 także wysokość 850 mm. Karta, sklep i paczki mówią 39 cm i 89 cm, więc na stronie zostały wymiary z karty. Prosimy o nowe rysunki.
64. **Kolory kuchni TIFFANY**: „Biały połysk / szary połysk” ma na zdjęciach szare szafki dolne i białe górne, a „Biały / szary połysk” wszystkie fronty szare. Nazwy są prawie takie same. Czy możemy je
    zmienić na „Biały połysk / szary połysk (szafki dolne szare)” i „Biały / szary połysk (wszystkie fronty szare)”?
65. **Lewa i prawa**: strona dopisuje ją do nazwy (np. „Witryna lewa KRIS KS05”) według rodzaju w karcie, a gdy tam jej nie ma, według opisu albo sklepu (ASTON AN05 do AN10, DORIAN DN06 i DN07, IVO IV06 i IV07,
    LIONEL LI14 i LI15, NOEL NE05 i NE06, SNOBI SB08 i SB09, YORK Y16 i Y17). Prosimy uzupełnić rodzaj w tych kartach. PRISCO PR06 jest w kartach tylko lewa: czy jest też prawa?
66. **Zdjęcia innego mebla w kartach** (na stronie pominięte albo podmienione na właściwe z serwera): DANTE DT16 kaszmir, DT17 szary i DT22 antracyt, INTENSO IT10, IRMA IM14 i IM15, MILTON ML02 biały, YORK Y08.
67. **Pozostałe poprawki kart** są w `tools/data/korekty-kart.json` z uzasadnieniem (m.in. wysokość FORREST FR04, długość, pojemnik i stelaż łóżek IRMA IM16, wagi ATE AT15, paczki MI02, DT22, RM16 i SB08,
    opisy DANTE DT19 i S-LINE SL05). Prosimy przenieść je do kart w Navireo, bo te same błędy trafiają do sklepów.
68. **Skąd brać ceny po przełączeniu domeny**: `tools/data/import-ceny.py` czyta je ze sklepu pod liveomeble.pl, a tam stanie nowa strona. Pod jakim adresem zostanie sklep albo czy będzie eksport cen z Navireo?
    Do tego czasu ceny się nie odświeżą (skrypt zatrzyma się i nie skasuje obecnych).

## Baza salonów do sprawdzenia w Liveo (23.12.2026)

Na stronie jest 446 salonów: 441 w Polsce i 5 w Słowenii. Poprawki są w `tools/data/korekty-salonow.json`, prosimy przenieść je do bazy.

69. **LIVEO Meble, Borki 5, Raniżów** był w bazie jako salon (oferta: tapicerka). To adres siedziby, a strona mówi, że Liveo nie ma własnych salonów, więc wpis jest ukryty.
    Czy klient może tam obejrzeć i kupić meble? Jeśli tak, wpis wróci pod nazwą „LIVEO Meble”, a zdania o braku własnych salonów trzeba zmienić.
70. **Bielawa, 1 Maja 34 B/C** (Sklep Meblowy Urszula & Ryszard Szykowni): współrzędne w bazie wskazywały Wałbrzych. Czy adres w Bielawie jest aktualny? Pinezka stoi teraz w środku Bielawy.
    Tak samo „DOMART” w Gdowie (Gdów 990): miał współrzędne swojego drugiego salonu w Dobczycach.
71. **Dwa wpisy pod jednym adresem**: jeden salon czy dwa? AMAK-MEBLE, Zajęcza 14 B w Rzeszowie (dwie spółki); Supermeble24 i Handel Meblami Marcin Błoch, Sportowa 11 w Ostrzeszowie;
    dwie firmy Karbownik, Jastrzębska 192 w Wodzisławiu Śląskim (kody 44-300 i 44-304). Podwójny wpis Synak Meble w Świeciu już usunęliśmy.
72. **Niepełne albo niepewne zapisy**: Piastowska „/37” w Sierpcu, „Ostrołęcka Dylewo /4” w Kadzidle, Zawadka „26A/-” w Irządzach, Ljubljanska Cesta „/95” w Novo Mesto. Jaki jest poprawny zapis?
73. **MILTON LA11**: karta ma netto 22,34 i brutto 20,82 kg, a ta sama ława w FERRO odwrotnie. **MATI MI18/160**: netto 106,5 kg jest takie samo jak w MI18/140, a brutto o 9 kg większe. Prosimy o właściwe wagi.
74. **NAOMI NA04**: karta podaje 3 szuflady, a opis, układ 4D1S i zdjęcie jedną. **VENA VN08**: półka wisząca ma w karcie nóżki. **KUBO KB10**: karta podaje brak pojemnika, a opis szufladę na pościel. Co jest poprawne?
75. **MONTANA MT05 i MT06** (półki do szafy): opisy szaf je polecają, ale nie mamy ich kart. Czy są w sprzedaży?

## Wersje językowe (25.12.2026)

76. **Kto przeczyta wersję niemiecką, angielską i hiszpańską?** Do tego czasu te strony działają, ale są ukryte przed Google (`INDEXED` w `src/i18n/locale.js`), żeby setki niesprawdzonych
    tłumaczeń nie zaszkodziły pozycji polskiej strony. Co przeczytać i jak odsłonić język: `tools/i18n/README.md`. Kolejność: od języka, z którego Liveo ma najwięcej klientów, po jednym.
