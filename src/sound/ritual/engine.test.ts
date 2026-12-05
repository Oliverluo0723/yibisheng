import { expect, test } from 'vitest';
import type { GrowthEvent } from '../../growth/types';
import type { Gesture } from '../../strokes/gesture';
import { makeTreeVoice } from '../botanica/treeVoice';
import type { WitherEvent } from '../engine';
import { HARP_STEPS, type RitualDeps, RitualEngine, SPRINKLE_SEMI } from './engine';
import { freshRitualParams, type RitualParams } from './params';
import { PENTA } from './scale';
import type { MixName, TreeNoteOpts, TreeTimbre } from './types';

/** 每個呼叫記下它落在第幾小節（從 0 數）的第幾格 */
type At = { bar: number; s: number };
type Low = At & { at: number; vel: number; lenMul: number; semi: number };
type Note = At & { timbre: TreeTimbre } & TreeNoteOpts;

const fake = (seed = 7) => {
  const calls: string[] = [];
  const lows: Low[] = [];
  const backbeats: (At & { at: number })[] = [];
  const notes: Note[] = [];
  const gongs: At[] = [];
  const harps: (At & { index: number })[] = [];
  const inhales: (At & { beatSec: number })[] = [];
  const sprinkles: (At & { index: number; semi: number })[] = [];
  const breaths: (0 | 1 | 'off')[] = [];
  const barSecs: number[] = [];
  const throats: (number | null)[] = [];
  const cracks: number[] = [];
  const droneOn: boolean[] = [];
  const droneBars: number[] = [];
  const roots: (At & { semi: number; at: number; glideSec: number })[] = [];
  const muffles: (At & { on: boolean })[] = [];
  const showOut: (At & { gainDb: number; bright: number; at: number; rampSec: number })[] = [];
  const starts: number[] = [];
  const bpms: [number, number][] = [];
  const levels = new Map<MixName, number>();
  const lowpass: number[] = [];
  const volumes: number[] = [];
  const tones: number[] = [];
  let bpm = 0;
  let time = 0;
  let ms = 0;
  let barNo = 0;
  /** 下一格是這一小節的第幾格（runSteps 可以停在小節中間） */
  let stepNo = 0;
  /** 拍子回呼比聲音早多久（秒）：真的 Transport 會提早排（lookAhead） */
  let lag = 0;
  let cur: At = { bar: -1, s: -1 };
  let tick: ((time: number, s: number, bar: number) => void) | null = null;
  const deps: RitualDeps = {
    hits: {
      low: (at, vel, lenMul, semi) => lows.push({ ...cur, at, vel, lenMul, semi }),
      backbeat: (at) => backbeats.push({ ...cur, at }),
    },
    drone: {
      setOn: (on) => droneOn.push(on),
      bar: () => droneBars.push(cur.bar),
      setRoot: (semi, at, glideSec) => roots.push({ ...cur, semi, at, glideSec }),
      muffle: (on) => muffles.push({ ...cur, on }),
    },
    bed: { start: () => calls.push('bed.start') },
    trees: {
      note: (timbre, o) => notes.push({ ...cur, timbre, ...o }),
      setTone: (hz) => tones.push(hz),
    },
    extras: {
      gong: () => gongs.push({ ...cur }),
      harp: (_at, index) => harps.push({ ...cur, index }),
      inhale: (_at, beatSec) => inhales.push({ ...cur, beatSec }),
      crack: () => cracks.push(ms),
      breath: (_at, phase, barSec) => {
        breaths.push(phase);
        barSecs.push(barSec);
      },
      throat: (open) => throats.push(open),
      sprinkle: (_at, index, semi) => sprinkles.push({ ...cur, index, semi }),
    },
    clock: {
      get running() {
        return bpm > 0;
      },
      // 回呼給的 time 是下一格的時間；聽得到的「現在」比它早 lag 秒
      now: () => time - lag,
      start: (b) => {
        starts.push(b);
        bpm = b;
      },
      setBpm: (b, at) => {
        bpms.push([b, at]);
        bpm = b;
      },
      everySixteenth: (fn) => {
        tick = fn;
        return () => {
          tick = null;
        };
      },
    },
    output: {
      start: async () => {
        calls.push('output.start');
      },
      setVolume: (v) => volumes.push(v),
      setLowpass: (hz) => lowpass.push(hz),
      setShow: (gainDb, bright, at, rampSec) =>
        showOut.push({ ...cur, gainDb, bright, at, rampSec }),
      setLevel: (name, v) => levels.set(name, v),
      dispose: () => calls.push('output.dispose'),
    },
    now: () => ms,
    seed,
  };
  /** 逐格呼叫拍子回呼 n 格；時間照當下的 bpm 累加（換速度從下一格起算） */
  const runSteps = (n: number) => {
    for (let k = 0; k < n; k++) {
      cur = { bar: barNo, s: stepNo };
      tick?.(time, stepNo, barNo);
      const step = 60 / (bpm || 100) / 4;
      time += step;
      ms += step * 1000;
      stepNo++;
      if (stepNo === 16) {
        stepNo = 0;
        barNo++;
      }
    }
    cur = { bar: -1, s: -1 };
  };
  /** 逐格呼叫拍子回呼 n 小節 */
  const runBars = (n: number) => runSteps(16 * n);
  return {
    calls,
    lows,
    backbeats,
    notes,
    gongs,
    harps,
    inhales,
    sprinkles,
    breaths,
    barSecs,
    throats,
    cracks,
    droneOn,
    droneBars,
    roots,
    muffles,
    showOut,
    starts,
    bpms,
    levels,
    lowpass,
    volumes,
    tones,
    deps,
    runBars,
    runSteps,
    advance: (dms: number) => {
      ms += dms;
    },
    setLag: (sec: number) => {
      lag = sec;
    },
    get subscribed() {
      return tick !== null;
    },
  };
};

