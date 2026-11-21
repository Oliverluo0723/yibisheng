import { expect, test } from 'vitest';
import { defaultStageOpts, StageMachine } from './stage';

const T = 0.6;
const mk = (r = 0) => new StageMachine(() => r, { ...defaultStageOpts });
const bars = (m: StageMachine, n: number, h: number, t = T) => {
  const seen: string[] = [];
  for (let i = 0; i < n; i++) {
    const s = m.bar(h, t);
    if (s) seen.push(s);
  }
  return seen;
};

test('一開始是靜；沒放筆、熱度是 0 時一直是靜', () => {
  const m = mk();
  expect(bars(m, 10, 0)).toEqual([]);
  expect(m.stage).toBe('still');
});

test('靜的時候放開一筆立刻進醞釀，不等小節線', () => {
  const m = mk();
  expect(m.stroke(0, T)).toBe('brew');
  expect(m.stage).toBe('brew');
});

test('沒放筆但熱度到 0.15：小節線進醞釀；掉到 0.1 以下才回靜', () => {
  const m = mk();
  expect(m.bar(0.15, T)).toBe('brew');
  expect(m.bar(0.12, T)).toBe(null);
  expect(m.bar(0.09, T)).toBe('still');
});

test('熱度過門檻但沒有再放筆：不會推高', () => {
  const m = mk();
  m.stroke(0, T);
  expect(bars(m, 30, 0.9)).toEqual([]);
  expect(m.stage).toBe('brew');
});

test('放開時熱度過門檻：下一個小節線才推高', () => {
  const m = mk();
  m.stroke(0, T);
  expect(m.stroke(0.6, T)).toBe(null);
  expect(m.stage).toBe('brew');
  expect(m.bar(0.8, T)).toBe('surge');
});

test('放開時熱度沒過門檻：永遠到不了推高', () => {
  const m = mk();
  for (let i = 0; i < 40; i++) {
    m.stroke(0.59, T);
    m.bar(0.59, T);
  }
  expect(m.stage).toBe('brew');
});

test('推高滿長度就放掉：rng 0 → 12 小節，rng 0.999 → 20 小節', () => {
  for (const [r, len] of [
    [0, 12],
    [0.999, 20],
  ] as const) {
    const m = mk(r);
    m.stroke(0.7, T);
    m.bar(0.9, T);
    expect(bars(m, len - 1, 0.9)).toEqual([]);
    expect(m.bar(0.9, T)).toBe('release');
  }
});

test('推高中熱度掉到門檻減 0.1 以下：下一個小節線放掉', () => {
  const m = mk();
  m.stroke(0.7, T);
  m.bar(0.9, T);
  expect(m.bar(0.51, T)).toBe(null);
  expect(m.bar(0.49, T)).toBe('release');
});

test('推高中熱度歸零：放掉 8 小節後回到靜，不卡住', () => {
  const m = mk();
  m.stroke(0.7, T);
  m.bar(0.9, T);
  expect(m.bar(0, T)).toBe('release');
  expect(bars(m, 8, 0)).toEqual(['still']);
});

test('放掉 8 小節後照熱度回醞釀；再過 8 小節才上膛', () => {
  const m = mk();
  m.stroke(0.7, T);
  m.bar(0.9, T);
  bars(m, 12, 0.9); // → release
  expect(m.stage).toBe('release');
  m.stroke(0.9, T); // 放掉期間放筆：不記
  expect(bars(m, 8, 0.9)).toEqual(['brew']);
  m.stroke(0.9, T); // 還沒上膛：不記
  expect(bars(m, 8, 0.9)).toEqual([]);
  m.stroke(0.9, T); // 上膛了
  expect(m.bar(0.9, T)).toBe('surge');
});

test('一直很熱、一直放筆：會循環 推高 → 放掉 → 醞釀 → 推高', () => {
  const m = mk();
  const seen: string[] = [];
  for (let i = 0; i < 120; i++) {
    const a = m.stroke(0.99, T);
    const b = m.bar(0.99, T);
    for (const s of [a, b]) if (s) seen.push(s);
  }
  expect(seen.slice(0, 6)).toEqual(['brew', 'surge', 'release', 'brew', 'surge', 'release']);
});

test('最短大於最長：不出 NaN，長度落在兩者之間', () => {
  const m = new StageMachine(() => 0.5, { surgeMinBars: 20, surgeMaxBars: 12, releaseBars: 8 });
  m.stroke(0.7, T);
  m.bar(0.9, T);
  expect(bars(m, 11, 0.9)).toEqual([]);
  expect(bars(m, 9, 0.9)).toEqual(['release']);
  expect(m.stage).toBe('release');
});

test('門檻 ≥ 1：永遠不推高；熱度是 NaN 當 0', () => {
  const m = mk();
  m.stroke(0.99, 1);
  expect(bars(m, 5, 0.99, 1)).toEqual([]);
  expect(m.bar(Number.NaN, T)).toBe('still');
});

test('barsInStage 進段歸零、每個小節線加一；reset 回到靜且上膛', () => {
  const m = mk();
  m.stroke(0.7, T);
  expect(m.barsInStage).toBe(0);
  m.bar(0.9, T);
  expect(m.barsInStage).toBe(0);
  m.bar(0.9, T);
  expect(m.barsInStage).toBe(1);
  m.reset();
  expect(m.stage).toBe('still');
  m.stroke(0.7, T);
  expect(m.bar(0.9, T)).toBe('surge');
});
