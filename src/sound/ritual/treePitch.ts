// 一株樹在某一格的音：音高、起音的滑音、力度。由「這株的種子、第幾格、奇偶小節」決定，
// 所以每株是一個固定的 2 小節動機，同樣的輸入永遠同一個音（spec §7）。純函式，不 import Tone.js。
import { mulberry32 } from '../../growth/rng';
import type { Register } from '../theory/chords';
import { quantize } from './scale';

/** 音域中心（MIDI）：慢筆低、中等、快筆高 */
export const REGISTER_CENTER: Record<Register, number> = { low: 50, mid: 57, high: 62 };

export type TreeNote = {
  midi: number;
  /** 起音從幾個半音外滑進來 */
  glide: number;
  /** 0.65..1 */
  vel: number;
};

const GLIDES = [-2, -1, 1, 2] as const;

/**
 * 這株樹在這一格的音。seed＝這株的種子；sixteenth 0..15；bar＝小節編號（只看奇偶，所以是 2 小節的動機）；
 * range 0..1＝音高範圍（0 → 中心 ±6 半音、1 → ±12）。
 */
export function treeNote(
  seed: number,
  register: Register,
  sixteenth: number,
  bar: number,
  range: number,
): TreeNote {
  const r = Number.isFinite(range) ? Math.min(1, Math.max(0, range)) : 0;
  const rng = mulberry32((seed ^ Math.imul((bar & 1) * 16 + sixteenth + 1, 0x9e3779b1)) >>> 0);
  // 抽籤順序固定：音高 → 滑音 → 力度
  const offset = (rng() * 2 - 1) * (6 + 6 * r);
  const glide = GLIDES[Math.floor(rng() * GLIDES.length)] as number;
  const vel = 0.65 + rng() * 0.35;
  return { midi: quantize(REGISTER_CENTER[register] + offset), glide, vel };
}
