/**
 * 兩隻手（純計算）：每一格影像把偵測結果分給使用者的左手、右手，再各自更新「看到沒、捏著沒」。
 *
 * - 已經在追的手靠位置延續身分（離上一格最近的那個偵測結果），不靠 MediaPipe 的左右標籤；
 *   標籤要連續 LABEL_SWITCH_FRAMES 格都說是另一邊才換。否則標籤閃一格，左手就會被塞進右手。
 * - 新出現的手才看標籤；兩個標籤撞了就看畫面位置（鏡像後右邊那隻是右手）。
 * - 某一格沒看到某隻手：維持原狀 GRACE_MS（還算看到、還算捏著、位置停在最後一點），之後才算不見。
 * - 捏下要連續 PINCH_FRAMES 格；放開照遲滯（高於 up）一格就算，免得收筆更晚。
 *
 * 只在有新影像的那一格呼叫 update()。
 */
import { handNumber } from './fingers';
import {
  grabPoint,
  handScale,
  type Landmark,
  nextPinched,
  type PinchParams,
  palmCenter,
  palmSize,
  pinchRatio,
} from './pinch';

export type Side = 'left' | 'right';

/**
 * 一個偵測結果：lm = 畫面上的關節點（0..1）；world = 3D 關節點（公尺，數手指用，可沒有）；
 * label 是使用者的哪隻手（已經照「左右對調」翻過），不知道是 null。
 */
export type Detection = { lm: Landmark[]; world?: Landmark[]; label: Side | null };

export type HandSide = {
  /** 看到（含寬限期） */
  seen: boolean;
  /** 這一格沒看到、正在寬限期裡（位置與捏是舊的） */
  held: boolean;
  /** 捏著 */
  pinched: boolean;
  /** 捏合比例（除錯 / 調門檻用） */
  ratio: number | null;
  /** 抓點：拇指尖和食指尖的中點，鏡像後 0..1 */
  grabX: number;
  grabY: number;
  /** 比的數字（見 handNumber）；寬限期裡、沒看到是 null */
  fingers: number | null;
  /** 手掌中心（手腕和四個指根的平均），鏡像後 0..1（x 是畫面寬的比例、y 是高的比例） */
  palmX: number;
  palmY: number;
  /** 手掌大小（手腕到食指根，畫面高的比例）；沒看到是 null。認拍手用 */
  palmSize: number | null;
  /** 手在畫面上的放大倍率（越靠近鏡頭越大，見 handScale）；量不出來、沒看到是 null。右手推拉用 */
  scale: number | null;
};

/** 沒看到手之後還維持原狀多久（ms） */
export const GRACE_MS = 180;
/** 捏下要連續幾格 */
export const PINCH_FRAMES = 2;
/** 標籤要連續幾格說是另一邊才換身分 */
export const LABEL_SWITCH_FRAMES = 5;
/** 手掌中心離上一格多遠以內算同一隻手（鏡像後比例座標，x 已乘 aspect） */
export const MATCH_DIST = 0.3;
/** 比位置時，標籤跟這一邊不一致要多算的距離：只在兩邊幾乎一樣近時決定勝負（例如剛換過身分） */
const LABEL_PENALTY = 0.01;

type Track = HandSide & {
  lastSeenMs: number;
  pinchVotes: number;
  labelVotes: number;
};

const fresh = (): Track => ({
  seen: false,
  held: false,
  pinched: false,
  ratio: null,
  grabX: 0.5,
  grabY: 0.5,
  fingers: null,
  palmX: 0.5,
  palmY: 0.5,
  palmSize: null,
  scale: null,
  lastSeenMs: -1e9,
  pinchVotes: 0,
  labelVotes: 0,
});

export type FrameContext = {
  aspect: number;
  params: PinchParams;
};

const other = (s: Side): Side => (s === 'left' ? 'right' : 'left');

export class TwoHands {
  private readonly t: Record<Side, Track> = { left: fresh(), right: fresh() };

  get left(): Readonly<HandSide> {
    return this.t.left;
  }
  get right(): Readonly<HandSide> {
    return this.t.right;
  }

  reset(): void {
    this.t.left = fresh();
    this.t.right = fresh();
  }

  update(dets: readonly Detection[], nowMs: number, ctx: FrameContext): void {
    const got = this.assign(dets.slice(0, 2), ctx.aspect);
    for (const side of ['left', 'right'] as const) this.step(side, got[side], nowMs, ctx);
  }

