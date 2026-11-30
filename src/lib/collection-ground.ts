// Tło sekcji na stronie kolekcji z jej własnego drewna (arena 30.11.2026, przeszczep z kierunku C):
// pierwsze wykończenie z drewnem → OKLCH o jasności 0.93 i lekko wyciszone (odcień +12° ku żółci, żeby blady dąb nie czytał się
// jak brzoskwinia). Akcja zostaje globalna (las). Gdy wyciszony tekst na tym tle spadłby poniżej AA, zostaje kamień z tokenów.
import { finishById, type Collection } from './site';

const hex2rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const lum = (h: string) => { const [r, g, b] = hex2rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

function oklch(h: string): [number, number, number] {
  const [r, g, b] = hex2rgb(h).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}
function toHex([L, C, H]: [number, number, number]) {
  const A = C * Math.cos((H * Math.PI) / 180), B = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return '#' + rgb.map(c => Math.round(Math.min(1, Math.max(0, gam(Math.max(0, c)))) * 255).toString(16).padStart(2, '0')).join('');
}

const MUTED = '#66615a'; // tokens.css --color-text-muted

/** Tło sekcji kolekcji albo null (wtedy zostaje --color-surface). */
export function collectionGround(c: Collection): string | null {
  const ids = c.finishes.flatMap(f => [f.front, f.body ?? f.front]);
  const lead = [c.finishes[0].front, c.finishes[0].body ?? c.finishes[0].front];
  const wood = [...lead, ...ids].map(id => finishById.get(id)).find(f => f && (f as any).wood && f.hex);
  if (!wood?.hex) return null;
  const [, C, H] = oklch(wood.hex);
  const ground = toHex([0.93, Math.min(C * 0.35, 0.022), H + 12]);
  return contrast(MUTED, ground) >= 4.5 ? ground : null;
}
