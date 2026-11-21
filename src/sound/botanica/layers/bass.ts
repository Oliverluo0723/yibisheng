import * as Tone from 'tone';
import type { Bus } from '../audio/bus';
import { LayerBase } from './base';
import type { BassLayer, BassOpts } from './types';

/** 三角波比正弦波小 14 dB：補一點泛音，筆電喇叭才聽得出音高 */
const TRIANGLE_GAIN = 10 ** (-14 / 20);
/** 新音進來時舊音淡出的時間 */
const HANDOFF_SEC = 0.1;

/**
 * 有給 at（Transport 回呼的拍子時間）就以它為準，只防排到過去：at 一定 ≤ Tone.now()（now 含 lookAhead），
 * 用 max(at, Tone.now()) 會讓每個音晚 0–100 ms 隨機抖（voices.ts 修過同一個問題）。沒給就用 Tone.now()。
 */
function startTime(at: number | undefined): number {
  return at !== undefined ? Math.max(at, Tone.immediate()) : Tone.now();
}

/**
 * 暗：合成低音。正弦 + 小聲的三角波 → 包絡 → 低通 400 Hz → 層輸出。
 * 不送殘響（低音進殘響會糊）。振盪器一直開著，靠包絡控制出聲；同時只有一個音。
 */
export class Bass extends LayerBase implements BassLayer {
  private readonly sine = new Tone.Oscillator(110, 'sine');
  private readonly tri = new Tone.Oscillator(110, 'triangle');
  private readonly triGain = new Tone.Gain(TRIANGLE_GAIN);
  private readonly env = new Tone.Gain(0);
  private readonly filter = new Tone.Filter(400, 'lowpass');

  constructor(bus: Bus) {
    super(bus, 'bass');
    this.sine.connect(this.env);
    this.tri.chain(this.triGain, this.env);
    this.env.chain(this.filter, this.out);
    this.sine.start();
    this.tri.start();
  }

  note(midi: number, o: BassOpts): void {
    if (!this.isOn) return;
    const t = startTime(o.at);
    const g = this.env.gain;
    const peak = Math.min(1, Math.max(0, o.velocity)) * 0.5;
    // 停在當下的值（不是上一個事件的值，否則正在跑的 attack／release 會整段不見）
    g.cancelAndHoldAtTime(t);
    // 舊音還在響才交棒淡出；已經安靜就直接在 t 起音，對在小節線上
    const handoff = g.getValueAtTime(t) > 0.001 ? HANDOFF_SEC : 0;
    if (handoff > 0) g.linearRampToValueAtTime(0, t + handoff);
    const start = t + handoff;
    const hz = Tone.Frequency(midi, 'midi').toFrequency();
    this.sine.frequency.setValueAtTime(hz, start);
    this.tri.frequency.setValueAtTime(hz, start);
    const peakAt = start + Math.max(0.01, o.attack);
    const holdEnd = peakAt + Math.max(0, o.hold);
    g.linearRampToValueAtTime(peak, peakAt);
    g.setValueAtTime(peak, holdEnd);
    g.linearRampToValueAtTime(0, holdEnd + Math.max(0.01, o.release));
  }

  stop(releaseSec: number, at?: number): void {
    const t = startTime(at);
    const g = this.env.gain;
    g.cancelAndHoldAtTime(t);
    g.linearRampToValueAtTime(0, t + Math.max(0.01, releaseSec));
  }

  dispose(): void {
    this.sine.dispose();
    this.tri.dispose();
    this.triGain.dispose();
    this.env.dispose();
    this.filter.dispose();
    this.wet.dispose();
  }
}
