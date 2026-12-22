// Miejscowości z bazy kodów pocztowych (GeoNames, src/data/kody-pocztowe.json): nazwa → środek i liczba kodów.
// Ta sama nazwa w kilku częściach kraju: miasto wygrywa ze wsią, gdy ma co najmniej 80% kodów (Sosnowiec); bez wyraźnej
// przewagi („Nowa Wieś”) nazwę pomijamy i trzeba podać kod.
import kody from '../data/kody-pocztowe.json';

const KM = 25;
const byName = new Map<string, [number, number][]>();
for (const [lat, lng, name] of Object.values(kody.codes) as [number, number, string][]) {
  if (!byName.has(name)) byName.set(name, []);
  byName.get(name)!.push([lat, lng]);
}

// miasta z jednym kodem, pod którym baza podaje wieś obok (62-800 to w niej Niedźwiady)
for (const [city, code] of [['Kalisz', '62800'], ['Dębica', '39200'], ['Sieradz', '98200']]) {
  const at = (kody.codes as unknown as Record<string, [number, number, string]>)[code];
  if (at && !byName.has(city)) byName.set(city, Array(5).fill([at[0], at[1]]));
}
const middle = (n: number[]) => [...n].sort((a, b) => a - b)[n.length >> 1];

export const places = [...byName].flatMap(([city, points]) => {
  const lat = middle(points.map(p => p[0])), lng = middle(points.map(p => p[1]));
  const near = points.filter(p => Math.hypot((p[0] - lat) * 111, (p[1] - lng) * 69) <= KM).length;
  return near < points.length * 0.8 ? [] : [{ city, lat, lng, codes: near }];
});