const gesture = (energy = 0.2): Gesture => ({ durationMs: 1000, energy, pauses: 0, evenness: 1 });
const info = (id: number, energy?: number) => ({ id, gesture: gesture(energy) });
const branch = (progress?: number): GrowthEvent => ({
  kind: 'branch',
  x: 0.5,
  y: 0.5,
  depth: 1,
  age: 0,
  progress,
});
const wither = (kind: WitherEvent['kind']): WitherEvent => ({ kind, x: 0.5, y: 0.5, depth: 1 });
const params = (edit: (p: RitualParams) => void = () => {}) => {
  const p = freshRitualParams();
  // 這一份測試大多在測原本的進場（等小節線、先走序）；新的進場另外測（檔尾）
  p.show.direct = false;
  p.show.stopBeat = false;
  edit(p);
  return p;
};
/** 演出關掉＝原本的行為（層跟熱度、型不變、無聲時樹照樣響）：測原本行為的測試用 */
const oldMode = () =>
  params((p) => {
    p.show.enabled = false;
  });
const perBar = <T extends At>(xs: T[], bars: number) =>
  [...Array(bars).keys()].map((b) => xs.filter((x) => x.bar === b).length);

const started = async (p = params(), seed?: number) => {
  const f = fake(seed);
  const e = new RitualEngine(p, f.deps);
  await e.start();
  return { f, e, p };
};

test('start 只做一次', async () => {
  const f = fake();
  const e = new RitualEngine(params(), f.deps);
  await Promise.all([e.start(), e.start()]);
  await e.start();
  expect(f.calls.filter((c) => c === 'bed.start')).toHaveLength(1);
  expect(f.calls.filter((c) => c === 'output.start')).toHaveLength(1);
  expect(f.starts).toEqual([100]);
  expect(f.subscribed).toBe(true);
});

test('沒畫之前什麼都不響', async () => {
  const { f, e } = await started();
  f.runBars(4);
  expect(f.lows).toEqual([]);
  expect(f.backbeats).toEqual([]);
  expect(f.notes).toEqual([]);
  expect(f.droneOn).toEqual([]);
  expect(e.layer).toBe(0);
});

test('第一筆之後進層 1：低鳴打開、每小節第一拍一下重音', async () => {
  const { f, e } = await started();
  e.setHeat(0.1);
  e.onPlantStart(1);
  f.runBars(2);
  expect(e.layer).toBe(1);
  expect(f.droneOn).toEqual([true]);
  expect(f.droneBars).toEqual([0, 1]);
  expect(f.lows.map((h) => [h.bar, h.s, h.vel])).toEqual([
    [0, 0, 1],
    [1, 0, 1],
  ]);
  expect(f.backbeats).toEqual([]);
});

test('熱度夠就一句一層：層 2 有反拍在第 4、12 格', async () => {
  const { f, e } = await started(oldMode());
  e.setHeat(0.9);
  e.onPlantStart(1);
  f.runBars(6);
  expect(e.layer).toBe(2);
  expect(perBar(f.backbeats, 6)).toEqual([0, 0, 0, 0, 2, 2]);
  expect(f.backbeats.map((b) => b.s)).toEqual([4, 12, 4, 12]);
  // 時間就是拍子回呼給的那一格的 time
  const t0 = f.lows.find((h) => h.bar === 4 && h.s === 0)?.at as number;
  const sixteenth = 60 / e.bpm / 4;
  expect(f.backbeats[0]?.at).toBeCloseTo(t0 + 4 * sixteenth, 9);
  expect(f.backbeats[1]?.at).toBeCloseTo(t0 + 12 * sixteenth, 9);
});

test('滾的層 2 一小節 10 下', async () => {
  const { f } = await started(
    params((p) => {
      p.forceLayer = 2;
      p.pattern = 'roll';
    }),
  );
  f.runBars(3);
  expect(perBar(f.lows, 3)).toEqual([10, 10, 10]);
  expect(f.lows.filter((h) => h.bar === 0).map((h) => h.s)).toEqual([
    0, 2, 3, 5, 6, 8, 10, 11, 13, 14,
  ]);
});

test('第 4 小節是 13 下', async () => {
  const { f } = await started(
    params((p) => {
      p.forceLayer = 2;
      p.pattern = 'roll';
    }),
  );
  f.runBars(8);
  expect(perBar(f.lows, 8)).toEqual([10, 10, 10, 13, 10, 10, 10, 13]);
});

test('型的長度倍率乘上面板的重擊長度', async () => {
  const { f } = await started(
    params((p) => {
      p.pattern = 'sink';
      p.hitLength = 0.5;
      p.forceLayer = 2;
    }),
  );
  f.runBars(2);
  expect(f.lows.length).toBeGreaterThan(0);
  for (const h of f.lows) expect(h.lenMul).toBeCloseTo(0.9, 9);
});

test('抽到沉就把速度設成 80', async () => {
  let sinkSeen = false;
  let rollSeen = false;
  for (let seed = 1; seed <= 20; seed++) {
    const { f, e } = await started(params(), seed);
    e.onPlantStart(1);
    f.runBars(2);
    if (e.pattern === 'sink') {
      sinkSeen = true;
      expect(e.bpm).toBe(80);
      expect(f.bpms).toEqual([[80, 0]]);
    } else {
      rollSeen = true;
      expect(e.bpm).toBe(100);
      expect(f.bpms).toEqual([]);
    }
  }
  expect([sinkSeen, rollSeen]).toEqual([true, true]);
});

test('往上換到層 2、層 3 時敲暗鑼，往下不敲', async () => {
  const { f, e } = await started(oldMode());
  e.setHeat(0.9);
  e.onPlantStart(1);
  f.runBars(12);
  expect(e.layer).toBe(3);
  expect(f.gongs).toEqual([
    { bar: 4, s: 0 },
    { bar: 8, s: 0 },
  ]);
  e.setHeat(0);
  f.runBars(16);
  expect(e.layer).toBe(0);
  expect(f.gongs).toHaveLength(2);
});

test('要換層的那一小節第 12 格吸入', async () => {
  const { f, e } = await started(
    params((p) => {
      p.show.enabled = false;
      p.extras.inhale.enabled = true;
    }),
  );
  e.setHeat(0.9);
  e.onPlantStart(1);
  f.runBars(13);
  expect(e.layer).toBe(3);
  // 換層兩次（1 → 2、2 → 3）；無聲 → 層 1 不算
  expect(f.inhales.map((x) => [x.bar, x.s])).toEqual([
    [3, 12],
    [7, 12],
  ]);
  expect(f.inhales[0]?.beatSec).toBeCloseTo(60 / e.bpm, 9);
});

