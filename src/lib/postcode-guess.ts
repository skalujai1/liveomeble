// Podpowiedź kodu pocztowego w polu „Gdzie kupić te meble” pod wizualizacją doradcy. Tylko po zgodzie w banerze
// cookies (statystyki albo marketing): najpierw kod, który klient wpisał wcześniej na stronie (localStorage), a gdy
// go nie ma, przybliżone położenie z adresu IP (Worker /lokalizacja, request.cf Cloudflare, poziom miasta): kod od
// Cloudflare albo najbliższy kod z bazy GeoNames (/data/postcodes.json → /data/kody/NN.json). Z IP nie da się poznać
// dokładnego adresu, więc pole zostaje zwykłym, edytowalnym polem. Niczego nie wysyłamy dalej.
import { getConsent } from '../scripts/consent';
import { haversineKm, normalizePostcode } from './locator.js';

const KEY = 'liveo-kod';

/** Zgoda z banera cookies (statystyki albo marketing): bez niej nie zapamiętujemy kodu i nie pytamy o lokalizację. */
export function postcodeConsent(): boolean {
  const c = getConsent();
  return !!c && (c.analytics || c.marketing);
}

/** Zapamiętanie kodu wpisanego przez klienta (wyszukiwarka salonów, pole pod wizualizacją), tylko po zgodzie. */
export function rememberPostcode(code: string) {
  const n = normalizePostcode(code);
  if (!n || !postcodeConsent()) return;
  try { localStorage.setItem(KEY, n); } catch { /* tryb prywatny */ }
}

function savedPostcode(): string {
  try { return normalizePostcode(localStorage.getItem(KEY) || '') || ''; } catch { return ''; }
}

type Prefix = { lat: number; lng: number };
type Shard = { kody?: Record<string, [number, number, string]> };

/** Najbliższy kod z bazy: trzy okręgi o najbliższych środkach, w nich najbliższy punkt kodu. */
export async function nearestPostcode(lat: number, lng: number): Promise<string> {
  const pc = await fetch('/data/postcodes.json').then(r => (r.ok ? r.json() : null)).catch(() => null);
  const prefixes = Object.entries((pc?.prefixes || {}) as Record<string, Prefix>)
    .filter(([, p]) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng))
    .map(([prefix, p]) => ({ prefix, km: haversineKm({ lat, lng }, p) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, 3);
  let best: { code: string; km: number } | null = null;
  for (const { prefix } of prefixes) {
    const shard: Shard | null = await fetch(`/data/kody/${prefix}.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
    for (const [rest, v] of Object.entries(shard?.kody || {})) {
      if (!Array.isArray(v) || !Number.isFinite(v[0]) || !Number.isFinite(v[1])) continue;
      const km = haversineKm({ lat, lng }, { lat: v[0], lng: v[1] });
      if (!best || km < best.km) best = { code: `${prefix}-${rest}`, km };
    }
  }
  return best ? normalizePostcode(best.code) || '' : '';
}

/**
 * Kod do wpisania w pole: { code, source: 'saved' | 'ip' } albo null (brak zgody, zagranica, brak danych).
 * @param locationUrl adres Workera /lokalizacja (pusty: tylko zapamiętany kod)
 */
export async function guessPostcode(locationUrl: string): Promise<{ code: string; source: 'saved' | 'ip' } | null> {
  if (!postcodeConsent()) return null;
  const saved = savedPostcode();
  if (saved) return { code: saved, source: 'saved' };
  if (!locationUrl) return null;
  const loc = await fetch(locationUrl, { credentials: 'omit' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  if (!loc || loc.country !== 'PL') return null;
  const direct = normalizePostcode(String(loc.postcode || ''));
  if (direct) return { code: direct, source: 'ip' };
  if (!Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) return null;
  const near = await nearestPostcode(loc.lat, loc.lng);
  return near ? { code: near, source: 'ip' } : null;
}
