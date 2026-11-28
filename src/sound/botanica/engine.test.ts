import { expect, test } from 'vitest';
import type { GrowthEvent } from '../../growth/types';
import type { StrokePoint } from '../../strokes/types';
import { BotanicaEngine, type EngineDeps } from './engine';
import type { SampleRole } from './manifest';
import { applyMood, defaultBotanicaParams, freshBotanicaParams } from './params';
import { DEFAULT_RECIPE } from './recipe';

const fake = () => {
  const calls: string[] = [];
  const layer = { setEnabled: () => {}, setVolume: () => {}, dispose: () => {} };
  const ready = new Set<SampleRole>([
    'bed',
    'kalimba',
    'bell',
    'glitch',
    'strings',
    'piano',
    'swell',
    'drip',
    'glitchfx',
    'perc',
    'keys',
    'ostr',
  ]);
  const phrases: { midi: number; eighth: number; velocity: number }[][] = [];
  let t = 0;
  let tick: ((time: number, s: number, bar: number) => void) | null = null;
  const deps: EngineDeps = {
    clock: {
      everySixteenth: (fn) => {
        tick = fn;
        return () => {
          tick = null;
        };
      },
    },
    bed: { ...layer, start: () => calls.push('bed.start') },
    bloom: { ...layer, bloom: (id, o) => calls.push(`bloom ${id} shift=${o.shift}`) },
    grains: {
      ...layer,
      setLowpass: (hz) => calls.push(`lowpass ${hz}`),
      grain: (id, o) =>
        calls.push(`grain ${id} shift=${o.shift} db=${o.gainDb}${o.durationSec ? ' slice' : ''}`),
    },
    pad: { ...layer, chord: (m, o) => calls.push(`pad ${m.join(',')} v=${o.velocity.toFixed(2)}`) },
    drips: {
      ...layer,
      drip: (id) => calls.push(`drip ${id}`),
      glitch: (id, _s, o) => calls.push(`glitch ${id}${o?.reverse ? ' rev' : ''}`),
    },
    piano: {
      ...layer,
      start: (bpm) => calls.push(`piano.start ${bpm}`),
      phrase: (n) => {
        phrases.push([...n]);
        calls.push(`piano ${n.length}`);
      },
    },
    bass: {
      ...layer,
      note: (midi, o) => calls.push(`bass ${midi}${o.at === undefined ? '' : ' @bar'}`),
      stop: () => calls.push('bass.stop'),
    },
    chop: {
      ...layer,
      setLowpass: () => {},
      grain: (id, o) => calls.push(`chop ${id} db=${o.gainDb}`),
    },
    output: {
      start: async () => {},
      setVolume: () => {},
      dispose: () => {},
      cut: (_at, d) => calls.push(`cut ${d.toFixed(2)}`),
      setTone: (hz) => calls.push(`tone ${hz}`),
    },
    store: { ready: (r) => ready.has(r), loadRole: async () => {} },
    now: () => t,
    seed: 1,
  };
  return {
    calls,
    phrases,
    deps,
    ready,
    tick: (ms: number) => {
      t += ms;
    },
    sixteenth: (s: number, bar = 0) => tick?.(bar * 16 + s, s, bar),
  };
};
const info = (id: number) => ({
  id,
  gesture: { durationMs: 1000, energy: 0.2, pauses: 0, evenness: 1 },
});
const ev = (depth: number, x = 0.5): GrowthEvent => ({ kind: 'branch', x, y: 0.5, depth, age: 0 });
const calm = () => ({ ...freshBotanicaParams(), randomness: 0 });
const shift = (c: string | undefined) => Number(/shift=(-?\d+)/.exec(c ?? '')?.[1]);

test('畫線中無聲；放開才綻放並推進和弦', () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  e.onStrokePoint({ x: 0, y: 0, t: 0 } as StrokePoint);
  expect(f.calls).toEqual([]);
  e.onPlantStart(1);
  expect(e.chordIndex).toBe(0); // 第一筆落在 IV
  // 預設聲音（押花樹）、幅度 0 → 弦樂拉長的 F 和弦，中音域
  expect(f.calls).toContain('pad 53,57,60 v=1.00');
});

test('1.5 秒內的第二筆只推進和弦', () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  e.onPlantStart(1);
  f.tick(500);
  e.onPlantStart(2);
  expect(f.calls.filter((c) => /^(bloom|pad) /.test(c)).length).toBe(1);
  expect(e.chordIndex).toBe(1);
});

test('素材沒載好就略過，不丟錯', () => {
  const f = fake();
  f.ready.clear();
  const e = new BotanicaEngine(freshBotanicaParams(), f.deps);
  e.onPlantStart(1);
  e.onGrowth(ev(1));
  e.onPlantDone();
  expect(f.calls).toEqual([]);
});

