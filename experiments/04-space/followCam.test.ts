import { expect, test } from 'vitest';
import type { V3 } from '../../src/growth/branching3d';
import { buildFollowPlan, focusAt, rawFocusAt } from './followCam';
import type { PerfEvent, StrokeStart } from './performance';

const p = (x: number, y = 0, z = 0): V3 => ({ x, y, z });
const O = p(0);
const down = (t: number, no: number, start: V3 = O): PerfEvent => ({
  t,
  type: 'down',
  s: { no, start, kind: 0, color: '#000000', leaf: {}, stem: {}, byHand: false } as StrokeStart,
});
const seg = (t: number, no: number, b: V3, main = true): PerfEvent => ({
  t,
  type: 'seg',
  no,
  a: O,
  b,
  r: 1,
  main,
});
const lift = (t: number, no: number): PerfEvent => ({ t, type: 'lift', no });
const finish = (t: number, no: number): PerfEvent => ({
  t,
  type: 'finish',
  no,
  seed: 1,
  heat: 0,
  grow: true,
  normal: p(0, 0, 1),
});
const remove = (t: number, no: number): PerfEvent => ({ t, type: 'remove', no });

test('release 取 lift／finish／remove 最早的', () => {
  const plan = buildFollowPlan(
    [
      down(0, 1),
      lift(500, 1),
      finish(900, 1),
      down(1000, 2),
      finish(1200, 2),
      remove(1300, 2),
      down(2000, 3),
      remove(2100, 3),
      down(3000, 4),
    ],
    5000,
  );
  const rel = Object.fromEntries(plan.strokes.map((s) => [s.no, s.release]));
  expect(rel).toEqual({ 1: 500, 2: 1200, 4: 5000 });
});

test('放開後的 seg 不算筆尖', () => {
  const plan = buildFollowPlan(
    [down(0, 1), seg(100, 1, p(1)), lift(200, 1), seg(300, 1, p(9), false)],
    1000,
  );
  expect(plan.strokes[0].tips).toEqual([{ t: 100, b: p(1) }]);
});

test('沒有 seg 的筆焦點是下筆點', () => {
  const plan = buildFollowPlan([down(0, 1, p(2)), lift(200, 1)], 1000);
  expect(rawFocusAt(plan, 50, 1)).toEqual(p(2));
});

test('follow 決定在下筆點和筆尖之間', () => {
  const plan = buildFollowPlan([down(0, 1), seg(100, 1, p(4)), lift(200, 1)], 1000);
  expect(rawFocusAt(plan, 150, 0)?.x).toBeCloseTo(0);
  expect(rawFocusAt(plan, 150, 0.5)?.x).toBeCloseTo(2);
  expect(rawFocusAt(plan, 150, 1)?.x).toBeCloseTo(4);
});

test('沒在畫時停在上一筆放開那一刻；第一筆以前是 null', () => {
  const plan = buildFollowPlan([down(10, 1), seg(100, 1, p(4)), lift(200, 1)], 9000);
  expect(rawFocusAt(plan, 5000, 1)?.x).toBeCloseTo(4);
  expect(rawFocusAt(plan, 5, 1)).toBeNull();
});

test('平滑取前後平均', () => {
  const plan = buildFollowPlan([down(0, 1), seg(1000, 1, p(10)), lift(3000, 1)], 5000);
  expect(focusAt(plan, 1000, 1, 0)?.x).toBeCloseTo(10);
  const x = focusAt(plan, 1000, 1, 1)?.x ?? Number.NaN;
  expect(x).toBeGreaterThan(0);
  expect(x).toBeLessThan(10);
  expect(focusAt(plan, 1000, 1, 1)).toEqual(focusAt(plan, 1000, 1, 1));
});
