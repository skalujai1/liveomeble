// Miejscowości z bazy kodów pocztowych (GeoNames, src/data/kody-pocztowe.json): nazwa → środek i liczba kodów.
// Ta sama nazwa w kilku częściach kraju: wygrywa siedziba gminy (czwarte pole wpisu = 1), potem miasto, które ma co najmniej
// 80% kodów (Sosnowiec); bez wyraźnej przewagi („Nowa Wieś”) nazwę pomijamy i trzeba podać kod.
import kody from '../data/kody-pocztowe.json';

type Point = [lat: number, lng: number, name: string, seat?: number];
const codes = kody.codes as unknown as Record<string, Point>;
const KM = 25;
const byName = new Map<string, Point[]>();
for (const p of Object.values(codes)) {
  if (!byName.has(p[2])) byName.set(p[2], []);
  byName.get(p[2])!.push(p);
}

// siedziby dwóch gmin o tej samej nazwie: większe miasto
const MAIN: Record<string, string> = { Olesno: '46300', Oleśnica: '56400', Józefów: '05420' };
const middle = (n: number[]) => [...n].sort((a, b) => a - b)[n.length >> 1];

/** town: większe miasto (kilka kodów) albo siedziba gminy. */
export const places = [...byName].flatMap(([city, points]) => {
  const main = codes[MAIN[city]], seats = points.filter(p => p[3]);
  const from = main ? [main] : seats.length ? seats : points;
  const lat = middle(from.map(p => p[0])), lng = middle(from.map(p => p[1]));
  const near = (l: Point[]) => l.filter(p => Math.hypot((p[0] - lat) * 111, (p[1] - lng) * 69) <= KM).length;
  if (near(from) < from.length * 0.8) return [];
  const n = near(points);
  return [{ city, lat, lng, codes: n, town: n > 4 || seats.length > 0 }];
});
