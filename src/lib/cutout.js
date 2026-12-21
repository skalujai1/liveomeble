// Wycinanie mebla ze zdjęcia katalogowego (packshot na czystej bieli): w studiu doradcy na zdjęciu klienta stoi sam
// mebel, bez białego prostokąta. Czysta funkcja na pikselach RGBA: działa w przeglądarce (canvas) i w testach (Node).

/** Od tej jasności (każdy kanał) piksel połączony z brzegiem zdjęcia jest tłem: czysta biel. Białe fronty mebli mają 244–253. */
const BG = 254;
/** Cień mebla na białym tle (250–253): tło dorasta w niego najwyżej o 1/60 szerokości zdjęcia, więc biały front, który
 *  gdzieś styka się z tłem bez krawędzi, traci co najwyżej wąski pasek, a nie cały środek. */
const SHADE = 250;
/** Mgiełka po kompresji przy krawędzi mebla: tło dorasta o kilka pikseli w tak jasne piksele. */
const HAZE = 238;

/**
 * Tło → przezroczyste, w miejscu. Tłem jest biel połączona z brzegiem zdjęcia, więc biały front mebla zostaje.
 * `holes`: usuwa też zamknięte pola czystej bieli (prześwit między nogami stołu, pod blatem biurka). Tylko dla mebli
 * na nogach: w szafie takim polem bywa odbicie w lustrze albo biały wieniec.
 * @param {Uint8ClampedArray | Uint8Array} px RGBA @param {number} W @param {number} H @param {{ holes?: boolean }} [opt]
 * @returns {{ x0: number, y0: number, x1: number, y1: number, kept: number, rgb: number[] }} obrys mebla (px, włącznie),
 *   jaka część zdjęcia została (blisko 1 = to nie packshot na bieli) i średni kolor mebla
 */
export function cutout(px, W, H, opt = {}) {
  const n = W * H, bg = new Uint8Array(n), stack = new Int32Array(n);
  const low = i => Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
  const edge = i => { const x = i % W; return (x > 0 && bg[i - 1]) || (x < W - 1 && bg[i + 1]) || (i >= W && bg[i - W]) || (i < n - W && bg[i + W]); };
  let sp = 0;
  const push = i => { if (!bg[i] && low(i) >= BG) { bg[i] = 1; stack[sp++] = i; } };
  for (let x = 0; x < W; x++) { push(x); push(n - W + x); }
  for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  while (sp) {
    const i = stack[--sp], x = i % W;
    if (x) push(i - 1);
    if (x < W - 1) push(i + 1);
    if (i >= W) push(i - W);
    if (i < n - W) push(i + W);
  }
  if (opt.holes) {
    const seen = new Uint8Array(n), min = n * 0.0015;
    for (let s = 0; s < n; s++) {
      if (bg[s] || seen[s] || low(s) < BG) continue;
      const comp = [s];
      seen[s] = 1;
      for (let k = 0; k < comp.length; k++) {
        const i = comp[k], x = i % W;
        for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < n && !bg[j] && !seen[j] && low(j) >= BG) { seen[j] = 1; comp.push(j); }
      }
      if (comp.length >= min) for (const i of comp) bg[i] = 1;
    }
  }
  /** Tło dorasta o `steps` pikseli w piksele o jasności od `min`. */
  const grow = (steps, min) => {
    for (; steps > 0; steps--) {
      const add = [];
      for (let i = 0; i < n; i++) if (!bg[i] && low(i) >= min && edge(i)) add.push(i);
      if (!add.length) break;
      for (const i of add) bg[i] = 1;
    }
  };
  grow(Math.round(W / 60), SHADE);
  grow(Math.max(2, Math.round(W / 300)), HAZE);
  let x0 = W, y0 = H, x1 = -1, y1 = -1, kept = 0, r = 0, g = 0, b = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (bg[i]) { px[o + 3] = 0; continue; }
    const x = i % W, y = (i - x) / W;
    kept++; r += px[o]; g += px[o + 1]; b += px[o + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    // rąbek: piksel mebla przy tle to mieszanka mebla z bielą; biel odejmujemy, żeby na ciemnym zdjęciu nie świeciła obwódka
    if (edge(i)) {
      const a = Math.min(1, (255 - low(i)) / 90);
      if (a < 1) {
        for (let k = 0; k < 3; k++) px[o + k] = Math.max(0, 255 - (255 - px[o + k]) / Math.max(a, 0.05));
        px[o + 3] = Math.round(a * 255);
      }
    }
  }
  const m = Math.max(1, kept);
  return { x0, y0, x1, y1, kept: kept / n, rgb: [Math.round(r / m), Math.round(g / m), Math.round(b / m)] };
}