test('顆粒受每秒上限，位移在 ±7 內，深度決定素材類別', () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  e.onPlantStart(1);
  for (let i = 0; i < 20; i++) {
    f.tick(10);
    e.onGrowth(ev(0));
  }
  const g = f.calls.filter((c) => c.startsWith('grain'));
  expect(g.length).toBeGreaterThan(0);
  expect(g.length).toBeLessThanOrEqual(6);
  for (const c of g) {
    expect(c).toMatch(/grain piano-\d+ .* db=-8 slice/); // 押花樹：淺層用鋼琴碎片
    expect(Math.abs(shift(c))).toBeLessThanOrEqual(7);
  }
  f.tick(1100);
  e.onGrowth(ev(4));
  expect(f.calls.at(-1)).toMatch(/grain bell-/);
});

test('換調後下一個顆粒用新調', () => {
  // 第一筆後和弦是 IV（F：5,9,0 → 最短位移 5,-3,0）；換到 G 後 keyShift(C,G) = -5 → 0,4,-5
  const f = fake();
  const p = calm();
  const e = new BotanicaEngine(p, f.deps);
  e.onPlantStart(1);
  for (let i = 0; i < 6; i++) {
    f.tick(200);
    e.onGrowth(ev(2));
    expect([5, -3, 0]).toContain(shift(f.calls.at(-1)));
  }
  p.key = 'G';
  e.applyParams();
  for (let i = 0; i < 6; i++) {
    f.tick(200);
    e.onGrowth(ev(2));
    expect([0, 4, -5]).toContain(shift(f.calls.at(-1)));
  }
});

test('長完掉一滴水；閒置後偶發', () => {
  const f = fake();
  const e = new BotanicaEngine(freshBotanicaParams(), f.deps);
  e.onPlantStart(1);
  e.onPlantDone();
  expect(f.calls.at(-1)).toMatch(/^drip /);
  const before = f.calls.length;
  for (let i = 0; i < 12; i++) {
    f.tick(1000);
    e.poll();
  }
  expect(f.calls.length).toBe(before); // 12 秒內不偶發
  for (let i = 0; i < 60; i++) {
    f.tick(1000);
    e.poll();
  }
  expect(f.calls.length).toBeGreaterThan(before); // 之後 60 秒內至少一次
  expect(f.calls.slice(before).every((c) => /^(drip|glitch) /.test(c))).toBe(true);
});

test('隨機幅度 0：不同種子的綻放參數相同', () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  for (const s of [1, 2, 3]) {
    e.onPlantStart(s);
    f.tick(2000);
  }
  // 和弦會跟著進行走（F、G、Am），但力度等參數一樣
  const seen = new Set(
    f.calls.filter((c) => c.startsWith('pad')).map((c) => c.replace(/^pad [\d,]+ /, '')),
  );
  expect(seen.size).toBe(1);
});

test('隨機幅度全開：八筆的綻放不會都一樣', () => {
  const f = fake();
  const recorded: string[] = [];
  f.deps.bloom.bloom = (id, o) => recorded.push(JSON.stringify({ id, ...o }));
  f.deps.pad.chord = (m, o) => recorded.push(JSON.stringify({ m, ...o }));
  const e = new BotanicaEngine({ ...freshBotanicaParams(), randomness: 1 }, f.deps);
  for (let s = 1; s <= 8; s++) {
    e.onPlantStart(s * 7919);
    f.tick(3000);
  }
  expect(new Set(recorded).size).toBe(recorded.length);
});

test('預設參數物件不被引擎改動', () => {
  const f = fake();
  const p = freshBotanicaParams();
  new BotanicaEngine(p, f.deps).onPlantStart(1);
  expect(p).toEqual(defaultBotanicaParams);
});

test('同一毫秒內的多個分枝只出一顆（時間戳帶小數也一樣）', () => {
  const f = fake();
  const t = { v: 1000.1 };
  f.deps.now = () => t.v;
  const e = new BotanicaEngine(calm(), f.deps);
  e.onPlantStart(1);
  for (const x of [1000.1, 1000.4, 1000.9]) {
    t.v = x;
    e.onGrowth(ev(0));
  }
  expect(f.calls.filter((c) => c.startsWith('grain')).length).toBe(1);
});

const heatUp = (e: BotanicaEngine, f: ReturnType<typeof fake>, strokes: number) => {
  for (let i = 0; i < strokes; i++) {
    e.onPlantStart(i + 1);
    for (let j = 0; j < 10; j++) {
      f.tick(50);
      e.onGrowth(ev(1));
    }
  }
};

test('熱度：畫越多越高，停手後退', () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  expect(e.heat()).toBe(0);
  heatUp(e, f, 2);
  const a = e.heat();
  heatUp(e, f, 4);
  expect(e.heat()).toBeGreaterThan(a);
  f.tick(60000);
  expect(e.heat()).toBeLessThan(a);
});

test('速度從打擊 loop 有的速度裡抽', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const f = fake();
    const e = new BotanicaEngine(calm(), { ...f.deps, seed });
    expect([70, 100, 104, 113, 118, 120]).toContain(e.bpm);
  }
});

