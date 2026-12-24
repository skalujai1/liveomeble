// Doradca wnętrz: w trakcie przestawiania jednego mebla pozostałe zostają na zdjęciu jako prawdziwe meble z wizualizacji.
// Z wizualizacji znika tylko mebel przestawiany: w jego miejsce wraca zdjęcie klienta. Czyste funkcje na pikselach RGBA.

const DIFF = 26; // tyle (0–255) musi się różnić piksel wizualizacji od zdjęcia, żeby był meblem albo jego cieniem, a nie szumem modelu
const ZONE = 0.14; // zapas wokół bryły (część szerokości zdjęcia): model rysuje mebel obok bryły albo większy od niej
const REACH = 0.09; // o tyle dalej sięga jeszcze to, co wyraźnie różni się od zdjęcia (cień, dekoracje)

const median = list => { const a = list.sort((x, y) => x - y); return a.length ? a[a.length >> 1] : 0; };

/** Odległość każdego piksela od najbliższego zaznaczonego (Infinity, gdy nic nie jest zaznaczone). `cost`: ile kosztuje
 *  wejście na piksel (droga najtańsza, nie najkrótsza). */
function distances(seed, W, H, cost = null) {
  const d = Float32Array.from({ length: W * H }, (_v, i) => (seed[i] ? 0 : Infinity));
  const pass = (y, x, s) => {
    const i = y * W + x, k = cost ? cost[i] : 1;
    const at = (u, v, c) => { if (u >= 0 && u < W && v >= 0 && v < H) d[i] = Math.min(d[i], d[v * W + u] + c * k); };
    at(x - s, y, 1); at(x, y - s, 1); at(x - s, y - s, Math.SQRT2); at(x + s, y - s, Math.SQRT2);
  };
  for (let n = cost ? 4 : 1; n > 0; n--) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) pass(y, x, 1);
    for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) pass(y, x, -1);
  }
  return d;
}

/**
 * Maska miejsca, w które wraca zdjęcie klienta: szeroka strefa wokół brył zdejmowanych mebli (`core`), ale tylko tam, gdzie
 * bliżej do nich niż do mebli, które zostają (`stay`). Strefa nie zależy od koloru: biały mebel na białej ścianie prawie się
 * od niej nie różni i zostawały z niego kawałki. „Bliżej” liczy się po tym, co model dorysował (tam droga jest tania), więc
 * granica między meblami idzie po ich krawędziach, a cień należy do swojego mebla. Obrazy pomniejszone do W × H.
 * @param {ArrayLike<number>} photo RGBA @param {ArrayLike<number>} shot RGBA wizualizacji
 * @param {number} W @param {number} H @param {ArrayLike<number>} core 0 albo 1 @param {ArrayLike<number>} stay 0 albo 1
 * @param {boolean} [lost] zdejmowany mebel stoi nie wiadomo gdzie: wraca wszystko poza strefą mebli, które zostają
 * @returns {{ mask: Float32Array, tone: Float32Array }} maska 0–1 (miękki brzeg) i poprawka koloru zdjęcia w masce (W × H × RGB),
 *   żeby łata zlewała się z otoczeniem: model zmienia światło ściany i podłogi, więc poprawka przechodzi płynnie od brzegu do brzegu
 */
