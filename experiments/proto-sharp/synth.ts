// 拋棄式試聽草稿：「尖」的版本。照兩首參考曲量到的特徵做（很低的低音、很尖的敲擊、中間空、快），
// 型和音都是自己寫的，不重現任何一首、不取樣。只用原生 Web Audio，線上和 OfflineAudioContext 都能跑。

export type Opts = {
  /** 速度 */
  bpm: number;
  /** 低音重擊 */
  kick: boolean;
  /** 重擊的音高往下掃（關＝幾乎平的） */
  sweep: boolean;
  /** 重擊的尾巴拖長（關＝短） */
  longTail: boolean;
  /** 重擊的型：密（關＝疏） */
  dense: boolean;
  /** 拍（第 2、4 拍） */
  clap: boolean;
  /** 鼓：中低、有音高 */
  tom: boolean;
  /** 金屬 */
  metal: boolean;
  /** 細碎的高音 */
  hat: boolean;
  /** 有音高的敲擊：幾株（0–4） */
  tuned: number;
  /** 舊的特徵：悶的蓋子（3.5 kHz 低通） */
  lid: boolean;
  /** 舊的特徵：中間一直在的低鳴 */
  drone: boolean;
};

export const defaultOpts = (): Opts => ({
  bpm: 128,
  kick: true,
  sweep: true,
  longTail: true,
  dense: true,
  clap: true,
  tom: true,
  metal: true,
  hat: true,
  tuned: 2,
  lid: false,
  drone: false,
});

/** 各路的音量（離線量過頻段之後定的；window.__proto.mix 可以改來試） */
export const MIX = {
  kick: 0.35,
  /** 重擊的失真：越大泛音越多 */
  drive: 2.2,
  click: 0.35,
  clapBody: 0.8,
  clapTop: 0.18,
  tom: 0.2,
  metal: 0.07,
  hat: 0.07,
  wood: 0.58,
  pluck: 0.63,
  bowl: 0.15,
  reed: 0.1,
  /** 敲擊與有音高的聲音整組 */
  high: 4,
};

/** 調：重擊落定的音高，和其他有音高的聲音要乘的倍數 */
export type Key = { root: number; mul: number };
/** F：重擊落在 F1 */
export const KEY_F: Key = { root: 43.65, mul: 1 };
/** D（跟現在的「暗」一起播時用）：重擊落在 D2，其他往下小三度 */
export const KEY_D: Key = { root: 73.42, mul: 0.8409 };
/** F 小調五聲（F Ab Bb C Eb），F4 起算 */
const PENTA = [349.23, 415.3, 466.16, 523.25, 622.25] as const;

type Bar = Record<number, number>;

// 16 格一小節，值＝力度。4 小節一句，第 4 小節換成後面那個
const KICK_DENSE: [Bar, Bar] = [
  { 0: 1, 3: 0.8, 6: 0.9, 8: 1, 10: 0.6, 11: 0.8, 14: 0.9 },
  { 0: 1, 3: 0.8, 6: 0.9, 8: 1, 9: 0.6, 10: 0.7, 11: 0.8, 12: 1, 13: 0.6, 14: 0.8, 15: 0.9 },
];
const KICK_SPARSE: [Bar, Bar] = [
  { 0: 1, 6: 0.8, 10: 0.9 },
  { 0: 1, 6: 0.8, 10: 0.9, 14: 0.8, 15: 0.6 },
];
const CLAP: [Bar, Bar] = [
  { 4: 1, 12: 1 },
  { 4: 1, 12: 1, 13: 0.5, 15: 0.8 },
];
/** 值＝力度；音高照格子輪 F3、Ab3、C3 */
const TOM: [Bar, Bar] = [
  { 5: 0.7, 7: 0.5, 13: 0.8 },
  { 5: 0.7, 7: 0.5, 9: 0.6, 11: 0.7, 13: 0.8, 14: 0.6 },
];
const TOM_HZ = [174.61, 207.65, 130.81] as const;
const METAL: [Bar, Bar] = [
  { 2: 0.6, 7: 0.5, 10: 0.7, 13: 0.4, 15: 0.6 },
  { 2: 0.6, 7: 0.5, 10: 0.7, 12: 0.5, 13: 0.6, 14: 0.7, 15: 0.9 },
];
const HAT_VEL = [0.5, 0.15, 0.35, 0.15] as const;

