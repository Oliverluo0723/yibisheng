// 唯一把 ritual 的 Tone.js 物件組起來的地方。之後接進 04 只需要 createRitualEngine。
import * as Tone from 'tone';
import { Loader } from '../botanica/audio/loader';
import type { SampleRole } from '../botanica/manifest';
import { Bed } from './audio/bed';
import { RitualBus } from './audio/bus';
import { Clock } from './audio/clock';
import { Drone } from './audio/drone';
import { Extras } from './audio/extras';
import { Hits } from './audio/hits';
import { Top } from './audio/top';
import { SliceBank, Trees } from './audio/trees';
import { RitualEngine } from './engine';
import type { RitualParams } from './params';
import { VoiceBank, type VoiceSource } from './voice/source';

export { SliceBank } from './audio/trees';
export { RitualEngine } from './engine';
export { freshRitualParams, type RitualParams } from './params';
export { VoiceBank, type VoiceSlot, type VoiceSource } from './voice/source';

/** 先載風底（無聲時唯一的聲音），再載低鳴的弦樂。樹聲的切片另外由 SliceBank 直接用檔名載 */
const LOAD_ORDER: readonly SampleRole[] = ['bed', 'ostr'];

/**
 * 離線算圖（驗收頁）要整段都讓全域 context 是離線的那個：Tone.Offline 會在跑拍子之前就換回線上的，
 * 每個音新建的節點會建錯 context（見 experiments/sound-check/main.ts 的 renderOffline）。
 */
export type RitualOpts = {
  /** 素材：離線驗收頁傳進已經載好的那一份，算圖時就不用等網路 */
  loader?: Loader;
  /** 樹聲的切片：同上，離線時傳進已經 load() 完的那一份 */
  slices?: SliceBank;
  /**
   * 人聲的五格（樹聲「人」、人聲點綴用）。沒給＝新建一個 VoiceBank：試聽頁錄過的優先、沒有用預設 CC0 素材，
   * 在 output.start() 時開始載、不等（載好之前那兩個聲音安靜略過）；離線算圖時不自己載。
   * null＝不要人聲。離線驗收頁要用就傳進已經 load() 完的那一份。
   */
  voices?: VoiceSource | null;
  /** 毫秒（預設 performance.now()）：熱度、枯聲的間隔、喉音的逾時 */
  now?: () => number;
  seed?: number;
};

type Graph = {
  bus: RitualBus;
  clock: Clock;
  hits: Hits;
  top: Top;
  drone: Drone;
  bed: Bed;
  trees: Trees;
  extras: Extras;
};

export function createRitualEngine(params: RitualParams, opts: RitualOpts = {}): RitualEngine {
  const loader = opts.loader ?? new Loader();
  const slices = opts.slices ?? new SliceBank();
  const voices = opts.voices === undefined ? new VoiceBank() : opts.voices;
  // Tone 的節點要等 AudioContext 起來才建（瀏覽器規定使用者互動後才能出聲），
  // 所以聲部用延遲建立的代理包起來：output.start() 之前的呼叫都是 no-op。
  let g: Graph | null = null;
  const build = (): Graph => {
    const bus = new RitualBus();
    return {
      bus,
      clock: new Clock(),
      hits: new Hits(bus),
      top: new Top(bus),
      drone: new Drone(bus, loader),
      bed: new Bed(bus, loader),
      trees: new Trees(bus, slices, voices),
      extras: new Extras(bus, voices),
    };
  };
  return new RitualEngine(params, {
    seed: opts.seed,
    now: opts.now ?? (() => performance.now()),
    hits: {
      low: (at, vel, lenMul, semi) => g?.hits.low(at, vel, lenMul, semi),
      backbeat: (at) => g?.hits.backbeat(at),
    },
    top: {
      click: (at, vel) => g?.top.click(at, vel),
      clap: (at, vel) => g?.top.clap(at, vel),
      metal: (at, vel) => g?.top.metal(at, vel),
      hat: (at, vel) => g?.top.hat(at, vel),
    },
    drone: {
      setOn: (on, at) => g?.drone.setOn(on, at),
      bar: (at) => g?.drone.bar(at),
      setRoot: (semi, at, glideSec) => g?.drone.setRoot(semi, at, glideSec),
      muffle: (on, at) => g?.drone.muffle(on, at),
    },
    bed: { start: () => g?.bed.start() },
    trees: {
      note: (timbre, o) => g?.trees.note(timbre, o),
      setTone: (hz) => g?.trees.setTone(hz),
    },
    extras: {
      gong: (at) => g?.extras.gong(at),
      harp: (at, i) => g?.extras.harp(at, i),
      inhale: (at, beatSec) => g?.extras.inhale(at, beatSec),
      crack: (at) => g?.extras.crack(at),
      breath: (at, phase, barSec) => g?.extras.breath(at, phase, barSec),
      throat: (open) => g?.extras.throat(open),
      sprinkle: (at, i, semi) => g?.extras.sprinkle(at, i, semi),
    },
    // engine.start() 先 await output.start()（會 build）才 start 與註冊，所以 clock 已經在
    clock: {
      get running() {
        return g?.clock.running ?? false;
      },
      now: () => g?.clock.now() ?? Tone.getContext().currentTime,
      start: (bpm) => g?.clock.start(bpm),
      setBpm: (bpm, at) => g?.clock.setBpm(bpm, at),
      restart: () => g?.clock.restart(),
      everySixteenth: (fn) => (g ? g.clock.everySixteenth(fn) : () => {}),
    },
    output: {
      start: async () => {
        // 離線算圖（驗收頁）的 context 不能也不用 resume
        if (!Tone.getContext().isOffline) await Tone.start();
        if (g) return;
        const graph = build();
        g = graph;
        await graph.bus.ready();
        // 不等：合成的聲部（重擊、反拍、鋸齒低鳴、特別聲音）立刻能響，用到素材的載好之前安靜略過
        void loader.loadAll(LOAD_ORDER);
        void graph.trees.load();
        // 人聲：離線算圖不自己載（要用就傳進載好的），免得算圖途中才載好、結果不固定
        if (voices && !Tone.getContext().isOffline) void voices.load();
      },
      setVolume: (v) => g?.bus.setVolume(v),
      setLowpass: (hz) => g?.bus.setLowpass(hz),
      setShow: (gainDb, bright, at, rampSec) => g?.bus.setShow(gainDb, bright, at, rampSec),
      setLevel: (name, v) => g?.bus.setLevel(name, v),
      cut: (at, until) => g?.bus.cut(at, until),
      // 引擎的 dispose 只取消自己的拍子回呼；Transport 在這裡停下並重設，下一個引擎從第 0 格開始
      dispose: () => {
        const graph = g;
        if (!graph) return;
        g = null;
        graph.clock.stop();
        graph.extras.dispose();
        graph.trees.dispose();
        graph.hits.dispose();
        graph.top.dispose();
        graph.drone.dispose();
        graph.bed.dispose();
        graph.bus.dispose();
      },
    },
  });
}