test('start 把速度交給鋼琴（拍子跟著啟動）', async () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  await e.start();
  expect(f.calls).toContain(`piano.start ${e.bpm}`);
  e.dispose();
});

test('鋼琴：冷時不彈；熱時會彈，音在當下的調裡', () => {
  const f = fake();
  const p = calm();
  const e = new BotanicaEngine(p, f.deps);
  for (let i = 0; i < 60; i++) {
    f.tick(500);
    e.poll();
  }
  expect(f.phrases.length).toBe(0);
  heatUp(e, f, 6);
  for (let i = 0; i < 40; i++) {
    f.tick(500);
    e.poll();
  }
  expect(f.phrases.length).toBeGreaterThan(0);
  const C = [0, 2, 4, 5, 7, 9, 11];
  for (const ph of f.phrases) for (const n of ph) expect(C).toContain(n.midi % 12);
  p.key = 'G';
  e.applyParams();
  const before = f.phrases.length;
  for (let i = 0; i < 40; i++) {
    f.tick(500);
    e.onGrowth(ev(1));
    e.poll();
  }
  expect(f.phrases.length).toBeGreaterThan(before);
  const G = C.map((x) => (x + 7) % 12);
  for (const ph of f.phrases.slice(before)) for (const n of ph) expect(G).toContain(n.midi % 12);
});

test('鋼琴素材沒載好就不彈', () => {
  const f = fake();
  f.ready.delete('keys');
  const e = new BotanicaEngine(calm(), f.deps);
  heatUp(e, f, 6);
  for (let i = 0; i < 40; i++) {
    f.tick(500);
    e.poll();
  }
  expect(f.phrases.length).toBe(0);
});

test('每種植物不同的聲音：丁香一串小音符、曼珠沙華低音弦與 glitch、草幾乎無聲', () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  e.onPlantStart(1, '丁香');
  expect(f.calls.some((c) => c.startsWith('pad ') && c.includes('v=0.'))).toBe(true); // 高音軟墊
  expect(f.calls.some((c) => /^piano [6-9]$/.test(c))).toBe(true); // 6–9 個小音符
  for (const n of f.phrases.at(-1) ?? []) expect(n.midi).toBeGreaterThanOrEqual(72);
  f.tick(200);
  e.onGrowth(ev(1), '丁香');
  expect(f.calls.at(-1)).toMatch(/grain bell-\d+ .* db=-9/);

  f.calls.length = 0;
  f.tick(3000);
  e.onPlantStart(2, '曼珠沙華');
  const pad = f.calls.find((c) => c.startsWith('pad '));
  expect(pad).toBeDefined();
  for (const m of (pad as string).split(' ')[1]?.split(',').map(Number) ?? [])
    expect(m).toBeLessThan(52);
  f.tick(200);
  e.onGrowth(ev(0), '曼珠沙華');
  expect(f.calls.at(-1)).toMatch(/grain glitchfx-\d+ .* db=-6 slice/);

  f.calls.length = 0;
  f.tick(3000);
  e.onPlantStart(3, '草');
  expect(f.calls.filter((c) => /^(pad|bloom|piano) /.test(c)).length).toBe(0);
  f.tick(200);
  e.onGrowth(ev(2), '草');
  expect(f.calls.at(-1)).toMatch(/grain kalimba-\d+ .* db=-14/);
});

test('紫羅蘭：鋼琴慢分解和弦；不認識的名字用押花樹', () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  e.onPlantStart(1, '紫羅蘭');
  expect(f.calls.some((c) => c === 'piano 3')).toBe(true);
  expect(f.phrases.at(-1)?.map((n) => n.midi)).toEqual([53, 57, 60]);
  f.tick(3000);
  e.onPlantStart(2, '沒有這種花');
  expect(f.calls.at(-1)).toMatch(/^pad /);
});

test('顆粒的素材跟著發事件的植物，不是最後放開的那株', () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  e.onPlantStart(1, '草');
  f.tick(2000);
  e.onPlantStart(2, '丁香');
  f.tick(200);
  e.onGrowth(ev(1), '草');
  expect(f.calls.at(-1)).toMatch(/grain kalimba-/);
  f.tick(200);
  e.onGrowth(ev(1), '丁香');
  expect(f.calls.at(-1)).toMatch(/grain bell-/);
});

test('弦樂單音沒載好：pad 不響，但其他照常', () => {
  const f = fake();
  f.ready.delete('ostr');
  const e = new BotanicaEngine(calm(), f.deps);
  e.onPlantStart(1);
  expect(f.calls.filter((c) => c.startsWith('pad')).length).toBe(0);
  f.tick(200);
  e.onGrowth(ev(1));
  expect(f.calls.at(-1)).toMatch(/^grain /);
});

