import * as Tone from 'tone';
import { mulberry32 } from '../../src/growth/rng';
import { SOUND_BASE } from '../../src/sound/botanica/manifest';
import { createExtras, type ExtraId } from './z-extras';
import { initRecorder, type Pitch } from './z-rec';

/**
 * 拋棄式試聽草稿：照三首參考曲量到的「特徵」做（不重現任何一首）。
 * 很暗、低頻重、中頻一直滿、音量平、4 小節一個樂句原樣重複。D 小調五聲，沒有和弦進行。
 * 鼓型與旋律都是這裡自己寫的。
 */

// ───────────── 型（4 小節一個樂句：前 3 小節相同，第 4 小節後兩拍換成 fill） ─────────────

type Hit = { s: number; v: number };
type Pattern = {
  name: string;
  desc: string;
  bar: Hit[];
  /** 第 4 小節第 8–15 格改成這個 */
  fill: Hit[];
  /** 重擊長度倍率 */
  len: number;
  /** 低頻重擊（身體、超低、泛音）整體加幾 dB */
  gainDb: number;
  /** 層 3 有樹聲時，每小節多兩下弱音補在這兩格（格子空著才補） */
  extra: number[];
  bpm: number;
};

const ACC = 1;
const WEAK = 0.55;

const PATS: Pattern[] = [
  {
    name: '型一 滾',
    desc: '低頻重擊密，十六分音符一路滾，重音在第 1、3 拍；每小節 10 下。第 4 小節最後兩拍連打。',
    bar: [
      { s: 0, v: ACC },
      { s: 2, v: WEAK },
      { s: 3, v: WEAK },
      { s: 5, v: WEAK },
      { s: 6, v: WEAK },
      { s: 8, v: ACC },
      { s: 10, v: WEAK },
      { s: 11, v: WEAK },
      { s: 13, v: WEAK },
      { s: 14, v: WEAK },
    ],
    fill: [
      { s: 8, v: ACC },
      { s: 9, v: WEAK },
      { s: 10, v: WEAK },
      { s: 11, v: WEAK },
      { s: 12, v: ACC },
      { s: 13, v: WEAK },
      { s: 14, v: WEAK },
      { s: 15, v: WEAK },
    ],
    len: 1,
    gainDb: 0,
    extra: [7, 15],
    bpm: 100,
  },
  {
    name: '型二 沉',
    desc: '低頻重擊疏，每小節 3 下、尾巴長（×1.8），速度 80。第 4 小節後兩拍多補兩下。',
    bar: [
      { s: 0, v: ACC },
      { s: 8, v: ACC },
      { s: 14, v: WEAK },
    ],
    fill: [
      { s: 8, v: ACC },
      { s: 12, v: WEAK },
      { s: 14, v: WEAK },
      { s: 15, v: WEAK },
    ],
    len: 1.8,
    gainDb: 0,
    extra: [6, 11],
    bpm: 80,
  },
];

// ───────────── 層 ─────────────

/** 0 = 無聲 */
type Layer = 0 | 1 | 2 | 3;
const LAYER_NAME = ['無聲', '層 1 低鳴', '層 2 鼓型', '層 3 滿'];
const LAYER_DESC = [
  '無聲：什麼都不出，只留一點房間殘響。',
  '只有低鳴，加每小節第一拍一下低頻重擊。',
  '低鳴 ＋ 完整的低頻型 ＋ 第 2、4 拍的暗反拍。',
  '鼓型 ＋ 怪聲（單簧管切片照五聲音階變調、過母音般的帶通）。選了樹聲時：怪聲換成樹聲不打折、低頻每小節多兩下弱音。',
];

/** 自動：無聲 2 → 層 1 四 → 層 2 八 → 層 3 十六 → 層 2 四 → 層 1 四 → 無聲…；每圈開頭抽一個型 */
const AUTO_PLAN: { layer: Layer; bars: number }[] = [
  { layer: 0, bars: 2 },
  { layer: 1, bars: 4 },
  { layer: 2, bars: 8 },
  { layer: 3, bars: 16 },
  { layer: 2, bars: 4 },
  { layer: 1, bars: 4 },
];
const AUTO_SEED = 515;

// ───────────── 音高 ─────────────

const mtof = (m: number) => 440 * 2 ** ((m - 69) / 12);
/** 身體音 D2、超低 D1 */
const BODY_HZ = mtof(38);
const SUB_HZ = mtof(26);

/**
 * 怪聲的來源：clarinet-01 從約 0.7 秒到 3.5 秒是一個長的 F3（離線用 YIN 量過，約 53.0）。
 * 全部從這個長音裡切，變調量才小（−3…+7 半音），聽起來像同一個「嗓子」。
 */
const VOX_FILE = 'clarinet-01.mp3';
const VOX_SRC_MIDI = 53;

/** 2 小節（32 格）的動機，自己寫的；D F G A C 五聲 */
type VoxNote = {
  at: number;
  midi: number;
  dur: number;
  /** 起音從高／低幾個半音滑進來 */
  glide: number;
  /** 第一共振峰：帶通中心（像母音） */
  formant: number;
  /** 第二共振峰（1.5–2.4 kHz），補 1–3 kHz */
  formant2: number;
  /** 從長音的哪裡切 */
  off: number;
};
const MOTIF: VoxNote[] = [
  { at: 2, midi: 57, dur: 0.22, glide: -1, formant: 650, formant2: 1800, off: 1.05 },
  { at: 6, midi: 60, dur: 0.14, glide: 1, formant: 820, formant2: 1600, off: 1.6 },
  { at: 10, midi: 55, dur: 0.2, glide: -2, formant: 560, formant2: 2100, off: 2.1 },
  { at: 19, midi: 53, dur: 0.25, glide: -1, formant: 620, formant2: 1900, off: 1.3 },
  { at: 24, midi: 50, dur: 0.16, glide: 2, formant: 520, formant2: 2300, off: 2.5 },
  { at: 27, midi: 57, dur: 0.12, glide: 1, formant: 740, formant2: 1700, off: 1.8 },
];

// ───────────── 樹聲 ─────────────

type Timbre = 'none' | 'yin' | 'wood' | 'bell' | 'human';
type RealTimbre = Exclude<Timbre, 'none'>;
const TIMBRE_NAME: Record<Timbre, string> = {
  none: '無',
  yin: '吟',
  wood: '木',
  bell: '暗鐘',
  human: '人',
};
const TIMBRE_DESC: Record<Timbre, string> = {
  none: '樹聲：無（層 3 播原本固定的怪聲動機）。',
  yin: '樹聲「吟」：單簧管長音切片，照五聲變調、兩個共振峰、起音滑音。',
  wood: '樹聲「木」：kalimba 單音切片降約一個八度再照五聲變調，短、快速衰減，像敲木頭。',
  bell: '樹聲「暗鐘」：鐘與顆粒鋼琴的單音切片，只降一個八度（不變調），靠挑不同的檔與起點變化，殘響多一點。',
  human:
    '樹聲「人」：你錄的第 1（或第 2）格，取最穩的一段照五聲變調；量不到音高就不變調，只過共振峰。',
};
/** gain：這種音色整體的量；send：送房間殘響；tone：切到它時「明暗」滑桿的預設 */
const TIMBRE: Record<RealTimbre, { gain: number; send: number; tone: number }> = {
  // 吟的第二共振峰在 1.6–2.3 kHz，明暗預設放到 3 kHz 才不會被切掉
  // 實機回饋偏小聲：三種各 +3 dB（0.6→0.85、0.35→0.5、0.3→0.42）
  yin: { gain: 0.85, send: 0.12, tone: 3000 },
  wood: { gain: 0.5, send: 0.12, tone: 1200 },
  bell: { gain: 0.42, send: 0.5, tone: 1500 },
  // 錄音正規化到峰值 −3 dB，比單簧管素材（RMS 約 −20…−27 dB）大聲得多，所以量給小
  human: { gain: 0.3, send: 0.12, tone: 3000 },
};

