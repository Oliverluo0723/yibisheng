import * as Tone from 'tone';
import { mulberry32 } from '../../src/growth/rng';
import { SOUND_BASE } from '../../src/sound/botanica/manifest';
import {
  CHOP_SLICES,
  type ChopPattern,
  type ChopStep,
  chopPattern,
  mutateChop,
} from '../../src/sound/theory/chop';

/**
 * 拋棄式試聽草稿：同一段背景（和弦、弦樂墊、切碎）配四種大鼓／低音／反拍，給耳朵挑。
 * 不抽象化、不處理錯誤；聽完就刪。
 */

// ───────────── 段落設定 ─────────────

type Mode = 'brew' | 'a' | 'b' | 'c';

type ModeConf = {
  name: string;
  desc: string;
  /** 低音泛音層的失真量（再乘 #drive） */
  bassDrive: number;
  /** 位元削減的比例（0 = 不開） */
  crush: number;
  kickDrive: number;
  /** 大鼓衰減（秒） */
  kickDecay: number;
  /** duck 壓到多少（1 = 不壓） */
  duck: number;
  chopDensity: number;
  seed: number;
};

const MODES: Record<Mode, ModeConf> = {
  brew: {
    name: '醞釀：壓著',
    desc: '沒有鼓。每兩小節一個低音長音慢慢湧上來，越大聲失真越多，聽起來是「變粗」。和弦只在 i 和 VI 之間，四小節換一次。',
    bassDrive: 1.6,
    crush: 0,
    kickDrive: 1,
    kickDecay: 0.4,
    duck: 0.7,
    chopDensity: 0.1,
    seed: 101,
  },
  a: {
    name: 'A 半拍速重擊',
    desc: '一小節只有一兩下大鼓，每下配一個往下墜的 808 低音，尾巴長。聽低音的重量和留白；反拍在第三拍，第 8 小節尾巴反拍連打。',
    bassDrive: 4,
    crush: 0,
    kickDrive: 1.2,
    kickDecay: 0.55,
    duck: 0.5,
    chopDensity: 0.5,
    seed: 202,
  },
  b: {
    name: 'B 變異碎拍',
    desc: '大鼓位置每兩小節搬一下，反拍穩在二、四拍當脈搏。低音短、失真重、帶位元削減。第 4 小節後半先切斷再連打；第 8 小節先連打再切斷，下一拍重重落下。',
    bassDrive: 10,
    crush: 0.55,
    kickDrive: 3,
    kickDecay: 0.3,
    duck: 0.55,
    chopDensity: 0.5,
    seed: 303,
  },
  c: {
    name: 'C 失真四四拍',
    desc: '四四拍大鼓、失真重；低音塞在反拍。背景被大鼓壓得一抽一抽（pumping）。第 8 小節後半拿掉大鼓，反拍十六分音符漸強衝進下一輪。',
    bassDrive: 7,
    crush: 0,
    kickDrive: 6,
    kickDecay: 0.42,
    duck: 0.2,
    chopDensity: 0.5,
    seed: 404,
  },
};

// ───────────── 和聲 ─────────────

type Chord = { deg: string; name: string; root: number; pad: number[] };
const CH: Record<'i' | 'VI' | 'III' | 'VII', Chord> = {
  i: { deg: 'i', name: 'Am', root: 33, pad: [45, 52, 57, 60] },
  VI: { deg: 'VI', name: 'F', root: 41, pad: [41, 53, 57, 60] },
  III: { deg: 'III', name: 'C', root: 36, pad: [48, 52, 55, 60] },
  VII: { deg: 'VII', name: 'G', root: 43, pad: [43, 50, 55, 59] },
};
const SURGE_PROG = [CH.i, CH.VI, CH.III, CH.VII];
const BREW_PROG = [CH.i, CH.VI];

function chordAt(mode: Mode, bar: number): Chord {
  if (mode === 'brew') return BREW_PROG[Math.floor(bar / 4) % 2] as Chord;
  return SURGE_PROG[Math.floor(bar / 2) % 4] as Chord;
}

const mtof = (m: number) => 440 * 2 ** ((m - 69) / 12);

// ───────────── 一小節的資料 ─────────────

type BassHit = {
  /** 相對根音的半音 */
  semi: number;
  /** 從高幾個半音下墜（0 = 不下墜） */
  drop: number;
  attack: number;
  hold: number;
  /** 衰減長度（秒，約略到聽不見） */
  decay: number;
  vel: number;
  /** 起音後 after 秒滑到 semi */
  glide?: { after: number; semi: number };
};

