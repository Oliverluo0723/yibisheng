import { describe, expect, test } from 'vitest';
import {
  PERF_FORMAT,
  type PerfInput,
  type PerformanceFile,
  PerformanceRecorder,
  parsePerformance,
  SETTINGS_GROUPS,
  type SettingsSnapshot,
} from './performance';

const snap = (tag: string): SettingsSnapshot => ({
  shape: { tag },
  background: { tag },
  effects: { tag },
  scene: { tag },
  sound: { tag },
});

const v = (x = 0, y = 0, z = 0) => ({ x, y, z });
const style = { leaf: {} as never, stem: {} as never };
const down = (no: number): PerfInput => ({
  type: 'down',
  s: { no, start: v(), kind: 0, color: '#aabbcc', byHand: true, ...style },
});
const seg = (no: number, ax = 0, r = 1): PerfInput => ({
  type: 'seg',
  no,
  a: v(ax),
  b: v(1),
  r,
  main: true,
});
const lift = (no: number): PerfInput => ({ type: 'lift', no });
const finish = (no: number): PerfInput => ({
  type: 'finish',
  no,
  seed: 1,
  heat: 0.5,
  grow: true,
  normal: v(0, 1, 0),
});

function make() {
  let now = 0;
  const rec = new PerformanceRecorder(() => now);
  return {
    rec,
    at: (t: number) => {
      now = t;
    },
  };
}

/** 一場 0..10000：down@1000、finish@8000，之後 beginReplay（now=10000） */
function tenSeconds() {
  const h = make();
  h.at(0);
  h.rec.reset(snap('a'));
  h.at(1000);
  h.rec.push(down(1));
  h.at(8000);
  h.rec.push(finish(1));
  h.at(10000);
  h.rec.beginReplay();
  return h;
}

const goodFile = (): PerformanceFile => {
  const h = make();
  h.rec.reset(snap('a'));
  h.at(100);
  h.rec.push(down(1));
  h.rec.camera(v(1, 2, 3), v());
  h.at(200);
  return h.rec.toFile({ w: 10, h: 10 }, 5);
};

