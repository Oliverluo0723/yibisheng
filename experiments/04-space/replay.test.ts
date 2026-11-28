import { expect, test } from 'vitest';
import { defaultState } from './defaults';
import type { PerfEvent } from './performance';
import { applyGroups, cameraAt, groupsOf, Takeover, Timeline } from './replay';

const v = { x: 0, y: 0, z: 0 };
const seg = (t: number, no: number): PerfEvent => ({
  t,
  type: 'seg',
  no,
  a: v,
  b: v,
  r: 1,
  main: true,
});
const lift = (t: number): PerfEvent => ({ t, type: 'lift', no: 9 });

test('due 照時間給、不重複', () => {
  const tl = new Timeline([lift(0), seg(100, 1), seg(100, 2), lift(250)]);
  expect(tl.due(50)).toHaveLength(1);
  const two = tl.due(100);
  expect(two.map((e) => ('no' in e ? e.no : -1))).toEqual([1, 2]);
  expect(tl.due(100)).toHaveLength(0);
  expect(tl.done).toBe(false);
  expect(tl.due(1000)).toHaveLength(1);
  expect(tl.done).toBe(true);
});

test('takeStroke 拿走那一筆剩下的事件，之後 due 不再給', () => {
  const down: PerfEvent = {
    t: 0,
    type: 'down',
    s: {
      no: 1,
      start: v,
      kind: 0,
      color: '#000000',
      leaf: {} as never,
      stem: {} as never,
      byHand: false,
    },
  };
  const fin: PerfEvent = {
    t: 300,
    type: 'finish',
    no: 1,
    seed: 1,
    heat: 0,
    grow: false,
    normal: v,
  };
  const tl = new Timeline([down, seg(100, 1), seg(200, 1), fin, { t: 400, type: 'witherAll' }]);
  expect(tl.due(100).map((e) => e.type)).toEqual(['down', 'seg']);
  expect(tl.takeStroke(1).map((e) => e.type)).toEqual(['seg', 'finish']);
  expect(tl.due(1000).map((e) => e.type)).toEqual(['witherAll']);
});

test('cameraAt 內插與頭尾', () => {
  const s: [number, number, number, number, number, number, number][] = [
    [0, 0, 0, 0, 0, 0, 0],
    [100, 10, 0, 0, 1, 0, 0],
  ];
  const mid = cameraAt(s, 50);
  expect(mid?.p.x).toBe(5);
  expect(mid?.target.x).toBe(0.5);
  expect(cameraAt(s, -5)?.p.x).toBe(0);
  expect(cameraAt(s, 500)?.p.x).toBe(10);
  expect(cameraAt([], 5)).toBeNull();
});

test('groupsOf 分五類、深拷貝', () => {
  const s = defaultState();
  const g = groupsOf(s, 2);
  expect((g.background as { palette: number }).palette).toBe(2);
  expect('bg' in (g.background as object)).toBe(true);
  (g.effects as { fx: { [k: string]: unknown } }).fx.zzz = 1;
  (g.scene as { space: { [k: string]: unknown } }).space.zzz = 1;
  expect('zzz' in s.fx).toBe(false);
  expect('zzz' in s.space).toBe(false);
  const keys = (x: unknown) => Object.keys(x as object).sort();
  expect(keys(g.shape)).toEqual(
    ['growth', 'grow', 'species', 'arc', 'wither', 'fall', 'leaf', 'stem', 'clap'].sort(),
  );
  expect(keys(g.background)).toEqual(['bg', 'palette']);
  expect(keys(g.effects)).toEqual(['fx', 'listen']);
  expect(keys(g.scene)).toEqual(['space', 'view']);
  expect(keys(g.sound)).toEqual(['sound']);
});

test('applyGroups 寫回、回傳紙色', () => {
  const s = defaultState();
  const g = groupsOf(s, 3);
  (g.effects as { fx: { [k: string]: unknown } }).fx.zzz = 7;
  expect(applyGroups(s, { effects: g.effects })).toBeNull();
  expect((s.fx as unknown as { zzz: number }).zzz).toBe(7);
  expect(applyGroups(s, { background: g.background })).toBe(3);
  expect(applyGroups(s, { sound: g.sound })).toBeNull();
  // 深拷貝：改 snapshot 不影響 state
  (g.effects as { fx: { [k: string]: unknown } }).fx.zzz = 8;
  expect((s.fx as unknown as { zzz: number }).zzz).toBe(7);
});

test('接管：看的人改了背景，之後記錄的背景不套，其他照套', () => {
  const s = defaultState();
  const t = new Takeover();
  t.start(groupsOf(s, 0));
  s.bg.choice = '純色';
  s.bg.solid = '#123456';
  expect(t.check(groupsOf(s, 0))).toEqual(['background']);
  const g = groupsOf(s, 0);
  const out = t.filter({ background: g.background, sound: g.sound });
  expect(Object.keys(out)).toEqual(['sound']);
});

test('接管：形狀類被改不算接管', () => {
  const s = defaultState();
  const t = new Takeover();
  t.start(groupsOf(s, 0));
  s.growth.speed += 1;
  expect(t.check(groupsOf(s, 0))).toEqual([]);
  expect(Object.keys(t.filter({ shape: groupsOf(s, 0).shape }))).toEqual(['shape']);
});

test('接管：套上記錄之後不會被誤認成看的人改的', () => {
  const s = defaultState();
  const t = new Takeover();
  t.start(groupsOf(s, 0));
  const e1 = groupsOf(s, 0);
  (e1.effects as { listen: { gain: number } }).listen.gain = 5;
  const f = t.filter({ effects: e1.effects });
  applyGroups(s, f);
  t.applied(f);
  expect(t.check(groupsOf(s, 0))).toEqual([]);
});

test('每次重播從頭：start 清掉接管', () => {
  const s = defaultState();
  const t = new Takeover();
  t.start(groupsOf(s, 0));
  s.listen.gain += 1;
  expect(t.check(groupsOf(s, 0))).toEqual(['effects']);
  expect(t.taken.has('effects')).toBe(true);
  t.start(groupsOf(s, 0));
  expect(t.taken.size).toBe(0);
  expect(t.check(groupsOf(s, 0))).toEqual([]);
});
