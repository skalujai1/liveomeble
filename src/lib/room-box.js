// Bryły mebli w perspektywie zdjęcia pokoju (doradca wnętrz: meble przeciągane na zdjęcie klienta).
// Prosty model kamery otworkowej: podłoga to płaszczyzna y = 0, kamera stoi na wysokości `height` cm, patrzy poziomo
// albo lekko w dół (linia horyzontu na wysokości `horizon` % zdjęcia od góry), bez przechyłu na boki; `fov` to kąt
// widzenia wzdłuż dłuższego boku zdjęcia; `vp` to miejsce (% szerokości), w którym na horyzoncie zbiegają się linie
// biegnące w głąb pokoju (50 = ściana na wprost równoległa do zdjęcia; inaczej pokój sfotografowany po skosie).
// Układ pokoju w cm: x wzdłuż ściany na wprost, y w górę, z w głąb pokoju; aparat stoi w punkcie (0, height, 0).
// Bryła mebla to prostopadłościan o wymiarach z katalogu (szer. × wys. × gł.), stojący na podłodze (albo zawieszony
// na wysokości `e`, np. półka) i obrócony frontem do aparatu (turn 0) albo bokiem do ściany (turn 90: przy lewej
// ścianie, front w prawo; turn -90: przy prawej ścianie, front w lewo). Położenie bryły zapisujemy w procentach
// zdjęcia (ax, ay: punkt podłogi pod środkiem mebla), więc po zmianie ustawień kamery bryła zostaje w tym samym
// miejscu zdjęcia, a zmienia się tylko jej skala. Moduł bez zależności: działa w przeglądarce i w Node (testy, CI).

/** @typedef {{ horizon: number, height: number, fov: number, vp: number }} Camera */
/** @typedef {{ w: number, h: number, d: number }} Dims */
/** @typedef {{ ax: number, ay: number, turn: number, w: number, h: number, d: number, e?: number }} Box */
/** @typedef {{ width: number, height: number, f: number, cx: number, cy: number, pitch: number, yaw: number, ch: number, yh: number, cam: Camera }} View */
/** @typedef {'front' | 'back' | 'left' | 'right' | 'top' | 'bottom'} FaceKind */
/** @typedef {{ kind: FaceKind, pts: number[][] }} Face */

/** Typowe zdjęcie z telefonu: aparat na wysokości piersi, lekko w dół, obiektyw główny (ok. 26 mm). */
export const DEFAULT_CAMERA = Object.freeze({ horizon: 45, height: 130, fov: 70, vp: 50 });
/** Zakresy, poza którymi ustawienia kamery (także z modelu) uznajemy za błędne i przycinamy. */
export const CAMERA_LIMITS = Object.freeze({ horizon: [15, 85], height: [60, 220], fov: [40, 110], vp: [-150, 250] });
/** Obroty bryły (stopnie, w układzie pokoju): przodem do ściany na wprost, przy lewej ścianie, przy prawej ścianie.
 *  Pośrednie kąty też działają (np. obrót o 15°), ale przyciąganie do sąsiadów tylko przy tych trzech. */
export const TURNS = Object.freeze([0, 90, -90]);

const rad = d => (d * Math.PI) / 180;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = v => (typeof v === 'number' ? v : Number(v));
const round1 = v => Math.round(v * 10) / 10;

/** Ustawienia kamery z dowolnego wejścia: brakujące pola z DEFAULT_CAMERA, wartości w CAMERA_LIMITS. */
export function cleanCamera(c) {
  const out = { ...DEFAULT_CAMERA };
  for (const k of /** @type {(keyof Camera)[]} */ (['horizon', 'height', 'fov', 'vp'])) {
    const v = num(c?.[k]);
    if (Number.isFinite(v)) out[k] = clamp(v, CAMERA_LIMITS[k][0], CAMERA_LIMITS[k][1]);
  }
  return out;
}

/**
 * Widok: kamera dla zdjęcia o wymiarach width × height px.
 * @param {number} width @param {number} height @param {Partial<Camera>} [cam]
 * @returns {View}
 */
