import { expect, test } from 'vitest';
import { type BarResult, defaultLayerOpts, LayerMachine } from './layerMachine';

/** 依序回傳 values，用完就停在最後一個 */
const seq = (...values: number[]) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)] as number;
};
const run = (m: LayerMachine, n: number, heat: number): BarResult[] =>
  [...Array(n)].map(() => m.bar(heat));
const layers = (rs: BarResult[]) => rs.map((r) => r.layer);

/** 從無聲放開一筆，一路推到 target 層，停在那一層樂句的第 1 小節 */
const climb = (m: LayerMachine, target: 1 | 2 | 3) => {
  m.stroke(0);
  m.bar(0.9);
  for (let l = 1; l < target; l++) run(m, 4, 0.9);
  expect(m.layer).toBe(target);
};

/** 停在某一層時把這一句跑完（還剩 3 小節）、再跑到下一句開頭 */
const nextPhrase = (m: LayerMachine, heat: number) => run(m, 4, heat).at(-1) as BarResult;

test('一開始是無聲；沒有放開一筆就一直是無聲', () => {
  const m = new LayerMachine(() => 0.9);
  expect(m.layer).toBe(0);
  expect(m.pattern).toBe('roll');
  const rs = run(m, 8, 0.9);
  expect(layers(rs)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  expect(rs.every((r) => r.phraseBar === 0 && !r.changed && r.pending === null)).toBe(true);
});

test('放開一筆，下一個小節線進層 1', () => {
  const m = new LayerMachine(() => 0.2);
  m.stroke(0);
  expect(m.layer).toBe(0);
  expect(m.bar(0)).toMatchObject({ layer: 1, phraseBar: 0, changed: true });
});

test('一次只走一層，而且只在樂句開頭換', () => {
  const m = new LayerMachine(() => 0.2);
  m.stroke(0);
  const rs = run(m, 13, 0.9);
  expect(layers(rs)).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 3]);
  expect(rs.flatMap((r, i) => (r.changed ? [i + 1] : []))).toEqual([1, 5, 9]);
  expect(rs.map((r) => r.phraseBar)).toEqual([0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 0]);
});

test('在樂句第 4 小節就知道要換', () => {
  const m = new LayerMachine(() => 0.2);
  m.stroke(0);
  const rs = run(m, 13, 0.9);
  expect(rs.map((r) => r.pending)).toEqual([
    null,
    null,
    null,
    2,
    null,
    null,
    null,
    3,
    null,
    null,
    null,
    null,
    null,
  ]);
});

test('往下退有 0.1 的遲滯', () => {
  const m = new LayerMachine(() => 0.2);
  climb(m, 3);
  expect(nextPhrase(m, 0.55).layer).toBe(3);
  const r = nextPhrase(m, 0.45);
  expect(r).toMatchObject({ layer: 2, changed: true });
  expect(nextPhrase(m, 0.25).layer).toBe(2);
  expect(nextPhrase(m, 0.15)).toMatchObject({ layer: 1, changed: true });
});

test('退到無聲', () => {
  const m = new LayerMachine(() => 0.2);
  climb(m, 1);
  const rs = run(m, 4, 0.04);
  expect(rs[2]?.pending).toBe(0);
  expect(rs[3]).toMatchObject({ layer: 0, phraseBar: 0, changed: true, pending: null });
  expect(layers(run(m, 8, 0.9))).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  m.stroke(1);
  expect(m.bar(0.9)).toMatchObject({ layer: 1, phraseBar: 0, changed: true });
});

test('第一次一定抽型；rng < 0.5 是滾、否則沉', () => {
  const a = new LayerMachine(() => 0.2);
  a.stroke(5); // 還沒抽過型：畫面上有樹也要抽
  expect(a.bar(0)).toMatchObject({ pattern: 'roll', patternChanged: false });
  const b = new LayerMachine(() => 0.7);
  b.stroke(0);
  expect(b.bar(0)).toMatchObject({ pattern: 'sink', patternChanged: true });
  expect(b.pattern).toBe('sink');
  // 之後的小節線不再報換型
  expect(b.bar(0).patternChanged).toBe(false);
});

test('還有樹活著就不重抽型', () => {
  const m = new LayerMachine(seq(0.2, 0.7));
  m.stroke(0);
  expect(m.bar(0)).toMatchObject({ pattern: 'roll', patternChanged: false });
  run(m, 4, 0);
  expect(m.layer).toBe(0);
  m.stroke(3);
  expect(m.bar(0)).toMatchObject({ layer: 1, pattern: 'roll', patternChanged: false });
  run(m, 4, 0);
  expect(m.layer).toBe(0);
  m.stroke(0);
  expect(m.bar(0)).toMatchObject({ layer: 1, pattern: 'sink', patternChanged: true });
});

test('固定型在下一個樂句開頭換', () => {
  const m = new LayerMachine(() => 0.2);
  climb(m, 2); // 停在層 2 樂句的第 1 小節
  m.setPattern('sink');
  const rs = run(m, 4, 0.4);
  expect(rs.map((r) => r.patternChanged)).toEqual([false, false, false, true]);
  expect(rs[3]).toMatchObject({ phraseBar: 0, pattern: 'sink' });
  expect(rs[2]?.pattern).toBe('roll');
  // 再固定回滾：下一句開頭換回來
  m.setPattern('roll');
  run(m, 4, 0.4);
  expect(m.pattern).toBe('roll');
});

