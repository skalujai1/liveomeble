// /data/doradca-nazwy.json — nazwy mebli, kolorów i wymiary do wyświetlenia w doradcy wnętrz, w języku wersji strony.
// Katalog doradcy (liveo-assistant/data/catalog.json) jest jeden dla wszystkich wersji i po polsku (silnik doradcy czyta
// polskie nazwy), więc w /en/ i /de/ doradca bierze stąd nazwy przetłumaczone przy budowie wersji (dane strony).
// Klucz jak id w katalogu doradcy: <slug mebla>--<kod koloru>. Wartość: [nazwa, kolor, wymiary].
import type { APIRoute } from 'astro';
import { dims, products } from '../../lib/site';

export const GET: APIRoute = () =>
  new Response(
    JSON.stringify(Object.fromEntries(products.flatMap(p => p.variants.map(v => [`${p.slug}--${v.code}`, [p.name, v.colorLabel, dims(p)]])))),
    { headers: { 'Content-Type': 'application/json; charset=utf-8' } },
  );