/** D 小調五聲的音級（C D F G A） */
const PENTA = [0, 2, 5, 7, 9];
function quantize(m: number): number {
  let best = Math.round(m);
  let bd = Number.POSITIVE_INFINITY;
  for (let d = -3; d <= 3; d++) {
    const x = Math.round(m) + d;
    if (PENTA.includes(((x % 12) + 12) % 12) && Math.abs(x - m) < bd) {
      bd = Math.abs(x - m);
      best = x;
    }
  }
  return best;
}

/** 一片素材：從 off 秒起是一個起音清楚、音高穩定的單音（離線用 YIN 與 10 ms RMS 量的）；gainDb 拉到約同一個響度 */
type Slice = { file: string; off: number; midi: number; gainDb: number };
const WOOD: Slice[] = [
  { file: 'kalimba-08.mp3', off: 0.495, midi: 72, gainDb: 12 },
  { file: 'kalimba-09.mp3', off: 0.495, midi: 72, gainDb: 14 },
  { file: 'kalimba-09.mp3', off: 0.995, midi: 72, gainDb: 9 },
  { file: 'kalimba-01.mp3', off: 0.995, midi: 72, gainDb: 12 },
  { file: 'kalimba-01.mp3', off: 1.995, midi: 72, gainDb: 11 },
  { file: 'kalimba-07.mp3', off: 0.5, midi: 60, gainDb: 0 },
  { file: 'kalimba-04.mp3', off: 0.135, midi: 84, gainDb: 5 },
];
/** 只挑主音是 C／G／D 的片段（都在 D 小調五聲裡）；E、B、升降音多的檔不用 */
const BELL: Slice[] = [
  { file: 'bell-10.mp3', off: 0.035, midi: 72, gainDb: 4 },
  { file: 'bell-10.mp3', off: 0.295, midi: 72, gainDb: 4 },
  { file: 'bell-10.mp3', off: 0.535, midi: 60, gainDb: 0 },
  { file: 'bell-10.mp3', off: 0.785, midi: 67, gainDb: 3 },
  { file: 'bell-10.mp3', off: 1.035, midi: 60, gainDb: 7 },
  { file: 'bell-10.mp3', off: 1.285, midi: 67, gainDb: 7 },
  { file: 'bell-06.mp3', off: 0.305, midi: 72, gainDb: 5 },
  { file: 'bell-06.mp3', off: 0.555, midi: 72, gainDb: 1 },
  { file: 'bell-06.mp3', off: 0.805, midi: 72, gainDb: 2 },
  { file: 'bell-06.mp3', off: 1.055, midi: 79, gainDb: 4 },
  { file: 'bell-11.mp3', off: 0.055, midi: 84, gainDb: 6 },
  { file: 'bell-11.mp3', off: 0.785, midi: 72, gainDb: 0 },
  { file: 'bell-02.mp3', off: 3.55, midi: 86, gainDb: -3 },
  { file: 'piano-08.mp3', off: 0.005, midi: 72, gainDb: 9 },
  { file: 'piano-08.mp3', off: 1.465, midi: 72, gainDb: 8 },
  { file: 'piano-08.mp3', off: 2.925, midi: 72, gainDb: 8 },
  { file: 'piano-07.mp3', off: 0.005, midi: 60, gainDb: 11 },
];
/** 吟：clarinet-01 長 F3 裡的幾個起點 */
const YIN_OFFS = [1.0, 1.3, 1.6, 2.1, 2.5];

/** 每株：節奏細分（16 分＝1 格）、音數、各音色的音域中心、聲像、音長、吟的兩個共振峰 */
type TreeConf = {
  name: string;
  sub: 1 | 2 | 3 | 4;
  count: number;
  /** 「人」用吟的音域 */
  center: Record<'yin' | 'wood' | 'bell', number>;
  pan: number;
  dur: number;
  f1: number;
  f2: number;
};
const TREES: TreeConf[] = [
  {
    name: '甲（八分、中）',
    sub: 2,
    count: 6,
    center: { yin: 57, wood: 62, bell: 60 },
    pan: -0.2,
    dur: 0.3,
    f1: 650,
    f2: 1800,
  },
  {
    name: '乙（四分、低）',
    sub: 4,
    count: 4,
    center: { yin: 50, wood: 50, bell: 50 },
    pan: 0.25,
    dur: 0.4,
    f1: 520,
    f2: 2300,
  },
  {
    name: '丙（十六分成對、高）',
    sub: 1,
    count: 4,
    center: { yin: 62, wood: 69, bell: 67 },
    pan: 0.1,
    dur: 0.15,
    f1: 820,
    f2: 1600,
  },
  {
    name: '丁（附點八分、中低）',
    sub: 3,
    count: 5,
    center: { yin: 53, wood: 57, bell: 55 },
    pan: -0.3,
    dur: 0.25,
    f1: 600,
    f2: 1950,
  },
];

/** 一個音：at＝2 小節裡第幾格；u＝音高位置 −1…1（乘「音高範圍」）；rank＝稀疏時保留的優先順序 */
type TreeNote = { at: number; u: number; vel: number; rank: number; glide: number; pick: number };
const clamp1 = (x: number) => Math.max(-1, Math.min(1, x));

/** 用固定種子生成：同一株永遠一樣 */
function makeMotif(k: number): TreeNote[] {
  const T = TREES[k] as TreeConf;
  const r = mulberry32(7100 + 97 * k);
  const stepLen = T.sub === 1 ? 2 : T.sub;
  const slots: { s: number; p: number }[] = [];
  // 強拍稍微優先
  for (let s = 0; s < 32; s += stepLen) slots.push({ s, p: r() + (s % 8 === 0 ? 0.25 : 0) });
  const ranked = [...slots].sort((a, b) => b.p - a.p).slice(0, T.count);
  const order = [...ranked].sort((a, b) => a.s - b.s);
  let u = r() - 0.5;
  const out: TreeNote[] = [];
  for (const sl of order) {
    u = clamp1(u + (r() - 0.5) * 1.1);
    const base = {
      u,
      vel: 0.65 + r() * 0.35,
      rank: ranked.indexOf(sl),
      glide: Math.round((r() - 0.5) * 4),
      pick: r(),
    };
    out.push({ ...base, at: sl.s });
    // 十六分那株：一次兩下
    if (T.sub === 1)
      out.push({
        ...base,
        at: sl.s + 1,
        u: clamp1(u + (r() < 0.5 ? -0.25 : 0.25)),
        vel: base.vel * 0.75,
        pick: r(),
      });
  }
  return out;
}
const MOTIFS = TREES.map((_, k) => makeMotif(k));

