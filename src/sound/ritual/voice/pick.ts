// 人聲怎麼用（純邏輯，不碰 Tone.js）：樹聲「人」用哪一格、一個音從哪裡起播、點綴有哪些片段。
// 照試聽頁 experiments/proto-groove/z.ts 的 human 與 z-extras.ts 的 sprinkle。
import type { Chop, Pitch } from './analyse';

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

/** 樹聲「人」的音源：第 1 格有音高用第 1 格，否則第 2 格有音高用第 2 格，都沒有就用有的那格（不變調） */
export function pickHuman<T extends { pitch: Pitch | null }>(a: T | null, b: T | null): T | null {
  return a?.pitch ? a : b?.pitch ? b : (a ?? b);
}

export type HumanPlay = {
  /** 播放速度（變調） */
  rate: number;
  /** 從素材的第幾秒起播 */
  off: number;
  /** 起音要不要從 glide 個半音外滑進來（只有變調的才滑） */
  glide: boolean;
};

/**
 * 一個「人」的音：量得到音高就變調到 midi，起點在最穩那段裡挑（留得下 dur × rate 秒的素材）；
 * 量不到就不變調，起點在整段裡挑。len＝素材多長（秒）、dur＝這個音多長、pick 0..1＝挑哪裡。
 */
export function humanPlay(
  src: { pitch: Pitch | null; len: number },
  midi: number,
  dur: number,
  pick: number,
): HumanPlay {
  const p = clamp01(pick);
  const { pitch } = src;
  if (!pitch) return { rate: 1, off: p * Math.max(0, src.len - dur), glide: false };
  const rate = 2 ** ((midi - pitch.midi) / 12);
  return { rate, off: pitch.off + p * Math.max(0, pitch.dur - dur * rate), glide: true };
}

/** 人聲點綴的片段：第 4、5 格切出來的接在一起（slot＝來自哪一格，播的時候拿它的聲音） */
export function sprinkleChops<T extends { chops: readonly Chop[] }>(
  slots: readonly (T | null)[],
): (Chop & { slot: T })[] {
  return slots.flatMap((slot) => (slot ? slot.chops.map((c) => ({ slot, ...c })) : []));
}