describe('PerformanceRecorder', () => {
  test('reset 之後從 0 記，時間蓋上去', () => {
    const h = make();
    h.at(1000);
    h.rec.reset(snap('a'));
    h.at(1500);
    h.rec.push(down(1));
    h.at(1600);
    h.rec.push(seg(1));
    h.at(2000);
    const data = h.rec.beginReplay();
    expect(data.events.map((e) => e.t)).toEqual([500, 600]);
    expect(data.durationMs).toBe(1000);
  });

  test('設定只記變的那幾類', () => {
    const h = make();
    h.rec.reset(snap('a'));
    h.rec.settings(snap('a'));
    expect(h.rec.beginReplay().events).toHaveLength(0);
    h.rec.reset(snap('a'));
    h.rec.settings({ ...snap('a'), sound: { tag: 'b' } });
    const ev = h.rec.beginReplay().events;
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ type: 'settings', groups: { sound: { tag: 'b' } } });
    expect(Object.keys((ev[0] as { groups: object }).groups)).toEqual(['sound']);
  });

  test('replaying 時什麼都不記', () => {
    const { rec } = tenSeconds();
    expect(rec.mode).toBe('replaying');
    const before = rec.toFile({ w: 1, h: 1 }, 0);
    rec.push(down(2));
    rec.camera(v(1), v());
    rec.settings(snap('z'));
    const after = rec.toFile({ w: 1, h: 1 }, 0);
    expect(after.events).toHaveLength(before.events.length);
    expect(after.camera).toHaveLength(before.camera.length);
  });

  test('停下之後沒動作：記錄完整、durationMs 是整場', () => {
    const h = tenSeconds();
    h.at(50000);
    h.rec.holdAt(4000, [], snap('a'));
    h.rec.camera(v(1), v());
    expect(h.rec.mode).toBe('held');
    expect(h.rec.durationMs).toBe(10000);
    const f = h.rec.toFile({ w: 1, h: 1 }, 0);
    expect(f.events).toHaveLength(2);
    expect(f.camera).toHaveLength(0);
  });

  test('停下後第一個動作：截到 T、補一個全部設定、時間接著走', () => {
    const h = tenSeconds();
    h.at(50000);
    h.rec.holdAt(4000, [], snap('a'));
    h.at(52000);
    h.rec.push(down(2));
    expect(h.rec.mode).toBe('live');
    const ev = h.rec.toFile({ w: 1, h: 1 }, 0).events;
    expect(ev.map((e) => [e.type, e.t])).toEqual([
      ['down', 1000],
      ['settings', 4000],
      ['down', 6000],
    ]);
    const s = ev[1] as Extract<(typeof ev)[number], { type: 'settings' }>;
    expect(Object.keys(s.groups).sort()).toEqual([...SETTINGS_GROUPS].sort());
    expect(s.groups).toEqual(snap('a'));
  });

  test('停下後第一個動作：停下時的鏡頭暫存接在 T 之後', () => {
    const h = make();
    h.rec.reset(snap('a'));
    for (const t of [0, 1000, 5000]) {
      h.at(t);
      h.rec.camera(v(t), v());
    }
    h.at(10000);
    h.rec.beginReplay();
    h.at(20000);
    h.rec.holdAt(2000, [], snap('a'));
    h.at(20100);
    h.rec.camera(v(7), v());
    h.at(21000);
    h.rec.push(down(1));
    const cam = h.rec.toFile({ w: 1, h: 1 }, 0).camera;
    expect(cam.map((c) => c[0])).toEqual([0, 1000, 2100]);
  });

  test('停在一筆中間：那一筆剩下的事件移到停下的時間', () => {
    const h = make();
    h.rec.reset(snap('a'));
    h.at(1000);
    h.rec.push(down(1));
    h.at(3000);
    h.rec.push(seg(1));
    h.at(5000);
    h.rec.push(seg(1));
    h.at(6000);
    h.rec.push(finish(1));
    h.at(7000);
    h.rec.beginReplay();
    h.rec.holdAt(4000, [1], snap('a'));
    h.rec.push(down(2));
    const ev = h.rec.toFile({ w: 1, h: 1 }, 0).events;
    const no1 = ev.filter((e) => (e.type === 'down' ? e.s.no : 'no' in e ? e.no : -1) === 1);
    expect(no1.map((e) => [e.type, e.t])).toEqual([
      ['down', 1000],
      ['seg', 3000],
      ['seg', 4000],
      ['finish', 4000],
    ]);
  });

  test('停在一筆中間：那一筆之後的 remove 也移到 T', () => {
    const h = make();
    h.rec.reset(snap('a'));
    h.at(1000);
    h.rec.push(down(1));
    h.at(5000);
    h.rec.push(finish(1));
    h.at(6000);
    h.rec.push({ type: 'remove', no: 1 });
    h.at(7000);
    h.rec.beginReplay();
    h.rec.holdAt(4000, [1], snap('a'));
    h.rec.push(down(2));
    const ev = h.rec.toFile({ w: 1, h: 1 }, 0).events;
    expect(ev.filter((e) => e.type === 'remove').map((e) => e.t)).toEqual([4000]);
  });

  test('held 時設定變了也算第一個動作', () => {
    const h = tenSeconds();
    h.rec.holdAt(4000, [], snap('a'));
    h.rec.settings(snap('a'));
    expect(h.rec.mode).toBe('held');
    h.rec.settings({ ...snap('a'), effects: { tag: 'c' } });
    expect(h.rec.mode).toBe('live');
    const ev = h.rec.toFile({ w: 1, h: 1 }, 0).events;
    expect(ev.map((e) => e.type)).toEqual(['down', 'settings', 'settings']);
    expect(ev.some((e) => e.type === 'finish')).toBe(false);
  });

  test('再按重播：丟掉暫存的鏡頭', () => {
    const h = tenSeconds();
    h.rec.holdAt(4000, [], snap('a'));
    h.rec.camera(v(1), v());
    h.rec.camera(v(2), v());
    h.rec.camera(v(3), v());
    const data = h.rec.beginReplay();
    expect(data.camera).toHaveLength(0);
    expect(data.events).toHaveLength(2);
    expect(data.durationMs).toBe(10000);
    expect(h.rec.mode).toBe('replaying');
  });

  test('load 之後 beginReplay 回傳檔案裡的那一場', () => {
    const h = make();
    const f = goodFile();
    h.at(99999);
    h.rec.load(f);
    expect(h.rec.mode).toBe('replaying');
    expect(h.rec.beginReplay().durationMs).toBe(f.durationMs);
  });

  test('dirty：reset、load、markSaved 後是 false；push 後是 true', () => {
    const h = make();
    h.rec.reset(snap('a'));
    expect(h.rec.dirty).toBe(false);
    h.rec.push(down(1));
    expect(h.rec.dirty).toBe(true);
    h.rec.markSaved();
    expect(h.rec.dirty).toBe(false);
    h.rec.push(lift(1));
    h.rec.load(goodFile());
    expect(h.rec.dirty).toBe(false);
  });

  test('nextNo', () => {
    const h = make();
    h.rec.reset(snap('a'));
    expect(h.rec.nextNo).toBe(1);
    h.rec.push(down(3));
    h.rec.push(down(7));
    expect(h.rec.nextNo).toBe(8);
    expect(h.rec.strokeCount).toBe(2);
    const f = goodFile();
    f.events = [
      {
        t: 1,
        type: 'down',
        s: { no: 5, start: v(), kind: 0, color: '#000000', byHand: true, ...style },
      },
    ];
    h.rec.load(f);
    expect(h.rec.nextNo).toBe(6);
  });

  test('存檔的數字取過位數、檔頭對', () => {
    const h = make();
    h.rec.reset(snap('a'));
    h.at(100.6);
    h.rec.push(seg(1, 0.123456789, 0.00123456));
    h.at(200);
    const f = h.rec.toFile({ w: 800, h: 600 }, 12345);
    const e = f.events[0] as Extract<(typeof f.events)[number], { type: 'seg' }>;
    expect(e.a.x).toBe(0.1235);
    expect(e.r).toBe(0.00123);
    expect(e.t).toBe(101);
    expect(f.format).toBe(PERF_FORMAT);
    expect(f.version).toBe(1);
    expect(f.view).toEqual({ w: 800, h: 600 });
    expect(f.savedAt).toBe(12345);
    expect(f.durationMs).toBe(200);
  });

  test('十分鐘的鏡頭存檔時降到每秒 30 筆', () => {
    const h = make();
    h.rec.reset(snap('a'));
    let last = 0;
    for (let i = 0; i < 36000; i++) {
      last = i * 16.67;
      h.at(last);
      h.rec.camera(v(i), v());
    }
    const cam = h.rec.toFile({ w: 1, h: 1 }, 0).camera;
    expect(cam.length).toBeGreaterThan(17900);
    expect(cam.length).toBeLessThan(18100);
    expect(cam[cam.length - 1][0]).toBe(Math.round(last));
  });

  test.each([
    ['gap 交替 16.2 與 16.4', (i: number) => (i % 2 ? 16.4 : 16.2)],
    [
      '隨機 gap 15.5–17.5（固定種子）',
      (() => {
        let s = 12345;
        return () => {
          s = (s * 1664525 + 1013904223) % 4294967296;
          return 15.5 + 2 * (s / 4294967296);
        };
      })(),
    ],
  ])('畫格時間有抖動時仍至少每秒 30 筆：%s', (_name, gap) => {
    const h = make();
    h.rec.reset(snap('a'));
    let t = 0;
    for (let i = 0; t < 20000; i++) {
      h.at(t);
      h.rec.camera(v(i), v());
      t += gap(i);
    }
    const n = h.rec.toFile({ w: 1, h: 1 }, 0).camera.length;
    expect(n).toBeGreaterThanOrEqual(30 * 20);
    expect(n).toBeLessThanOrEqual(31 * 20 + 1);
  });

  test('存了再讀回來一樣', () => {
    const h = make();
    h.rec.reset(snap('a'));
    h.at(100);
    h.rec.push(down(1));
    h.rec.push(seg(1, 0.5));
    h.rec.push({ type: 'speed', no: 1, v: 0.1234567 });
    h.rec.push(lift(1));
    h.rec.push(finish(1));
    h.rec.push({ type: 'witherAll' });
    h.rec.push({ type: 'remove', no: 1 });
    h.rec.settings({ ...snap('a'), scene: { tag: 'q' } });
    h.rec.camera(v(1, 2, 3), v(4, 5, 6));
    h.at(300);
    const f = h.rec.toFile({ w: 5, h: 5 }, 9);
    const back = parsePerformance(JSON.parse(JSON.stringify(f)));
    expect(back.events).toEqual(f.events);
    expect(back.camera).toEqual(f.camera);
    expect(back.initial).toEqual(f.initial);
  });
});

