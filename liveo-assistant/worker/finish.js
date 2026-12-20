// Opis mebla dla modeli obrazów (doradca wnętrz i generator): wykończenie i proporcja po angielsku.
// Wykończenie po angielsku (20.12: ława FR11 „orzech ciemny / dąb milano” wyszła z białym blatem, bo na zdjęciu katalogowym
// blat odbija światło): „Orzech ciemny / dąb milano” → „dark walnut / milano oak”. Nazwy dekorów (cremona, evoke) zostają.
const FINISH_PHRASES = [['biel alpejska', 'alpine white'], ['drewno sosnowe', 'pine wood']];
const FINISH_WOODS = { dąb: 'oak', orzech: 'walnut', wiąz: 'elm' };
const FINISH_SURFACE = { mat: 'matt', połysk: 'high-gloss' };
const FINISH_WORDS = {
  biały: 'white', biel: 'white', czarny: 'black', szary: 'grey', grafit: 'graphite', antracyt: 'anthracite', kaszmir: 'cashmere', beton: 'concrete',
  złoty: 'golden', zielony: 'green', jasny: 'light', ciemny: 'dark', kamienny: 'stone', truflowy: 'truffle', barokowy: 'baroque', listwa: 'trim', wenge: 'wenge',
};
export function finishEn(label) {
  return String(label || '').toLowerCase().split('/').map(part => {
    let t = part.trim();
    for (const [pl, en] of FINISH_PHRASES) t = t.replaceAll(pl, en);
    const words = t.split(/\s+/).filter(Boolean);
    const surface = words.filter(w => FINISH_SURFACE[w]).map(w => FINISH_SURFACE[w]);
    const rest = words.filter(w => !FINISH_SURFACE[w]);
    const wood = FINISH_WOODS[rest[0]];
    return [...(wood ? rest.slice(1) : rest).map(w => FINISH_WORDS[w] || w), ...(wood ? [wood] : []), ...surface].join(' ');
  }).filter(Boolean).join(' / ');
}
/** Proporcja szerokości do wysokości słownie (20.12: półka 98 × 20 cm wyszła za wysoka, półka FE16 większa od bryły). */
export function shapeEn(t) {
  const s = String(t || '').replace(/(\d),(\d)/g, '$1.$2');
  const w = Number(s.match(/szer\.?\s*([\d.]+)/i)?.[1]), h = Number(s.match(/wys\.?\s*([\d.]+)/i)?.[1]);
  if (!(w > 0 && h > 0)) return '';
  const n = r => String(r >= 3 ? Math.round(r * 2) / 2 : Math.round(r * 10) / 10);
  const r = w / h;
  return r >= 1.15 ? `about ${n(r)} times as wide as it is high` : r <= 1 / 1.15 ? `about ${n(1 / r)} times as high as it is wide` : 'about as wide as it is high';
}
