import { expect, test } from 'vitest';
import {
  ACCENT,
  BACKBEAT_STEPS,
  backbeatAt,
  FILL_COUNT,
  type Hit,
  lowHits,
  PATTERNS,
  VARIANT_COUNT,
  WEAK,
} from './patterns';

const steps = (h: Hit[]) => h.map((x) => x.step);

test('滾：一般小節 10 下，重音在 0、8', () => {
  const h = lowHits(PATTERNS.roll, 0, 2);
  expect(steps(h)).toEqual([0, 2, 3, 5, 6, 8, 10, 11, 13, 14]);
  expect(h.filter((x) => x.vel === ACCENT).map((x) => x.step)).toEqual([0, 8]);
});

test('滾：第 4 小節後半換成 fill', () =>
  expect(steps(lowHits(PATTERNS.roll, 3, 2))).toEqual([
    0, 2, 3, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15,
  ]));

test('沉：一般小節 3 下；第 4 小節後半 8、12、14、15', () => {
  expect(steps(lowHits(PATTERNS.sink, 1, 2))).toEqual([0, 8, 14]);
  expect(steps(lowHits(PATTERNS.sink, 3, 2))).toEqual([0, 8, 12, 14, 15]);
});

test('層 3 多補弱音，格子空著才補', () => {
  expect(steps(lowHits(PATTERNS.sink, 0, 3))).toEqual([0, 6, 8, 11, 14]);
  expect(steps(lowHits(PATTERNS.roll, 0, 3))).toEqual([0, 2, 3, 5, 6, 7, 8, 10, 11, 13, 14, 15]);
  // 第 4 小節的第 15 格已經有 fill，不重複
  expect(steps(lowHits(PATTERNS.roll, 3, 3)).filter((s) => s === 15)).toHaveLength(1);
});

test('層 1 只有第一拍一下重音；無聲什麼都沒有', () => {
  expect(lowHits(PATTERNS.roll, 2, 1)).toEqual([{ step: 0, vel: ACCENT }]);
  expect(lowHits(PATTERNS.roll, 0, 0)).toEqual([]);
});

test('反拍在第 4、12 格，層 2 以上', () => {
  expect(BACKBEAT_STEPS).toEqual([4, 12]);
  expect([0, 4, 8, 12].map((s) => backbeatAt(2, s))).toEqual([false, true, false, true]);
  expect(backbeatAt(3, 12)).toBe(true);
  expect(backbeatAt(1, 4)).toBe(false);
});

test('型的速度與長度', () => {
  expect([PATTERNS.roll.bpm, PATTERNS.roll.lenMul]).toEqual([100, 1]);
  expect([PATTERNS.sink.bpm, PATTERNS.sink.lenMul]).toEqual([80, 1.8]);
});

test('回傳的是新的陣列，改了不影響型的資料', () => {
  const h = lowHits(PATTERNS.roll, 0, 2);
  h.length = 0;
  expect(lowHits(PATTERNS.roll, 0, 2)).toHaveLength(10);
});

// ---- 演出：每個型一組變體與 fill（ritual-show 設計 §4.2） ----

const sum = (h: readonly Hit[]) => h.reduce((a, x) => a + x.vel, 0);

test('每個型 5 個一般小節的變體、3 個 fill；基本的那一個就是原本的 bar、fill', () => {
  for (const p of Object.values(PATTERNS)) {
    expect(p.variants).toHaveLength(VARIANT_COUNT);
    expect(p.fills).toHaveLength(FILL_COUNT);
    expect(p.variants[p.base]).toEqual(p.bar);
    expect(p.fills[0]).toEqual(p.fill);
  }
  expect([VARIANT_COUNT, FILL_COUNT]).toEqual([5, 3]);
  // 滾：原本的 bar 是次密；沉：照它疏的性格放在中間
  expect([PATTERNS.roll.base, PATTERNS.sink.base]).toEqual([3, 2]);
});

test('每個變體與 fill：格子在 0–15、不重複、照順序，至少一個重音；fill 只在第 8–15 格', () => {
  for (const p of Object.values(PATTERNS)) {
    for (const v of [...p.variants, ...p.fills]) {
      const s = steps([...v]);
      expect(s.every((x) => Number.isInteger(x) && x >= 0 && x <= 15)).toBe(true);
      expect(s).toEqual([...new Set(s)].sort((a, b) => a - b));
      expect(v.some((h) => h.vel === ACCENT)).toBe(true);
      expect(v.every((h) => h.vel === ACCENT || h.vel === WEAK)).toBe(true);
    }
    for (const f of p.fills) expect(f.every((h) => h.step >= 8)).toBe(true);
    // 三個 fill 彼此不同
    expect(new Set(p.fills.map((f) => JSON.stringify(f))).size).toBe(FILL_COUNT);
  }
});

test('五個變體由疏到密：力度加總嚴格遞增、下數不減少', () => {
  for (const p of Object.values(PATTERNS)) {
    const sums = p.variants.map(sum);
    const counts = p.variants.map((v) => v.length);
    for (let i = 1; i < sums.length; i++) {
      expect(sums[i] as number).toBeGreaterThan((sums[i - 1] as number) + 0.4);
      expect(counts[i] as number).toBeGreaterThanOrEqual(counts[i - 1] as number);
    }
  }
});

test('沉的每個變體都比滾的同一號疏', () => {
  PATTERNS.sink.variants.forEach((v, i) => {
    expect(sum(v)).toBeLessThan(sum(PATTERNS.roll.variants[i] ?? []));
  });
});

test('至少兩個變體把第二個重音移到第 8 格以外', () => {
  for (const p of Object.values(PATTERNS)) {
    const moved = p.variants.filter((v) => {
      const acc = v.filter((h) => h.vel === ACCENT).map((h) => h.step);
      return acc.length >= 2 && acc[1] !== 8;
    });
    expect(moved.length).toBeGreaterThanOrEqual(2);
  }
});

test('lowHits 用指定的變體與 fill；沒指定＝基本的（原本的行為）', () => {
  const r = PATTERNS.roll;
  expect(lowHits(r, 0, 2)).toEqual(lowHits(r, 0, 2, r.base, 0));
  expect(lowHits(r, 1, 2, 0)).toEqual([...(r.variants[0] ?? [])]);
  // 第 4 小節：前半是變體、後半換成第 2 個 fill
  const v1 = r.variants[1] ?? [];
  const f2 = r.fills[2] ?? [];
  expect(lowHits(r, 3, 2, 1, 2)).toEqual([...v1.filter((h) => h.step < 8), ...f2]);
  // 層 3 的補弱音照舊：格子空著才補
  const s = PATTERNS.sink;
  const v0 = steps([...(s.variants[0] ?? [])]);
  const full = steps(lowHits(s, 0, 3, 0));
  expect(full).toEqual([...new Set([...v0, ...s.extra])].sort((a, b) => a - b));
  // 層 1 不看變體
  expect(lowHits(r, 0, 1, 4, 1)).toEqual([{ step: 0, vel: ACCENT }]);
});

test('lowHits：變體或 fill 編號超出範圍時用基本的', () => {
  const r = PATTERNS.roll;
  expect(lowHits(r, 3, 2, 99, -1)).toEqual(lowHits(r, 3, 2));
  expect(lowHits(r, 3, 2, Number.NaN, Number.NaN)).toEqual(lowHits(r, 3, 2));
});
