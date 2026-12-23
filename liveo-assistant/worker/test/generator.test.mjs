import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from '../worker.js';
import { readGenerator, generatorPrompt, generatorBody, generatorModels, sha256hex } from '../generator.js';

// Własny klucz testowy (prawdziwy jest poza repo, w wrangler.toml tylko jego SHA-256); hash liczymy tutaj.
const KEY = 'klucz-testowy-generatora-5d21';
const ENV = { OPENROUTER_API_KEY: 'test', ALLOWED_ORIGINS: 'https://liveomeble.pl,https://skaluj.ai', GENERATOR_SHA256: createHash('sha256').update(KEY).digest('hex') };
const ORIGIN = 'https://skaluj.ai';
const IMG = n => `data:image/jpeg;base64,${String.fromCharCode(65 + n).repeat(400)}`; // inny obraz dla każdego mebla
const ITEM = { image: IMG(0), name: 'Szafka RTV DANTE DT01', type: 'rtv', dims: 'szer. 162,4 × wys. 50,6 × gł. 39,6 cm', color: 'Dąb artisan / czarny' };
const BODY = { key: KEY, items: [ITEM] };

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

// Każde zapytanie z nowego IP (limity liczą się na IP), chyba że test poda własne.
const call = (body, { path = '/generator', origin = ORIGIN, ip = String(Math.random()), method = 'POST', raw, headers = {} } = {}, env = ENV) => worker.fetch(new Request(`https://w.test${path}`, {
  method,
  headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': ip, ...headers },
  ...(method === 'GET' ? {} : { body: raw ?? JSON.stringify(body) }),
}), env, {});
function mockOpenRouter(handler) {
  const calls = [];
  globalThis.fetch = async (url, init) => { const body = JSON.parse(init.body); calls.push({ url, body, headers: init.headers, signal: init.signal }); return handler(body, calls.length); };
  return calls;
}
const image = (b64 = 'QUJD') => new Response(JSON.stringify({ data: [{ b64_json: b64, media_type: 'image/jpeg' }], usage: { cost: 0.21 } }), { status: 200 });
const failure = (status, message = '') => new Response(JSON.stringify({ error: { message } }), { status });

test('generator: GET → 405, obca domena → 403 (oba adresy), preflight OPTIONS; bez wywołania OpenRouter', async () => {
  const calls = mockOpenRouter(() => image());
  for (const path of ['/generator', '/generator/klucz']) {
    assert.equal((await call(null, { path, method: 'GET' })).status, 405, path);
    const res = await call({ ...BODY }, { path, origin: 'https://obca.pl' });
    assert.equal(res.status, 403, path);
    assert.equal((await res.json()).error, 'origin_not_allowed');
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
    const pre = await worker.fetch(new Request(`https://w.test${path}`, { method: 'OPTIONS', headers: { Origin: ORIGIN } }), ENV, {});
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  }
  assert.equal(calls.length, 0);
});

test('generator: bez GENERATOR_SHA256 albo klucza OpenRouter → 503 not_configured (oba adresy)', async () => {
  const calls = mockOpenRouter(() => image());
  const { GENERATOR_SHA256, ...noHash } = ENV;
  for (const env of [noHash, { ...ENV, GENERATOR_SHA256: '' }, { ...ENV, OPENROUTER_API_KEY: '' }]) {
    for (const path of ['/generator', '/generator/klucz']) {
      const res = await call(BODY, { path }, env);
      assert.equal(res.status, 503, path);
      assert.deepEqual(await res.json(), { error: 'not_configured' });
    }
  }
  assert.equal(calls.length, 0);
});

test('generator: zły albo brakujący klucz → 401 przed walidacją; bez wywołania OpenRouter', async () => {
  const calls = mockOpenRouter(() => image());
  for (const body of [{ ...BODY, key: 'zly-klucz' }, { items: [ITEM] }, { ...BODY, key: '' }, { ...BODY, key: 12345 }, { ...BODY, key: KEY.toUpperCase() }, null]) {
    const res = await call(body);
    assert.equal(res.status, 401, JSON.stringify(body?.key));
    assert.deepEqual(await res.json(), { error: 'unauthorized' });
  }
  assert.equal((await call({ key: 'zly', items: [] })).status, 401, 'zły klucz z pustą listą mebli to 401, nie 400');
  assert.equal(calls.length, 0);
});

