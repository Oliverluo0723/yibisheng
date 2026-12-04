import { expect, test } from 'vitest';
import { GrabPush, PUSH_DEAD, PUSH_MAX_JUMP } from './grabPush';

const FRAME = 33;

/** 連續餵幾格：scale(i)、x(i) 給每一格的倍率與橫向位置；回傳總共算了多少 */
function run(
  g: GrabPush,
  frames: number,
  scale: (i: number) => number | null,
  x: (i: number) => number = () => 0.5,
  from = 0,
): number {
  let sum = 0;
  for (let i = 0; i < frames; i++) sum += g.frame(true, scale(i), x(i), 0.5, (from + i) * FRAME);
  return sum;
}

test('捏住的第一格只記遠近，不動', () => {
  const g = new GrabPush();
  expect(g.frame(true, 1, 0.5, 0.5, 0)).toBe(0);
});

test('沒捏就不動', () => {
  const g = new GrabPush();
  expect(g.frame(false, 1, 0.5, 0.5, 0)).toBe(0);
  expect(g.frame(false, 2, 0.5, 0.5, FRAME)).toBe(0);
});

test('遠近抖在死區裡：完全不動', () => {
  const g = new GrabPush();
  const jitter = (i: number) => Math.exp((i % 2 === 0 ? 1 : -1) * PUSH_DEAD * 0.8);
  expect(run(g, 60, jitter)).toBe(0);
});

test('往鏡頭推：手變大 → 正；總量 = 變了多少扣掉死區', () => {
  const g = new GrabPush();
  // 15 格從 1 倍推到 1.4 倍，再停 30 格讓平滑追上
  const sum = run(g, 45, (i) => 1 + 0.4 * Math.min(1, i / 15));
  expect(sum).toBeCloseTo(Math.log(1.4) - PUSH_DEAD, 2);
});

test('往回拉：手變小 → 負', () => {
  const g = new GrabPush();
  const sum = run(g, 45, (i) => 1 - 0.3 * Math.min(1, i / 15));
  expect(sum).toBeCloseTo(Math.log(0.7) + PUSH_DEAD, 2);
});

test('推過去再拉回原位：回頭要再走過死區才動，所以淨值少拉回一個死區', () => {
  const g = new GrabPush();
  const out = run(g, 45, (i) => 1 + 0.4 * Math.min(1, i / 15));
  const back = run(g, 45, (i) => 1.4 - 0.4 * Math.min(1, i / 15), undefined, 45);
  expect(back).toBeLessThan(0);
  expect(out + back).toBeCloseTo(PUSH_DEAD, 2);
});

test('橫著拖的時候遠近慢慢變（手臂畫弧）：不算推拉', () => {
  // 20 格橫移 0.6 個畫面高，同時倍率漂了 10%
  const drift = (i: number) => 1 + 0.1 * Math.min(1, i / 20);
  const dragged = new GrabPush();
  const still = new GrabPush();
  const withDrag = run(dragged, 40, drift, (i) => 0.2 + 0.6 * Math.min(1, i / 20));
  const withoutDrag = run(still, 40, drift);
  expect(withoutDrag).toBeGreaterThan(0.05);
  expect(Math.abs(withDrag)).toBeLessThan(0.01);
});

test('推的時候手在畫面上順便往外滑一點（透視）：照樣算', () => {
  const g = new GrabPush();
  // 推 40% 的同時橫向滑 0.1 個畫面高
  const sum = run(
    g,
    45,
    (i) => 1 + 0.4 * Math.min(1, i / 15),
    (i) => 0.7 + 0.1 * Math.min(1, i / 15),
  );
  expect(sum).toBeGreaterThan((Math.log(1.4) - PUSH_DEAD) * 0.9);
});

test('單一格跳太多當雜訊：不動，之後從新的遠近接著算', () => {
  const g = new GrabPush();
  g.frame(true, 1, 0.5, 0.5, 0);
  const jumped = Math.exp(PUSH_MAX_JUMP + 0.1);
  expect(g.frame(true, jumped, 0.5, 0.5, FRAME)).toBe(0);
  expect(run(g, 30, () => jumped, undefined, 2)).toBe(0);
});

test('這一格量不到遠近：不動，下一格接著算', () => {
  const g = new GrabPush();
  g.frame(true, 1, 0.5, 0.5, 0);
  expect(g.frame(true, null, 0.5, 0.5, FRAME)).toBe(0);
  const sum = run(g, 40, (i) => 1 + 0.3 * Math.min(1, i / 10), undefined, 2);
  expect(sum).toBeCloseTo(Math.log(1.3) - PUSH_DEAD, 2);
});

test('放開再捏：從新的遠近開始，放開期間的變化不算', () => {
  const g = new GrabPush();
  g.frame(true, 1, 0.5, 0.5, 0);
  g.frame(false, 1.5, 0.5, 0.5, FRAME);
  expect(run(g, 30, () => 1.5, undefined, 2)).toBe(0);
});
