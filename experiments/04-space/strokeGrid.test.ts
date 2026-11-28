import { expect, test } from 'vitest';
import { type GridBasis, niceStep, snapBox, toLocal } from './strokeGrid';

test('niceStep：往上取成 1、2、5 × 10ⁿ', () => {
  expect(niceStep(0.095)).toBeCloseTo(0.1);
  expect(niceStep(0.1)).toBeCloseTo(0.1);
  expect(niceStep(0.11)).toBeCloseTo(0.2);
  expect(niceStep(0.21)).toBeCloseTo(0.5);
  expect(niceStep(0.6)).toBeCloseTo(1);
  expect(niceStep(3)).toBeCloseTo(5);
  expect(niceStep(0.023)).toBeCloseTo(0.05);
});

test('toLocal：世界座標換成面上的 u、v 和離面的深度 w', () => {
  // 鏡頭從 +X 看過來：面的右邊是 -Z、上面是 +Y、法線是 +X
  const basis: GridBasis = {
    origin: { x: 1, y: 0, z: 0 },
    right: { x: 0, y: 0, z: -1 },
    up: { x: 0, y: 1, z: 0 },
    normal: { x: 1, y: 0, z: 0 },
  };
  const l = toLocal({ x: 1.5, y: 2, z: -3 }, basis);
  expect(l.u).toBeCloseTo(3);
  expect(l.v).toBeCloseTo(2);
  expect(l.w).toBeCloseTo(0.5);
});

test('snapBox：框包住這一筆、邊貼在格線上', () => {
  const box = snapBox({ u0: 0.12, u1: 0.71, v0: -0.33, v1: 0.05, w0: 0, w1: 0 }, 0.1);
  expect(box.cell).toBeCloseTo(0.1);
  expect(box.u0).toBeLessThanOrEqual(0.12);
  expect(box.u1).toBeGreaterThanOrEqual(0.71);
  expect(box.v0).toBeLessThanOrEqual(-0.33);
  expect(box.v1).toBeGreaterThanOrEqual(0.05);
  // 邊是格子大小的整數倍
  for (const edge of [box.u0, box.u1, box.v0, box.v1]) {
    expect(Math.abs(edge / box.cell - Math.round(edge / box.cell))).toBeLessThan(1e-6);
  }
  expect(box.cols).toBe(Math.round((box.u1 - box.u0) / box.cell));
  expect(box.rows).toBe(Math.round((box.v1 - box.v0) / box.cell));
});

test('snapBox：只有一個點也至少兩格', () => {
  const box = snapBox({ u0: 0.5, u1: 0.5, v0: 0.5, v1: 0.5, w0: 0, w1: 0 }, 0.1);
  expect(box.cols).toBeGreaterThanOrEqual(2);
  expect(box.rows).toBeGreaterThanOrEqual(2);
});

test('snapBox：筆畫很大時格子自己變大，不會切成幾百格', () => {
  const box = snapBox({ u0: -20, u1: 20, v0: -1, v1: 1, w0: 0, w1: 0 }, 0.1);
  expect(box.cell).toBeGreaterThan(0.1);
  expect(box.cols).toBeLessThanOrEqual(42);
  expect(box.u0).toBeLessThanOrEqual(-20);
  expect(box.u1).toBeGreaterThanOrEqual(20);
});

test('snapBox：深度照原樣留著（不貼格）', () => {
  const box = snapBox({ u0: 0, u1: 1, v0: 0, v1: 1, w0: -0.13, w1: 0.27 }, 0.1);
  expect(box.w0).toBeCloseTo(-0.13);
  expect(box.w1).toBeCloseTo(0.27);
});