  /** 把偵測結果分給左右手 */
  private assign(dets: readonly Detection[], aspect: number): Record<Side, Detection | null> {
    const centers = dets.map((d) => palmCenter(d.lm));
    const distTo = (side: Side, k: number): number => {
      const tr = this.t[side];
      const c = centers[k];
      if (!tr.seen || !c) return Number.POSITIVE_INFINITY;
      const label = dets[k]?.label ?? null;
      const penalty = label !== null && label !== side ? LABEL_PENALTY : 0;
      return Math.hypot((c.x - tr.palmX) * aspect, c.y - tr.palmY) + penalty;
    };
    // 1. 已經在追的手：列舉所有一對一配法，配上的越多越好，其次總距離越短越好
    const options: (number | null)[] = [null, ...dets.map((_, k) => k)];
    let best: { l: number | null; r: number | null; n: number; d: number } = {
      l: null,
      r: null,
      n: 0,
      d: 0,
    };
    for (const l of options) {
      for (const r of options) {
        if (l !== null && l === r) continue;
        const dl = l === null ? 0 : distTo('left', l);
        const dr = r === null ? 0 : distTo('right', r);
        if (dl > MATCH_DIST || dr > MATCH_DIST) continue;
        const n = (l === null ? 0 : 1) + (r === null ? 0 : 1);
        if (n > best.n || (n === best.n && dl + dr < best.d)) best = { l, r, n, d: dl + dr };
      }
    }
    const out: Record<Side, Detection | null> = {
      left: best.l === null ? null : (dets[best.l] ?? null),
      right: best.r === null ? null : (dets[best.r] ?? null),
    };
    // 2. 標籤連續好幾格都說是另一邊、而且另一邊空著，才換身分
    for (const side of ['left', 'right'] as const) {
      const d = out[side];
      const tr = this.t[side];
      if (!d) continue;
      if (d.label !== null && d.label !== side) tr.labelVotes++;
      else tr.labelVotes = 0;
      if (tr.labelVotes >= LABEL_SWITCH_FRAMES && !out[other(side)]) {
        out[other(side)] = d;
        out[side] = null;
        tr.labelVotes = 0;
        this.t[other(side)].labelVotes = 0;
      }
    }
    // 3. 沒配到的（新出現的手）：看標籤；撞了或不知道就看畫面位置
    const used = new Set([out.left, out.right]);
    const rest = dets
      .map((d, k) => ({ d, x: centers[k]?.x ?? 0.5 }))
      .filter((e) => !used.has(e.d))
      .sort((a, b) => a.x - b.x);
    const clash = rest.length === 2 && rest[0]?.d.label === rest[1]?.d.label;
    rest.forEach((e, k) => {
      const byPos: Side = clash ? (k === 0 ? 'left' : 'right') : e.x > 0.5 ? 'right' : 'left';
      const want = clash || e.d.label === null ? byPos : e.d.label;
      if (!out[want]) out[want] = e.d;
      else if (!out[other(want)]) out[other(want)] = e.d;
    });
    return out;
  }

  private step(side: Side, det: Detection | null, nowMs: number, ctx: FrameContext): void {
    const s = this.t[side];
    if (!det) {
      if (s.seen && nowMs - s.lastSeenMs <= GRACE_MS) {
        s.held = true;
        s.fingers = null;
        return;
      }
      if (s.seen || s.held) {
        const keep = { grabX: s.grabX, grabY: s.grabY };
        Object.assign(s, fresh(), keep);
      }
      return;
    }
    const { lm } = det;
    const p = ctx.params;
    const ratio = pinchRatio(lm, ctx.aspect);
    if (s.pinched) {
      s.pinched = nextPinched(true, ratio, p);
      s.pinchVotes = 0;
    } else {
      s.pinchVotes = ratio !== null && ratio < p.down ? s.pinchVotes + 1 : 0;
      s.pinched = s.pinchVotes >= PINCH_FRAMES;
      if (s.pinched) s.pinchVotes = 0;
    }
    s.ratio = ratio;
    s.fingers = handNumber(lm, p, ctx.aspect, det.world);
    const g = grabPoint(lm);
    if (g) {
      s.grabX = g.x;
      s.grabY = g.y;
    }
    const pc = palmCenter(lm);
    if (pc) {
      s.palmX = pc.x;
      s.palmY = pc.y;
    }
    s.palmSize = palmSize(lm, ctx.aspect);
    s.scale = handScale(lm, ctx.aspect, det.world);
    s.seen = true;
    s.held = false;
    s.lastSeenMs = nowMs;
  }
}