export function view(width, height, cam) {
  const c = cleanCamera(cam);
  const f = Math.max(width, height) / 2 / Math.tan(rad(c.fov) / 2);
  const cx = width / 2, cy = height / 2;
  const yh = (c.horizon / 100) * height;
  // horyzont nad środkiem zdjęcia = aparat pochylony w dół o kąt pitch
  const pitch = Math.atan2(cy - yh, f);
  // pokój obrócony względem aparatu: linie w głąb pokoju zbiegają się w punkcie vp na horyzoncie
  // (przy pochylonym aparacie punkt zbiegu przesuwa się o 1/cos(pitch), stąd mnożnik)
  const yaw = Math.atan2(((c.vp / 100) * width - cx) * Math.cos(pitch), f);
  return { width, height, f, cx, cy, pitch, yaw, ch: c.height, yh, cam: c };
}

/** Punkt pokoju [x, y, z] (cm) → [u, v] (px) albo null, gdy leży za aparatem (albo tuż przy nim). */
export function project(V, p) {
  const cw = Math.cos(V.yaw), sw = Math.sin(V.yaw);
  const x = p[0] * cw + p[2] * sw, z = -p[0] * sw + p[2] * cw; // układ pokoju → układ aparatu (obrót wokół pionu)
  const dy = p[1] - V.ch, s = Math.sin(V.pitch), c = Math.cos(V.pitch);
  const yc = dy * c + z * s;
  const zc = -dy * s + z * c;
  if (zc < 1) return null;
  return [V.cx + (V.f * x) / zc, V.cy - (V.f * yc) / zc];
}

/** Punkt (u, v) px → punkt pokoju na poziomej płaszczyźnie na wysokości e cm (domyślnie podłoga): { x, z } albo null. */
export function toPlane(V, u, v, e = 0) {
  const a = (u - V.cx) / V.f, b = (V.cy - v) / V.f, s = Math.sin(V.pitch), c = Math.cos(V.pitch);
  const dy = -s + b * c, dz = c + b * s;
  const t = (e - V.ch) / dy;
  if (!(t > 0) || !Number.isFinite(t)) return null;
  const x = t * a, z = t * dz, cw = Math.cos(V.yaw), sw = Math.sin(V.yaw);
  return { x: x * cw - z * sw, z: x * sw + z * cw }; // układ aparatu → układ pokoju
}

/** Wymiary z tekstu katalogu: „szer. 162,4 × wys. 50,6 × gł. 39,6 cm” → { w, h, d } (cm); bez głębokości d = 0. */
export function parseDims(text) {
  const s = String(text || '').replace(/(\d),(\d)/g, '$1.$2');
  const pick = re => { const m = s.match(re); return m ? Number(m[1]) : NaN; };
  const w = pick(/szer\.?\s*([\d.]+)/i), h = pick(/wys\.?\s*([\d.]+)/i), d = pick(/(?:gł|dł)\.?\s*([\d.]+)/i);
  if (!(w > 0) || !(h > 0)) return null;
  return { w, h, d: d > 0 ? d : 0 };
}

// Typowe wymiary (cm), gdy katalog ich nie podaje albo brakuje głębokości
const TYPE_DIMS = {
  rtv: [160, 50, 40], komoda: [120, 90, 42], witryna: [60, 190, 40], kredens: [150, 85, 45], regal: [80, 190, 35],
  szafka: [50, 120, 40], polka: [120, 22, 23], lawa: [105, 48, 67], stol: [140, 76, 80], lozko: [165, 100, 210],
  szafka_nocna: [45, 50, 40], szafa: [100, 205, 58], toaletka: [110, 78, 44], lustro: [90, 70, 2], biurko: [120, 76, 60],
  szafka_na_buty: [70, 105, 32], wieszak: [70, 190, 35], kuchnia: [200, 210, 60],
};
/** Wymiary bryły: z katalogu, brakujące z typowych dla rodzaju mebla. */
export function dimsFor(type, text) {
  const t = TYPE_DIMS[type] || [80, 80, 40];
  const p = parseDims(text);
  return { w: p?.w || t[0], h: p?.h || t[1], d: p?.d || t[2] };
}
/** Meble wiszące: dolna krawędź nad podłogą (cm). Pozostałe stoją na podłodze. */
export function elevationFor(type) {
  return type === 'polka' ? 135 : type === 'lustro' ? 100 : 0;
}