test('吸入預設關著', async () => {
  const { f, e } = await started();
  e.setHeat(0.9);
  e.onPlantStart(1);
  f.runBars(8);
  expect(f.inhales).toEqual([]);
});

test('關掉的聲部不呼叫', async () => {
  const { f, e, p } = await started(oldMode());
  p.backbeat.enabled = false;
  p.extras.gong.enabled = false;
  e.applyParams();
  e.setHeat(0.9);
  e.onPlantStart(1);
  f.runBars(12);
  expect(e.layer).toBe(3);
  expect(f.backbeats).toEqual([]);
  expect(f.gongs).toEqual([]);
  // body、sub、harm 的開關只管音量，不影響呼叫
  p.body.enabled = false;
  e.applyParams();
  const before = f.lows.length;
  f.runBars(1);
  expect(f.lows.length).toBeGreaterThan(before);
  expect(f.levels.get('body')).toBe(0);
});

test('applyParams 把每一路的音量推到 output', async () => {
  const { f, e, p } = await started();
  p.body.volume = 0.4;
  p.sub.enabled = false;
  p.trees.toneHz = 2000;
  e.applyParams();
  expect(f.levels.get('body')).toBe(0.4);
  expect(f.levels.get('sub')).toBe(0);
  expect(f.lowpass.at(-1)).toBe(3500);
  expect(f.tones.at(-1)).toBe(2000);
  // 十四路都推到；預設關著的特別聲音是 0
  expect(f.levels.size).toBe(15);
  expect(f.levels.get('gong')).toBe(1);
  expect(f.levels.get('harp')).toBe(0);
  expect(f.levels.get('sprinkle')).toBe(0);
});

test('樹聲：種下一株，它的格子上有音，音在五聲裡', async () => {
  const { f, e } = await started();
  e.onPlantStart(7, '草', info(1));
  f.runBars(2);
  expect(f.notes.length).toBeGreaterThanOrEqual(2);
  for (const n of f.notes) {
    expect(n.timbre).toBe('yin');
    expect(PENTA).toContain(n.midi % 12);
    expect(n.treeId).toBe(1);
    // 聲像收窄一半；長度與音量照這株的個性
    const v = makeTreeVoice(7, gesture());
    expect(n.pan).toBeCloseTo(v.pan * 0.5, 9);
    expect([n.durSec, n.gainDb]).toEqual([v.lengthSec, v.gainDb]);
  }
  // 每株固定的兩小節動機：同一格隔兩小節同一個音
  const { f: g, e: e2 } = await started();
  e2.onPlantStart(7, '草', info(1));
  g.runBars(4);
  const at = (bar: number) =>
    g.notes.filter((n) => n.bar === bar).map((n) => [n.s, n.midi, n.glide, n.vel]);
  expect(at(2)).toEqual(at(0));
});

test('面板換音色就用新的音色', async () => {
  const { f, e, p } = await started();
  e.onPlantStart(7, '草', info(1));
  p.trees.timbre = 'bell';
  f.runBars(1);
  expect(f.notes.every((n) => n.timbre === 'bell')).toBe(true);
});

test('所有植物種類都有聲部', async () => {
  const { f, e } = await started();
  e.onPlantStart(7, '曼珠沙華', info(1));
  f.runBars(2);
  expect(f.notes.length).toBeGreaterThan(0);
});

test('無聲時活著的樹照樣響', async () => {
  const { f, e } = await started(oldMode());
  e.setHeat(0.1);
  e.onPlantStart(7, '押花樹', info(1));
  f.runBars(2);
  expect(e.layer).toBe(1);
  e.setHeat(0);
  f.runBars(3);
  expect(e.layer).toBe(0);
  expect(f.droneOn).toEqual([true, false]);
  const lows = f.lows.length;
  const notes = f.notes.length;
  f.runBars(2);
  expect(f.notes.length).toBeGreaterThan(notes);
  expect(f.lows.length).toBe(lows);
});

test('onPlantRemove 之後那株不再響', async () => {
  const { f, e } = await started();
  e.onPlantStart(7, '押花樹', info(1));
  f.runBars(1);
  expect(f.notes.length).toBeGreaterThan(0);
  e.onPlantRemove(1);
  const n = f.notes.length;
  f.runBars(2);
  expect(f.notes.length).toBe(n);
  // 拿掉之後的生長、枯的事件不會讓它復活或丟錯
  e.onGrowth(branch(1), '押花樹', 1);
  e.onPlantWither(1, 1);
  f.runBars(1);
  expect(f.notes.length).toBe(n);
});

test('全部拿掉、熱度退了回到無聲', async () => {
  const { f, e } = await started(oldMode());
  e.setHeat(0.9);
  e.onPlantStart(7, '押花樹', info(1));
  e.onPlantStart(8, '押花樹', info(2));
  f.runBars(8);
  expect(e.layer).toBe(2);
  e.onPlantRemove(1);
  e.onPlantRemove(2);
  e.setHeat(0);
  f.runBars(16);
  expect(e.layer).toBe(0);
  const lows = f.lows.length;
  const notes = f.notes.length;
  f.runBars(2);
  expect([f.lows.length, f.notes.length]).toEqual([lows, notes]);
});

test('枯到 1 的樹不再響；枯聲開著時響一次 crack', async () => {
  const { f, e } = await started(
    params((p) => {
      p.extras.crack.enabled = true;
    }),
  );
  e.onPlantStart(7, '押花樹', info(1));
  e.onGrowth(branch(1), '押花樹', 1);
  e.onPlantWither(1, 0.5);
  expect(f.cracks).toEqual([]);
  e.onPlantWither(1, 1);
  expect(f.cracks).toHaveLength(1);
  e.onPlantWither(1, 1);
  expect(f.cracks).toHaveLength(1);
  f.runBars(2);
  expect(f.notes).toEqual([]);
});

