// /data/kody/<2 cyfry>.json — położenie kodów pocztowych jednego okręgu dla wyszukiwarki salonów (lib/locator.js,
// lookupPostcodeExact): { kody: { "130": [lat, lng, "Miejscowość"] } }, klucz to trzy ostatnie cyfry kodu.
// Źródło: src/data/kody-pocztowe.json (GeoNames, licencja CC BY 4.0; tools/data/kody-pocztowe.py).
import type { APIRoute, GetStaticPaths } from 'astro';
import kody from '../../../data/kody-pocztowe.json';

type Point = [number, number, string];
const groups = new Map<string, Record<string, Point>>();
for (const [code, v] of Object.entries(kody.codes as Record<string, Point>)) {
  const prefix = code.slice(0, 2);
  if (!groups.has(prefix)) groups.set(prefix, {});
  groups.get(prefix)![code.slice(2)] = v;
}

export const getStaticPaths: GetStaticPaths = () => [...groups.keys()].map(prefix => ({ params: { prefix } }));

export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify({ kody: groups.get(params.prefix ?? '') ?? {} }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
