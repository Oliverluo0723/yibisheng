import { expect, test } from 'vitest';
import { ClapDetector, type ClapResult, defaultClap, type Palm } from './clap';

// 用假的手掌軌跡確認判斷沒寫反。手掌大小 0.1，30 fps。
const SIZE = 0.1;
const FRAME = 33;
const pair = (gap: number, size = SIZE, y = 0.5): Palm[] => [
  { x: 0.6 - (gap * size) / 2, y, size },
  { x: 0.6 + (gap * size) / 2, y, size },
];

/** 把一串「兩手距離」（null = 追丟，只剩一隻或沒有）餵進去，收集結果 */
function runClap(
  gaps: (number | null)[],
  d = new ClapDetector(),
  t0 = 0,
  size = SIZE,
): (ClapResult & { at: number })[] {
  const out: (ClapResult & { at: number })[] = [];
  gaps.forEach((g, i) => {
    const t = t0 + i * FRAME;
    const r = d.frame(t, g === null ? [] : pair(g, size), defaultClap());
    if (r) out.push({ ...r, at: t });
  });
  return out;
}

const fired = (r: ClapResult[]) => r.filter((x) => x.fired);

test('快速合起來：算一次拍手（看到合起來）', () => {
  const r = runClap([4, 4, 3.2, 2.2, 1.2, 0.4, 0.3, 0.3]);
  expect(fired(r)).toHaveLength(1);
  expect(r[0]?.how).toBe('touch');
});

test('靠攏途中追丟：也算', () => {
  const r = runClap([4, 4, 3.2, 2.4, 1.6, null, null, null]);
  expect(fired(r)).toHaveLength(1);
  expect(r[0]?.how).toBe('lost');
});

test('startedAt 是這一下開始靠攏的那一格（兩手最開的時候）', () => {
  // 前面兩手停著不動，第 6 格（t = 165）開始靠攏
  const r = runClap([3, 3, 3, 3, 3, 3.3, 2.4, 1.4, 0.4]);
  expect(fired(r)).toHaveLength(1);
  expect(r[0]?.startedAt).toBe(5 * FRAME);
});

test('離鏡頭遠近不影響：手掌小一半、動作一樣，結果一樣', () => {
  const gaps = [4, 4, 3.2, 2.2, 1.2, 0.4, 0.3];
  const near = runClap(gaps, new ClapDetector(), 0, 0.12);
  const far = runClap(gaps, new ClapDetector(), 0, 0.06);
  expect(fired(near)).toHaveLength(1);
  expect(fired(far)).toHaveLength(1);
  expect(far[0]?.speed).toBeCloseTo(near[0]?.speed ?? 0);
});

test('慢慢靠在一起：不算，而且只回報一次', () => {
  const gaps = Array.from({ length: 40 }, (_, i) => Math.max(0.3, 4 - i * 0.1));
  const r = runClap(gaps);
  expect(fired(r)).toHaveLength(0);
  expect(r.length).toBeLessThanOrEqual(1);
});

test('合著不動不會一直認；分開再拍才認第二次', () => {
  const d = new ClapDetector();
  const clap = [4, 3.2, 2.2, 1.2, 0.4];
  const hold = Array.from({ length: 30 }, () => 0.3);
  const apart = [1, 2, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4];
  const r = runClap([...clap, ...hold, ...apart, ...clap], d);
  expect(fired(r)).toHaveLength(2);
});

test('合起來後沒分開、再追丟又看到：不會再認', () => {
  const d = new ClapDetector();
  const r = runClap([4, 3.2, 2.2, 1.2, 0.4, null, null, 0.5, 0.4, null, null, 0.4], d);
  expect(fired(r)).toHaveLength(1);
});

test('兩手分開、一隻手離開畫面：不算', () => {
  const r = runClap([1.5, 2, 2.6, 3.2, null, null, null]);
  expect(r).toHaveLength(0);
});

test('兩手很快靠近但停在半路（畫畫、轉畫面時兩手各自動）：不算', () => {
  const r = runClap([5, 5, 4, 3, 2.2, 2.1, 2.1, 2.1, 2.1, 2.1]);
  expect(fired(r)).toHaveLength(0);
});

test('兩手還很遠就追丟一隻：不算（只有正要合起來時追丟才算）', () => {
  const r = runClap([7, 7, 6, 5, 4, null, null, null]);
  expect(fired(r)).toHaveLength(0);
});

test('只看到一隻手：不會認', () => {
  const d = new ClapDetector();
  for (let i = 0; i < 30; i++) {
    expect(d.frame(i * FRAME, [{ x: 0.5 - i * 0.02, y: 0.5, size: SIZE }], defaultClap())).toBe(
      null,
    );
  }
});
