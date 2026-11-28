import * as Tone from 'tone';
import { SOUND_BASE } from '../../botanica/manifest';
import type { TreeNoteOpts, TreeTimbre, TreeVoices } from '../types';
import { humanPlay, pickHuman } from '../voice/pick';
import type { VoiceSource } from '../voice/source';
import type { RitualBus } from './bus';
import { disposeOnEnd } from './oneShot';
import {
  BELL,
  nearestSlice,
  SLICE_FILES,
  type Slice,
  WOOD,
  YIN_FILE,
  YIN_OFFS,
  YIN_SRC_MIDI,
} from './slices';
import { toneBuffer } from './voiceBuf';

/**
 * 各音色整體的量與送房間的量（照試聽頁；實機回饋偏小聲，吟、木、暗鐘各 +3 dB 過）。
 * 吟的第二共振峰在 1.6–2.3 kHz，所以「明暗」預設放在 3 kHz（params 的 toneHz）。
 * 人：錄音正規化到峰值 −3 dB，比單簧管素材（RMS 約 −20…−27 dB）大聲得多，所以量給小。
 */
const TIMBRE: Record<TreeTimbre, { gain: number; send: number }> = {
  yin: { gain: 0.85, send: 0.12 },
  wood: { gain: 0.5, send: 0.12 },
  bell: { gain: 0.42, send: 0.5 },
  human: { gain: 0.3, send: 0.12 },
};

/** 吟的兩個共振峰（像母音），每株照 treeId % 4 用一組；第二個補 1–3 kHz */
const YIN_FORMANTS: readonly (readonly [number, number])[] = [
  [650, 1800],
  [520, 2300],
  [820, 1600],
  [600, 1950],
];
/** 第二共振峰：單簧管在 2 kHz 附近本來就弱，所以增益反而 > 1 */
const F2_GAIN = 2;
/** 吟起音從 glide 個半音外滑進來的時間 */
const GLIDE_SEC = 0.06;

/**
 * 音長。引擎給的 durSec 是 Botanica 的值（4 分 0.4、8 分 0.2、16 分 0.12 秒，照 120 bpm 調的）；
 * ritual 是 100／80 bpm，格子長 1.2–1.5 倍，所以先乘 DUR_MUL、上限 DUR_MAX 當基準：0.4／0.25／0.15，
 * 對得上試聽頁三種株的音長（0.4／0.3／0.15）。各音色再照試聽頁：
 * 吟＝min(基準, 0.25)、木＝基準、暗鐘＝基準 × 2 + 0.3（鐘的尾巴長）。
 */
const DUR_MUL = 1.25;
const DUR_MAX = 0.4;
const YIN_MAX = 0.25;
const BELL_MUL = 2;
const BELL_ADD = 0.3;
/** 人＝min(基準 + 0.05, 0.3)（試聽頁） */
const HUMAN_ADD = 0.05;
const HUMAN_MAX = 0.3;
/** 人的起點用第幾個音挑：黃金比例的小數部分，輪流散開在 0..1 */
const GOLDEN = 0.618033988749895;
/**
 * 引擎給的 gainDb 是 Botanica 的 −6／−8／−10（慢筆大、快筆小）。試聽頁的各音色量是在沒有這個值時調的，
 * 所以只取相對差：以 −8 為 0 dB（慢筆 +2、快筆 −2），整體響度維持試聽頁的。
 */
const GAIN_DB_REF = -8;

/** 切片表用到的檔：直接用檔名載（它們不是 manifest 的 id 分類，只要其中 12 個檔） */
export class SliceBank {
  private readonly bufs = new Map<string, Tone.ToneAudioBuffer>();
  private loading: Promise<void> | null = null;

  constructor(private readonly base = SOUND_BASE) {}

  /** 載好才給；沒載好（或載不到）是 undefined */
  get(file: string): Tone.ToneAudioBuffer | undefined {
    return this.bufs.get(file);
  }

  get loadedCount(): number {
    return this.bufs.size;
  }

