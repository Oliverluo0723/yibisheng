import * as Tone from 'tone';
import { mulberry32 } from '../../../growth/rng';
import type { ExtraName } from '../params';
import { mtof } from '../scale';
import type { ExtraVoices } from '../types';
import { sprinkleChops } from '../voice/pick';
import type { VoiceSource } from '../voice/source';
import type { RitualBus } from './bus';
import { disposeOnEnd } from './oneShot';
import { toneBuffer } from './voiceBuf';

/** 各自的基準音量（面板的音量是倍率，乘在 bus.channel 上）。照試聽頁 z-extras.ts */
const BASE: Record<ExtraName, number> = {
  throat: 0.5,
  gong: 0.35,
  harp: 0.3,
  inhale: 0.35,
  crack: 0.4,
  breath: 0.25,
  sprinkle: 0.4,
};

/** 喉音的音高固定 D2 */
const THROAT_MIDI = 38;
/** 喉音母音：嗚 → 喔 → 啊（男聲的前三個共振峰，略往暗的方向調） */
const VOWELS: readonly (readonly [number, number, number])[] = [
  [300, 870, 2240],
  [470, 820, 2300],
  [730, 1090, 2440],
];
const FORMANT_GAIN = [1, 0.45, 0.12];
const THROAT_OPEN_SEC = 0.08;
const THROAT_CLOSE_SEC = 0.4;
const VOWEL_RAMP_SEC = 0.08;

/** 暗鑼：不成整數比的分音（基頻 98 Hz，G2 在五聲裡），各自的衰減秒數 */
const GONG_HZ = 98;
const GONG = [
  { r: 1, a: 1, d: 5.5 },
  { r: 1.47, a: 0.6, d: 5 },
  { r: 2.09, a: 0.45, d: 4.5 },
  { r: 2.56, a: 0.35, d: 4 },
  { r: 3.18, a: 0.25, d: 3.5 },
  { r: 3.74, a: 0.18, d: 3 },
  { r: 4.53, a: 0.12, d: 2.5 },
];
const GONG_SEND = 0.6;
/** 人聲點綴送房間的量（試聽頁） */
const SPRINKLE_SEND = 0.25;

/**
 * 口簧：試聽頁 2 小節動機的 11 個音（帶通掃到多高、力度），照順序。引擎的 HARP_STEPS 也是 11 格，
 * 格子不同（避開拍點），用第幾個音（index）對應。
 */
const HARP: readonly { peak: number; vel: number }[] = [
  { peak: 830, vel: 0.8 },
  { peak: 640, vel: 0.6 },
  { peak: 900, vel: 0.9 },
  { peak: 580, vel: 0.6 },
  { peak: 770, vel: 0.8 },
  { peak: 900, vel: 0.9 },
  { peak: 640, vel: 0.6 },
  { peak: 830, vel: 0.8 },
  { peak: 580, vel: 0.5 },
  { peak: 770, vel: 0.7 },
  { peak: 900, vel: 0.9 },
];

/**
 * 七個特別聲音（spec §8，移植 z-extras.ts），各接自己的 bus.channel(name)。人聲點綴用人聲的第 4、5 格
 * （voices，沒有就不出聲），其他六個是合成的、不依賴素材。
 * 時間：拍子給的 at 原樣用；喉音與沒給 at 的枯聲是 UI 事件或逾時檢查直接叫的，用 Tone.now()。
 * 持續的音源（喉音、口簧、吸入、呼吸）建好就一直開著，靠包絡出聲。
 */
export class Extras implements ExtraVoices {
  private readonly base: Record<ExtraName, Tone.Gain>;
  private readonly nodes: { dispose(): unknown }[] = [];

  // 喉音
  private readonly tSaw = this.keep(new Tone.Oscillator(mtof(THROAT_MIDI), 'sawtooth'));
  private readonly tPulse = this.keep(new Tone.PulseOscillator(mtof(THROAT_MIDI), 0.3));
  private readonly tEnv = this.keep(new Tone.Gain(0));
  private readonly tFormants: Tone.Filter[];
  private throatOpen = false;

