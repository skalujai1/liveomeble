// Testy brył mebli w perspektywie zdjęcia (src/lib/room-box.js): rzutowanie, upuszczenie, przyciąganie, wskazówka.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CAMERA, anchorOf, basePoint, boxWorld, cleanCamera, cropBack, describeBox, dimsFor, elevationFor, frameFor, freeSpot, gapBetween,
  guideSvg, keepTouching, moveBy, nearestInLine, nextTurn, parseDims, placeAt, placeBase, project, scaledCamera, shapes, snap, toFrame,
  toPlane, view,
} from '../../src/lib/room-box.js';
import * as rb from '../../src/lib/room-box.js';
import { cutout } from '../../src/lib/cutout.js';

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} ≉ ${b}`);
const V = view(1280, 853, { horizon: 46, height: 100, fov: 80, vp: 50 });

test('mebel na stojąco: skala z perspektywy, zdjęcie tylko gdy widać głównie front, mebel nie wychodzi z kadru', () => {
  const box = { ...placeAt(V, { ax: 50, ay: 80, turn: 0, w: 157, h: 60, d: 39, e: 0 }, 640, 640) };
  const st = rb.standee(V, box), far = rb.standee(V, placeAt(V, box, 640, 500));
  assert.ok(st && far && st.front);
  assert.ok(st.k > far.k, 'bliżej aparatu mebel jest większy');
  assert.ok(st.y >= Math.max(st.base[2][1], st.base[3][1]), 'zdjęcie mebla stoi przy przedniej krawędzi podstawy, nie przy tylnej');
  assert.equal(rb.standee(V, { ...box, turn: 90 }).front, false, 'bokiem do aparatu: bryła, nie zdjęcie');
  assert.equal(rb.standee(V, { ...box, turn: 180 }).front, false, 'tyłem do aparatu: bryła');
  assert.equal(rb.standee(V, { ...box, turn: 30 }).front, true);
  // przy lewej i dolnej krawędzi zdjęcia mebel wraca w kadr (z dokładnością do zaokrąglenia kotwicy do 0,1 %)
  for (const turn of [0, 90]) {
    const kept = rb.keepInFrame(V, placeAt(V, { ...box, turn }, 20, 850)), r = rb.outline(V, kept);
    assert.ok(r.x0 >= -2 && r.x1 <= V.width + 2 && r.y1 <= V.height + 2, `obrót ${turn}: ${JSON.stringify(r)}`);
  }
  assert.deepEqual(rb.keepInFrame(V, box), box, 'mebel w kadrze stoi tam, gdzie stał');
});

test('wycinanie mebla z białego tła: tło znika, biały front zostaje, prześwit między nogami tylko na życzenie', () => {
  const W = 40, H = 30, mk = () => {
    const px = new Uint8ClampedArray(W * H * 4).fill(255);
    const set = (x, y, v) => { for (let k = 0; k < 3; k++) px[(y * W + x) * 4 + k] = v; };
    for (let y = 8; y < 24; y++) for (let x = 10; x < 30; x++) set(x, y, 120); // mebel
    for (let y = 10; y < 14; y++) for (let x = 13; x < 27; x++) set(x, y, 246); // biały front (nie czysta biel)
    for (let y = 16; y < 22; y++) for (let x = 13; x < 27; x++) set(x, y, 255); // prześwit między nogami
    return px;
  };
  const alpha = (px, x, y) => px[(y * W + x) * 4 + 3];
  const a = mk(), ra = cutout(a, W, H);
  assert.deepEqual([ra.x0, ra.y0, ra.x1, ra.y1], [10, 8, 29, 23]);
  assert.equal(alpha(a, 0, 0), 0);
  assert.equal(alpha(a, 20, 12), 255, 'biały front zostaje');
  assert.equal(alpha(a, 20, 19), 255, 'zamknięta biel zostaje (lustro, biały wieniec)');
  assert.ok(ra.kept > 0.2 && ra.kept < 0.4);
  const b = mk();
  cutout(b, W, H, { holes: true });
  assert.equal(alpha(b, 20, 19), 0, 'prześwit między nogami znika');
  assert.equal(alpha(b, 20, 12), 255);
  assert.equal(cutout(new Uint8ClampedArray(W * H * 4).fill(90), W, H).kept, 1, 'zdjęcie bez białego tła zostaje całe');
});

test('ustawienia kamery: domyślne i przycięte do zakresu', () => {
  assert.deepEqual(cleanCamera(undefined), { ...DEFAULT_CAMERA });
  assert.deepEqual(cleanCamera({ horizon: 5, height: 900, fov: '75', vp: 'x' }), { horizon: 15, height: 220, fov: 75, vp: 50 });
});

test('punkt podłogi → zdjęcie → podłoga daje ten sam punkt, także w pokoju po skosie', () => {
  for (const cam of [{}, { vp: 89, fov: 80, horizon: 46, height: 100 }, { vp: 10, horizon: 30, height: 160 }]) {
    const W = view(1024, 768, cam);
    for (const p of [{ x: 0, z: 300 }, { x: -120, z: 420 }, { x: 90, z: 260 }]) {
      const uv = project(W, [p.x, 0, p.z]);
      assert.ok(uv);
      const back = toPlane(W, uv[0], uv[1]);
      near(back.x, p.x, 0.01); near(back.z, p.z, 0.01);
    }
  }
});

test('horyzont: daleki punkt na wysokości aparatu leży na linii horyzontu, a linie w głąb zbiegają się w vp', () => {
  const W = view(1280, 853, { horizon: 40, height: 120, fov: 70, vp: 80 });
  const far = project(W, [0, 120, 1e7]);
  near(far[1], 0.40 * 853, 0.5, 'horyzont');
  near(far[0], 0.80 * 1280, 0.5, 'punkt zbiegu');
  assert.equal(toPlane(W, 640, 0.30 * 853), null, 'nad horyzontem nie ma podłogi');
});

test('wymiary z katalogu i typowe wymiary rodzaju', () => {
  assert.deepEqual(parseDims('szer. 162,4 × wys. 50,6 × gł. 39,6 cm'), { w: 162.4, h: 50.6, d: 39.6 });
  assert.deepEqual(parseDims('szer. 108 × wys. 74 cm'), { w: 108, h: 74, d: 0 });
  assert.equal(parseDims(''), null);
  assert.deepEqual(dimsFor('lustro', 'szer. 108 × wys. 74 cm'), { w: 108, h: 74, d: 2 });
  assert.deepEqual(dimsFor('rtv', ''), { w: 160, h: 50, d: 40 });
  assert.equal(elevationFor('polka'), 135);
  assert.equal(elevationFor('komoda'), 0);
});

test('bryła bliżej aparatu jest większa, a wysoka witryna wyższa od szafki RTV', () => {
  const rtv = { ax: 50, ay: 70, turn: 0, w: 160, h: 50, d: 40 };
  const far = shapes(V, rtv), close = shapes(V, { ...rtv, ay: 90 });
  assert.ok(close.bbox.x1 - close.bbox.x0 > (far.bbox.x1 - far.bbox.x0) * 1.3);
  const tall = shapes(V, { ...rtv, w: 55, h: 193, d: 40 });
  assert.ok(tall.bbox.y1 - tall.bbox.y0 > (far.bbox.y1 - far.bbox.y0) * 2.5);
  // front widoczny przy turn 0, przy turn 90 bok zamiast frontu od strony aparatu po lewej
  assert.ok(far.faces.some(f => f.kind === 'front'));
  assert.ok(far.faces.every(f => f.kind !== 'back'));
});

test('upuszczenie: podstawa bryły pod palcem, nad horyzontem kotwica schodzi na podłogę', () => {
  const box = { ax: 50, ay: 80, turn: 0, w: 55, h: 193, d: 40 };
  const b = placeAt(V, box, 400, 700);
  const s = shapes(V, b);
  near(b.ax, 31.3, 0.1); near(b.ay, 82.1, 0.1);
  near((s.bbox.x0 + s.bbox.x1) / 2, 400, 20, 'środek w poziomie (z widocznym bokiem)');
  near(s.bbox.y1, 700, 35, 'dół bryły przy palcu (przednia krawędź bliżej aparatu)');
  const top = placeAt(V, box, 640, 10);
  assert.ok(top.ay > 46);
  assert.ok(boxWorld(V, top));
});

test('przesunięcie i obroty', () => {
  const b = moveBy(V, { ax: 50, ay: 80, turn: 0, w: 100, h: 80, d: 40 }, 128, 0);
  assert.equal(b.ax, 60);
  assert.equal(nextTurn(0), 90);
  assert.equal(nextTurn(90), -90);
  assert.equal(nextTurn(-90), 0);
});

test('przyciąganie: tyły w jednej linii i boki stykają się', () => {
  const a = { ax: 40, ay: 70, turn: 0, w: 160, h: 50, d: 40 };
  const wa = boxWorld(V, a);
  // druga bryła 8 cm obok i 10 cm bliżej aparatu
  const pos = anchorOf(V, wa.x + 80 + 8 + 50, wa.z - 10);
  const b = { ...pos, turn: 0, w: 100, h: 90, d: 40 };
  const r = snap(V, b, [a, b]);
  assert.equal(r.back, true);
  assert.equal(r.side, 'left');
  const wb = boxWorld(V, r.box);
  near(wb.z, wa.z, 1.5, 'tył');
  near(wb.x - 50, wa.x + 80, 1.5, 'styk');
  near(gapBetween(V, a, r.box), 0, 1.5);
  // daleko: bez przyciągania
  const far = { ...anchorOf(V, wa.x + 300, wa.z - 150), turn: 0, w: 100, h: 90, d: 40 };
  const r2 = snap(V, far, [a, far]);
  assert.equal(r2.back, false);
  assert.equal(r2.side, null);
});

test('wskazówka SVG: bryły od najdalszej, numery jak w zapytaniu', () => {
  const boxes = [{ ax: 30, ay: 62, turn: 0, w: 160, h: 50, d: 40 }, { ax: 60, ay: 85, turn: 90, w: 100, h: 45, d: 60 }];
  const svg = guideSvg(1280, 853, { horizon: 46, height: 100, fov: 80 }, boxes);
  assert.match(svg, /^<svg[^>]+width="1280" height="853"/);
  assert.equal((svg.match(/<g>/g) || []).length, 2);
  assert.ok(svg.indexOf('>1</text>') < svg.indexOf('>2</text>'), 'dalsza bryła (1) rysowana pierwsza');
  const d = describeBox(V, boxes[1]);
  assert.equal(d.facing, 'right');
  assert.ok(d.x0 < d.x1 && d.y0 < d.y1);
});

test('wskazówka SVG: mebel bez bryły (null) nie przesuwa numerów pozostałych', () => {
  const svg = guideSvg(1280, 853, { horizon: 46, height: 100, fov: 80 }, [null, { ax: 50, ay: 80, turn: 0, w: 100, h: 80, d: 40 }]);
  assert.equal((svg.match(/<g>/g) || []).length, 1);
  assert.match(svg, />2<\/text>/);
  assert.doesNotMatch(svg, />1<\/text>/);
});

test('wskazówka SVG z podglądem mebla: packshot tylko w bryle frontem do zdjęcia, pod krawędziami i numerem', () => {
  const cam = { horizon: 46, height: 100, fov: 80 };
  const boxes = [{ ax: 30, ay: 62, turn: 0, w: 160, h: 50, d: 40 }, { ax: 60, ay: 85, turn: 90, w: 100, h: 45, d: 60 }];
  const pic = 'data:image/png;base64,AAAA';
  const svg = guideSvg(1280, 853, cam, boxes, [pic, pic]);
  assert.equal((svg.match(/<image /g) || []).length, 1, 'bryła bokiem bez podglądu');
  assert.match(svg, /<filter id="lv-bez-tla"/);
  assert.match(svg, /<image href="data:image\/png;base64,AAAA"[^>]+clip-path="url\(#lv-c1\)"/);
  const i = svg.indexOf('<image ');
  assert.ok(svg.indexOf('fill="none" stroke="#262626"', i) > i && svg.indexOf('>1</text>') > i, 'krawędzie i numer nad podglądem');
  assert.doesNotMatch(guideSvg(1280, 853, cam, boxes), /<defs>|<image /, 'bez podglądów jak dotąd');
});

test('suwak wielkości: niższa kamera, bryła większa o tyle samo procent, w tym samym miejscu zdjęcia', () => {
  const cam = { horizon: 46, height: 100, fov: 80, vp: 50 };
  assert.deepEqual(scaledCamera(cam, 100), cam);
  assert.equal(scaledCamera(cam, 125).height, 80);
  assert.equal(scaledCamera(cam, 500).height, scaledCamera(cam, 140).height, 'suwak przycięty do zakresu');
  // poza zakresem kamery z modelu (60–220 cm), a widok i tak go używa
  assert.equal(view(1280, 853, scaledCamera({ ...cam, height: 60 }, 140)).ch, 42.9);
  const box = { ax: 50, ay: 75, turn: 0, w: 120, h: 80, d: 40 };
  const a = shapes(view(1280, 853, cam), box), b = shapes(view(1280, 853, scaledCamera(cam, 130)), box);
  // o tyle procent co suwak (trochę więcej, bo przód bryły też podchodzi bliżej aparatu)
  near((b.bbox.x1 - b.bbox.x0) / (a.bbox.x1 - a.bbox.x0), 1.32, 0.03, 'szerokość');
  near((a.bbox.x0 + a.bbox.x1) / 2, (b.bbox.x0 + b.bbox.x1) / 2, 0.5, 'środek w poziomie');
});

test('kadr dla modelu: proporcje 3:2 bez marginesów, 5:4 i 4:5 z marginesami do 4:3 i 3:4', () => {
  assert.deepEqual(frameFor(1280, 853), { aspect: '3:2', width: 1280, height: 853, x: 0, y: 0, w: 1280, h: 853 });
  assert.deepEqual(frameFor(1024, 682), { aspect: '3:2', width: 1024, height: 682, x: 0, y: 0, w: 1024, h: 682 });
  assert.equal(frameFor(1024, 768).x, 0);
  const wide = frameFor(1280, 1024);
  assert.deepEqual(wide, { aspect: '4:3', width: 1365, height: 1024, x: 43, y: 0, w: 1280, h: 1024 });
  const tall = frameFor(1024, 1280);
  assert.deepEqual(tall, { aspect: '3:4', width: 1024, height: 1365, x: 0, y: 43, w: 1024, h: 1280 });
  // bryła w procentach zdjęcia → procenty kadru; prostokąt zdjęcia w obrazie z modelu (inna rozdzielczość, te same proporcje)
  const d = toFrame({ x0: 0, y0: 50, x1: 100, y1: 100, floor: 90, front: { x0: 0, y0: 60, x1: 50, y1: 100 }, facing: 'camera' }, wide);
  assert.deepEqual(d, { x0: 3, y0: 50, x1: 97, y1: 100, floor: 90, front: { x0: 3, y0: 60, x1: 50, y1: 100 }, facing: 'camera' });
  assert.equal(toFrame({ x0: 10, y0: 10, x1: 20, y1: 20, floor: 20, front: null, facing: 'left' }, tall).front, null);
  const r = cropBack(wide, 1365 * 0.75, 1024 * 0.75);
  near(r.x, 32.25, 0.01); near(r.w, 960, 0.01); assert.equal(r.y, 0); near(r.h, 768, 0.01);
  assert.equal(toFrame(null, wide), null);
});

test('klik w miniaturę: bryła na środku podłogi, kolejne obok poprzednich (stykają się, tyły w jednej linii)', () => {
  const rtv = { ax: 50, ay: 50, turn: 0, w: 160, h: 50, d: 40 };
  const a = freeSpot(V, { ...rtv }, []);
  near(a.ax, 50, 0.1);
  assert.ok(a.ay > 46 && a.ay < 100);
  const b = freeSpot(V, { ...rtv, w: 60, h: 190 }, [a]);
  near(gapBetween(V, a, b), 0, 1.5, 'druga przy pierwszej');
  near(boxWorld(V, b).z + 20, boxWorld(V, a).z + 20, 1.5, 'tyły w jednej linii');
  const c = freeSpot(V, { ...rtv, w: 60, h: 190 }, [a, b]);
  near(gapBetween(V, a, c), 0, 1.5, 'trzecia z drugiej strony pierwszej');
  assert.ok((c.ax - a.ax) * (b.ax - a.ax) < 0);
  // bryła przy bocznej ścianie: kolejna z tym samym obrotem staje wzdłuż tej ściany
  const side = { ...a, turn: 90, ax: 20, ay: 75 };
  const d = freeSpot(V, { ...rtv, w: 80, turn: 90 }, [{ ...rtv, ax: 50, ay: 62 }, side]);
  near(gapBetween(V, side, d), 0, 1.5, 'obok bryły przy ścianie');
  near(boxWorld(V, d).x, boxWorld(V, side).x, 1.5, 'tył przy tej samej ścianie');
});

test('sąsiad w jednej linii i stykające się bryły po zmianie kamery albo suwaka', () => {
  const a = { ax: 40, ay: 70, turn: 0, w: 160, h: 50, d: 40 };
  const wa = boxWorld(V, a);
  const b = snap(V, { ...anchorOf(V, wa.x + 80 + 5 + 50, wa.z), turn: 0, w: 100, h: 90, d: 40 }, [a], 12).box;
  const far = { ...anchorOf(V, wa.x - 300, wa.z - 200), turn: 0, w: 60, h: 60, d: 40 };
  assert.deepEqual(nearestInLine(V, b, [a, b, far]), { i: 0, gap: 0 });
  assert.equal(nearestInLine(V, far, [a, b]), null);
  // większe bryły: bez poprawki zachodzą na siebie, po poprawce dalej się stykają, a pierwsza stoi w tym samym miejscu
  const V2 = view(1280, 853, scaledCamera(V.cam, 130));
  assert.ok(gapBetween(V2, a, b) < -10);
  const [a2, b2, far2] = keepTouching(V, V2, [a, b, far]);
  assert.equal(a2, a);
  assert.equal(far2, far);
  near(gapBetween(V2, a2, b2), 0, 1.5);
});

test('opis bryły: obrys samego frontu (jaśniejsza ściana) w obrysie całej bryły, bez frontu, gdy go nie widać', () => {
  // komoda 108 × 88 × 45 cm po lewej stronie zdjęcia: widać front, wierzch i prawy bok
  const chest = { ax: 30, ay: 75, turn: 0, w: 108, h: 88, d: 45 };
  const d = describeBox(V, chest);
  assert.ok(d.front, 'front widoczny');
  assert.equal(d.front.x0, d.x0, 'lewa krawędź frontu = lewa krawędź bryły');
  assert.ok(d.front.x1 < d.x1, 'prawy bok poza frontem');
  assert.ok(d.front.y0 > d.y0, 'wierzch nad frontem');
  assert.equal(d.front.y1, d.y1, 'dół frontu = dół bryły');
  // proporcje frontu na zdjęciu bliskie 108 : 88 (a nie szerokości całego obrysu z bokiem)
  const fw = (d.front.x1 - d.front.x0) * 12.8, fh = (d.front.y1 - d.front.y0) * 8.53;
  near(fw / fh, 108 / 88, 0.12, 'proporcje frontu');
  // bryła przy lewej ścianie po prawej stronie zdjęcia: front patrzy w prawo, od aparatu go nie widać
  assert.equal(describeBox(V, { ...chest, ax: 75, turn: 90 }).front, null);
  // ta sama bryła po lewej stronie: front zwrócony do środka pokoju, a obok niego długi bok bryły
  const s = describeBox(V, { ...chest, ax: 20, turn: 90 });
  assert.ok(s.front && s.front.x0 > s.x0 + 5 && s.front.x1 === s.x1, JSON.stringify(s));
});

test('mebel wiszący pod palcem: spód lustra (100 cm nad podłogą) tam, gdzie palec; mebel stojący jak placeAt', () => {
  const V150 = view(1280, 853, { horizon: 46, height: 150, fov: 80 });
  const mirror = { ax: 50, ay: 80, turn: 0, ...dimsFor('lustro', 'szer. 108 × wys. 74 cm'), e: elevationFor('lustro') };
  const b = placeBase(V150, mirror, 500, 470);
  const p = basePoint(V150, b);
  near(p[0], 500, 1, 'spód w poziomie'); near(p[1], 470, 1, 'spód w pionie');
  assert.ok(b.ay > 470 / 8.53 + 5, 'kotwica na podłodze niżej na zdjęciu');
  // lustro na wysokości aparatu (100 cm) leży na horyzoncie: bez punktu pod palcem zostaje placeAt
  assert.deepEqual(placeBase(V, mirror, 500, 470), placeAt(V, mirror, 500, 470));
  const rtv = { ax: 50, ay: 80, turn: 0, w: 160, h: 50, d: 40 };
  assert.deepEqual(placeBase(V, rtv, 500, 700), placeAt(V, rtv, 500, 700));
  near(basePoint(V, placeAt(V, rtv, 500, 700))[1], 700, 0.6);
  // półka nad aparatem (135 cm > 100 cm): palec pod horyzontem nie trafia w jej wysokość, zostaje placeAt
  const shelf = { ...rtv, h: 22, d: 23, e: elevationFor('polka') };
  assert.deepEqual(placeBase(V, shelf, 500, 700), placeAt(V, shelf, 500, 700));
  const up = placeBase(V, shelf, 500, 300);
  near(basePoint(V, up)[1], 300, 1, 'półka nad horyzontem pod palcem');
});

test('meble wiszące: półka jeździ po ścianach (na wprost, lewa, prawa), nie wisi w powietrzu', () => {
  const cam = { horizon: 46, height: 130, fov: 75, vp: 50, walls: { back: [50, 66], left: [12, 64], right: [88, 64] } };
  const V = rb.view(1024, 682, cam);
  const W = rb.wallsOf(V);
  assert.ok(W.known && W.zb > 400 && W.zb < 900, `ściana na wprost ${W.zb}`);
  assert.ok(W.xl < 0 && W.xr > 0, 'lewa ściana z lewej, prawa z prawej strony aparatu');
  const shelf = { ax: 50, ay: 78, turn: 0, w: 134, h: 22, d: 23, e: 135 };
  // środek zdjęcia, nad podłogą: półka tyłem do ściany na wprost
  const back = rb.placeOnWall(V, shelf, 512, 300);
  const ob = rb.boxWorld(V, back);
  assert.equal(back.turn, 0);
  assert.ok(Math.abs(ob.z + shelf.d / 2 - W.zb) < 3, `tył półki na ścianie (${(ob.z + shelf.d / 2).toFixed(1)} ≈ ${W.zb.toFixed(1)})`);
  assert.ok(back.e >= rb.WALL_E[0] && back.e + shelf.h <= rb.WALL_E[1], `wysokość z palca w granicach (${back.e})`);
  // wyżej na zdjęciu = wyżej na ścianie
  assert.ok(rb.placeOnWall(V, shelf, 512, 250).e > back.e, 'palec wyżej, półka wyżej');
  // przy lewej krawędzi zdjęcia: lewa ściana, front w prawo; przy prawej: prawa ściana, front w lewo
  const left = rb.placeOnWall(V, shelf, 60, 330), right = rb.placeOnWall(V, shelf, 1000, 330);
  assert.deepEqual([left.turn, right.turn], [90, -90]);
  assert.ok(Math.abs(rb.boxWorld(V, left).x - shelf.d / 2 - W.xl) < 3, 'tył półki na lewej ścianie');
  assert.ok(Math.abs(rb.boxWorld(V, right).x + shelf.d / 2 - W.xr) < 3, 'tył półki na prawej ścianie');
  // na ścianie na wprost półka nie wychodzi poza narożniki
  const edge = rb.placeOnWall(V, shelf, rb.project(V, [W.xl + 5, 140, W.zb])[0], rb.project(V, [W.xl + 5, 140, W.zb])[1]);
  assert.ok(rb.boxWorld(V, edge).x - shelf.w / 2 >= W.xl - 1, 'półka mieści się na ścianie');
  // punkt chwytu: palec na tym punkcie zostawia półkę w miejscu
  const wp = rb.wallPointOf(V, back), again = rb.placeOnWall(V, back, wp[0], wp[1]);
  assert.ok(Math.abs(again.ax - back.ax) < 0.3 && Math.abs(again.ay - back.ay) < 0.3 && Math.abs(again.e - back.e) < 1, 'chwyt bez skoku');
});

test('meble wiszące: bez ścian z kamery ściana za najdalszym meblem; klik stawia półkę na ścianie na wprost', () => {
  const V = rb.view(1024, 682, { horizon: 46, height: 130, fov: 75, vp: 50 });
  const rtv = { ax: 50, ay: 72, turn: 0, w: 160, h: 50, d: 40 };
  const W = rb.wallsOf(V, [rtv]);
  assert.equal(W.known, false);
  assert.ok(Math.abs(W.zb - (rb.boxWorld(V, rtv).z + 20)) < 1, 'ściana za szafką RTV');
  const shelf = { ax: 50, ay: 78, turn: 0, w: 120, h: 22, d: 23, e: 135 };
  const free = rb.freeSpot(V, shelf, [rtv]);
  assert.equal(free.turn, 0);
  assert.equal(free.e, 135);
  assert.ok(Math.abs(rb.boxWorld(V, free).z + shelf.d / 2 - W.zb) < 3, 'półka z kliknięcia na ścianie');
  // druga półka na tej samej wysokości obok pierwszej, nie na niej
  const second = rb.freeSpot(V, shelf, [rtv, free]);
  const g = rb.gapBetween(V, second, free);
  assert.ok(g !== null && g >= 0, `druga półka obok (${g} cm)`);
});

test('półka nad szafką RTV nie „zachodzi” na nią i nie dosuwa się do jej boku', () => {
  const V = rb.view(1024, 682, { horizon: 46, height: 130, fov: 75, vp: 50 });
  const rtv = { ax: 50, ay: 72, turn: 0, w: 160, h: 50, d: 40 };
  const o = rb.boxWorld(V, rtv);
  const a = rb.anchorOf(V, o.x + 30, o.z + 20 - 11.5);
  const shelf = { ...a, turn: 0, w: 134, h: 22, d: 23, e: 135 };
  assert.equal(rb.gapBetween(V, shelf, rtv), null);
  assert.deepEqual(rb.snap(V, shelf, [rtv], 12).box, shelf);
});

test('meble stojące: przy ścianie dosuwają się do niej (ława też), nie wchodzą w ścianę; daleko od ścian bez zmian', () => {
  const V = rb.view(1024, 682, { horizon: 46, height: 130, fov: 75, vp: 50, walls: { back: [50, 66], left: [12, 64], right: [88, 64] } });
  const W = rb.wallsOf(V);
  const lawa = { turn: 0, w: 102, h: 49, d: 67 };
  const at = (x, z) => ({ ...lawa, ...rb.anchorOf(V, x, z) });
  // 15 cm od ściany na wprost: tył ławy na ścianie
  const near = rb.toWall(V, at(0, W.zb - 33.5 - 15));
  assert.equal(near.wall, 'back');
  assert.ok(Math.abs(rb.boxWorld(V, near.box).z + 33.5 - W.zb) < 2, 'ława dosunięta do ściany');
  // „za ścianą”: cofnięta do ściany
  const through = rb.toWall(V, at(0, W.zb + 40));
  assert.ok(Math.abs(rb.boxWorld(V, through.box).z + 33.5 - W.zb) < 2, 'ława nie wchodzi w ścianę');
  // na środku pokoju: bez zmian
  const mid = at(0, W.zb - 200);
  assert.deepEqual(rb.toWall(V, mid), { box: mid, wall: null });
  // przy lewej ścianie (obrócona bokiem): bok przy ścianie
  const side = { turn: 90, w: 160, h: 50, d: 40 };
  const left = rb.toWall(V, { ...side, ...rb.anchorOf(V, W.xl + 20 + 10, W.zb - 150) });
  assert.equal(left.wall, 'left');
  assert.ok(Math.abs(rb.boxWorld(V, left.box).x - 20 - W.xl) < 2, 'tył przy lewej ścianie');
  // bez ścian z kamery: nic nie dosuwa
  const V0 = rb.view(1024, 682, { horizon: 46, height: 130, fov: 75, vp: 50 });
  const b0 = { ...lawa, ...rb.anchorOf(V0, 0, 400) };
  assert.deepEqual(rb.toWall(V0, b0), { box: b0, wall: null });
});

test('obrót o dowolny kąt: kąt i kierunek frontu dla modelu, mocno ukośnie bez dosuwania', () => {
  assert.deepEqual([rb.normTurn(370), rb.normTurn(-190), rb.normTurn(180), rb.normTurn(-180), rb.normTurn(29.6)], [10, 170, 180, 180, 30]);
  const V = rb.view(1024, 682, { horizon: 46, height: 130, fov: 75, vp: 50, walls: { back: [50, 66], left: [12, 64], right: [88, 64] } });
  const lawa = { ax: 50, ay: 75, turn: 30, w: 102, h: 49, d: 67 };
  const d30 = rb.describeBox(V, lawa);
  assert.deepEqual([d30.facing, d30.angle], ['camera', 30]);
  assert.deepEqual([rb.describeBox(V, { ...lawa, turn: 120 }).facing, rb.describeBox(V, { ...lawa, turn: -100 }).facing, rb.describeBox(V, { ...lawa, turn: 180 }).facing], ['right', 'left', 'away']);
  // obrys z góry obróconej bryły jest szerszy niż sam front (narożniki wystają)
  const flat = rb.shapes(V, { ...lawa, turn: 0 }).bbox, rot = rb.shapes(V, lawa).bbox;
  assert.ok(rot.x1 - rot.x0 > (flat.x1 - flat.x0) * 0.9, 'obrócona ława ma sensowny obrys');
  // przy 40° nie dosuwa się do sąsiada ani do ściany; przy 180° dosuwa się do ściany tyłem do zdjęcia
  const W = rb.wallsOf(V);
  const nearWall = { ...lawa, turn: 40, ...rb.anchorOf(V, 0, W.zb - 45) };
  assert.equal(rb.toWall(V, nearWall).wall, null, '40°: stoi swobodnie');
  const other = { ...lawa, turn: 30, ...rb.anchorOf(V, 120, W.zb - 200) };
  assert.deepEqual(rb.snap(V, { ...lawa, ...rb.anchorOf(V, 10, W.zb - 200) }, [other], 12).back, false);
  assert.equal(rb.gapBetween(V, other, { ...other, ...rb.anchorOf(V, 0, W.zb - 200) }), null);
  const away = rb.toWall(V, { ...lawa, turn: 180, ...rb.anchorOf(V, 0, W.zb - 45) });
  assert.equal(away.wall, 'back');
  assert.ok(Math.abs(rb.boxWorld(V, away.box).z + 33.5 - W.zb) < 2, '180°: dosunięta do ściany');
});


test('dosuwanie z marginesem 30°: bryła obrócona o kilka stopni prostuje się przy ścianie i przy sąsiedzie', () => {
  const V = rb.view(1024, 682, { horizon: 46, height: 130, fov: 75, vp: 50, walls: { back: [50, 66], left: [12, 64], right: [88, 64] } });
  const W = rb.wallsOf(V);
  assert.deepEqual([rb.nearestRight(20), rb.nearestRight(-160), rb.nearestRight(75)], [{ turn: 0, off: 20 }, { turn: 180, off: 20 }, { turn: 90, off: 15 }]);
  // regał obrócony o 20°, 15 cm od ściany: dosunięty i wyprostowany
  const regal = { turn: 20, w: 55, h: 197, d: 35 };
  const r = rb.toWall(V, { ...regal, ...rb.anchorOf(V, 0, W.zb - 17.5 - 15) });
  assert.equal(r.wall, 'back');
  assert.equal(r.box.turn, 0);
  assert.ok(Math.abs(rb.boxWorld(V, r.box).z + 17.5 - W.zb) < 2, 'tył regału na ścianie');
  // daleko od ściany obrót zostaje taki, jaki był
  const free = { ...regal, ...rb.anchorOf(V, 0, W.zb - 200) };
  assert.deepEqual(rb.toWall(V, free), { box: free, wall: null });
  // odklejanie: 35 cm od ściany zwykle bez dosuwania, ale bryła dosunięta chwilę wcześniej (WALL_HOLD_CM) zostaje przy ścianie
  const at35 = { ...regal, turn: 0, ...rb.anchorOf(V, 0, W.zb - 17.5 - 35) };
  assert.equal(rb.toWall(V, at35).wall, null);
  assert.equal(rb.toWall(V, at35, [], rb.WALL_HOLD_CM).wall, 'back');
});

test('sąsiedzi równolegli: biurko przodem do zdjęcia dosuwa się bokiem do komody odwróconej o 180°', () => {
  const komoda = { ax: 40, ay: 70, turn: 180, w: 157, h: 88, d: 40 };
  const wk = boxWorld(V, komoda);
  // biurko 8 cm obok komody i 6 cm bliżej aparatu, obrócone o 12° (prostuje się)
  const biurko = { ...anchorOf(V, wk.x + 78.5 + 8 + 64, wk.z - 6), turn: 12, w: 128, h: 77, d: 40 };
  const r = snap(V, biurko, [komoda]);
  assert.equal(r.side, 'left');
  assert.equal(r.box.turn, 0);
  near(boxWorld(V, r.box).x - 64, wk.x + 78.5, 1.5, 'styk boków');
  near(gapBetween(V, komoda, r.box), 0, 1.5);
  // ława i stół stoją swobodnie, komoda nie
  assert.deepEqual([rb.freeStanding('lawa'), rb.freeStanding('stol'), rb.freeStanding('komoda')], [true, true, false]);
});

test('meble stojące zawsze w pokoju: za ścianą na wprost albo boczną cofają się do niej (ława też), bez ścian bez zmian', () => {
  const V = rb.view(1024, 682, { horizon: 46, height: 130, fov: 75, vp: 50, walls: { back: [50, 66], left: [12, 64], right: [88, 64] } });
  const W = rb.wallsOf(V);
  const lawa = { turn: 0, w: 102, h: 47, d: 67 };
  const at = (x, z) => ({ ...lawa, ...rb.anchorOf(V, x, z) });
  // 20.12: ława „za” tylną ścianą (na zdjęciu na ścianie nad komodą) wraca na podłogę, tyłem przy ścianie
  const behind = rb.insideRoom(V, at(0, W.zb + 120));
  near(rb.boxWorld(V, behind).z + 33.5, W.zb, 2, 'tył ławy przy ścianie na wprost');
  // za lewą ścianą: bok przy ścianie
  const left = rb.insideRoom(V, at(W.xl - 60, W.zb - 150));
  near(rb.boxWorld(V, left).x - 51, W.xl, 2, 'bok przy lewej ścianie');
  // w pokoju: bez zmian; półka (wisi) bez zmian; bez ścian z kamery bez zmian
  const mid = at(0, W.zb - 200);
  assert.deepEqual(rb.insideRoom(V, mid), mid);
  const shelf = { ...at(0, W.zb + 50), e: 135 };
  assert.deepEqual(rb.insideRoom(V, shelf), shelf);
  const V0 = rb.view(1024, 682, { horizon: 46, height: 130, fov: 75, vp: 50 });
  const b0 = { ...lawa, ...rb.anchorOf(V0, 0, 900) };
  assert.deepEqual(rb.insideRoom(V0, b0), b0);
  // klik w miniaturę w płytkim pokoju: żadna próba nie ląduje za ścianą
  const others = [at(-60, W.zb - 120), at(60, W.zb - 120), at(0, W.zb - 60)];
  const placed = rb.freeSpot(V, lawa, others);
  assert.ok(rb.boxWorld(V, placed).z + 33.5 <= W.zb + 1, 'freeSpot w pokoju');
});

test('drzwi i okna: półka nie wisi w otworze, wysoka szafa nie zasłania okna, niska komoda pod oknem zostaje', () => {
  const cam = { horizon: 46, height: 130, fov: 75, vp: 50, walls: { back: [50, 66], left: [12, 64], right: [88, 64] } };
  // drzwi na ścianie na wprost (55–65 % szerokości, od podłogi), okno na lewo (20–35 %, od wysokości parapetu)
  const V = rb.view(1024, 682, { ...cam, openings: [[55, 32, 65, 66], [20, 30, 35, 52]] });
  assert.equal(rb.cleanCamera(V.cam).openings.length, 2);
  const ops = rb.openingsOf(V);
  const door = ops.find(o => o.lo < 10), win = ops.find(o => o.lo > 40);
  assert.ok(door && win, `otwory: ${JSON.stringify(ops)}`);
  assert.equal(door.wall, 'back');
  assert.ok(door.hi > 150 && door.hi < 260, `wysokość drzwi ${door.hi}`);
  const along = b => rb.boxWorld(V, b).x;
  const clear = (b, op) => { const x = along(b); return x + b.w / 2 <= op.a - rb.OPENING_GAP_CM + 1 || x - b.w / 2 >= op.b + rb.OPENING_GAP_CM - 1; };
  // 20.12: półka upuszczona w drzwiach przesuwa się obok nich
  const shelf = { ax: 0, ay: 0, turn: 0, w: 98.4, h: 20, d: 26.2, e: 135 };
  const onDoor = rb.placeOnWall(V, shelf, 0.6 * 1024, 0.45 * 682);
  assert.ok(clear(onDoor, door), 'półka obok drzwi');
  // komoda stojąca przy ścianie na wprost w drzwiach też (dosunięcie do ściany)
  const komoda = { turn: 0, w: 108, h: 88, d: 40 };
  const W = rb.wallsOf(V);
  const inDoor = rb.toWall(V, { ...komoda, ...rb.anchorOf(V, (door.a + door.b) / 2, W.zb - 20 - 10) });
  assert.equal(inDoor.wall, 'back');
  assert.ok(clear(inDoor.box, door), 'komoda nie zastawia drzwi');
  // niska szafka RTV pod oknem zostaje, wysoka witryna przesuwa się obok okna
  const rtv = { turn: 0, w: 160, h: 50, d: 40 };
  const underWin = rb.toWall(V, { ...rtv, ...rb.anchorOf(V, (win.a + win.b) / 2, W.zb - 20 - 10) });
  near(along(underWin.box), (win.a + win.b) / 2, 2, 'RTV pod oknem bez zmian');
  const tall = { turn: 0, w: 60, h: 197, d: 40 };
  const tallWin = rb.toWall(V, { ...tall, ...rb.anchorOf(V, (win.a + win.b) / 2, W.zb - 20 - 10) });
  assert.ok(clear(tallWin.box, win), 'witryna obok okna');
  // bez otworów (stara kamera w pamięci karty): bez zmian
  const V0 = rb.view(1024, 682, cam);
  const s0 = rb.placeOnWall(V0, shelf, 0.6 * 1024, 0.45 * 682);
  assert.deepEqual(rb.avoidOpenings(V0, s0), s0);
});

test('zamiana mebla: tył w tej samej linii, bok przy sąsiedzie, ława środkiem w tym samym miejscu', () => {
  const at = (x, z, w, d, turn = 0) => ({ ...anchorOf(V, x, z), turn, w, h: 80, d, e: 0 });
  const a = at(-80, 420, 100, 40);
  const b = at(-80 + 50 + 30, 420, 60, 40); // styka się prawym bokiem A
  near(gapBetween(V, a, b), 0, 2, 'przed zamianą stykają się');
  const wide = rb.swapInPlace(V, b, { w: 120, h: 50, d: 50 }, [a]);
  near(gapBetween(V, a, wide), 0, 2, 'szersza dalej przy A');
  near(boxWorld(V, wide).z + 25, boxWorld(V, b).z + 20, 2, 'tył w tej samej linii');
  assert.equal(wide.turn, b.turn);
  assert.equal(wide.w, 120);
  // A zamieniona na węższą: styka się z B (z prawej), więc lewy bok A się przesuwa, a prawy zostaje przy B
  const narrow = rb.swapInPlace(V, a, { w: 60, h: 80, d: 40 }, [b]);
  near(gapBetween(V, narrow, b), 0, 2, 'węższa dalej przy B');
  // bez sąsiadów: środek w tym samym miejscu (wzdłuż ściany)
  const alone = rb.swapInPlace(V, b, { w: 150, h: 80, d: 40 }, []);
  near(boxWorld(V, alone).x, boxWorld(V, b).x, 2, 'środek bez sąsiadów');
  // ława: środek bez zmian, także gdy stoi przy innym meblu
  const lawa = at(0, 300, 110, 60);
  const lawa2 = rb.swapInPlace(V, lawa, { w: 90, h: 45, d: 50 }, [at(100, 300, 90, 60)], true);
  near(boxWorld(V, lawa2).x, 0, 2); near(boxWorld(V, lawa2).z, 300, 2);
  // bokiem (przy lewej ścianie, obrót 90°): tył przy ścianie zostaje, głębsza rośnie do środka pokoju
  const side = at(-150, 380, 80, 40, 90);
  const side2 = rb.swapInPlace(V, side, { w: 80, h: 80, d: 60 }, []);
  near(boxWorld(V, side2).x - 30, boxWorld(V, side).x - 20, 2, 'tył przy lewej ścianie');
});

test('głębokość bez odczytanych ścian: mebel ciągnięty w górę zdjęcia nie odjeżdża dalej niż MAX_DEPTH_CM', () => {
  const box = { ax: 50, ay: 80, turn: 0, w: 150, h: 55, d: 40, e: 0 };
  for (const c of [rb.DEFAULT_CAMERA, { horizon: 30, height: 150, fov: 80, vp: 50 }, { horizon: 40, height: 135, fov: 78, vp: -150 }]) {
    const V0 = rb.view(1200, 900, c), top = rb.moveBy(V0, box, 0, -900), o = rb.boxWorld(V0, top);
    near(Math.hypot(o.x, o.z), rb.MAX_DEPTH_CM, 15, JSON.stringify(c));
  }
  // przy odczytanych ścianach granicą jest ściana (insideRoom), nie stała odległość
  const W = rb.view(1200, 900, { ...rb.DEFAULT_CAMERA, walls: { back: [50, 52], left: null, right: null } });
  const o = rb.boxWorld(W, rb.moveBy(W, box, 0, -900));
  assert.ok(Math.hypot(o.x, o.z) > rb.MAX_DEPTH_CM);
});

test('w kadrze i w pokoju: mebel wiszący przy krawędzi zdjęcia zostaje cały na ścianie, a obrócony o 45° nie wchodzi w ścianę', () => {
  const W = rb.view(1200, 900, { ...rb.DEFAULT_CAMERA, walls: { back: [50, 62], left: null, right: null } }), z = rb.wallsOf(W, []).zb;
  const shelf = rb.placeOnWall(W, { ax: 50, ay: 70, turn: 0, w: 134, h: 22, d: 20, e: 120 }, 1190, 300, []);
  assert.ok(rb.outline(W, shelf).x1 > 1210, 'przed: wystaje poza zdjęcie');
  const kept = rb.keepInFrame(W, shelf), r = rb.outline(W, kept);
  assert.ok(r.x1 <= 1201 && r.x0 >= -1, `obrys ${r.x0} do ${r.x1}`);
  near(rb.wallPointOf(W, kept)[1], rb.wallPointOf(W, shelf)[1], 2, 'wysokość bez zmian');
  const box = { ...anchorOf(W, 0, z - 20), turn: 45, w: 134, h: 50, d: 40, e: 0 }; // stał tyłem przy ścianie, obrócony w miejscu
  const deep = (134 + 40) / 2 * Math.SQRT1_2;
  assert.ok(boxWorld(W, box).z + deep > z + 20, 'przed: róg za ścianą');
  assert.ok(boxWorld(W, rb.insideRoom(W, box, [])).z + deep <= z + 2);
});
