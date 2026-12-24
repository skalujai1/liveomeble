// Doradca wnętrz: w trakcie przestawiania jednego mebla pozostałe zostają na zdjęciu jako prawdziwe meble z wizualizacji.
// Z wizualizacji znika tylko mebel przestawiany: w jego miejsce wraca zdjęcie klienta. Czyste funkcje na pikselach RGBA.

const DIFF = 26; // tyle (0–255) musi się różnić piksel wizualizacji od zdjęcia, żeby był meblem albo jego cieniem, a nie szumem modelu
const REACH = 0.09; // mebel z wizualizacji wystaje poza swoją bryłę najwyżej o tyle szerokości zdjęcia (uchwyty, cień, niedokładność modelu)

const median = list => { const a = list.sort((x, y) => x - y); return a.length ? a[a.length >> 1] : 0; };

/**
 * Maska miejsca, w które wraca zdjęcie klienta: bryły zdejmowanych mebli (`core`) i to, co się z nimi łączy, a czego na
 * zdjęciu nie było. Nigdy nie wchodzi na meble, które zostają (`stay`). Obrazy pomniejszone do W × H.
 * @param {ArrayLike<number>} photo RGBA @param {ArrayLike<number>} shot RGBA wizualizacji
 * @param {number} W @param {number} H @param {ArrayLike<number>} core 0 albo 1 @param {ArrayLike<number>} stay 0 albo 1
 * @returns {{ mask: Uint8Array, tone: Float32Array }} maska 0/1 i poprawka koloru zdjęcia w masce (W × H × RGB), żeby łata
 *   zlewała się z otoczeniem: model zmienia światło ściany i podłogi, więc poprawka przechodzi płynnie od brzegu do brzegu
 */
export function eraseMask(photo, shot, W, H, core, stay) {
  const n = W * H, out = [[], [], []];
  for (let i = 0; i < n; i++) if (!core[i] && !stay[i]) for (let c = 0; c < 3; c++) out[c].push(shot[i * 4 + c] - photo[i * 4 + c]);
  const tone = out.map(median);
  // najmniejsza różnica w sąsiedztwie: model przesuwa krawędzie pokoju o piksel, to jeszcze nie mebel
  const differs = i => {
    const x = i % W, y = (i - x) / W;
    for (let v = Math.max(0, y - 1); v <= Math.min(H - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(W - 1, x + 1); u++) {
      const j = (v * W + u) * 4;
      if (Math.max(...[0, 1, 2].map(c => Math.abs(shot[i * 4 + c] - photo[j + c] - tone[c]))) <= DIFF) return false;
    }
    return true;
  };
  const mask = new Uint8Array(n);
  let edge = [];
  for (let i = 0; i < n; i++) if (core[i]) { mask[i] = 1; edge.push(i); }
  const grow = ok => {
    const next = [];
    for (const i of edge) {
      const x = i % W;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (j >= 0 && j < n && !mask[j] && !stay[j] && ok(j)) { mask[j] = 1; next.push(j); }
      }
    }
    edge = next;
  };
  for (let k = Math.round(W * REACH); k > 0 && edge.length; k--) grow(differs);
  edge = [...mask.keys()].filter(i => mask[i]);
  grow(() => true); // jeszcze jeden piksel zapasu na miękki brzeg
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
 * @param {{ mask: Uint8Array, tone: Float32Array }} m wynik eraseMask @param {number} W @param {number} H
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