  // 暗鑼
  private readonly gongLP = this.keep(
    new Tone.Filter({ frequency: 900, type: 'lowpass', rolloff: -12 }),
  );

  // 口簧
  private readonly hBP = this.keep(new Tone.Filter({ frequency: 280, type: 'bandpass', Q: 9 }));
  private readonly hEnv = this.keep(new Tone.Gain(0));

  // 吸入
  private readonly iBP = this.keep(new Tone.Filter({ frequency: 500, type: 'bandpass', Q: 1.2 }));
  private readonly iTone = this.keep(new Tone.Oscillator(mtof(50), 'triangle'));
  private readonly iEnv = this.keep(new Tone.Gain(0));

  // 枯聲
  private readonly cNoise = this.keep(
    new Tone.NoiseSynth({
      noise: { type: 'white' },
      envelope: { attack: 0.0005, decay: 0.008, sustain: 0, release: 0.003 },
    }),
  );
  private readonly cBP = this.keep(new Tone.Filter({ frequency: 1500, type: 'bandpass', Q: 2.5 }));
  private readonly crackRng = mulberry32(3131);
  /** 上一串乾裂排到哪裡（AudioContext 秒） */
  private crackEnd = Number.NEGATIVE_INFINITY;

  // 呼吸（只做噪音版）
  private readonly bBP = this.keep(new Tone.Filter({ frequency: 700, type: 'bandpass', Q: 0.7 }));
  private readonly bEnv = this.keep(new Tone.Gain(0));

  constructor(
    bus: RitualBus,
    private readonly voices: VoiceSource | null = null,
  ) {
    this.base = Object.fromEntries(
      (Object.keys(BASE) as ExtraName[]).map((n) => [
        n,
        this.keep(new Tone.Gain(BASE[n])).connect(bus.channel(n)),
      ]),
    ) as Record<ExtraName, Tone.Gain>;

    // ───── 喉音：鋸齒＋脈衝 → 三個帶通（母音）→ 包絡 → 低通 2500 ─────
    const tSrc = this.keep(new Tone.Gain(0.5));
    const tPulseGain = this.keep(new Tone.Gain(0.5));
    this.tSaw.connect(tSrc);
    this.tPulse.chain(tPulseGain, tSrc);
    // 抖動（很慢的隨機）＋ 很慢的顫音，都加在 detune 上（cents）
    const jitter = this.keep(new Tone.Noise('brown'));
    const jitLP = this.keep(new Tone.Filter(6, 'lowpass'));
    const jitAmt = this.keep(new Tone.Gain(60));
    jitter.chain(jitLP, jitAmt);
    const vib = this.keep(new Tone.LFO({ frequency: 3.2, min: -10, max: 10 }));
    for (const o of [this.tSaw, this.tPulse]) {
      jitAmt.connect(o.detune);
      vib.connect(o.detune);
    }
    const tLP = this.keep(new Tone.Filter({ frequency: 2500, type: 'lowpass', rolloff: -24 }));
    this.tEnv.chain(tLP, this.base.throat);
    this.tFormants = (VOWELS[0] as readonly number[]).map((f, i) => {
      const bp = this.keep(new Tone.Filter({ frequency: f, type: 'bandpass', Q: 6 + i * 2 }));
      const g = this.keep(new Tone.Gain((FORMANT_GAIN[i] as number) * 4));
      tSrc.chain(bp, g, this.tEnv);
      return bp;
    });
    this.tSaw.start();
    this.tPulse.start();
    jitter.start();
    vib.start();

    // ───── 暗鑼：分音 → 低通 900 → 暗鑼那一路，另送房間 ─────
    this.gongLP.connect(this.base.gong);
    this.base.gong.chain(this.keep(new Tone.Gain(GONG_SEND)), bus.send('gong'));

    // ───── 口簧：D2 脈衝波 → 高 Q 帶通（掃）→ 包絡 ─────
    const hOsc = this.keep(new Tone.PulseOscillator(mtof(38), 0.15));
    hOsc.chain(this.hBP, this.hEnv, this.base.harp);
    hOsc.start();

    // ───── 吸入：粉紅噪音過帶通（往上掃）＋ 小聲的三角波（往上滑）→ 包絡 ─────
    const iNoise = this.keep(new Tone.Noise('pink'));
    const iToneGain = this.keep(new Tone.Gain(0.15));
    iNoise.chain(this.iBP, this.iEnv);
    this.iTone.chain(iToneGain, this.iEnv);
    this.iEnv.connect(this.base.inhale);
    iNoise.start();
    this.iTone.start();

    // ───── 枯聲：短的乾裂（白噪音過帶通）＋ 60 Hz 的悶響 ─────
    this.cNoise.chain(this.cBP, this.base.crack);

    // ───── 呼吸：悶的粉紅噪音 → 帶通 → 包絡 ─────
    const bNoise = this.keep(new Tone.Noise('pink'));
    bNoise.chain(this.bBP, this.bEnv, this.base.breath);
    bNoise.start();

    // ───── 人聲點綴：每一下一個音源直接接進來，另送房間 ─────
    this.base.sprinkle.chain(this.keep(new Tone.Gain(SPRINKLE_SEND)), bus.send('sprinkle'));
  }

