// Generator aranżacji – wewnętrzne narzędzie marketingu (skaluj.ai/liveomeble/generator/): nowa, stylizowana scena wnętrza
// z wybranymi meblami Liveo do postów na Facebooka i Instagrama. W odróżnieniu od /wizualizacja nie ma zdjęcia klienta:
// model obrazów tworzy pokój od zera z opisu (pokój, styl, światło) i packshotów mebli na białym tle.
//
// POST /generator { key, items: [{ image, name, type?, dims?, color? }] (1–10 mebli, data URL JPEG/PNG/WEBP),
//                   room, style, light, aspect, quality, note? }
//           →  { image (data URL), model, ms }   albo   { error, detail? }
// POST /generator/klucz { key } →  { ok: true }   albo   401 { error: 'unauthorized' } (strona sprawdza klucz przed pracą)
//
// Dostęp tylko z kluczem: w repo jest wyłącznie jego SHA-256 (GENERATOR_SHA256). Klucz idzie w treści zapytania (bez
// własnego nagłówka, więc CORS bez zmian) i nie trafia ani do OpenRouter, ani do logów. W logach tylko model, status, czas,
// koszt, liczba mebli i jakość: bez obrazów, promptów z tekstem użytkownika i klucza.
import { finishEn } from './finish.js';

const IMAGES_URL = 'https://openrouter.ai/api/v1/images';
// Model: Seedream 5.5 (wierny detalom packshotów, obraz 2K), zapasowo GPT Image 2.6 Sunburst; zmiana: GENERATOR_MODEL
// (lista po przecinku, kolejność prób), na końcu zawsze IMAGE_FALLBACK.
// Limity na IP liczone w pamięci jednej instancji („best effort”); twardy limit kosztów to limit wydatków na kluczu OpenRouter.
const GEN = {
  model: 'bytedance-seed/seedream-5-5,openai/gpt-image-2.6-sunburst', fallback: 'openai/gpt-image-2.6-sunburst', quality: 'high', maxItems: 10,
  bodyBytes: 12_000_000, keyBodyBytes: 4000, imageBytes: 3_000_000, keyChars: 256,
  // strona czeka 240 s (TIMEOUT_MS w src/scripts/generator.ts): wszystkie próby razem krócej, a nowa nie rusza, gdy na obraz
  // zostało za mało czasu (przerwana też jest liczona)
  timeoutMs: 110_000, totalMs: 230_000, minMs: 60_000,
  limit: 40, windowMs: 60 * 60_000, keyLimit: 20, keyWindowMs: 10 * 60_000,
};
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;

// ---------------------------------------------------------------------------
// Opisy scen do promptu (po angielsku). Klucze pokoi i typów jak w katalogu (widget/recommender.js).