test('枯：葉落發很輕的顆粒、枝斷走偶發層反轉；都不推熱度、不算活動', () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  e.onPlantStart(1, '押花樹');
  f.tick(20000);
  const heatBefore = e.heat();
  f.calls.length = 0;
  for (let i = 0; i < 20; i++) {
    f.tick(1);
    e.onWither({ kind: 'leaf', x: 0.5, y: 0.5, depth: 2 }, '押花樹');
  }
  const grains = f.calls.filter((c) => c.startsWith('grain '));
  expect(grains.length).toBeGreaterThan(0);
  expect(grains.length).toBeLessThanOrEqual(DEFAULT_RECIPE.grains.maxPerSec);
  for (const g of grains) expect(Number(/db=(-?\d+)/.exec(g)?.[1])).toBeLessThanOrEqual(-14);
  e.onWither({ kind: 'branch', x: 0.5, y: 0.5, depth: 1 }, '押花樹');
  expect(f.calls.some((c) => /^glitch .* rev$/.test(c))).toBe(true);
  expect(e.heat()).toBeLessThanOrEqual(heatBefore); // 只會自然衰減，不會因枯事件上升
  // 不算活動：閒置 12 秒後的偶發排程照舊會來
  f.tick(60000);
  f.calls.length = 0;
  for (let i = 0; i < 200; i++) {
    f.tick(500);
    e.poll();
  }
  expect(f.calls.some((c) => c.startsWith('drip ') || c.startsWith('glitch '))).toBe(true);
});

test('枯：枝斷的聲音有最小間隔，連續斷十條只響一次', () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  e.onPlantStart(1, '押花樹');
  f.tick(20000);
  f.calls.length = 0;
  for (let i = 0; i < 10; i++) {
    f.tick(100);
    e.onWither({ kind: 'branch', x: 0.5, y: 0.5, depth: 1 }, '押花樹');
  }
  expect(f.calls.filter((c) => c.startsWith('glitch ')).length).toBe(1);
  f.tick(3000);
  e.onWither({ kind: 'branch', x: 0.5, y: 0.5, depth: 1 }, '押花樹');
  expect(f.calls.filter((c) => c.startsWith('glitch ')).length).toBe(2);
});

test('押花樹放開後分枝不直接掉顆粒，第 0 拍由合唱響', async () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  await e.start();
  e.onPlantStart(1, '押花樹', info(1));
  f.calls.length = 0;
  e.onGrowth(ev(2), '押花樹', 1);
  expect(f.calls.filter((c) => c.startsWith('grain'))).toEqual([]);
  f.sixteenth(0);
  expect(f.calls.filter((c) => c.startsWith('grain')).length).toBe(1);
});

test('素材沒載好不出聲、不丟錯', async () => {
  const f = fake();
  f.ready.clear();
  const e = new BotanicaEngine(calm(), f.deps);
  await e.start();
  e.onPlantStart(1, '押花樹', info(1));
  expect(() => f.sixteenth(0)).not.toThrow();
  expect(f.calls.filter((c) => c.startsWith('grain'))).toEqual([]);
});

test('死過的樹只響一次尾音、之後不再響（枝斷事件也不再出聲）', async () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  await e.start();
  e.onPlantStart(1, '押花樹', info(1));
  f.calls.length = 0;
  e.onPlantWither(1, 1, '押花樹');
  e.onPlantWither(1, 1, '押花樹');
  f.tick(2000);
  e.onWither({ kind: 'branch', x: 0.5, y: 0.5, depth: 1 }, '押花樹', 1);
  expect(f.calls.filter((c) => c.startsWith('glitch')).length).toBe(1);
  f.sixteenth(0);
  expect(f.calls.filter((c) => c.startsWith('grain '))).toEqual([]);
});

test('關掉俳句就回舊路：分枝直接掉顆粒、拍子沒 hit', async () => {
  const f = fake();
  const p = calm();
  p.trees.enabled = false;
  const e = new BotanicaEngine(p, f.deps);
  await e.start();
  e.onPlantStart(1, '押花樹', info(1));
  f.calls.length = 0;
  e.onGrowth(ev(2), '押花樹', 1);
  expect(f.calls.filter((c) => c.startsWith('grain')).length).toBe(1);
  f.calls.length = 0;
  f.sixteenth(0);
  expect(f.calls).toEqual([]);
});

test('12 秒內第三株不再疊弦樂墊', () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  e.onPlantStart(1, '押花樹', info(1));
  f.tick(2000);
  e.onPlantStart(2, '押花樹', info(2));
  f.tick(2000);
  e.onPlantStart(3, '押花樹', info(3));
  expect(f.calls.filter((c) => c.startsWith('pad')).length).toBe(2);
});

test('外部熱度接管；null 回到引擎自己的', () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  e.setHeat(0.9);
  expect(e.heat()).toBe(0.9);
  e.setHeat(null);
  expect(e.heat()).toBe(0);
});

