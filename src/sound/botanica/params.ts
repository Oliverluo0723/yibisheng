import type { KeyName } from '../theory/keys';
import { defaultStageOpts, type StageOpts } from '../theory/stage';

export type LayerParams = { enabled: boolean; volume: number };
export type LayerName =
  | 'bed'
  | 'bloom'
  | 'pad'
  | 'grains'
  | 'drips'
  | 'drums'
  | 'piano'
  | 'bass'
  | 'chop';

/** light = 原本的聲音；dark = 低音、小調、切碎、四段起伏 */
export type Mood = 'light' | 'dark';

/** 面板直接綁這個物件；改完呼叫 BotanicaEngine.applyParams()。 */
export type BotanicaParams = {
  mood: Mood;
  /** light：大調的主音；dark：小調的主音 */
  key: KeyName;
  /** 每筆隨機幅度 0..1 */
  randomness: number;
  bed: LayerParams;
  bloom: LayerParams;
  /** 弦樂拉長的和弦（和綻放同一組開關，面板上不分開） */
  pad: LayerParams;
  /** 顆粒（分枝與俳句）：多一個低通，高頻太刺耳時往下拉 */
  grains: LayerParams & { lowpassHz: number };
  drips: LayerParams;
  drums: LayerParams;
  piano: LayerParams;
  /** 暗：合成低音 */
  bass: LayerParams;
  /** 暗：切碎（glitch 當節奏） */
  chop: LayerParams;
  /** 暗：四段起伏；threshold 由畫面的翻面門檻同步過來 */
  arc: StageOpts & { threshold: number };
  /** 俳句：一株押花樹一個節奏物件 */
  trees: {
    enabled: boolean;
    /** 同時幾株響；0 = 跟熱度 */
    maxActive: number;
    /** 密度倍率 */
    density: number;
  };
};

export const defaultBotanicaParams: BotanicaParams = {
  mood: 'light',
  key: 'C',
  randomness: 0.7,
  bed: { enabled: true, volume: 0.25 },
  bloom: { enabled: true, volume: 0.7 },
  pad: { enabled: true, volume: 0.8 },
  grains: { enabled: true, volume: 0.9, lowpassHz: 3000 },
  drips: { enabled: true, volume: 0.6 },
  drums: { enabled: true, volume: 0.5 },
  piano: { enabled: true, volume: 0.5 },
  bass: { enabled: true, volume: 0.6 },
  chop: { enabled: true, volume: 0.5 },
  arc: { ...defaultStageOpts, threshold: 0.6 },
  trees: { enabled: true, maxActive: 0, density: 1 },
};

/** 深拷貝一份預設值（巢狀物件不共用）。 */
export function freshBotanicaParams(): BotanicaParams {
  return structuredClone(defaultBotanicaParams);
}

/** 切換氣氛並套上那個氣氛的預設：dark → 調 A、鼓關；light → 調 C、鼓開。其他欄位不動 */
export function applyMood(p: BotanicaParams, mood: Mood): void {
  p.mood = mood;
  p.key = mood === 'dark' ? 'A' : 'C';
  p.drums.enabled = mood !== 'dark';
}
