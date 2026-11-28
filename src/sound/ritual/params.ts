// ritual 引擎的面板參數與預設值。數值來自試聽頁（experiments/proto-groove/z.ts），見 spec §6–§8。
import { defaultLayerOpts, type LayerOpts } from './layerMachine';
import type { Layer, PatternId } from './patterns';
import type { TreeTimbre } from './types';

export type Toggle = { enabled: boolean; volume: number };

export type ExtraName = 'throat' | 'gong' | 'harp' | 'inhale' | 'crack' | 'breath' | 'sprinkle';

export type RitualParams = {
  /** 總線低通（Hz），1500..6000 */
  lowpassHz: number;
  /** 'auto'＝從無聲出來時抽 */
  pattern: 'auto' | PatternId;
  /** 鎖在某一層（除錯）；null＝跟熱度 */
  forceLayer: Layer | null;
  layers: LayerOpts;
  /** 重擊長度倍率（乘在型的長度倍率上） */
  hitLength: number;
  body: Toggle;
  sub: Toggle;
  harm: Toggle;
  backbeat: Toggle;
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
  layers: { ...defaultLayerOpts },
  hitLength: 1,
  body: on(),
  sub: on(),
  harm: on(),
  backbeat: on(),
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
