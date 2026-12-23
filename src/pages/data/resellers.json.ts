// /data/resellers.json — salony partnerskie dla wyszukiwarki w przeglądarce (publiczne pola z bazy salonów).
// web: kolekcje Liveo ze sklepu internetowego salonu (src/data/salony-kolekcje.json, tylko pewne dopasowania); adres jest pusty,
// gdy prowadzi do ogólnej listy sklepu albo innego mebla. offer: całe zdanie, takie samo jak na liście województw (StoreDirectory).
import type { APIRoute } from 'astro';
import { linksToCollection } from '../../lib/locator.js';
import { products, resellers } from '../../lib/site';
import salonyKolekcje from '../../data/salony-kolekcje.json';

const web = salonyKolekcje.stores as Record<string, { site: string; has: Record<string, string>; no?: string[] }>;
const checked = (has: Record<string, string>) =>
  Object.fromEntries(Object.entries(has).map(([c, link]) => [c, linksToCollection(link, c, products.filter(p => p.collection === c).map(p => p.sku)) ? link : '']));

export const GET: APIRoute = () =>
  new Response(
    JSON.stringify(
      resellers.map(({ id, name, address, city, district, postcode, country, voivodeship, lat, lng, phone, email, collections, offer, approx, services, openingHours }) => ({
        id, name, address, city, district, postcode, country, voivodeship, lat, lng, phone, email, collections, approx, services, openingHours,
        offer: offer.length ? `Oferta: ${offer.join(', ')}` : null,
        ...(web[id] ? { web: { site: web[id].site, has: checked(web[id].has), no: web[id].no ?? [] } } : {}),
      })),
    ),
    { headers: { 'Content-Type': 'application/json; charset=utf-8' } },
  );
