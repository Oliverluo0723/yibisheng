import * as Tone from 'tone';
import type { MixName } from '../types';

/** 總線低通的範圍（面板可調） */
const LOWPASS_MIN = 1500;
const LOWPASS_MAX = 6000;
/** 實機 RMS −6.7 dBFS → 目標 −11…−12：補償從 10 降到 5.5 dB（試聽頁量的） */
const MAKEUP_DB = 5.5;
/** 演出的明暗最暗乘到這裡（總低通 × 明暗不會低於 LOWPASS_MIN × 這個） */
const BRIGHT_MIN = 0.1;

/** 這幾路不過低通：敲擊的尖要出得來 */
const OPEN: ReadonlySet<MixName> = new Set(['body', 'sub', 'harm', 'backbeat', 'top']);

type Strip = {
  /** 乾聲 → input */
  dry: Tone.Gain;
  /** 送殘響的那一份也跟著這一路的音量走；第一次有人要送才建 */
  wet: Tone.Gain | null;
};

/**
 * ritual 的總線（spec §6，移植 experiments/proto-groove/z.ts 的 buildGraph）：
 * 各路 Gain → input → 低通 3500（−24 dB/oct）→ 輕微 tanh 飽和 → 壓縮 → 補償 → Limiter −1 dB
 * → 主音量 → 輸出。另有一個很短的房間殘響（decay 0.8 秒），輸出接回 input（一起過低通與壓縮）。
 * 沒有 duck。各聲部自己的基準音量寫在各聲部裡，這裡每一路預設 1，只給面板的開關與音量調。
 */
export class RitualBus {
  /** 所有聲部接這裡（通常經過 channel(name)） */
  readonly input = new Tone.Gain(1);
  /** 進房間殘響的 aux；送多少由各聲部自己的 Gain 決定 */
  readonly roomSend = new Tone.Gain(1);
  /** limiter 之後、主音量之前，給量表接 */
  readonly tap: Tone.ToneAudioNode;
  private readonly lowpass = new Tone.Filter({ frequency: 3500, type: 'lowpass', rolloff: -24 });
  // tanh(3x) 配 1/3 的輸入：小訊號增益 1，峰值 1 時只壓 2–3 dB
  private readonly satIn = new Tone.Gain(1 / 3);
  private readonly sat = new Tone.WaveShaper((x) => Math.tanh(3 * x), 4096);
  private readonly comp = new Tone.Compressor({
    threshold: -24,
    ratio: 5,
    attack: 0.004,
    release: 0.15,
    knee: 8,
  });
  private readonly makeup = new Tone.Gain(Tone.dbToGain(MAKEUP_DB));
  /** 演出的音量（ritual-show 設計 §4.1）：補償之後、limiter 之前，跟面板的主音量與靜音分開 */
  private readonly showGain = new Tone.Gain(1);
  /** 不過低通的那一組（低頻重擊、反拍、尖的一層）：低通之後、飽和之前併進來 */
  private readonly open = new Tone.Gain(1);
  /** 進滿前停一拍：整個切掉 */
  private readonly cutGain = new Tone.Gain(1);
  /** 面板的總低通（Hz）與演出的明暗：低通實際的頻率＝兩個相乘 */
  private panelHz = 3500;
  private bright = 1;
  private readonly limiter = new Tone.Limiter(-1);
  private readonly master = new Tone.Gain(0.8);
  // 很短、很少的房間感；低頻的聲部不送
  private readonly room = new Tone.Reverb({ decay: 0.8, preDelay: 0.008, wet: 1 });
  private readonly strips = new Map<MixName, Strip>();

  constructor() {
    this.sat.oversample = '2x';
    this.input.chain(
      this.lowpass,
      this.satIn,
      this.sat,
      this.comp,
      this.makeup,
      this.cutGain,
      this.showGain,
      this.limiter,
      this.master,
      Tone.getDestination(),
    );
    this.open.connect(this.satIn);
    this.tap = this.limiter;
    this.roomSend.connect(this.room);
    this.room.connect(this.input);
  }

