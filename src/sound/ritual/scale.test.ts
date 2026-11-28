import { expect, test } from 'vitest';
import { mtof, PENTA, quantize } from './scale';

test('量化到 D 小調五聲，一樣近取低的', () => {
  expect([59, 60, 61, 63, 64, 66, 70].map(quantize)).toEqual([60, 60, 60, 62, 65, 65, 69]);
  for (let m = 30; m < 90; m++) expect(PENTA).toContain(quantize(m) % 12);
});

test('不是整數也量化到最近的五聲音', () => {
  expect(quantize(61.4)).toBe(62);
  expect(quantize(60.6)).toBe(60);
  expect(quantize(66.5)).toBe(67);
});

test('mtof', () => expect(mtof(69)).toBeCloseTo(440, 6));