/** Granica kotwicy: punkt podłogi musi leżeć pod horyzontem (inaczej byłby „w nieskończoności”). */
export function anchorRange(V) {
  return { minY: Math.min(97, (V.yh / V.height) * 100 + 2.5), maxY: 104, minX: -4, maxX: 104 };
}
/** Kotwica przycięta do zakresu zdjęcia i do podłogi pod horyzontem. */
export function clampAnchor(V, box) {
  const r = anchorRange(V);
  return { ...box, ax: round1(clamp(box.ax, r.minX, r.maxX)), ay: round1(clamp(box.ay, r.minY, r.maxY)) };
}

/** Środek podstawy bryły w świecie: { x, z } albo null. */
export function boxWorld(V, box) {
  return toPlane(V, (box.ax / 100) * V.width, (box.ay / 100) * V.height, 0);
}
/** Kotwica (procenty zdjęcia) dla punktu podłogi { x, z }. */
export function anchorOf(V, x, z) {
  const p = project(V, [x, 0, z]);
  return p ? { ax: round1((p[0] / V.width) * 100), ay: round1((p[1] / V.height) * 100) } : null;
}

/** Połowy wymiarów bryły wzdłuż osi świata x i z (dla obrotów co 90°). */
function halfExtents(box) {
  const side = Math.abs(box.turn % 180) === 90;
  return side ? { hx: box.d / 2, hz: box.w / 2 } : { hx: box.w / 2, hz: box.d / 2 };
}

/** Osiem narożników bryły w świecie: [lx, ly, lz] w układzie mebla (front przy lz = -d/2). */
function corner(o, box, lx, ly, lz) {
  const t = rad(box.turn || 0), c = Math.cos(t), s = Math.sin(t);
  return [o.x + lx * c - lz * s, (box.e || 0) + ly, o.z + lx * s + lz * c];
}

/**
 * Ściany bryły widoczne z aparatu, w pikselach zdjęcia (od najdalszej), z obrysem i środkiem frontu.
 * @returns {{ faces: Face[], bbox: { x0: number, y0: number, x1: number, y1: number }, front: number[] | null, top: number[] | null, dist: number } | null}
 */
export function shapes(V, box) {
  const o = boxWorld(V, box);
  if (!o) return null;
  const w = box.w / 2, d = box.d / 2, h = box.h;
  /** @type {[FaceKind, number[][], number[]][]} ściana, narożniki (x, y, z mebla), normalna mebla */
  const defs = [
    ['front', [[-w, 0, -d], [w, 0, -d], [w, h, -d], [-w, h, -d]], [0, 0, -1]],
    ['back', [[w, 0, d], [-w, 0, d], [-w, h, d], [w, h, d]], [0, 0, 1]],
    ['left', [[-w, 0, d], [-w, 0, -d], [-w, h, -d], [-w, h, d]], [-1, 0, 0]],
    ['right', [[w, 0, -d], [w, 0, d], [w, h, d], [w, h, -d]], [1, 0, 0]],
    ['top', [[-w, h, -d], [w, h, -d], [w, h, d], [-w, h, d]], [0, 1, 0]],
    ['bottom', [[-w, 0, d], [w, 0, d], [w, 0, -d], [-w, 0, -d]], [0, -1, 0]],
  ];
  const t = rad(box.turn || 0), c = Math.cos(t), s = Math.sin(t);
  const cam = [0, V.ch, 0];
  /** @type {(Face & { dist: number })[]} */
  const faces = [];
  for (const [kind, pts, n] of defs) {
    const world = pts.map(p => corner(o, box, p[0], p[1], p[2]));
    const normal = [n[0] * c - n[2] * s, n[1], n[0] * s + n[2] * c];
    const mid = world.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4, a[2] + p[2] / 4], [0, 0, 0]);
    const toCam = [cam[0] - mid[0], cam[1] - mid[1], cam[2] - mid[2]];
    if (normal[0] * toCam[0] + normal[1] * toCam[1] + normal[2] * toCam[2] <= 0) continue; // tył bryły
    const px = world.map(p => project(V, p));
    if (px.some(p => !p)) continue;
    faces.push({ kind, pts: /** @type {number[][]} */ (px), dist: Math.hypot(toCam[0], toCam[1], toCam[2]) });
  }
  if (!faces.length) return null;
  faces.sort((a, b) => b.dist - a.dist);
  const all = faces.flatMap(f => f.pts);
  const bbox = { x0: Math.min(...all.map(p => p[0])), y0: Math.min(...all.map(p => p[1])), x1: Math.max(...all.map(p => p[0])), y1: Math.max(...all.map(p => p[1])) };
  const centre = kind => { const f = faces.find(x => x.kind === kind); return f ? [f.pts.reduce((a, p) => a + p[0], 0) / 4, f.pts.reduce((a, p) => a + p[1], 0) / 4] : null; };
  return { faces: faces.map(({ kind, pts }) => ({ kind, pts })), bbox, front: centre('front'), top: centre('top'), dist: Math.hypot(o.x, V.ch - (box.e || 0) - box.h / 2, o.z) };
}

