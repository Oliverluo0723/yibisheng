// ritual 引擎的面板參數與預設值。數值來自試聽頁（experiments/proto-groove/z.ts），見 spec §6–§8。
import { defaultLayerOpts, type LayerOpts } from './layerMachine';
import type { Layer, PatternId } from './patterns';
import type { TreeTimbre } from './types';

export type Toggle = { enabled: boolean; volume: number };

/** 演出（ritual-show 設計 §4.6） */
export type ShowParams = {
  /** 開＝走段落（序 起 推 滿 破 收）；關＝原本的行為（層跟熱度、基本變體、音量平） */
  enabled: boolean;
  /** 0..1：音量與明暗的起伏幅度；0＝各段都是 0 dB、明暗 1，只剩型與根音的變化 */
  dynamics: number;
  /** 停手幾秒開始收（§4.7）：之後每 2 小節退一段到無聲，熱度多高都一樣 */
  idleSec: number;
  /** 抄近路：熱度過翻面門檻（l3）時，起、推各一句就往上（最快第 12 小節進滿；關＝第 20 小節） */
  quick: boolean;
  /** 第一筆直接進鼓：無聲時放開一筆，拍子從那一下起算、直接進「起」（關＝原本：等小節線、先走「序」） */
  direct: boolean;
  /** 進滿前停一拍 */
  stopBeat: boolean;
};

export type ExtraName = 'throat' | 'gong' | 'harp' | 'inhale' | 'crack' | 'breath' | 'sprinkle';

export type RitualParams = {
  /** 總線低通（Hz），1500..6000 */
  lowpassHz: number;
  /** 'auto'＝從無聲出來時抽 */
  pattern: 'auto' | PatternId;
  /** 鎖在某一層（除錯）；null＝跟熱度。鎖著時不走段落 */
  forceLayer: Layer | null;
  show: ShowParams;
  layers: LayerOpts;
  /** 重擊長度倍率（乘在型的長度倍率上） */
  hitLength: number;
  body: Toggle;
  sub: Toggle;
  harm: Toggle;
  backbeat: Toggle;
  /** 尖的一層：拍、金屬、細碎高音，只在滿（層 3） */
  top: Toggle;
  drone: Toggle;
  bed: Toggle;
  trees: Toggle & {
    timbre: TreeTimbre;
    /** 樹聲整層的「明暗」低通（Hz） */
    toneHz: number;
    /** 音高範圍 0..1（0 → ±6 半音、1 → ±12） */
    range: number;
    /** 同時幾株響；0＝跟熱度 */
    maxActive: number;
    /** 密度倍率 */
    density: number;
  };
  extras: Record<ExtraName, Toggle>;
};

const on = (): Toggle => ({ enabled: true, volume: 1 });
const off = (): Toggle => ({ enabled: false, volume: 1 });

export const defaultRitualParams: RitualParams = {
  lowpassHz: 3500,
  pattern: 'auto',
  forceLayer: null,
  show: { enabled: true, dynamics: 1, idleSec: 6, quick: true, direct: true, stopBeat: true },
  layers: { ...defaultLayerOpts },
  hitLength: 1,
  body: on(),
  sub: on(),
  harm: on(),
  backbeat: on(),
  top: on(),
  drone: on(),
  bed: on(),
  trees: { ...on(), timbre: 'yin', toneHz: 3000, range: 0.5, maxActive: 0, density: 1 },
  // 預設開：喉音、暗鑼、呼吸；口簧、吸入、枯聲、人聲點綴要自己打開（spec §8）
  extras: {
    throat: on(),
    gong: on(),
    harp: off(),
    inhale: off(),
    crack: off(),
    breath: on(),
    sprinkle: off(),
  },
};

/** 一份可以改的預設值（面板拿去改，不動到 defaultRitualParams） */
export function freshRitualParams(): RitualParams {
  return structuredClone(defaultRitualParams);
}
