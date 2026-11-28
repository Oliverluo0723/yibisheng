import * as Tone from 'tone';
import { mtof } from '../scale';
import type { HitVoice } from '../types';
import type { RitualBus } from './bus';
import { disposeOnEnd } from './oneShot';

/** 身體 D2、超低 D1 */
const BODY_HZ = mtof(38);
const SUB_HZ = mtof(26);
/** 起音高 1.5 個半音、15 ms 落定（音高幾乎平） */
const PITCH_UP = 2 ** (1.5 / 12);
const PITCH_SETTLE = 0.015;
/** 峰值 0.5 × 力度 */
const PEAK = 0.5;

// 各路的基準音量（面板的音量是倍率，乘在 bus.channel 上）。數值照試聽頁，量表驗過
const BODY_VOL = 0.7;
const SUB_BASE = 0.35;
const HARM_BASE = 0.35;
const HARM_DRIVE = 5;
const HARM_DMAX = 12;
/** 泛音層的帶通（Hz）：身體過 tanh 之後只留這一段；演出換根音時整段跟著移 */
const HARM_HP_HZ = 150;
const HARM_LP_HZ = 600;
/** 起音的敲擊聲（1.7 → 1.1 kHz、約 10 ms），補 1–3 kHz；跟 body 那一路 */
const CLICK_AMP = 0.5;
/** 反拍：700 Hz 的噪音身體、180 Hz 的短鼓身、1.9 kHz 的「啪」 */
const BB_NOISE_VOL = 0.5;
const BB_BODY_VOL = 0.25;
const SNAP_VOL = 1.4;
/** 反拍的噪音身體送房間 */
const BB_SEND = 0.12;

/**
 * 低頻重擊與反拍（spec §6，移植 z.ts 的 lowHit／backbeat）。
 * 重擊的振盪器一直開著、單音，靠包絡出聲（密的連打不會相位打架）；重觸發前 cancelAndHoldAtTime，
 * 前一下的尾巴不會跳掉（理由見 botanica/layers/bass.ts）。at 都是拍子給的 time，原樣用。
 */
export class Hits implements HitVoice {
  private readonly body = new Tone.Oscillator(BODY_HZ, 'sine');
  private readonly bodyTri = new Tone.Oscillator(BODY_HZ, 'triangle');
  private readonly triGain = new Tone.Gain(0.1);
  private readonly sub = new Tone.Oscillator(SUB_HZ, 'sine');
  private readonly hEnv = new Tone.Gain(0);
  private readonly sEnv = new Tone.Gain(0);
  private readonly bodyVol = new Tone.Gain(BODY_VOL);
  private readonly subVol = new Tone.Gain(SUB_BASE);
  // 泛音層：身體過 tanh 後只留 150–600 Hz，筆電喇叭才聽得到
  private readonly harmDrive = new Tone.Gain(HARM_DRIVE / HARM_DMAX);
  private readonly harmShaper = new Tone.WaveShaper((x) => Math.tanh(HARM_DMAX * x), 8192);
  private readonly harmHP = new Tone.Filter({
    frequency: HARM_HP_HZ,
    type: 'highpass',
    rolloff: -24,
  });
  private readonly harmLP = new Tone.Filter({
    frequency: HARM_LP_HZ,
    type: 'lowpass',
    rolloff: -24,
  });
  /** 現在的根音（相對 D 的半音）：泛音層的帶通只在換根音時重設 */
  private semi = 0;
  private readonly harmVol = new Tone.Gain(HARM_BASE);
  private readonly clickVol = new Tone.Gain(CLICK_AMP);

  private readonly bbNoise = new Tone.NoiseSynth({
    noise: { type: 'pink' },
    envelope: { attack: 0.002, decay: 0.12, sustain: 0, release: 0.03 },
  });
  private readonly bbBP = new Tone.Filter({ frequency: 700, type: 'bandpass', Q: 1.2 });
  private readonly bbVol = new Tone.Gain(BB_NOISE_VOL);
  private readonly bbSend = new Tone.Gain(BB_SEND);
  private readonly bbBodyVol = new Tone.Gain(BB_BODY_VOL);
  // 「啪」的前緣：白噪音過帶通 1.9 kHz、約 50 ms；700 Hz 那層留著當身體
  private readonly snap = new Tone.NoiseSynth({
    noise: { type: 'white' },
    envelope: { attack: 0.0005, decay: 0.05, sustain: 0, release: 0.01 },
  });
  private readonly snapBP = new Tone.Filter({ frequency: 1900, type: 'bandpass', Q: 1.5 });
  private readonly snapVol = new Tone.Gain(SNAP_VOL);

  constructor(bus: RitualBus) {
    this.body.connect(this.hEnv);
    this.bodyTri.chain(this.triGain, this.hEnv);
    this.sub.connect(this.sEnv);
    this.hEnv.chain(this.bodyVol, bus.channel('body'));
    this.sEnv.chain(this.subVol, bus.channel('sub'));
    this.harmShaper.oversample = '4x';
    this.hEnv.chain(
      this.harmDrive,
      this.harmShaper,
      this.harmHP,
      this.harmLP,
      this.harmVol,
      bus.channel('harm'),
    );
    this.clickVol.connect(bus.channel('body'));
    this.body.start();
    this.bodyTri.start();
    this.sub.start();

    const bb = bus.channel('backbeat');
    this.bbNoise.chain(this.bbBP, this.bbVol, bb);
    this.bbVol.chain(this.bbSend, bus.send('backbeat'));
    this.bbBodyVol.connect(bb);
    this.snap.chain(this.snapBP, this.snapVol, bb);
  }