/** 株數越多每株越稀（音數 × 1/√n）；dense＝層 3 不打折 */
function activeNotes(k: number, n: number, dense: boolean): TreeNote[] {
  const T = TREES[k] as TreeConf;
  const keep = dense ? T.count : Math.max(1, Math.round(T.count / Math.sqrt(n)));
  return (MOTIFS[k] as TreeNote[]).filter((x) => x.rank < keep);
}

/** 低鳴：弦樂 D3、A3、D4（在 150–800 Hz 裡） */
const DRONE_NOTES = ['D3', 'A3', 'D4'];
const OSTR = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'F1', 'F2', 'F3', 'F4', 'F5'];

// ───────────── 音訊圖 ─────────────

const DMAX = 12;
/** 各層基準音量（滑桿是倍率）；先估到頻段比例接近目標，實際靠量表調 */
const BODY_VOL = 0.7;
const SUB_BASE = 0.35;
const HARM_BASE = 0.35;
const HARM_DRIVE = 5;
const VOX_BASE = 0.6;
const DRONE_BASE = 1;
/**
 * 1–3 kHz 的補充（實機量到只有 0.06%，目標約 5% 功率）。以層 3 型一、總線前總功率約 0.03 估：
 * 重擊敲擊聲 ≈ 4e-4、反拍「啪」≈ 3e-4、怪聲第二共振峰 ≈ 2e-4…1e-3（單簧管 2 kHz 附近有多少能量沒量過）、
 * 低鳴的簧片感 ≈ 5e-4 → 合計約 5–6%。
 */
const CLICK_AMP = 0.5;
const SNAP_VOL = 1.4;
const VOX_F2_GAIN = 2;
const AIR_VOL = 2;

async function buildGraph() {
  // 總線：低通 → 輕微 tanh → 壓縮 → limiter → 輸出（並接量表）
  const bus = new Tone.Gain(1);
  const busLP = new Tone.Filter({ frequency: 3500, type: 'lowpass', rolloff: -24 });
  const satIn = new Tone.Gain(1 / 3);
  // tanh(3x) 配 1/3 的輸入：小訊號增益 1，峰值 1 時只壓 2–3 dB
  const sat = new Tone.WaveShaper((x) => Math.tanh(3 * x), 4096);
  sat.oversample = '2x';
  const comp = new Tone.Compressor({
    threshold: -24,
    ratio: 5,
    attack: 0.004,
    release: 0.15,
    knee: 8,
  });
  // 實機 RMS −6.7 dBFS → 目標 −11…−12：補償 10 → 5.5 dB
  const makeup = new Tone.Gain(Tone.dbToGain(5.5));
  const limiter = new Tone.Limiter(-1);
  bus.chain(busLP, satIn, sat, comp, makeup, limiter, Tone.getDestination());
  const fft = new Tone.FFT({ size: 4096, smoothing: 0 });
  const wave = new Tone.Waveform(4096);
  limiter.connect(fft);
  limiter.connect(wave);

  // 很短、很少的房間感；低頻不送
  const room = new Tone.Reverb({ decay: 0.8, preDelay: 0.008, wet: 1 }).connect(bus);
  await room.ready;
  const roomSend = new Tone.Gain(0.12).connect(room);

  // 低頻重擊：振盪器一直開著、單音，靠包絡出聲（密的連打不會相位打架）
  const body = new Tone.Oscillator(BODY_HZ, 'sine');
  const bodyTri = new Tone.Oscillator(BODY_HZ, 'triangle');
  const triGain = new Tone.Gain(0.1);
  const sub = new Tone.Oscillator(SUB_HZ, 'sine');
  const hEnv = new Tone.Gain(0);
  const sEnv = new Tone.Gain(0);
  body.connect(hEnv);
  bodyTri.chain(triGain, hEnv);
  sub.connect(sEnv);
  const bodyVol = new Tone.Gain(BODY_VOL);
  hEnv.chain(bodyVol, bus);
  const subVol = new Tone.Gain(SUB_BASE);
  sEnv.chain(subVol, bus);
  // 泛音層：飽和後只留 150–600 Hz，讓筆電喇叭聽得到
  const harmDrive = new Tone.Gain(HARM_DRIVE / DMAX);
  const harmShaper = new Tone.WaveShaper((x) => Math.tanh(DMAX * x), 8192);
  harmShaper.oversample = '4x';
  const harmHP = new Tone.Filter({ frequency: 150, type: 'highpass', rolloff: -24 });
  const harmLP = new Tone.Filter({ frequency: 600, type: 'lowpass', rolloff: -24 });
  const harmVol = new Tone.Gain(HARM_BASE);
  hEnv.chain(harmDrive, harmShaper, harmHP, harmLP, harmVol, bus);
  // 起音的敲擊聲（1–2 kHz、約 10 ms）：每下自己一個正弦，力度跟著重音
  const clickVol = new Tone.Gain(CLICK_AMP).connect(bus);
  body.start();
  bodyTri.start();
  sub.start();

  // 反拍：暗的噪音（帶通 ~700，涵蓋 400–1200）＋ 短的低鼓身 ~180 Hz
  const bbNoise = new Tone.NoiseSynth({
    noise: { type: 'pink' },
    envelope: { attack: 0.002, decay: 0.12, sustain: 0, release: 0.03 },
  });
  const bbBP = new Tone.Filter({ frequency: 700, type: 'bandpass', Q: 1.2 });
  const bbVol = new Tone.Gain(0.5);
  bbNoise.chain(bbBP, bbVol, bus);
  bbVol.connect(roomSend);
  const bbBodyVol = new Tone.Gain(0.25).connect(bus);
  // 「啪」的前緣：白噪音過帶通 1.9 kHz、約 50 ms；700 Hz 那層留著當身體
  const snap = new Tone.NoiseSynth({
    noise: { type: 'white' },
    envelope: { attack: 0.0005, decay: 0.05, sustain: 0, release: 0.01 },
  });
  const snapBP = new Tone.Filter({ frequency: 1900, type: 'bandpass', Q: 1.5 });
  const snapVol = new Tone.Gain(SNAP_VOL);
  snap.chain(snapBP, snapVol, bus);

  // 低鳴：弦樂（低通 700）＋ 小聲鋸齒過低通，一直續
  const droneGate = new Tone.Gain(0);
  const droneVol = new Tone.Gain(DRONE_BASE);
  droneGate.chain(droneVol, bus);
  droneVol.connect(roomSend);
  const sampler = new Tone.Sampler({
    urls: Object.fromEntries(OSTR.map((n) => [n, `ostr-${n.toLowerCase()}.mp3`])),
    baseUrl: SOUND_BASE,
    attack: 1.2,
    release: 3,
    volume: -14,
  });
  const strLP = new Tone.Filter({ frequency: 700, type: 'lowpass', rolloff: -24 });
  sampler.chain(strLP, droneGate);
  const saws = [mtof(50), mtof(57) * 1.003].map((hz) => new Tone.Oscillator(hz, 'sawtooth'));
  const sawGain = new Tone.Gain(0.05);
  const sawLP = new Tone.Filter({ frequency: 550, type: 'lowpass', rolloff: -24 });
  for (const s of saws) s.connect(sawGain);
  sawGain.chain(sawLP, droneGate);
  // 簧片感：同一組鋸齒另取 1 kHz 附近的泛音（2026-11-28 從 1.6 kHz 調低），持續的 1–3 kHz（不增加波峰）
  const airBP = new Tone.Filter({ frequency: 1000, type: 'bandpass', Q: 0.8 });
  const airVol = new Tone.Gain(AIR_VOL);
  sawGain.chain(airBP, airVol, droneGate);
  // 慢慢晃一點，不然太死
  const sawLfo = new Tone.LFO({ frequency: 0.07, min: 420, max: 700 }).connect(sawLP.frequency);
  sawLfo.start();
  for (const s of saws) s.start();

  // 怪聲：單簧管切片 → 母音般的帶通 → 很近、單聲道
  const voxBP = new Tone.Filter({ frequency: 650, type: 'bandpass', Q: 3 });
  const voxMono = new Tone.Mono();
  const voxVol = new Tone.Gain(VOX_BASE);
  voxBP.chain(voxMono, voxVol, bus);
  // 第二共振峰：平行的帶通，輸出估計比第一個小 6–8 dB（單簧管在 2 kHz 附近本來就弱，所以增益反而 > 1）
  const voxBP2 = new Tone.Filter({ frequency: 1900, type: 'bandpass', Q: 4 });
  const voxF2 = new Tone.Gain(VOX_F2_GAIN);
  voxBP2.chain(voxF2, voxMono);
  voxVol.connect(roomSend);
  const voxBuf = new Tone.ToneAudioBuffer(`${SOUND_BASE}${VOX_FILE}`);

  // 樹聲：每株一個 Panner → treeIn → 明暗低通 → 音色量 → 音量滑桿 → 總線（＋送房間）
  const treeIn = new Tone.Gain(1);
  const treeLP = new Tone.Filter({ frequency: 1200, type: 'lowpass', rolloff: -12 });
  const timbreGain = new Tone.Gain(0);
  const treeVol = new Tone.Gain(1);
  treeIn.chain(treeLP, timbreGain, treeVol, bus);
  const treeSend = new Tone.Gain(0.12).connect(room);
  treeVol.connect(treeSend);
  const treePan = TREES.map((t) => new Tone.Panner(t.pan).connect(treeIn));
  // 吟：每株自己的兩個共振峰（各株母音不同，也不會互相搶濾波器）
  const yinF = TREES.map((t, k) => {
    const pan = treePan[k] as Tone.Panner;
    const f1 = new Tone.Filter({ frequency: t.f1, type: 'bandpass', Q: 3 }).connect(pan);
    const f2 = new Tone.Filter({ frequency: t.f2, type: 'bandpass', Q: 4 });
    f2.chain(new Tone.Gain(VOX_F2_GAIN), pan);
    return [f1, f2] as const;
  });
  const bufs = new Map<string, Tone.ToneAudioBuffer>();
  for (const sl of [...WOOD, ...BELL])
    if (!bufs.has(sl.file)) bufs.set(sl.file, new Tone.ToneAudioBuffer(`${SOUND_BASE}${sl.file}`));

  await Tone.loaded();

  return {
    bus,
    room,
    busLP,
    fft,
    wave,
    body,
    bodyTri,
    sub,
    hEnv,
    sEnv,
    subVol,
    harmVol,
    clickVol,
    snap,
    bbNoise,
    bbBP,
    bbBodyVol,
    droneGate,
    droneVol,
    sampler,
    voxBP,
    voxBP2,
    voxVol,
    voxBuf,
    treeLP,
    timbreGain,
    treeVol,
    treeSend,
    treePan,
    yinF,
    bufs,
  };
}