const ROOMS = {
  salon: 'living room', sypialnia: 'bedroom', jadalnia: 'dining room', przedpokoj: 'hallway (entryway)',
  biuro: 'home office', mlodziezowy: "teenager's room", kuchnia: 'kitchen with a dining area',
};
// Styl: [wygląd wnętrza, sofa, stolik kawowy]; sofa i stolik tylko w salonie. Japandi jak na wizualizacjach,
// które klient lubi (dzienne światło daje preset „dzien”).
const STYLES = {
  japandi: ['warm japandi style: light oak and natural wood, beige and greige palette, wooden ceiling beams, herringbone oak floor, rattan drum pendant lamp, floor lamp, grey wool rug, ceramic vases with dried branches', 'a linen sofa', 'a glass coffee table with a thin black frame'],
  skandynawski: ['Scandinavian style: white walls, light ash and birch wood, pale wide-plank floor, white and soft grey textiles, wool throws, simple pendant lamps, green plants', 'a light grey fabric sofa', 'a round light-wood coffee table'],
  nowoczesny: ['modern contemporary style: smooth warm-grey walls, large-format stone-look floor, clean lines, matte black details, linear pendant and hidden LED lighting, abstract art', 'a low modular grey sofa', 'a low coffee table with a stone top'],
  loft: ['industrial loft style: exposed red-brick wall, polished concrete floor, black steel-framed windows, exposed ducts, Edison bulb pendants, leather and dark wood', 'a cognac leather sofa', 'a reclaimed-wood coffee table on black metal legs'],
  klasyczny: ['elegant classic style: light walls with decorative wall mouldings, oak parquet, crystal chandelier, long linen curtains, framed paintings, porcelain vases', 'a tufted fabric sofa', 'a classic wooden coffee table'],
  glamour: ['glamour style: velvet upholstery, brass and gold accents, marble surfaces, mirrored details, crystal chandelier, cream walls with jewel-tone accents', 'an emerald velvet sofa', 'a marble coffee table with a gold base'],
  boho: ['boho style: terracotta, cream and rust palette, rattan, jute and macrame, many plants, layered patterned rugs, woven pendant lamps, linen cushions', 'a cream sofa with patterned cushions', 'a low rattan coffee table'],
  minimalistyczny: ['minimalist style: calm white and warm-grey surfaces, a few carefully chosen objects, plenty of empty space, hidden lighting, light oak floor', 'a simple low off-white sofa', 'a simple low coffee table'],
};
// Wieczorem świecą tylko taśmy LED, które mebel albo pokój już mają (model nie może ich dorabiać meblom).
const LIGHTS = {
  dzien: 'soft natural daylight from a large window, gentle soft shadows',
  zlota: 'warm golden-hour sunlight through the window, long soft shadows across the floor and walls',
  wieczor: 'cosy evening, warm lamps on, soft realistic shadows, dark windows, no glow under furniture',
};
// Kadr pod format posta: 4:5 i 3:4 pionowo do feedu, 9:16 relacje i rolki, 16:9 i 4:3 poziomo, 1:1 kwadrat.
const FRAMES = {
  '4:5': 'vertical 4:5 feed post, the products large in the lower two thirds, some wall above',
  '1:1': 'square 1:1 post, balanced composition around the hero piece',
  '9:16': 'tall 9:16 story, furniture in the middle band, nothing important near the top or bottom edge',
  '16:9': 'wide 16:9, a wider view of the room with the pieces spread across the frame',
  '4:3': 'landscape 4:3, the whole arrangement comfortably in the frame',
  '3:4': 'vertical 3:4, the products large in the lower two thirds, some wall above',
};
const QUALITIES = ['medium', 'high'];
const TYPES = {
  rtv: 'low TV cabinet', komoda: 'sideboard / chest of drawers', witryna: 'glass display cabinet', kredens: 'tall sideboard',
  regal: 'bookcase', szafka: 'cabinet', polka: 'wall shelf', lawa: 'coffee table', stol: 'dining table', lozko: 'bed',
  szafka_nocna: 'bedside table', szafa: 'wardrobe', toaletka: 'dressing table', lustro: 'wall mirror', biurko: 'desk',
  szafka_na_buty: 'shoe cabinet', wieszak: 'coat rack', kuchnia: 'kitchen unit set',
};
// Wymiary z katalogu („szer. 162,4 × wys. 50,6 × gł. 39,6 cm”) jak w FAST_PROMPT: W × H × D z kropką dziesiętną.
const DIMS = [[/szer\./gi, 'W'], [/wys\./gi, 'H'], [/gł\./gi, 'D'], [/dł\./gi, 'L'], [/(\d),(\d)/g, '$1.$2']];

/** Meble uzupełniające scenę, których nie ma wśród produktów (bez szafek: nic nie może udawać dodatkowego mebla Liveo). */
function extras(room, style, has) {
  const dining = has.stol ? 'chairs at the dining table' : 'a dining table with chairs';
  return {
    salon: [STYLES[style][1], !has.lawa && STYLES[style][2]],
    sypialnia: [!has.lozko && `a bed with linen bedding${has.szafka_nocna ? '' : ' and rattan side tables'}`],
    jadalnia: [dining],
    kuchnia: [dining, !has.kuchnia && 'plain built-in kitchen units in the background'],
    biuro: [!has.biurko && 'a simple desk', 'an office chair'],
    mlodziezowy: [!has.lozko && 'a single bed with bedding', !has.biurko && 'a simple desk', 'a desk chair'],
    przedpokoj: [],
  }[room].filter(Boolean);
}

