// Testy brył mebli w perspektywie zdjęcia (src/lib/room-box.js): rzutowanie, upuszczenie, przyciąganie, wskazówka.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CAMERA, anchorOf, boxWorld, cleanCamera, describeBox, dimsFor, elevationFor, gapBetween, guideSvg, moveBy,
  nextTurn, parseDims, placeAt, project, shapes, snap, toPlane, view,
} from '../../src/lib/room-box.js';

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} ≉ ${b}`);
const V = view(1280, 853, { horizon: 46, height: 100, fov: 80, vp: 50 });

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
