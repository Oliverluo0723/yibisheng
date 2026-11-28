import { expect, test } from 'vitest';
import { PENTA } from './scale';
import { REGISTER_CENTER, treeNote } from './treePitch';

const row = (seed: number, reg: 'low' | 'mid' | 'high', bar: number, range: number) =>
  [...Array(16).keys()].map((s) => treeNote(seed, reg, s, bar, range).midi);

test('音域中心', () => expect(REGISTER_CENTER).toEqual({ low: 50, mid: 57, high: 62 }));

test('同樣的輸入永遠同一個音', () =>
  expect(treeNote(42, 'mid', 6, 3, 0.5)).toEqual(treeNote(42, 'mid', 6, 3, 0.5)));

test('兩小節一輪：小節 0 和 2 一樣，0 和 1 的 16 格不全相同', () => {
  expect(row(7, 'low', 0, 1)).toEqual(row(7, 'low', 2, 1));
  expect(row(7, 'low', 0, 1)).not.toEqual(row(7, 'low', 1, 1));
  expect(row(7, 'low', 1, 1)).toEqual(row(7, 'low', 5, 1));
});

test('都在五聲裡、落在音域內', () => {
  for (const reg of ['low', 'mid', 'high'] as const)
    for (let s = 0; s < 16; s++) {
      const narrow = treeNote(99, reg, s, 0, 0);
      const wide = treeNote(99, reg, s, 0, 1);
      expect(PENTA).toContain(narrow.midi % 12);
      expect(Math.abs(narrow.midi - REGISTER_CENTER[reg])).toBeLessThanOrEqual(7);
      expect(Math.abs(wide.midi - REGISTER_CENTER[reg])).toBeLessThanOrEqual(13);
      expect([-2, -1, 1, 2]).toContain(narrow.glide);
      expect(narrow.vel).toBeGreaterThanOrEqual(0.65);
      expect(narrow.vel).toBeLessThanOrEqual(1);
    }
});

test('不同的種子是不同的動機', () => expect(row(1, 'mid', 0, 1)).not.toEqual(row(2, 'mid', 0, 1)));

test('range 超出 0..1 會夾住', () => {
  expect(treeNote(5, 'mid', 3, 0, 9)).toEqual(treeNote(5, 'mid', 3, 0, 1));
  expect(treeNote(5, 'mid', 3, 0, -4)).toEqual(treeNote(5, 'mid', 3, 0, 0));
});
