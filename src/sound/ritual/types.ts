// ritual 引擎和聲部之間的介面。引擎只看這些介面，所以可以用假的聲部測；
// 真正的實作在 audio/（Tone.js）。這個檔不 import Tone.js。

export type TreeTimbre = 'yin' | 'wood' | 'bell' | 'human';

/** 總線上的每一路：各自一個音量（面板的開關與音量最後都變成這一路的音量） */
export type MixName =
  | 'body'
  | 'sub'
  | 'harm'
  | 'backbeat'
  | 'drone'
  | 'bed'
  | 'trees'
  | 'throat'
  | 'gong'
  | 'harp'
  | 'inhale'
  | 'crack'
  | 'breath'
  | 'sprinkle';

export const MIX_NAMES: readonly MixName[] = [
  'body',
  'sub',
  'harm',
  'backbeat',
  'drone',
  'bed',
  'trees',
  'throat',
  'gong',
  'harp',
  'inhale',
  'crack',
  'breath',
  'sprinkle',
];

/** 低頻重擊與反拍。at 都是 AudioContext 的秒（拍子回呼給的 time） */
export interface HitVoice {
  /** lenMul＝型的長度倍率 × 面板的重擊長度 */
  low(at: number, vel: number, lenMul: number): void;
  backbeat(at: number): void;
}

/** 低鳴 */
export interface DroneVoice {
  setOn(on: boolean, at: number): void;
  /** 每小節重彈弦樂 */
  bar(at: number): void;
}

/** 風底 */
export interface BedVoice {
  start(): void;
}

export type TreeNoteOpts = {
  at: number;
  treeId: number;
  midi: number;
  /** 起音從幾個半音外滑進來 */
  glide: number;
  vel: number;
  durSec: number;
  /** −1..1 */
  pan: number;
  gainDb: number;
};

export interface TreeVoices {
  note(timbre: TreeTimbre, o: TreeNoteOpts): void;
  /** 樹聲整層的「明暗」低通 */
  setTone(hz: number): void;
}

export interface ExtraVoices {
  gong(at: number): void;
  /** index＝動機裡第幾個音 */
  harp(at: number, index: number): void;
  inhale(at: number, beatSec: number): void;
  crack(at?: number): void;
  /** 兩小節一吸一吐：phase 0＝這小節吸、1＝這小節吐；off＝收掉 */
  breath(at: number, phase: 0 | 1 | 'off', barSec: number): void;
  /** 0..1＝母音張開多少；null＝放開 */
  throat(open: number | null): void;
  /** index＝用第幾片（點綴的片段輪流用）；semi＝這一下變調幾個半音 */
  sprinkle(at: number, index: number, semi: number): void;
}

export interface RitualClock {
  readonly running: boolean;
  /** 聽得到的「現在」（AudioContext 的秒，跟拍子回呼給的 time 同一個時鐘） */
  now(): number;
  start(bpm: number): void;
  setBpm(bpm: number, at: number): void;
  /** 每個十六分音符：time＝AudioContext 秒、sixteenth 0..15、bar 從 0 數。回傳取消訂閱 */
  everySixteenth(fn: (time: number, sixteenth: number, bar: number) => void): () => void;
}

export interface RitualOutput {
  start(): Promise<void>;
  /** 0..1 */
  setVolume(v: number): void;
  /** 總線的低通 */
  setLowpass(hz: number): void;
  setLevel(name: MixName, v: number): void;
  dispose(): void;
}
