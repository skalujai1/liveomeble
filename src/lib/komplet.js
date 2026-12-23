// Dobór mebli na karcie: „Komplet z kolekcji” i para lewa/prawa. Test: tools/data/komplet.test.mjs.
/** @typedef {import('./site').Product} Product */
/** @typedef {import('./site').Variant} Variant */

export const bodyOf = (/** @type {Variant} */ v) => v.finish.body ?? v.finish.front;
/** Jak daleko od koloru: 0 ten sam kod, 1 ten sam front i korpus, 2 ten sam korpus, 3 inny korpus. */
const colorGap = (/** @type {Variant} */ a, /** @type {Variant} */ b) =>
  (a.code === b.code ? 0 : bodyOf(a) !== bodyOf(b) ? 3 : a.finish.front !== b.finish.front ? 2 : 1);

/**
 * Komplet dla koloru `v`: najpierw meble w tym samym kolorze, potem z tym samym korpusem, na końcu reszta kolekcji.
 * W każdej grupie najpierw po jednym z każdego innego rodzaju (szafka RTV + witryna + …); 4 = jeden rząd na desktopie.
 * @param {Product[]} family meble z kolekcji, bez bieżącego
 * @param {Variant} v
 * @param {string} type rodzaj bieżącego mebla
 */
export const kompletFor = (family, v, type) => family
  .map(product => {
    const look = product.variants.reduce((a, b) => (colorGap(v, b) < colorGap(v, a) ? b : a));
    return { product, look, gap: colorGap(v, look) };
  })
  .sort((a, b) => a.gap - b.gap)
  .map((x, i, all) => ({ ...x, order: x.gap * 2 + (x.product.type !== type && all.findIndex(y => y.product.type === x.product.type) === i ? 0 : 1) }))
  .sort((a, b) => a.order - b.order)
  .slice(0, 4);

/** Nazwa bez kolekcji i numeru modelu: „Witryna lewa”. */
export const kindName = (/** @type {Product} */ p, /** @type {string} */ collectionName) => p.name.replace(`${collectionName} ${p.sku}`, '').trim();
const shape = (/** @type {Product} */ p) => [p.collection, p.type, p.dims.w, p.dims.h, p.dims.d, ...p.variants.map(v => v.code)].join('|');
/**
 * Lewa i prawa to osobne modele: te same wymiary i kolory, a nazwa bez numeru modelu inna. Bez pary: sam mebel.
 * @param {Product[]} products
 * @param {Product} p
 * @param {string} collectionName
 */
export const sidesOf = (products, p, collectionName) => (!p.dims.w ? [p] : products.filter(x => x.slug === p.slug
  || (shape(x) === shape(p) && x.sku !== p.sku && kindName(x, collectionName) !== kindName(p, collectionName))));