  /** 殘響的脈衝響應算好（Reverb 是非同步產生的；之前送進去的不出聲，不會出錯） */
  ready(): Promise<void> {
    return this.room.ready;
  }

  /** 這一路的乾聲入口（接到 input）；setLevel 調它 */
  channel(name: MixName): Tone.Gain {
    return this.strip(name).dry;
  }

  /** 這一路送殘響的入口：聲部自己接一個送多少的 Gain 進來。音量跟 channel 一起被 setLevel 調 */
  send(name: MixName): Tone.Gain {
    const s = this.strip(name);
    if (!s.wet) {
      s.wet = new Tone.Gain(s.dry.gain.value);
      s.wet.connect(this.roomSend);
    }
    return s.wet;
  }

  setLevel(name: MixName, v: number): void {
    const g = Number.isFinite(v) ? Math.max(0, v) : 0;
    const s = this.strip(name);
    s.dry.gain.rampTo(g, 0.05);
    s.wet?.gain.rampTo(g, 0.05);
  }

  /**
   * 面板的總線低通（Hz），夾在 1500..6000；實際的頻率還要乘演出的明暗。
   * 值沒變就不動（applyParams 每次都會送，不要把已經排好的明暗滑動切掉）
   */
  setLowpass(hz: number): void {
    const f = Number.isFinite(hz) ? hz : 3500;
    const panel = Math.min(LOWPASS_MAX, Math.max(LOWPASS_MIN, f));
    if (panel === this.panelHz) return;
    this.panelHz = panel;
    this.lowpass.frequency.rampTo(panel * this.bright, 0.05);
  }

  /**
   * 演出的音量（dB）與明暗（乘在面板的低通上）：從 at 起用 rampSec 滑過去，0＝在 at 瞬間切。
   * 不動主音量（面板的音量、靜音）
   */
  setShow(gainDb: number, bright: number, at: number, rampSec: number): void {
    const g = Tone.dbToGain(Number.isFinite(gainDb) ? Math.min(0, gainDb) : 0);
    this.bright = Number.isFinite(bright) ? Math.min(1, Math.max(BRIGHT_MIN, bright)) : 1;
    const hz = this.panelHz * this.bright;
    const ramp = Number.isFinite(rampSec) && rampSec > 0 ? rampSec : 0;
    const gain = this.showGain.gain;
    const freq = this.lowpass.frequency;
    gain.cancelAndHoldAtTime(at);
    freq.cancelAndHoldAtTime(at);
    if (ramp === 0) {
      gain.setValueAtTime(g, at);
      freq.setValueAtTime(hz, at);
    } else {
      gain.linearRampToValueAtTime(g, at + ramp);
      freq.exponentialRampToValueAtTime(hz, at + ramp);
    }
  }

  /** 從 at 到 until 整個靜音，until 瞬間回來 */
  cut(at: number, until: number): void {
    const g = this.cutGain.gain;
    g.setValueAtTime(1, at);
    g.linearRampToValueAtTime(0, at + 0.006);
    g.setValueAtTime(0, until - 0.001);
    g.setValueAtTime(1, until);
  }

  /** 主音量 0..1（limiter 之後，不改變壓縮的手感） */
  setVolume(v: number, rampSec = 0.1): void {
    const g = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
    this.master.gain.rampTo(g, rampSec);
  }

  dispose(): void {
    for (const s of this.strips.values()) {
      s.dry.dispose();
      s.wet?.dispose();
    }
    this.strips.clear();
    this.input.dispose();
    this.roomSend.dispose();
    this.room.dispose();
    this.lowpass.dispose();
    this.satIn.dispose();
    this.sat.dispose();
    this.comp.dispose();
    this.makeup.dispose();
    this.showGain.dispose();
    this.open.dispose();
    this.cutGain.dispose();
    this.limiter.dispose();
    this.master.dispose();
  }

  private strip(name: MixName): Strip {
    let s = this.strips.get(name);
    if (!s) {
      s = { dry: new Tone.Gain(1), wet: null };
      s.dry.connect(OPEN.has(name) ? this.open : this.input);
      this.strips.set(name, s);
    }
    return s;
  }
}