test('顆粒的低通從面板推下去（使用者：高頻太刺耳）', () => {
  const f = fake();
  const p = calm();
  const e = new BotanicaEngine(p, f.deps);
  e.applyParams();
  expect(f.calls).toContain('lowpass 3000');
  p.grains.lowpassHz = 1500;
  e.applyParams();
  expect(f.calls.at(-1)).toBe('lowpass 1500');
});

test('復原／清空通知聲音：移除後那株不再響、也不占株數', async () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  await e.start();
  e.onPlantStart(1, '押花樹', info(1));
  e.onPlantRemove(1);
  f.calls.length = 0;
  f.sixteenth(0);
  expect(f.calls.filter((c) => c.startsWith('grain '))).toEqual([]);
});

test('弦樂墊讓位只對俳句：俳句關掉時第三株照常疊墊', () => {
  const f = fake();
  const p = calm();
  p.trees.enabled = false;
  const e = new BotanicaEngine(p, f.deps);
  for (let i = 1; i <= 3; i++) {
    e.onPlantStart(i, '押花樹', info(i));
    f.tick(2000);
  }
  expect(f.calls.filter((c) => c.startsWith('pad')).length).toBe(3);
});

test('弦樂墊讓位只對俳句：曼珠沙華第三株照常疊墊', () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  for (let i = 1; i <= 3; i++) {
    e.onPlantStart(i, '曼珠沙華');
    f.tick(2000);
  }
  expect(f.calls.filter((c) => c.startsWith('pad')).length).toBe(3);
});

test('玩到一半關掉俳句：合唱清空，再打開舊樹不會響', async () => {
  const f = fake();
  const p = calm();
  const e = new BotanicaEngine(p, f.deps);
  await e.start();
  e.onPlantStart(1, '押花樹', info(1));
  p.trees.enabled = false;
  e.applyParams();
  p.trees.enabled = true;
  e.applyParams();
  f.calls.length = 0;
  f.sixteenth(0);
  expect(f.calls.filter((c) => c.startsWith('grain '))).toEqual([]);
});

test('俳句關著時種的樹，打開後枝斷還是走舊的枝斷聲', async () => {
  const f = fake();
  const p = calm();
  p.trees.enabled = false;
  const e = new BotanicaEngine(p, f.deps);
  await e.start();
  e.onPlantStart(1, '押花樹', info(1));
  p.trees.enabled = true;
  e.applyParams();
  f.calls.length = 0;
  e.onWither({ kind: 'branch', x: 0.5, y: 0.5, depth: 1 }, '押花樹', 1);
  expect(f.calls.filter((c) => c.startsWith('glitch')).length).toBe(1);
});

test('枯的進度：格子照比例熄，到 1 才響一次尾音；枝斷事件本身不再熄格', async () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  await e.start();
  e.onPlantStart(1, '押花樹', info(1));
  e.onGrowth({ ...ev(1), progress: 1 }, '押花樹', 1); // 點滿
  f.calls.length = 0;
  const w = { kind: 'branch' as const, x: 0.5, y: 0.5, depth: 1 };
  for (let i = 0; i < 10; i++) e.onWither(w, '押花樹', 1);
  f.sixteenth(0);
  expect(f.calls.filter((c) => c.startsWith('grain ')).length).toBe(1); // 還活著、還在響
  expect(f.calls.filter((c) => c.startsWith('glitch'))).toEqual([]);
  e.onPlantWither(1, 0.5, '押花樹');
  expect(f.calls.filter((c) => c.startsWith('glitch'))).toEqual([]);
  e.onPlantWither(1, 1, '押花樹');
  e.onPlantWither(1, 1, '押花樹');
  expect(f.calls.filter((c) => c.startsWith('glitch')).length).toBe(1);
  f.calls.length = 0;
  f.sixteenth(0);
  expect(f.calls.filter((c) => c.startsWith('grain '))).toEqual([]);
});

test('生長進度點亮：剛放開只有兩格，長完才到容量', async () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  await e.start();
  e.onPlantStart(1, '押花樹', info(1));
  const hits = () => {
    f.calls.length = 0;
    for (let s = 0; s < 16; s++) f.sixteenth(s);
    return f.calls.filter((c) => c.startsWith('grain ')).length;
  };
  for (let i = 0; i < 30; i++) e.onGrowth({ ...ev(1), progress: 0.05 }, '押花樹', 1);
  expect(hits()).toBe(2);
  e.onGrowth({ ...ev(1), progress: 1 }, '押花樹', 1);
  expect(hits()).toBeGreaterThan(2);
});