/** Linia produktu: obraz N = mebel N; szafka czy witryna „wisząca” wisi na ścianie. */
function itemLine(it, i) {
  const base = TYPES[it.type] || '';
  const kind = /wisz[aą]c/i.test(it.name) && !/wall/.test(base) ? `wall-mounted ${base || 'piece'}` : base;
  const dims = it.dims && DIMS.reduce((s, [re, to]) => s.replace(re, to), it.dims);
  return `- Image ${i + 1}${i ? '' : ' (hero piece)'}: "${it.name}"${kind ? `, ${kind}` : ''}${dims ? `, real size ${dims}` : ''}${it.color ? `, colour ${finishEn(it.color)}` : ''}`;
}

// Stoły i ławy stoją wolno w pokoju, a packshoty mają pod kątem (widok 3/4): bez osobnej reguły model wkleja stół pod
// kątem zdjęcia, skośnie do ścian (sypialnia MILTON ze stołem ST10, 19.12). Szafki prostuje ściana, przy której stoją.
const FREE_TABLES = new Set(['lawa', 'stol']);

/** Reguła prostych stołów: z numerami zdjęć stołów spośród produktów; bez niej, gdy w scenie nie ma żadnego stołu. */
function tablesRule(items, add) {
  const ids = items.flatMap((it, i) => (FREE_TABLES.has(it.type) ? [`Image ${i + 1}`] : []));
  if (!ids.length && !add.some(a => /table/.test(a))) return '';
  return `\n- Tables${ids.length ? ` (${ids.join(', ')})` : ''} stand free and straight: edges parallel or at right angles to the walls, along the floorboards and the rug, all legs on the floor, never at the packshot angle.`;
}

