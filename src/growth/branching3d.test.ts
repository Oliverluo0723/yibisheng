import { expect, test } from 'vitest';
import {
  cross,
  defaultGrowth3DParams,
  dot,
  len,
  Plant3D,
  perpendicular,
  rotate,
  TICK_MS,
  type V3,
  v3,
} from './branching3d';

const stroke: V3[] = Array.from({ length: 20 }, (_, i) => v3(-0.5 + i * 0.05, 0, 0));
const VIEW = v3(0, 0, 1);

function grow(p: Plant3D, ms: number) {
  for (let t = 0; t < ms; t += TICK_MS) p.step(TICK_MS);
}

test('vector helpers', () => {
  const a = v3(1, 0, 0);
  const r = rotate(a, v3(0, 0, 1), Math.PI / 2);
  expect(r.x).toBeCloseTo(0);
  expect(r.y).toBeCloseTo(1);
  const n = perpendicular(v3(0, 1, 0));
  expect(dot(n, v3(0, 1, 0))).toBeCloseTo(0);
  expect(len(n)).toBeCloseTo(1);
  expect(cross(v3(1, 0, 0), v3(0, 1, 0))).toEqual(v3(0, 0, 1));
});

test('same seed grows the same plant', () => {
  const a = new Plant3D(stroke, { ...defaultGrowth3DParams }, 42, VIEW);
  const b = new Plant3D(stroke, { ...defaultGrowth3DParams }, 42, VIEW);
  grow(a, 3000);
  grow(b, 3000);
  expect(a.segments.length).toBeGreaterThan(10);
  expect(a.segments).toEqual(b.segments);
  expect(a.leaves).toEqual(b.leaves);
});

test('branches leave the drawing plane when outOfPlane > 0', () => {
  const p = new Plant3D(stroke, { ...defaultGrowth3DParams, outOfPlane: 1 }, 7, VIEW);
  grow(p, 4000);
  const maxZ = Math.max(...p.segments.map((s) => Math.abs(s.b.z)));
  expect(maxZ).toBeGreaterThan(0.05);
});

test('with no noise, no lean and an in-plane light, growth stays on the plane', () => {
  const p = new Plant3D(
    stroke,
    { ...defaultGrowth3DParams, outOfPlane: 0, noise: 0, branchChance: 0 },
    7,
    VIEW,
  );
  grow(p, 3000);
  for (const s of p.segments) expect(Math.abs(s.b.z)).toBeLessThan(1e-9);
});

test('respects maxDepth and maxTips, then dies and leaves a leaf on every tip', () => {
  const params = {
    ...defaultGrowth3DParams,
    branchChance: 1,
    maxDepth: 2,
    maxTips: 12,
    life: 2000,
  };
  const p = new Plant3D(stroke, params, 3, VIEW);
  let peak = 0;
  for (let t = 0; t < 2500; t += TICK_MS) {
    p.step(TICK_MS);
    peak = Math.max(peak, p.liveTips.length);
  }
  expect(peak).toBeLessThanOrEqual(12);
  expect(Math.max(...p.segments.map((s) => s.depth))).toBeLessThanOrEqual(2);
  expect(p.alive).toBe(false);
  expect(p.leaves.length).toBeGreaterThan(0);
});

test('leaves appear every leafEvery segments', () => {
  const p = new Plant3D(
    stroke,
    { ...defaultGrowth3DParams, branchChance: 0, leafEvery: 2 },
    9,
    VIEW,
  );
  grow(p, 3000);
  const perTip = p.segments.length / defaultGrowth3DParams.tipsPerStroke;
  const leavesPerTip = p.leaves.length / defaultGrowth3DParams.tipsPerStroke;
  expect(leavesPerTip).toBeGreaterThanOrEqual(Math.floor(perTip / 2) - 1);
  expect(leavesPerTip).toBeLessThanOrEqual(Math.ceil(perTip / 2) + 1);
});

// ---------- 舊的長法（reach = 0）一點都不能變：舊的演出檔靠它重播出一樣的植物 ----------
test('reach = 0：跟改版前長得一模一樣', () => {
  const p = new Plant3D(stroke, { ...defaultGrowth3DParams }, 42, VIEW);
  let events = 0;
  for (let t = 0; t < 7000; t += TICK_MS) events += p.step(TICK_MS).length;
  expect(p.segments.length).toBe(375);
  expect(p.leaves.length).toBe(226);
  expect(events).toBe(96);
  expect(p.segments.reduce((a, s) => a + s.b.x * 3 + s.b.y * 5 + s.b.z * 7, 0)).toBe(
    519.4563437300966,
  );
  expect(p.leaves.reduce((a, l) => a + l.size + l.pick + l.roll, 0)).toBe(3009.225589185663);
});

// ---------- 層次（reach > 0）：每支芽自己的伸展上限，越深越短，各自停 ----------
const layered = {
  ...defaultGrowth3DParams,
  reach: 0.3,
  reachDecay: 0.6,
  life: 60000,
};
const dist = (a: V3, b: V3) => len(v3(a.x - b.x, a.y - b.y, a.z - b.z));

/** 每支芽總共長了多長、在第幾層 */
function chains(p: Plant3D): { depth: number; length: number }[] {
  const m = new Map<number, { depth: number; length: number }>();
  for (const s of p.segments) {
    const c = m.get(s.tip) ?? { depth: s.depth, length: 0 };
    c.length += dist(s.a, s.b);
    m.set(s.tip, c);
  }
  return [...m.values()];
}