test('第四個聲部不再拉高八度：四株的顆粒位移都在 ±7 內', async () => {
  const f = fake();
  const p = calm();
  p.trees.maxActive = 4;
  p.trees.density = 9; // 不要機率閘，四株每拍都響
  const e = new BotanicaEngine(p, f.deps);
  await e.start();
  for (let i = 1; i <= 4; i++) e.onPlantStart(i, '押花樹', info(i));
  f.calls.length = 0;
  for (let s = 0; s < 16; s++) f.sixteenth(s);
  const shifts = f.calls.filter((c) => c.startsWith('grain ')).map(shift);
  expect(shifts.length).toBeGreaterThan(0);
  for (const x of shifts) expect(Math.abs(x)).toBeLessThanOrEqual(7);
});

// ── 暗：四段起伏 ─────────────────────────────────────────────

const dark = () => {
  const p = calm();
  applyMood(p, 'dark');
  return p;
};
/** 跑 n 個完整小節（每小節 16 格），從第 from 小節開始 */
const runBars = (f: ReturnType<typeof fake>, n: number, from = 0) => {
  for (let b = from; b < from + n; b++) for (let s = 0; s < 16; s++) f.sixteenth(s, b);
};
const NEW = /^(bass|chop|cut)/;

test('明：怎麼畫都不呼叫低音、切碎、切斷；stage 永遠是 still', async () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  await e.start();
  e.setHeat(0.9);
  for (let i = 0; i < 6; i++) {
    e.onPlantStart(i + 1);
    f.tick(2000);
    runBars(f, 4, i * 4);
  }
  expect(f.calls.filter((c) => NEW.test(c))).toEqual([]);
  expect(f.calls.filter((c) => /^tone /.test(c))).toEqual([]);
  expect(e.stage()).toBe('still');
});

test('暗、沒放筆：停在靜，不呼叫低音與切碎', async () => {
  const f = fake();
  const e = new BotanicaEngine(dark(), f.deps);
  await e.start();
  e.setHeat(0);
  runBars(f, 8);
  expect(e.stage()).toBe('still');
  expect(f.calls.filter((c) => NEW.test(c))).toEqual([]);
});

test('暗、從靜放開一筆：立刻進醞釀，A 小調的 i —— 低音 45、弦樂墊在低音域', async () => {
  const f = fake();
  const e = new BotanicaEngine(dark(), f.deps);
  await e.start();
  e.setHeat(0);
  e.onPlantStart(1);
  expect(e.stage()).toBe('brew');
  expect(f.calls).toContain('bass 45');
  expect(f.calls).toContain('pad 45,48,52 v=1.00');
});

test('暗、醞釀：每放一筆一個低音，和弦 i ↔ VI 來回', async () => {
  const f = fake();
  const e = new BotanicaEngine(dark(), f.deps);
  await e.start();
  e.setHeat(0.2);
  for (let i = 0; i < 4; i++) {
    e.onPlantStart(i + 1);
    f.tick(2000);
  }
  expect(f.calls.filter((c) => /^bass \d/.test(c))).toEqual([
    'bass 45',
    'bass 41',
    'bass 45',
    'bass 41',
  ]);
});

test('暗：整句素材照關係大調移（D 小調 → F，位移 5；A 小調位移 0）', async () => {
  for (const [key, want] of [
    ['A', 0],
    ['D', 5],
  ] as const) {
    const f = fake();
    const p = dark();
    p.key = key;
    p.randomness = 1;
    const e = new BotanicaEngine(p, f.deps);
    await e.start();
    for (let i = 1; i <= 40; i++) {
      e.onPlantStart(i);
      f.tick(2000);
    }
    const blooms = f.calls.filter((c) => /^bloom strings/.test(c));
    expect(blooms.length).toBeGreaterThan(0);
    for (const c of blooms) expect(shift(c)).toBe(want);
  }
});

test('暗：放開時熱度過門檻 → 下一個小節線進推高，低音跟著小節走', async () => {
  const f = fake();
  const e = new BotanicaEngine(dark(), f.deps);
  await e.start();
  e.setHeat(0.7);
  e.onPlantStart(1);
  expect(e.stage()).toBe('brew');
  f.sixteenth(0, 0);
  expect(e.stage()).toBe('surge');
  expect(f.calls).toContain('tone 6000');
  f.calls.length = 0;
  runBars(f, 3, 1);
  expect(f.calls.filter((c) => c === 'bass 45 @bar').length).toBeGreaterThanOrEqual(3);
});

test('暗：推高到上限就放掉 —— 切斷一次（1–2 拍）、低音停、之後 8 小節沒有低音', async () => {
  const f = fake();
  const e = new BotanicaEngine(dark(), f.deps);
  await e.start();
  e.setHeat(0.9);
  e.onPlantStart(1);
  let bar = 0;
  f.sixteenth(0, bar++); // → surge
  while (e.stage() === 'surge' && bar < 30) runBars(f, 1, bar++);
  expect(e.stage()).toBe('release');
  expect(bar).toBeGreaterThanOrEqual(13);
  expect(bar).toBeLessThanOrEqual(22);
  expect(f.calls).toContain('bass.stop');
  expect(f.calls).toContain('tone 1500');
  const beat = 60 / e.bpm;
  const big = f.calls
    .filter((c) => /^cut /.test(c))
    .map((c) => Number(c.slice(4)))
    .filter((d) => d >= beat * 0.99);
  expect(big.length).toBe(1);
  expect(big[0]).toBeLessThanOrEqual(beat * 2 + 0.01);
  f.calls.length = 0;
  runBars(f, 7, bar);
  expect(f.calls.filter((c) => /^bass \d/.test(c))).toEqual([]);
  expect(f.calls.filter((c) => /^piano 1$/.test(c)).length).toBe(1); // 一個高音的點
});