/** Prompt sceny dla modelu obrazów (po angielsku): pokój, styl, światło i kadr z presetów, meble wierne packshotom. */
export function generatorPrompt(input) {
  const { items, room, style, light, aspect, note } = input;
  const add = extras(room, style, Object.fromEntries(items.map(it => [it.type, true])));
  return `Photorealistic interior photo for a furniture brand's Instagram post, catalogue quality, real materials, no CGI look.
Scene: a ${ROOMS[room]}, ${STYLES[style][0]}. Light: ${LIGHTS[light]}. Frame: ${FRAMES[aspect]}.

Reference images: packshots on white, one product each, often shot at an angle; take only the product's design, not that camera angle, white background or studio light:
${items.map(itemLine).join('\n')}

Product rules:
- Every piece looks exactly like its reference: same shape and proportions, the same number and layout of doors, drawers, shelves and glass panels, the same handles or grooves, legs, materials and colours, LED only where the reference has it; matte stays matte, with wood grain, never plastic-looking; a pale top in a packshot is glare, not white. Never redesign, recolour, mirror, merge, widen, duplicate or omit a piece; each appears exactly once.
- True scale from the real sizes, relative to each other, to doors (about 200 cm high) and seats (45 cm).
- All pieces are square to the walls in the scene's own perspective, never turned at an angle. They stand on the floor, backs flat against a wall, with soft contact shadows (a bed headboard to the wall); shelves, mirrors and wall-mounted pieces hang on the wall. Nothing floats or overlaps.${tablesRule(items, add)}
- Every piece is fully visible and in focus, its front unobstructed. Spread pieces with gaps, not lined up side by side: the hero piece e.g. centred on the main wall, others on the side walls or near its ends.

Styling: tasteful decor in this style (plants, books, vases, lamps, rug, textiles, art without text), never hiding product fronts. ${add.length ? `Complementary furniture not in the references, only what fits the room: ${add.join(', ')}, unlike the products' materials.` : 'Add no other furniture.'} Nothing else may look like an extra storage cabinet or shelving unit.
Camera: eye level (120–150 cm), facing the main wall in one-point perspective, vertical lines vertical, 24–35 mm lens look, no fisheye or extreme wide angle.
No text, letters, logos, watermarks, price tags, people or animals.${note ? `\nAdditional wishes (only where they do not conflict with the rules above): ${note}` : ''}`;
}

// ---------------------------------------------------------------------------
// Wejście

// Tekst do promptu: bez znaków sterujących, cudzysłowów, backticków i < >, białe znaki zwinięte (jak w readVisual).
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f"`<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const pick = (v, keys, fallback) => (keys.includes(v) ? v : fallback);

/** Sprawdza i normalizuje wejście generatora (bez klucza); rzuca Error z krótkim opisem po polsku. */
export function readGenerator(body, env = {}) {
  if (!body || typeof body !== 'object') throw new Error('niepoprawny JSON');
  const list = Array.isArray(body.items) ? body.items : [];
  if (!list.length || list.length > GEN.maxItems) throw new Error(`od 1 do ${GEN.maxItems} mebli`);
  const items = list.map((it, i) => {
    const name = text(it?.name, 120);
    if (!name) throw new Error(`mebel ${i + 1}: brak nazwy`);
    const v = it.image;
    if (typeof v !== 'string' || !DATA_URL.test(v)) throw new Error(`mebel ${i + 1}: zdjęcie musi być w formacie JPG, PNG albo WEBP`);
    if (Math.floor((v.length - v.indexOf(',') - 1) * 3 / 4) > GEN.imageBytes) throw new Error(`mebel ${i + 1}: za duże zdjęcie (do 3 MB)`);
    const out = { image: v, name };
    if (Object.hasOwn(TYPES, it.type)) out.type = it.type; // nieznany typ pomijamy
    const dims = text(it.dims, 80), color = text(it.color, 60);
    if (dims) out.dims = dims;
    if (color) out.color = color;
    return out;
  });
  return {
    items,
    room: pick(body.room, Object.keys(ROOMS), 'salon'),
    style: pick(body.style, Object.keys(STYLES), 'japandi'),
    light: pick(body.light, Object.keys(LIGHTS), 'dzien'),
    aspect: pick(body.aspect, Object.keys(FRAMES), '4:5'),
    quality: pick(body.quality, QUALITIES, pick(env.GENERATOR_QUALITY, ['low', ...QUALITIES], GEN.quality)),
    note: text(body.note, 300),
  };
}

/** Kolejność prób: GENERATOR_MODEL (lista po przecinku; bez niej model wizualizacji), na końcu zapasowy IMAGE_FALLBACK. */
export function generatorModels(env = {}) {
  const list = v => String(v || '').split(',').map(m => m.trim()).filter(Boolean);
  return [...new Set([...list(env.GENERATOR_MODEL || env.IMAGE_MODEL || GEN.model), ...list(env.IMAGE_FALLBACK || GEN.fallback)])];
}

/** Ciało zapytania do OpenRouter /images; parametry zależne od dostawcy jak w visBody (zbędne pole kończy się błędem 400). */
export function generatorBody(model, input) {
  const body = {
    model,
    prompt: generatorPrompt(input),
    input_references: input.items.map(it => ({ type: 'image_url', image_url: { url: it.image } })),
    aspect_ratio: input.aspect,
  };
  if (model.startsWith('openai/')) Object.assign(body, { quality: input.quality, output_format: 'jpeg' });
  if (model.startsWith('google/')) body.resolution = '1K';
  if (model.startsWith('black-forest-labs/')) Object.assign(body, { resolution: '1K', output_format: 'jpeg', quality: 'low' });
  return body;
}

export async function sha256hex(value) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return [...hash].map(b => b.toString(16).padStart(2, '0')).join('');
}