  private keep<T extends { dispose(): unknown }>(n: T): T {
    this.nodes.push(n);
    return n;
  }

  /** 0..1＝母音張開多少（筆速）；null＝放開。第一次給數字時開門（80 ms），null 收掉（400 ms） */
  throat(open: number | null): void {
    const t = Tone.now();
    const g = this.tEnv.gain;
    if (open === null) {
      if (!this.throatOpen) return;
      this.throatOpen = false;
      g.cancelAndHoldAtTime(t);
      g.linearRampToValueAtTime(0, t + THROAT_CLOSE_SEC);
      return;
    }
    if (!this.throatOpen) {
      this.throatOpen = true;
      g.cancelAndHoldAtTime(t);
      g.linearRampToValueAtTime(1, t + THROAT_OPEN_SEC);
    }
    this.setVowel(Number.isFinite(open) ? open : 0);
  }

  /** 母音在 嗚(0)…喔(0.5)…啊(1) 之間內插 */
  private setVowel(open: number): void {
    const x = Math.max(0, Math.min(1, open)) * 2;
    const i = Math.min(1, Math.floor(x));
    const f = x - i;
    this.tFormants.forEach((bp, k) => {
      const a = (VOWELS[i] as readonly number[])[k] as number;
      const b = (VOWELS[i + 1] as readonly number[])[k] as number;
      bp.frequency.rampTo(a + (b - a) * f, VOWEL_RAMP_SEC);
    });
  }

  /** 7 個不成整數比的正弦分音，尾巴 2.5–5.5 秒；每個分音播完 dispose */
  gong(at: number): void {
    const t = at;
    for (const p of GONG) {
      const o = new Tone.ToneOscillatorNode(GONG_HZ * p.r, 'sine');
      const e = new Tone.Gain(0);
      o.chain(e, this.gongLP);
      e.gain.setValueAtTime(0, t);
      e.gain.linearRampToValueAtTime(p.a * 0.25, t + 0.006);
      e.gain.setTargetAtTime(0, t + 0.006, p.d / 5);
      disposeOnEnd(o, e);
      o.start(t);
      o.stop(t + p.d + 0.2);
    }
  }

  /** 帶通掃 280 → 峰值（580–900）→ 380 Hz；index＝動機裡第幾個音。2026-11-28 使用者要低一點：原本 400 → 900–1400 → 600 */
  harp(at: number, index: number): void {
    const h = HARP[((Math.trunc(index) % HARP.length) + HARP.length) % HARP.length];
    if (!h) return;
    const t = at;
    const f = this.hBP.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(280, t);
    f.exponentialRampToValueAtTime(h.peak, t + 0.04);
    f.exponentialRampToValueAtTime(380, t + 0.18);
    const e = this.hEnv.gain;
    e.cancelAndHoldAtTime(t);
    e.linearRampToValueAtTime(h.vel, t + 0.004);
    e.setTargetAtTime(0, t + 0.004, 0.07);
  }