test('枯聲關著時枯完不響', async () => {
  const { f, e } = await started();
  e.onPlantStart(7, '押花樹', info(1));
  e.onPlantWither(1, 1);
  e.onWither(wither('branch'), '押花樹', 1);
  expect(f.cracks).toEqual([]);
});

test('枝斷的 crack 至少隔 1.5 秒', async () => {
  const { f, e } = await started(
    params((p) => {
      p.extras.crack.enabled = true;
    }),
  );
  for (let i = 0; i < 3; i++) {
    e.onWither(wither('branch'));
    f.advance(500);
  }
  expect(f.cracks).toHaveLength(1);
  f.advance(1000);
  e.onWither(wither('leaf'));
  expect(f.cracks).toHaveLength(1);
  e.onWither(wither('branch'));
  expect(f.cracks).toHaveLength(2);
});

test('二十株時同一格最多四個音', async () => {
  const { f, e } = await started(
    params((p) => {
      p.forceLayer = 3;
    }),
  );
  e.setHeat(0.9);
  for (let id = 1; id <= 20; id++) {
    e.onPlantStart(id * 31, '押花樹', info(id, 0.05 + (id % 3) * 0.15));
    e.onGrowth(branch(1), '押花樹', id);
    f.advance(10);
  }
  f.runBars(4);
  const byAt = new Map<number, number>();
  for (const n of f.notes) byAt.set(n.at, (byAt.get(n.at) ?? 0) + 1);
  expect(Math.max(...byAt.values())).toBeLessThanOrEqual(4);
  expect(Math.max(...byAt.values())).toBeGreaterThan(1);
});

test('層 3 樹聲不打留白的折', async () => {
  const count = async (layer: 2 | 3) => {
    const { f, e } = await started(
      params((p) => {
        p.forceLayer = layer;
      }),
    );
    e.setHeat(0.9);
    // 四株、每株出生亮兩格：同時四株都在，層 3 每小節一定 8 個音
    for (let id = 1; id <= 4; id++) e.onPlantStart(id * 13, '押花樹', info(id));
    f.runBars(4);
    return f.notes.length;
  };
  expect(await count(3)).toBe(4 * 2 * 4);
  expect(await count(2)).toBeLessThan(4 * 2 * 4);
});

test('口簧只在層 3', async () => {
  const { f, e, p } = await started(
    params((p) => {
      p.extras.harp.enabled = true;
      p.forceLayer = 2;
    }),
  );
  f.runBars(2);
  expect(f.harps).toEqual([]);
  p.forceLayer = 3;
  e.applyParams();
  f.runBars(2);
  expect(f.harps.map((h) => h.index)).toEqual([...HARP_STEPS.keys()]);
  expect(f.harps.map((h) => (h.bar & 1) * 16 + h.s)).toEqual([...HARP_STEPS]);
  // 都不在拍點上
  expect(f.harps.every((h) => h.s % 4 !== 0)).toBe(true);
});

test('人聲點綴只在層 2 以上', async () => {
  const { f, e, p } = await started(
    params((p) => {
      p.extras.sprinkle.enabled = true;
      p.forceLayer = 1;
    }),
  );
  f.runBars(2);
  expect(f.sprinkles).toEqual([]);
  p.forceLayer = 2;
  e.applyParams();
  f.runBars(2);
  expect(f.sprinkles.map((x) => (x.bar & 1) * 16 + x.s)).toEqual([6, 22]);
  p.forceLayer = 3;
  e.applyParams();
  f.runBars(2);
  expect(f.sprinkles.slice(2).map((x) => (x.bar & 1) * 16 + x.s)).toEqual([2, 6, 14, 22, 26]);
  // 同一格不管層 2、層 3 都是同一片、同一個變調；四小節裡前兩小節與後兩小節用不同的片
  const at = (x: (typeof f.sprinkles)[number]) => (x.bar & 1) * 16 + x.s;
  for (const x of f.sprinkles) expect(x.semi).toBe(SPRINKLE_SEMI[at(x)]);
  expect(f.sprinkles.map((x) => x.index)).toEqual([6, 8, 0, 1, 2, 3, 4]);
  f.runBars(2);
  expect(f.sprinkles.slice(7).map((x) => x.index)).toEqual([5, 6, 7, 8, 9]);
});

test('喉音：penMove 張開、penUp 收掉、250 ms 沒動自己收', async () => {
  const { f, e, p } = await started();
  e.penMove(0.5);
  e.penMove(3);
  e.penMove(Number.NaN);
  e.penUp();
  expect(f.throats).toEqual([0.5, 1, 0, null]);
  e.penUp();
  expect(f.throats).toHaveLength(4);
  e.penMove(0.3);
  f.runBars(1); // 一小節 2.4 秒，早就超過 250 ms
  expect(f.throats.slice(4)).toEqual([0.3, null]);
  p.extras.throat.enabled = false;
  e.applyParams();
  e.penMove(0.5);
  expect(f.throats.slice(6)).toEqual([]);
});

test('喉音開著時關掉開關就收掉', async () => {
  const { f, e, p } = await started();
  e.penMove(0.5);
  p.extras.throat.enabled = false;
  e.applyParams();
  expect(f.throats).toEqual([0.5, null]);
});

test('呼吸：層 1 以上每小節一次，奇偶小節輪流 0、1；回到無聲時 off', async () => {
  const { f, e } = await started(
    params((p) => {
      p.show.enabled = false;
      p.pattern = 'roll';
    }),
  );
  f.runBars(2);
  expect(f.breaths).toEqual([]);
  e.setHeat(0.1);
  e.onPlantStart(1);
  f.runBars(2);
  e.setHeat(0);
  f.runBars(3);
  expect(e.layer).toBe(0);
  expect(f.breaths).toEqual([0, 1, 0, 1, 'off']);
  expect(f.barSecs[0]).toBeCloseTo(2.4, 9);
  f.runBars(2);
  expect(f.breaths).toHaveLength(5);
});

