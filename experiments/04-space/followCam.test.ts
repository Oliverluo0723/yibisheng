import { expect, test } from 'vitest';
import type { V3 } from '../../src/growth/branching3d';
import {
  buildFollowPlan,
  type FollowCamParams,
  focusAt,
  followCameraAt,
  followPose,
  type Pose,
  playEnd,
  rawFocusAt,
  settleWeight,
  weightAt,
} from './followCam';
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

const prm: FollowCamParams = {
  enabled: true,
  push: 0.5,
  inSec: 1,
  outSec: 2,
  holdSec: 1,
  follow: 1,
  smoothSec: 0,
};
const one = buildFollowPlan([down(0, 1), lift(5000, 1)], 9000);

test('沒有筆時 w 是 0', () => {
  const empty = buildFollowPlan([], 1000);
  for (const t of [0, 500, 1000]) expect(weightAt(empty, t, prm)).toBe(0);
});

test('進、等、出的時間點', () => {
  expect(weightAt(one, 0, prm)).toBe(0);
  const rising = weightAt(one, 500, prm);
  expect(rising).toBeGreaterThan(0);
  expect(rising).toBeLessThan(1);
  for (const t of [1000, 3000, 6000]) expect(weightAt(one, t, prm)).toBe(1);
  const falling = weightAt(one, 7000, prm);
  expect(falling).toBeGreaterThan(0);
  expect(falling).toBeLessThan(1);
  for (const t of [8000, 9000]) expect(weightAt(one, t, prm)).toBe(0);
});

test('holdSec 內接起來的兩筆 w 不退', () => {
  const two = buildFollowPlan([down(0, 1), lift(5000, 1), down(5800, 2), lift(9000, 2)], 12000);
  for (let t = 5000; t <= 9000; t += 50) expect(weightAt(two, t, prm)).toBe(1);
});

test('短筆 w 連續', () => {
  // 不等（holdSec 0）：升到一半就開始退，w 到不了 1
  const tapPrm = { ...prm, holdSec: 0 };
  const tap = buildFollowPlan([down(0, 1), lift(50, 1)], 5000);
  let prev = weightAt(tap, 0, tapPrm);
  let max = prev;
  for (let t = 1; t <= 4000; t++) {
    const w = weightAt(tap, t, tapPrm);
    expect(Math.abs(w - prev)).toBeLessThan(0.01);
    prev = w;
    max = Math.max(max, w);
  }
  expect(max).toBeGreaterThan(0);
  expect(max).toBeLessThan(1);
});

const base: Pose = { p: p(0, 0, 4), target: O };

test('enabled false 時 w 是 0，鏡頭等於記錄', () => {
  const off = { ...prm, enabled: false };
  expect(weightAt(one, 3000, off)).toBe(0);
  expect(followCameraAt(one, base, 3000, off, 1).pose).toEqual(base);
});

test('followCameraAt 在一筆中間推近到焦點', () => {
  const plan = buildFollowPlan([down(0, 1, p(1)), lift(5000, 1)], 9000);
  const r = followCameraAt(plan, base, 3000, prm, 1);
  expect(r.w).toBe(1);
  expect(r.pose.target).toEqual(p(1));
  expect(r.pose.p.z).toBeCloseTo(2);
});

test('playEnd 多播到鏡頭退完', () => {
  const plan = buildFollowPlan([down(0, 1), lift(5000, 1)], 5500);
  expect(playEnd(plan, 5500, prm)).toBe(8000);
  expect(playEnd(plan, 10000, prm)).toBe(10000);
  expect(playEnd(plan, 5500, { ...prm, enabled: false })).toBe(5500);
  expect(playEnd(buildFollowPlan([], 5500), 5500, prm)).toBe(5500);
});

test('followPose 沿記錄的視角推近', () => {
  const f = p(1);
  const full = followPose(base, f, 1, 0.5, 1);
  expect(full.target).toEqual(p(1));
  expect(full.p.x).toBeCloseTo(1);
  expect(full.p.z).toBeCloseTo(2);
  expect(followPose(base, f, 0, 0.5, 1)).toEqual(base);
  const noPush = followPose(base, f, 1, 0, 1);
  expect(noPush.target).toEqual(p(1));
  expect(noPush.p.z).toBeCloseTo(4);
  expect(followPose(base, f, 1, 0.9, 1).p.z).toBeCloseTo(1);
  expect(followPose(base, null, 1, 0.5, 1).target).toEqual(O);
  const flat: Pose = { p: O, target: O };
  const r = followPose(flat, f, 1, 0.5, 1);
  expect(r).toEqual(flat);
});

test('settleWeight 在 outSec 內降到 0', () => {
  expect(settleWeight(0.8, 0, 2)).toBeCloseTo(0.8);
  const mid = settleWeight(0.8, 1000, 2);
  expect(mid).toBeGreaterThan(0);
  expect(mid).toBeLessThan(0.8);
  expect(settleWeight(0.8, 2000, 2)).toBe(0);
});

test('換筆時焦點平順移過去，不一格一格跳', () => {
  // 前一筆停在 x = −0.5，0.3 秒後下一筆從 x = 1 開始；平滑 0.6 秒
  const plan = buildFollowPlan(
    [down(0, 1, p(-0.5)), lift(1000, 1), down(1300, 2, p(1)), lift(3000, 2)],
    5000,
  );
  const frame = 1000 / 60;
  const limit = (1.5 * frame) / 600 + 1e-9; // 距離 × 一格 ÷ 平滑長度
  let prev = focusAt(plan, 900, 1, 0.6)?.x ?? Number.NaN;
  for (let t = 900 + frame; t <= 2000; t += frame) {
    const x = focusAt(plan, t, 1, 0.6)?.x ?? Number.NaN;
    expect(Math.abs(x - prev)).toBeLessThanOrEqual(limit);
    prev = x;
  }
  expect(prev).toBeCloseTo(1);
});

test('同一份 plan 反覆算、換了 holdSec，結果都跟第一次一樣', () => {
  const plan = buildFollowPlan([down(0, 1), lift(5000, 1), down(7000, 2), lift(8000, 2)], 9000);
  const end = playEnd(plan, 9000, prm);
  expect(playEnd(plan, 9000, prm)).toBe(end);
  expect(weightAt(plan, 3000, prm)).toBe(1);
  expect(weightAt(plan, 7500, prm)).toBeGreaterThan(0);
  // holdSec 3：兩筆接成一段，6000 時還推近著
  const long = { ...prm, holdSec: 3 };
  expect(weightAt(plan, 6500, long)).toBe(1);
  expect(weightAt(plan, 6500, prm)).toBeLessThan(1);
  expect(playEnd(plan, 9000, long)).toBe(8000 + 3000 + 2000);
});