type Bar = {
  kick: number[];
  /** 大鼓音高上移（半音），連打逐格上升用 */
  kup: number[];
  bass: (BassHit | null)[];
  snare: number[];
  hat: number[];
  cut: boolean[];
  roll: boolean[];
};

const N = 16;
const emptyBar = (): Bar => ({
  kick: new Array(N).fill(0),
  kup: new Array(N).fill(0),
  bass: new Array(N).fill(null),
  snare: new Array(N).fill(0),
  hat: new Array(N).fill(0),
  cut: new Array(N).fill(false),
  roll: new Array(N).fill(false),
});

const pick = <T>(xs: readonly T[], r: () => number): T => xs[Math.floor(r() * xs.length)] as T;

/** 808 一下 */
const hit808 = (semi: number, decay: number, vel: number, glide?: BassHit['glide']): BassHit => ({
  semi,
  drop: 12,
  attack: 0.004,
  hold: 0.04,
  decay,
  vel,
  glide,
});

/** 段落狀態：換段時整個重來，所以同一段每次聽到的一樣 */
type Section = {
  mode: Mode;
  bar: number;
  rng: () => number;
  chopRng: () => number;
  fxRng: () => number;
  chop: ChopPattern;
  chopLeft: number;
  /** B：2 小節一份的大鼓位置（除了第 0 格） */
  bKicks: [number[], number[]];
};

function makeBar(sec: Section): Bar {
  const b = emptyBar();
  const r = sec.rng;
  const barNo = sec.bar + 1; // 1 起算
  const pos8 = ((barNo - 1) % 8) + 1; // 8 小節裡的第幾小節

  if (sec.mode === 'brew') {
    if (sec.bar % 2 === 0)
      b.bass[0] = { semi: 0, drop: 0, attack: 1.6, hold: 1.2, decay: 2.6, vel: 0.95 };
    return b;
  }

  if (sec.mode === 'a') {
    b.kick[0] = 1;
    b.bass[0] = hit808(0, 1.1, 1);
    if (barNo % 2 === 1) {
      const s = r() < 0.5 ? 10 : 11;
      b.kick[s] = 0.8;
      b.bass[s] = hit808(0, 0.5, 0.8, r() < 0.45 ? { after: 0.22, semi: 7 } : undefined);
    } else if (r() < 0.35) {
      b.kick[14] = 0.7;
      b.bass[14] = hit808(0, 0.35, 0.7);
    }
    b.snare[8] = 1;
    for (let s = 0; s < N; s += 2) b.hat[s] = s % 4 === 2 ? 0.7 : 0.35;
    if (pos8 === 8) {
      b.snare[14] = 0.55;
      b.snare[15] = 0.8;
    }
    return b;
  }

  if (sec.mode === 'b') {
    const CAND = [3, 6, 7, 10, 11, 14];
    if (sec.bar === 0) {
      for (const k of [0, 1] as const) {
        const n = 2 + Math.floor(r() * 2);
        const pool = [...CAND];
        const set: number[] = [];
        for (let i = 0; i < n; i++)
          set.push(pool.splice(Math.floor(r() * pool.length), 1)[0] as number);
        sec.bKicks[k] = set.sort((x, y) => x - y);
      }
    } else if (sec.bar % 2 === 0) {
      // 每 2 小節搬動其中一下
      const k = r() < 0.5 ? 0 : 1;
      const set = sec.bKicks[k];
      const free = CAND.filter((c) => !set.includes(c));
      set.splice(Math.floor(r() * set.length), 1, pick(free, r));
      set.sort((x, y) => x - y);
    }
    const set = sec.bKicks[(sec.bar % 2) as 0 | 1];
    b.kick[0] = 1;
    for (const s of set) b.kick[s] = 0.75 + r() * 0.2;
    const PITCH = [0, 0, 12, 7];
    b.bass[0] = hit808(0, 0.45, 1);
    // 另外一兩下大鼓上配低音
    const withBass = [...set].sort(() => r() - 0.5).slice(0, 1 + Math.floor(r() * 2));
    for (const s of withBass) b.bass[s] = hit808(pick(PITCH, r), 0.45, 0.85);
    b.snare[4] = 1;
    b.snare[12] = 1;
    if (r() < 0.35) b.snare[pick([7, 9, 15], r)] = 0.22;
    for (let s = 0; s < N; s++) if (r() < 0.45) b.hat[s] = 0.25 + r() * 0.35;

    const rollAt = (from: number) => {
      for (let i = 0; i < 4; i++) {
        const s = from + i;
        b.kick[s] = 0.5 + i * 0.15;
        b.kup[s] = i * 2;
        b.roll[s] = true;
        b.bass[s] = null;
      }
    };
    const cutAt = (from: number) => {
      for (let i = 0; i < 4; i++) b.cut[from + i] = true;
    };
    if (pos8 === 4) {
      cutAt(8);
      rollAt(12);
    } else if (pos8 === 8) {
      rollAt(8);
      cutAt(12);
    } else if (pos8 === 1 && sec.bar > 0) {
      // 切斷後重重落下
      b.kick[0] = 1;
      b.bass[0] = hit808(0, 0.7, 1);
    }
    return b;
  }

  // c
  for (const s of [0, 4, 8, 12]) b.kick[s] = 0.95;
  for (const s of [2, 6, 10, 14]) {
    b.bass[s] = { semi: 0, drop: 5, attack: 0.003, hold: 0.03, decay: 0.22, vel: 0.85 };
    b.hat[s] = 0.6;
  }
  if (r() < 0.4) (b.bass[14] as BassHit).semi = 12;
  b.snare[4] = 1;
  b.snare[12] = 1;
  if (pos8 === 8) {
    for (let s = 8; s < N; s++) {
      b.kick[s] = 0;
      b.snare[s] = 0.2 + ((s - 8) / 7) * 0.75;
    }
  }
  return b;
}