  /** 一拍長的指數漸強，在小節線瞬間切斷 */
  inhale(at: number, beatSec: number): void {
    const t = at;
    const end = t + Math.max(0.05, beatSec);
    this.iBP.frequency.cancelScheduledValues(t);
    this.iBP.frequency.setValueAtTime(500, t);
    this.iBP.frequency.exponentialRampToValueAtTime(1500, end);
    this.iTone.frequency.cancelScheduledValues(t);
    this.iTone.frequency.setValueAtTime(mtof(50), t);
    this.iTone.frequency.exponentialRampToValueAtTime(mtof(62), end);
    const e = this.iEnv.gain;
    e.cancelAndHoldAtTime(t);
    e.setValueAtTime(0.003, t);
    e.exponentialRampToValueAtTime(1, end - 0.003);
    e.linearRampToValueAtTime(0, end);
  }

  /**
   * 3–6 個 5–15 ms 的乾裂聲 ＋ 一下 60 Hz 的悶響。沒給 at（枝斷、枯完）就是現在。
   * 一串最長約 0.45 秒、排在未來；上一串還沒響完又來一串時接在它後面：
   * 乾裂共用一個 NoiseSynth，比已排的時間早觸發會丟「Start time must be strictly greater」。
   */
  crack(at?: number): void {
    const t = Math.max(at ?? Tone.now(), this.crackEnd + 0.01);
    const r = this.crackRng;
    const n = 3 + Math.floor(r() * 4);
    let tt = t;
    for (let i = 0; i < n; i++) {
      const dur = 0.005 + r() * 0.01;
      this.cBP.frequency.setValueAtTime(800 + r() * 1700, tt);
      this.cNoise.triggerAttackRelease(dur, tt, 0.6 + r() * 0.4);
      tt += dur + 0.02 + r() * 0.04;
    }
    this.crackEnd = tt;
    const o = new Tone.ToneOscillatorNode(60, 'sine');
    const e = new Tone.Gain(0);
    o.chain(e, this.base.crack);
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(0.6, t + 0.004);
    e.gain.setTargetAtTime(0, t + 0.004, 0.025);
    disposeOnEnd(o, e);
    o.start(t);
    o.stop(t + 0.12);
  }

  /** 兩小節一吸一吐：吸＝漸強、帶通往上；吐＝漸弱、帶通往下；off＝0.2 秒收掉 */
  breath(at: number, phase: 0 | 1 | 'off', barSec: number): void {
    const t = at;
    const e = this.bEnv.gain;
    e.cancelAndHoldAtTime(t);
    if (phase === 'off') {
      e.linearRampToValueAtTime(0, t + 0.2);
      return;
    }
    const inhaling = phase === 0;
    const end = t + Math.max(0.1, barSec);
    e.linearRampToValueAtTime(inhaling ? 1 : 0.05, end);
    const f = this.bBP.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(inhaling ? 600 : 1000, t);
    f.exponentialRampToValueAtTime(inhaling ? 1000 : 600, end);
  }

  /**
   * 人聲點綴（移植 z-extras.ts 的 sprinkle）：第 4、5 格切出來的片段輪流用（index），
   * 變調 semi 個半音（片段跟著變短）。兩格都沒有就不出聲。
   */
  sprinkle(at: number, index: number, semi: number): void {
    const chops = sprinkleChops([this.voices?.get(3) ?? null, this.voices?.get(4) ?? null]);
    if (chops.length === 0) return;
    const i = ((Math.trunc(index) % chops.length) + chops.length) % chops.length;
    const c = chops[i];
    if (!c) return;
    const rate = 2 ** ((Number.isFinite(semi) ? semi : 0) / 12);
    const src = new Tone.ToneBufferSource({
      url: toneBuffer(c.slot.buffer),
      playbackRate: rate,
      fadeIn: 0.003,
      fadeOut: 0.02,
    }).connect(this.base.sprinkle);
    disposeOnEnd(src);
    src.start(at, c.off, c.dur / rate);
  }

  dispose(): void {
    for (const n of this.nodes) n.dispose();
    this.nodes.length = 0;
  }
}
