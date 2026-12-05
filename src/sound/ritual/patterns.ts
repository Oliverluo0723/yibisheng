// ritual 的兩個型（滾 100 bpm、沉 80 bpm）：十六分音符 16 格，4 小節一句，前 3 小節相同、
// 第 4 小節的第 8–15 格換成 fill（spec §5）。
// 演出（ritual-show 設計 §4.2）推翻了「型不變」：每個型一組 5 個一般小節的變體（由疏到密）與 3 個 fill，
// 段落決定用哪一個。小節之內、一個樂句之內照舊沒有隨機。鎖層或演出關掉時只用基本的那一個（原本的 bar、fill）。

/** 0 無聲、1 低鳴、2 鼓型、3 滿 */
export type Layer = 0 | 1 | 2 | 3;
export type PatternId = 'roll' | 'sink';
export type Hit = { step: number; vel: number };
export type Pattern = {
  id: PatternId;
  bpm: number;
  /** 重擊長度倍率 */
  lenMul: number;
  /** 一般小節（基本的那一個＝variants[base]） */
  bar: readonly Hit[];
  /** 樂句第 4 小節的第 8–15 格改成這個（基本的那一個＝fills[0]） */
  fill: readonly Hit[];
  /** 演出用的一般小節：VARIANT_COUNT 個，編號 0 最疏、照密度排 */
  variants: readonly (readonly Hit[])[];
  /** 原本的 bar 在 variants 裡的編號 */
  base: number;
  /** 演出用的 fill：FILL_COUNT 個，每個樂句輪著用 */
  fills: readonly (readonly Hit[])[];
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

export const VARIANT_COUNT = 5;
export const FILL_COUNT = 3;

/**
 * 滾的五個變體（力度加總 2.55／3.65／5.3／6.4／7.5）：
 * 0 只有兩下重音一下弱音；1 第二個重音挪到第 6 格（3＋3＋4＋4 的走法）；
 * 2 第二個重音挪到第 10 格；3 原本的 bar；4 除了反拍的兩格幾乎填滿。
 */
const ROLL_VARIANTS = [
  hits([0, 8], [11]),
  hits([0, 6], [3, 10, 14]),
  hits([0, 10], [2, 3, 6, 7, 13, 14]),
  hits([0, 8], [2, 3, 5, 6, 10, 11, 13, 14]),
  hits([0, 8], [1, 2, 3, 5, 6, 9, 10, 11, 13, 14]),
];
/** 滾的三個 fill：0 原本的；1 重音 8、11、14 往前推；2 重音落在 10、13，晚一點進來 */
const ROLL_FILLS = [
  hits([8, 12], [9, 10, 11, 13, 14, 15]),
  hits([8, 11, 14], [9, 10, 13]),
  hits([10, 13], [8, 11, 12, 14, 15]),
];
/**
 * 沉的五個變體，每一號都比滾的同一號疏（力度加總 1.55／2.0／2.55／3.1／3.65）：
 * 0 一下重音、第 10 格一下弱音回應；1 第二個重音挪到第 6 格；2 原本的 bar；
 * 3 第二個重音挪到第 11 格、前面多一下弱音；4 原本的 bar 再多兩下弱音。
 */
const SINK_VARIANTS = [
  hits([0], [10]),
  hits([0, 6], []),
  hits([0, 8], [14]),
  hits([0, 11], [3, 14]),
  hits([0, 8], [6, 11, 14]),
];
/** 沉的三個 fill：0 原本的；1 重音晚到第 10 格；2 重音 8、14，中間一下弱音 */
const SINK_FILLS = [hits([8], [12, 14, 15]), hits([10], [13, 15]), hits([8, 14], [11])];

export const PATTERNS: Record<PatternId, Pattern> = {
  roll: {
    id: 'roll',
    bpm: 100,
    lenMul: 1,
    bar: ROLL_VARIANTS[3] as Hit[],
    fill: ROLL_FILLS[0] as Hit[],
    variants: ROLL_VARIANTS,
    base: 3,
    fills: ROLL_FILLS,
    extra: [7, 15],
  },
  sink: {
    id: 'sink',
    bpm: 80,
    lenMul: 1.8,
    bar: SINK_VARIANTS[2] as Hit[],
    fill: SINK_FILLS[0] as Hit[],
    variants: SINK_VARIANTS,
    base: 2,
    fills: SINK_FILLS,
    extra: [6, 11],
  },
};

type Steps = Readonly<Record<number, number>>;
// 尖的一層（只在滿）：[一般小節, 樂句第 4 小節]，值＝力度。自己寫的型，小節之內沒有隨機
const TOP_CLAP: readonly [Steps, Steps] = [
  { 4: 1, 12: 1 },
  { 4: 1, 12: 1, 13: 0.5, 15: 0.8 },
];
const TOP_METAL: readonly [Steps, Steps] = [
  { 2: 0.6, 7: 0.5, 10: 0.7, 13: 0.4, 15: 0.6 },
  { 2: 0.6, 7: 0.5, 10: 0.7, 12: 0.5, 13: 0.6, 14: 0.7, 15: 0.9 },
];
const TOP_HAT = [0.5, 0.15, 0.35, 0.15] as const;

/** 尖的一層在這一格：各聲音的力度（0＝不響）；roll＝金屬在半格後再一下（句尾的三十二分音符連打） */
export function topAt(
  phraseBar: number,
  step: number,
): { clap: number; metal: number; hat: number; roll: boolean } {
  const alt = phraseBar === 3 ? 1 : 0;
  const metal = TOP_METAL[alt][step] ?? 0;
  return {
    clap: TOP_CLAP[alt][step] ?? 0,
    metal,
    hat: TOP_HAT[step % 4] as number,
    roll: alt === 1 && step >= 12 && metal > 0,
  };
}

/** 反拍（第 2、4 拍），層 2 以上 */
export const BACKBEAT_STEPS: readonly number[] = [4, 12];

/**
 * 這一小節的低頻重擊，照 step 由小到大。phraseBar 0..3。
 * variant、fillIndex＝用第幾個變體與 fill（演出用）；沒給或超出範圍＝基本的（原本的 bar、fill）。
 */
export function lowHits(
  p: Pattern,
  phraseBar: number,
  layer: Layer,
  variant = p.base,
  fillIndex = 0,
): Hit[] {
  if (layer === 0) return [];
  if (layer === 1) return [{ step: 0, vel: ACCENT }];
  const bar = p.variants[variant] ?? p.bar;
  const fillHits = p.fills[fillIndex] ?? p.fill;
  const byStep = new Map<number, number>();
  const fill = phraseBar === 3;
  for (const h of bar) if (!fill || h.step < FILL_FROM) byStep.set(h.step, h.vel);
  if (fill) for (const h of fillHits) byStep.set(h.step, h.vel);
  if (layer === 3) for (const s of p.extra) if (!byStep.has(s)) byStep.set(s, WEAK);
  return [...byStep].map(([step, vel]) => ({ step, vel })).sort((a, b) => a.step - b.step);
}

export function backbeatAt(layer: Layer, step: number): boolean {
  return layer >= 2 && BACKBEAT_STEPS.includes(step);
}