// ───────────── 音訊圖 ─────────────

/** tanh 曲線的最大驅動；driveGain = 失真量 / DMAX，曲線本身 tanh(DMAX·x) */
const DMAX = 12;
/** 各層基準音量（滑桿是倍率）。目標：低音兩層 + 大鼓同時響時 master 前峰值約 0 dB */
const SUB_BASE = 0.75;
const HARM_BASE = 0.45;
const KICK_BASE = 0.4;

const OSTR = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'F1', 'F2', 'F3', 'F4', 'F5'];
const pad2 = (n: number) => String(n).padStart(2, '0');

async function buildGraph() {
  const limiter = new Tone.Limiter(-1).toDestination();
  const master = new Tone.Gain(0.6).connect(limiter);
  const dry = new Tone.Gain(1).connect(master);
  const reverb = new Tone.Reverb({ decay: 5, preDelay: 0.02, wet: 1 }).connect(master);
  await reverb.ready;

  // 背景層
  const bgGain = new Tone.Gain(1);
  const bgLP = new Tone.Filter(6000, 'lowpass');
  const duck = new Tone.Gain(1);
  bgGain.chain(bgLP, duck, dry);
  const bgSend = new Tone.Gain(0.5).connect(reverb);
  bgGain.connect(bgSend);

  const sampler = new Tone.Sampler({
    urls: Object.fromEntries(OSTR.map((n) => [n, `ostr-${n.toLowerCase()}.mp3`])),
    baseUrl: SOUND_BASE,
    attack: 0.6,
    release: 2.5,
    volume: -16,
  });
  const padLP = new Tone.Filter(1400, 'lowpass');
  sampler.chain(padLP, bgGain);

  const chopVol = new Tone.Gain(0.3).connect(bgGain);
  const glitch = Array.from(
    { length: 11 },
    (_, i) => new Tone.ToneAudioBuffer(`${SOUND_BASE}glitch-${pad2(i + 1)}.mp3`),
  );
  const glitchfx = Array.from(
    { length: 13 },
    (_, i) => new Tone.ToneAudioBuffer(`${SOUND_BASE}glitchfx-${pad2(i + 1)}.mp3`),
  );

  // 低音：正弦 + 小聲鋸齒 → 共用包絡 → 超低頻層／泛音層
  const sine = new Tone.Oscillator(55, 'sine');
  const saw = new Tone.Oscillator(55, 'sawtooth');
  const sawGain = new Tone.Gain(0.15);
  const bEnv = new Tone.Gain(0);
  sine.connect(bEnv);
  saw.chain(sawGain, bEnv);

  const subLP = new Tone.Filter({ frequency: 140, type: 'lowpass', rolloff: -24 });
  const subVol = new Tone.Gain(SUB_BASE);
  bEnv.chain(subLP, subVol, dry);

  const driveGain = new Tone.Gain(MODES.a.bassDrive / DMAX);
  const tanh = new Tone.WaveShaper((x) => Math.tanh(DMAX * x), 8192);
  tanh.oversample = '4x';
  // 位元削減感：階梯狀曲線，跟乾淨的 tanh 交叉混
  const crushDry = new Tone.Gain(1);
  const crushWet = new Tone.Gain(0);
  const stairs = new Tone.WaveShaper((x) => Math.round(x * 5) / 5, 4096);
  const harmHP = new Tone.Filter({ frequency: 130, type: 'highpass', rolloff: -24 });
  const harmLP = new Tone.Filter(900, 'lowpass');
  const harmVol = new Tone.Gain(HARM_BASE);
  bEnv.chain(driveGain, tanh);
  tanh.chain(crushDry, harmHP);
  tanh.chain(stairs, crushWet, harmHP);
  harmHP.chain(harmLP, harmVol, dry);
  sine.start();
  saw.start();

  // 大鼓：每一下自己的振盪器（相位從 0 起，每下一樣）→ kDrive → tanh → kVol
  const kDrive = new Tone.Gain(MODES.a.kickDrive / DMAX);
  const kShaper = new Tone.WaveShaper((x) => Math.tanh(DMAX * x), 8192);
  kShaper.oversample = '4x';
  const kVol = new Tone.Gain(KICK_BASE);
  kDrive.chain(kShaper, kVol, dry);
  const click = new Tone.NoiseSynth({
    noise: { type: 'white' },
    envelope: { attack: 0.0005, decay: 0.006, sustain: 0, release: 0.004 },
  });
  const clickHP = new Tone.Filter(3000, 'highpass');
  const clickVol = new Tone.Gain(0.25);
  click.chain(clickHP, clickVol, kVol);

  // 反拍
  const snare = new Tone.NoiseSynth({
    noise: { type: 'white' },
    envelope: { attack: 0.001, decay: 0.16, sustain: 0, release: 0.03 },
  });
  const snBP = new Tone.Filter({ frequency: 1700, type: 'bandpass', Q: 0.9 });
  const snVol = new Tone.Gain(0.4);
  snare.chain(snBP, snVol, dry);
  const snSend = new Tone.Gain(0.3).connect(reverb);
  snVol.connect(snSend);
  const fxVol = new Tone.Gain(0.5).connect(snVol);

  // hat
  const hat = new Tone.NoiseSynth({
    noise: { type: 'white' },
    envelope: { attack: 0.0005, decay: 0.04, sustain: 0, release: 0.01 },
  });
  const hatHP = new Tone.Filter(6000, 'highpass');
  const hatVol = new Tone.Gain(0.07);
  hat.chain(hatHP, hatVol, dry);

  await Tone.loaded();

  // 6 個 slice 各自對應某個 glitch 音檔與起點（固定種子）
  const sr = mulberry32(777);
  const slices = Array.from({ length: CHOP_SLICES }, () => {
    const buf = glitch[Math.floor(sr() * glitch.length)] as Tone.ToneAudioBuffer;
    const dur = 0.05 + sr() * 0.1;
    return { buf, dur, off: sr() * Math.max(0, buf.duration - dur) };
  });

  return {
    dry,
    bgGain,
    duck,
    sampler,
    chopVol,
    glitchfx,
    slices,
    sine,
    saw,
    bEnv,
    subVol,
    driveGain,
    crushDry,
    crushWet,
    harmVol,
    kDrive,
    kVol,
    click,
    snare,
    fxVol,
    hat,
  };
}