  /** 重複呼叫是同一個 Promise；載不到的檔只警告，不丟例外 */
  load(): Promise<void> {
    this.loading ??= Promise.all(
      SLICE_FILES.map(async (file) => {
        try {
          this.bufs.set(file, await Tone.ToneAudioBuffer.fromUrl(this.base + file));
        } catch (err) {
          console.warn(`[聲音] 載不到 ${file}`, err);
        }
      }),
    ).then(() => {});
    return this.loading;
  }
}

type Lane = { in: Tone.Gain; lp: Tone.Filter; send: Tone.Gain };
type Formant = { f1: Tone.Filter; f2: Tone.Filter; f2Gain: Tone.Gain };

/**
 * 樹聲（spec §7，移植 z.ts 的 treeNote）：吟、木、暗鐘、人四種音色各一條「音色量 → 明暗低通（−12 dB/oct）」，
 * 再進 trees 那一路（並照音色送房間）。每個音一個 Panner。
 * 素材沒載好的音直接略過，不丟例外；人用人聲的第 1、2 格（voices），沒有就不出聲。
 */
export class Trees implements TreeVoices {
  private readonly lanes: Record<TreeTimbre, Lane>;
  /** 吟的共振峰：4 組常駐的平行帶通（每個音的 Panner 接進來） */
  private readonly formants: Formant[];
  /** 人的共振峰：同樣 4 組，接人那一條 */
  private readonly humanFormants: Formant[];
  /** 每個音加一：同樣近的切片、吟的起點用它輪流 */
  private count = 0;

  constructor(
    bus: RitualBus,
    private readonly bank: SliceBank,
    private readonly voices: VoiceSource | null = null,
  ) {
    const lane = (t: TreeTimbre): Lane => {
      const l = {
        in: new Tone.Gain(TIMBRE[t].gain),
        lp: new Tone.Filter({ frequency: 3000, type: 'lowpass', rolloff: -12 }),
        send: new Tone.Gain(TIMBRE[t].send),
      };
      l.in.chain(l.lp, bus.channel('trees'));
      l.lp.chain(l.send, bus.send('trees'));
      return l;
    };
    this.lanes = { yin: lane('yin'), wood: lane('wood'), bell: lane('bell'), human: lane('human') };
    const formants = (into: Tone.Gain): Formant[] =>
      YIN_FORMANTS.map(([a, b]) => {
        const f1 = new Tone.Filter({ frequency: a, type: 'bandpass', Q: 3 });
        const f2 = new Tone.Filter({ frequency: b, type: 'bandpass', Q: 4 });
        const f2Gain = new Tone.Gain(F2_GAIN);
        f1.connect(into);
        f2.chain(f2Gain, into);
        return { f1, f2, f2Gain };
      });
    this.formants = formants(this.lanes.yin.in);
    this.humanFormants = formants(this.lanes.human.in);
  }

  /** 載入切片表用到的檔 */
  load(): Promise<void> {
    return this.bank.load();
  }

  note(timbre: TreeTimbre, o: TreeNoteOpts): void {
    const turn = Math.abs(Math.trunc(o.treeId)) + this.count++;
    const base = Math.min(DUR_MAX, Math.max(0.02, o.durSec * DUR_MUL));
    const gain = Math.min(1, Math.max(0, o.vel)) * Tone.dbToGain(o.gainDb - GAIN_DB_REF);
    if (timbre === 'yin') this.yin(o, turn, Math.min(YIN_MAX, base), gain);
    else if (timbre === 'human') this.human(o, turn, Math.min(HUMAN_MAX, base + HUMAN_ADD), gain);
    else if (timbre === 'wood') {
      const sl = nearestSlice(WOOD, o.midi, turn);
      this.slice('wood', sl, o, 2 ** ((o.midi - sl.midi) / 12), base, gain);
    } else {
      // 暗鐘：素材是 C 大調的音，不變調，只降一個八度；音高靠挑片
      const sl = nearestSlice(BELL, o.midi, turn);
      this.slice('bell', sl, o, 0.5, base * BELL_MUL + BELL_ADD, gain);
    }
  }