test('/generator/klucz: dobry klucz → { ok: true }, zły i brakujący → 401, zły JSON → 400', async () => {
  const calls = mockOpenRouter(() => image());
  const res = await call({ key: KEY }, { path: '/generator/klucz' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  for (const body of [{ key: 'zly' }, {}, { key: ['x'] }]) {
    const bad = await call(body, { path: '/generator/klucz' });
    assert.equal(bad.status, 401);
    assert.deepEqual(await bad.json(), { error: 'unauthorized' });
  }
  assert.equal((await call(null, { path: '/generator/klucz', raw: '{"key":' })).status, 400);
  assert.equal(calls.length, 0);
});

test('generator: walidacja → 400 z komunikatem (0 i 11 mebli, złe zdjęcie, brak nazwy, za duże zdjęcie i zapytanie)', async () => {
  const calls = mockOpenRouter(() => image());
  const cases = [
    [{ ...BODY, items: [] }, /^od 1 do 10 mebli$/],
    [{ key: KEY }, /^od 1 do 10 mebli$/],
    [{ ...BODY, items: Array.from({ length: 11 }, (_, i) => ({ ...ITEM, image: IMG(i) })) }, /^od 1 do 10 mebli$/],
    [{ ...BODY, items: [{ ...ITEM, image: 'https://liveomeble.pl/katalog/a.jpg' }] }, /^mebel 1: zdjęcie musi być w formacie JPG, PNG albo WEBP$/],
    [{ ...BODY, items: [ITEM, { ...ITEM, image: 'data:image/svg+xml;base64,AAAA' }] }, /^mebel 2: zdjęcie musi być/],
    [{ ...BODY, items: [{ ...ITEM, name: '  ' }] }, /^mebel 1: brak nazwy$/],
    [{ ...BODY, items: [ITEM, { image: IMG(1) }] }, /^mebel 2: brak nazwy$/],
    [{ ...BODY, items: [{ ...ITEM, image: `data:image/jpeg;base64,${'A'.repeat(4_100_000)}` }] }, /^mebel 1: za duże zdjęcie/],
  ];
  for (const [body, message] of cases) {
    const res = await call(body);
    const data = await res.json();
    assert.equal(res.status, 400, String(message));
    assert.equal(data.error, 'bad_request');
    assert.match(data.message, message);
  }
  // rozmiar i JSON sprawdzane przed kluczem
  let res = await call(null, { raw: '{"key":' });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).message, 'niepoprawny JSON');
  res = await call(null, { raw: JSON.stringify({ items: [{ ...ITEM, image: `data:image/jpeg;base64,${'A'.repeat(12_000_000)}` }] }) });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).message, 'za duże zapytanie');
  res = await call(BODY, { headers: { 'Content-Length': '12000001' } });
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});

test('readGenerator: domyślnie salon, japandi, dzień, 4:5, jakość high; nieznane wartości i typy pomijane', () => {
  const input = readGenerator({ items: [ITEM] }, {});
  assert.deepEqual(input, { items: [ITEM], room: 'salon', style: 'japandi', light: 'dzien', aspect: '4:5', quality: 'high', note: '' });
  assert.ok(!('key' in readGenerator(BODY, {})), 'klucz nie wychodzi poza sprawdzenie');
  const odd = readGenerator({ items: [{ ...ITEM, type: 'kanapa', dims: 7, color: '' }], room: 'lazienka', style: 'barok', light: 'noc', aspect: '2:1', quality: 'ultra' }, {});
  assert.deepEqual(odd, { items: [{ image: ITEM.image, name: ITEM.name }], room: 'salon', style: 'japandi', light: 'dzien', aspect: '4:5', quality: 'high', note: '' });
  // GENERATOR_QUALITY z wrangler.toml to domyślna jakość; zapytanie może wybrać medium albo high
  assert.equal(readGenerator({ items: [ITEM] }, { GENERATOR_QUALITY: 'medium' }).quality, 'medium');
  assert.equal(readGenerator({ items: [ITEM], quality: 'high' }, { GENERATOR_QUALITY: 'medium' }).quality, 'high');
  assert.equal(readGenerator({ items: [ITEM], quality: 'low' }, {}).quality, 'high');
  const all = readGenerator({ items: [{ ...ITEM, type: 'szafka_na_buty' }], room: 'przedpokoj', style: 'glamour', light: 'zlota', aspect: '16:9', quality: 'medium' }, {});
  assert.deepEqual([all.items[0].type, all.room, all.style, all.light, all.aspect, all.quality], ['szafka_na_buty', 'przedpokoj', 'glamour', 'zlota', '16:9', 'medium']);
});