type Graph = Awaited<ReturnType<typeof buildGraph>>;

// ───────────── DOM ─────────────

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const stateEl = $<HTMLDivElement>('#state');
const gridEl = $<HTMLDivElement>('#grid');
const descEl = $<HTMLDivElement>('#desc');
const bgEl = $<HTMLInputElement>('#bg');
const buttons = [...document.querySelectorAll<HTMLButtonElement>('#bar button[data-v]')];

const ROWS = ['大鼓', '低音', '反拍'];
const cells: HTMLDivElement[][] = ROWS.map((lab) => {
  const l = document.createElement('div');
  l.className = 'lab';
  l.textContent = lab;
  gridEl.append(l);
  return Array.from({ length: N }, (_, i) => {
    const c = document.createElement('div');
    c.className = i % 4 === 0 ? 'c beat' : 'c';
    gridEl.append(c);
    return c;
  });
});

type SliderId = 'bpm' | 'sub' | 'harm' | 'drive' | 'kick';
const sliders = Object.fromEntries(
  (['bpm', 'sub', 'harm', 'drive', 'kick'] as const).map((id) => [
    id,
    $<HTMLInputElement>(`#${id}`),
  ]),
) as Record<SliderId, HTMLInputElement>;
const sv = (id: SliderId) => Number(sliders[id].value);