type Graph = Awaited<ReturnType<typeof buildGraph>>;

// ───────────── DOM ─────────────

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const stateEl = $<HTMLDivElement>('#state');
const gridEl = $<HTMLDivElement>('#grid');
const descEl = $<HTMLDivElement>('#desc');
const layerBtns = [...document.querySelectorAll<HTMLButtonElement>('#bar button[data-l]')];
const patBtns = [...document.querySelectorAll<HTMLButtonElement>('#bar button[data-p]')];
const timbreBtns = [...document.querySelectorAll<HTMLButtonElement>('#bar button[data-t]')];

const N = 16;
const ROWS = ['低頻', '反拍', '樹／怪'];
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

type SliderId =
  | 'bpm'
  | 'lp'
  | 'len'
  | 'sub'
  | 'harm'
  | 'vox'
  | 'drone'
  | 'treeN'
  | 'treeVol'
  | 'treeTone'
  | 'treeRange';
const SLIDER_IDS: SliderId[] = [
  'bpm',
  'lp',
  'len',
  'sub',
  'harm',
  'vox',
  'drone',
  'treeN',
  'treeVol',
  'treeTone',
  'treeRange',
];
const RAW_OUT: SliderId[] = ['bpm', 'lp', 'treeN', 'treeTone'];
const sliders = Object.fromEntries(
  SLIDER_IDS.map((id) => [id, $<HTMLInputElement>(`#${id}`)]),
) as Record<SliderId, HTMLInputElement>;
const sv = (id: SliderId) => Number(sliders[id].value);

function showOutputs() {
  for (const id of SLIDER_IDS) {
    const out = sliders[id].nextElementSibling as HTMLOutputElement;
    if (id === 'treeRange') {
      const semis = 12 + 12 * sv(id);
      out.textContent = `${(semis / 12).toFixed(1)} 八度`;
    } else out.textContent = RAW_OUT.includes(id) ? String(sv(id)) : `×${sv(id).toFixed(2)}`;
  }
}

// ───────────── 量表 ─────────────

declare global {
  interface Window {
    __meter?: { bands: number[]; rmsDb: number; crestDb: number; seconds: number };
  }
}

const BANDS = [
  { name: '< 150 Hz', lo: 0, hi: 150, target: '45%' },
  { name: '150–1000 Hz', lo: 150, hi: 1000, target: '45%' },
  { name: '1000–3000 Hz', lo: 1000, hi: 3000, target: '5%' },
  { name: '> 3000 Hz', lo: 3000, hi: Number.POSITIVE_INFINITY, target: '< 1%' },
];
const meterBody = $<HTMLTableSectionElement>('#meter tbody');
const meterRows = BANDS.map((b) => {
  const tr = document.createElement('tr');
  const name = document.createElement('td');
  name.textContent = b.name;
  const now = document.createElement('td');
  now.textContent = '—';
  const target = document.createElement('td');
  target.textContent = b.target;
  const barTd = document.createElement('td');
  const bar = document.createElement('span');
  bar.className = 'bar';
  bar.style.width = '0%';
  barTd.append(bar);
  tr.append(name, now, target, barTd);
  meterBody.append(tr);
  return { now, bar };
});
const mRms = $<HTMLElement>('#m-rms');
const mCrest = $<HTMLElement>('#m-crest');
const mSec = $<HTMLElement>('#m-sec');

