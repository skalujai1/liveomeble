// Pasek postępu generacji obrazu (doradca wnętrz, generator aranżacji) zamiast licznika sekund i kółka.
// Model obrazów nie podaje postępu, więc procent jest szacowany z czasu od startu: do typowego czasu generacji
// ok. 90%, potem coraz wolniej (najwyżej 99%), a 100% dopiero, gdy przyjdzie gotowe zdjęcie.
// Typowy czas to mediana ostatnich generacji w tej przeglądarce (localStorage), na start wartość podana przez narzędzie.
// Wygląd: .load-bar w styles/base.css.

/** Szacowany postęp 0–0,99 po `ms` milisekundach przy typowym czasie `typicalMs`. */
export function estimateProgress(ms: number, typicalMs: number): number {
  const t = Math.max(0, ms) / Math.max(1000, typicalMs);
  if (t <= 1) return 0.9 * (1 - Math.pow(1 - t, 1.7));
  return Math.min(0.99, 0.9 + 0.09 * (1 - Math.exp(-1.5 * (t - 1))));
}

const KEY = 'lv-czas-';
const LIMITS = { min: 8000, max: 120000 };
/** Typowy czas generacji: mediana ostatnich pięciu w tej przeglądarce albo `fallbackMs`. */
export function typicalMs(tool: string, fallbackMs: number): number {
  try {
    const list = (JSON.parse(localStorage.getItem(KEY + tool) || '[]') as unknown[]).filter((x): x is number => typeof x === 'number');
    if (!list.length) return fallbackMs;
    const s = [...list].sort((a, b) => a - b);
    return Math.min(LIMITS.max, Math.max(LIMITS.min, s[s.length >> 1]));
  } catch {
    return fallbackMs;
  }
}
/** Zapamiętuje czas udanej generacji (do następnego szacunku). */
export function rememberMs(tool: string, ms: number) {
  if (!(ms > 0)) return;
  try {
    const list = (JSON.parse(localStorage.getItem(KEY + tool) || '[]') as unknown[]).filter((x): x is number => typeof x === 'number');
    localStorage.setItem(KEY + tool, JSON.stringify([...list, Math.round(ms)].slice(-5)));
  } catch { /* tryb prywatny: zostaje wartość startowa */ }
}

/** Pasek (role="progressbar") z wypełnieniem i liczbą procent; `label` czyta czytnik ekranu. */
export function loadBar(label: string, value = 0): HTMLElement {
  const root = document.createElement('div');
  root.className = 'load-bar';
  root.setAttribute('role', 'progressbar');
  root.setAttribute('aria-label', label);
  root.setAttribute('aria-valuemin', '0');
  root.setAttribute('aria-valuemax', '100');
  const track = document.createElement('span');
  track.className = 'load-bar__track';
  const fill = document.createElement('span');
  fill.className = 'load-bar__fill';
  track.append(fill);
  const pct = document.createElement('span');
  pct.className = 'load-bar__pct';
  pct.setAttribute('aria-hidden', 'true');
  root.append(track, pct);
  setLoadBar(root, value);
  return root;
}

/** Ustawia pasek na `value` (0–1); 1 = gotowe (szybkie dopełnienie). */
export function setLoadBar(root: Element | null | undefined, value: number) {
  if (!root) return;
  const v = Math.max(0, Math.min(1, value));
  const n = Math.floor(v * 100);
  (root as HTMLElement).style.setProperty('--p', v.toFixed(4));
  root.classList.toggle('is-done', v >= 1);
  root.setAttribute('aria-valuenow', String(n));
  const pct = root.querySelector('.load-bar__pct');
  if (pct) pct.textContent = `${n}%`;
}