  /** 吟：單簧管長 F3 切片變調 → 這株的兩個共振峰；起音從 glide 個半音外滑進來 */
  private yin(o: TreeNoteOpts, turn: number, dur: number, gain: number): void {
    const buf = this.bank.get(YIN_FILE);
    if (!buf) return;
    const t = o.at;
    const rate = 2 ** ((o.midi - YIN_SRC_MIDI) / 12);
    const src = new Tone.ToneBufferSource({
      url: buf,
      fadeIn: 0.012,
      fadeOut: 0.04,
      playbackRate: rate,
    });
    const pan = new Tone.Panner(clampPan(o.pan));
    const f = this.formants[Math.abs(Math.trunc(o.treeId)) % this.formants.length] as Formant;
    src.connect(pan);
    pan.connect(f.f1);
    pan.connect(f.f2);
    src.playbackRate.setValueAtTime(rate * 2 ** (o.glide / 12), t);
    src.playbackRate.exponentialRampToValueAtTime(rate, t + GLIDE_SEC);
    disposeOnEnd(src, pan);
    const off = YIN_OFFS[turn % YIN_OFFS.length] as number;
    src.start(t, off, dur, gain);
  }

  /**
   * 人（移植 z.ts 的 human）：第 1 格有音高用第 1 格，否則第 2 格；量得到音高就變調到樹的音、
   * 起音滑進來，量不到就不變調。都過這株的兩個共振峰（跟吟同一組母音）。
   */
  private human(o: TreeNoteOpts, turn: number, dur: number, gain: number): void {
    const v = pickHuman(this.voices?.get(0) ?? null, this.voices?.get(1) ?? null);
    if (!v) return;
    const t = o.at;
    const play = humanPlay(
      { pitch: v.pitch, len: v.buffer.duration },
      o.midi,
      dur,
      (turn * GOLDEN) % 1,
    );
    const src = new Tone.ToneBufferSource({
      url: toneBuffer(v.buffer),
      fadeIn: 0.012,
      fadeOut: 0.04,
      playbackRate: play.rate,
    });
    const pan = new Tone.Panner(clampPan(o.pan));
    const f = this.humanFormants[
      Math.abs(Math.trunc(o.treeId)) % this.humanFormants.length
    ] as Formant;
    src.connect(pan);
    pan.connect(f.f1);
    pan.connect(f.f2);
    if (play.glide) {
      src.playbackRate.setValueAtTime(play.rate * 2 ** (o.glide / 12), t);
      src.playbackRate.exponentialRampToValueAtTime(play.rate, t + GLIDE_SEC);
    }
    disposeOnEnd(src, pan);
    src.start(t, play.off, dur, gain);
  }

  /** 木、暗鐘：一片單音，3 ms 起、指數衰減 */
  private slice(
    lane: 'wood' | 'bell',
    sl: Slice,
    o: TreeNoteOpts,
    rate: number,
    dur: number,
    gain: number,
  ): void {
    const buf = this.bank.get(sl.file);
    if (!buf) return;
    const t = o.at;
    const src = new Tone.ToneBufferSource({
      url: buf,
      playbackRate: rate,
      fadeIn: 0.002,
      fadeOut: 0.02,
    });
    const e = new Tone.Gain(0);
    const pan = new Tone.Panner(clampPan(o.pan));
    src.chain(e, pan, this.lanes[lane].in);
    const peak = gain * Tone.dbToGain(sl.gainDb);
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(peak, t + 0.003);
    e.gain.setTargetAtTime(0, t + 0.003, dur / 4);
    disposeOnEnd(src, e, pan);
    src.start(t, sl.off, dur);
  }

  /** 樹聲整層的「明暗」低通 */
  setTone(hz: number): void {
    const f = Number.isFinite(hz) ? Math.min(20000, Math.max(200, hz)) : 3000;
    for (const l of Object.values(this.lanes)) l.lp.frequency.rampTo(f, 0.05);
  }

  dispose(): void {
    for (const f of [...this.formants, ...this.humanFormants]) {
      f.f1.dispose();
      f.f2.dispose();
      f.f2Gain.dispose();
    }
    for (const l of Object.values(this.lanes)) {
      l.in.dispose();
      l.lp.dispose();
      l.send.dispose();
    }
  }
}

const clampPan = (p: number) => (Number.isFinite(p) ? Math.min(1, Math.max(-1, p)) : 0);
