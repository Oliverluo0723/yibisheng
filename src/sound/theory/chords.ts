import type { Stage } from './stage';
/** 和弦級數（大調）。 */
export type Degree = 'I' | 'ii' | 'IV' | 'V' | 'vi';

/** 王道進行 IV–V–vi–I。 */
export const PROGRESSION: readonly Degree[] = ['IV', 'V', 'vi', 'I'];

/** 每一筆對和弦進行做的事：往前一步、停在原地、或代換（不前進，換成代理和弦）。 */
export type ChordAction = 'advance' | 'stay' | 'substitute';

const TONES: Record<Degree, readonly number[]> = {
  I: [0, 4, 7],
  ii: [2, 5, 9],
  IV: [5, 9, 0],
  V: [7, 11, 2],
  vi: [9, 0, 4],
};

/** 和弦音，以「相對主音的 pitch class」表示。 */
export function chordTones(d: Degree): readonly number[] {
  return TONES[d];
}

export function nextChordIndex(i: number, action: ChordAction): number {
  return action === 'advance' ? (i + 1) % PROGRESSION.length : i;
}

const SUBSTITUTE: Partial<Record<Degree, Degree>> = { IV: 'ii', I: 'vi' };

/** 進行中第 i 個和弦；substitute 時 IV→ii、I→vi，其他不變。 */
export function chordAt(i: number, substitute: boolean): Degree {
  const n = PROGRESSION.length;
  const d = PROGRESSION[((i % n) + n) % n] as Degree;
  return substitute ? (SUBSTITUTE[d] ?? d) : d;
}

/** pitch class 0..11 → 最近的位移 −5..+6。 */
export function nearestOffset(pc: number): number {
  const p = ((pc % 12) + 12) % 12;
  return p > 6 ? p - 12 : p;
}

/** 加減八度，直到 |x| ≤ limit。 */
export function foldShift(semis: number, limit = 7): number {
  let s = semis;
  while (s > limit) s -= 12;
  while (s < -limit) s += 12;
  return s;
}

/** 顆粒的總位移：調的位移 + 和弦音的位移，折回 ±7 內。 */
export function grainShift(keyShiftSemis: number, tone: number): number {
  return foldShift(keyShiftSemis + nearestOffset(tone));
}

export type Register = 'low' | 'mid' | 'high';
const REGISTER_ROOT: Record<Register, number> = { low: 36, mid: 48, high: 60 };

/**
 * 把和弦音放進音域：根音落在該音域的起點那個八度裡（起點 ≤ 根音 < 起點 + 12），
 * 其他音往上疊、由低到高。tones 是相對主音的 pitch class，第一個是根音。
 */
export function chordMidis(keyPc: number, tones: readonly number[], register: Register): number[] {
  const base = REGISTER_ROOT[register];
  const rootPc = (keyPc + (tones[0] ?? 0)) % 12;
  const root = base + ((rootPc - (base % 12) + 12) % 12);
  let prev = root;
  return tones.map((t, i) => {
    if (i === 0) return root;
    const pc = (keyPc + t) % 12;
    let m = prev + 1 + ((pc - ((prev + 1) % 12) + 12) % 12);
    if (m - prev > 12) m -= 12;
    prev = m;
    return m;
  });
}

// ── 小調（「暗」用）──────────────────────────────────────────────

/** 自然小調的和弦級數 */
export type MinorDegree = 'i' | 'III' | 'iv' | 'v' | 'VI' | 'VII';

const MINOR_TONES: Record<MinorDegree, readonly number[]> = {
  i: [0, 3, 7],
  III: [3, 7, 10],
  iv: [5, 8, 0],
  v: [7, 10, 2],
  VI: [8, 0, 3],
  VII: [10, 2, 5],
};

/** 自然小調的和弦音，相對小調主音的 pitch class；第一個是根音 */
export function minorChordTones(d: MinorDegree): readonly number[] {
  return MINOR_TONES[d];
}

/** 各段的進行：醞釀靜態、推高往上抬、放掉停在 i */
export const DARK_PROGRESSIONS: Record<Stage, readonly MinorDegree[]> = {
  still: ['i', 'VI'],
  brew: ['i', 'VI'],
  surge: ['i', 'VI', 'III', 'VII'],
  release: ['i'],
};

const MINOR_SUBSTITUTE: Partial<Record<MinorDegree, MinorDegree>> = { VI: 'iv', III: 'v' };

/** 該段進行裡的第 i 個和弦（i 取餘數）；substitute 時 VI→iv、III→v，其他不變 */
export function darkChordAt(stage: Stage, i: number, substitute: boolean): MinorDegree {
  const prog = DARK_PROGRESSIONS[stage];
  const n = prog.length;
  const d = prog[((i % n) + n) % n] as MinorDegree;
  return substitute ? (MINOR_SUBSTITUTE[d] ?? d) : d;
}

/** 相對小調主音的音 → 相對關係大調主音的音（+9 取 12 的餘數）；給 grainShift 用 */
export function toRelativeMajor(tones: readonly number[]): number[] {
  return tones.map((t) => (t + 9) % 12);
}

/** 低音：根音落在 MIDI 36..47 */
export function bassMidi(keyPc: number, rootTone: number): number {
  return 36 + ((((keyPc + rootTone) % 12) + 12) % 12);
}
