/**
 * 重播的純邏輯：事件時間軸、鏡頭內插、設定五類的取出與寫回、
 * 以及「照原本，碰了就換你」的接管判斷（spec §4.4）。不碰 three.js、不碰 DOM。
 */
import { LEGACY_GROWTH, type V3 } from '../../src/growth/branching3d';
import type { State } from './panel';
import type {
  CameraSample,
  PerfEvent,
  SettingsGroup,
  SettingsSnapshot,
  StrokeStart,
} from './performance';
import { SETTINGS_GROUPS } from './performance';
import type { LeafStyle, StemStyle } from './plantView';

/** 這些事件屬於某一筆 */
const STROKE_TAIL = new Set(['seg', 'speed', 'lift', 'finish', 'remove']);

export class Timeline {
  private readonly events: PerfEvent[];
  private readonly given: boolean[];
  /** 下一個可能還沒給過的位置（前面都給過了） */
  private cursor = 0;

  constructor(events: readonly PerfEvent[]) {
    // 穩定排序：同時間保持原順序
    this.events = events
      .map((e, i) => ({ e, i }))
      .sort((a, b) => a.e.t - b.e.t || a.i - b.i)
      .map((x) => x.e);
    this.given = this.events.map(() => false);
  }

  /** t 以前（含）還沒給過的事件，照順序 */
  due(t: number): PerfEvent[] {
    const out: PerfEvent[] = [];
    for (let i = this.cursor; i < this.events.length; i++) {
      if (this.events[i].t > t) break;
      if (!this.given[i]) {
        this.given[i] = true;
        out.push(this.events[i]);
      }
    }
    this.advance();
    return out;
  }

  get done(): boolean {
    return this.cursor >= this.events.length;
  }

  /** 還沒給過、屬於這一筆（seg、speed、lift、finish、remove）的事件，拿走並回傳 */
  takeStroke(no: number): PerfEvent[] {
    const out: PerfEvent[] = [];
    for (let i = this.cursor; i < this.events.length; i++) {
      const e = this.events[i];
      if (this.given[i] || !STROKE_TAIL.has(e.type)) continue;
      if ('no' in e && e.no === no) {
        this.given[i] = true;
        out.push(e);
      }
    }
    this.advance();
    return out;
  }

  private advance(): void {
    while (this.cursor < this.events.length && this.given[this.cursor]) this.cursor++;
  }
}

/** 線性內插；t 在頭尾之外取頭尾；沒有樣本回 null */
export function cameraAt(
  samples: readonly CameraSample[],
  t: number,
): { p: V3; target: V3 } | null {
  if (samples.length === 0) return null;
  const at = (c: CameraSample) => ({
    p: { x: c[1], y: c[2], z: c[3] },
    target: { x: c[4], y: c[5], z: c[6] },
  });
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (t <= first[0]) return at(first);
  if (t >= last[0]) return at(last);
  // 二分找第一個 > t 的樣本
  let lo = 1;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid][0] > t) hi = mid;
    else lo = mid + 1;
  }
  const a = samples[lo - 1];
  const b = samples[lo];
  const k = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]);
  const m = (i: number) => a[i] + (b[i] - a[i]) * k;
  return { p: { x: m(1), y: m(2), z: m(3) }, target: { x: m(4), y: m(5), z: m(6) } };
}

/** 從 state 和紙色取五類（深拷貝） */
export function groupsOf(s: State, palette: number): SettingsSnapshot {
  return structuredClone({
    shape: {
      growth: s.growth,
      grow: s.grow,
      species: s.species,
      arc: s.arc,
      wither: s.wither,
      fall: s.fall,
      leaf: s.leaf,
      stem: s.stem,
      clap: s.clap,
    },
    background: { bg: s.bg, palette },
    effects: { fx: s.fx, listen: s.listen },
    scene: { view: s.view, space: s.space },
    sound: { sound: s.sound },
  });
}

const isPlain = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** 每一類可以寫回 state 的頂層鍵（跟 groupsOf 一致；background 的 palette 另外回傳） */
const GROUP_KEYS: Record<SettingsGroup, readonly string[]> = {
  shape: ['growth', 'grow', 'species', 'arc', 'wither', 'fall', 'leaf', 'stem', 'clap'],
  background: ['bg'],
  effects: ['fx', 'listen'],
  scene: ['view', 'space'],
  sound: ['sound'],
};

/** 檔案是別人給的：這幾個鍵名一律不碰（不然會寫到 Object.prototype 上） */
const BLOCKED = new Set(['__proto__', 'constructor', 'prototype']);

/** 值的種類：純物件、陣列、null，其餘照 typeof */
const kindOf = (x: unknown): string =>
  x === null ? 'null' : Array.isArray(x) ? 'array' : typeof x;

/**
 * 原地寫入：現有的物件保持同一個（別處握著參照）；陣列與純值直接換成（已深拷貝的）新值。
 * 只寫 host 自己已經有的鍵、而且種類要一樣（物件／陣列／純值的型別）；不合的整個略過、原值留著。
 * 記錄裡沒有的鍵不刪、留著現在的值（舊的檔沒有後來才加的設定，刪了頁面會壞）。
 */