type Timbre = 'wood' | 'bowl' | 'pluck' | 'reed';
/** 每株一個 2 小節（32 格）的動機：格 → 五聲的第幾個音 */
const PLANTS: { timbre: Timbre; octave: number; pan: number; motif: Bar }[] = [
  { timbre: 'wood', octave: 2, pan: -0.4, motif: { 3: 0, 6: 2, 11: 1, 19: 0, 22: 3, 27: 2 } },
  { timbre: 'pluck', octave: 1, pan: 0.45, motif: { 0: 4, 10: 3, 14: 4, 21: 2, 30: 3 } },
  { timbre: 'bowl', octave: 4, pan: 0.1, motif: { 5: 1, 13: 0, 16: 1, 25: 4, 29: 0 } },
  // 簧：卡在重擊之間的短音（Zaliva-D 那種一格一格的）
  {
    timbre: 'reed',
    octave: 0.5,
    pan: -0.1,
    motif: { 2: 0, 6: 0, 12: 2, 18: 0, 22: 0, 26: 3, 28: 2 },
  },
];

function tanhCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 2048;
  const c = new Float32Array(n);
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) c[i] = Math.tanh(((i / (n - 1)) * 2 - 1) * drive) / norm;
  return c;
}

/** 固定種子的亂數：離線算出來每次一樣 */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class Sharp {
  private readonly ctx: BaseAudioContext;
  private readonly noise: AudioBuffer;
  /** 低音：不進殘響 */
  private readonly low: GainNode;
  /** 敲擊與有音高的聲音 */
  private readonly high: GainNode;
  private readonly room: GainNode;
  private readonly lids: BiquadFilterNode[];
  private readonly droneGain: GainNode;
  private readonly out: GainNode;
  private lastKick: GainNode | null = null;
  /** 從 dropFrom 到 dropUntil 這幾格，低音與拍都抽掉 */
  private dropFrom = -1;
  private dropUntil = -1;

  constructor(
    ctx: BaseAudioContext,
    public opts: Opts,
    private readonly key: Key = KEY_F,
  ) {
    this.ctx = ctx;
    const rand = rng(20261205);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = rand() * 2 - 1;

    this.low = ctx.createGain();
    this.high = ctx.createGain();
    this.high.gain.value = MIX.high;
    // 很短的房間：0.35 秒的衰減噪音當脈衝響應
    const ir = ctx.createBuffer(2, Math.round(ctx.sampleRate * 0.35), ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < d.length; i++) d[i] = (rand() * 2 - 1) * (1 - i / d.length) ** 3;
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    this.room = ctx.createGain();
    this.room.gain.value = 0.12;
    this.high.connect(this.room).connect(conv);

    const sum = ctx.createGain();
    this.low.connect(sum);
    this.high.connect(sum);
    conv.connect(sum);

    // 舊的特徵：中間一直在的低鳴（F2、C3 兩支鋸齒過低通）
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0;
    const droneLp = ctx.createBiquadFilter();
    droneLp.type = 'lowpass';
    droneLp.frequency.value = 600;
    for (const hz of [87.31, 87.31 * 1.006, 130.81, 130.81 * 0.995]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz;
      o.connect(droneLp);
      o.start();
    }
    droneLp.connect(this.droneGain).connect(sum);

    // 舊的特徵：悶的蓋子（兩個低通串起來，−24 dB/oct）
    this.lids = [ctx.createBiquadFilter(), ctx.createBiquadFilter()];
    for (const f of this.lids) {
      f.type = 'lowpass';
      f.frequency.value = opts.lid ? 3500 : 20000;
    }
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.knee.value = 6;
    comp.attack.value = 0.004;
    comp.release.value = 0.12;
    const clip = ctx.createWaveShaper();
    clip.curve = tanhCurve(1.4);
    this.out = ctx.createGain();
    this.out.gain.value = 0.8;
    sum
      .connect(this.lids[0] as BiquadFilterNode)
      .connect(this.lids[1] as BiquadFilterNode)
      .connect(comp)
      .connect(clip)
      .connect(this.out)
      .connect(ctx.destination);
  }

  setVolume(v: number): void {
    this.out.gain.setTargetAtTime(0.8 * v, this.ctx.currentTime, 0.03);
  }

  /** 從下一個小節線起，低音與拍抽掉幾小節 */
  drop(currentStep: number, bars: number): void {
    const nextBar = Math.ceil((currentStep + 1) / 16) * 16;
    this.dropFrom = nextBar;
    this.dropUntil = nextBar + bars * 16;
  }

  /** 排第 i 格（從 0 算的十六分音符）在時間 t 的所有聲音 */
  step(i: number, t: number): void {
    const o = this.opts;
    const stepSec = 60 / o.bpm / 4;
    const s = i % 16;
    const bar = Math.floor(i / 16);
    const alt = bar % 4 === 3 ? 1 : 0;
    const dropped = i >= this.dropFrom && i < this.dropUntil;

    for (const f of this.lids) f.frequency.setTargetAtTime(o.lid ? 3500 : 20000, t, 0.02);
    this.droneGain.gain.setTargetAtTime(o.drone ? 0.16 : 0, t, 0.15);

    if (o.kick && !dropped) {
      const v = (o.dense ? KICK_DENSE : KICK_SPARSE)[alt][s];
      if (v) this.kick(t, v);
    }
    if (o.clap && !dropped) {
      const v = CLAP[alt][s];
      if (v) this.clap(t, v);
    }
    if (o.tom && !dropped) {
      const v = TOM[alt][s];
      if (v) this.tom(t, v, (TOM_HZ[s % 3] as number) * this.key.mul);
    }
    if (o.metal) {
      const v = METAL[alt][s];
      if (v) {
        this.metal(t, v);
        // 句尾的連打：三十二分音符
        if (alt && s >= 12) this.metal(t + stepSec / 2, v * 0.6);
      }
    }
    if (o.hat) this.hat(t, HAT_VEL[s % 4] as number);
    for (let p = 0; p < Math.min(o.tuned, PLANTS.length); p++) {
      const plant = PLANTS[p];
      if (!plant) continue;
      const deg = plant.motif[i % 32];
      if (deg === undefined) continue;
      const hz = (PENTA[deg] as number) * plant.octave * this.key.mul;
      this.tuned(t, plant.timbre, hz, plant.pan);
    }
  }

  private src(t: number, dur: number): AudioBufferSourceNode {
    const n = this.ctx.createBufferSource();
    n.buffer = this.noise;
    // 每一下從噪音的不同位置開始
    n.start(t, (t * 7.31) % 1.5, dur);
    return n;
  }

  private kick(t: number, vel: number): void {
    const { ctx, opts } = this;
    const tail = opts.longTail ? 0.11 : 0.035;
    const root = this.key.root;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    if (opts.sweep) {
      osc.frequency.setValueAtTime(root * 5.5, t);
      osc.frequency.exponentialRampToValueAtTime(root * 1.6, t + 0.03);
      osc.frequency.exponentialRampToValueAtTime(root, t + 0.11);
    } else {
      osc.frequency.setValueAtTime(root * 1.09, t);
      osc.frequency.exponentialRampToValueAtTime(root, t + 0.015);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.002);
    g.gain.setTargetAtTime(0, t + 0.04, tail);
    // 上一下還在響就切掉：單音
    if (this.lastKick) {
      this.lastKick.gain.cancelAndHoldAtTime(t);
      this.lastKick.gain.linearRampToValueAtTime(0, t + 0.004);
    }
    this.lastKick = g;
    // 輕微失真：多出 130、220 Hz 的泛音，小喇叭也聽得到這一下
    const drive = ctx.createWaveShaper();
    drive.curve = tanhCurve(MIX.drive);
    const lvl = ctx.createGain();
    lvl.gain.value = MIX.kick;
    osc.connect(g).connect(drive).connect(lvl).connect(this.low);
    osc.start(t);
    osc.stop(t + 0.04 + tail * 8);

    // 起音的「喀」：很短的高頻噪音
    const click = this.src(t, 0.02);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2500;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(MIX.click * vel, t);
    cg.gain.exponentialRampToValueAtTime(0.001, t + 0.012);
    click.connect(hp).connect(cg).connect(this.high);
  }

  private clap(t: number, vel: number): void {
    const { ctx } = this;
    const n = this.src(t, 0.3);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1900;
    bp.Q.value = 0.6;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 700;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    // 三下很近的小爆破再散開
    for (const d of [0, 0.009, 0.019]) {
      g.gain.setValueAtTime(MIX.clapBody * vel, t + d);
      g.gain.exponentialRampToValueAtTime(MIX.clapBody * 0.22 * vel, t + d + 0.008);
    }
    g.gain.setValueAtTime(MIX.clapBody * 0.9 * vel, t + 0.028);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
    n.connect(bp).connect(hp).connect(g).connect(this.high);
    // 上面一層更尖的
    const n2 = this.src(t, 0.08);
    const hp2 = ctx.createBiquadFilter();
    hp2.type = 'highpass';
    hp2.frequency.value = 5500;
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(MIX.clapTop * vel, t);
    g2.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    n2.connect(hp2).connect(g2).connect(this.high);
  }

  private tom(t: number, vel: number, hz: number): void {
    const { ctx } = this;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * 1.6, t);
    osc.frequency.exponentialRampToValueAtTime(hz, t + 0.04);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    const drive = ctx.createWaveShaper();
    drive.curve = tanhCurve(2);
    const lvl = ctx.createGain();
    lvl.gain.value = MIX.tom;
    osc.connect(g).connect(drive).connect(lvl).connect(this.high);
    osc.start(t);
    osc.stop(t + 0.2);
  }

  private metal(t: number, vel: number): void {
    const { ctx } = this;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 6800;
    bp.Q.value = 0.9;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3800;
    const g = ctx.createGain();
    const dur = 0.03 + 0.07 * vel;
    g.gain.setValueAtTime(MIX.metal * vel, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    // 六支不成整數比的方波
    for (const r of [2, 3.01, 4.16, 5.43, 6.79, 8.21]) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = 330 * r;
      o.connect(bp);
      o.start(t);
      o.stop(t + dur + 0.02);
    }
    bp.connect(hp).connect(g).connect(this.high);
  }

  private hat(t: number, vel: number): void {
    const { ctx } = this;
    const n = this.src(t, 0.05);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 8500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(MIX.hat * vel, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
    n.connect(hp).connect(g).connect(this.high);
  }

  private tuned(t: number, timbre: Timbre, hz: number, pan: number): void {
    const { ctx } = this;
    const g = ctx.createGain();
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    g.connect(p).connect(this.high);
    const tone = (ratio: number, level: number, dur: number, type: OscillatorType = 'sine') => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = hz * ratio;
      const og = ctx.createGain();
      og.gain.setValueAtTime(level, t);
      og.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      o.connect(og).connect(g);
      o.start(t);
      o.stop(t + dur + 0.02);
    };
    if (timbre === 'reed') {
      // 簧：兩支鋸齒過兩個帶通，一格長、不衰減，像被閘門切出來的
      const len = (60 / this.opts.bpm / 4) * 0.9;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(MIX.reed, t + 0.004);
      g.gain.setValueAtTime(MIX.reed, t + len);
      g.gain.linearRampToValueAtTime(0, t + len + 0.012);
      const mix = ctx.createGain();
      for (const [fc, q] of [
        [760, 4],
        [1250, 5],
      ] as const) {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = fc;
        bp.Q.value = q;
        mix.connect(bp).connect(g);
      }
      for (const r of [1, 1.007, 1.5]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = hz * r;
        o.connect(mix);
        o.start(t);
        o.stop(t + len + 0.03);
      }
      return;
    }
    if (timbre === 'wood') {
      // 木：很短，基音加一個不成整數比的泛音
      g.gain.value = MIX.wood;
      tone(1, 1, 0.09);
      tone(2.76, 0.4, 0.05);
      tone(5.4, 0.15, 0.025);
    } else if (timbre === 'bowl') {
      // 缽：比較長的金屬尾巴
      g.gain.value = MIX.bowl;
      tone(1, 1, 0.32);
      tone(2.41, 0.5, 0.22);
      tone(3.9, 0.25, 0.12);
    } else {
      // 撥：三角波，短
      g.gain.value = MIX.pluck;
      tone(1, 1, 0.14, 'triangle');
      tone(2, 0.3, 0.06);
    }
    // 起音的一點噪音
    const n = this.src(t, 0.02);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3000;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.5, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.008);
    n.connect(hp).connect(ng).connect(g);
  }
}

/** 離線算幾小節，回傳單聲道 */
export async function renderOffline(
  opts: Opts,
  bars: number,
  sampleRate = 44100,
): Promise<Float32Array> {
  const stepSec = 60 / opts.bpm / 4;
  const seconds = bars * 16 * stepSec;
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const synth = new Sharp(ctx, opts);
  for (let i = 0; i < bars * 16; i++) synth.step(i, i * stepSec);
  const buf = await ctx.startRendering();
  const l = buf.getChannelData(0);
  const r = buf.getChannelData(1);
  const mono = new Float32Array(l.length);
  for (let i = 0; i < mono.length; i++) mono[i] = ((l[i] as number) + (r[i] as number)) / 2;
  return mono;
}
