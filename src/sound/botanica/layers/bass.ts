import * as Tone from 'tone';
import type { Bus } from '../audio/bus';
import { LayerBase } from './base';
import type { BassLayer, BassOpts } from './types';

/** 三角波比正弦波小 14 dB：補一點泛音，筆電喇叭才聽得出音高 */
const TRIANGLE_GAIN = 10 ** (-14 / 20);
/** 新音進來時舊音淡出的時間 */
const HANDOFF_SEC = 0.1;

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
    const t = Math.max(o.at ?? Tone.now(), Tone.now());
    const g = this.env.gain;
    const peak = Math.min(1, Math.max(0, o.velocity)) * 0.5;
    // 舊音先淡出，再換頻率、起新音
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.getValueAtTime(t), t);
    g.linearRampToValueAtTime(0, t + HANDOFF_SEC);
    const start = t + HANDOFF_SEC;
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
    const t = Math.max(at ?? Tone.now(), Tone.now());
    const g = this.env.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.getValueAtTime(t), t);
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