function showOutputs() {
  for (const id of Object.keys(sliders) as SliderId[]) {
    const out = sliders[id].nextElementSibling as HTMLOutputElement;
    out.textContent = id === 'bpm' ? String(sv(id)) : `×${sv(id).toFixed(2)}`;
  }
}

/** on：按下去的那顆（含「自動」）；cur：自動模式裡實際在播的那段 */
function markButtons(on: Choice | null, cur: Mode | null = null) {
  for (const b of buttons) {
    b.classList.toggle('on', b.dataset.v === on);
    b.classList.toggle('cur', b.dataset.v === cur);
  }
}

// ───────────── 自動：無聲 → 醞釀 → A → B／C ×3 → 放掉 → 循環 ─────────────

type Choice = Mode | 'auto';
type SegMode = Mode | 'silent';
type Seg = { mode: SegMode; bars: number };
type Auto = {
  /** 抽 B／C 用；整個自動模式一路往下走，每圈不同、重按「自動」回到同一個開頭 */
  rng: () => number;
  plan: Seg[];
  seg: number;
  /** 這一段裡的第幾小節（0 起算） */
  segBar: number;
  /** 推高三段共用、連續的小節計數，走 i–VI–III–VII */
  surgeBar: number;
};

const AUTO_SEED = 909;
const SEG_NAME = (m: SegMode) => (m === 'silent' ? '無聲' : MODES[m].name);
const SILENT_DESC = '無聲：兩小節什麼都不出，只留殘響尾巴自然散掉。';

function newPlan(r: () => number): Seg[] {
  const plan: Seg[] = [
    { mode: 'silent', bars: 2 },
    { mode: 'brew', bars: 4 },
    { mode: 'a', bars: 8 },
  ];
  for (let i = 0; i < 3; i++) plan.push({ mode: r() < 0.5 ? 'b' : 'c', bars: 8 });
  return plan;
}

// ───────────── 播放 ─────────────

let G: Graph | null = null;
let loading = false;
let playing = false;
let pending: Choice | null = null;
let sec: Section | null = null;
let auto: Auto | null = null;
let bar: Bar = emptyBar();
/** 這一小節是自動模式的「無聲」：乾聲整小節關掉，什麼都不觸發 */
let silent = false;
let curChord: Chord = CH.i;
let step = 0;
let cutState = false;
let lastInfo = '';
let conf: ModeConf = MODES.a;

const CHOP_SEED = 4242;

/** 從當下的值滑到 v（不是硬設，免得爆音） */
function rampAt(p: Tone.Param<'gain'>, v: number, t: number, dur = 0.02) {
  p.cancelAndHoldAtTime(t);
  p.linearRampToValueAtTime(v, t + dur);
}

function applyMode(g: Graph, c: ModeConf, t: number) {
  rampAt(g.driveGain.gain, (c.bassDrive * sv('drive')) / DMAX, t);
  rampAt(g.crushDry.gain, 1 - c.crush, t);
  rampAt(g.crushWet.gain, c.crush, t);
  rampAt(g.kDrive.gain, c.kickDrive / DMAX, t);
}

function applySliders() {
  showOutputs();
  if (!G) return;
  Tone.getTransport().bpm.value = sv('bpm');
  G.subVol.gain.rampTo(SUB_BASE * sv('sub'), 0.05);
  G.harmVol.gain.rampTo(HARM_BASE * sv('harm'), 0.05);
  G.kVol.gain.rampTo(KICK_BASE * sv('kick'), 0.05);
  G.driveGain.gain.rampTo((conf.bassDrive * sv('drive')) / DMAX, 0.05);
  G.bgGain.gain.rampTo(bgEl.checked ? 1 : 0, 0.1);
}

