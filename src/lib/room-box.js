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

/** Ściany ze zdjęcia (od modelu kamery): punkty [x %, y %] na linii, gdzie podłoga styka się ze ścianą na wprost (back),
 *  oraz narożniki tej ściany z lewą i prawą ścianą (left, right); null, gdy ich nie widać. */
/** @typedef {{ back: number[] | null, left: number[] | null, right: number[] | null }} Walls */
/** @typedef {{ horizon: number, height: number, fov: number, vp: number, walls?: Walls }} Camera */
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
/** Kąty proste (front do zdjęcia, w prawo, w lewo, tyłem): przy nich bryła dosuwa się do sąsiadów i do ściany. */
export const RIGHT_TURNS = Object.freeze([0, 90, -90, 180]);
/** Obrót bryły w stopniach (dodatni: front w prawo), sprowadzony do przedziału (-180, 180]. */
export function normTurn(t) {
  let a = Math.round(Number(t) || 0) % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}
const isRight = t => RIGHT_TURNS.includes(normTurn(t));
/** Bryła obrócona najwyżej o tyle stopni od kąta prostego dosuwa się do ściany i do sąsiadów i wtedy prostuje się do
 *  tego kąta (19.12: bryła obrócona suwakiem o kilka stopni w ogóle się nie dosuwała). Przy większym kącie stoi swobodnie. */
export const TURN_SNAP_DEG = 30;
/** Najbliższy kąt prosty (0, 90, -90, 180) i odchyłka od niego w stopniach. */
export function nearestRight(turn) {
  const t = normTurn(turn);
  let best = 0;
  for (const r of RIGHT_TURNS) if (Math.abs(normTurn(t - r)) < Math.abs(normTurn(t - best))) best = r;
  return { turn: best, off: Math.abs(normTurn(t - best)) };
}
/** Bryły równoległe: ten sam kąt prosty albo odwrócone o 180° (np. komoda tyłem do zdjęcia obok biurka przodem). */
const parallel = (a, b) => isRight(a) && isRight(b) && [0, 180].includes(Math.abs(normTurn(a - b)));
/** Meble wolnostojące (ława, stół): nie dosuwają się do ścian ani do sąsiadów i inne meble nie dosuwają się do nich. */
export const FREE_STANDING = Object.freeze(['lawa', 'stol']);
export const freeStanding = type => FREE_STANDING.includes(type);

const rad = d => (d * Math.PI) / 180;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = v => (typeof v === 'number' ? v : Number(v));
const round1 = v => Math.round(v * 10) / 10;

/** Ustawienia kamery z dowolnego wejścia: brakujące pola z DEFAULT_CAMERA, wartości w CAMERA_LIMITS. */
export function cleanCamera(c) {
  /** @type {Camera} */
  const out = { ...DEFAULT_CAMERA };
  for (const k of /** @type {('horizon' | 'height' | 'fov' | 'vp')[]} */ (['horizon', 'height', 'fov', 'vp'])) {
    const v = num(c?.[k]);
    if (Number.isFinite(v)) out[k] = clamp(v, CAMERA_LIMITS[k][0], CAMERA_LIMITS[k][1]);
  }
  const walls = cleanWalls(c?.walls);
  if (walls) out.walls = walls;
  const openings = cleanOpenings(c?.openings);
  if (openings.length) out.openings = openings;
  return out;
}

/** Otwory w ścianach z modelu kamery (drzwi, przejścia, okna): obrysy [x0, y0, x1, y1] w % zdjęcia, najwyżej 8. */
export function cleanOpenings(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 8).map(v => {
    if (!Array.isArray(v) || v.length !== 4) return null;
    const n = v.map(num);
    if (!n.every(Number.isFinite)) return null;
    const r = [clamp(n[0], -10, 110), clamp(n[1], 0, 100), clamp(n[2], -10, 110), clamp(n[3], 0, 100)].map(round1);
    return r[2] - r[0] >= 1 && r[3] - r[1] >= 3 ? r : null;
  }).filter(Boolean);
}

/** Punkt [x %, y %] zdjęcia albo null; x może wyjść poza kadr (narożnik tuż za krawędzią zdjęcia). */
const wallPoint = v => {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const x = num(v[0]), y = num(v[1]);
  return Number.isFinite(x) && Number.isFinite(y) && x >= -60 && x <= 160 && y > 0 && y <= 100 ? [round1(x), round1(y)] : null;
};
/** Ściany z odpowiedzi modelu kamery: { back, left, right } (punkty albo null) albo null, gdy nie ma żadnej. */
export function cleanWalls(w) {
  if (!w || typeof w !== 'object') return null;
  const out = { back: wallPoint(w.back), left: wallPoint(w.left), right: wallPoint(w.right) };
  return out.back || out.left || out.right ? out : null;
}

/** Suwak „Wielkość mebli na zdjęciu” (%): 100 = kamera bez zmian. */
export const SCALE_LIMITS = Object.freeze([70, 140]);
// Wysokość aparatu po suwaku (scaledCamera) może wyjść poza CAMERA_LIMITS, np. 60 cm przy 140 % to 43 cm.
const VIEW_HEIGHT = [30, 450];

/**
 * Kamera po suwaku wielkości mebli: niższy aparat = ten sam punkt zdjęcia bliżej aparatu = większa bryła.
 * Bryła o wymiarach z katalogu rośnie o tyle procent, o ile przesunięto suwak; jej miejsce na zdjęciu się nie zmienia.
 * @param {Partial<Camera> | null | undefined} cam @param {number} [scale] procent (SCALE_LIMITS)
 * @returns {Camera}
 */
export function scaledCamera(cam, scale = 100) {
  const c = cleanCamera(cam), s = clamp(num(scale) || 100, SCALE_LIMITS[0], SCALE_LIMITS[1]) / 100;
  return { ...c, height: round1(c.height / s) };
}

/**
 * Widok: kamera dla zdjęcia o wymiarach width × height px.
 * @param {number} width @param {number} height @param {Partial<Camera>} [cam]
 * @returns {View}
 */
