import { expect, test } from 'vitest';
import { COAST_TAU_MS, GRAB_PITCH, GRAB_YAW, GrabSpin, MAX_JUMP } from './grabSpin';

test('捏住的第一格只記抓點，不轉', () => {
  const g = new GrabSpin();
  expect(g.frame(true, 0.5, 0.5, 0)).toEqual({ x: 0, y: 0 });
  expect(g.active).toBe(true);
});

test('拖曳：手往右拉 → yaw 為負（植物正面往右走）；往下拉 → pitch 為正', () => {
  const g = new GrabSpin();
  g.frame(true, 0.5, 0.5, 0);
  const s = g.frame(true, 0.6, 0.55, 33);
  expect(s.x).toBeCloseTo(-0.1 * GRAB_YAW);
  expect(s.y).toBeCloseTo(0.05 * GRAB_PITCH);
});

test('沒捏就不轉', () => {
  const g = new GrabSpin();
  expect(g.frame(false, 0.5, 0.5, 0)).toEqual({ x: 0, y: 0 });
  expect(g.frame(false, 0.9, 0.5, 33)).toEqual({ x: 0, y: 0 });
  expect(g.active).toBe(false);
});

test('單一格位移太大當雜訊丟掉，之後從新位置接著算', () => {
  const g = new GrabSpin();
  g.frame(true, 0.2, 0.5, 0);
  expect(g.frame(true, 0.2 + MAX_JUMP + 0.05, 0.5, 33)).toEqual({ x: 0, y: 0 });
  const s = g.frame(true, 0.45, 0.5, 66);
  expect(s.x).toBeCloseTo(-0.05 * GRAB_YAW);
});

test('抓著的時候 coast 不轉（轉動在 frame 裡給）', () => {
  const g = new GrabSpin();
  g.frame(true, 0.5, 0.5, 0);
  g.frame(true, 0.6, 0.5, 33);
  expect(g.coast(16)).toEqual({ x: 0, y: 0 });
});

test('放開後有慣性，總共轉的角度跟畫面格怎麼切無關', () => {
  const run = (step: number) => {
    const g = new GrabSpin();
    g.frame(true, 0.5, 0.5, 0);
    g.frame(true, 0.55, 0.5, 33);
    g.frame(true, 0.6, 0.5, 66);
    g.frame(false, 0.6, 0.5, 99);
    let total = 0;
    for (let t = 0; t < 3000; t += step) total += g.coast(step).x;
    return { total, g };
  };
  const a = run(16);
  const b = run(8);
  expect(a.total).toBeLessThan(0);
  expect(a.total).toBeCloseTo(b.total, 3);
  // 速度 ≈ 每 33ms 轉 0.05·GRAB_YAW（平滑過），總角度 ≈ ω·τ
  expect(Math.abs(a.total)).toBeLessThan(((0.05 * GRAB_YAW) / 33) * COAST_TAU_MS * 1.01);
  expect(Math.abs(a.total)).toBeGreaterThan(((0.05 * GRAB_YAW) / 33) * COAST_TAU_MS * 0.3);
  expect(a.g.active).toBe(false);
});

test('抓住不動再放開：不會甩出去', () => {
  const g = new GrabSpin();
  g.frame(true, 0.5, 0.5, 0);
  g.frame(true, 0.6, 0.5, 33);
  for (let k = 2; k < 12; k++) g.frame(true, 0.6, 0.5, k * 33);
  g.frame(false, 0.6, 0.5, 400);
  // 停了 300 多 ms：剩下的慣性看不出來（< 0.06°）
  expect(Math.abs(g.coast(16).x)).toBeLessThan(1e-3);
});

test('stop 歸零', () => {
  const g = new GrabSpin();
  g.frame(true, 0.5, 0.5, 0);
  g.frame(true, 0.6, 0.5, 33);
  g.frame(false, 0.6, 0.5, 66);
  g.stop();
  expect(g.active).toBe(false);
  expect(g.coast(16)).toEqual({ x: 0, y: 0 });
});

test('倍率可以自己設（03 移動視角用）', () => {
  const g = new GrabSpin(2, 2);
  g.frame(true, 0.5, 0.5, 0);
  const s = g.frame(true, 0.6, 0.45, 33);
  expect(s.x).toBeCloseTo(0.2);
  expect(s.y).toBeCloseTo(-0.1);
});
