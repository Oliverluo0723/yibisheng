import { expect, test } from 'vitest';
import { OneEuro } from './oneEuro';

/** 固定種子的雜訊（±amp） */
function noise(seed: number, amp: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return (s / 4294967296 - 0.5) * 2 * amp;
  };
}

test('第一個值原樣通過；不動就一直是那個值', () => {
  const f = new OneEuro(1, 5);
  expect(f.filter(0.3, 0)).toBe(0.3);
  for (let t = 33; t < 1000; t += 33) expect(f.filter(0.3, t)).toBeCloseTo(0.3);
});

test('手不動時把抖動壓小', () => {
  const f = new OneEuro(1.2, 6);
  const n = noise(7, 0.005);
  let maxRaw = 0;
  let maxOut = 0;
  for (let k = 0; k < 120; k++) {
    const raw = 0.5 + n();
    const out = f.filter(raw, k * 33);
    if (k > 20) {
      maxRaw = Math.max(maxRaw, Math.abs(raw - 0.5));
      maxOut = Math.max(maxOut, Math.abs(out - 0.5));
    }
  }
  expect(maxOut).toBeLessThan(maxRaw * 0.5);
});

test('快速移動時延遲比沒有 beta 小', () => {
  const lagAfter = (beta: number) => {
    const f = new OneEuro(1.2, beta);
    let out = 0;
    // 每秒 1 個畫面寬的等速移動
    for (let k = 0; k < 30; k++) out = f.filter(k * 0.033, k * 33);
    return 29 * 0.033 - out;
  };
  expect(lagAfter(6)).toBeLessThan(lagAfter(0) * 0.5);
});

test('reset 之後下一個值原樣通過', () => {
  const f = new OneEuro(1, 5);
  f.filter(0.1, 0);
  f.filter(0.2, 33);
  f.reset();
  expect(f.filter(0.9, 66)).toBe(0.9);
});