test('放掉期間放筆：綻放照響但小聲、不呼叫低音、不會提前推高', async () => {
  const f = fake();
  const e = new BotanicaEngine(dark(), f.deps);
  await e.start();
  e.setHeat(0.9);
  e.onPlantStart(1);
  let bar = 0;
  f.sixteenth(0, bar++);
  while (e.stage() === 'surge' && bar < 30) runBars(f, 1, bar++);
  f.tick(5000);
  f.calls.length = 0;
  e.onPlantStart(2);
  expect(f.calls.filter((c) => /^bass \d/.test(c))).toEqual([]);
  expect(f.calls.some((c) => /^pad .* v=0\.50$/.test(c))).toBe(true);
  runBars(f, 2, bar);
  expect(e.stage()).toBe('release');
});

test('推高中切回明：低音停、整體低通全開、之後不再呼叫新的層', async () => {
  const f = fake();
  const p = dark();
  const e = new BotanicaEngine(p, f.deps);
  await e.start();
  e.setHeat(0.9);
  e.onPlantStart(1);
  f.sixteenth(0, 0);
  expect(e.stage()).toBe('surge');
  f.calls.length = 0;
  applyMood(p, 'light');
  e.applyParams();
  expect(f.calls).toContain('bass.stop');
  expect(f.calls).toContain('tone 20000');
  expect(e.stage()).toBe('still');
  f.calls.length = 0;
  runBars(f, 4, 1);
  e.onPlantStart(2);
  expect(f.calls.filter((c) => NEW.test(c))).toEqual([]);
});

test('暗：鋼琴句只在推高彈；鐘聲顆粒比明小 6 dB', async () => {
  const f = fake();
  const e = new BotanicaEngine(dark(), f.deps);
  await e.start();
  e.setHeat(0.9);
  e.onPlantStart(1);
  for (let i = 0; i < 200; i++) {
    f.tick(500);
    e.poll();
  }
  expect(f.calls.filter((c) => /^piano /.test(c))).toEqual([]); // 還在醞釀
  // 丁香三個深度都用鐘（押花樹的深度 2 是鋼琴）
  const bells = (params: ReturnType<typeof calm>) => {
    const g = fake();
    const en = new BotanicaEngine(params, g.deps);
    en.onPlantStart(1, '丁香');
    for (let i = 0; i < 60; i++) {
      g.tick(400);
      en.onGrowth(ev(2), '丁香');
    }
    return g.calls
      .filter((c) => /^grain bell/.test(c))
      .map((c) => Number(/db=(-?[\d.]+)/.exec(c)?.[1]));
  };
  const light = bells(calm());
  const dk = bells(dark());
  expect(light.length).toBeGreaterThan(0);
  expect(dk.length).toBe(light.length);
  expect(dk).toEqual(light.map((d) => d - 6));
});

// ── 暗：切碎 ─────────────────────────────────────────────

const chops = (f: ReturnType<typeof fake>) => f.calls.filter((c) => /^chop /.test(c));

test('切碎：醞釀時每小節 1–2 下、推高時每小節 6–10 下，用 glitch／glitchfx／perc', async () => {
  const f = fake();
  const e = new BotanicaEngine(dark(), f.deps);
  await e.start();
  e.setHeat(0.3);
  e.onPlantStart(1);
  f.calls.length = 0;
  runBars(f, 4);
  expect(chops(f).length).toBeGreaterThanOrEqual(4);
  expect(chops(f).length).toBeLessThanOrEqual(8);
  for (const c of chops(f)) expect(c).toMatch(/^chop (glitch|glitchfx|perc)-\d+ db=-12$/);
  e.setHeat(0.9);
  e.onPlantStart(2);
  f.sixteenth(0, 4);
  expect(e.stage()).toBe('surge');
  f.calls.length = 0;
  for (let s = 1; s < 16; s++) f.sixteenth(s, 4);
  runBars(f, 3, 5);
  expect(chops(f).length).toBeGreaterThanOrEqual(3 * 6);
  expect(chops(f).length).toBeLessThanOrEqual(4 * 10);
});

