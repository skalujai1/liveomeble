// Test wymazywania przestawianego mebla z wizualizacji (src/lib/erase-piece.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eraseMask, patchPhoto } from '../../src/lib/erase-piece.js';

test('znika tylko zdejmowany mebel (razem z tym, co wystaje poza bryłę), sąsiad zostaje, łata ma ton wizualizacji', () => {
  const W = 60, H = 40, img = fn => Uint8ClampedArray.from({ length: W * H * 4 }, (_v, i) => (i % 4 === 3 ? 255 : fn((i >> 2) % W, Math.floor((i >> 2) / W))));
  const inA = (x, y) => x >= 10 && x < 26 && y >= 10 && y < 30, inB = (x, y) => x >= 26 && x < 44 && y >= 10 && y < 30; // stykają się
  const photo = img(() => 200), shot = img((x, y) => (inA(x, y) ? 60 : inB(x, y) ? 90 : 210)); // model rozjaśnił pokój o 10
  const flat = fn => Uint8Array.from({ length: W * H }, (_v, i) => (fn(i % W, Math.floor(i / W)) ? 1 : 0));
  const m = eraseMask(photo, shot, W, H, flat((x, y) => inA(x, y) && x > 12), flat(inB)); // mebel wystaje 3 px z lewej strony bryły
  const out = shot.slice();
  patchPhoto(out, photo, W, H, m, W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = out[(y * W + x) * 4], want = inB(x, y) ? 90 : 210;
    assert.ok(Math.abs(v - want) <= 2, `(${x}, ${y}): ${v}, ma być ${want}`);
  }
});

test('biały mebel na białej ścianie, większy od swojej bryły, znika cały', () => {
  const W = 120, H = 80, img = fn => Uint8ClampedArray.from({ length: W * H * 4 }, (_v, i) => (i % 4 === 3 ? 255 : fn((i >> 2) % W, Math.floor((i >> 2) / W))));
  const flat = fn => Uint8Array.from({ length: W * H }, (_v, i) => (fn(i % W, Math.floor(i / W)) ? 1 : 0));
  const inA = (x, y) => x >= 15 && x < 45 && y >= 20 && y < 60, inB = (x, y) => x >= 75 && x < 100 && y >= 20 && y < 60;
  const photo = img(() => 235), shot = img((x, y) => (inA(x, y) || inB(x, y) ? 246 : 235));
  const m = eraseMask(photo, shot, W, H, flat((x, y) => x >= 22 && x < 38 && y >= 32 && y < 55), flat(inB)), out = shot.slice();
  patchPhoto(out, photo, W, H, m, W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) assert.ok(Math.abs(out[(y * W + x) * 4] - (inB(x, y) ? 246 : 235)) <= 1, `(${x}, ${y}): ${out[(y * W + x) * 4]}`);
});
