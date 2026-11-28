import * as Tone from 'tone';

/** 人聲格子的原生 AudioBuffer → Tone 的（同一個 AudioBuffer 只包一次；錄音換了就是新的 AudioBuffer） */
const cache = new WeakMap<AudioBuffer, Tone.ToneAudioBuffer>();

export function toneBuffer(b: AudioBuffer): Tone.ToneAudioBuffer {
  let t = cache.get(b);
  if (!t) {
    t = new Tone.ToneAudioBuffer(b);
    cache.set(b, t);
  }
  return t;
}