function bassNote(g: Graph, t: number, root: number, h: BassHit) {
  const hz = mtof(root + h.semi);
  for (const f of [g.sine.frequency, g.saw.frequency]) {
    f.cancelScheduledValues(t);
    if (h.drop > 0) {
      f.setValueAtTime(hz * 2 ** (h.drop / 12), t);
      f.exponentialRampToValueAtTime(hz, t + 0.06);
    } else {
      f.setValueAtTime(hz, t);
    }
    if (h.glide) {
      const tg = t + h.glide.after;
      f.setValueAtTime(hz, tg);
      f.exponentialRampToValueAtTime(mtof(root + h.glide.semi), tg + 0.06);
    }
  }
  const e = g.bEnv.gain;
  const peak = 0.5 * h.vel;
  // 停在當下的值：正在跑的 attack／衰減不會整段跳掉
  e.cancelAndHoldAtTime(t);
  const pk = t + h.attack;
  e.linearRampToValueAtTime(peak, pk);
  e.setValueAtTime(peak, pk + h.hold);
  e.setTargetAtTime(0, pk + h.hold, h.decay / 3);
}

function bassRelease(g: Graph, t: number, dur = 0.01) {
  g.bEnv.gain.cancelAndHoldAtTime(t);
  g.bEnv.gain.linearRampToValueAtTime(0, t + dur);
}

function kickHit(g: Graph, t: number, vel: number, up: number) {
  const k = 2 ** (up / 12);
  const osc = new Tone.ToneOscillatorNode(170 * k, 'sine');
  const env = new Tone.Gain(0);
  osc.chain(env, g.kDrive);
  osc.frequency.setValueAtTime(170 * k, t);
  osc.frequency.exponentialRampToValueAtTime(50 * k, t + 0.08);
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(vel, t + 0.002);
  env.gain.setTargetAtTime(0, t + 0.002, conf.kickDecay / 4);
  osc.onended = () => {
    osc.dispose();
    env.dispose();
  };
  osc.start(t);
  osc.stop(t + conf.kickDecay + 0.1);
  g.click.triggerAttackRelease(0.004, t, vel);
  // 背景被壓下去再彈回
  const d = g.duck.gain;
  d.cancelAndHoldAtTime(t);
  d.linearRampToValueAtTime(conf.duck, t + 0.01);
  d.setTargetAtTime(1, t + 0.01, 0.08);
}

function playSlice(
  buf: Tone.ToneAudioBuffer,
  out: Tone.ToneAudioNode,
  t: number,
  off: number,
  dur: number,
  gain: number,
) {
  const src = new Tone.ToneBufferSource({ url: buf, fadeIn: 0.005, fadeOut: 0.005 }).connect(out);
  src.onended = () => src.dispose();
  src.start(t, off, dur, gain);
}

function snareHit(g: Graph, t: number, vel: number, clap: boolean) {
  if (clap) {
    // 拍手：三下很密的噪音再接尾巴
    g.snare.triggerAttackRelease(0.01, t, vel * 0.7);
    g.snare.triggerAttackRelease(0.01, t + 0.011, vel * 0.7);
    g.snare.triggerAttackRelease(0.16, t + 0.022, vel);
  } else {
    g.snare.triggerAttackRelease(0.16, t, vel);
  }
  if (sec?.mode === 'b') {
    const r = sec.fxRng;
    const buf = g.glitchfx[Math.floor(r() * g.glitchfx.length)] as Tone.ToneAudioBuffer;
    playSlice(buf, g.fxVol, t, r() * Math.max(0, buf.duration - 0.1), 0.1, vel);
  }
}

function startSection(mode: Mode): Section {
  const c = MODES[mode];
  const chopRng = mulberry32(c.seed + 1);
  return {
    mode,
    bar: 0,
    rng: mulberry32(c.seed),
    chopRng,
    fxRng: mulberry32(c.seed + 2),
    chop: chopPattern(CHOP_SEED, c.chopDensity),
    chopLeft: 2 + Math.floor(chopRng() * 3),
    bKicks: [[], []],
  };
}

function advanceSection(s: Section) {
  s.bar++;
  // 切碎：一份 2 小節，循環 2–4 次後變異
  if (s.bar % 2 === 0 && --s.chopLeft <= 0) {
    s.chop = mutateChop(s.chop, CHOP_SEED + s.bar);
    s.chopLeft = 2 + Math.floor(s.chopRng() * 3);
  }
}