test('層次：每支芽不超過自己那一層的上限，越深越短', () => {
  const p = new Plant3D(stroke, { ...layered, branchChance: 0.3 }, 11, VIEW);
  grow(p, 60000);
  const cs = chains(p);
  expect(Math.max(...cs.map((c) => c.depth))).toBeGreaterThanOrEqual(2);
  for (const c of cs) {
    // 上限＝reach × reachDecay^層 × 最多 1.3 的隨機，再讓一格的步長
    expect(c.length).toBeLessThanOrEqual(0.3 * 0.6 ** c.depth * 1.3 + 0.01);
  }
  const longest = (d: number) => Math.max(...cs.filter((c) => c.depth === d).map((c) => c.length));
  expect(longest(1)).toBeLessThan(longest(0));
  expect(longest(2)).toBeLessThan(longest(1));
});

test('層次：芽各自停，不等生命結束；每支末端留一片葉', () => {
  const p = new Plant3D(stroke, layered, 5, VIEW);
  const ends: number[] = [];
  for (let t = 0; t < 60000 && p.alive; t += TICK_MS) {
    for (const e of p.step(TICK_MS)) if (e.kind === 'leaf') ends.push(e.age);
  }
  expect(p.alive).toBe(false);
  expect(p.age).toBeLessThan(layered.life / 2);
  expect(new Set(ends.map((a) => Math.round(a))).size).toBeGreaterThan(1);
  expect(ends.length).toBe(chains(p).length);
});

test('層次：快到底時放慢', () => {
  const p = new Plant3D(
    stroke,
    { ...layered, tipsPerStroke: 1, branchChance: 0, noise: 0, tropism: 0 },
    5,
    VIEW,
  );
  const steps: number[] = [];
  let last = p.liveTips[0]?.pos as V3;
  while (p.alive) {
    p.step(TICK_MS);
    const tip = p.liveTips[0];
    if (!tip) break;
    steps.push(dist(last, tip.pos));
    last = tip.pos;
  }
  expect(steps.length).toBeGreaterThan(20);
  expect(steps[steps.length - 1] as number).toBeLessThan((steps[0] as number) * 0.5);
});

test('層次：同一個種子長出同一株', () => {
  const a = new Plant3D(stroke, { ...layered, stagger: 1500, leafTaper: 0.5 }, 42, VIEW);
  const b = new Plant3D(stroke, { ...layered, stagger: 1500, leafTaper: 0.5 }, 42, VIEW);
  grow(a, 20000);
  grow(b, 20000);
  expect(a.segments.length).toBeGreaterThan(10);
  expect(a.segments).toEqual(b.segments);
  expect(a.leaves).toEqual(b.leaves);
});

test('錯開：起始芽不同時出發，但放開那一刻至少有一支在長，最後都長出來', () => {
  const p = new Plant3D(stroke, { ...layered, branchChance: 0, stagger: 3000 }, 8, VIEW);
  grow(p, 100);
  // 100 ms 還長不滿一段，出發了的芽：現在的位置離開了上一個節點
  const moving = p.liveTips.filter((t) => dist(t.pos, t.node) > 0).length;
  expect(moving).toBeGreaterThanOrEqual(1);
  expect(moving).toBeLessThan(4);
  expect(p.alive).toBe(true);
  grow(p, 60000);
  expect(chains(p).length).toBe(4);
});

test('葉往枝梢變小：leafTaper = 1 時每支芽後半的葉比前半小；0 時不變', () => {
  const sizes = (taper: number) => {
    const p = new Plant3D(
      stroke,
      { ...layered, branchChance: 0, leafEvery: 1, leafTaper: taper },
      21,
      VIEW,
    );
    grow(p, 60000);
    return p;
  };
  const tapered = sizes(1);
  const byTip = new Map<number, number[]>();
  for (const l of tapered.leaves) byTip.set(l.tip, [...(byTip.get(l.tip) ?? []), l.size]);
  const mean = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
  let first = 0;
  let second = 0;
  for (const xs of byTip.values()) {
    const half = Math.floor(xs.length / 2);
    first += mean(xs.slice(0, half));
    second += mean(xs.slice(half));
  }
  expect(second).toBeLessThan(first * 0.8);
  for (const l of sizes(0).leaves) {
    expect(l.size).toBeGreaterThanOrEqual(0.6);
    expect(l.size).toBeLessThanOrEqual(1.2);
  }
});

test('長到幾成：從 0 開始、只增不減、長完是 1', () => {
  for (const params of [layered, { ...defaultGrowth3DParams, life: 3000 }]) {
    const p = new Plant3D(stroke, params, 4, VIEW);
    expect(p.progress).toBe(0);
    let prev = 0;
    let mid = false;
    while (p.alive) {
      p.step(TICK_MS);
      expect(p.progress).toBeGreaterThanOrEqual(prev);
      prev = p.progress;
      if (prev > 0.3 && prev < 0.7) mid = true;
    }
    expect(mid).toBe(true);
    expect(p.progress).toBe(1);
  }
});

test('長到幾成：舊的長法就是年齡除以生命', () => {
  const p = new Plant3D(stroke, { ...defaultGrowth3DParams, life: 4000 }, 4, VIEW);
  grow(p, 1000);
  expect(p.progress).toBeCloseTo(p.age / 4000, 10);
});