const acc = { bands: [0, 0, 0, 0], sumSq: 0, n: 0, peak: 0, frames: 0 };
function resetMeter() {
  acc.bands = [0, 0, 0, 0];
  acc.sumSq = 0;
  acc.n = 0;
  acc.peak = 0;
  acc.frames = 0;
}

/** 每 100 ms：時域算 RMS／峰值，頻域依頻段累加能量；很安靜的幀（無聲、還沒開始）不算 */
function meterTick(g: Graph) {
  const w = g.wave.getValue();
  let sq = 0;
  let pk = 0;
  for (const x of w) {
    sq += x * x;
    const a = Math.abs(x);
    if (a > pk) pk = a;
  }
  if (sq / w.length < 1e-7) return;
  acc.sumSq += sq;
  acc.n += w.length;
  acc.peak = Math.max(acc.peak, pk);
  const f = g.fft.getValue();
  for (let i = 1; i < f.length; i++) {
    const db = f[i] as number;
    if (!Number.isFinite(db)) continue;
    const hz = g.fft.getFrequencyOfIndex(i);
    const e = 10 ** (db / 10);
    const k = BANDS.findIndex((b) => hz >= b.lo && hz < b.hi);
    if (k >= 0) acc.bands[k] = (acc.bands[k] as number) + e;
  }
  acc.frames++;
  const total = acc.bands.reduce((a, b) => a + b, 0) || 1;
  const pct = acc.bands.map((e) => (100 * e) / total);
  const rmsDb = 10 * Math.log10(acc.sumSq / acc.n);
  const crestDb = 20 * Math.log10(acc.peak) - rmsDb;
  const seconds = acc.frames * 0.1;
  window.__meter = {
    bands: pct.map((p) => Math.round(p * 100) / 100),
    rmsDb: Math.round(rmsDb * 10) / 10,
    crestDb: Math.round(crestDb * 10) / 10,
    seconds: Math.round(seconds * 10) / 10,
  };
  pct.forEach((p, i) => {
    const r = meterRows[i] as (typeof meterRows)[number];
    r.now.textContent = `${p.toFixed(p < 10 ? 2 : 1)}%`;
    r.bar.style.width = `${Math.min(100, p)}%`;
  });
  mRms.textContent = rmsDb.toFixed(1);
  mCrest.textContent = crestDb.toFixed(1);
  mSec.textContent = seconds.toFixed(1);
}

// ───────────── 播放狀態 ─────────────

type Auto = { rng: () => number; seg: number; segBar: number; pat: number };

let G: Graph | null = null;
let loading = false;
let playing = false;
let layer: Layer = 0;
let pat = 0;
/** 樂句的第幾小節（0–3） */
let phrase = 0;
let bars = 0;
let pendingLayer: Layer | null = null;
let pendingAuto = false;
let pendingPat: number | null = null;
let pendingTimbre: Timbre | null = null;
let timbre: Timbre = 'none';
let auto: Auto | null = null;
let step = 0;
/** 這一小節凍結的內容 */
type Cur = {
  layer: Layer;
  pat: number;
  phrase: number;
  hits: number[];
  timbre: Timbre;
  trees: number;
};
const emptyCur = (): Cur => ({
  layer: 0,
  pat,
  phrase: 0,
  hits: new Array<number>(N).fill(0),
  timbre,
  trees: sv('treeN'),
});
let cur: Cur = emptyCur();

function rampAt(p: Tone.Param<'gain'>, v: number, t: number, dur: number) {
  p.cancelAndHoldAtTime(t);
  p.linearRampToValueAtTime(v, t + dur);
}

function applySliders() {
  showOutputs();
  if (!G) return;
  Tone.getTransport().bpm.value = sv('bpm');
  G.busLP.frequency.rampTo(sv('lp'), 0.05);
  G.subVol.gain.rampTo(SUB_BASE * sv('sub'), 0.05);
  G.harmVol.gain.rampTo(HARM_BASE * sv('harm'), 0.05);
  G.voxVol.gain.rampTo(VOX_BASE * sv('vox'), 0.05);
  G.droneVol.gain.rampTo(DRONE_BASE * sv('drone'), 0.05);
  G.treeVol.gain.rampTo(sv('treeVol'), 0.05);
  G.treeLP.frequency.rampTo(sv('treeTone'), 0.05);
}

// ───────────── 聲音 ─────────────

/** 一下低頻重擊：音高幾乎平（起音高 1.5 半音、15 ms 落定）；2 ms 起，−10 dB @120 ms、−20 dB @400 ms */
function lowHit(g: Graph, t: number, vel: number, lenMul: number, gainDb: number) {
  const up = 2 ** (1.5 / 12);
  for (const [f, hz] of [
    [g.body.frequency, BODY_HZ],
    [g.bodyTri.frequency, BODY_HZ],
    [g.sub.frequency, SUB_HZ],
  ] as const) {
    f.cancelScheduledValues(t);
    f.setValueAtTime(hz * up, t);
    f.exponentialRampToValueAtTime(hz, t + 0.015);
  }
  const L = lenMul;
  const pk = 0.5 * vel * Tone.dbToGain(gainDb);
  const a = t + 0.002;
  for (const e of [g.hEnv.gain, g.sEnv.gain]) {
    // 停在當下的值：前一下的尾巴不會跳掉
    e.cancelAndHoldAtTime(t);
    e.linearRampToValueAtTime(pk, a);
    e.exponentialRampToValueAtTime(pk * 0.316, a + 0.12 * L);
    e.exponentialRampToValueAtTime(pk * 0.1, a + 0.4 * L);
    e.exponentialRampToValueAtTime(pk * 0.003, a + 0.75 * L);
    e.linearRampToValueAtTime(0, a + 0.8 * L);
  }
  // 敲擊聲：1.7 → 1.1 kHz、8 ms 落、約 10 ms 消失
  const o = new Tone.ToneOscillatorNode(1700, 'sine');
  const ce = new Tone.Gain(0);
  o.chain(ce, g.clickVol);
  o.frequency.setValueAtTime(1700, t);
  o.frequency.exponentialRampToValueAtTime(1100, t + 0.008);
  ce.gain.setValueAtTime(0, t);
  ce.gain.linearRampToValueAtTime(vel, t + 0.0005);
  ce.gain.setTargetAtTime(0, t + 0.0005, 0.003);
  o.onended = () => {
    o.dispose();
    ce.dispose();
  };
  o.start(t);
  o.stop(t + 0.03);
}

function backbeat(g: Graph, t: number) {
  g.bbNoise.triggerAttackRelease(0.1, t, 0.9);
  g.snap.triggerAttackRelease(0.04, t, 0.9);
  const o = new Tone.ToneOscillatorNode(200, 'sine');
  const e = new Tone.Gain(0);
  o.chain(e, g.bbBodyVol);
  o.frequency.setValueAtTime(200, t);
  o.frequency.exponentialRampToValueAtTime(180, t + 0.02);
  e.gain.setValueAtTime(0, t);
  e.gain.linearRampToValueAtTime(1, t + 0.001);
  e.gain.setTargetAtTime(0, t + 0.001, 0.035);
  o.onended = () => {
    o.dispose();
    e.dispose();
  };
  o.start(t);
  o.stop(t + 0.25);
}

