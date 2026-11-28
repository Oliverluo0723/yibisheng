import { expect, test } from 'vitest';
import {
  defaultSweepOpts,
  PlantSweep,
  PlantWither,
  sweepDelayMs,
  sweepTargets,
  WitherClock,
} from './wither';

test('寬限內不走；寬限後、熱度低才走', () => {
  const c = new WitherClock();
  c.activity(0);
  for (let t = 100; t <= 25000; t += 100) c.tick(t, 0);
  expect(c.seconds).toBe(0);
  for (let t = 25100; t <= 35000; t += 100) c.tick(t, 0);
  expect(c.seconds).toBeCloseTo(10, 1);
});

test('熱度 ≥ 門檻就停', () => {
  const c = new WitherClock();
  c.activity(0);
  for (let t = 100; t <= 60000; t += 100) c.tick(t, 0.5);
  expect(c.seconds).toBe(0);
});

test('活動會把寬限重算，D 不倒退', () => {
  const c = new WitherClock();
  c.activity(0);
  for (let t = 100; t <= 40000; t += 100) c.tick(t, 0);
  const d = c.seconds;
  expect(d).toBeGreaterThan(0);
  c.activity(40000);
  for (let t = 40100; t <= 60000; t += 100) c.tick(t, 0);
  expect(c.seconds).toBe(d);
});

test('一次 tick 最多算 100 ms（分頁回來不暴衝）', () => {
  const c = new WitherClock();
  c.activity(0);
  c.tick(100, 0);
  c.tick(30000, 0);
  c.tick(300000, 0);
  expect(c.seconds).toBeLessThanOrEqual(0.2);
});

test('每株從出生算、只增不減、手動取大', () => {
  const p = new PlantWither(10);
  expect(p.update(10, 100, 0)).toBe(0);
  expect(p.update(60, 100, 0)).toBeCloseTo(0.5);
  expect(p.update(60, 300, 0)).toBeCloseTo(0.5); // 全枯秒數拉大也不退
  expect(p.update(60, 100, 0.8)).toBeCloseTo(0.8);
  expect(p.update(60, 100, 0)).toBeCloseTo(0.8);
  expect(p.update(500, 100, 0)).toBe(1);
  expect(p.value).toBe(1);
});

const SWEEP = { leadMs: 600, staggerMs: 1500, durationMs: 3500 };

test('一拍枯園：錯開多久跟種子綁，同一顆種子永遠一樣，落在 0..stagger', () => {
  const seeds = [1, 2, 3, 42, 123456789, 0xffffffff];
  for (const s of seeds) {
    const d = sweepDelayMs(s, 1500);
    expect(d).toBe(sweepDelayMs(s, 1500));
    expect(d).toBeGreaterThanOrEqual(0);
    expect(d).toBeLessThan(1500);
  }
  // 不會全部齊步
  expect(new Set(seeds.map((s) => Math.round(sweepDelayMs(s, 1500)))).size).toBeGreaterThan(3);
  expect(sweepDelayMs(7, 0)).toBe(0);
});

test('一拍枯園：空一拍、錯開之後才起步，從當時的值平滑走到 1，只增不減', () => {
  const p = new PlantSweep(0.2, 1000, 42, SWEEP);
  const start = p.startMs;
  expect(start).toBeGreaterThanOrEqual(1000 + 600);
  expect(start).toBeLessThan(1000 + 600 + 1500);
  // 起步前停在原本的值
  expect(p.value(1000)).toBeCloseTo(0.2);
  expect(p.value(start)).toBeCloseTo(0.2);
  let prev = 0.2;
  for (let t = start; t <= start + 3500; t += 50) {
    const w = p.value(t);
    expect(w).toBeGreaterThanOrEqual(prev - 1e-12);
    prev = w;
  }
  expect(p.value(start + 3500)).toBe(1);
  expect(p.value(start + 60000)).toBe(1);
  // 不是一下全掉：走到一半的時候大約在中間
  expect(p.value(start + 1750)).toBeCloseTo(0.6, 1);
});

test('一拍枯園：最晚的一株約 5–6 秒內枯完（預設）', () => {
  let latest = 0;
  for (let s = 1; s < 200; s++) {
    const p = new PlantSweep(0, 0, s * 7919, defaultSweepOpts);
    latest = Math.max(latest, p.startMs + defaultSweepOpts.durationMs);
  }
  expect(latest).toBeGreaterThan(4500);
  expect(latest).toBeLessThanOrEqual(6000);
});

test('一拍枯園：已經枯完的不受影響；本來就枯到一半的接著走', () => {
  const done = new PlantSweep(1, 0, 3, SWEEP);
  expect(done.value(0)).toBe(1);
  expect(done.value(99999)).toBe(1);
});

test('一拍枯園：空的、全枯了、或都正在枯 → 沒有對象', () => {
  expect(sweepTargets([])).toEqual([]);
  expect(
    sweepTargets([
      { wither: 1, swept: false },
      { wither: 1, swept: false },
    ]),
  ).toEqual([]);
  expect(sweepTargets([{ wither: 0.5, swept: true }])).toEqual([]);
  expect(
    sweepTargets([
      { wither: 1, swept: false },
      { wither: 0.3, swept: false },
      { wither: 0, swept: true },
      { wither: 0, swept: false },
    ]),
  ).toEqual([1, 3]);
});
