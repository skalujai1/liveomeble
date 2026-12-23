// Zdjęcia z kart: wspólny wybór dla fetch-images.mjs (co pobrać) i generate.mjs (co pokazać), żeby lista była ta sama.

/** Tyle pierwszych aranżacji kolekcji (z kart, potem z serwera Liveo) trafia do jej galerii. */
export const ARRANGEMENTS_PER_COLLECTION = 8;

/** Kod modelu na początku nazwy, bez zer wiodących („DT01_KZ_b” i „DT1” to DT1); bez kodu null. */
const modelOf = s => { const m = /^([a-z]{1,3})-?(\d{1,2})(?!\d)/i.exec(s); return m && m[1].toUpperCase() + Number(m[2]); };

/**
 * Zdjęcia wariantu: lista poprawiona ręcznie (`photos` w serwer-liveo.json) albo z karty, bez powtórzeń i bez zdjęć innego
 * modelu tej samej kolekcji (szafa DT22 ma w karcie plik „DT2_AC_a”). „AT11_AT12_…” zostaje przy AT12: jego kod też jest w nazwie.
 */
export function photoPicker(products, manual, fixed) {
  const models = Map.groupBy(products, k => k.collection);
  return (k, v) => {
    const list = manual?.[v.symbol] ?? v.photos;
    if (list[0]?.base) return list; // zdjęcia z repo (karty-dodatkowe.json)
    return [...new Set(list.map(fixed))].filter(u => {
      const codes = u.split('/').pop().split('_').map(modelOf);
      return !codes[0] || codes.includes(modelOf(k.model)) || !models.get(k.collection)?.some(x => modelOf(x.model) === codes[0]);
    });
  };
}
