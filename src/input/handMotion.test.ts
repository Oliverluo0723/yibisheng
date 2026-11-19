import { expect, test } from 'vitest';
import { HandMotion, RELEASE_RISE } from './handMotion';

const DOWN = 0.28;

/** 等速移動推 n 格影像（每格 dt ms），回傳最後的時間 */
function move(m: HandMotion, n: number, dt: number, from = 0, ratio = 0.1, pinched = true) {
  let t = from;
  for (let k = 0; k < n; k++) {
    t = from + k * dt;
    m.push(t, 0.2 + (t / 1000) * 0.5, 0.5, ratio, pinched, DOWN);
  }
  return t;
}

test('沒有影像時是 null；第一格原樣', () => {
  const m = new HandMotion();
  expect(m.at(0)).toBeNull();
  expect(m.pen(0)).toBeNull();
  m.push(0, 0.3, 0.4, 0.1, true, DOWN);
  expect(m.at(10)).toEqual({ x: 0.3, y: 0.4 });
});

test('兩格影像之間補點：畫面格的位置跟著時間平順地走，不會一跳一跳', () => {
  const m = new HandMotion();
  const t = move(m, 20, 33);
  // 最後一格影像之後的幾個畫面格（60Hz）：位置隨時間單調前進
  const xs = [0, 8, 16, 24, 32].map((d) => m.at(t + d)?.x ?? 0);
  for (let k = 1; k < xs.length; k++) expect(xs[k]).toBeGreaterThan(xs[k - 1] as number);
  // 晚一個影像間隔：不會超過最新那格（不外推）
  expect(xs[xs.length - 1]).toBeLessThanOrEqual(m.latest?.x as number);
});

test('補點不外推：很久沒新影像就停在最新那格', () => {
  const m = new HandMotion();
  const t = move(m, 10, 33);
  expect(m.at(t + 1000)).toEqual(m.latest);
});

test('正在放開：比例一格跳升，筆尖停在張開前；真的放開時收筆點就是那裡', () => {
  const m = new HandMotion();
  let t = move(m, 10, 33);
  const before = m.latest;
  // 比例跳升（手指張開中），但還沒超過 up：還算捏著
  t += 33;
  m.push(t, 0.6, 0.5, DOWN + RELEASE_RISE + 0.02, true, DOWN);
  expect(m.releasing).toBe(true);
  expect(m.pen(t)).toEqual(before);
  t += 33;
  m.push(t, 0.7, 0.5, 0.4, true, DOWN);
  expect(m.pen(t)).toEqual(before);
  // 放開
  t += 33;
  m.push(t, 0.8, 0.5, 0.6, false, DOWN);
  expect(m.liftPoint).toEqual(before);
  expect(m.releasing).toBe(false);
  // 下一格就清掉
  m.push(t + 33, 0.8, 0.5, 0.6, false, DOWN);
  expect(m.liftPoint).toBeNull();
});

test('比例慢慢變大（捏得比較鬆）不算放開，筆尖照常跟著走', () => {
  const m = new HandMotion();
  let t = 0;
  for (let k = 0; k < 20; k++) {
    t = k * 33;
    m.push(t, 0.2 + k * 0.01, 0.5, 0.1 + k * 0.015, true, DOWN);
  }
  expect(m.releasing).toBe(false);
  expect(m.pen(t)).toEqual(m.at(t));
});

test('正在放開又捏回去（比例回到 down 以下）：繼續畫', () => {
  const m = new HandMotion();
  let t = move(m, 10, 33);
  t += 33;
  m.push(t, 0.6, 0.5, DOWN + RELEASE_RISE + 0.02, true, DOWN);
  expect(m.releasing).toBe(true);
  t += 33;
  m.push(t, 0.6, 0.5, 0.1, true, DOWN);
  expect(m.releasing).toBe(false);
  expect(m.pen(t)).toEqual(m.at(t));
});

test('reset：從頭開始，不從舊位置滑過去', () => {
  const m = new HandMotion();
  move(m, 10, 33);
  m.reset();
  expect(m.at(1000)).toBeNull();
  m.push(1000, 0.9, 0.1, 0.5, false, DOWN);
  expect(m.at(1010)).toEqual({ x: 0.9, y: 0.1 });
});