export function eraseMask(photo, shot, W, H, core, stay, lost = false) {
  const n = W * H, out = [[], [], []], off = distances(core, W, H), kept = distances(stay, W, H);
  for (let i = 0; i < n; i++) if (off[i] > W * ZONE && kept[i] > W * ZONE) for (let c = 0; c < 3; c++) out[c].push(shot[i * 4 + c] - photo[i * 4 + c]);
  const tone = out.map(median);
  // najmniejsza różnica w sąsiedztwie: model przesuwa krawędzie pokoju o piksel, to jeszcze nie mebel
  const diff = Float32Array.from({ length: n }, (_v, i) => {
    const x = i % W, y = (i - x) / W;
    let low = 255;
    for (let v = Math.max(0, y - 1); v <= Math.min(H - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(W - 1, x + 1); u++) {
      const j = (v * W + u) * 4;
      low = Math.min(low, Math.max(...[0, 1, 2].map(c => Math.abs(shot[i * 4 + c] - photo[j + c] - tone[c]))));
    }
    return low;
  });
  const cost = diff.map(d => 1 / (1 + (d / 4) ** 2)), offWay = distances(core, W, H, cost), keptWay = distances(stay, W, H, cost);
  const ours = i => !stay[i] && offWay[i] < keptWay[i];
  const hard = new Uint8Array(n);
  let edge = [];
  for (let i = 0; i < n; i++) if (core[i] || (ours(i) && off[i] <= W * ZONE) || (lost && kept[i] > W * ZONE)) { hard[i] = 1; edge.push(i); }
  for (let k = Math.round(W * REACH); k > 0 && edge.length; k--) {
    const next = [];
    for (const i of edge) {
      const x = i % W;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (j >= 0 && j < n && !hard[j] && ours(j) && diff[j] > DIFF) { hard[j] = 1; next.push(j); }
      }
    }
    edge = next;
  }
  // miękki brzeg na zewnątrz strefy, nigdy na meblu, który zostaje, ani na jego cieniu
  const near = distances(hard, W, H), mask = Float32Array.from(near, (d, i) => (stay[i] || (diff[i] > 3 && !hard[i] && !ours(i)) ? 0 : Math.max(0, 1 - d / 4)));
  const field = new Float32Array(n * 3), known = new Uint8Array(n), hole = [];
  for (let i = 0; i < n; i++) {
    if (mask[i]) hole.push(i);
    const d = [0, 1, 2].map(c => shot[i * 4 + c] - photo[i * 4 + c]);
    known[i] = mask[i] || (!stay[i] && d.every((v, c) => Math.abs(v - tone[c]) <= DIFF)) ? 1 : 0;
    for (let c = 0; c < 3; c++) field[i * 3 + c] = known[i] && !mask[i] ? d[c] : tone[c];
  }
  for (let k = 0; k < 80; k++) { // uśrednianie sąsiadów, na zmianę od góry i od dołu
    hole.reverse();
    for (const i of hole) {
      const x = i % W, near = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W].filter(j => j >= 0 && j < n && known[j]);
      if (near.length) for (let c = 0; c < 3; c++) field[i * 3 + c] = near.reduce((a, j) => a + field[j * 3 + c], 0) / near.length;
    }
  }
  return { mask, tone: field };
}

/**
 * Wkleja w wizualizację (`out`, w miejscu) zdjęcie klienta tam, gdzie maska: miękki brzeg, kolor poprawiony o `tone`.
 * @param {Uint8ClampedArray | Uint8Array} out RGBA w × h (wizualizacja) @param {ArrayLike<number>} photo RGBA w × h
 * @param {{ mask: Float32Array, tone: Float32Array }} m wynik eraseMask @param {number} W @param {number} H
 */
export function patchPhoto(out, photo, w, h, m, W, H) {
  for (let y = 0; y < h; y++) {
    const v = Math.min(H - 1, Math.max(0, ((y + 0.5) * H) / h - 0.5)), j = Math.min(H - 2, Math.floor(v)), g = v - j;
    for (let x = 0; x < w; x++) {
      const u = Math.min(W - 1, Math.max(0, ((x + 0.5) * W) / w - 0.5)), i = Math.min(W - 2, Math.floor(u)), f = u - i;
      const a = j * W + i, b = a + W, k0 = (1 - f) * (1 - g), k1 = f * (1 - g), k2 = (1 - f) * g, k3 = f * g;
      const al = m.mask[a] * k0 + m.mask[a + 1] * k1 + m.mask[b] * k2 + m.mask[b + 1] * k3;
      if (!al) continue;
      const q = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const t = m.tone[a * 3 + c] * k0 + m.tone[a * 3 + 3 + c] * k1 + m.tone[b * 3 + c] * k2 + m.tone[b * 3 + 3 + c] * k3;
        out[q + c] = Math.min(255, Math.max(0, out[q + c] * (1 - al) + (photo[q + c] + t) * al));
      }
    }
  }
}
