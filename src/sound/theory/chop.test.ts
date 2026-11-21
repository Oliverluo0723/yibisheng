import { expect, test } from 'vitest';
import { CHOP_DENSITY, CHOP_SLICES, CHOP_STEPS, chopPattern, mutateChop } from './chop';

const hits = (p: readonly unknown[], bar: number) =>
  p.slice(bar * 16, bar * 16 + 16).filter((s) => s !== null).length;

test('同一個 seed、同一個密度永遠同一份；長度 32', () => {
  expect(chopPattern(7, 0.85)).toEqual(chopPattern(7, 0.85));
  expect(chopPattern(7, 0.85)).not.toEqual(chopPattern(8, 0.85));
  expect(chopPattern(7, 0.85).length).toBe(CHOP_STEPS);
});

test('醞釀的密度：每小節 1–2 下，不連打，多在反拍', () => {
  let offbeat = 0;
  let total = 0;
  for (let seed = 1; seed <= 50; seed++) {
    const p = chopPattern(seed, CHOP_DENSITY.brew);
    for (const bar of [0, 1]) {
      expect(hits(p, bar)).toBeGreaterThanOrEqual(1);
      expect(hits(p, bar)).toBeLessThanOrEqual(2);
    }
    p.forEach((s, i) => {
      if (!s) return;
      total++;
      if (i % 4 === 2) offbeat++;
      expect(p[(i + 1) % CHOP_STEPS]).toBe(null);
    });
  }
  expect(offbeat / total).toBeGreaterThan(0.6);
});

test('推高的密度：每小節 6–10 下，有連打（同一片連續、音量遞減）', () => {
  let rolls = 0;
  for (let seed = 1; seed <= 50; seed++) {
    const p = chopPattern(seed, CHOP_DENSITY.surge);
    for (const bar of [0, 1]) {
      expect(hits(p, bar)).toBeGreaterThanOrEqual(6);
      expect(hits(p, bar)).toBeLessThanOrEqual(10);
    }
    for (let i = 0; i < CHOP_STEPS - 1; i++) {
      const a = p[i];
      const b = p[i + 1];
      if (a && b && a.slice === b.slice && b.gainDb < a.gainDb) rolls++;
    }
  }
  expect(rolls).toBeGreaterThan(50);
});

test('slice 在 0..5、gainDb 不大於 0 也不小於 −12；密度超出範圍會夾住', () => {
  for (const d of [-1, 0, 0.5, 1, 5]) {
    for (const s of chopPattern(3, d)) {
      if (!s) continue;
      expect(Number.isInteger(s.slice) && s.slice >= 0 && s.slice < CHOP_SLICES).toBe(true);
      expect(s.gainDb).toBeLessThanOrEqual(0);
      expect(s.gainDb).toBeGreaterThanOrEqual(-12);
    }
    expect(hits(chopPattern(3, d), 0)).toBeGreaterThanOrEqual(1);
    expect(hits(chopPattern(3, d), 0)).toBeLessThanOrEqual(12);
  }
});

test('變異：有改但只改一部分，每小節下數不變', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const p = chopPattern(seed, CHOP_DENSITY.surge);
    const q = mutateChop(p, seed + 100);
    expect(q).not.toEqual(p);
    const same = p.filter((s, i) => JSON.stringify(s) === JSON.stringify(q[i])).length;
    expect(same).toBeGreaterThanOrEqual(CHOP_STEPS / 2);
    expect(hits(q, 0)).toBe(hits(p, 0));
    expect(hits(q, 1)).toBe(hits(p, 1));
    expect(mutateChop(p, seed + 100)).toEqual(q);
  }
});