const keyOk = async (key, env) => typeof key === 'string' && key.length > 0 && key.length <= GEN.keyChars
  && await sha256hex(key) === String(env.GENERATOR_SHA256).trim().toLowerCase();

/** Treść JSON do `max` bajtów. Przeglądarka podaje Content-Length (dłuższej treści HTTP nie przepuści), więc czytamy naraz;
 *  bez tego nagłówka liczymy w trakcie czytania, inaczej całość trafiłaby do pamięci (128 MB) przed sprawdzeniem. */
export async function readJson(req, max) {
  const declared = Number(req.headers.get('Content-Length') || 0);
  if (declared > max) throw new Error('za duże zapytanie');
  let source = req;
  if (!declared) {
    const parts = [];
    let size = 0;
    for await (const part of req.body ?? []) {
      if ((size += part.byteLength) > max) throw new Error('za duże zapytanie');
      parts.push(part);
    }
    source = new Blob(parts);
  }
  const raw = await source.text();
  try { return JSON.parse(raw); } catch { throw new Error('niepoprawny JSON'); }
}

/** Brak środków w OpenRouter: 402 albo 403 z wyczerpanym limitem klucza, konta lub zespołu (metadata.limit_source); inny model nic tu nie zmieni. */
export const noCredits = (status, error) => status === 402 || (status === 403 && Boolean(error?.metadata?.limit_source));

// ---------------------------------------------------------------------------
// Limity na IP

/** Klucz limitu: IPv4 w całości, z IPv6 sama sieć /64 (jedno łącze ma ich 2^64, więc każdy adres dostawałby nowy limit). */
export function ipKey(ip) {
  if (!ip.includes(':')) return ip;
  const [a, b] = ip.split('::'), left = a ? a.split(':') : [], right = b ? b.split(':') : [];
  const gap = b === undefined ? [] : Array(Math.max(0, 8 - left.length - right.length)).fill('0');
  return [...left, ...gap, ...right].slice(0, 4).join(':');
}

export function limiter(limit, windowMs) {
  const hits = new Map();
  const recent = key => (hits.get(key) || []).filter(t => Date.now() - t < windowMs);
  return {
    full: ip => recent(ipKey(ip)).length >= limit,
    take(ip) {
      const key = ipKey(ip), list = recent(key);
      if (list.length >= limit) { hits.set(key, list); return false; }
      list.push(Date.now());
      hits.set(key, list);
      if (hits.size > 5000) hits.delete(hits.keys().next().value); // nie rośnij bez końca
      return true;
    },
    giveBack: ip => { hits.get(ipKey(ip))?.pop(); },
  };
}
// Obrazy: 40 na godzinę. Próby klucza: 20 na 10 minut – każde zapytanie do /generator/klucz i każdy zły klucz
// w /generator; po wyczerpaniu oba adresy odpowiadają 429 bez sprawdzania klucza, więc zgadywanie nic nie da.
const genHits = limiter(GEN.limit, GEN.windowMs);
const keyHits = limiter(GEN.keyLimit, GEN.keyWindowMs);
const limited = cors => json({ error: 'rate_limited' }, 429, { ...cors.headers, 'Retry-After': '600' });

// ---------------------------------------------------------------------------
// Endpointy

/** POST /generator/klucz { key } → { ok: true } albo 401; strona sprawdza klucz, zanim marketing zacznie pracę. */
export async function keyEndpoint(req, env, cors) {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors.headers);
  if (!cors.allowed) return json({ error: 'origin_not_allowed' }, 403, cors.headers);
  if (!env.OPENROUTER_API_KEY || !env.GENERATOR_SHA256) return json({ error: 'not_configured' }, 503, cors.headers);
  if (!keyHits.take(req.headers.get('CF-Connecting-IP') || 'local')) return limited(cors);
  let body;
  try { body = await readJson(req, GEN.keyBodyBytes); } catch (err) { return json({ error: 'bad_request', message: err.message }, 400, cors.headers); }
  return await keyOk(body?.key, env) ? json({ ok: true }, 200, cors.headers) : json({ error: 'unauthorized' }, 401, cors.headers);
}

