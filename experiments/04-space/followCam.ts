/**
 * 重播時鏡頭跟著筆尖（spec：docs/superpowers/specs/2026-12-05-exp04-replay-follow-design.md）。
 * 重播開始時把演出檔整理成每一筆的下筆、放開、筆尖路徑；之後任何時間 t 都由 t 和面板參數算出鏡頭，
 * 疊在記錄的鏡頭上。同樣輸入一定同樣結果（掉格、重播幾次都一樣）。純邏輯：不碰 three.js、不碰 DOM。
 */
import type { V3 } from '../../src/growth/branching3d';
import type { PerfEvent } from './performance';

/** 面板「鏡」分頁的「重播時鏡頭跟筆尖」：時間是秒 */
export type FollowCamParams = {
  enabled: boolean;
  /** 推近多少：距離縮到原本的 1 − push（0–0.8） */
  push: number;
  inSec: number;
  outSec: number;
  holdSec: number;
  /** 跟多少：0 = 停在下筆點，1 = 跟著筆尖 */
  follow: number;
  smoothSec: number;
};

export type FollowStroke = {
  no: number;
  /** ms */
  down: number;
  /** ms：lift／finish／remove 最早的；都沒有用檔案結尾 */
  release: number;
  start: V3;
  /** 放開以前（t <= release）的 seg：時間與 b，照時間排好 */
  tips: { t: number; b: V3 }[];
};

/** strokes 照 down 排好；changes＝原始焦點會變的時間點（每一筆的下筆、放開以前的每個 seg），排好、不重複 */
export type FollowPlan = { strokes: FollowStroke[]; changes: number[] };

const lerp3 = (a: V3, b: V3, k: number): V3 => ({
  x: a.x + (b.x - a.x) * k,
  y: a.y + (b.y - a.y) * k,
  z: a.z + (b.z - a.z) * k,
});

/**
 * 整理演出檔。從沒有 finish 就被 remove 的筆（拍手時被當成「捏」的手畫筆）不跟，不放進來。
 */
export function buildFollowPlan(events: readonly PerfEvent[], durationMs: number): FollowPlan {
  // 穩定排序：同時間保持原順序（同 Timeline）
  const sorted = events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.t - b.e.t || a.i - b.i)
    .map((x) => x.e);
  type Acc = FollowStroke & {
    finished: boolean;
    removedEarly: boolean;
    segs: FollowStroke['tips'];
  };
  const byNo = new Map<number, Acc>();
  const order: Acc[] = [];
  for (const e of sorted) {
    if (e.type === 'down') {
      const s: Acc = {
        no: e.s.no,
        down: e.t,
        release: Number.POSITIVE_INFINITY,
        start: e.s.start,
        tips: [],
        segs: [],
        finished: false,
        removedEarly: false,
      };
      byNo.set(s.no, s);
      order.push(s);
      continue;
    }
    if (!('no' in e)) continue;
    const s = byNo.get(e.no);
    if (!s) continue;
    if (e.type === 'seg') s.segs.push({ t: e.t, b: e.b });
    else if (e.type === 'lift' || e.type === 'finish' || e.type === 'remove') {
      if (e.type === 'finish') s.finished = true;
      if (e.type === 'remove' && !s.finished) s.removedEarly = true;
      s.release = Math.min(s.release, e.t);
    }
  }
  const strokes: FollowStroke[] = [];
  for (const s of order) {
    if (s.removedEarly) continue;
    const release = Number.isFinite(s.release) ? s.release : durationMs;
    strokes.push({
      no: s.no,
      down: s.down,
      release,
      start: s.start,
      tips: s.segs.filter((x) => x.t <= release),
    });
  }
  const times = new Set<number>();
  for (const s of strokes) {
    times.add(s.down);
    for (const tip of s.tips) times.add(tip.t);
  }
  return { strokes, changes: [...times].sort((a, b) => a - b) };
}