test('generator: dokładne ciało zapytania do OpenRouter (domyślne 4:5, high, japandi, salon), klucz nie wychodzi z Workera', async () => {
  const calls = mockOpenRouter(() => image());
  const items = [ITEM, { image: IMG(1), name: 'Witryna DANTE DT06', type: 'witryna', dims: 'szer. 54 × wys. 193,6 × gł. 39,6 cm' }, { image: IMG(2), name: 'Ława DANTE DT09', type: 'lawa' }];
  const res = await call({ key: KEY, items });
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(data).sort(), ['image', 'model', 'ms']);
  assert.equal(data.image, 'data:image/jpeg;base64,QUJD');
  assert.equal(data.model, 'bytedance-seed/seedream-5-5');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.equal(calls.length, 1);
  const { url, body, headers, signal } = calls[0];
  assert.equal(url, 'https://openrouter.ai/api/v1/images');
  assert.deepEqual(headers, { Authorization: 'Bearer test', 'Content-Type': 'application/json', 'HTTP-Referer': 'https://liveomeble.pl', 'X-Title': 'Liveo Generator aranzacji' });
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual(Object.keys(body).sort(), ['aspect_ratio', 'input_references', 'model', 'prompt'], 'Seedream: bez parametrów OpenAI (zbędne pole kończy się błędem 400)');
  assert.equal(body.model, 'bytedance-seed/seedream-5-5');
  assert.equal(body.aspect_ratio, '4:5');
  assert.deepEqual(body.input_references, items.map(it => ({ type: 'image_url', image_url: { url: it.image } })));
  for (const part of ['Scene: a living room, warm japandi style: light oak and natural wood, beige and greige palette', 'rattan drum pendant lamp', 'floor lamp', 'grey wool rug',
    'ceramic vases with dried branches', 'wooden ceiling beams', 'herringbone oak floor', 'Light: soft natural daylight', 'Frame: vertical 4:5 feed post']) {
    assert.ok(body.prompt.includes(part), part);
  }
  assert.ok(body.prompt.includes('only what fits the room: a linen sofa, unlike the products\' materials.'), 'ława jest wśród produktów: bez szklanego stolika');
  assert.ok(!body.prompt.includes('glass coffee table'));
  assert.ok(!JSON.stringify(calls).includes(KEY));
  assert.ok(!JSON.stringify(data).includes(KEY));

  // wszystkie opcje z zapytania
  const c2 = mockOpenRouter(() => image());
  await call({ key: KEY, items: [ITEM], room: 'sypialnia', style: 'loft', light: 'wieczor', aspect: '9:16', quality: 'medium' }, {}, { ...ENV, GENERATOR_MODEL: 'openai/gpt-image-2.6-sunburst' });
  const b2 = c2[0].body;
  assert.equal(b2.aspect_ratio, '9:16');
  assert.equal(b2.quality, 'medium');
  assert.match(b2.prompt, /Scene: a bedroom, industrial loft style/);
  assert.match(b2.prompt, /Light: cosy evening, warm lamps on, soft realistic shadows, dark windows, no glow under furniture/);
  assert.match(b2.prompt, /Frame: tall 9:16 story/);
  assert.match(b2.prompt, /only what fits the room: a bed with linen bedding and rattan side tables, unlike the products' materials\./);
});

