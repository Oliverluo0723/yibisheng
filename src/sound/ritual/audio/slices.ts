// 樹聲用的素材切片表：從試聽頁（experiments/proto-groove/z.ts）原樣搬過來。
// 每一片從 off 秒起是一個起音清楚、音高穩定的單音（離線用 YIN 與 10 ms RMS 量的）；
// gainDb 把各片拉到約同一個響度。純資料，不 import Tone.js。

export type Slice = { file: string; off: number; midi: number; gainDb: number };

/** 木：kalimba 單音（用的時候降約一個八度再變調） */
export const WOOD: readonly Slice[] = [
  { file: 'kalimba-08.mp3', off: 0.495, midi: 72, gainDb: 12 },
  { file: 'kalimba-09.mp3', off: 0.495, midi: 72, gainDb: 14 },
  { file: 'kalimba-09.mp3', off: 0.995, midi: 72, gainDb: 9 },
  { file: 'kalimba-01.mp3', off: 0.995, midi: 72, gainDb: 12 },
  { file: 'kalimba-01.mp3', off: 1.995, midi: 72, gainDb: 11 },
  { file: 'kalimba-07.mp3', off: 0.5, midi: 60, gainDb: 0 },
  { file: 'kalimba-04.mp3', off: 0.135, midi: 84, gainDb: 5 },
];

/** 暗鐘：只挑主音是 C／G／D 的片段（都在 D 小調五聲裡）；E、B、升降音多的檔不用 */
export const BELL: readonly Slice[] = [
  { file: 'bell-10.mp3', off: 0.035, midi: 72, gainDb: 4 },
  { file: 'bell-10.mp3', off: 0.295, midi: 72, gainDb: 4 },
  { file: 'bell-10.mp3', off: 0.535, midi: 60, gainDb: 0 },
  { file: 'bell-10.mp3', off: 0.785, midi: 67, gainDb: 3 },
  { file: 'bell-10.mp3', off: 1.035, midi: 60, gainDb: 7 },
  { file: 'bell-10.mp3', off: 1.285, midi: 67, gainDb: 7 },
  { file: 'bell-06.mp3', off: 0.305, midi: 72, gainDb: 5 },
  { file: 'bell-06.mp3', off: 0.555, midi: 72, gainDb: 1 },
  { file: 'bell-06.mp3', off: 0.805, midi: 72, gainDb: 2 },
  { file: 'bell-06.mp3', off: 1.055, midi: 79, gainDb: 4 },
  { file: 'bell-11.mp3', off: 0.055, midi: 84, gainDb: 6 },
  { file: 'bell-11.mp3', off: 0.785, midi: 72, gainDb: 0 },
  { file: 'bell-02.mp3', off: 3.55, midi: 86, gainDb: -3 },
  { file: 'piano-08.mp3', off: 0.005, midi: 72, gainDb: 9 },
  { file: 'piano-08.mp3', off: 1.465, midi: 72, gainDb: 8 },
  { file: 'piano-08.mp3', off: 2.925, midi: 72, gainDb: 8 },
  { file: 'piano-07.mp3', off: 0.005, midi: 60, gainDb: 11 },
];

/**
 * 吟的來源：clarinet-01 從約 0.7 秒到 3.5 秒是一個長的 F3（離線用 YIN 量過，約 53.0）。
 * 全部從這個長音裡切，變調量才小，聽起來像同一個「嗓子」。
 */
export const YIN_FILE = 'clarinet-01.mp3';
export const YIN_SRC_MIDI = 53;
/** 吟：長 F3 裡的幾個起點 */
export const YIN_OFFS: readonly number[] = [1.0, 1.3, 1.6, 2.1, 2.5];

/** 切片表用到的所有檔（不重複） */
export const SLICE_FILES: readonly string[] = [
  ...new Set([YIN_FILE, ...WOOD.map((s) => s.file), ...BELL.map((s) => s.file)]),
];

/**
 * 離目標最近的片（片的音高先降一個八度再比）；差不多近（±2 半音內）的幾片用 turn 輪流，
 * 同一個音也會換檔、換起點。
 */
export function nearestSlice(list: readonly Slice[], target: number, turn: number): Slice {
  const d = (s: Slice) => Math.abs(s.midi - 12 - target);
  let best = Number.POSITIVE_INFINITY;
  for (const s of list) best = Math.min(best, d(s));
  const near = list.filter((s) => d(s) <= best + 2);
  const i = ((Math.floor(turn) % near.length) + near.length) % near.length;
  return near[i] as Slice;
}
