import * as Tone from 'tone';
import type { LayerName } from '../params';

/**
 * 主混音：各層 Gain → dry（切斷）→ tone（整體低通）→ master → Limiter → 輸出；
 * 另有一條 send → 共用 Reverb → master。殘響不經過 dry，所以切斷時尾巴還在。
 */
export class Bus {
  readonly master = new Tone.Gain(0.8);
  readonly limiter = new Tone.Limiter(-3);
  readonly reverb = new Tone.Reverb({ decay: 6, preDelay: 0.03, wet: 1 });
  private readonly sendGain = new Tone.Gain(0.35);
  private readonly dry = new Tone.Gain(1);
  private readonly tone = new Tone.Filter(20000, 'lowpass');
  private readonly layers = new Map<LayerName, Tone.Gain>();

  constructor() {
    this.master.chain(this.limiter, Tone.getDestination());
    this.dry.chain(this.tone, this.master);
    this.sendGain.chain(this.reverb, this.master);
  }

  layer(name: LayerName): Tone.Gain {
    let g = this.layers.get(name);
    if (!g) {
      g = new Tone.Gain(1);
      g.connect(this.dry);
      this.layers.set(name, g);
    }
    return g;
  }

  /** 進殘響的 aux 輸入 */
  send(): Tone.Gain {
    return this.sendGain;
  }

  setMasterVolume(v: number, rampSec = 0.1): void {
    this.master.gain.rampTo(v, rampSec);
  }

  /** 乾聲在 at 抽掉 durationSec 秒（8 ms 滑下、30 ms 滑回，不會爆音）；殘響照響 */
  cut(at: number, durationSec: number): void {
    const g = this.dry.gain;
    // at 是拍子時間，只防排到過去（見 bass.ts 的 startTime）
    const t = Math.max(at, Tone.immediate());
    const end = t + Math.max(0.01, durationSec);
    // 從當下的值滑下去：前一個切斷可能還沒滑回 1，硬設成 1 會在一個取樣內跳上去
    g.cancelAndHoldAtTime(t);
    g.linearRampToValueAtTime(0, t + 0.008);
    g.setValueAtTime(0, end);
    g.linearRampToValueAtTime(1, end + 0.03);
  }

  /** 整體低通（只過乾聲） */
  setTone(hz: number, rampSec: number): void {
    this.tone.frequency.rampTo(Math.min(20000, Math.max(200, hz)), Math.max(0.01, rampSec));
  }

  dispose(): void {
    for (const g of this.layers.values()) g.dispose();
    this.dry.dispose();
    this.tone.dispose();
    this.sendGain.dispose();
    this.reverb.dispose();
    this.limiter.dispose();
    this.master.dispose();
  }
}