  /**
   * 一下低頻重擊：2 ms 起 → 120 ms 到 −10 dB → 400 ms 到 −20 dB → 750 ms 到 −50 dB → 800 ms 歸零，
   * 時間都乘 lenMul（型的長度倍率 × 面板的重擊長度）。
   * semi＝根音（相對 D 的半音，演出用）：身體（正弦＋三角波）跟著移；泛音層是身體過 tanh 來的，
   * 它的帶通（150–600 Hz）也一起乘同一個倍率，整個音色平移——帶通不動的話，身體到 G2、A2 時
   * 飽和後的基頻會漏過 150 Hz 的高通，150 Hz 以下多出一大塊（離線驗收頁量到 61％，範圍 38–52）。
   * 超低 D1 留在原位（移了會掉出喇叭的範圍），敲擊聲也不移。
   */
  low(at: number, vel: number, lenMul: number, semi = 0): void {
    const t = at;
    const L = Number.isFinite(lenMul) && lenMul > 0 ? lenMul : 1;
    const v = Math.min(1, Math.max(0, vel));
    if (v <= 0) return;
    const st = Number.isFinite(semi) ? semi : 0;
    const ratio = 2 ** (st / 12);
    const bodyHz = BODY_HZ * ratio;
    if (st !== this.semi) {
      this.semi = st;
      this.harmHP.frequency.setValueAtTime(HARM_HP_HZ * ratio, t);
      this.harmLP.frequency.setValueAtTime(HARM_LP_HZ * ratio, t);
    }
    for (const [f, hz] of [
      [this.body.frequency, bodyHz],
      [this.bodyTri.frequency, bodyHz],
      [this.sub.frequency, SUB_HZ],
    ] as const) {
      f.cancelScheduledValues(t);
      f.setValueAtTime(hz * PITCH_UP, t);
      f.exponentialRampToValueAtTime(hz, t + PITCH_SETTLE);
    }
    const pk = PEAK * v;
    const a = t + 0.002;
    for (const e of [this.hEnv.gain, this.sEnv.gain]) {
      // 停在當下的值：前一下的尾巴不會跳掉
      e.cancelAndHoldAtTime(t);
      e.linearRampToValueAtTime(pk, a);
      e.exponentialRampToValueAtTime(pk * 0.316, a + 0.12 * L);
      e.exponentialRampToValueAtTime(pk * 0.1, a + 0.4 * L);
      e.exponentialRampToValueAtTime(pk * 0.003, a + 0.75 * L);
      e.linearRampToValueAtTime(0, a + 0.8 * L);
    }
    this.click(t, v);
  }

  /** 敲擊聲：1.7 → 1.1 kHz、8 ms 落、約 10 ms 消失。每下自己一個振盪器，播完 dispose（見 oneShot.ts） */
  private click(t: number, vel: number): void {
    const o = new Tone.ToneOscillatorNode(1700, 'sine');
    const ce = new Tone.Gain(0);
    o.chain(ce, this.clickVol);
    o.frequency.setValueAtTime(1700, t);
    o.frequency.exponentialRampToValueAtTime(1100, t + 0.008);
    ce.gain.setValueAtTime(0, t);
    ce.gain.linearRampToValueAtTime(vel, t + 0.0005);
    ce.gain.setTargetAtTime(0, t + 0.0005, 0.003);
    disposeOnEnd(o, ce);
    o.start(t);
    o.stop(t + 0.03);
  }

  /** 反拍：粉紅噪音過帶通 700 ＋ 200 → 180 Hz 的短鼓身 ＋ 1.9 kHz 的「啪」。沒有 hat */
  backbeat(at: number): void {
    const t = at;
    this.bbNoise.triggerAttackRelease(0.1, t, 0.9);
    this.snap.triggerAttackRelease(0.04, t, 0.9);
    const o = new Tone.ToneOscillatorNode(200, 'sine');
    const e = new Tone.Gain(0);
    o.chain(e, this.bbBodyVol);
    o.frequency.setValueAtTime(200, t);
    o.frequency.exponentialRampToValueAtTime(180, t + 0.02);
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(1, t + 0.001);
    e.gain.setTargetAtTime(0, t + 0.001, 0.035);
    disposeOnEnd(o, e);
    o.start(t);
    o.stop(t + 0.25);
  }

  dispose(): void {
    for (const n of [
      this.body,
      this.bodyTri,
      this.triGain,
      this.sub,
      this.hEnv,
      this.sEnv,
      this.bodyVol,
      this.subVol,
      this.harmDrive,
      this.harmShaper,
      this.harmHP,
      this.harmLP,
      this.harmVol,
      this.clickVol,
      this.bbNoise,
      this.bbBP,
      this.bbVol,
      this.bbSend,
      this.bbBodyVol,
      this.snap,
      this.snapBP,
      this.snapVol,
    ]) {
      n.dispose();
    }
  }
}
