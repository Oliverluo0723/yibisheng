import { expect, test } from 'vitest';
import { judge, measure, TARGETS } from './measure';

const sine = (hz: number, sec = 2, sr = 44100, amp = 0.5) =>
  Float32Array.from({ length: sec * sr }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / sr));

test('一個正弦的能量落在對的頻段', () => {
  expect(measure(sine(80), 44100).bands[0]).toBeGreaterThan(99);
  expect(measure(sine(500), 44100).bands[1]).toBeGreaterThan(99);
  expect(measure(sine(2000), 44100).bands[2]).toBeGreaterThan(99);
  expect(measure(sine(5000), 44100).bands[3]).toBeGreaterThan(99);
});

test('四個頻段加起來是 100', () => {
  const b = sine(2000);
  const m = measure(
    sine(80).map((v, i) => v + (b[i] as number)),
    44100,
  );
  expect(m.bands.reduce((a, x) => a + x, 0)).toBeCloseTo(100, 3);
  expect(m.bands[0]).toBeCloseTo(50, 0);
});

test('正弦的 RMS 與波峰因數', () => {
  const m = measure(sine(440, 2, 44100, 0.5), 44100);
  expect(m.rmsDb).toBeCloseTo(-9.03, 1);
  expect(m.crestDb).toBeCloseTo(3.01, 1);
});

test('全靜音不會出現 NaN', () => {
  const m = measure(new Float32Array(44100), 44100);
  expect(m.bands.every(Number.isFinite)).toBe(true);
  expect(Number.isFinite(m.rmsDb)).toBe(true);
  expect(Number.isFinite(m.crestDb)).toBe(true);
});

test('比一個視窗還短也量得出來', () => {
  const m = measure(sine(80, 0.05), 44100);
  expect(m.bands[0]).toBeGreaterThan(95);
});

test('judge 照範圍判定', () => {
  const rows = judge({ bands: [46, 46, 7.5, 0.5], rmsDb: -11, crestDb: 12 });
  expect(rows.every((r) => r.pass)).toBe(true);
  expect(judge({ bands: [30, 60, 9.9, 0.1], rmsDb: -11, crestDb: 12 })[0]?.pass).toBe(false);
});

test('TARGETS 是 spec §9 的六列', () => {
  expect(TARGETS.map((t) => [t.min, t.max])).toEqual([
    [38, 52],
    [40, 56],
    [3, 9],
    [0.1, 1],
    [-14, -9],
    [9, 14],
  ]);
});

test('judge 只判頻段：RMS 與波峰因數只記錄、算通過（演出那一種情況，ritual-show 設計 §5）', () => {
  const rows = judge({ bands: [46, 46, 7.5, 0.5], rmsDb: -20, crestDb: 20 }, { bandsOnly: true });
  expect(rows.map((r) => r.pass)).toEqual([true, true, true, true, true, true]);
  expect(rows.map((r) => r.recordOnly ?? false)).toEqual([false, false, false, false, true, true]);
  expect(rows[4]?.value).toBe(-20);
  expect(
    judge({ bands: [30, 60, 7.5, 0.5], rmsDb: -11, crestDb: 12 }, { bandsOnly: true })[0]?.pass,
  ).toBe(false);
});