function writeInto(host: Record<string, unknown>, key: string, value: unknown): void {
  if (BLOCKED.has(key) || !Object.hasOwn(host, key)) return;
  const cur = host[key];
  if (kindOf(cur) !== kindOf(value)) return;
  if (isPlain(cur) && isPlain(value)) {
    for (const k of Object.keys(value)) writeInto(cur, k, value[k]);
  } else {
    host[key] = value;
  }
}

/**
 * 層次（reach 等四個設定）出現之前存的演出檔：growth 裡沒有這幾個鍵。照「沒有的鍵留著現在的值」
 * 會套上現在面板的層次，植物就跟錄的時候不一樣；所以缺的補成改版前的長法。
 */
function fillLegacyGrowth(shape: Record<string, unknown>): void {
  const growth = shape.growth;
  if (!isPlain(growth)) return;
  for (const [k, v] of Object.entries(LEGACY_GROWTH)) if (!Object.hasOwn(growth, k)) growth[k] = v;
}

/**
 * 把給的那幾類寫回 state（深拷貝，原地寫入、不換掉現有的物件）；回傳寫進去的紙色（background 有給、
 * 而且 palette 是整數時），否則回 null。不是純物件的類、不認得的鍵、種類不合的值都不寫（壞檔、別人的檔）。
 */
export function applyGroups(s: State, groups: Partial<SettingsSnapshot>): number | null {
  const target = s as unknown as Record<string, unknown>;
  let palette: number | null = null;
  for (const g of SETTINGS_GROUPS) {
    const value = groups[g];
    if (!isPlain(value)) continue;
    const copy = structuredClone(value);
    if (g === 'shape') fillLegacyGrowth(copy);
    if (g === 'background' && Number.isInteger(copy.palette)) palette = copy.palette as number;
    for (const k of GROUP_KEYS[g]) if (Object.hasOwn(copy, k)) writeInto(target, k, copy[k]);
  }
  return palette;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 重播時哪幾類被看的人接管了；形狀類永遠不算（下一次套記錄時蓋回去） */
export class Takeover {
  private lastApplied: Partial<SettingsSnapshot> = {};
  private readonly _taken = new Set<SettingsGroup>();

  get taken(): ReadonlySet<SettingsGroup> {
    return this._taken;
  }

  /** 重播開始：四類都跟記錄；current＝剛套上去的設定 */
  start(current: SettingsSnapshot): void {
    this._taken.clear();
    this.lastApplied = structuredClone(current);
  }

  /** 每 250 ms：跟上次套上去的比，看的人改過的類變成接管；回傳這次新接管的類 */
  check(current: SettingsSnapshot): SettingsGroup[] {
    const fresh: SettingsGroup[] = [];
    for (const g of SETTINGS_GROUPS) {
      if (g === 'shape' || this._taken.has(g)) continue;
      if (!same(current[g], this.lastApplied[g])) {
        this._taken.add(g);
        fresh.push(g);
      }
    }
    return fresh;
  }

  /** 記錄裡的設定事件，濾掉被接管的類 */
  filter(groups: Partial<SettingsSnapshot>): Partial<SettingsSnapshot> {
    const out: Partial<SettingsSnapshot> = {};
    for (const g of SETTINGS_GROUPS) {
      if (g in groups && !this._taken.has(g)) out[g] = groups[g];
    }
    return out;
  }

  /** filter 後真的套上去了：更新「上次套上去的」 */
  applied(groups: Partial<SettingsSnapshot>): void {
    for (const g of SETTINGS_GROUPS) {
      if (g in groups) this.lastApplied[g] = structuredClone(groups[g]);
    }
  }
}

/** 一層的值：fallback 有的鍵，檔案裡種類一樣（數字還要是有限數）才用檔案的，其餘用 fallback；多的鍵不收 */
function sameShape<T extends object>(value: unknown, fallback: T): T {
  const out = { ...fallback } as Record<string, unknown>;
  if (!isPlain(value)) return out as T;
  for (const k of Object.keys(fallback)) {
    if (BLOCKED.has(k) || !Object.hasOwn(value, k)) continue;
    const v = value[k];
    const cur = out[k];
    if (typeof v !== typeof cur || isPlain(v) || Array.isArray(v)) continue;
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    out[k] = v;
  }
  return out as T;
}

/**
 * 檔案是別人給的：一筆的種類、顏色、葉、莖在套進場景前換成安全的值（讀檔時只檢查了形狀）。
 * 種類不是 0..kinds−1 的整數用 0；顏色不是 #rrggbb 用灰；葉、莖只收 fallback 有、種類一樣的鍵。
 */
export function sanitizeStart(
  s: StrokeStart,
  fallback: { leaf: LeafStyle; stem: StemStyle },
  kinds: number,
): StrokeStart {
  return {
    ...s,
    kind: Number.isInteger(s.kind) && s.kind >= 0 && s.kind < kinds ? s.kind : 0,
    color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#808080',
    leaf: sameShape(s.leaf, fallback.leaf),
    stem: sameShape(s.stem, fallback.stem),
  };
}