/** POST /generator: scena z meblami z packshotów; modele po kolei, następny tylko gdy poprzedni zawiedzie. */
export async function generatorEndpoint(req, env, cors) {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors.headers);
  if (!cors.allowed) return json({ error: 'origin_not_allowed' }, 403, cors.headers);
  if (!env.OPENROUTER_API_KEY || !env.GENERATOR_SHA256) return json({ error: 'not_configured' }, 503, cors.headers);
  const ip = req.headers.get('CF-Connecting-IP') || 'local', end = Date.now() + GEN.totalMs;
  let body;
  try { body = await readJson(req, GEN.bodyBytes); } catch (err) { return json({ error: 'bad_request', message: err.message }, 400, cors.headers); }
  if (keyHits.full(ip)) return limited(cors);
  if (!await keyOk(body?.key, env)) {
    keyHits.take(ip);
    return json({ error: 'unauthorized' }, 401, cors.headers);
  }
  if (!genHits.take(ip)) return limited(cors);
  let input;
  try { input = readGenerator(body, env); } catch (err) { return json({ error: 'bad_request', message: err.message }, 400, cors.headers); }

  let last = { error: 'unavailable', status: 503, detail: '' };
  for (const model of generatorModels(env)) {
    const left = end - Date.now();
    if (left < GEN.minMs) break;
    const r = await attempt(model, input, env, Math.min(GEN.timeoutMs, left));
    if (r.image) return json({ image: r.image, model, ms: r.ms }, 200, cors.headers);
    if (r.fail.error === 'no_credits') return json({ error: 'no_credits' }, 503, cors.headers);
    last = r.fail;
  }
  return json({ error: last.error, detail: last.detail }, last.status, cors.headers);
}

/** Jedna próba modelu: { image, ms } albo { fail: { error, status, detail } }; jedna linia logu na próbę. */
async function attempt(model, input, env, timeoutMs) {
  const started = Date.now();
  const log = (event, status, extra) => console[event === 'generator' ? 'log' : 'error'](JSON.stringify({ event, model, status, ms: Date.now() - started, items: input.items.length, quality: input.quality, ...extra }));
  try {
    const res = await fetch(IMAGES_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': env.SITE_URL || 'https://liveomeble.pl',
        'X-Title': 'Liveo Generator aranzacji',
      },
      body: JSON.stringify(generatorBody(model, input)),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      const data = await res.json();
      const img = data?.data?.[0];
      if (img?.b64_json) {
        log('generator', res.status, { cost: data?.usage?.cost ?? null });
        return { image: `data:${img.media_type || 'image/jpeg'};base64,${img.b64_json}`, ms: Date.now() - started };
      }
      log('generator_failed', res.status, { detail: 'pusta odpowiedź modelu' });
      return { fail: { error: 'unavailable', status: 503, detail: 'pusta odpowiedź modelu' } };
    }
    // powód odrzucenia (bez obrazów): parametr, format albo moderacja treści
    const error = (await res.json().catch(() => null))?.error;
    const detail = String(error?.message || '').replace(/data:[^\s"]+/g, '[obraz]').slice(0, 300);
    log('generator_failed', res.status, { detail });
    if (noCredits(res.status, error)) return { fail: { error: 'no_credits', status: 503, detail: '' } };
    return { fail: res.status === 400 || res.status === 422 ? { error: 'rejected', status: 422, detail } : { error: 'unavailable', status: 503, detail } };
  } catch (err) {
    log('generator_failed', undefined, { detail: String(err?.name || 'error') });
    return { fail: { error: 'unavailable', status: 503, detail: err?.name === 'TimeoutError' ? `przekroczony czas (${Math.round(timeoutMs / 1000)} s)` : 'brak odpowiedzi modelu' } };
  }
}

function json(data, status, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}
