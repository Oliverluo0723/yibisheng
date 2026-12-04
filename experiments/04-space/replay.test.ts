import { expect, test } from 'vitest';
import { defaultState } from './defaults';
import type { FxParams } from './effects';
import type { PerfEvent, StrokeStart } from './performance';
import { applyGroups, cameraAt, groupsOf, sanitizeStart, Takeover, Timeline } from './replay';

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
  (g.effects as { fx: FxParams }).fx.rgb.amount = 7;
  expect(applyGroups(s, { effects: g.effects })).toBeNull();
  expect(s.fx.rgb.amount).toBe(7);
  expect(applyGroups(s, { background: g.background })).toBe(3);
  expect(applyGroups(s, { sound: g.sound })).toBeNull();
  // 深拷貝：改 snapshot 不影響 state
  (g.effects as { fx: FxParams }).fx.rgb.amount = 8;
  expect(s.fx.rgb.amount).toBe(7);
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

test('applyGroups 原地寫入、物件還是同一個', () => {
  const s = defaultState();
  const refs = { fx: s.fx, sound: s.sound, ritual: s.sound.ritual, clap: s.clap, bg: s.bg };
  const g = groupsOf(s, 1);
  (g.effects as { fx: FxParams }).fx.rgb.amount = 9;
  (g.sound as { sound: { volume: number } }).sound.volume = 0.123;
  (g.shape as { clap: { speed: number } }).clap.speed = 4;
  (g.background as { bg: { solid: string } }).bg.solid = '#abcdef';
  applyGroups(s, g);
  expect(s.fx).toBe(refs.fx);
  expect(s.sound).toBe(refs.sound);
  expect(s.sound.ritual).toBe(refs.ritual);
  expect(s.clap).toBe(refs.clap);
  expect(s.bg).toBe(refs.bg);
  expect(s.fx.rgb.amount).toBe(9);
  expect(s.sound.volume).toBe(0.123);
  expect(s.clap.speed).toBe(4);
  expect(s.bg.solid).toBe('#abcdef');
  // 深拷貝：之後改 snapshot 不影響 state
  (g.sound as { sound: { volume: number } }).sound.volume = 0.9;
  expect(s.sound.volume).toBe(0.123);
});

test('cameraAt 三筆以上，在第二、三筆之間內插', () => {
  const s: [number, number, number, number, number, number, number][] = [
    [0, 0, 0, 0, 0, 0, 0],
    [100, 10, 0, 0, 0, 0, 0],
    [200, 30, 0, 0, 0, 0, 0],
  ];
  expect(cameraAt(s, 150)?.p.x).toBe(20);
});

test('Timeline 沒排好的輸入：照 t 排，同 t 保持原順序', () => {
  const tl = new Timeline([seg(100, 1), lift(0), seg(100, 2), seg(100, 3)]);
  const out = tl.due(100);
  expect(out.map((e) => e.type)).toEqual(['lift', 'seg', 'seg', 'seg']);
  expect(out.slice(1).map((e) => ('no' in e ? e.no : -1))).toEqual([1, 2, 3]);
});

test('壞檔不能污染原型', () => {
  const s = defaultState();
  const bad = [
    '{"effects":{"fx":{"__proto__":{"polluted":1}}}}',
    '{"effects":{"__proto__":{"polluted":1}}}',
    '{"__proto__":{"polluted":1}}',
    '{"scene":{"view":{"constructor":{"prototype":{"polluted":1}}}}}',
    '{"sound":{"sound":{"prototype":{"polluted":1}}}}',
  ];
  for (const json of bad) applyGroups(s, JSON.parse(json));
  expect(({} as { polluted?: number }).polluted).toBeUndefined();
  expect((Object.prototype as { polluted?: number }).polluted).toBeUndefined();
  expect(Object.hasOwn(s.fx, '__proto__')).toBe(false);
  expect(typeof s.view.constructor).toBe('function');
});

test('型別不對的值不寫', () => {
  const s = defaultState();
  const bg = s.bg;
  const before = structuredClone(s.bg);
  expect(applyGroups(s, JSON.parse('{"background":{}}'))).toBeNull();
  expect(s.bg).toBe(bg);
  expect(s.bg).toEqual(before);
  applyGroups(s, JSON.parse('{"background":{"bg":5,"palette":2}}'));
  expect(s.bg).toBe(bg);
  expect(s.bg).toEqual(before);
  // 純值的型別不同也不寫，旁邊的鍵照寫
  applyGroups(s, JSON.parse('{"effects":{"listen":{"gain":"loud"}}}'));
  expect(typeof s.listen.gain).toBe('number');
  const vol = s.sound.volume;
  applyGroups(s, JSON.parse('{"sound":{"sound":{"volume":{"x":1}}}}'));
  expect(s.sound.volume).toBe(vol);
  // 不是物件的類整個不理
  const fx = structuredClone(s.fx);
  applyGroups(s, { effects: 5 as unknown as object });
  applyGroups(s, { effects: [1, 2] as unknown as object });
  applyGroups(s, { effects: null as unknown as object });
  expect(s.fx).toEqual(fx);
});

