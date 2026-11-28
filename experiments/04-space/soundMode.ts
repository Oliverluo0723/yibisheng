// 04 的聲音：現在該是哪個引擎、熱度條後面寫什麼、一拍枯園空多久。純函式，不碰 Tone.js（可以單元測試）。
import type { Mood } from '../../src/sound/botanica/params';
import type { Layer, PatternId } from '../../src/sound/ritual/patterns';
import { ROOT_NAME, type Section } from '../../src/sound/ritual/show';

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
const SECTION_LABEL: Record<Exclude<Section, 'silent' | 'po'>, string> = {
  xu: '序',
  qi: '起',
  tui: '推',
  man: '滿',
};

/**
 * 熱度條後面的字（設計 §4.3、ritual-show 設計 §4.6），其他引擎沒有：
 * 演出在走時顯示段落、型、根音（無聲、序・滾、推・滾 F、滿・沉 A、破、收・滾；根音是 D 時不寫）；
 * 演出關掉或鎖層（section 是 null、或沒給）照舊顯示層與型（無聲、層 1・滾…）
 */
export function heatLabel(
  r: {
    layer: Layer;
    pattern: PatternId;
    section?: Section | null;
    root?: number;
    retreat?: boolean;
  } | null,
): string | null {
  if (!r) return null;
  const pat = PATTERN_LABEL[r.pattern];
  const sec = r.section ?? null;
  if (sec === null) return r.layer === 0 ? '無聲' : `層 ${r.layer}・${pat}`;
  if (sec === 'silent') return '無聲';
  if (sec === 'po') return '破';
  if (r.retreat) return `收・${pat}`;
  const root = r.root ?? 0;
  const name = root === 0 ? '' : ` ${ROOT_NAME[root] ?? ''}`;
  return `${SECTION_LABEL[sec]}・${pat}${name}`;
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
