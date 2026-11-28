// ritual 的兩個型（滾 100 bpm、沉 80 bpm）：十六分音符 16 格，4 小節一句，前 3 小節相同、
// 第 4 小節的第 8–15 格換成 fill。沒有任何隨機變異：參考曲同一個型可以幾十小節不變（spec §1、§5）。

/** 0 無聲、1 低鳴、2 鼓型、3 滿 */
export type Layer = 0 | 1 | 2 | 3;
export type PatternId = 'roll' | 'sink';
export type Hit = { step: number; vel: number };
export type Pattern = {
  id: PatternId;
  bpm: number;
  /** 重擊長度倍率 */
  lenMul: number;
  /** 一般小節 */
  bar: readonly Hit[];
  /** 樂句第 4 小節的第 8–15 格改成這個 */
  fill: readonly Hit[];
  /** 層 3 每小節多補的弱音（格子空著才補） */
  extra: readonly number[];
};

export const ACCENT = 1;
export const WEAK = 0.55;

/** fill 從第幾格開始取代一般小節 */
const FILL_FROM = 8;

const hits = (accents: readonly number[], weaks: readonly number[]): Hit[] =>
  [
    ...accents.map((step) => ({ step, vel: ACCENT })),
    ...weaks.map((step) => ({ step, vel: WEAK })),
  ].sort((a, b) => a.step - b.step);

export const PATTERNS: Record<PatternId, Pattern> = {
  roll: {
    id: 'roll',
    bpm: 100,
    lenMul: 1,
    bar: hits([0, 8], [2, 3, 5, 6, 10, 11, 13, 14]),
    fill: hits([8, 12], [9, 10, 11, 13, 14, 15]),
    extra: [7, 15],
  },
  sink: {
    id: 'sink',
    bpm: 80,
    lenMul: 1.8,
    bar: hits([0, 8], [14]),
    fill: hits([8], [12, 14, 15]),
    extra: [6, 11],
  },
};

/** 反拍（第 2、4 拍），層 2 以上 */
export const BACKBEAT_STEPS: readonly number[] = [4, 12];

/** 這一小節的低頻重擊，照 step 由小到大。phraseBar 0..3 */
export function lowHits(p: Pattern, phraseBar: number, layer: Layer): Hit[] {
  if (layer === 0) return [];
  if (layer === 1) return [{ step: 0, vel: ACCENT }];
  const byStep = new Map<number, number>();
  const fill = phraseBar === 3;
  for (const h of p.bar) if (!fill || h.step < FILL_FROM) byStep.set(h.step, h.vel);
  if (fill) for (const h of p.fill) byStep.set(h.step, h.vel);
  if (layer === 3) for (const s of p.extra) if (!byStep.has(s)) byStep.set(s, WEAK);
  return [...byStep].map(([step, vel]) => ({ step, vel })).sort((a, b) => a.step - b.step);
}

export function backbeatAt(layer: Layer, step: number): boolean {
  return layer >= 2 && BACKBEAT_STEPS.includes(step);
}
