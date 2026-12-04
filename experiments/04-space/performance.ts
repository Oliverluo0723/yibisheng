/**
 * 演出的記錄器與檔案格式：把一場現場的動作（下筆、線段、設定、鏡頭）記成事件，
 * 存成檔、讀回來、重播時從任何時間點「停下接著演」。純邏輯：不碰 three.js、不碰 DOM。
 */
import type { V3 } from '../../src/growth/branching3d';
import type { LeafStyle, StemStyle } from './plantView';

export const PERF_FORMAT = 'yibisheng-04-performance';
export type SettingsGroup = 'shape' | 'background' | 'effects' | 'scene' | 'sound';
export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  'shape',
  'background',
  'effects',
  'scene',
  'sound',
];
/** 每一類是一個可以 JSON 的物件 */
export type SettingsSnapshot = Record<SettingsGroup, unknown>;
export type StrokeStart = {
  no: number;
  start: V3;
  kind: number;
  color: string; // '#rrggbb'
  leaf: LeafStyle;
  stem: StemStyle;
  byHand: boolean;
};
export type PerfEvent =
  | { t: number; type: 'down'; s: StrokeStart }
  | { t: number; type: 'seg'; no: number; a: V3; b: V3; r: number; main: boolean }
  | { t: number; type: 'speed'; no: number; v: number }
  | { t: number; type: 'lift'; no: number }
  | {
      t: number;
      type: 'finish';
      no: number;
      seed: number;
      heat: number;
      grow: boolean;
      normal: V3;
    }
  | { t: number; type: 'remove'; no: number }
  | { t: number; type: 'witherAll' }
  | { t: number; type: 'settings'; groups: Partial<SettingsSnapshot> };
/** 去掉 t 的事件（記錄器自己蓋時間） */
export type PerfInput = PerfEvent extends infer E
  ? E extends PerfEvent
    ? Omit<E, 't'>
    : never
  : never;
/** [t, 鏡頭 x, y, z, 注視點 x, y, z] */
export type CameraSample = [number, number, number, number, number, number, number];
export type PerformanceFile = {
  format: typeof PERF_FORMAT;
  version: 1;
  savedAt: number;
  durationMs: number;
  view: { w: number; h: number };
  initial: SettingsSnapshot;
  events: PerfEvent[];
  camera: CameraSample[];
};
export type PerfData = {
  initial: SettingsSnapshot;
  events: readonly PerfEvent[];
  camera: readonly CameraSample[];
  durationMs: number;
  /** 打開的檔：錄的時候的畫面高度（重播時格子大小照它算）；這一場自己的 null（照現在的視窗） */
  viewH: number | null;
};

/** 這些事件屬於某一筆；停下時被立刻做完的筆，它們在 T 之後的事件要移到 T */
const STROKE_TAIL = new Set(['seg', 'speed', 'lift', 'finish', 'remove']);

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
const r3 = (n: number) => Math.round(n * 1e3) / 1e3;
const v4 = (p: V3): V3 => ({ x: r4(p.x), y: r4(p.y), z: r4(p.z) });

function rounded(e: PerfEvent): PerfEvent {
  const t = Math.round(e.t);
  switch (e.type) {
    case 'down':
      return { ...e, t, s: { ...e.s, start: v4(e.s.start) } };
    case 'seg':
      return { ...e, t, a: v4(e.a), b: v4(e.b), r: r5(e.r) };
    case 'speed':
      return { ...e, t, v: r3(e.v) };
    case 'finish':
      return { ...e, t, heat: r3(e.heat), normal: v4(e.normal) };
    default:
      return { ...e, t };
  }
}