test('靜音與音量', async () => {
  const { f, e } = await started();
  e.setVolume(0.5);
  expect(f.volumes.at(-1)).toBe(0.5);
  e.setMuted(true);
  expect(f.volumes.at(-1)).toBe(0);
  e.setVolume(0.3);
  expect(f.volumes.at(-1)).toBe(0);
  e.setMuted(false);
  expect(f.volumes.at(-1)).toBe(0.3);
});

test('熱度沒給就用自己的', () => {
  const f = fake();
  const e = new RitualEngine(params(), f.deps);
  expect(e.heat()).toBe(0);
  for (let i = 0; i < 6; i++) e.onPlantStart(i);
  expect(e.heat()).toBeGreaterThan(0.5);
  e.setHeat(0.1);
  expect(e.heat()).toBe(0.1);
  e.setHeat(null);
  expect(e.heat()).toBeGreaterThan(0.5);
});

test('熱度是 NaN、負數或大於 1 不丟錯，照樣升降', async () => {
  const { f, e } = await started(oldMode());
  e.setHeat(Number.NaN);
  expect(e.heat()).toBe(0);
  e.setHeat(7);
  expect(e.heat()).toBe(1);
  e.onPlantStart(1);
  f.runBars(9);
  expect(e.layer).toBe(3);
  e.setHeat(-3);
  f.runBars(12);
  expect(e.layer).toBe(0);
});

test('dispose 取消拍子、收掉喉音、關掉輸出', async () => {
  const { f, e } = await started();
  e.penMove(0.4);
  e.dispose();
  expect(f.subscribed).toBe(false);
  expect(f.throats.at(-1)).toBe(null);
  expect(f.calls).toContain('output.dispose');
});

test('fade：下一個小節線退到無聲，只剩風底；樹照樣響，型不重抽', async () => {
  const { f, e } = await started(oldMode());
  e.setHeat(0.9);
  e.onPlantStart(7, '押花樹', info(1));
  f.runBars(12);
  expect(e.layer).toBe(3);
  const pattern = e.pattern;
  f.runSteps(5);
  e.fade();
  f.runSteps(11);
  // 這一小節照常響完
  expect(f.lows.filter((h) => h.bar === 12).length).toBeGreaterThan(0);
  const lows = f.lows.length;
  const backbeats = f.backbeats.length;
  const notes = f.notes.length;
  f.runBars(4);
  expect(e.layer).toBe(0);
  expect(e.pattern).toBe(pattern);
  expect([f.lows.length, f.backbeats.length]).toEqual([lows, backbeats]);
  expect(f.droneOn).toEqual([true, false]);
  expect(f.breaths.at(-1)).toBe('off');
  expect(f.notes.length).toBeGreaterThan(notes);
  // 熱度還是 0.9 也不會自己出來；下一筆才從無聲進層 1
  e.onPlantStart(8, '押花樹', info(2));
  f.runBars(1);
  expect(e.layer).toBe(1);
  expect(f.droneOn).toEqual([true, false, true]);
});

test('adoptPlant：安靜登記，不算一筆、不推熱度', async () => {
  const { f, e } = await started(oldMode());
  e.adoptPlant(1, 7, gesture(), 1, 0);
  e.adoptPlant(2, 8, gesture(0.5), 0.4, 0);
  expect(e.heat()).toBe(0);
  f.runBars(4);
  expect(e.layer).toBe(0);
  expect(f.lows).toEqual([]);
  expect(new Set(f.notes.map((n) => n.treeId))).toEqual(new Set([1, 2]));
  // 下一筆才從無聲出來
  e.onPlantStart(9, '押花樹', info(3));
  f.runBars(1);
  expect(e.layer).toBe(1);
});

test('adoptPlant：格子補到長到的程度，等於放開後一路長到那裡', async () => {
  const grownTo = async (grown: number) => {
    const a = await started(oldMode());
    // energy 0.8 的株容量 9 格（0.2 的只有 3 格，長一半就滿了）
    a.e.adoptPlant(1, 7, gesture(0.8), grown, 0);
    a.f.runBars(2);
    const b = await started(oldMode());
    b.e.onPlantStart(7, '押花樹', info(1, 0.8));
    b.e.onGrowth(branch(grown), '押花樹', 1);
    b.f.runBars(2);
    const key = (n: Note) => [n.bar, n.s, n.midi];
    expect(a.f.notes.map(key)).toEqual(b.f.notes.map(key));
    return a.f.notes.length;
  };
  const none = await grownTo(0);
  const half = await grownTo(0.5);
  const full = await grownTo(1);
  expect(none).toBe(4); // 出生的兩格 × 2 小節
  expect(half).toBeGreaterThan(none);
  expect(full).toBeGreaterThan(half);
});

test('adoptPlant：照枯度熄格；枯到 1 不登記、也不響枯聲', async () => {
  const { f, e } = await started(
    params((p) => {
      p.show.enabled = false;
      p.extras.crack.enabled = true;
    }),
  );
  e.adoptPlant(1, 7, gesture(), 1, 0.5);
  f.runBars(2);
  const half = f.notes.length;
  const full = await started(oldMode());
  full.e.adoptPlant(1, 7, gesture(), 1, 0);
  full.f.runBars(2);
  expect(half).toBeGreaterThan(0);
  expect(half).toBeLessThan(full.f.notes.length);
  e.adoptPlant(2, 8, gesture(), 1, 1);
  const n = f.notes.length;
  f.runBars(2);
  expect(f.notes.filter((x) => x.treeId === 2)).toEqual([]);
  expect(f.notes.length).toBeGreaterThan(n);
  expect(f.cracks).toEqual([]);
  // 登記過的照常枯：到 1 響枯聲、不再響
  e.onPlantWither(1, 1);
  expect(f.cracks).toHaveLength(1);
  const m = f.notes.length;
  f.runBars(2);
  expect(f.notes.length).toBe(m);
});

test('adoptPlant：亂給的進度夾在 0..1', async () => {
  const { f, e } = await started(oldMode());
  e.adoptPlant(1, 7, gesture(), Number.NaN, Number.NaN);
  e.adoptPlant(2, 8, gesture(), 5, -1);
  f.runBars(4);
  expect(new Set(f.notes.map((n) => n.treeId))).toEqual(new Set([1, 2]));
});

