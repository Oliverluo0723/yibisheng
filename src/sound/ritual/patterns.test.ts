import { expect, test } from 'vitest';
import { ACCENT, BACKBEAT_STEPS, backbeatAt, type Hit, lowHits, PATTERNS } from './patterns';

const steps = (h: Hit[]) => h.map((x) => x.step);

test('滾：一般小節 10 下，重音在 0、8', () => {
  const h = lowHits(PATTERNS.roll, 0, 2);
  expect(steps(h)).toEqual([0, 2, 3, 5, 6, 8, 10, 11, 13, 14]);
  expect(h.filter((x) => x.vel === ACCENT).map((x) => x.step)).toEqual([0, 8]);
});

test('滾：第 4 小節後半換成 fill', () =>
  expect(steps(lowHits(PATTERNS.roll, 3, 2))).toEqual([
    0, 2, 3, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15,
  ]));

test('沉：一般小節 3 下；第 4 小節後半 8、12、14、15', () => {
  expect(steps(lowHits(PATTERNS.sink, 1, 2))).toEqual([0, 8, 14]);
  expect(steps(lowHits(PATTERNS.sink, 3, 2))).toEqual([0, 8, 12, 14, 15]);
});

test('層 3 多補弱音，格子空著才補', () => {
  expect(steps(lowHits(PATTERNS.sink, 0, 3))).toEqual([0, 6, 8, 11, 14]);
  expect(steps(lowHits(PATTERNS.roll, 0, 3))).toEqual([0, 2, 3, 5, 6, 7, 8, 10, 11, 13, 14, 15]);
  // 第 4 小節的第 15 格已經有 fill，不重複
  expect(steps(lowHits(PATTERNS.roll, 3, 3)).filter((s) => s === 15)).toHaveLength(1);
});

test('層 1 只有第一拍一下重音；無聲什麼都沒有', () => {
  expect(lowHits(PATTERNS.roll, 2, 1)).toEqual([{ step: 0, vel: ACCENT }]);
  expect(lowHits(PATTERNS.roll, 0, 0)).toEqual([]);
});

test('反拍在第 4、12 格，層 2 以上', () => {
  expect(BACKBEAT_STEPS).toEqual([4, 12]);
  expect([0, 4, 8, 12].map((s) => backbeatAt(2, s))).toEqual([false, true, false, true]);
  expect(backbeatAt(3, 12)).toBe(true);
  expect(backbeatAt(1, 4)).toBe(false);
});

test('型的速度與長度', () => {
  expect([PATTERNS.roll.bpm, PATTERNS.roll.lenMul]).toEqual([100, 1]);
  expect([PATTERNS.sink.bpm, PATTERNS.sink.lenMul]).toEqual([80, 1.8]);
});

test('回傳的是新的陣列，改了不影響型的資料', () => {
  const h = lowHits(PATTERNS.roll, 0, 2);
  h.length = 0;
  expect(lowHits(PATTERNS.roll, 0, 2)).toHaveLength(10);
});