/** 換到某段：同一段就接著變異下去，不同段才從頭（並在小節線套用它的聲音設定） */
function enterMode(g: Graph, m: Mode, time: number) {
  if (sec && sec.mode === m) {
    advanceSection(sec);
    return;
  }
  sec = startSection(m);
  conf = MODES[m];
  applyMode(g, conf, time);
}

/** 自動模式往前走一小節；回傳這一小節屬於哪一段 */
function advanceAuto(g: Graph, a: Auto, time: number, first: boolean): Seg {
  if (!first) {
    a.segBar++;
    if (a.segBar >= (a.plan[a.seg] as Seg).bars) {
      a.seg++;
      a.segBar = 0;
      if (a.seg >= a.plan.length) {
        a.plan = newPlan(a.rng);
        a.seg = 0;
      }
    }
  }
  const seg = a.plan[a.seg] as Seg;
  if (seg.mode === 'silent') {
    sec = null;
  } else if (a.segBar === 0) {
    enterMode(g, seg.mode, time);
  } else if (sec) {
    advanceSection(sec);
  }
  return seg;
}

function onBar(g: Graph, time: number) {
  let seg: Seg | null = null;
  if (pending === 'auto') {
    pending = null;
    auto = { rng: mulberry32(AUTO_SEED), plan: [], seg: 0, segBar: 0, surgeBar: 0 };
    auto.plan = newPlan(auto.rng);
    seg = advanceAuto(g, auto, time, true);
  } else if (pending) {
    const m = pending;
    pending = null;
    auto = null;
    sec = startSection(m);
    conf = MODES[m];
    applyMode(g, conf, time);
  } else if (auto) {
    seg = advanceAuto(g, auto, time, false);
  } else if (sec) {
    advanceSection(sec);
  }

  silent = !sec;
  bar = sec ? makeBar(sec) : emptyBar();
  const a = auto;
  if (a && seg && a.seg === a.plan.length - 1 && a.segBar === seg.bars - 1) {
    // 放掉：最後兩拍乾聲切掉（殘響留著），接回「無聲」
    for (let i = 8; i < N; i++) bar.cut[i] = true;
  }

  // 和弦：自動模式裡推高三段共用連續的小節計數；手動照舊從頭
  let chordBar = sec?.bar ?? 0;
  if (a && sec && sec.mode !== 'brew') chordBar = a.surgeBar++;
  const chord = sec ? chordAt(sec.mode, chordBar) : CH.i;
  curChord = chord;
  // 弦樂墊：樣本只有 3 秒不循環，每 2 小節重彈
  if (sec && chordBar % 2 === 0) {
    const notes = chord.pad.map((m) => Tone.Frequency(m, 'midi').toNote());
    g.sampler.triggerAttackRelease(notes, 1.8, time, 0.6);
  }

  const s = sec;
  const b = bar;
  let info = s
    ? `<b>${conf.name}</b>　第 <b>${s.bar + 1}</b> 小節　和弦 <b>${chord.deg}（${chord.name}）</b>` +
      `　低音 <b>${mtof(chord.root).toFixed(0)} Hz</b>　${sv('bpm')} bpm`
    : `<b>無聲</b>　${sv('bpm')} bpm`;
  if (a && seg) {
    const next = (a.plan[a.seg + 1]?.mode ?? 'silent') as SegMode;
    info =
      `自動：現在 <b>${SEG_NAME(seg.mode)}</b>（第 ${a.segBar + 1}／共 ${seg.bars} 小節）` +
      `　下一段 ${SEG_NAME(next)}<br />${info}`;
  }
  const mode = s?.mode ?? null;
  const isAuto = a !== null;
  Tone.getDraw().schedule(() => {
    lastInfo = info;
    if (isAuto) markButtons('auto', mode);
    else markButtons(mode);
    renderState();
    for (let i = 0; i < N; i++) {
      const cut = b.cut[i] as boolean;
      const on = [(b.kick[i] as number) > 0, b.bass[i] !== null, (b.snare[i] as number) > 0];
      cells.forEach((row, r) => {
        const c = row[i] as HTMLDivElement;
        c.classList.toggle('on', !cut && (on[r] as boolean));
        c.classList.toggle('cut', cut);
      });
    }
    descEl.textContent = mode ? MODES[mode].desc : SILENT_DESC;
  }, time);
}

