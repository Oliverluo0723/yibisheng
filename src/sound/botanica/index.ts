// 唯一把 Tone.js 物件組起來的地方。04 只需要 createBotanicaEngine。
import * as Tone from 'tone';
import { mulberry32 } from '../../growth/rng';
import { Bus } from './audio/bus';
import { Clock } from './audio/clock';
import { Loader } from './audio/loader';
import { BotanicaEngine } from './engine';
import { Bass } from './layers/bass';
import { Bed } from './layers/bed';
import { Bloom } from './layers/bloom';
import { Drips } from './layers/drips';
import { Grains } from './layers/grains';
import { Pad } from './layers/pad';
import { Piano } from './layers/piano';
import type { SampleRole } from './manifest';
import type { BotanicaParams } from './params';

export { Loader } from './audio/loader';
export { BotanicaEngine } from './engine';
export { type BotanicaParams, freshBotanicaParams } from './params';

/** 先載最先要響的底，再依出聲的頻繁程度載其他 */
const LOAD_ORDER: readonly SampleRole[] = [
  'bed',
  'kalimba',
  'bell',
  'glitch',
  'strings',
  'ostr',
  'keys',
  'perc',
  'piano',
  'swell',
  'drip',
  'glitchfx',
  'rain',
  'clarinet',
];

export type BotanicaOpts = {
  /**
   * 素材：04 在明暗之間切換時每次都新建引擎，傳同一份進來就不用每次重載、重新解碼。
   * Loader 只存解碼好的 buffer，引擎 dispose 時不會動它。
   */
  loader?: Loader;
};

export function createBotanicaEngine(
  params: BotanicaParams,
  opts: BotanicaOpts = {},
): BotanicaEngine {
  const seed = Date.now();
  const layerRng = mulberry32(seed ^ 0x9e3779b9);
  let bus: Bus | null = null;
  let clock: Clock | null = null;
  const loader = opts.loader ?? new Loader();
  // Tone 的節點要等 AudioContext 起來才建（瀏覽器規定使用者互動後才能出聲），
  // 所以層用延遲建立的代理包起來：start() 之前呼叫都是 no-op。
  let layers: {
    bed: Bed;
    bloom: Bloom;
    grains: Grains;
    drips: Drips;
    piano: Piano;
    pad: Pad;
    bass: Bass;
    chop: Grains;
  } | null = null;
  const build = () => {
    bus = new Bus();
    clock = new Clock();
    layers = {
      piano: new Piano(bus, loader, clock, layerRng),
      pad: new Pad(bus, loader),
      bed: new Bed(bus, loader, layerRng),
      bloom: new Bloom(bus, loader),
      grains: new Grains(bus, loader),
      drips: new Drips(bus, loader, layerRng),
      bass: new Bass(bus),
      // 切碎：5 ms 的淡入淡出，切片才是「切」不是「鼓起來」
      chop: new Grains(bus, loader, 'chop', { overlap: 0.005, fadeOutSec: 0.005 }),
    };
  };
  return new BotanicaEngine(params, {
    seed,
    now: () => performance.now(),
    store: loader,
    // engine.start() 先 await output.start()（會 build）才註冊，所以 clock 已經在
    clock: { everySixteenth: (fn) => (clock ? clock.everySixteenth(fn) : () => {}) },
    bed: {
      start: () => layers?.bed.start(),
      setEnabled: (b) => layers?.bed.setEnabled(b),
      setVolume: (v) => layers?.bed.setVolume(v),
      dispose: () => layers?.bed.dispose(),
    },
    bloom: {
      bloom: (id, o) => layers?.bloom.bloom(id, o),
      setEnabled: (b) => layers?.bloom.setEnabled(b),
      setVolume: (v) => layers?.bloom.setVolume(v),
      dispose: () => layers?.bloom.dispose(),
    },
    grains: {
      grain: (id, o) => layers?.grains.grain(id, o),
      setLowpass: (hz) => layers?.grains.setLowpass(hz),
      setEnabled: (b) => layers?.grains.setEnabled(b),
      setVolume: (v) => layers?.grains.setVolume(v),
      dispose: () => layers?.grains.dispose(),
    },
    drips: {
      drip: (id) => layers?.drips.drip(id),
      glitch: (id, s, o) => layers?.drips.glitch(id, s, o),
      setEnabled: (b) => layers?.drips.setEnabled(b),
      setVolume: (v) => layers?.drips.setVolume(v),
      dispose: () => layers?.drips.dispose(),
    },
    piano: {
      start: (bpm) => layers?.piano.start(bpm),
      phrase: (n) => layers?.piano.phrase(n),
      setEnabled: (b) => layers?.piano.setEnabled(b),
      setVolume: (v) => layers?.piano.setVolume(v),
      dispose: () => layers?.piano.dispose(),
    },
    pad: {
      chord: (m, o) => layers?.pad.chord(m, o),
      setEnabled: (b) => layers?.pad.setEnabled(b),
      setVolume: (v) => layers?.pad.setVolume(v),
      dispose: () => layers?.pad.dispose(),
    },
    bass: {
      note: (m, o) => layers?.bass.note(m, o),
      stop: (r, at) => layers?.bass.stop(r, at),
      setEnabled: (b) => layers?.bass.setEnabled(b),
      setVolume: (v) => layers?.bass.setVolume(v),
      dispose: () => layers?.bass.dispose(),
    },
    chop: {
      grain: (id, o) => layers?.chop.grain(id, o),
      setLowpass: (hz) => layers?.chop.setLowpass(hz),
      setEnabled: (b) => layers?.chop.setEnabled(b),
      setVolume: (v) => layers?.chop.setVolume(v),
      dispose: () => layers?.chop.dispose(),
    },
    output: {
      start: async () => {
        await Tone.start();
        if (!bus) build();
        void loader.loadAll(LOAD_ORDER);
      },
      setVolume: (v) => bus?.setMasterVolume(v),
      cut: (at, d) => bus?.cut(at, d),
      setTone: (hz, r) => bus?.setTone(hz, r),
      // 引擎的 dispose 先收掉各層與拍子回呼；Transport 在這裡停下並歸 0，換上的下一個引擎從第 0 格開始
      dispose: () => {
        clock?.stop();
        clock = null;
        bus?.dispose();
        bus = null;
        layers = null;
      },
    },
  });
}
