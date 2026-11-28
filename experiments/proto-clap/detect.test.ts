import { expect, test } from 'vitest';
import {
  ClapDetector,
  type ClapResult,
  defaultClap,
  defaultPress,
  type Palm,
  PressDetector,
} from './detect';

// 草稿的最小檢查：用假的手掌軌跡確認判斷沒寫反。手掌大小 0.1，30 fps。
const SIZE = 0.1;
const FRAME = 33;
const pair = (gap: number, y = 0.5): Palm[] => [
  { x: 0.6 - (gap * SIZE) / 2, y, size: SIZE },
  { x: 0.6 + (gap * SIZE) / 2, y, size: SIZE },
];

/** 把一串「兩手距離」（null = 追丟）餵進去，收集結果 */
function runClap(gaps: (number | null)[], d = new ClapDetector(), t0 = 0): ClapResult[] {
  const out: ClapResult[] = [];
  gaps.forEach((g, i) => {
    const r = d.frame(t0 + i * FRAME, g === null ? [] : pair(g), defaultClap());
    if (r) out.push(r);
  });
  return out;
}

test('快速合起來：算一次拍手', () => {
  const r = runClap([4, 4, 3.2, 2.2, 1.2, 0.4, 0.3, 0.3]);
  expect(r.filter((x) => x.fired)).toHaveLength(1);
  expect(r[0]?.how).toBe('touch');
});

test('靠攏途中追丟：也算', () => {
  const r = runClap([4, 4, 3.2, 2.4, 1.6, null, null, null]);
  expect(r.filter((x) => x.fired)).toHaveLength(1);
  expect(r[0]?.how).toBe('lost');
});

test('慢慢靠在一起：不算，而且只回報一次', () => {
  const gaps = Array.from({ length: 40 }, (_, i) => Math.max(0.3, 4 - i * 0.1));
  const r = runClap(gaps);
  expect(r.filter((x) => x.fired)).toHaveLength(0);
  expect(r.length).toBeLessThanOrEqual(1);
});

test('合著不動不會一直認；分開再拍才認第二次', () => {
  const d = new ClapDetector();
  const clap = [4, 3.2, 2.2, 1.2, 0.4];
  const hold = Array.from({ length: 30 }, () => 0.3);
  const apart = [1, 2, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4];
  const r = runClap([...clap, ...hold, ...apart, ...clap], d);
  expect(r.filter((x) => x.fired)).toHaveLength(2);
});

test('兩手分開、一隻手離開畫面：不算', () => {
  const r = runClap([1.5, 2, 2.6, 3.2, null, null, null]);
  expect(r).toHaveLength(0);
});

test('雙手一起往下：算一次；只有一隻手往下不算', () => {
  const cfg = defaultPress();
  const d = new PressDetector();
  let hits = 0;
  for (let i = 0; i < 15; i++) {
    const y = 0.2 + Math.min(i, 10) * 0.035;
    if (d.frame(i * FRAME, pair(4, y), true, cfg)) hits++;
  }
  expect(hits).toBe(1);

  const one = new PressDetector();
  let oneHits = 0;
  for (let i = 0; i < 15; i++) {
    const palms = pair(4, 0.2);
    (palms[0] as Palm).y = 0.2 + Math.min(i, 10) * 0.035;
    if (one.frame(i * FRAME, palms, true, cfg)) oneHits++;
  }
  expect(oneHits).toBe(0);
});