test('切碎：pattern 會重複（前兩個循環一模一樣）', async () => {
  const f = fake();
  const e = new BotanicaEngine(dark(), f.deps);
  await e.start();
  e.setHeat(0.9);
  e.onPlantStart(1);
  const loop = (from: number) => {
    f.calls.length = 0;
    runBars(f, 2, from);
    return chops(f).join('|');
  };
  const first = loop(0); // 第 0 小節線進推高、產生 pattern
  expect(e.stage()).toBe('surge');
  expect(first.length).toBeGreaterThan(0);
  expect(loop(2)).toBe(first);
});

test('切碎：靜與放掉時不發；關掉俳句不影響切碎', async () => {
  const f = fake();
  const p = dark();
  p.trees.enabled = false;
  const e = new BotanicaEngine(p, f.deps);
  await e.start();
  e.setHeat(0);
  runBars(f, 4);
  expect(chops(f)).toEqual([]);
  e.setHeat(0.9);
  e.onPlantStart(1);
  let bar = 4;
  f.sixteenth(0, bar++);
  runBars(f, 2, bar);
  bar += 2;
  expect(chops(f).length).toBeGreaterThan(0);
  while (e.stage() === 'surge' && bar < 40) runBars(f, 1, bar++);
  f.calls.length = 0;
  runBars(f, 6, bar);
  expect(chops(f)).toEqual([]);
});

test('素材沒載好不出聲：不丟錯；載好之後下一個小節線起就響', async () => {
  const f = fake();
  for (const r of ['glitch', 'glitchfx', 'perc'] as const) f.ready.delete(r);
  const e = new BotanicaEngine(dark(), f.deps);
  await e.start();
  e.setHeat(0.9);
  e.onPlantStart(1);
  f.sixteenth(0, 0);
  expect(() => runBars(f, 3, 1)).not.toThrow();
  expect(chops(f)).toEqual([]);
  f.ready.add('glitch');
  runBars(f, 3, 4);
  expect(chops(f).length).toBeGreaterThan(0);
});

test('放掉期間紫羅蘭的鋼琴分解和弦也變小聲（力度減半）', async () => {
  const run = async (toRelease: boolean) => {
    const f = fake();
    const e = new BotanicaEngine(dark(), f.deps);
    await e.start();
    e.setHeat(0.9);
    e.onPlantStart(1);
    let bar = 0;
    f.sixteenth(0, bar++);
    if (toRelease) while (e.stage() === 'surge' && bar < 30) runBars(f, 1, bar++);
    f.tick(5000);
    f.phrases.length = 0;
    e.onPlantStart(2, '紫羅蘭');
    return { stage: e.stage(), v: f.phrases[0]?.map((n) => n.velocity) ?? [] };
  };
  const surge = await run(false);
  const rel = await run(true);
  expect(surge.stage).toBe('surge');
  expect(rel.stage).toBe('release');
  expect(surge.v.length).toBeGreaterThan(0);
  expect(rel.v.length).toBe(surge.v.length);
  for (const x of rel.v) expect(x).toBeLessThanOrEqual(0.2 + 1e-9); // 原本 0.2–0.4，減半後 ≤ 0.2
});

test('安靜登記（從別的引擎切過來）：不綻放、不推熱度，長完的株照樣滿格響', async () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  await e.start();
  f.calls.length = 0;
  const g = info(1).gesture;
  e.adoptPlant(1, 1, g, 1, 0, '押花樹');
  expect(f.calls).toEqual([]);
  expect(e.heat()).toBe(0);
  const hits = () => {
    f.calls.length = 0;
    for (let s = 0; s < 16; s++) f.sixteenth(s);
    return f.calls.filter((c) => c.startsWith('grain ')).length;
  };
  const full = hits();
  expect(full).toBeGreaterThan(2);
  // 剛放開的（長到 0 成）只有兩格
  const f2 = fake();
  const e2 = new BotanicaEngine(calm(), f2.deps);
  await e2.start();
  e2.adoptPlant(2, 1, g, 0, 0, '押花樹');
  f2.calls.length = 0;
  for (let s = 0; s < 16; s++) f2.sixteenth(s);
  expect(f2.calls.filter((c) => c.startsWith('grain ')).length).toBe(2);
});

test('安靜登記：枯到 1 的不登記也不響尾音；不是押花樹的不進合唱', async () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  await e.start();
  const g = info(1).gesture;
  e.adoptPlant(1, 1, g, 1, 1, '押花樹');
  e.adoptPlant(2, 2, g, 1, 0, '草');
  for (let s = 0; s < 16; s++) f.sixteenth(s);
  expect(f.calls.filter((c) => /^(grain|glitch|bloom|pad) /.test(c))).toEqual([]);
});

test('安靜登記之後的枯進度照常熄格、到 1 響一次尾音', async () => {
  const f = fake();
  const e = new BotanicaEngine(calm(), f.deps);
  await e.start();
  e.adoptPlant(1, 1, info(1).gesture, 1, 0.5, '押花樹');
  f.calls.length = 0;
  e.onPlantWither(1, 1, '押花樹');
  expect(f.calls.filter((c) => c.startsWith('glitch')).length).toBe(1);
});