test('msToNextBar：拍子還沒走回一小節的長度', async () => {
  const f = fake();
  const e = new RitualEngine(params(), f.deps);
  expect(e.msToNextBar()).toBeCloseTo(2400, 6);
  await e.start();
  expect(e.msToNextBar()).toBeCloseTo(2400, 6);
});

test('msToNextBar：滾 100 bpm 一格 150 ms，算到還沒排的那個小節線', async () => {
  const { f, e } = await started(
    params((p) => {
      p.pattern = 'roll';
    }),
  );
  f.runSteps(16 + 4); // 第 1 小節排到第 3 格
  expect(e.msToNextBar()).toBeCloseTo(12 * 150, 6);
  // 回呼比聲音早 0.1 秒：離聽得到的小節線還多 100 ms
  f.setLag(0.1);
  expect(e.msToNextBar()).toBeCloseTo(12 * 150 + 100, 6);
  // 小節線那一格已經排了：fade 要等到再下一個小節線
  f.setLag(0);
  f.runSteps(12);
  expect(e.msToNextBar()).toBeCloseTo(0, 6);
  f.runSteps(1);
  expect(e.msToNextBar()).toBeCloseTo(15 * 150, 6);
});

test('msToNextBar：沉 80 bpm 一格 187.5 ms', async () => {
  const { f, e } = await started(
    params((p) => {
      p.pattern = 'sink';
      p.forceLayer = 2;
    }),
  );
  f.runSteps(16 + 4);
  expect(e.bpm).toBe(80);
  expect(e.msToNextBar()).toBeCloseTo(12 * 187.5, 6);
});

test('msToNextBar：fade 在它說的那個小節線生效', async () => {
  const { f, e } = await started(oldMode());
  e.setHeat(0.9);
  e.onPlantStart(1);
  f.runBars(5);
  f.runSteps(7);
  f.setLag(0.1);
  const ms = e.msToNextBar();
  e.fade();
  // 往前走 ms 毫秒（聽得到的時間），剛好到小節線：之前的格子都還是層 2
  const stepMs = 60000 / e.bpm / 4;
  f.runSteps(Math.round((ms - 100) / stepMs));
  expect(e.layer).toBe(2);
  f.runSteps(1);
  expect(e.layer).toBe(0);
});

test('msToNextBar：nowMs 給晚一點的時間就少一點；不會是負的；dispose 之後回一小節', async () => {
  const { f, e } = await started(
    params((p) => {
      p.pattern = 'roll';
    }),
  );
  f.runSteps(4);
  const now = f.deps.now();
  expect(e.msToNextBar()).toBeCloseTo(12 * 150, 6);
  expect(e.msToNextBar(now)).toBeCloseTo(12 * 150, 6);
  expect(e.msToNextBar(now + 500)).toBeCloseTo(12 * 150 - 500, 6);
  expect(e.msToNextBar(now + 5000)).toBe(0);
  f.setLag(-10);
  expect(e.msToNextBar()).toBe(0);
  f.setLag(0);
  e.dispose();
  expect(e.msToNextBar()).toBeCloseTo(2400, 6);
});

// ---- 演出（ritual-show 設計）：段落、變體、根音、音量與明暗 ----

/** 演出開著、熱度一直 0.9、放開一筆，跑 n 小節；回傳每小節的段 */
const performed = async (n: number, edit: (p: RitualParams) => void = () => {}, seed = 7) => {
  const r = await started(
    params((p) => {
      p.pattern = 'roll';
      // 這一組測的是完整的路（序 4、起 8、推 8）；抄近路（預設開）另外測，見下面與 show.test.ts
      p.show.quick = false;
      edit(p);
    }),
    seed,
  );
  r.e.setHeat(0.9);
  r.e.onPlantStart(1, '押花樹');
  const sections: (string | null)[] = [];
  for (let b = 0; b < n; b++) {
    // 一直在畫：筆按著（每小節至少一次，比 idleSec 密得多）
    r.e.penMove(0);
    r.f.runBars(1);
    sections.push(r.e.section);
  }
  return { ...r, sections };
};

test('演出預設開：序 4 → 起 8 → 推 8 → 滿 → 破 → 再起；engine.section 照著走', async () => {
  const { e, sections } = await performed(60);
  expect(sections.slice(0, 20)).toEqual([
    ...Array(4).fill('xu'),
    ...Array(8).fill('qi'),
    ...Array(8).fill('tui'),
  ]);
  expect(sections[20]).toBe('man');
  expect(sections).toContain('po');
  expect(e.layer).toBeGreaterThanOrEqual(2);
});

test('演出：起的前 4 小節沒有反拍，後 4 小節反拍進來', async () => {
  const { f } = await performed(12);
  expect(perBar(f.backbeats, 12)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2]);
});

test('演出：型不再一直一樣，一個樂句之內不變', async () => {
  const { f } = await performed(60);
  const bars = [...Array(60).keys()].map((b) =>
    f.lows
      .filter((h) => h.bar === b)
      .map((h) => `${h.s}:${h.vel}`)
      .join(),
  );
  // 層 2 以上的一般小節（不是第 4 小節、不是破）
  const shapes = new Set(bars.slice(4).filter((x, i) => (i + 4) % 4 !== 3 && x !== ''));
  expect(shapes.size).toBeGreaterThanOrEqual(4);
  // 起的第一句：同一句的前三小節一樣
  expect(bars[5]).toBe(bars[4]);
  expect(bars[6]).toBe(bars[4]);
});

test('演出：破的小節沒有低頻重擊與反拍，低鳴悶掉、破完回來', async () => {
  const { f, sections } = await performed(80);
  const po = sections.flatMap((s, b) => (s === 'po' ? [b] : []));
  expect(po.length).toBeGreaterThan(0);
  for (const b of po) {
    expect(f.lows.filter((h) => h.bar === b)).toEqual([]);
    expect(f.backbeats.filter((h) => h.bar === b)).toEqual([]);
  }
  const first = po[0] as number;
  expect(f.muffles[0]).toMatchObject({ bar: first, on: true });
  const back = f.muffles[1];
  expect(back?.on).toBe(false);
  expect(sections[back?.bar as number]).not.toBe('po');
  // 樹聲、風照常：低鳴照樣每小節重彈
  expect(f.droneBars).toContain(first);
});

