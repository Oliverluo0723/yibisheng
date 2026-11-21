import { mulberry32 } from '../../growth/rng';

/**
 * 切碎：「暗」的節奏來源（參考專輯幾乎沒有鼓組，節奏來自切碎）。
 * 一份 pattern 是 2 小節、32 格十六分音符；同一個 seed 永遠同一份。純函式，不碰 Tone.js。
 */

/** 一格：不響（null）或響哪一片、多大聲 */
export type ChopStep = { slice: number; gainDb: number } | null;
/** 2 小節、32 格十六分音符 */
export type ChopPattern = readonly ChopStep[];
export const CHOP_STEPS = 32;
/** 一份 pattern 用幾片不同的切片 */
export const CHOP_SLICES = 6;
/** 各段的密度 */
export const CHOP_DENSITY = { brew: 0.1, surge: 0.85 } as const;

const BAR = 16;
/** 低於這個密度：單下、落在反拍、不連打 */
const SPARSE = 0.3;
const ROLL_STEP_DB = -4;

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

function hitsPerBar(density: number): number {
  return Math.min(12, Math.max(1, Math.round(1 + 9 * clamp01(density))));
}

const slice = (r: () => number) => Math.floor(r() * CHOP_SLICES);

/** 從 cells 裡隨機挑一個（沒有就 undefined） */
function pickOne<T>(cells: readonly T[], r: () => number): T | undefined {
  return cells.length === 0 ? undefined : cells[Math.floor(r() * cells.length)];
}

function sparseBar(out: ChopStep[], start: number, count: number, r: () => number): void {
  // 只用偶數格，所以永遠不會相鄰（連小節邊界、頭尾相接也是）
  for (let k = 0; k < count; k++) {
    const free = (pred: (i: number) => boolean) => {
      const cells: number[] = [];
      for (let i = 0; i < BAR; i += 2)
        if (out[start + i] === null && pred(i)) cells.push(start + i);
      return cells;
    };
    const offbeats = free((i) => i % 4 === 2);
    const others = free((i) => i % 4 !== 2);
    const cell =
      r() < 0.85
        ? (pickOne(offbeats, r) ?? pickOne(others, r))
        : (pickOne(others, r) ?? pickOne(offbeats, r));
    if (cell !== undefined) out[cell] = { slice: slice(r), gainDb: 0 };
  }
}

function denseBar(out: ChopStep[], start: number, count: number, r: () => number): void {
  let rollHits = Math.round(count / 2);
  let singles = count - rollHits;
  while (rollHits > 0) {
    if (rollHits === 1) {
      singles++;
      break;
    }
    const len = Math.min(rollHits, 2 + Math.floor(r() * 3));
    const starts: number[] = [];
    for (let i = 0; i + len <= BAR; i++) {
      let ok = true;
      for (let j = 0; j < len; j++) if (out[start + i + j] !== null) ok = false;
      if (ok) starts.push(start + i);
    }
    const at = pickOne(starts, r);
    if (at === undefined) {
      singles += rollHits;
      break;
    }
    const s = slice(r);
    for (let j = 0; j < len; j++) out[at + j] = { slice: s, gainDb: j * ROLL_STEP_DB };
    rollHits -= len;
  }
  for (let k = 0; k < singles; k++) {
    const free: number[] = [];
    for (let i = 0; i < BAR; i++) if (out[start + i] === null) free.push(start + i);
    const cell = pickOne(free, r);
    if (cell !== undefined) out[cell] = { slice: slice(r), gainDb: 0 };
  }
}

export function chopPattern(seed: number, density: number): ChopPattern {
  const r = mulberry32(seed);
  const out: ChopStep[] = new Array(CHOP_STEPS).fill(null);
  const count = hitsPerBar(density);
  const fill = clamp01(density) < SPARSE ? sparseBar : denseBar;
  for (let bar = 0; bar < CHOP_STEPS / BAR; bar++) fill(out, bar * BAR, count, r);
  return out;
}

/** 改掉大約 fraction 的格子（響的搬位置或換片），每小節的下數不變 */
export function mutateChop(p: ChopPattern, seed: number, fraction = 0.25): ChopPattern {
  const r = mulberry32(seed);
  const out = [...p];
  const hitCells = out.flatMap((s, i) => (s ? [i] : []));
  const k = Math.max(1, Math.round(hitCells.length * clamp01(fraction)));
  for (let n = 0; n < k && hitCells.length > 0; n++) {
    const idx = Math.floor(r() * hitCells.length);
    const cell = hitCells.splice(idx, 1)[0] as number;
    const step = out[cell] as NonNullable<ChopStep>;
    const barStart = Math.floor(cell / BAR) * BAR;
    const free: number[] = [];
    for (let i = barStart; i < barStart + BAR; i++) if (out[i] === null) free.push(i);
    const to = pickOne(free, r);
    if (r() < 0.5 || to === undefined) {
      // 換片：一定換成不同的那片
      const next = (step.slice + 1 + Math.floor(r() * (CHOP_SLICES - 1))) % CHOP_SLICES;
      out[cell] = { ...step, slice: next };
    } else {
      out[to] = step;
      out[cell] = null;
    }
  }
  return out;
}