test('generatorModels i generatorBody: kolejność modeli bez powtórzeń, parametry zależne od dostawcy', () => {
  assert.deepEqual(generatorModels({}), ['bytedance-seed/seedream-5-5', 'openai/gpt-image-2.6-sunburst']);
  assert.deepEqual(generatorModels({ IMAGE_MODEL: 'openai/gpt-image-2', IMAGE_FALLBACK: 'openai/gpt-image-2' }), ['openai/gpt-image-2']);
  assert.deepEqual(generatorModels({ GENERATOR_MODEL: 'google/gemini-3.1-flash-image', IMAGE_MODEL: 'openai/gpt-image-2.6-sunburst' }), ['google/gemini-3.1-flash-image', 'openai/gpt-image-2.6-sunburst']);
  assert.deepEqual(generatorModels({ GENERATOR_MODEL: 'bytedance-seed/seedream-5-5, openai/gpt-image-2.6-sunburst', IMAGE_FALLBACK: 'google/gemini-nano-banana-3' }), ['bytedance-seed/seedream-5-5', 'openai/gpt-image-2.6-sunburst', 'google/gemini-nano-banana-3'], 'lista po przecinku, potem zapasowy');
  const input = readGenerator({ items: [ITEM, { ...ITEM, image: IMG(1) }], aspect: '16:9', quality: 'medium' }, {});
  const openai = generatorBody('openai/gpt-image-2', input);
  assert.deepEqual([openai.quality, openai.output_format, openai.aspect_ratio, openai.input_references.length], ['medium', 'jpeg', '16:9', 2]);
  assert.deepEqual(Object.keys(generatorBody('google/gemini-3.1-flash-image', input)).sort(), ['aspect_ratio', 'input_references', 'model', 'prompt', 'resolution']);
  assert.equal(generatorBody('google/gemini-3.1-flash-image', input).resolution, '1K');
  const flux = generatorBody('black-forest-labs/flux-3-1-image', input);
  assert.deepEqual([flux.resolution, flux.output_format, flux.quality], ['1K', 'jpeg', 'low'], 'jak visBody');
  assert.deepEqual(Object.keys(generatorBody('bytedance/seedream-4.5', input)).sort(), ['aspect_ratio', 'input_references', 'model', 'prompt']);
});

test('generator: zapasowy model, gdy pierwszy zwróci 503; pusta odpowiedź też przechodzi do zapasowego', async () => {
  let calls = mockOpenRouter((body, n) => n === 1 ? failure(503, 'przeciążenie') : image('QQ=='));
  let res = await call(BODY);
  let data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.model, 'openai/gpt-image-2.6-sunburst');
  assert.equal(data.image, 'data:image/jpeg;base64,QQ==');
  assert.deepEqual(calls.map(c => c.body.model), ['bytedance-seed/seedream-5-5', 'openai/gpt-image-2.6-sunburst']);
  assert.deepEqual([calls[1].body.quality, calls[1].body.output_format], ['high', 'jpeg'], 'zapasowy Sunburst w jakości high');
  assert.equal(calls[0].body.prompt, calls[1].body.prompt);

  calls = mockOpenRouter((body, n) => n === 1 ? new Response(JSON.stringify({ data: [] }), { status: 200 }) : image());
  res = await call(BODY, {}, { ...ENV, GENERATOR_MODEL: 'openai/gpt-image-3', IMAGE_MODEL: 'openai/gpt-image-1' });
  assert.equal((await res.json()).model, 'openai/gpt-image-2.6-sunburst');
  assert.deepEqual(calls.map(c => c.body.model), ['openai/gpt-image-3', 'openai/gpt-image-2.6-sunburst']);

  // pierwszy model bez odpowiedzi, zapasowy po czasie → 503 unavailable z powodem ostatniej próby
  calls = mockOpenRouter((body, n) => { if (n === 1) throw new TypeError('fetch failed'); throw new DOMException('timeout', 'TimeoutError'); });
  res = await call(BODY);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: 'unavailable', detail: 'przekroczony czas (110 s)' });
  assert.equal(calls.length, 2);
});

test('generator: 402 i wyczerpany limit klucza (403 z limit_source) → no_credits bez próby zapasowego modelu', async () => {
  const keyLimit = () => new Response(JSON.stringify({ error: { message: 'Key limit exceeded', metadata: { limit_source: 'openrouter_key_limit' } } }), { status: 403 });
  for (const reply of [() => failure(402, 'Insufficient credits'), keyLimit]) {
    const calls = mockOpenRouter(reply);
    const res = await call(BODY);
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'no_credits' });
    assert.equal(calls.length, 1);
  }
});