test('不認得的鍵不寫', () => {
  const s = defaultState();
  applyGroups(s, JSON.parse('{"effects":{"fx":{"zzz":1},"bogus":{"a":1}}}'));
  expect('zzz' in s.fx).toBe(false);
  expect('bogus' in s).toBe(false);
  // 別類的鍵不能借道寫進來（shape 裡塞 bg 不算背景）
  const choice = s.bg.choice;
  applyGroups(s, JSON.parse('{"shape":{"bg":{"choice":"x"}}}'));
  expect(s.bg.choice).toBe(choice);
});

test('檔案裡沒有的鍵留著現在的值', () => {
  const s = defaultState();
  const extras = s.sound.ritual.extras;
  const g = groupsOf(s, 0);
  // 舊的檔：那時還沒有這個設定
  delete (g.sound as { sound: { ritual: { [k: string]: unknown } } }).sound.ritual.extras;
  (g.sound as { sound: { volume: number } }).sound.volume = 0.321;
  applyGroups(s, g);
  expect(s.sound.ritual.extras).toBe(extras);
  expect(s.sound.volume).toBe(0.321);
});

test('跟筆鏡頭的設定不在演出檔的任何一類', () => {
  const s = defaultState();
  expect(JSON.stringify(groupsOf(s, 0))).not.toContain('followCam');
  const before = structuredClone(s.followCam);
  const other = defaultState();
  other.view.fog = 0.3;
  applyGroups(s, { scene: groupsOf(other, 0).scene });
  expect(s.followCam).toEqual(before);
});

test('檔案裡一筆的種類、顏色、葉、莖不對時換成安全的值', () => {
  const d = defaultState();
  const fallback = { leaf: d.leaf, stem: d.stem };
  const bad = {
    no: 3,
    start: { x: 1, y: 2, z: 3 },
    kind: 99,
    color: 'red; nope',
    leaf: { size: 'big', curl: 0.3, extra: 1 },
    stem: null,
    byHand: false,
  } as unknown as StrokeStart;
  const s = sanitizeStart(bad, fallback, 5);
  expect(s.kind).toBe(0);
  expect(s.color).toBe('#808080');
  expect(s.leaf).toEqual({ ...d.leaf, curl: 0.3 });
  expect(s.stem).toEqual(d.stem);
  expect(s.no).toBe(3);
  expect(s.start).toEqual({ x: 1, y: 2, z: 3 });
});

test('檔案裡一筆的值都對時原樣保留', () => {
  const d = defaultState();
  const good: StrokeStart = {
    no: 1,
    start: { x: 0, y: 0, z: 0 },
    kind: 2,
    color: '#A1b2C3',
    leaf: { ...d.leaf, size: d.leaf.size * 2 },
    stem: { ...d.stem },
    byHand: true,
  };
  expect(sanitizeStart(good, { leaf: d.leaf, stem: d.stem }, 5)).toEqual(good);
  expect(sanitizeStart({ ...good, kind: 1.5 }, { leaf: d.leaf, stem: d.stem }, 5).kind).toBe(0);
});

test('舊的演出檔沒有層次的設定：套用時補成改版前的長法，植物才會跟錄的時候一樣', () => {
  const s = defaultState();
  expect(s.growth.reach).toBeGreaterThan(0);
  const old = groupsOf(s, 0);
  const growth = (old.shape as { growth: Record<string, unknown> }).growth;
  growth.speed = 0.12;
  for (const k of ['reach', 'reachDecay', 'stagger', 'leafTaper']) delete growth[k];
  applyGroups(s, { shape: old.shape });
  expect(s.growth).toMatchObject({
    speed: 0.12,
    reach: 0,
    reachDecay: 1,
    stagger: 0,
    leafTaper: 0,
  });
  // 給的那份不被改到
  expect('reach' in growth).toBe(false);
});

test('新的演出檔有層次的設定：照檔案的', () => {
  const s = defaultState();
  const g = groupsOf(s, 0);
  (g.shape as { growth: { reach: number } }).growth.reach = 0.77;
  s.growth.reach = 0.1;
  applyGroups(s, { shape: g.shape });
  expect(s.growth.reach).toBe(0.77);
});

test('只套別類的設定時，層次的設定不動', () => {
  const s = defaultState();
  const before = s.growth.reach;
  applyGroups(s, { sound: groupsOf(s, 0).sound });
  expect(s.growth.reach).toBe(before);
});
