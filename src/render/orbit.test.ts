import { expect, test } from 'vitest';
import { dollyOffset, orbitOffset } from './orbit';

const front = { x: 0, y: 0, z: 4 };

test('yaw keeps distance and height; +yaw moves the camera toward +x from the front', () => {
  const o = orbitOffset(front, Math.PI / 2, 0, 0.2);
  expect(o.x).toBeCloseTo(4);
  expect(o.z).toBeCloseTo(0);
  expect(o.y).toBeCloseTo(0);
});

test('pitch raises the camera and keeps the distance', () => {
  const o = orbitOffset(front, 0, 0.5, 0.2);
  expect(o.y).toBeGreaterThan(0);
  expect(Math.hypot(o.x, o.y, o.z)).toBeCloseTo(4);
  expect(o.x).toBeCloseTo(0);
});

test('pitch is clamped away from straight up and straight down', () => {
  const margin = 0.2;
  const up = orbitOffset(front, 0, 10, margin);
  expect(Math.acos(up.y / 4)).toBeCloseTo(margin);
  const down = orbitOffset(front, 0, -10, margin);
  expect(Math.acos(down.y / 4)).toBeCloseTo(Math.PI - margin);
});

test('dolly: forward moves closer along the same direction, by ratio', () => {
  const o = dollyOffset({ x: 0, y: 3, z: 4 }, Math.log(2), 1, 12);
  expect(o).toEqual({ x: 0, y: 1.5, z: 2 });
  const back = dollyOffset(o, -Math.log(2), 1, 12);
  expect(back.y).toBeCloseTo(3);
  expect(back.z).toBeCloseTo(4);
});

test('dolly: distance is clamped to min..max', () => {
  expect(Math.hypot(...Object.values(dollyOffset(front, 5, 1, 12)))).toBeCloseTo(1);
  expect(Math.hypot(...Object.values(dollyOffset(front, -5, 1, 12)))).toBeCloseTo(12);
});

test('dolly: zero offset stays put', () => {
  expect(dollyOffset({ x: 0, y: 0, z: 0 }, 1, 1, 12)).toEqual({ x: 0, y: 0, z: 0 });
});