export function view(width, height, cam) {
  const c = cleanCamera(cam);
  const ch = num(cam?.height);
  if (Number.isFinite(ch)) c.height = clamp(ch, VIEW_HEIGHT[0], VIEW_HEIGHT[1]);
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

/** Najdalej, jak mebel odjeżdża w głąb zdjęcia, gdy nie znamy ścian (cm). Bez tego ruch palca o 2 cm w górę robił z szafki
 *  zabawkę szerokości 11 px: przy horyzoncie podłoga ciągnie się w nieskończoność, a pokój ma kilka metrów. */
export const MAX_DEPTH_CM = 700;
/** Granica kotwicy: punkt podłogi musi leżeć pod horyzontem (inaczej byłby „w nieskończoności”). */
export function anchorRange(V) {
  const w = V.cam.walls, known = !!(w?.back || w?.left || w?.right);
  // bez odczytanych ścian: wiersz zdjęcia, w którym podłoga jest MAX_DEPTH_CM od aparatu
  const far = known ? 0 : V.cy + V.f * Math.tan(Math.atan(V.ch / MAX_DEPTH_CM) - V.pitch);
  return { minY: Math.min(97, (Math.max(V.yh + 0.025 * V.height, far) / V.height) * 100), maxY: 104, minX: -4, maxX: 104 };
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

/** Połowy wymiarów bryły wzdłuż osi świata x i z (obrys z góry, dla dowolnego obrotu). */
function halfExtents(box) {
  const t = rad(box.turn || 0), c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
  return { hx: (c * box.w + s * box.d) / 2, hz: (s * box.w + c * box.d) / 2 };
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

/**
 * Mebel „na stojąco”: tak rysuje go studio doradcy, gdy z aparatu widać głównie jego front (wycięte zdjęcie mebla
 * zamiast bryły). `base`: podstawa w pikselach (przód lewy, przód prawy, tył prawy, tył lewy); (x, y): punkt, w którym
 * zdjęcie mebla dotyka podłogi (najbliższy aparatu punkt podstawy, tam stoją przednie nogi); `k`: piksele na centymetr
 * w miejscu mebla; `front`: z aparatu widać front szerzej niż bok (inaczej zdjęcie od frontu by myliło).
 * @returns {{ base: number[][], x: number, y: number, k: number, front: boolean } | null}
 */
export function standee(V, box) {
  const o = boxWorld(V, box);
  if (!o) return null;
  const e = box.e || 0, w = box.w / 2, d = box.d / 2, dist = Math.hypot(o.x, o.z) || 1;
  const base = [[-w, -d], [w, -d], [w, d], [-w, d]].map(([lx, lz]) => project(V, corner(o, box, lx, 0, lz)));
  const lo = project(V, [o.x, e, o.z]), hi = project(V, [o.x, e + box.h, o.z]);
  if (base.some(p => !p) || !lo || !hi) return null;
  const near = project(V, [o.x - (o.x / dist) * d, e, o.z - (o.z / dist) * d]) || lo;
  // kąt między frontem a kierunkiem do aparatu: front widać szerzej niż bok, gdy w·cos ≥ d·sin
  const t = rad(box.turn || 0), cos = (Math.cos(t) * o.z - Math.sin(t) * o.x) / dist, sin = Math.sqrt(Math.max(0, 1 - cos * cos));
  return { base: /** @type {number[][]} */ (base), x: near[0], y: near[1], k: Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) / (box.h || 1), front: cos > 0 && box.w * cos >= box.d * sin };
}

/** Obrys mebla na zdjęciu (px), tak jak widać go w studiu: stojący frontem to prostokąt zdjęcia mebla, inaczej obrys bryły. */
export function outline(V, box) {
  const st = standee(V, box);
  if (!st?.front) return shapes(V, box)?.bbox ?? null;
  const half = (st.k * box.w) / 2;
  return { x0: st.x - half, y0: st.y - st.k * box.h, x1: st.x + half, y1: st.y };
}

/**
 * Mebel w całości w kadrze: gdy wystaje bokiem albo dołem za zdjęcie, kotwica cofa się o tyle, ile wystaje (mebel przy
 * dolnej krawędzi stoi tuż przy aparacie, więc rośnie i ucina go kadr). Góra zostaje: wysoka szafa blisko aparatu może
 * sięgać nad kadr. Mebel szerszy niż zdjęcie tylko podnosi się nad dolną krawędź. Mebel wiszący cofa się po ścianie, tylko w bok.
 * @param {View} V @param {Box} box @param {Box[]} [others] inne meble (dla ścian, patrz wallsOf) @returns {Box}
 */
export function keepInFrame(V, box, others = []) {
  let b = box;
  for (let i = 0; i < 4; i++) {
    const r = outline(V, b);
    if (!r) break;
    const dx = r.x1 - r.x0 > V.width ? 0 : r.x0 < 0 ? -r.x0 : r.x1 > V.width ? V.width - r.x1 : 0;
    const dy = r.y1 > V.height ? V.height - r.y1 : 0;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) break;
    if (box.e > 0) { // mebel wiszący zostaje na ścianie: w bok przesuwa się punkt, w którym wisi
      const wp = wallPointOf(V, b);
      if (!wp || Math.abs(dx) < 0.5) break;
      b = placeOnWall(V, b, wp[0] + dx, wp[1], others);
      continue;
    }
    b = clampAnchor(V, { ...b, ax: b.ax + (dx / V.width) * 100, ay: b.ay + (dy / V.height) * 100 });
  }
  return b;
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

/** Środek spodu bryły na zdjęciu (px): dla mebli stojących kotwica, dla wiszących punkt na wysokości `e` nad nią. */
export function basePoint(V, box) {
  const o = boxWorld(V, box);
  return o ? project(V, [o.x, box.e || 0, o.z]) : null;
}

/** Bryła ze środkiem spodu pod palcem (u, v px): półka i lustro wiszą pod palcem, a nie 1–1,5 m nad nim.
 *  Dla mebli stojących to samo co placeAt; gdy na wysokości `e` nie ma punktu pod palcem (np. nad horyzontem), też placeAt. */
export function placeBase(V, box, u, v) {
  if (!(box.e > 0)) return placeAt(V, box, u, v);
  const p = toPlane(V, u, v, box.e);
  const a = p && anchorOf(V, p.x, p.z);
  return a ? clampAnchor(V, { ...box, ...a }) : placeAt(V, box, u, v);
}

// ----- meble wiszące (półka, lustro): na ścianie, nie w powietrzu ------------------------------------------------------

/** Kierunek promienia z aparatu przez punkt (u, v) px, w układzie pokoju. */
function rayDir(V, u, v) {
  const a = (u - V.cx) / V.f, b = (V.cy - v) / V.f, s = Math.sin(V.pitch), c = Math.cos(V.pitch);
  const dy = -s + b * c, dz = c + b * s, cw = Math.cos(V.yaw), sw = Math.sin(V.yaw);
  return [a * cw - dz * sw, dy, a * sw + dz * cw];
}

/**
 * Ściany pokoju w cm: zb = odległość ściany na wprost (płaszczyzna z = zb), xl i xr = lewa i prawa ściana (x = xl, x = xr)
 * albo null. Z punktów od modelu kamery; bez nich ściana na wprost za najdalszym meblem stojącym frontem do zdjęcia,
 * a bez mebli w 40 % drogi od horyzontu do dołu zdjęcia (typowy pokój na zdjęciu z telefonu).
 * @param {View} V @param {(Box | null | undefined)[]} [others]
 * @returns {{ zb: number, xl: number | null, xr: number | null, known: boolean }}
 */
export function wallsOf(V, others = []) {
  const w = V.cam.walls, yh = (V.yh / V.height) * 100;
  const floor = p => (p && p[1] > yh + 0.5 ? toPlane(V, (p[0] / 100) * V.width, (p[1] / 100) * V.height, 0) : null);
  const b = floor(w?.back), l = floor(w?.left), r = floor(w?.right);
  let zb = b ? b.z : l && r ? (l.z + r.z) / 2 : l ? l.z : r ? r.z : NaN;
  const known = zb > 50;
  if (!known) {
    const backs = others.filter(o => o && !(o.e > 0) && o.turn === 0).map(o => { const c = boxWorld(V, /** @type {Box} */ (o)); return c ? c.z + /** @type {Box} */ (o).d / 2 : NaN; }).filter(Number.isFinite);
    const p = toPlane(V, V.width / 2, ((yh + (100 - yh) * 0.4) / 100) * V.height, 0);
    zb = backs.length ? Math.max(...backs) : p ? p.z : 400;
  }
  // aparat stoi w pokoju, więc lewa ściana jest na lewo od niego, a prawa na prawo
  return { zb, xl: l && l.x < -20 ? l.x : null, xr: r && r.x > 20 ? r.x : null, known };
}

/**
 * Punkt ściany pod palcem (u, v px): najbliższa ściana, w którą trafia promień z aparatu.
 * @returns {{ x: number, y: number, z: number, wall: 'back' | 'left' | 'right' } | null}
 */
export function wallHit(V, walls, u, v) {
  const D = rayDir(V, u, v);
  const at = t => ({ x: t * D[0], y: V.ch + t * D[1], z: t * D[2] });
  /** @type {{ t: number, x: number, y: number, z: number, wall: 'back' | 'left' | 'right' }[]} */
  const hits = [];
  if (D[2] > 1e-6) {
    const t = walls.zb / D[2], p = at(t);
    if ((walls.xl === null || p.x >= walls.xl - 1) && (walls.xr === null || p.x <= walls.xr + 1)) hits.push({ t, ...p, wall: 'back' });
  }
  for (const [wall, x] of /** @type {['left' | 'right', number | null][]} */ ([['left', walls.xl], ['right', walls.xr]])) {
    if (x === null || Math.abs(D[0]) < 1e-6) continue;
    const t = x / D[0], p = at(t);
    if (t > 0 && p.z > 0 && p.z <= walls.zb + 1) hits.push({ t, ...p, wall });
  }
  const ok = hits.filter(h => h.t > 0 && h.y > -100 && h.y < 500).sort((a, b) => a.t - b.t);
  if (!ok.length) return null;
  const { t, ...hit } = ok[0];
  return hit;
}

/** Dolna krawędź mebla wiszącego nad podłogą (cm): od 20 cm do 230 cm minus jego wysokość. */
export const WALL_E = Object.freeze([20, 230]);

/**
 * Mebel wiszący przyklejony do ściany pod palcem: tyłem do ściany (na wprost: front do zdjęcia, przy lewej ścianie
 * front w prawo, przy prawej w lewo), dolną krawędzią na wysokości palca, w granicach ściany. Gdy palec nie trafia
 * w żadną ścianę, jak dotąd (placeBase).
 * @param {View} V @param {Box} box @param {number} u @param {number} v @param {(Box | null | undefined)[]} [others]
 * @returns {Box}
 */
export function placeOnWall(V, box, u, v, others = []) {
  const walls = wallsOf(V, others), hit = wallHit(V, walls, u, v);
  if (!hit) return placeBase(V, box, u, v);
  const e = round1(clamp(hit.y, WALL_E[0], Math.max(WALL_E[0], WALL_E[1] - box.h)));
  let x, z, turn;
  if (hit.wall === 'back') {
    turn = 0; z = walls.zb - box.d / 2;
    const lo = walls.xl === null ? -Infinity : walls.xl + box.w / 2, hi = walls.xr === null ? Infinity : walls.xr - box.w / 2;
    x = lo <= hi ? clamp(hit.x, lo, hi) : (lo + hi) / 2;
  } else {
    turn = hit.wall === 'left' ? 90 : -90;
    x = hit.wall === 'left' ? /** @type {number} */ (walls.xl) + box.d / 2 : /** @type {number} */ (walls.xr) - box.d / 2;
    z = Math.min(hit.z, walls.zb - box.w / 2);
  }
  const a = anchorOf(V, x, z);
  return a ? avoidOpenings(V, clampAnchor(V, { ...box, ...a, turn, e }), others) : placeBase(V, box, u, v);
}

/** Meble stojące bliżej ściany niż tyle cm dosuwają się do niej (jak magnes). */
export const WALL_SNAP_CM = 25;
/** Dosunięta bryła odkleja się od ściany dopiero dalej niż tyle cm (przy przeciąganiu: bez skakania tam i z powrotem,
 *  gdy palec drży na granicy przyciągania). */
export const WALL_HOLD_CM = 45;

/**
 * Mebel stojący przy ścianie: bliżej niż `reach` cm od ściany (albo za nią) dosuwa się do niej, nigdy nie wchodzi
 * w ścianę; obrócony o kilka stopni (do TURN_SNAP_DEG) prostuje się przy tym do kąta prostego. Tylko gdy model kamery
 * podał ściany (bez nich nie wiadomo, gdzie są). Mebli wiszących nie rusza.
 * @param {View} V @param {Box} box @param {(Box | null | undefined)[]} [others] @param {number} [reach]
 * @returns {{ box: Box, wall: 'back' | 'left' | 'right' | null }}
 */
export function toWall(V, box, others = [], reach = WALL_SNAP_CM) {
  // mebel obrócony mocno ukośnie stoi swobodnie (nie dosuwa się do ściany)
  const r = nearestRight(box.turn);
  if (box.e > 0 || r.off > TURN_SNAP_DEG) return { box, wall: null };
  const b = r.off ? { ...box, turn: r.turn } : box;
  const W = wallsOf(V, others), o = W.known ? boxWorld(V, b) : null;
  if (!o) return { box, wall: null };
  const m = halfExtents(b);
  let { x, z } = o;
  /** @type {'back' | 'left' | 'right' | null} */
  let wall = null;
  if (z + m.hz > W.zb - reach) { z = W.zb - m.hz; wall = 'back'; }
  if (W.xl !== null && x - m.hx < W.xl + reach) { x = W.xl + m.hx; if (b.turn === 90 || !wall) wall = 'left'; }
  if (W.xr !== null && x + m.hx > W.xr - reach) { x = W.xr - m.hx; if (b.turn === -90 || !wall) wall = 'right'; }
  if (!wall) return { box, wall: null };
  const a = anchorOf(V, x, z);
  return a ? { box: avoidOpenings(V, clampAnchor(V, { ...b, ...a }), others), wall } : { box, wall: null };
}

/**
 * Otwory w ścianach pokoju (drzwi, przejścia, okna) z obrysów od modelu kamery: ściana, przedział wzdłuż niej [a, b] w cm
 * (x dla ściany na wprost, z dla bocznych) i wysokość nad podłogą [lo, hi]. Za małe na drzwi albo okno (obraz, kratka)
 * i wiszące wyżej niż 160 cm pomijamy. Tylko gdy model kamery podał ściany.
 * @param {View} V @param {(Box | null | undefined)[]} [others]
 * @returns {{ wall: 'back' | 'left' | 'right', a: number, b: number, lo: number, hi: number }[]}
 */
export function openingsOf(V, others = []) {
  const list = V.cam.openings;
  if (!list?.length) return [];
  const W = wallsOf(V, others);
  if (!W.known) return [];
  /** @type {{ wall: 'back' | 'left' | 'right', a: number, b: number, lo: number, hi: number }[]} */
  const out = [];
  for (const [x0, y0, x1, y1] of list) {
    const u0 = (x0 / 100) * V.width, u1 = (x1 / 100) * V.width, uc = (u0 + u1) / 2;
    const v0 = (y0 / 100) * V.height, v1 = (y1 / 100) * V.height, vm = (v0 + v1) / 2;
    const hit = wallHit(V, W, uc, vm);
    if (!hit) continue;
    const plane = hit.wall === 'back' ? W.zb : hit.wall === 'left' ? W.xl : W.xr;
    /** punkt płaszczyzny ściany otworu pod pikselem (u, v) */
    const on = (u, v) => {
      const D = rayDir(V, u, v), k = hit.wall === 'back' ? D[2] : D[0];
      const t = Math.abs(k) > 1e-6 ? /** @type {number} */ (plane) / k : NaN;
      return t > 0 ? { x: t * D[0], y: V.ch + t * D[1], z: t * D[2] } : null;
    };
    const L = on(u0, vm), R = on(u1, vm), T = on(uc, v0), B = on(uc, v1);
    if (!L || !R || !T || !B) continue;
    const along = p => (hit.wall === 'back' ? p.x : p.z);
    const a = Math.min(along(L), along(R)), b = Math.max(along(L), along(R));
    const lo = Math.max(0, Math.min(T.y, B.y)), hi = Math.max(T.y, B.y);
    if (hi - lo < 60 || b - a < 30 || lo > 160) continue;
    out.push({ wall: hit.wall, a, b, lo, hi });
  }
  return out;
}

/** Odstęp mebla od krawędzi drzwi albo okna (cm). */
export const OPENING_GAP_CM = 8;

/**
 * Mebel przy ścianie nie zasłania drzwi, przejścia ani okna (20.12: półka wisiała w otworze drzwi): przesuwa się wzdłuż
 * ściany na najbliższe wolne miejsce obok otworu. Mebel stojący omija okno tylko, gdy sięga wyżej niż parapet (niska
 * komoda pod oknem zostaje). Mebel daleko od ścian i pokój bez otworów: bez zmian.
 * @param {View} V @param {Box} box @param {(Box | null | undefined)[]} [others]
 * @returns {Box}
 */
export function avoidOpenings(V, box, others = []) {
  const ops = openingsOf(V, others);
  const o = ops.length ? boxWorld(V, box) : null;
  if (!o) return box;
  const W = wallsOf(V, others), m = halfExtents(box), e = box.e || 0;
  /** @type {'back' | 'left' | 'right' | null} */
  const wall = Math.abs(o.z + m.hz - W.zb) < 3 ? 'back'
    : W.xl !== null && Math.abs(o.x - m.hx - W.xl) < 3 ? 'left'
    : W.xr !== null && Math.abs(o.x + m.hx - W.xr) < 3 ? 'right' : null;
  if (!wall) return box;
  const mine = ops.filter(op => op.wall === wall && e < op.hi - 5 && e + box.h > op.lo + 5);
  if (!mine.length) return box;
  const half = wall === 'back' ? m.hx : m.hz, c0 = wall === 'back' ? o.x : o.z;
  const lim = wall === 'back' ? [W.xl === null ? -Infinity : W.xl + half, W.xr === null ? Infinity : W.xr - half] : [50 + half, W.zb - half];
  const free = c => mine.every(op => c + half <= op.a - OPENING_GAP_CM + 0.5 || c - half >= op.b + OPENING_GAP_CM - 0.5);
  if (free(c0)) return box;
  const best = mine.flatMap(op => [op.a - OPENING_GAP_CM - half, op.b + OPENING_GAP_CM + half])
    .filter(c => c >= lim[0] && c <= lim[1] && free(c)).sort((p, q) => Math.abs(p - c0) - Math.abs(q - c0))[0];
  if (best === undefined) return box;
  const a = wall === 'back' ? anchorOf(V, best, o.z) : anchorOf(V, o.x, best);
  return a ? clampAnchor(V, { ...box, ...a }) : box;
}

/**
 * Mebel stojący zawsze w pokoju: tył nie za ścianą na wprost, boki nie za ścianami bocznymi (20.12: ława postawiona
 * automatycznie za tylną ścianą wisiała na zdjęciu na ścianie nad komodą). Bez dosuwania: tylko nie wychodzi za ścianę.
 * Działa, gdy model kamery podał ściany; mebli wiszących nie rusza.
 * @param {View} V @param {Box} box @param {(Box | null | undefined)[]} [others]
 * @returns {Box}
 */
export function insideRoom(V, box, others = []) {
  if (box.e > 0) return box;
  const W = wallsOf(V, others), o = W.known ? boxWorld(V, box) : null;
  if (!o) return box;
  const m = halfExtents(box);
  let { x, z } = o;
  if (z + m.hz > W.zb) z = W.zb - m.hz;
  if (W.xl !== null && x - m.hx < W.xl) x = W.xl + m.hx;
  if (W.xr !== null && x + m.hx > W.xr) x = W.xr - m.hx;
  if (x === o.x && z === o.z) return box;
  const a = z > 0 ? anchorOf(V, x, z) : null;
  return a ? clampAnchor(V, { ...box, ...a }) : box;
}

/** Punkt chwytu mebla wiszącego na zdjęciu (px): środek dolnej krawędzi jego tyłu, czyli punkt na ścianie. */
export function wallPointOf(V, box) {
  const o = boxWorld(V, box);
  return o ? project(V, corner(o, box, 0, 0, box.d / 2)) : null;
}

/** Kolejny obrót z TURNS (0 → 90 → -90 → 0). */
export function nextTurn(turn) {
  const i = TURNS.indexOf(turn);
  return TURNS[(i + 1) % TURNS.length];
}

/**
 * Przyciąganie do innych brył równoległych (ten sam kąt prosty albo odwrócone o 180°): krawędzie od strony tyłu tej
 * bryły w jednej linii (pod jedną ścianą), boki stykają się, gdy szczelina albo zachodzenie jest mniejsze niż `tol` cm.
 * Bryła obrócona o kilka stopni (do TURN_SNAP_DEG) prostuje się przy tym do kąta prostego. Zwraca nową bryłę i to,
 * do czego ją przyciągnięto.
 * @param {View} V @param {Box} box @param {Box[]} others @param {number} [tol]
 * @returns {{ box: Box, back: boolean, side: 'left' | 'right' | null }}
 */
export function snap(V, box, others, tol = 12) {
  const out = { box, back: false, side: /** @type {'left' | 'right' | null} */ (null) };
  const rt = nearestRight(box.turn);
  if (rt.off > TURN_SNAP_DEG) return out;
  const bx = rt.off ? { ...box, turn: rt.turn } : box;
  const o = boxWorld(V, bx);
  if (!o) return out;
  let { x, z } = o;
  const m = halfExtents(bx);
  const same = others.filter(b => b && b !== box && parallel(b.turn, bx.turn) && overlapsInHeight(bx, b)).map(b => ({ b, w: boxWorld(V, b), e: halfExtents(b) })).filter(r => r.w);
  if (!same.length) return out;
  const side = Math.abs(bx.turn) === 90;
  // oś „w głąb ściany” (tył tej bryły; u sąsiada odwróconego o 180° to jego front) i oś boczna (wzdłuż ściany)
  const backOf = (c, e, turn) => (turn === 0 ? c.z + e.hz : turn === 180 ? c.z - e.hz : turn === 90 ? c.x - e.hx : c.x + e.hx);
  const myBack = backOf({ x, z }, m, bx.turn);
  let best = null;
  for (const r of same) {
    const diff = backOf(r.w, r.e, bx.turn) - myBack;
    if (Math.abs(diff) < tol * 1.5 && (best === null || Math.abs(diff) < Math.abs(best))) best = diff;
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
  if (a) out.box = clampAnchor(V, { ...bx, ...a });
  return out;
}

/** Bryły na tej samej wysokości (półka nad szafką RTV nie „zachodzi” na nią i nie dosuwa się do jej boku). */
function overlapsInHeight(a, b) {
  const a0 = a.e || 0, b0 = b.e || 0;
  return a0 < b0 + b.h && b0 < a0 + a.h;
}

/** Odstęp (cm) między bryłami stojącymi w jednej linii, np. do podpisu „odstęp 20 cm”; null, gdy nie stoją obok siebie. */
export function gapBetween(V, a, b) {
  if (!parallel(a.turn, b.turn) || !overlapsInHeight(a, b)) return null;
  const wa = boxWorld(V, a), wb = boxWorld(V, b);
  if (!wa || !wb) return null;
  const ea = halfExtents(a), eb = halfExtents(b), side = Math.abs(a.turn) === 90;
  const depthGap = Math.abs(side ? wa.x - wb.x : wa.z - wb.z) - (side ? ea.hx + eb.hx : ea.hz + eb.hz);
  if (depthGap > 30) return null;
  const la = side ? wa.z : wa.x, lb = side ? wb.z : wb.x, ha = side ? ea.hz : ea.hx, hb = side ? eb.hz : eb.hx;
  return Math.round(Math.abs(la - lb) - ha - hb);
}

/** Bryły o odstępie do tylu cm uznajemy za stykające się (zaokrąglenie kotwicy do 0,1 % zdjęcia to ok. 1 cm). */
export const TOUCH_CM = 2;

/**
 * Najbliższa bryła stojąca w jednej linii z `box` (do podpisu „Styka się z 2”, „Odstęp 24 cm”).
 * @param {View} V @param {Box} box @param {(Box | null | undefined)[]} others
 * @returns {{ i: number, gap: number } | null} i = indeks w `others`, gap w cm (ujemny = bryły zachodzą na siebie)
 */
export function nearestInLine(V, box, others) {
  /** @type {{ i: number, gap: number } | null} */
  let best = null;
  others.forEach((o, i) => {
    if (!o || o === box) return;
    const gap = gapBetween(V, box, o);
    if (gap !== null && (!best || Math.abs(gap) < Math.abs(best.gap))) best = { i, gap };
  });
  return best;
}

/**
 * Bryły, które stykały się w widoku `before`, stykają się też w `after` (np. po odpowiedzi z kamerą albo po suwaku
 * wielkości): późniejsza z pary dosuwa się bokiem do wcześniejszej. Pozostałe zostają w tym samym miejscu zdjęcia.
 * @param {View} before @param {View} after @param {(Box | null)[]} boxes
 * @returns {(Box | null)[]}
 */
export function keepTouching(before, after, boxes) {
  const out = boxes.slice();
  for (let j = 1; j < boxes.length; j++) for (let i = 0; i < j; i++) {
    const a = boxes[i], b = boxes[j];
    if (!a || !b || !out[i] || !out[j]) continue;
    const gap = gapBetween(before, a, b);
    if (gap === null || Math.abs(gap) > TOUCH_CM) continue;
    out[j] = snap(after, /** @type {Box} */ (out[j]), [/** @type {Box} */ (out[i])], 1e4).box;
  }
  return out;
}

/**
 * Bryła innego mebla w miejscu tej (doradca: „Zastąp mebel”): ten sam obrót, tył w tej samej linii (mebel przy ścianie
 * zostaje przy ścianie), a gdy bryła stykała się bokiem z sąsiadem tylko z jednej strony, nowa styka się z nim tym samym
 * bokiem (szersza rośnie w drugą stronę). Mebel stojący swobodnie (ława, stół) zostaje środkiem w tym samym miejscu.
 * @param {View} V @param {Box} old @param {Dims & { e?: number }} size @param {(Box | null | undefined)[]} [others] @param {boolean} [free]
 * @returns {Box}
 */
export function swapInPlace(V, old, size, others = [], free = false) {
  const next = { ...old, w: size.w, h: size.h, d: size.d, e: size.e ?? old.e ?? 0 };
  const o = boxWorld(V, old);
  if (!o) return next;
  const t = rad(old.turn || 0), c = Math.cos(t), s = Math.sin(t);
  let left = false, right = false;
  for (const b of others) {
    const g = b ? gapBetween(V, old, b) : null;
    const w = g !== null && Math.abs(g) <= TOUCH_CM ? boxWorld(V, /** @type {Box} */ (b)) : null;
    if (!w) continue;
    // strona sąsiada w układzie mebla: lx < 0 to jego lewy bok
    if ((w.x - o.x) * c + (w.z - o.z) * s < 0) left = true; else right = true;
  }
  const dx = free || left === right ? 0 : ((size.w - old.w) / 2) * (left ? 1 : -1);
  const dz = free ? 0 : (old.d - size.d) / 2;
  const a = anchorOf(V, o.x + dx * c - dz * s, o.z + dx * s + dz * c);
  return a ? clampAnchor(V, { ...next, ...a }) : next;
}

/**
 * Bryła stawiana kliknięciem (bez przeciągania): środek podłogi, a gdy tam coś stoi, tuż obok innej bryły o tym samym
 * obrocie (boki się stykają, tyły w jednej linii, jak meble jednego kompletu), potem inne typowe miejsca na podłodze.
 * Pierwsze miejsce, w którym nie zasłania innych brył; gdy wszędzie coś stoi, to, w którym zasłania najmniej.
 * @param {View} V @param {Box} box @param {Box[]} others
 * @returns {Box}
 */
export function freeSpot(V, box, others) {
  if (box.e > 0) return freeWallSpot(V, box, others);
  const rects = others.map(o => ({ o, r: shapes(V, o)?.bbox })).filter(x => x.r);
  const area = r => Math.max(1, (r.x1 - r.x0) * (r.y1 - r.y0));
  const overlap = (r, o) => Math.max(0, Math.min(r.x1, o.x1) - Math.max(r.x0, o.x0)) * Math.max(0, Math.min(r.y1, o.y1) - Math.max(r.y0, o.y0));
  /** Jaka część obrysu bryły zasłania inne bryły (bez tej, do której jest dosunięta: jej bok i tak widać obok). */
  const covered = (b, skip) => {
    const r = shapes(V, b)?.bbox;
    if (!r || r.x0 < -0.02 * V.width || r.x1 > 1.02 * V.width) return Infinity;
    return rects.reduce((a, x) => (x.o === skip ? a : a + overlap(r, x.r)), 0) / area(r);
  };
  const horizon = V.yh / V.height;
  // głębokość jako ułamek podłogi między horyzontem a dołem zdjęcia: przy każdej kamerze bryła staje na podłodze
  const spot = (x, t) => placeAt(V, box, (x / 100) * V.width, (horizon + (1 - horizon) * t) * V.height);
  /** @type {[Box, Box | null][]} */
  const tries = [[spot(50, 0.6), null]];
  const m = halfExtents(box);
  for (const o of others) {
    const w = o.turn === box.turn && isRight(o.turn) ? boxWorld(V, o) : null;
    if (!w) continue;
    const e = halfExtents(o);
    // tył na linii tyłu tamtej bryły (pod tą samą ścianą), bok przy boku: przy ścianie na wprost najpierw w stronę
    // środka zdjęcia, przy bocznej ścianie najpierw w głąb pokoju
    const spots = box.turn === 0 || box.turn === 180
      ? (o.ax < 50 ? [1, -1] : [-1, 1]).map(dir => [w.x + dir * (e.hx + m.hx), box.turn === 0 ? w.z + e.hz - m.hz : w.z - e.hz + m.hz])
      : [1, -1].map(dir => [box.turn === 90 ? w.x - e.hx + m.hx : w.x + e.hx - m.hx, w.z + dir * (e.hz + m.hz)]);
    for (const [x, z] of spots) {
      const a = anchorOf(V, x, z);
      if (a) tries.push([clampAnchor(V, { ...box, ...a }), o]);
    }
  }
  for (const [x, t] of [[27, 0.6], [73, 0.6], [50, 0.82], [30, 0.36], [70, 0.36], [50, 0.36]]) tries.push([spot(x, t), null]);
  /** @type {{ b: Box, c: number } | null} */
  let best = null;
  for (const [raw, skip] of tries) {
    // próba za ścianą (np. w 36 % podłogi, gdy pokój jest płytki) staje przy ścianie, w pokoju
    const b = avoidOpenings(V, insideRoom(V, raw, others), others);
    const c = covered(b, skip);
    if (c < 0.02) return b;
    if (!best || c < best.c) best = { b, c };
  }
  return best && Number.isFinite(best.c) ? best.b : insideRoom(V, spot(50, 0.6), others);
}

/**
 * Mebel wiszący stawiany kliknięciem: na ścianie na wprost, na swojej typowej wysokości, na środku zdjęcia, a gdy tam
 * wisi już coś na tej wysokości, obok (co szerokość mebla i 20 cm w lewo i w prawo), w całości w kadrze.
 * @param {View} V @param {Box} box @param {Box[]} others
 * @returns {Box}
 */
function freeWallSpot(V, box, others) {
  const walls = wallsOf(V, others), mid = wallHit(V, walls, V.width / 2, V.cy);
  const x0 = mid && mid.wall === 'back' ? mid.x : 0, z = walls.zb - box.d / 2;
  const lo = walls.xl === null ? -Infinity : walls.xl + box.w / 2, hi = walls.xr === null ? Infinity : walls.xr - box.w / 2;
  const e = round1(clamp(box.e || 0, WALL_E[0], Math.max(WALL_E[0], WALL_E[1] - box.h))), step = box.w + 20;
  /** @type {Box | null} */
  let first = null;
  for (const dx of [0, -step, step, -2 * step, 2 * step, -3 * step, 3 * step]) {
    const a = anchorOf(V, lo <= hi ? clamp(x0 + dx, lo, hi) : x0 + dx, z);
    if (!a) continue;
    const b = avoidOpenings(V, clampAnchor(V, { ...box, ...a, turn: 0, e }), others);
    first ??= b;
    const r = shapes(V, b)?.bbox;
    if (!r || r.x0 < -0.02 * V.width || r.x1 > 1.02 * V.width) continue;
    if (others.every(o => { const g = o ? gapBetween(V, b, o) : null; return g === null || g >= 0; })) return b;
  }
  return first ?? placeBase(V, box, V.width / 2, V.cy);
}

// Kolory ścian bryły na wskazówce i w interfejsie: front najjaśniejszy, boki ciemniejsze (czytelna bryła na każdym tle)
export const FACE_FILL = Object.freeze({ front: '#b4b4b4', back: '#9a9a9a', left: '#8d8d8d', right: '#8d8d8d', top: '#d2d2d2', bottom: '#7a7a7a' });

/**
 * Wskazówka dla modelu obrazów: same bryły z numerami (przezroczyste tło), w pikselach zdjęcia width × height.
 * Kolejność rysowania od najdalszej bryły. Numer = numer mebla w zapytaniu (1, 2, 3…): mebel bez bryły to null
 * na swoim miejscu listy, a numery pozostałych się nie przesuwają. `pics` (opcjonalnie, indeksy jak `boxes`): packshot
 * mebla jako data URL, rysowany w bryle stojącej frontem do zdjęcia tak jak w studiu doradcy (bez jasnego tła, 70 %).
 * @param {number} width @param {number} height @param {Partial<Camera>} cam @param {(Box | null | undefined)[]} boxes
 * @param {(string | null | undefined)[]} [pics]
 */
export function guideSvg(width, height, cam, boxes, pics = []) {
  const V = view(width, height, cam);
  const stroke = Math.max(2, Math.round(Math.min(width, height) / 300));
  const r = Math.max(14, Math.round(Math.min(width, height) * 0.032));
  const list = boxes.map((b, i) => ({ n: i + 1, b, pic: pics[i], s: b ? shapes(V, b) : null })).filter(x => x.s).sort((a, b) => b.s.dist - a.s.dist);
  const f = v => Math.round(v * 10) / 10;
  const pts = fc => fc.pts.map(p => `${f(p[0])},${f(p[1])}`).join(' ');
  let defs = '';
  const body = list.map(({ n, b, pic, s }) => {
    const faces = s.faces.map(fc => `<polygon points="${pts(fc)}" fill="${FACE_FILL[fc.kind]}" fill-opacity="0.78"/>`).join('');
    // podgląd mebla jak w studiu doradcy: packshot bez jasnego tła, w obrysie bryły stojącej frontem do zdjęcia
    let img = '';
    if (pic && b.turn === 0 && s.faces.some(fc => fc.kind === 'front')) {
      defs += `<clipPath id="lv-c${n}">${s.faces.map(fc => `<polygon points="${pts(fc)}"/>`).join('')}</clipPath>`;
      const { x0, y0, x1, y1 } = s.bbox;
      img = `<image href="${pic}" x="${f(x0)}" y="${f(y0)}" width="${f(x1 - x0)}" height="${f(y1 - y0)}" preserveAspectRatio="xMidYMax meet" opacity="0.7" clip-path="url(#lv-c${n})" filter="url(#lv-bez-tla)"/>`;
    }
    const edges = s.faces.map(fc => `<polygon points="${pts(fc)}" fill="none" stroke="#262626" stroke-width="${stroke}" stroke-linejoin="round"/>`).join('');
    const at = s.front || s.top || [(s.bbox.x0 + s.bbox.x1) / 2, (s.bbox.y0 + s.bbox.y1) / 2];
    const badge = `<circle cx="${f(at[0])}" cy="${f(at[1])}" r="${r}" fill="#ffffff" stroke="#262626" stroke-width="${stroke}"/><text x="${f(at[0])}" y="${f(at[1])}" dy="0.35em" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${Math.round(r * 1.2)}" fill="#111111">${n}</text>`;
    return `<g>${faces}${img}${edges}${badge}</g>`;
  }).join('');
  // jasne piksele packshotu → przezroczyste (jak filtr w studiu doradcy, advisor.ts)
  if (defs) defs = `<defs><filter id="lv-bez-tla" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 -1.1 -1.1 -1.1 3.25 0"/></filter>${defs}</defs>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${defs}${body}</svg>`;
}

/** @typedef {{ x0: number, y0: number, x1: number, y1: number }} Rect */

/**
 * Opis bryły dla promptu: miejsce i wielkość na zdjęciu w procentach (obrys całej bryły), obrys samego frontu
 * (jaśniejsza ściana: tylko tę część zajmuje front mebla, ciemniejsze ściany to jego boki i wierzch; null, gdy frontu
 * nie widać) oraz kierunek frontu.
 * @returns {Rect & { floor: number, front: Rect | null, facing: 'camera' | 'right' | 'left' } | null}
 */
export function describeBox(V, box) {
  const s = shapes(V, box);
  if (!s) return null;
  const pc = (v, of) => Math.round(clamp((v / of) * 100, 0, 100));
  const rect = (x0, y0, x1, y1) => ({ x0: pc(x0, V.width), y0: pc(y0, V.height), x1: pc(x1, V.width), y1: pc(y1, V.height) });
  // kierunek frontu: najbliższy z czterech (do zdjęcia, w prawo, w lewo, tyłem) i dokładny kąt dla modelu obrazów
  const angle = normTurn(box.turn), facing = Math.abs(angle) < 45 ? 'camera' : Math.abs(angle) > 135 ? 'away' : angle > 0 ? 'right' : 'left';
  const f = s.faces.find(x => x.kind === 'front');
  const xs = f ? f.pts.map(p => p[0]) : [], ys = f ? f.pts.map(p => p[1]) : [];
  const front = f ? rect(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)) : null;
  return { ...rect(s.bbox.x0, s.bbox.y0, s.bbox.x1, s.bbox.y1), floor: Math.round(box.ay), front, facing, angle };
}

// ---------------------------------------------------------------------------
// Kadr dla modelu obrazów: model przyjmuje tylko kilka proporcji obrazu. Zdjęcie o innych proporcjach dostaje
// symetryczne marginesy (z jego własnych krawędzi, nie czarne pasy), a gotowy obraz przycinamy z powrotem do kadru
// zdjęcia, żeby model nie musiał rozciągać ani przycinać pokoju (to psuło proporcje mebli).

/** Proporcje obrazu, które przyjmuje model obrazów (Worker: ASPECTS). */
export const ASPECTS = Object.freeze([['1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['3:2', 3 / 2], ['2:3', 2 / 3], ['16:9', 16 / 9], ['9:16', 9 / 16]]);

/** @typedef {{ aspect: string, width: number, height: number, x: number, y: number, w: number, h: number }} Frame */

/**
 * Kadr dla zdjęcia w × h px: najbliższe proporcje z ASPECTS i, gdy zdjęcie różni się od nich o więcej niż `tol`,
 * powiększony kadr width × height dokładnie w tych proporcjach ze zdjęciem na środku (x, y, w, h px).
 * Bez marginesów: x = y = 0, width = w, height = h.
 * @param {number} w @param {number} h @param {number} [tol] dopuszczalna różnica proporcji (0,03 = 3 %)
 * @returns {Frame}
 */
export function frameFor(w, h, tol = 0.03) {
  const r = w / h;
  const [aspect, t] = ASPECTS.reduce((a, b) => (Math.abs(Math.log(b[1] / r)) < Math.abs(Math.log(a[1] / r)) ? b : a));
  if (Math.abs(r / t - 1) <= tol) return { aspect, width: w, height: h, x: 0, y: 0, w, h };
  const width = r < t ? Math.round(h * t) : w, height = r < t ? h : Math.round(w / t);
  return { aspect, width, height, x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), w, h };
}

/**
 * Opis bryły (describeBox, procenty zdjęcia) przeliczony na kadr z marginesami (frameFor), razem z obrysem frontu.
 * @template {(Rect & { floor: number, front?: Rect | null }) | null} T
 * @param {T} desc @param {Frame} fr @returns {T}
 */
export function toFrame(desc, fr) {
  if (!desc) return desc;
  const X = v => Math.round(((fr.x + (v / 100) * fr.w) / fr.width) * 100), Y = v => Math.round(((fr.y + (v / 100) * fr.h) / fr.height) * 100);
  /** @param {Rect} r */
  const rect = r => ({ x0: X(r.x0), y0: Y(r.y0), x1: X(r.x1), y1: Y(r.y1) });
  return { ...desc, ...rect(desc), floor: Y(desc.floor), ...(desc.front ? { front: rect(desc.front) } : {}) };
}

/**
 * Prostokąt zdjęcia w gotowym obrazie z modelu (outW × outH px, proporcje kadru): ten sam względny kadr co w zapytaniu.
 * @param {Frame} fr @param {number} outW @param {number} outH
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function cropBack(fr, outW, outH) {
  return { x: (fr.x / fr.width) * outW, y: (fr.y / fr.height) * outH, w: (fr.w / fr.width) * outW, h: (fr.h / fr.height) * outH };
}
