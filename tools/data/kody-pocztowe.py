#!/usr/bin/env python3
# Baza kodów pocztowych z położeniem dla wyszukiwarki salonów (GeoNames, licencja CC BY 4.0).
#   python3 tools/data/kody-pocztowe.py PL.txt src/data/kody-pocztowe.json
# PL.txt pochodzi z https://download.geonames.org/export/zip/PL.zip (kolumny: kraj, kod, miejscowość, województwo,
# kod województwa, powiat, kod powiatu, gmina, kod gminy, szerokość, długość, dokładność). Plik pobiera i przelicza
# ręczny workflow .github/workflows/kody-pocztowe.yml. Jeden kod może obejmować kilka miejscowości: położenie to
# mediana ich współrzędnych, nazwa to miejscowość, która występuje przy kodzie najczęściej (przy remisie pierwsza).
import collections, csv, datetime, json, statistics, sys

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
        e = acc.setdefault(code, {'lat': [], 'lng': [], 'names': []})
        e['lat'].append(lat)
        e['lng'].append(lng)
        e['names'].append(row[2].strip())

codes = {}
for code in sorted(acc):
    e = acc[code]
    name = collections.Counter(e['names']).most_common(1)[0][0]
    codes[code] = [round(statistics.median(e['lat']), 3), round(statistics.median(e['lng']), 3), name]

data = {
    'source': 'GeoNames (geonames.org), licencja CC BY 4.0',
    'updated': datetime.date.today().isoformat(),
    'count': len(codes),
    'codes': codes,
}
with open(out, 'w', encoding='utf-8') as f:
    json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
print(f'{len(codes)} kodów → {out}')