/** Bryła postawiona podstawą pod palcem (upuszczenie miniatury albo klik): kotwica w punkcie (u, v) px, przycięta
 *  do podłogi pod horyzontem. Podczas przeciągania bryła rysuje się na żywo, więc widać, gdzie stanie. */
export function placeAt(V, box, u, v) {
  return clampAnchor(V, { ...box, ax: (u / V.width) * 100, ay: (v / V.height) * 100 });
}

/** Przesunięcie bryły o (du, dv) px na zdjęciu: kotwica idzie za palcem, skala wynika z perspektywy. */
export function moveBy(V, box, du, dv) {
  return clampAnchor(V, { ...box, ax: box.ax + (du / V.width) * 100, ay: box.ay + (dv / V.height) * 100 });
}

/** Kolejny obrót z TURNS (0 → 90 → -90 → 0). */
export function nextTurn(turn) {
  const i = TURNS.indexOf(turn);
  return TURNS[(i + 1) % TURNS.length];
}

/**
 * Przyciąganie do innych brył o tym samym obrocie: tyły w jednej linii (pod jedną ścianą), boki stykają się,
 * gdy szczelina albo zachodzenie jest mniejsze niż `tol` cm. Zwraca nową bryłę i to, do czego ją przyciągnięto.
 * @param {View} V @param {Box} box @param {Box[]} others @param {number} [tol]
 * @returns {{ box: Box, back: boolean, side: 'left' | 'right' | null }}
 */
export function snap(V, box, others, tol = 12) {
  const o = boxWorld(V, box);
  const out = { box, back: false, side: /** @type {'left' | 'right' | null} */ (null) };
  if (!o) return out;
  let { x, z } = o;
  const m = halfExtents(box);
  const same = others.filter(b => b !== box && b.turn === box.turn && TURNS.includes(b.turn)).map(b => ({ b, w: boxWorld(V, b), e: halfExtents(b) })).filter(r => r.w);
  if (!same.length || !TURNS.includes(box.turn)) return out;
  const side = Math.abs(box.turn) === 90;
  // oś „w głąb ściany” (tył mebla) i oś boczna (wzdłuż ściany)
  const backOf = (c, e, turn) => (turn === 0 ? c.z + e.hz : turn === 90 ? c.x - e.hx : c.x + e.hx);
  const myBack = backOf({ x, z }, m, box.turn);
  let best = null;
  for (const r of same) {
    const diff = backOf(r.w, r.e, box.turn) - myBack;
    if (Math.abs(diff) < tol * 1.5 && (!best || Math.abs(diff) < Math.abs(best))) best = diff;
  }
  if (best !== null) { if (side) x += best; else z += best; out.back = true; }
  // boki: odstęp wzdłuż ściany
  const lat = side ? z : x, latHalf = side ? m.hz : m.hx;
  let shift = null;
  for (const r of same) {
    const oLat = side ? r.w.z : r.w.x, oHalf = side ? r.e.hz : r.e.hx;
    const depthGap = Math.abs((side ? x - r.w.x : z - r.w.z)) - ((side ? m.hx : m.hz) + (side ? r.e.hx : r.e.hz));
    if (depthGap > tol) continue; // inna linia mebli
    const toRight = oLat - oHalf - (lat + latHalf); // szczelina, gdy ta bryła stoi z lewej strony tamtej
    const toLeft = lat - latHalf - (oLat + oHalf); // szczelina, gdy stoi z prawej
    if (Math.abs(toRight) < tol && (shift === null || Math.abs(toRight) < Math.abs(shift.v))) shift = { v: toRight, side: 'right' };
    if (Math.abs(toLeft) < tol && (shift === null || Math.abs(toLeft) < Math.abs(shift.v))) shift = { v: -toLeft, side: 'left' };
  }
  if (shift) { if (side) z += shift.v; else x += shift.v; out.side = /** @type {'left' | 'right'} */ (shift.side); }
  if (!out.back && !out.side) return out;
  const a = anchorOf(V, x, z);
  if (a) out.box = clampAnchor(V, { ...box, ...a });
  return out;
}