function voxNote(g: Graph, t: number, n: VoxNote) {
  const rate = 2 ** ((n.midi - VOX_SRC_MIDI) / 12);
  const src = new Tone.ToneBufferSource({
    url: g.voxBuf,
    fadeIn: 0.012,
    fadeOut: 0.04,
    playbackRate: rate,
  });
  src.connect(g.voxBP);
  src.connect(g.voxBP2);
  src.playbackRate.setValueAtTime(rate * 2 ** (n.glide / 12), t);
  src.playbackRate.exponentialRampToValueAtTime(rate, t + 0.06);
  g.voxBP.frequency.setValueAtTime(n.formant, t);
  g.voxBP2.frequency.setValueAtTime(n.formant2, t);
  src.onended = () => src.dispose();
  src.start(t, n.off, n.dur);
}

function playEnv(
  g: Graph,
  k: number,
  sl: Slice,
  t: number,
  rate: number,
  dur: number,
  vel: number,
) {
  const src = new Tone.ToneBufferSource({
    url: g.bufs.get(sl.file) as Tone.ToneAudioBuffer,
    playbackRate: rate,
    fadeIn: 0.002,
    fadeOut: 0.02,
  });
  const e = new Tone.Gain(0);
  src.chain(e, g.treePan[k] as Tone.Panner);
  const peak = vel * Tone.dbToGain(sl.gainDb);
  e.gain.setValueAtTime(0, t);
  e.gain.linearRampToValueAtTime(peak, t + 0.003);
  e.gain.setTargetAtTime(0, t + 0.003, dur / 4);
  src.onended = () => {
    src.dispose();
    e.dispose();
  };
  src.start(t, sl.off, dur);
}

/** 離目標最近的片；pick 在差不多近（±2 半音內）的幾片裡挑，讓同音也會換檔／起點 */
function nearestSlice(list: Slice[], target: number, pick: number): Slice {
  const d = (sl: Slice) => Math.abs(sl.midi - 12 - target);
  const best = Math.min(...list.map(d));
  const near = list.filter((sl) => d(sl) <= best + 2);
  return near[Math.floor(pick * near.length)] as Slice;
}

function treeNote(g: Graph, t: number, tb: RealTimbre, k: number, n: TreeNote) {
  const T = TREES[k] as TreeConf;
  // 窄＝整株擠在一個八度內（±6 半音），寬＝兩個八度（±12）
  const span = 6 + 6 * sv('treeRange');
  const target = T.center[tb === 'human' ? 'yin' : tb] + n.u * span;
  if (tb === 'human') {
    const h = human;
    if (!h) return;
    const dur = Math.min(0.3, T.dur + 0.05);
    let rate = 1;
    let off: number;
    if (h.pitch) {
      rate = 2 ** ((quantize(target) - h.pitch.midi) / 12);
      off = h.pitch.off + n.pick * Math.max(0, h.pitch.dur - dur * rate);
    } else off = n.pick * Math.max(0, h.len - dur);
    const src = new Tone.ToneBufferSource({
      url: h.buf,
      fadeIn: 0.012,
      fadeOut: 0.04,
      playbackRate: rate,
    });
    const [f1, f2] = g.yinF[k] as (typeof g.yinF)[number];
    src.connect(f1);
    src.connect(f2);
    if (h.pitch) {
      src.playbackRate.setValueAtTime(rate * 2 ** (n.glide / 12), t);
      src.playbackRate.exponentialRampToValueAtTime(rate, t + 0.06);
    }
    src.onended = () => src.dispose();
    src.start(t, off, dur, n.vel);
  } else if (tb === 'yin') {
    const m = quantize(target);
    const rate = 2 ** ((m - VOX_SRC_MIDI) / 12);
    const src = new Tone.ToneBufferSource({
      url: g.voxBuf,
      fadeIn: 0.012,
      fadeOut: 0.04,
      playbackRate: rate,
    });
    const [f1, f2] = g.yinF[k] as (typeof g.yinF)[number];
    src.connect(f1);
    src.connect(f2);
    src.playbackRate.setValueAtTime(rate * 2 ** (n.glide / 12), t);
    src.playbackRate.exponentialRampToValueAtTime(rate, t + 0.06);
    src.onended = () => src.dispose();
    const off = YIN_OFFS[Math.floor(n.pick * YIN_OFFS.length)] as number;
    src.start(t, off, Math.min(0.25, T.dur), n.vel);
  } else if (tb === 'wood') {
    const m = quantize(target);
    const sl = nearestSlice(WOOD, m, n.pick);
    playEnv(g, k, sl, t, 2 ** ((m - sl.midi) / 12), T.dur, n.vel);
  } else {
    // 暗鐘：素材是 C 大調的音，不變調，只降一個八度；音高靠挑片
    const sl = nearestSlice(BELL, target, n.pick);
    playEnv(g, k, sl, t, 0.5, T.dur * 2 + 0.3, n.vel);
  }
}

// ───────────── 時間軸 ─────────────

function barHits(l: Layer, p: Pattern, ph: number, extra: boolean): number[] {
  const h = new Array<number>(N).fill(0);
  if (l === 0) return h;
  if (l === 1) {
    h[0] = ACC;
    return h;
  }
  for (const x of p.bar) if (ph !== 3 || x.s < 8) h[x.s] = x.v;
  if (ph === 3) for (const x of p.fill) h[x.s] = x.v;
  if (extra) for (const s of p.extra) if (h[s] === 0) h[s] = WEAK;
  return h;
}

const pickPat = (r: () => number) => Math.floor(r() * PATS.length);

