// /data/miasta.json: miejscowości dla pola „Kod pocztowy albo miasto” (scripts/store-finder.ts): [nazwa, lat, lng],
// a przy większym mieście i siedzibie gminy jeszcze liczba kodów (lib/locator.js: „Opole” to nie Opole Lubelskie).
// Pobierane dopiero wtedy, gdy ktoś wpisze nazwę zamiast kodu.
import type { APIRoute } from 'astro';
import { places } from '../../lib/places';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(places.map(p => [p.city, p.lat, p.lng, ...(p.town ? [p.codes] : [])])), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
