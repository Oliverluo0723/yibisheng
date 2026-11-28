// 04 的聲音：現在該是哪個引擎、熱度條後面寫什麼、一拍枯園空多久。純函式，不碰 Tone.js（可以單元測試）。
import type { Mood } from '../../src/sound/botanica/params';
import type { Layer, PatternId } from '../../src/sound/ritual/patterns';

/** basic＝原本的三角波；botanica＝Botanica 的「明」；ritual＝「暗」（ritual 引擎） */
export type SoundKind = 'basic' | 'botanica' | 'ritual';

/** 面板的「原本／Botanica」×「明／暗」→ 引擎（設計 §4.1） */
export function soundKind(s: {
  engine: 'basic' | 'botanica';
  botanica: { mood: Mood };
}): SoundKind {
  if (s.engine === 'basic') return 'basic';
  return s.botanica.mood === 'dark' ? 'ritual' : 'botanica';
}

const PATTERN_LABEL: Record<PatternId, string> = { roll: '滾', sink: '沉' };

/** 熱度條後面的字（設計 §4.3）：ritual 顯示層與型（無聲、層 1・滾…），其他引擎沒有 */
export function heatLabel(r: { layer: Layer; pattern: PatternId } | null): string | null {
  if (!r) return null;
  return r.layer === 0 ? '無聲' : `層 ${r.layer}・${PATTERN_LABEL[r.pattern]}`;
}

/** 原本的引擎沒有拍子、或引擎還沒建（還沒互動過）時，一拍枯園空這麼久（ms） */
const NO_BEAT_MS = 600;

/**
 * 一拍枯園之前「空」多久（ms），照拍手設計「音樂先收，空一拍 → 再枯」：
 * ritual＝到下一個小節線（音樂在那裡退到無聲）＋ 一拍；Botanica＝一拍；原本＝0.6 秒。
 */
export function witherLeadMs(
  kind: SoundKind,
  engine: { bpm: number; msToNextBar?: () => number } | null,
): number {
  if (!engine || kind === 'basic') return NO_BEAT_MS;
  const beat = 60000 / engine.bpm;
  return kind === 'ritual' && engine.msToNextBar ? engine.msToNextBar() + beat : beat;
}
