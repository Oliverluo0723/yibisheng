import { expect, test } from 'vitest';
import type { Pitch } from './analyse';
import { humanPlay, pickHuman, sprinkleChops } from './pick';

type S = { name: string; pitch: Pitch | null };

const P = { midi: 48, off: 0.5, dur: 1 };

test('pickHuman：第 1 格有音高用第 1 格，否則第 2 格有音高用第 2 格，都沒有用有的那格', () => {
  const a: S = { name: 'a', pitch: P };
  const a0: S = { name: 'a0', pitch: null };
  const b: S = { name: 'b', pitch: P };
  const b0: S = { name: 'b0', pitch: null };
  expect(pickHuman(a, b)).toBe(a);
  expect(pickHuman(a0, b)).toBe(b);
  expect(pickHuman(a0, b0)).toBe(a0);
  expect(pickHuman(null, b0)).toBe(b0);
  expect(pickHuman(a0, null)).toBe(a0);
  expect(pickHuman(null, null)).toBeNull();
});

test('humanPlay：有音高就變調到樹的音，起點在最穩那段裡', () => {
  const h = humanPlay({ pitch: P, len: 3 }, 60, 0.3, 0);
  expect(h.rate).toBeCloseTo(2, 9);
  expect(h.glide).toBe(true);
  expect(h.off).toBeCloseTo(0.5, 9);
  // pick 1：最穩那段的尾巴，留得下一個音（dur × rate 秒的素材）
  const end = humanPlay({ pitch: P, len: 3 }, 60, 0.3, 1);
  expect(end.off).toBeCloseTo(0.5 + (1 - 0.3 * 2), 9);
  // 那段比一個音短：從頭
  expect(humanPlay({ pitch: { ...P, dur: 0.2 }, len: 3 }, 60, 0.3, 1).off).toBeCloseTo(0.5, 9);
});

test('humanPlay：沒有音高不變調、不滑音，起點在整段裡', () => {
  const h = humanPlay({ pitch: null, len: 2 }, 60, 0.3, 0.5);
  expect(h).toEqual({ rate: 1, off: 0.85, glide: false });
  expect(humanPlay({ pitch: null, len: 0.1 }, 60, 0.3, 0.9).off).toBe(0);
  // pick 亂給：夾在 0..1
  expect(humanPlay({ pitch: null, len: 2 }, 60, 0.3, 7).off).toBeCloseTo(1.7, 9);
  expect(humanPlay({ pitch: null, len: 2 }, 60, 0.3, Number.NaN).off).toBe(0);
});

test('sprinkleChops：第 4、5 格的片段接起來，帶著來自哪一格', () => {
  const s3 = {
    id: 3,
    chops: [
      { off: 0, dur: 0.1 },
      { off: 0.4, dur: 0.05 },
    ],
  };
  const s4 = { id: 4, chops: [{ off: 0.2, dur: 0.2 }] };
  expect(sprinkleChops([s3, s4])).toEqual([
    { slot: s3, off: 0, dur: 0.1 },
    { slot: s3, off: 0.4, dur: 0.05 },
    { slot: s4, off: 0.2, dur: 0.2 },
  ]);
  expect(sprinkleChops([null, s4])).toHaveLength(1);
  expect(sprinkleChops([null, null])).toEqual([]);
});