test('演出：再起的小節線響暗鑼；吸入開著時破的最後一小節第 12 格吸入', async () => {
  const { f, sections } = await performed(80, (p) => {
    p.extras.inhale.enabled = true;
  });
  const re = sections.findIndex((s, b) => b > 0 && sections[b - 1] === 'po' && s !== 'po');
  expect(f.gongs).toContainEqual({ bar: re, s: 0 });
  expect(f.inhales).toContainEqual(expect.objectContaining({ bar: re - 1, s: 12 }));
  // 往上換層的暗鑼照舊：起（層 2）、滿（層 3）的第一個小節線
  expect(f.gongs.slice(0, 2)).toEqual([
    { bar: 4, s: 0 },
    { bar: 20, s: 0 },
  ]);
});

test('演出：根音移動的是低頻重擊與低鳴；低鳴用半小節滑過去', async () => {
  const { f, e } = await performed(24);
  // 序、起是 D
  expect(f.lows.filter((h) => h.bar < 12).every((h) => h.semi === 0)).toBe(true);
  // 推的第一句往上（F 或 G）
  const tui = f.lows.filter((h) => h.bar >= 12 && h.bar < 16);
  expect([3, 5]).toContain(tui[0]?.semi);
  expect(new Set(tui.map((h) => h.semi)).size).toBe(1);
  const barSec = (60 / e.bpm) * 4;
  expect(f.roots[0]).toMatchObject({ bar: 12, s: 0, semi: tui[0]?.semi });
  expect(f.roots[0]?.glideSec).toBeCloseTo(barSec / 2, 9);
  const t12 = f.lows.find((h) => h.bar === 12 && h.s === 0)?.at as number;
  expect(f.roots[0]?.at).toBeCloseTo(t12, 9);
});

test('演出：音量與明暗在小節線用一小節滑過去，破瞬間切', async () => {
  const { f, e, sections } = await performed(80);
  const barSec = (60 / e.bpm) * 4;
  expect(f.showOut[0]).toMatchObject({ bar: 0, gainDb: -6, bright: 0.45 });
  expect(f.showOut[0]?.rampSec).toBeCloseTo(barSec, 9);
  expect(f.showOut.find((x) => x.bar === 4)).toMatchObject({ gainDb: -3, bright: 0.65 });
  const po = sections.indexOf('po');
  expect(f.showOut.find((x) => x.bar === po)).toMatchObject({
    gainDb: -4,
    bright: 0.5,
    rampSec: 0,
  });
  // 同樣的值不重送
  expect(f.showOut.filter((x) => x.bar >= 1 && x.bar <= 3)).toEqual([]);
});

test('演出：起伏幅度乘在音量與明暗上；0＝一直 0 dB、明暗 1（不送）', async () => {
  const half = await performed(5, (p) => {
    p.show.dynamics = 0.5;
  });
  expect(half.f.showOut[0]?.gainDb).toBeCloseTo(-3, 9);
  expect(half.f.showOut[0]?.bright).toBeCloseTo(0.725, 9);
  const none = await performed(40, (p) => {
    p.show.dynamics = 0;
  });
  expect(none.f.showOut).toEqual([]);
  // 型與根音照樣變
  expect(new Set(none.f.lows.map((h) => h.semi)).size).toBeGreaterThan(1);
});

test('演出關掉：原本的行為——層跟熱度、基本變體、根音 D、音量明暗不動', async () => {
  const { f, e, sections } = await performed(16, (p) => {
    p.show.enabled = false;
  });
  expect(sections.every((s) => s === null)).toBe(true);
  expect(e.layer).toBe(3);
  expect(perBar(f.lows, 16)).toEqual([1, 1, 1, 1, 10, 10, 10, 13, 12, 12, 12, 14, 12, 12, 12, 14]);
  expect(f.lows.every((h) => h.semi === 0)).toBe(true);
  expect([f.showOut, f.roots, f.muffles]).toEqual([[], [], []]);
});

test('鎖層：不走段落（section 是 null），基本變體，不送演出的音量明暗', async () => {
  const { f, sections } = await performed(8, (p) => {
    p.forceLayer = 2;
  });
  expect(sections.every((s) => s === null)).toBe(true);
  expect(perBar(f.lows, 8)).toEqual([10, 10, 10, 13, 10, 10, 10, 13]);
  expect(f.showOut).toEqual([]);
});

test('演出中途關掉：下一個小節線回到 0 dB、明暗 1、根音 D', async () => {
  const { f, e, p } = await performed(14);
  expect(e.root).not.toBe(0);
  p.show.enabled = false;
  e.applyParams();
  f.runBars(1);
  expect(e.section).toBeNull();
  expect(f.showOut.at(-1)).toMatchObject({ bar: 14, gainDb: 0, bright: 1 });
  expect(f.roots.at(-1)).toMatchObject({ bar: 14, semi: 0 });
  expect(e.root).toBe(0);
});

test('演出：換了一種植物，下一個樂句開頭響暗鑼', async () => {
  const { f, e } = await performed(26, (p) => {
    p.layers.l3 = 0.95; // 留在推
  });
  const gongs = f.gongs.length;
  const draw = (n: number) => {
    for (let b = 0; b < n; b++) {
      e.penMove(0);
      f.runBars(1);
    }
  };
  draw(1); // 推留著的那一句的第 2 小節之後
  e.onPlantStart(2, '押花樹', info(2));
  draw(4);
  expect(f.gongs).toHaveLength(gongs);
  e.onPlantStart(3, '草', info(3));
  draw(4);
  expect(f.gongs).toHaveLength(gongs + 1);
  expect(f.gongs.at(-1)?.s).toBe(0);
});

