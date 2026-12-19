// /data/resellers.json — salony partnerskie dla wyszukiwarki w przeglądarce (publiczne pola z bazy salonów).
// web: kolekcje Liveo ze sklepu internetowego salonu (src/data/salony-kolekcje.json, tylko pewne dopasowania).
import type { APIRoute } from 'astro';
import { resellers } from '../../lib/site';
import salonyKolekcje from '../../data/salony-kolekcje.json';

const web = salonyKolekcje.stores as Record<string, { site: string; has: Record<string, string>; no?: string[] }>;

export const GET: APIRoute = () =>
  new Response(
    JSON.stringify(
      resellers.map(({ id, name, address, city, district, postcode, country, voivodeship, lat, lng, phone, email, collections, offer, approx, services, openingHours }) => ({
        id, name, address, city, district, postcode, country, voivodeship, lat, lng, phone, email, collections, offer, approx, services, openingHours,
        ...(web[id] ? { web: { site: web[id].site, has: web[id].has, no: web[id].no ?? [] } } : {}),
      })),
    ),
    { headers: { 'Content-Type': 'application/json; charset=utf-8' } },
  );
