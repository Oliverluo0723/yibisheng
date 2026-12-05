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
  | 'sprinkle'
  | 'top';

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
  'top',
];

/** 低頻重擊與反拍。at 都是 AudioContext 的秒（拍子回呼給的 time） */
export interface HitVoice {
  /**
   * lenMul＝型的長度倍率 × 面板的重擊長度；semi＝根音（相對 D 的半音，演出用）：
   * 身體與泛音跟著移，超低留在原位
   */
  low(at: number, vel: number, lenMul: number, semi: number): void;
  backbeat(at: number): void;
}

/** 尖的一層（只在滿）與重擊起音的尖。都不過總線的低通 */
export interface TopVoice {
  /** 每一下低頻重擊開頭很短的寬頻噪音（跟 body 那一路的音量走） */
  click(at: number, vel: number): void;
  clap(at: number, vel: number): void;
  metal(at: number, vel: number): void;
  hat(at: number, vel: number): void;
}

/** 低鳴 */
export interface DroneVoice {
  setOn(on: boolean, at: number): void;
  /** 每小節重彈弦樂（用現在的根音） */
  bar(at: number): void;
  /** 根音換到 semi（相對 D 的半音）：鋸齒用 glideSec 滑過去、不重新起音；弦樂下一次重彈起用新的音 */
  setRoot(semi: number, at: number, glideSec: number): void;
  /** 破：悶掉（簧片感收掉、弦樂的低通往下）；false 回來 */
  muffle(on: boolean, at: number): void;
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
  /** 拍子從第 0 小節第 0 格重新走（無聲時放開一筆：鼓型從那一下起算）。沒有實作＝照舊等下一個小節線 */
  restart?(): void;
  /** 每個十六分音符：time＝AudioContext 秒、sixteenth 0..15、bar 從 0 數。回傳取消訂閱 */
  everySixteenth(fn: (time: number, sixteenth: number, bar: number) => void): () => void;
}

export interface RitualOutput {
  start(): Promise<void>;
  /** 0..1 */
  setVolume(v: number): void;
  /** 總線的低通（面板） */
  setLowpass(hz: number): void;
  /**
   * 演出的音量與明暗：gainDb 是另外一級的增益（不動面板的音量與靜音），bright 乘在面板的低通上。
   * 從 at 開始、用 rampSec 滑過去；rampSec 0＝在 at 瞬間切
   */
  setShow(gainDb: number, bright: number, at: number, rampSec: number): void;
  setLevel(name: MixName, v: number): void;
  /** 從 at 到 until 整個靜音（進滿前停一拍），until 瞬間回來 */
  cut?(at: number, until: number): void;
  dispose(): void;
}