function playStep(g: Graph, time: number, s: number) {
  const cut = silent || (bar.cut[s] as boolean);
  if (cut !== cutState) {
    rampAt(g.dry.gain, cut ? 0 : 1, time, 0.008);
    if (cut) bassRelease(g, time);
    cutState = cut;
  }
  if (cut || !sec) return;

  const c: ChopStep | undefined = sec.chop[(sec.bar % 2) * N + s];
  if (c) {
    const sl = g.slices[c.slice] as Graph['slices'][number];
    playSlice(sl.buf, g.chopVol, time, sl.off, sl.dur, Tone.dbToGain(c.gainDb));
  }

  const sixteenth = 60 / Tone.getTransport().bpm.value / 4;
  const kv = bar.kick[s] as number;
  if (kv > 0) {
    const up = bar.kup[s] as number;
    kickHit(g, time, kv, up);
    if (bar.roll[s]) kickHit(g, time + sixteenth / 2, kv * 0.85, up + 1);
  }
  const bh = bar.bass[s];
  if (bh) bassNote(g, time, curChord.root, bh);
  const snv = bar.snare[s] as number;
  if (snv > 0) snareHit(g, time, snv, sec.mode === 'c' && (s === 4 || s === 12));
  const hv = bar.hat[s] as number;
  if (hv > 0) g.hat.triggerAttackRelease(0.02, time, hv);
}

function renderState() {
  const name = pending === 'auto' ? '自動' : pending ? MODES[pending].name : '';
  const p = pending ? `　→ 下一小節切到 <b>${name}</b>` : '';
  stateEl.innerHTML = lastInfo + p;
}

function tick(time: number) {
  const g = G;
  if (!g) return;
  const s = step % N;
  if (s === 0) onBar(g, time);
  playStep(g, time, s);
  Tone.getDraw().schedule(() => {
    cells.forEach((row) => {
      row.forEach((c, i) => {
        c.classList.toggle('now', i === s);
      });
    });
  }, time);
  step++;
}

async function press(v: Choice) {
  if (loading) return;
  if (!G) {
    loading = true;
    stateEl.textContent = '載入中…';
    await Tone.start();
    G = await buildGraph();
    Tone.getTransport().timeSignature = 4;
    Tone.getTransport().scheduleRepeat(tick, '16n');
    loading = false;
    applySliders();
  }
  const g = G;
  pending = v;
  if (!playing) {
    step = 0;
    sec = null;
    auto = null;
    cutState = false;
    const now = Tone.now();
    rampAt(g.dry.gain, 1, now, 0.05);
    Tone.getTransport().start('+0.1');
    playing = true;
    lastInfo = '';
  }
  renderState();
}

function stop() {
  if (!G || !playing) return;
  const g = G;
  const t = Tone.now();
  Tone.getTransport().stop();
  Tone.getDraw().cancel();
  bassRelease(g, t, 0.08);
  rampAt(g.dry.gain, 0, t, 0.03);
  g.sampler.releaseAll(t);
  playing = false;
  pending = null;
  sec = null;
  auto = null;
  markButtons(null);
  for (const row of cells) for (const c of row) c.classList.remove('now');
  stateEl.textContent = '停了。按任一段重新開始。';
}

// ───────────── 接上 DOM ─────────────

for (const b of buttons) b.addEventListener('click', () => void press(b.dataset.v as Choice));
$<HTMLButtonElement>('#stop').addEventListener('click', stop);
for (const id of Object.keys(sliders) as SliderId[])
  sliders[id].addEventListener('input', applySliders);
bgEl.addEventListener('change', () => G?.bgGain.gain.rampTo(bgEl.checked ? 1 : 0, 0.1));

showOutputs();
const pre = new URLSearchParams(location.search).get('v');
if (pre === 'auto') {
  markButtons('auto');
  descEl.textContent =
    '從無聲開始：醞釀 4 小節 → A 8 小節 → B／C 隨機三輪（各 8 小節）→ 乾聲切掉兩拍放掉，再回到無聲，一直循環。';
  stateEl.innerHTML = '按下面「<b>自動</b>」開始。';
} else if (pre && pre in MODES) {
  const m = pre as Mode;
  markButtons(m);
  descEl.textContent = MODES[m].desc;
  stateEl.innerHTML = `按下面「<b>${MODES[m].name}</b>」開始。`;
}
