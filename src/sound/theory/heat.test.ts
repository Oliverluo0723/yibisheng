import { expect, test } from 'vitest';
import { Heat } from './heat';

test('熱度從 0 開始，加能量後上升，半衰期 20 秒', () => {
  const h = new Heat();
  expect(h.value(0)).toBe(0);
  h.add(0, 0.2);
  expect(h.value(0)).toBeCloseTo(1 - Math.exp(-0.2));
  expect(h.value(20000)).toBeCloseTo(1 - Math.exp(-0.1));
  expect(h.value(200000)).toBeLessThan(0.001);
});

test('歸零：熱度變 0，之後再加照常從 0 算', () => {
  const h = new Heat();
  for (let i = 0; i < 10; i++) h.add(i, 0.3);
  expect(h.value(10)).toBeGreaterThan(0.9);
  h.reset(10);
  expect(h.value(10)).toBe(0);
  expect(h.value(5000)).toBe(0);
  h.add(6000, 0.2);
  expect(h.value(6000)).toBeCloseTo(1 - Math.exp(-0.2));
});

test('熱度永遠在 0..1 之間', () => {
  const h = new Heat();
  for (let i = 0; i < 1000; i++) h.add(i, 0.2);
  expect(h.value(1000)).toBeLessThan(1);
  expect(h.value(1000)).toBeGreaterThan(0.99);
});
