#!/usr/bin/env python3
# Baza kodów pocztowych z położeniem dla wyszukiwarki salonów (GeoNames, licencja CC BY 4.0).
#   python3 tools/data/kody-pocztowe.py PL.txt src/data/kody-pocztowe.json
# PL.txt pochodzi z https://download.geonames.org/export/zip/PL.zip (kolumny: kraj, kod, miejscowość, województwo,
# kod województwa, powiat, kod powiatu, gmina, kod gminy, szerokość, długość, dokładność). Plik pobiera i przelicza
# ręczny workflow .github/workflows/kody-pocztowe.yml. Jeden kod może obejmować kilka miejscowości: gdy jest wśród nich
# siedziba gminy, bierzemy jej nazwę i położenie (czwarte pole wpisu = 1), inaczej środek kodu (medianę) i nazwę miejscowości
# najbliższej temu środkowi. Bez argumentów: sprawdzenie samego wyboru miejscowości.
# Baza w repo (19.12.2026) ma siedziby gmin tylko częściowo: prawie wszystkie miasta i część gmin wiejskich. Resztę da nowe przeliczenie.
import collections, csv, datetime, json, math, re, statistics, sys


def wpis(rows):
    """rows: (szerokość, długość, miejscowość, gmina) jednego kodu → [szerokość, długość, nazwa] albo z 1 na końcu."""
    lat, lng = statistics.median(r[0] for r in rows), statistics.median(r[1] for r in rows)
    freq = collections.Counter(r[2] for r in rows)
    near = lambda r: ((r[0] - lat) ** 2 + ((r[1] - lng) * 0.64) ** 2, -freq[r[2]])
    seats = [r for r in rows if r[2].lower() == r[3].lower()]
    if seats:
        r = min(seats, key=near)
        return [round(r[0], 3), round(r[1], 3), r[3], 1]  # zapis z kolumny gminy: „Rudnik nad Sanem”, a nie „Rudnik Nad Sanem”
    return [round(lat, 3), round(lng, 3), re.sub(' (Nad|Pod) ', lambda m: m[0].lower(), min(rows, key=near)[2])]


if len(sys.argv) == 1:
    kod = [(52.0, 21.4, 'Kąty', 'Otwock'), (52.04, 21.48, 'Kąty', 'Celestynów'), (52.05, 21.5, 'Celestynowo', 'Celestynów')]
    assert wpis(kod) == [52.04, 21.48, 'Kąty']
    assert wpis(kod + [(52.109, 21.265, 'Otwock', 'Otwock')]) == [52.109, 21.265, 'Otwock', 1]
    assert wpis([(50.44, 22.25, 'Rudnik Nad Sanem', 'Rudnik nad Sanem')])[2] == 'Rudnik nad Sanem'
    assert wpis([(51.3, 17.9, 'Słupia Pod Kępnem', 'Baranów')])[2] == 'Słupia pod Kępnem'
    assert wpis([(50.0, 20.0, 'Daleko', 'Daleko'), (51.0, 21.0, 'Blisko', 'Blisko'), (51.0, 21.0, 'Wieś', 'Blisko')])[2] == 'Blisko'
    print('wybór miejscowości działa; użycie: kody-pocztowe.py PL.txt src/data/kody-pocztowe.json')
    sys.exit()

src, out = sys.argv[1], sys.argv[2]
acc = {}
with open(src, encoding='utf-8') as f:
    for row in csv.reader(f, delimiter='\t'):
        if len(row) < 11 or row[0] != 'PL':
            continue
        code = row[1].replace('-', '').strip()
        if len(code) != 5 or not code.isdigit():
            continue
        try:
            lat, lng = float(row[9]), float(row[10])
        except ValueError:
            continue
        if not (48.9 <= lat <= 55.1 and 13.9 <= lng <= 24.3):  # poza Polską: błąd w danych
            continue
        acc.setdefault(code, []).append((lat, lng, row[2].strip(), row[7].strip()))

codes = {code: wpis(acc[code]) for code in sorted(acc)}

# Błędy GeoNames (zwykle literówka w kodzie, np. 42-300 = „Bielsko-Biała”, a to Myszków): kod, który leży ponad 45 km od
# środka kodów o tych samych trzech cyfrach, odpada. Wyszukiwarka bierze wtedy przybliżony środek okręgu.
# Mniejsze pomyłki poprawia lista: 58-260 stał pod Wałbrzychem, 43-460 w Toporowicach (43 km od Wisły), 05-400 we wsi Kąty.
RECZNE = {'42300': [50.575, 19.325, 'Myszków', 1], '58260': [50.69, 16.62, 'Bielawa', 1], '43460': [49.655, 18.86, 'Wisła', 1], '05400': [52.109, 21.265, 'Otwock', 1]}


def km(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


def bez_bledow(codes):
    groups = collections.defaultdict(list)
    for code in codes:
        groups[code[:3]].append(code)
    bad = set()
    for group in groups.values():
        if len(group) < 4:
            continue
        mid = [statistics.median(codes[c][i] for c in group) for i in (0, 1)]
        bad |= {c for c in group if km(codes[c], mid) > 45}
    out = {c: v for c, v in codes.items() if c not in bad} | RECZNE
    return dict(sorted(out.items())), sorted(bad)


codes, odrzucone = bez_bledow(codes)
print(f'odrzucone błędne położenia: {len(odrzucone)}: {", ".join(odrzucone)}')

data = {
    'source': 'GeoNames (geonames.org), licencja CC BY 4.0',
    'updated': datetime.date.today().isoformat(),
    'count': len(codes),
    'codes': codes,
}
with open(out, 'w', encoding='utf-8') as f:
    json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
print(f'{len(codes)} kodów, w tym {sum(len(v) > 3 for v in codes.values())} z siedzibą gminy → {out}')