test('熱度不是有限數', () => {
  const nan = new LayerMachine(() => 0.2);
  climb(nan, 1);
  expect(run(nan, 3, Number.NaN)[2]?.pending).toBe(0);
  const neg = new LayerMachine(() => 0.2);
  climb(neg, 1);
  expect(run(neg, 3, -1)[2]?.pending).toBe(0);
  const big = new LayerMachine(() => 0.2);
  big.stroke(0);
  expect(layers(run(big, 9, 5)).at(-1)).toBe(3);
  // 層 3 時熱度 NaN 當 0：照規則往下退，不卡住
  expect(nextPhrase(big, Number.NaN).layer).toBe(2);
});

test('force 鎖層', () => {
  const m = new LayerMachine(() => 0.2);
  m.force(3);
  expect(m.bar(0)).toMatchObject({ layer: 3, changed: true, pending: null, phraseBar: 0 });
  const rs = run(m, 7, 0);
  expect(layers(rs)).toEqual([3, 3, 3, 3, 3, 3, 3]);
  expect(rs.every((r) => r.pending === null && !r.changed)).toBe(true);
  expect(rs.map((r) => r.phraseBar)).toEqual([1, 2, 3, 0, 1, 2, 3]);
  m.force(null);
  const after = run(m, 9, 0);
  expect(layers(after)).toEqual([3, 3, 3, 3, 2, 2, 2, 2, 1]);
});

test('force 換層也算 changed', () => {
  const m = new LayerMachine(() => 0.2);
  m.force(2);
  m.bar(0);
  m.force(3);
  expect(m.bar(0)).toMatchObject({ layer: 3, changed: true });
});

test('reset', () => {
  const m = new LayerMachine(seq(0.2, 0.7));
  climb(m, 2);
  m.reset();
  expect(m.layer).toBe(0);
  expect(m.bar(0.9)).toMatchObject({ layer: 0, phraseBar: 0 });
  // 可以重新抽型：就算畫面上還有樹
  m.stroke(4);
  expect(m.bar(0.9)).toMatchObject({ layer: 1, pattern: 'sink', patternChanged: true });
});

test('預設門檻', () =>
  expect(defaultLayerOpts).toEqual({ l2: 0.3, l3: 0.6, margin: 0.1, floor: 0.05 }));

test('fade：下一個小節線直接退到無聲，型不重抽', () => {
  const m = new LayerMachine(seq(0.7, 0.2));
  climb(m, 3);
  expect(m.pattern).toBe('sink');
  run(m, 1, 0.9); // 停在樂句中間
  m.fade();
  expect(m.layer).toBe(3); // 小節線之前不變
  expect(m.bar(0.9)).toMatchObject({
    layer: 0,
    phraseBar: 0,
    changed: true,
    pending: null,
    pattern: 'sink',
    patternChanged: false,
  });
  // 熱度還很高也留在無聲：要下一筆才出來
  expect(layers(run(m, 6, 0.9))).toEqual([0, 0, 0, 0, 0, 0]);
});

test('fade 之後下一筆照「無聲 → 層 1」：還有樹不重抽、沒有樹重抽', () => {
  const m = new LayerMachine(seq(0.7, 0.2));
  climb(m, 2);
  m.fade();
  m.bar(0.9);
  m.stroke(2);
  expect(m.bar(0.9)).toMatchObject({ layer: 1, pattern: 'sink', patternChanged: false });
  m.fade();
  m.bar(0.9);
  m.stroke(0);
  expect(m.bar(0.9)).toMatchObject({ layer: 1, pattern: 'roll', patternChanged: true });
});

test('fade 在換層的決定之後：決定作廢', () => {
  const m = new LayerMachine(() => 0.2);
  climb(m, 1);
  const rs = run(m, 3, 0.9);
  expect(rs[2]?.pending).toBe(2);
  m.fade();
  expect(m.bar(0.9)).toMatchObject({ layer: 0, pending: null });
  expect(m.bar(0.9).layer).toBe(0);
});

test('fade：無聲時取消還沒進層 1 的那一筆', () => {
  const m = new LayerMachine(() => 0.2);
  m.stroke(0);
  m.fade();
  expect(layers(run(m, 3, 0.9))).toEqual([0, 0, 0]);
});

test('fade 之後、小節線之前的那一筆記著：退到無聲後下一個小節線進層 1', () => {
  const m = new LayerMachine(() => 0.2);
  climb(m, 2);
  m.fade();
  m.stroke(1);
  expect(m.bar(0.9)).toMatchObject({ layer: 0, changed: true });
  expect(m.bar(0.9)).toMatchObject({ layer: 1, changed: true });
});

test('fade：鎖層時不理（那是面板的設定），解鎖後也不會補退', () => {
  const m = new LayerMachine(() => 0.2);
  m.force(3);
  m.bar(0);
  m.fade();
  expect(m.bar(0).layer).toBe(3);
  m.force(null);
  expect(m.bar(0.9).layer).toBe(3);
});