test('generator: wszystkie próby mieszczą się w 230 s (strona czeka 240 s), a na końcówkę czasu nowa próba nie rusza', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const given = [], real = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', ms => { given.push(ms); return real.call(AbortSignal, ms); });
  const env = { ...ENV, IMAGE_FALLBACK: 'google/gemini-nano-banana-3' };
  let calls = mockOpenRouter(() => { t.mock.timers.tick(given.at(-1)); throw new DOMException('timeout', 'TimeoutError'); });
  assert.equal((await call(BODY, {}, env)).status, 503);
  assert.deepEqual([given.splice(0), calls.length], [[110_000, 110_000], 2]);
  // szybkie błędy: trzeci model dostaje pełny czas
  calls = mockOpenRouter((body, n) => (n < 3 ? failure(503) : image()));
  assert.equal((await (await call(BODY, {}, env)).json()).model, 'google/gemini-nano-banana-3');
  assert.deepEqual(given, [110_000, 110_000, 110_000]);
});

test('generator: 400 od OpenRouter → 422 rejected z powodem (bez data URL, do 300 znaków); zwracany ostatni błąd', async () => {
  let calls = mockOpenRouter((body, n) => failure(400, `blocked by safety system (${n}) data:image/png;base64,AAAA ${'x'.repeat(400)}`));
  let res = await call(BODY);
  let data = await res.json();
  assert.equal(res.status, 422);
  assert.equal(data.error, 'rejected');
  assert.match(data.detail, /^blocked by safety system \(2\) \[obraz\] x+$/);
  assert.equal(data.detail.length, 300);
  assert.equal(calls.length, 2);

  calls = mockOpenRouter((body, n) => n === 1 ? failure(422, 'Invalid aspect_ratio') : failure(500, 'upstream error'));
  res = await call(BODY);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: 'unavailable', detail: 'upstream error' });
});

test('generator: limit 40 obrazów na godzinę na IP → 429 z Retry-After 600 (liczony po kluczu, przed walidacją)', async () => {
  mockOpenRouter(() => image());
  const ip = 'limit-generatora';
  for (let i = 0; i < 3; i++) assert.equal((await call({ key: 'zly', items: [ITEM] }, { ip })).status, 401);
  const statuses = [];
  for (let i = 0; i < 40; i++) statuses.push((await call(BODY, { ip })).status);
  assert.deepEqual([...new Set(statuses)], [200], 'złe klucze nie zużywają limitu obrazów');
  const res = await call(BODY, { ip });
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('Retry-After'), '600');
  assert.deepEqual(await res.json(), { error: 'rate_limited' });
  assert.equal((await call({ key: KEY, items: [] }, { ip })).status, 429);
  assert.equal((await call(BODY)).status, 200, 'inny adres IP działa dalej');
});

test('klucz: 20 prób na 10 minut na IP; złe klucze w /generator liczą się do tego samego limitu', async () => {
  mockOpenRouter(() => image());
  let ip = 'zgadywanie-klucza';
  const statuses = [];
  for (let i = 0; i < 20; i++) statuses.push((await call({ key: `zly-${i}` }, { path: '/generator/klucz', ip })).status);
  assert.deepEqual([...new Set(statuses)], [401]);
  let res = await call({ key: KEY }, { path: '/generator/klucz', ip });
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('Retry-After'), '600');
  // po wyczerpaniu limitu /generator też odpowiada 429, nawet z dobrym kluczem, więc zgadywanie tam nic nie da
  assert.equal((await call(BODY, { ip })).status, 429);

  ip = 'zgadywanie-przez-generator';
  for (let i = 0; i < 20; i++) assert.equal((await call({ key: `zly-${i}`, items: [ITEM] }, { ip })).status, 401);
  assert.equal((await call({ key: 'zly-20', items: [ITEM] }, { ip })).status, 429);
  assert.equal((await call({ key: KEY }, { path: '/generator/klucz', ip })).status, 429);

  ip = 'dobry-klucz';
  for (let i = 0; i < 25; i++) assert.equal((await call(BODY, { ip })).status, 200, 'dobry klucz w /generator nie zużywa limitu prób');
});

