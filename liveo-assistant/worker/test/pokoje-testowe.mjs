// Pokoje do testów doradcy i do przykładu przed/po: zdjęcie pokoju bez nowych mebli z modelu obrazów (sam opis, bez
// referencji). Ręcznie w CI (.github/workflows/wizualizacje-test.yml, pole „pokoje_testowe”); obrazy w pełnym rozmiarze
// w logu (linie @@IMG, JPEG), wybrany trafia do test/fixtures/ i do przypadku w visual-cases.json.
//   node test/pokoje-testowe.mjs <katalog wyjściowy> [id po przecinku]
// MODELE: modele po przecinku (puste = Seedream 5.5).

import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const [out = 'wyniki-pokoje', only = ''] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const KEY = process.env.OPENROUTER_API_KEY || '';
if (!KEY) { console.error('Brak OPENROUTER_API_KEY'); process.exit(2); }
const models = (process.env.MODELE || 'bytedance-seed/seedream-5-5').split(',').map(s => s.trim()).filter(Boolean);

const BASE = 'Real photograph of a living room in a Polish apartment, as taken by a customer with a good phone camera: natural, not staged, photorealistic, no CGI look, no people, no text.'
  + ' Camera at eye level (about 140 cm), vertical lines vertical, 26 mm lens look, no fisheye.'
  + ' The long wall facing the camera is completely empty: no TV, no cabinets, no shelves, no pictures, with free floor along it for new furniture.';
const CASES = [
  {
    id: 'salon-narozny-slonce', aspect: '3:2',
    prompt: `${BASE} Shot from a corner of the room, three-quarter view showing two walls meeting. Warm late-afternoon sunlight comes through a large window on the left and draws soft long shadows across a light oak floor. Warm white walls, a light grey fabric sofa with a knitted throw at the right edge of the frame, a cream wool rug, a tall green plant in a ceramic pot, a slim floor lamp.`,
  },
  {
    id: 'salon-narozny-zlota', aspect: '3:2',
    prompt: `${BASE} Shot diagonally across the room from the doorway, two walls visible. Golden hour: warm low sun through sheer linen curtains on a balcony door on the right, soft glow on the walls and on a natural oak herringbone floor. Greige walls, a beige boucle armchair in the foreground left, a round jute rug, olive tree in a terracotta pot.`,
  },
  {
    id: 'salon-skos-poranek', aspect: '3:2',
    prompt: `${BASE} Shot at an angle from the side of the room, the main wall running diagonally away from the camera. Bright soft morning daylight from two tall windows, gentle shadows, light oak planks, white walls with a subtle warm tone, a light grey corner sofa partly in the foreground right, a wool rug, green plants on the window sill.`,
  },
];
const ids = only.split(',').map(s => s.trim()).filter(Boolean);
const cases = CASES.filter(c => !ids.length || ids.includes(c.id));

async function toLog(id, buf) {
  const parts = buf.toString('base64').match(/.{1,60000}/g);
  parts.forEach((p, i) => console.log(`@@IMG ${id} ${i + 1}/${parts.length} ${p}`));
}

await Promise.all(cases.flatMap(c => models.map(async model => {
  const id = models.length > 1 ? `${c.id}--${model.split('/').pop()}` : c.id;
  const body = { model, prompt: c.prompt, aspect_ratio: c.aspect };
  if (model.startsWith('openai/')) Object.assign(body, { quality: 'high', output_format: 'jpeg' });
  const started = Date.now();
  const r = await fetch('https://openrouter.ai/api/v1/images', {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'X-Title': 'Liveo - pokoje testowe' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(300_000),
  });
  const d = await r.json().catch(() => ({}));
  const b64 = d?.data?.[0]?.b64_json;
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  if (!r.ok || !b64) { console.log(`\n=== ${id}\nHTTP ${r.status} · ${seconds} s · ${String(d?.error?.message || '').slice(0, 300)}`); return; }
  const img = await sharp(Buffer.from(b64, 'base64')).jpeg({ quality: 92 }).toBuffer();
  const m = await sharp(img).metadata();
  writeFileSync(`${out}/${id}.jpg`, img);
  console.log(`\n=== ${id}\nHTTP 200 · ${seconds} s · ${model} · ${m.width}x${m.height} · ${Math.round(img.length / 1024)} KB${d?.usage?.cost != null ? ` · koszt ${d.usage.cost}` : ''}`);
  await toLog(id, img);
})));