describe('parsePerformance', () => {
  test.each([
    ['不是物件', 42],
    ['別的格式', { format: 'something-else', version: 1 }],
    ['新版本', { format: PERF_FORMAT, version: 2 }],
    [
      '沒有 events',
      {
        format: PERF_FORMAT,
        version: 1,
        durationMs: 10,
        view: { w: 1, h: 1 },
        initial: {},
        camera: [],
      },
    ],
    ['事件壞掉', { ...goodFile(), events: [{ t: 'x', type: 'down' }] }],
    ['不認得的事件', { ...goodFile(), events: [{ t: 1, type: 'explode' }] }],
    ['鏡頭壞掉', { ...goodFile(), camera: [[1, 2, 3]] }],
  ])('壞檔與別的格式被拒：%s', (_name, json) => {
    expect(() => parsePerformance(json)).toThrow();
  });

  test('訊息直接給人看', () => {
    expect(() => parsePerformance({ format: PERF_FORMAT, version: 2 })).toThrow('版本');
    expect(() => parsePerformance({ format: 'x', version: 1 })).toThrow('不是 04 的演出檔');
  });

  test('好檔通過', () => {
    expect(parsePerformance(JSON.parse(JSON.stringify(goodFile())))).toEqual(goodFile());
  });
});

test('存檔時還在畫的那一筆：檔案結尾補上放開與長出來，記錄本身不動', () => {
  const h = make();
  h.at(0);
  h.rec.reset(snap('a'));
  h.at(1000);
  h.rec.push(down(1));
  h.at(1500);
  h.rec.push(seg(1));
  h.at(2000);
  const f = h.rec.toFile({ w: 1, h: 1 }, 0, [lift(1), finish(1)]);
  const tail = f.events.slice(-2);
  expect(tail.map((e) => [e.t, e.type])).toEqual([
    [2000, 'lift'],
    [2000, 'finish'],
  ]);
  expect(f.durationMs).toBe(2000);
  // 記錄本身沒有被補：再存一次、不給 pending，就沒有那兩個
  const again = h.rec.toFile({ w: 1, h: 1 }, 0);
  expect(again.events.some((e) => e.type === 'finish')).toBe(false);
});

test('打開的檔重播時帶著錄的時候的畫面高度；這一場自己的沒有', () => {
  const h = make();
  h.rec.reset(snap('a'));
  h.at(100);
  h.rec.push(down(1));
  h.at(200);
  const f = h.rec.toFile({ w: 800, h: 600 }, 0);
  expect(h.rec.beginReplay().viewH).toBeNull();
  h.rec.load(f);
  expect(h.rec.beginReplay().viewH).toBe(600);
  h.rec.reset(snap('b'));
  expect(h.rec.beginReplay().viewH).toBeNull();
});