test('prompt: nazwy, typy po angielsku, wymiary, kolory i oczyszczona notatka; obraz N = mebel N', () => {
  const input = readGenerator({
    items: [
      ITEM,
      { image: IMG(1), name: 'Witryna wisząca FORREST FR17', type: 'witryna', dims: 'szer. 120 × wys. 40 × gł. 30 cm' },
      { image: IMG(2), name: 'Półka "ARIS" <b>AS12</b>', type: 'nieznany', color: ' Dąb  evoke ' },
    ],
    note: `Dodaj  "zielone" rośliny\n i \`lampę\` <script>alert(1)</script>\u0007 ${'x'.repeat(400)}`,
  }, {});
  assert.deepEqual(input.items.map(it => it.type), ['rtv', 'witryna', undefined]);
  const p = generatorPrompt(input);
  assert.ok(p.includes('- Image 1 (hero piece): "Szafka RTV DANTE DT01", low TV cabinet, real size W 162.4 × H 50.6 × D 39.6 cm, colour artisan oak / black\n'));
  assert.ok(p.includes('- Image 2: "Witryna wisząca FORREST FR17", wall-mounted glass display cabinet, real size W 120 × H 40 × D 30 cm\n'));
  assert.ok(p.includes('- Image 3: "Półka ARIS b AS12 /b", colour evoke oak\n'));
  for (const rule of ['same number and layout of doors, drawers, shelves and glass panels', 'Never redesign, recolour, mirror, merge, widen, duplicate or omit a piece', 'doors (about 200 cm high)',
    'Nothing floats or overlaps', 'front unobstructed', 'not lined up side by side', 'merge, widen, duplicate', 'others on the side walls or near its ends', 'one-point perspective', 'LED only where the reference has it', 'never plastic-looking', 'often shot at an angle; take only the product\'s design, not that camera angle',
    'All pieces are square to the walls in the scene\'s own perspective, never turned at an angle', 'eye level (120–150 cm)', 'vertical lines vertical', '24–35 mm lens look', 'no fisheye or extreme wide angle',
    'No text, letters, logos, watermarks, price tags, people or animals', 'Nothing else may look like an extra storage cabinet']) {
    assert.ok(p.includes(rule), rule);
  }
  const [, note] = p.split('\nAdditional wishes (only where they do not conflict with the rules above): ');
  assert.ok(note.startsWith('Dodaj zielone rośliny i lampę script alert(1) /script xxx'), note.slice(0, 80));
  assert.equal(note.length, 300);
  assert.ok(!/["`<>\u0000-\u001f]/.test(note));
  assert.ok(!generatorPrompt(readGenerator({ items: [ITEM] }, {})).includes('Additional wishes'));
});

test('prompt: stoły i ławy stoją prosto, z numerami zdjęć; bez reguły, gdy w scenie nie ma stołu', () => {
  const p = (room, types) => generatorPrompt(readGenerator({ room, items: types.map((type, i) => ({ ...ITEM, image: IMG(i), type })) }, {}));
  const rule = 'stand free and straight: edges parallel or at right angles to the walls, along the floorboards and the rug, all legs on the floor, never at the packshot angle.';
  // sypialnia MILTON ze stołem ST10 (19.12): model wkleił stół pod kątem packshotu
  assert.ok(p('sypialnia', ['komoda', 'stol', 'witryna']).includes(`\n- Tables (Image 2) ${rule}\n`));
  assert.ok(p('salon', ['lawa', 'rtv', 'stol']).includes(`- Tables (Image 1, Image 3) ${rule}`));
  assert.ok(p('salon', ['rtv']).includes(`- Tables ${rule}`), 'stolik kawowy dodany do salonu też stoi prosto');
  assert.ok(p('jadalnia', ['kredens']).includes(`- Tables ${rule}`), 'stół z krzesłami dodany do jadalni też');
  for (const [room, types] of [['sypialnia', ['lozko', 'szafka_nocna']], ['przedpokoj', ['szafa']], ['biuro', ['biurko', 'regal']]]) {
    assert.ok(!p(room, types).includes('Tables'), room);
  }
});

test('prompt: meble uzupełniające pasują do pokoju i nie dublują produktów; długość do ~4500 znaków', () => {
  const p = (room, types, style = 'japandi') => generatorPrompt(readGenerator({ room, style, items: types.map((type, i) => ({ ...ITEM, image: IMG(i), type })) }, {}));
  assert.ok(p('salon', ['rtv']).includes('only what fits the room: a linen sofa, a glass coffee table with a thin black frame, unlike the products\' materials.'));
  assert.ok(p('salon', ['rtv'], 'glamour').includes('only what fits the room: an emerald velvet sofa, a marble coffee table with a gold base, unlike'));
  assert.ok(p('sypialnia', ['lozko', 'szafka_nocna']).includes('Add no other furniture.'));
  assert.ok(p('jadalnia', ['stol', 'kredens']).includes('only what fits the room: chairs at the dining table, unlike'));
  assert.ok(p('kuchnia', ['kuchnia']).includes('only what fits the room: a dining table with chairs, unlike'));
  assert.ok(p('biuro', ['biurko', 'regal']).includes('only what fits the room: an office chair, unlike'));
  assert.ok(p('przedpokoj', ['szafa', 'szafka_na_buty']).includes('Add no other furniture.'));
  // najdłuższe realne dane z katalogu: 10 mebli (limit generatora) i notatka 300 znaków w każdym presecie
  const long = { name: 'Łóżko 180 z pojemnikiem DORIAN DN14', type: 'lozko', dims: 'szer. 162,4 × wys. 193,6 × gł. 39,6 cm', color: 'Dąb april / czarny / listwa drewno sosnowe' };
  let max = 0;
  for (const room of ['salon', 'sypialnia', 'jadalnia', 'przedpokoj', 'biuro', 'mlodziezowy', 'kuchnia']) {
    for (const style of ['japandi', 'skandynawski', 'nowoczesny', 'loft', 'klasyczny', 'glamour', 'boho', 'minimalistyczny']) {
      for (const light of ['dzien', 'zlota', 'wieczor']) {
        for (const aspect of ['4:5', '1:1', '9:16', '16:9', '4:3', '3:4']) {
          const prompt = generatorPrompt(readGenerator({ room, style, light, aspect, note: 'n'.repeat(300), items: Array.from({ length: 10 }, (_, i) => ({ ...long, image: IMG(i) })) }, {}));
          assert.ok(!/undefined|null|\$\{/.test(prompt), `${room}/${style}/${light}/${aspect}`);
          max = Math.max(max, prompt.length);
        }
      }
    }
  }
  assert.ok(max < 4500, `najdłuższy prompt: ${max} znaków`);
});

test('logi: bez klucza, obrazów, nazw mebli i notatki; jedna linia na próbę modelu', async () => {
  const out = [];
  const original = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  for (const k of Object.keys(original)) console[k] = (...args) => out.push(args.map(String).join(' '));
  try {
    mockOpenRouter((body, n) => n === 1 ? failure(503, 'busy') : image());
    assert.equal((await call({ ...BODY, note: 'TAJNA-NOTATKA' })).status, 200);
    mockOpenRouter(() => { throw new TypeError('fetch failed'); });
    assert.equal((await call(BODY)).status, 503);
    assert.equal((await call({ ...BODY, key: `${KEY}x` })).status, 401);
    assert.equal((await call({ key: KEY }, { path: '/generator/klucz' })).status, 200);
  } finally {
    Object.assign(console, original);
  }
  const text = out.join('\n');
  for (const secret of [KEY, 'data:image', 'TAJNA-NOTATKA', 'DANTE', 'Bearer']) assert.ok(!text.includes(secret), secret);
  const lines = out.map(l => JSON.parse(l));
  assert.deepEqual(lines.map(l => [l.event, l.model, l.status]), [
    ['generator_failed', 'bytedance-seed/seedream-5-5', 503], ['generator', 'openai/gpt-image-2.6-sunburst', 200],
    ['generator_failed', 'bytedance-seed/seedream-5-5', undefined], ['generator_failed', 'openai/gpt-image-2.6-sunburst', undefined],
  ]);
  assert.equal(lines[1].cost, 0.21);
  assert.ok(lines.every(l => Number.isFinite(l.ms) && l.items === 1 && l.quality === 'high'));
});

test('sha256hex: zgodny z SHA-256 (wektor testowy i node:crypto)', async () => {
  assert.equal(await sha256hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(await sha256hex(KEY), ENV.GENERATOR_SHA256);
  assert.equal(await sha256hex('zażółć'), createHash('sha256').update('zażółć').digest('hex'));
});