function onBar(g: Graph, time: number) {
  const prevLayer = cur.layer;
  const prevPat = cur.pat;
  const prevTimbre = cur.timbre;
  const prevTrees = cur.trees;
  const first = bars === 0;
  let nextLayer = layer;
  let nextPat = pat;
  if (pendingAuto) {
    pendingAuto = false;
    pendingLayer = null;
    auto = { rng: mulberry32(AUTO_SEED), seg: 0, segBar: 0, pat: 0 };
    auto.pat = pickPat(auto.rng);
    nextLayer = (AUTO_PLAN[0] as (typeof AUTO_PLAN)[number]).layer;
    nextPat = auto.pat;
  } else if (pendingLayer !== null) {
    auto = null;
    nextLayer = pendingLayer;
    pendingLayer = null;
  } else if (auto && !first) {
    auto.segBar++;
    if (auto.segBar >= (AUTO_PLAN[auto.seg] as (typeof AUTO_PLAN)[number]).bars) {
      auto.segBar = 0;
      auto.seg++;
      if (auto.seg >= AUTO_PLAN.length) {
        auto.seg = 0;
        auto.pat = pickPat(auto.rng);
      }
    }
    nextLayer = (AUTO_PLAN[auto.seg] as (typeof AUTO_PLAN)[number]).layer;
    nextPat = auto.pat;
  }
  if (pendingPat !== null) {
    nextPat = pendingPat;
    if (auto) auto.pat = pendingPat;
    pendingPat = null;
  }
  if (pendingTimbre !== null) {
    timbre = pendingTimbre;
    pendingTimbre = null;
  }
  const trees = sv('treeN');
  if (first || timbre !== prevTimbre) {
    // 音色切換：量、殘響送、明暗預設跟著換（在小節線上）
    const tc = timbre === 'none' ? null : TIMBRE[timbre];
    rampAt(g.timbreGain.gain, tc ? tc.gain : 0, time, 0.05);
    if (tc) {
      rampAt(g.treeSend.gain, tc.send, time, 0.05);
      g.treeLP.frequency.setValueAtTime(tc.tone, time);
      Tone.getDraw().schedule(() => {
        sliders.treeTone.value = String(tc.tone);
        showOutputs();
      }, time);
    }
  }

  // 樂句：換型、或從無聲出來時從第 1 小節算；換層不打斷樂句
  phrase = (phrase + 1) % 4;
  if (first || nextPat !== prevPat || (prevLayer === 0 && nextLayer !== 0)) phrase = 0;
  if (first || nextPat !== prevPat) {
    const bpm = (PATS[nextPat] as Pattern).bpm;
    Tone.getTransport().bpm.setValueAtTime(bpm, time);
    Tone.getDraw().schedule(() => {
      sliders.bpm.value = String(bpm);
      showOutputs();
    }, time);
  }
  layer = nextLayer;
  pat = nextPat;
  bars++;
  const p = PATS[pat] as Pattern;
  const dense = layer === 3 && timbre !== 'none';
  cur = { layer, pat, phrase, hits: barHits(layer, p, phrase, dense), timbre, trees };

  // 低鳴：無聲時整個收掉；出來時慢慢起
  if (layer === 0 && prevLayer !== 0) rampAt(g.droneGate.gain, 0, time, 0.08);
  if (layer !== 0 && (prevLayer === 0 || first)) rampAt(g.droneGate.gain, 1, time, 1.5);
  if (layer === 0 && (prevLayer !== 0 || first)) {
    for (const e of [g.hEnv.gain, g.sEnv.gain]) rampAt(e, 0, time, 0.05);
  }
  // 弦樂樣本約 3 秒不循環：每小節重彈，靠 attack／release 交疊成一直續
  if (layer !== 0) g.sampler.triggerAttackRelease(DRONE_NOTES, 2.2, time, 0.7);
  extras.onBar(time, {
    layer,
    prevLayer: first ? 0 : prevLayer,
    bar: bars,
    phrase,
    sixteenth: 60 / Tone.getTransport().bpm.getValueAtTime(time) / 4,
  });

  // 畫面
  const c = cur;
  const a = auto;
  let info =
    `<b>${LAYER_NAME[c.layer]}</b>　<b>${p.name}</b>　樂句第 <b>${c.phrase + 1}</b>／4 小節` +
    `（共第 ${bars} 小節）　${Tone.getTransport().bpm.getValueAtTime(time).toFixed(0)} bpm` +
    `　樹聲 <b>${TIMBRE_NAME[c.timbre]}</b>${c.timbre === 'none' ? '' : ` × ${c.trees} 株`}`;
  if (a) {
    const seg = AUTO_PLAN[a.seg] as (typeof AUTO_PLAN)[number];
    const next = AUTO_PLAN[(a.seg + 1) % AUTO_PLAN.length] as (typeof AUTO_PLAN)[number];
    info =
      `自動：現在 <b>${LAYER_NAME[seg.layer]}</b>（第 ${a.segBar + 1}／共 ${seg.bars} 小節）` +
      `　下一段 ${LAYER_NAME[next.layer]}<br />${info}`;
  }
  const changed =
    !first &&
    (c.layer !== prevLayer ||
      c.pat !== prevPat ||
      c.timbre !== prevTimbre ||
      (c.timbre !== 'none' && c.trees !== prevTrees));
  // 第三列：有樹聲時每格標出第一株在這格有音的（t1…t4 深淺），沒有樹聲時層 3 標固定怪聲
  const treeRow = Array.from({ length: N }, (_, i) => {
    if (c.layer === 0 || c.timbre === 'none') return 0;
    const at = (c.phrase % 2) * N + i;
    for (let k = 0; k < c.trees; k++)
      if (activeNotes(k, c.trees, dense).some((x) => x.at === at)) return k + 1;
    return 0;
  });
  Tone.getDraw().schedule(() => {
    if (first || changed) resetMeter();
    stateEl.innerHTML = info + pendingText();
    markButtons(a ? 'auto' : String(c.layer), c.pat, a ? c.layer : null);
    for (const b of timbreBtns) b.classList.toggle('on', b.dataset.t === c.timbre);
    descEl.textContent = `${LAYER_DESC[c.layer]} ${c.layer >= 2 ? p.desc : ''} ${TIMBRE_DESC[c.timbre]}`;
    const rows = [
      c.hits,
      Array.from({ length: N }, (_, i) => (c.layer >= 2 && (i === 4 || i === 12) ? 1 : 0)),
      Array.from({ length: N }, (_, i) =>
        c.layer === 3 && c.timbre === 'none' && MOTIF.some((n) => n.at === (c.phrase % 2) * N + i)
          ? 1
          : 0,
      ),
    ];
    cells.forEach((row, r) => {
      row.forEach((cell, i) => {
        const v = (rows[r] as number[])[i] as number;
        cell.classList.toggle('on', v > 0);
        cell.classList.toggle('weak', v > 0 && v < 0.9);
        const tk = r === 2 ? (treeRow[i] as number) : 0;
        for (let k = 1; k <= 4; k++) cell.classList.toggle(`t${k}`, tk === k);
      });
    });
  }, time);
}

/** 下一個小節線會不會換層（手動排隊、自動的段落交界都算） */
function layerChangeQueued(): boolean {
  if (pendingAuto) return cur.layer !== 0;
  if (pendingLayer !== null) return pendingLayer !== cur.layer;
  if (auto) {
    const seg = AUTO_PLAN[auto.seg] as (typeof AUTO_PLAN)[number];
    if (auto.segBar === seg.bars - 1) {
      const next = AUTO_PLAN[(auto.seg + 1) % AUTO_PLAN.length] as (typeof AUTO_PLAN)[number];
      return next.layer !== seg.layer;
    }
  }
  return false;
}

function playStep(g: Graph, time: number, s: number) {
  const c = cur;
  extras.onStep(time, s, {
    layer: c.layer,
    phrase: c.phrase,
    bar: bars,
    sixteenth: 60 / Tone.getTransport().bpm.getValueAtTime(time) / 4,
    queued: s === 12 && layerChangeQueued(),
  });
  if (c.layer === 0) return;
  const v = c.hits[s] as number;
  if (v > 0)
    lowHit(g, time, v, (PATS[c.pat] as Pattern).len * sv('len'), (PATS[c.pat] as Pattern).gainDb);
  if (c.layer >= 2 && (s === 4 || s === 12)) backbeat(g, time);
  const at = (c.phrase % 2) * N + s;
  if (c.timbre === 'none') {
    if (c.layer === 3) for (const n of MOTIF) if (n.at === at) voxNote(g, time, n);
  } else {
    // 樹聲在層 1–3 都響；層 3 不打 1/√n 的折
    const dense = c.layer === 3;
    for (let k = 0; k < c.trees; k++)
      for (const n of activeNotes(k, c.trees, dense))
        if (n.at === at) treeNote(g, time, c.timbre, k, n);
  }
}