/** Odstęp (cm) między bryłami stojącymi w jednej linii, np. do podpisu „odstęp 20 cm”; null, gdy nie stoją obok siebie. */
export function gapBetween(V, a, b) {
  if (a.turn !== b.turn || !TURNS.includes(a.turn)) return null;
  const wa = boxWorld(V, a), wb = boxWorld(V, b);
  if (!wa || !wb) return null;
  const ea = halfExtents(a), eb = halfExtents(b), side = Math.abs(a.turn) === 90;
  const depthGap = Math.abs(side ? wa.x - wb.x : wa.z - wb.z) - (side ? ea.hx + eb.hx : ea.hz + eb.hz);
  if (depthGap > 30) return null;
  const la = side ? wa.z : wa.x, lb = side ? wb.z : wb.x, ha = side ? ea.hz : ea.hx, hb = side ? eb.hz : eb.hx;
  return Math.round(Math.abs(la - lb) - ha - hb);
}

// Kolory ścian bryły na wskazówce i w interfejsie: front najjaśniejszy, boki ciemniejsze (czytelna bryła na każdym tle)
export const FACE_FILL = Object.freeze({ front: '#b4b4b4', back: '#9a9a9a', left: '#8d8d8d', right: '#8d8d8d', top: '#d2d2d2', bottom: '#7a7a7a' });

/**
 * Wskazówka dla modelu obrazów: same bryły z numerami (przezroczyste tło), w pikselach zdjęcia width × height.
 * Kolejność rysowania od najdalszej bryły. Numer = numer mebla w zapytaniu (1, 2, 3…).
 * @param {number} width @param {number} height @param {Partial<Camera>} cam @param {Box[]} boxes
 */
export function guideSvg(width, height, cam, boxes) {
  const V = view(width, height, cam);
  const stroke = Math.max(2, Math.round(Math.min(width, height) / 300));
  const r = Math.max(14, Math.round(Math.min(width, height) * 0.032));
  const list = boxes.map((b, i) => ({ n: i + 1, s: shapes(V, b) })).filter(x => x.s).sort((a, b) => b.s.dist - a.s.dist);
  const f = v => Math.round(v * 10) / 10;
  const body = list.map(({ n, s }) => {
    const polys = s.faces.map(fc => `<polygon points="${fc.pts.map(p => `${f(p[0])},${f(p[1])}`).join(' ')}" fill="${FACE_FILL[fc.kind]}" fill-opacity="0.78" stroke="#262626" stroke-width="${stroke}" stroke-linejoin="round"/>`).join('');
    const at = s.front || s.top || [(s.bbox.x0 + s.bbox.x1) / 2, (s.bbox.y0 + s.bbox.y1) / 2];
    const badge = `<circle cx="${f(at[0])}" cy="${f(at[1])}" r="${r}" fill="#ffffff" stroke="#262626" stroke-width="${stroke}"/><text x="${f(at[0])}" y="${f(at[1])}" dy="0.35em" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${Math.round(r * 1.2)}" fill="#111111">${n}</text>`;
    return `<g>${polys}${badge}</g>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
}

/**
 * Opis bryły dla promptu: miejsce i wielkość na zdjęciu w procentach (obrys bryły) oraz kierunek frontu.
 * @returns {{ x0: number, y0: number, x1: number, y1: number, floor: number, facing: 'camera' | 'right' | 'left' } | null}
 */
export function describeBox(V, box) {
  const s = shapes(V, box);
  if (!s) return null;
  const pc = (v, of) => Math.round(clamp((v / of) * 100, 0, 100));
  const facing = box.turn === 90 ? 'right' : box.turn === -90 ? 'left' : 'camera';
  return { x0: pc(s.bbox.x0, V.width), y0: pc(s.bbox.y0, V.height), x1: pc(s.bbox.x1, V.width), y1: pc(s.bbox.y1, V.height), floor: Math.round(box.ay), facing };
}