test('演出：fade 退到無聲（音量明暗回來），下一筆從序重新開始', async () => {
  const { f, e } = await performed(30);
  f.runSteps(3);
  e.fade();
  f.runSteps(13);
  f.runBars(2);
  expect(e.layer).toBe(0);
  expect(e.section).toBe('silent');
  expect(f.showOut.at(-1)).toMatchObject({ gainDb: 0, bright: 1 });
  e.onPlantStart(9, '押花樹', info(9));
  f.runBars(1);
  expect(e.section).toBe('xu');
  expect(f.showOut.at(-1)).toMatchObject({ bar: 33, gainDb: -6, bright: 0.45 });
});

test('停手就收：停手超過 idleSec，熱度還很高、植物還在長也照收，每 2 小節退一段到無聲', async () => {
  const { f, e } = await performed(22); // 滿
  expect(e.section).toBe('man');
  const seen: (string | null)[] = [];
  // 一小節 2.4 秒：停手 6 秒之後的第一個小節線開始收
  for (let b = 0; b < 12; b++) {
    e.onGrowth(branch(0.5), '押花樹', 1); // 植物自己在長不算在畫
    f.runBars(1);
    seen.push(`${e.section}${e.retreating ? '收' : ''}`);
  }
  expect(seen).toEqual([
    'man',
    'man',
    'qi收',
    'qi收',
    'xu收',
    'xu收',
    'silent',
    'silent',
    'silent',
    'silent',
    'silent',
    'silent',
  ]);
  expect(e.heat()).toBe(0.9);
  expect(e.layer).toBe(0);
});

test('停手就收：筆按著不動（penMove 0）不算停手；喉音關著也記', async () => {
  const { f, e } = await performed(22, (p) => {
    p.extras.throat.enabled = false;
  });
  for (let b = 0; b < 12; b++) {
    for (let k = 0; k < 4; k++) {
      e.penMove(0);
      f.runSteps(4);
    }
  }
  expect(e.layer).toBeGreaterThanOrEqual(2);
  expect(e.retreating).toBe(false);
  expect(f.throats).toEqual([]);
});

test('停手就收：收到一半又下筆就停止收、往上走', async () => {
  const { f, e } = await performed(22);
  f.runBars(3); // 停手：第 3 個小節線退到收・起
  expect([e.section, e.retreating]).toEqual(['qi', true]);
  const seen: string[] = [];
  for (let b = 0; b < 12; b++) {
    e.penMove(0.2);
    f.runBars(1);
    seen.push(e.section as string);
  }
  expect(seen).not.toContain('xu');
  expect(seen).toContain('tui');
});

test('停手就收：無聲時樹聲不響，再畫才回來；序時樹聲照最疏的留白', async () => {
  const { f, e } = await performed(4);
  e.onPlantStart(5, '押花樹', info(5));
  e.onPlantStart(6, '押花樹', info(6));
  for (let i = 5; i <= 6; i++) e.onGrowth(branch(1), '押花樹', i);
  f.runBars(12);
  expect(e.section).toBe('silent');
  const n = f.notes.length;
  f.runBars(4);
  expect(f.notes.length).toBe(n);
  // 再畫：從序開始，樹聲回來
  e.onPlantStart(7, '押花樹', info(7));
  f.runBars(1);
  expect(e.section).toBe('xu');
  expect(f.notes.length).toBeGreaterThan(n);
  // 序：熱度 0.9 也只有一株在響（留白預算最疏：同時 1 株）
  const xu = f.notes.slice(n);
  expect(new Set(xu.map((x) => x.treeId)).size).toBe(1);
});

test('停手就收：adoptPlant 安靜登記的樹，在無聲時不響、下一筆才響', async () => {
  const { f, e } = await started();
  e.adoptPlant(1, 7, gesture(), 1, 0);
  f.runBars(4);
  expect(f.notes).toEqual([]);
  e.onPlantStart(9, '押花樹', info(3));
  f.runBars(1);
  expect(f.notes.length).toBeGreaterThan(0);
});

test('停手就收：演出關掉或鎖層時不適用（停手很久照原本的層）', async () => {
  const off = await performed(4, (p) => {
    p.show.enabled = false;
  });
  off.f.runBars(12);
  expect(off.e.layer).toBe(3);
  const locked = await performed(2, (p) => {
    p.forceLayer = 2;
  });
  locked.f.runBars(12);
  expect(locked.e.layer).toBe(2);
});

test('抄近路預設開：熱度過 l3，第 12 個小節線就進滿（完整的路是第 20 個）', async () => {
  const { sections } = await performed(14, (p) => {
    p.show.quick = true;
  });
  expect(sections.slice(0, 13)).toEqual([
    ...Array(4).fill('xu'),
    ...Array(4).fill('qi'),
    ...Array(4).fill('tui'),
    'man',
  ]);
  expect(freshRitualParams().show.quick).toBe(true);
});

test('第一筆直接進鼓（預設）：不經過序；第 12 個小節線進滿、之前停一拍；尖的一層只在滿', async () => {
  const f = fake();
  const seen: string[] = [];
  const e: RitualEngine = new RitualEngine(freshRitualParams(), {
    ...f.deps,
    top: {
      click: () => {},
      clap: () => seen.push(`clap:${e.section}`),
      metal: () => seen.push(`metal:${e.section}`),
      hat: () => seen.push(`hat:${e.section}`),
    },
  });
  await e.start();
  e.setHeat(0.9);
  e.onPlantStart(1, '押花樹');
  const secs: (string | null)[] = [];
  for (let b = 0; b < 13; b++) {
    f.runBars(1);
    secs.push(e.section);
    e.penMove(0);
  }
  expect(secs).toEqual([...Array(8).fill('qi'), ...Array(4).fill('tui'), 'man']);
  // 第一小節就是鼓型，不是「序」的每小節一下
  expect(f.lows.filter((h) => h.bar === 0).length).toBeGreaterThanOrEqual(2);
  // 進滿前的最後一拍沒有重擊；滿的第一下是重音
  expect(f.lows.filter((h) => h.bar === 11 && h.s >= 12)).toEqual([]);
  expect(f.lows.some((h) => h.bar === 12 && h.s === 0 && h.vel === 1)).toBe(true);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((x) => x.endsWith(':man'))).toBe(true);
});