function eventNo(e: PerfEvent): number | null {
  if (e.type === 'down') return e.s.no;
  return 'no' in e ? e.no : null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export class PerformanceRecorder {
  private readonly clock: () => number;
  private _mode: 'live' | 'replaying' | 'held' = 'live';
  private origin = 0;
  private initial = emptySnapshot();
  private events: PerfEvent[] = [];
  private cameraSamples: CameraSample[] = [];
  /** 最近一次記下（或停下時畫面上）的各類設定，用來只記有變的 */
  private last = emptySnapshot();
  private fixedDuration = 0;
  private _dirty = false;
  /** 打開的檔的畫面高度；reset 時清掉 */
  private viewH: number | null = null;
  // held
  private heldT = 0;
  private heldNow = 0;
  private heldKeep: readonly number[] = [];
  /** 停下之後的鏡頭：[現在的時鐘, ...] 先放著，cut 時接上 */
  private heldCamera: CameraSample[] = [];

  constructor(now: () => number = () => performance.now()) {
    this.clock = now;
  }

  get mode(): 'live' | 'replaying' | 'held' {
    return this._mode;
  }

  reset(initial: SettingsSnapshot): void {
    this._mode = 'live';
    this.origin = this.clock();
    this.initial = initial;
    this.last = initial;
    this.events = [];
    this.cameraSamples = [];
    this.heldCamera = [];
    this._dirty = false;
    this.viewH = null;
  }

  get durationMs(): number {
    return this._mode === 'live' ? this.clock() - this.origin : this.fixedDuration;
  }

  get strokeCount(): number {
    return this.events.filter((e) => e.type === 'down').length;
  }

  get nextNo(): number {
    let max = 0;
    for (const e of this.events) {
      const no = eventNo(e);
      if (no !== null && no > max) max = no;
    }
    return max + 1;
  }

  get dirty(): boolean {
    return this._dirty;
  }

  markSaved(): void {
    this._dirty = false;
  }

  push(e: PerfInput): void {
    if (this._mode === 'replaying') return;
    if (this._mode === 'held') this.cut();
    this.events.push({ ...e, t: this.clock() - this.origin } as PerfEvent);
    if (e.type === 'settings') this.last = { ...this.last, ...e.groups };
    this._dirty = true;
  }

  camera(p: V3, target: V3): void {
    if (this._mode === 'replaying') return;
    const now = this.clock();
    if (this._mode === 'held') {
      this.heldCamera.push([now, p.x, p.y, p.z, target.x, target.y, target.z]);
      return;
    }
    this.cameraSamples.push([now - this.origin, p.x, p.y, p.z, target.x, target.y, target.z]);
  }

  settings(snap: SettingsSnapshot): void {
    if (this._mode === 'replaying') return;
    const changed = SETTINGS_GROUPS.filter((g) => !same(snap[g], this.last[g]));
    if (changed.length === 0) return;
    if (this._mode === 'held') this.cut();
    const groups: Partial<SettingsSnapshot> = {};
    for (const g of changed) groups[g] = snap[g];
    this.push({ type: 'settings', groups });
  }

  beginReplay(): PerfData {
    if (this._mode === 'live') this.fixedDuration = this.clock() - this.origin;
    // held：整場原本的長度（fixedDuration）不變，暫存的鏡頭丟掉
    this.heldCamera = [];
    this._mode = 'replaying';
    return {
      initial: this.initial,
      events: this.events,
      camera: this.cameraSamples,
      durationMs: this.fixedDuration,
      viewH: this.viewH,
    };
  }

  holdAt(T: number, keep: readonly number[], baseline: SettingsSnapshot): void {
    this._mode = 'held';
    this.heldT = T;
    this.heldNow = this.clock();
    this.heldKeep = keep;
    this.last = baseline;
    this.heldCamera = [];
  }

  load(file: PerformanceFile): void {
    this._mode = 'replaying';
    this.initial = file.initial;
    this.last = file.initial;
    this.events = file.events;
    this.cameraSamples = file.camera;
    this.heldCamera = [];
    this.fixedDuration = file.durationMs;
    this._dirty = false;
    this.viewH = file.view.h > 0 ? file.view.h : null;
  }

  /**
   * 存成檔。pending＝存的那一刻還沒做完的事（還在畫的那一筆的放開、長出來）：只放進檔案的結尾，
   * 記錄本身不動（之後真的放開時照常記），重播到結尾那一筆才會長出來、不會停在半截。
   */
  toFile(
    view: { w: number; h: number },
    savedAt: number,
    pending: readonly PerfInput[] = [],
  ): PerformanceFile {
    const durationMs = Math.round(this.durationMs);
    const tail = pending.map((e) => ({ ...e, t: durationMs }) as PerfEvent);
    return {
      format: PERF_FORMAT,
      version: 1,
      savedAt,
      durationMs,
      view: { w: view.w, h: view.h },
      initial: this.initial,
      events: [...this.events, ...tail].map(rounded),
      camera: downsample(this.cameraSamples),
    };
  }

  /** held 時第一個動作：記錄截到停下的時間點，之後變回 live、時間接著走 */
  private cut(): void {
    const T = this.heldT;
    const keep = new Set(this.heldKeep);
    const kept: PerfEvent[] = [];
    const head: PerfEvent[] = [];
    for (const e of this.events) {
      if (e.t <= T) head.push(e);
      else if (STROKE_TAIL.has(e.type) && keep.has(eventNo(e) ?? -1)) kept.push({ ...e, t: T });
    }
    const baseline: Partial<SettingsSnapshot> = {};
    for (const g of SETTINGS_GROUPS) baseline[g] = this.last[g];
    this.events = [...head, ...kept, { t: T, type: 'settings', groups: baseline }];
    this.origin = this.heldNow - T;
    const cam = this.cameraSamples.filter((c) => c[0] <= T);
    for (const c of this.heldCamera) cam.push([c[0] - this.origin, ...c.slice(1)] as CameraSample);
    this.cameraSamples = cam;
    this.heldCamera = [];
    this._mode = 'live';
    this._dirty = true;
  }
}

function emptySnapshot(): SettingsSnapshot {
  return { shape: {}, background: {}, effects: {}, scene: {}, sound: {} };
}

/**
 * 鏡頭降到每秒約 30 筆：時間切成 1000/30 ms 的格子（從第一筆算起），
 * 每一格留第一個到達的那筆，所以畫格時間有抖動也不會少於每秒 30 筆；最後一筆一定留
 */
function downsample(samples: readonly CameraSample[]): CameraSample[] {
  const out: CameraSample[] = [];
  const slot = 1000 / 30;
  let next = Number.NEGATIVE_INFINITY;
  samples.forEach((c, i) => {
    const isLast = i === samples.length - 1;
    if (c[0] < next && !isLast) return;
    if (next === Number.NEGATIVE_INFINITY) next = c[0];
    next += slot * Math.max(1, Math.floor((c[0] - next) / slot) + 1);
    out.push([Math.round(c[0]), r4(c[1]), r4(c[2]), r4(c[3]), r4(c[4]), r4(c[5]), r4(c[6])]);
  });
  return out;
}

// ---- 讀檔驗證 ----

const bad = (what: string): Error => new Error(`演出檔壞了：${what}`);
const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isV3 = (x: unknown): boolean => isObj(x) && isNum(x.x) && isNum(x.y) && isNum(x.z);

function checkEvent(e: unknown, i: number): PerfEvent {
  if (!isObj(e) || !isNum(e.t) || typeof e.type !== 'string') throw bad(`第 ${i + 1} 個事件`);
  const ok = (cond: boolean): PerfEvent => {
    if (!cond) throw bad(`第 ${i + 1} 個事件（${String(e.type)}）`);
    return e as unknown as PerfEvent;
  };
  switch (e.type) {
    case 'down': {
      const s = e.s;
      return ok(
        isObj(s) &&
          isNum(s.no) &&
          isV3(s.start) &&
          isNum(s.kind) &&
          typeof s.color === 'string' &&
          isObj(s.leaf) &&
          isObj(s.stem) &&
          typeof s.byHand === 'boolean',
      );
    }
    case 'seg':
      return ok(isNum(e.no) && isV3(e.a) && isV3(e.b) && isNum(e.r) && typeof e.main === 'boolean');
    case 'speed':
      return ok(isNum(e.no) && isNum(e.v));
    case 'lift':
    case 'remove':
      return ok(isNum(e.no));
    case 'finish':
      return ok(
        isNum(e.no) &&
          isNum(e.seed) &&
          isNum(e.heat) &&
          typeof e.grow === 'boolean' &&
          isV3(e.normal),
      );
    case 'witherAll':
      return ok(true);
    case 'settings':
      return ok(
        isObj(e.groups) &&
          Object.keys(e.groups).every((k) => SETTINGS_GROUPS.includes(k as SettingsGroup)),
      );
    default:
      throw bad(`不認得的事件「${e.type}」`);
  }
}

/** 驗證讀進來的 JSON；不對就丟出中文訊息的 Error（狀態列直接顯示 message） */
export function parsePerformance(json: unknown): PerformanceFile {
  if (!isObj(json) || json.format !== PERF_FORMAT) throw new Error('這不是 04 的演出檔');
  if (json.version !== 1) throw new Error('這個演出檔的版本比較新，請先更新');
  if (!isNum(json.durationMs)) throw bad('缺少長度');
  if (!isNum(json.savedAt) && json.savedAt !== undefined) throw bad('存檔時間');
  const view = json.view;
  if (!isObj(view) || !isNum(view.w) || !isNum(view.h)) throw bad('缺少畫面大小');
  const initial = json.initial;
  if (!isObj(initial) || !SETTINGS_GROUPS.every((g) => g in initial)) throw bad('缺少起始設定');
  if (!Array.isArray(json.events)) throw bad('缺少事件');
  const events = json.events.map(checkEvent);
  if (!Array.isArray(json.camera)) throw bad('缺少鏡頭');
  for (const c of json.camera) {
    if (!Array.isArray(c) || c.length !== 7 || !c.every(isNum)) throw bad('鏡頭資料');
  }
  return {
    format: PERF_FORMAT,
    version: 1,
    savedAt: isNum(json.savedAt) ? json.savedAt : 0,
    durationMs: json.durationMs,
    view: { w: view.w, h: view.h },
    initial: initial as SettingsSnapshot,
    events,
    camera: json.camera as CameraSample[],
  };
}