/** 最後一個 down <= t 的筆的索引；沒有回 -1 */
function lastDownAt(strokes: readonly FollowStroke[], t: number): number {
  let lo = 0;
  let hi = strokes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (strokes[mid].down <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** t 時（含）最後一個筆尖；還沒有 seg 時是下筆點 */
function tipAt(s: FollowStroke, t: number): V3 {
  let lo = 0;
  let hi = s.tips.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s.tips[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo === 0 ? s.start : s.tips[lo - 1].b;
}

/** 原始焦點：在畫的那一筆 lerp(start, 筆尖, follow)；沒在畫時停在上一筆放開那一刻；第一筆以前 null */
export function rawFocusAt(plan: FollowPlan, t: number, follow: number): V3 | null {
  const i = lastDownAt(plan.strokes, t);
  if (i < 0) return null;
  const s = plan.strokes[i];
  return lerp3(s.start, tipAt(s, Math.min(t, s.release)), follow);
}

/** 第一個 > t 的索引 */
function firstAfter(xs: readonly number[], t: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * [t − W/2, t + W/2] 裡 rawFocusAt 的平均（照時間長短加權、略過 null 的部分；全是 null 回 null）；
 * W = 0 時等於 rawFocusAt。原始焦點只在 changes 的時間點變，所以一段一段算，是精確的平均：
 * 換筆時焦點隨 t 連續移過去，不會像取幾個點那樣一格一格跳。
 */
export function focusAt(plan: FollowPlan, t: number, follow: number, smoothSec: number): V3 | null {
  const w = smoothSec * 1000;
  if (w <= 0) return rawFocusAt(plan, t, follow);
  const end = t + w / 2;
  let cur = t - w / 2;
  let i = firstAfter(plan.changes, cur);
  let dur = 0;
  const sum = { x: 0, y: 0, z: 0 };
  while (cur < end) {
    const next = i < plan.changes.length ? Math.min(plan.changes[i], end) : end;
    const f = rawFocusAt(plan, cur, follow);
    if (f) {
      const d = next - cur;
      sum.x += f.x * d;
      sum.y += f.y * d;
      sum.z += f.z * d;
      dur += d;
    }
    cur = next;
    i++;
  }
  return dur === 0 ? null : { x: sum.x / dur, y: sum.y / dur, z: sum.z / dur };
}

// ---------- 推近的程度、結尾時間、合成鏡頭 ----------

export type Pose = { p: V3; target: V3 };

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (x: number) => x * x * (3 - 2 * x);

/** 一段：放開後 holdSec 內又下筆的筆接在一起；start＝第一筆下筆、release＝最後放開 */
type Session = { start: number; release: number };

/** 每份 plan 記住最近一次 holdMs 算出來的段（每格都要用；holdMs 變了才重算）。呼叫的人不能改它 */
const sessionCache = new WeakMap<FollowPlan, { holdMs: number; sessions: readonly Session[] }>();

function sessionsOf(plan: FollowPlan, holdMs: number): readonly Session[] {
  const hit = sessionCache.get(plan);
  if (hit && hit.holdMs === holdMs) return hit.sessions;
  const out: Session[] = [];
  for (const s of plan.strokes) {
    const last = out[out.length - 1];
    if (last && s.down <= last.release + holdMs) last.release = Math.max(last.release, s.release);
    else out.push({ start: s.down, release: s.release });
  }
  sessionCache.set(plan, { holdMs, sessions: out });
  return out;
}

/** 推近的程度 0..1；enabled 為 false 時 0。每一段 rise × (1 − fall)，取所有段的最大 */
export function weightAt(plan: FollowPlan, t: number, prm: FollowCamParams): number {
  if (!prm.enabled) return 0;
  const holdMs = Math.max(0, prm.holdSec * 1000);
  const inMs = Math.max(1, prm.inSec * 1000);
  const outMs = Math.max(1, prm.outSec * 1000);
  let w = 0;
  for (const s of sessionsOf(plan, holdMs)) {
    if (t < s.start) break;
    const rise = smoothstep(clamp01((t - s.start) / inMs));
    const fall = smoothstep(clamp01((t - (s.release + holdMs)) / outMs));
    w = Math.max(w, rise * (1 - fall));
  }
  return w;
}

/** 重播實際播到哪（ms）：max(durationMs, 最後一段的放開 + hold + out)；enabled 為 false 或沒有筆時 durationMs */
export function playEnd(plan: FollowPlan, durationMs: number, prm: FollowCamParams): number {
  if (!prm.enabled) return durationMs;
  const holdMs = Math.max(0, prm.holdSec * 1000);
  const last = sessionsOf(plan, holdMs).at(-1);
  if (!last) return durationMs;
  return Math.max(durationMs, last.release + holdMs + Math.max(1, prm.outSec * 1000));
}

/**
 * 把記錄的鏡頭 base 往 focus 推：注視點 lerp(base.target, focus, w)，視角方向照 base，
 * 距離 max(min(minDist, d0), d0 × (1 − push × w))（本來就比 minDist 近的不往外推）。
 * base 的鏡頭就在注視點上（距離 0）時原樣回傳。
 */
export function followPose(
  base: Pose,
  focus: V3 | null,
  w: number,
  push: number,
  minDist: number,
): Pose {
  const dx = base.p.x - base.target.x;
  const dy = base.p.y - base.target.y;
  const dz = base.p.z - base.target.z;
  const d0 = Math.hypot(dx, dy, dz);
  if (d0 === 0 || w <= 0) return base;
  const target = focus ? lerp3(base.target, focus, w) : base.target;
  const d = Math.max(Math.min(minDist, d0), d0 * (1 - push * w));
  const k = d / d0;
  return { p: { x: target.x + dx * k, y: target.y + dy * k, z: target.z + dz * k }, target };
}

/** main.ts 每格呼叫：這一格的鏡頭、推近的程度、焦點 */
export function followCameraAt(
  plan: FollowPlan,
  base: Pose,
  t: number,
  prm: FollowCamParams,
  minDist: number,
): { pose: Pose; w: number; focus: V3 | null } {
  const w = weightAt(plan, t, prm);
  if (w <= 0) return { pose: base, w: 0, focus: null };
  const focus = focusAt(plan, t, prm.follow, prm.smoothSec);
  return { pose: followPose(base, focus, w, prm.push, minDist), w, focus };
}

/** 中途停下後的退回：w0 在 outSec 內用 smoothstep 降到 0 */
export function settleWeight(w0: number, elapsedMs: number, outSec: number): number {
  const k = clamp01(elapsedMs / Math.max(1, outSec * 1000));
  return k >= 1 ? 0 : w0 * (1 - smoothstep(k));
}