function tick(time: number) {
  const g = G;
  if (!g) return;
  const s = step % N;
  if (s === 0) onBar(g, time);
  playStep(g, time, s);
  Tone.getDraw().schedule(() => {
    for (const row of cells)
      row.forEach((c, i) => {
        c.classList.toggle('now', i === s);
      });
  }, time);
  step++;
}

// ───────────── 按鈕 ─────────────

function markButtons(on: string | null, p: number | null, curLayer: Layer | null) {
  for (const b of layerBtns) {
    b.classList.toggle('on', b.dataset.l === on);
    b.classList.toggle('cur', curLayer !== null && b.dataset.l === String(curLayer));
  }
  for (const b of patBtns) b.classList.toggle('on', p !== null && b.dataset.p === String(p));
}

function pendingText(): string {
  const parts: string[] = [];
  if (pendingAuto) parts.push('自動');
  if (pendingLayer !== null) parts.push(LAYER_NAME[pendingLayer] as string);
  if (pendingPat !== null) parts.push((PATS[pendingPat] as Pattern).name);
  if (pendingTimbre !== null) parts.push(`樹聲 ${TIMBRE_NAME[pendingTimbre]}`);
  return parts.length ? `　→ 下一小節切到 <b>${parts.join('、')}</b>` : '';
}

async function ensureStarted() {
  if (!G) {
    loading = true;
    stateEl.textContent = '載入中…';
    await Tone.start();
    G = await buildGraph();
    extras.attach(G.bus, G.room);
    Tone.getTransport().timeSignature = 4;
    Tone.getTransport().scheduleRepeat(tick, '16n');
    const g = G;
    setInterval(() => {
      if (playing) meterTick(g);
    }, 100);
    loading = false;
    applySliders();
  }
  if (!playing) {
    step = 0;
    bars = 0;
    phrase = 0;
    auto = null;
    cur = emptyCur();
    Tone.getTransport().start('+0.1');
    playing = true;
  }
}

async function pressLayer(v: string) {
  if (loading) return;
  if (v === 'auto') {
    pendingAuto = true;
    pendingLayer = null;
  } else {
    pendingAuto = false;
    pendingLayer = Number(v) as Layer;
  }
  await ensureStarted();
  stateEl.innerHTML = (stateEl.innerHTML.split('　→')[0] ?? '') + pendingText();
}

async function pressTimbre(t: Timbre) {
  if (loading) return;
  pendingTimbre = t;
  if (!playing && !pendingAuto && pendingLayer === null) pendingLayer = 2;
  await ensureStarted();
  stateEl.innerHTML = (stateEl.innerHTML.split('　→')[0] ?? '') + pendingText();
}

async function pressPat(p: number) {
  if (loading) return;
  pendingPat = p;
  // 停著時按型：直接用層 2 開始
  if (!playing && !pendingAuto && pendingLayer === null) pendingLayer = 2;
  await ensureStarted();
  stateEl.innerHTML = (stateEl.innerHTML.split('　→')[0] ?? '') + pendingText();
}

function stop() {
  const g = G;
  if (!g || !playing) return;
  const t = Tone.now();
  Tone.getTransport().stop();
  Tone.getDraw().cancel();
  for (const e of [g.hEnv.gain, g.sEnv.gain]) rampAt(e, 0, t, 0.08);
  extras.stopAll();
  rampAt(g.droneGate.gain, 0, t, 0.3);
  g.sampler.releaseAll(t);
  playing = false;
  pendingAuto = false;
  pendingLayer = null;
  pendingPat = null;
  pendingTimbre = null;
  auto = null;
  layer = 0;
  markButtons(null, null, null);
  for (const row of cells) for (const c of row) c.classList.remove('now');
  stateEl.textContent = '停了。按任一顆重新開始。';
}

for (const b of layerBtns)
  b.addEventListener('click', () => void pressLayer(b.dataset.l as string));
for (const b of patBtns) b.addEventListener('click', () => void pressPat(Number(b.dataset.p)));
for (const b of timbreBtns)
  b.addEventListener('click', () => void pressTimbre(b.dataset.t as Timbre));
$<HTMLButtonElement>('#stop').addEventListener('click', stop);
$<HTMLButtonElement>('#m-reset').addEventListener('click', resetMeter);
for (const id of SLIDER_IDS) sliders[id].addEventListener('input', applySliders);

// ───────────── 特別聲音與錄音區 ─────────────

declare global {
  interface Window {
    __z?: { extras: Record<ExtraId, boolean>; recorded: boolean[]; timbre: Timbre };
  }
}

/** 樹聲「人」的音源：第 1、2 格裡優先用量得到音高的那格 */
let human: { buf: Tone.ToneAudioBuffer; pitch: Pitch | null; len: number } | null = null;
let humanKey = '';
const humanBtn = timbreBtns.find((b) => b.dataset.t === 'human');

function publishZ() {
  window.__z = { extras: extras.state(), recorded: rec.recorded(), timbre };
}

function onRecChange() {
  const a = rec.get(0);
  const b = rec.get(1);
  const pickSd = a?.pitch ? a : b?.pitch ? b : (a ?? b);
  const key = pickSd ? `${pickSd === a ? 0 : 1}:${pickSd.buffer.length}` : '';
  if (key !== humanKey) {
    humanKey = key;
    human = pickSd
      ? {
          buf: new Tone.ToneAudioBuffer(pickSd.buffer),
          pitch: pickSd.pitch,
          len: pickSd.buffer.duration,
        }
      : null;
  }
  if (humanBtn) humanBtn.hidden = !human;
  // 正在用「人」但錄音被清掉：下一小節換回無
  if (!human && (timbre === 'human' || pendingTimbre === 'human')) pendingTimbre = 'none';
  extras.refreshSources();
  resetMeter();
  publishZ();
}

const rec = initRecorder($<HTMLDivElement>('#rec'), () => onRecChange());
const extras = createExtras({
  rec,
  root: $<HTMLDivElement>('#extras'),
  pad: $<HTMLDivElement>('#pad'),
  onChange: () => {
    resetMeter();
    publishZ();
  },
});
onRecChange();

showOutputs();
if (new URLSearchParams(location.search).get('v') === 'auto') {
  markButtons('auto', null, null);
  descEl.textContent =
    '無聲 2 小節 → 層 1 四小節 → 層 2 八小節 → 層 3 十六小節 → 層 2 四小節 → 層 1 四小節 → 無聲，循環；每圈開頭抽一個型，整圈不換。';
  stateEl.innerHTML = '按下面「<b>自動</b>」開始。';
}
