/**
 * 拋棄式草稿：從兩隻手的手掌位置認「拍手」和「雙手往下壓」。純計算，不碰畫面。
 * 試完就刪；要留的話另外寫進 src/input。
 *
 * 單位：位置是相機畫面高的比例（x 已乘 aspect），size = 手掌大小（手腕到食指根）。
 * 兩手距離、移動量都除以手掌大小，手離鏡頭遠近就不影響。
 */
export type Palm = { x: number; y: number; size: number };

export type ClapConfig = {
  /** 靠攏速度至少多少（手掌 / 秒） */
  speed: number;
  /** 這一下至少靠近了多少（手掌） */
  travel: number;
  /** 兩手多近算合起來（手掌） */
  closeGap: number;
  /** 追丟前兩手至少要這麼近，才算「正要合起來」（手掌） */
  nearGap: number;
};

export const defaultClap = (): ClapConfig => ({ speed: 6, travel: 1, closeGap: 0.9, nearGap: 2.2 });

/** 一次靠攏的結果：fired = 算拍手；how = 看到合起來，或靠攏途中追丟 */
export type ClapResult = {
  fired: boolean;
  how: 'touch' | 'lost';
  speed: number;
  travel: number;
};

/** 往回看多久的距離紀錄（ms） */
const WINDOW_MS = 350;
/** 算速度時兩個取樣至少隔多久（ms）：隔太近，關節點抖一下就是很大的速度 */
const SPEED_SPAN_MS = 50;
/** 兩手都看到之後多久沒再同時看到，才算追丟（ms） */
const LOST_MS = 40;
/** 追丟之後超過這麼久就不算了（ms） */
const LOST_MAX_MS = 250;
/** 認到之後多久不再認（ms） */
const CLAP_QUIET_MS = 500;

export class ClapDetector {
  private hist: { t: number; gap: number }[] = [];
  private quietUntil = 0;
  /** 合起來之後要先分開才會再認下一次 */
  private armed = true;

  /** 目前兩手距離（手掌）；沒同時看到兩隻手是 null */
  gap: number | null = null;

  /** 每算完一格影像呼叫。一次靠攏結束時回傳結果（算或不算都回），其他時候 null */
  frame(t: number, palms: readonly Palm[], cfg: ClapConfig): ClapResult | null {
    const both = palms.length === 2;
    if (both) {
      const [a, b] = palms as [Palm, Palm];
      this.gap = Math.hypot(a.x - b.x, a.y - b.y) / ((a.size + b.size) / 2);
      this.hist.push({ t, gap: this.gap });
      if (!this.armed && this.gap > cfg.closeGap + 0.6) this.armed = true;
    } else this.gap = null;
    while (this.hist.length > 0 && t - (this.hist[0]?.t ?? t) > WINDOW_MS) this.hist.shift();
    const last = this.hist[this.hist.length - 1];
    if (!last || this.hist.length < 2 || !this.armed || t < this.quietUntil) return null;

    let widest = last.gap;
    let lowest = last.gap;
    let speed = 0;
    for (let i = 0; i < this.hist.length; i++) {
      const a = this.hist[i];
      if (!a) continue;
      widest = Math.max(widest, a.gap);
      lowest = Math.min(lowest, a.gap);
      for (let j = i + 1; j < this.hist.length; j++) {
        const b = this.hist[j];
        if (!b || b.t - a.t < SPEED_SPAN_MS) continue;
        speed = Math.max(speed, ((a.gap - b.gap) / (b.t - a.t)) * 1000);
      }
    }
    const travel = widest - last.gap;
    const since = t - last.t;
    const touch = both && last.gap <= cfg.closeGap;
    // 追丟：最後看到的那一格是這段裡最近的（還在靠攏），而且已經夠近
    const lost =
      !both &&
      since >= LOST_MS &&
      since <= LOST_MAX_MS &&
      last.gap <= cfg.nearGap &&
      last.gap <= lowest + 0.15;
    if (!touch && !lost) return null;
    // 沒怎麼動就不是一次靠攏（例如兩手本來就靠著）
    if (travel < 0.5) {
      if (touch) this.armed = false;
      return null;
    }
    const fired = speed >= cfg.speed && travel >= cfg.travel;
    this.hist = [];
    this.armed = false;
    if (fired) this.quietUntil = t + CLAP_QUIET_MS;
    return { fired, how: touch ? 'touch' : 'lost', speed, travel };
  }

  reset(): void {
    this.hist = [];
    this.armed = true;
    this.quietUntil = 0;
    this.gap = null;
  }
}

export type PressConfig = {
  /** 兩隻手各自至少往下多少（手掌） */
  travel: number;
  /** 要在多久之內（ms） */
  withinMs: number;
  /** 兩手至少隔多開（手掌）：太近是拍手，不是往下壓 */
  minGap: number;
};

export const defaultPress = (): PressConfig => ({ travel: 2.5, withinMs: 700, minGap: 1.5 });

const PRESS_QUIET_MS = 800;

export class PressDetector {
  private hist: { t: number; ya: number; yb: number }[] = [];
  private quietUntil = 0;

  /** 目前兩隻手在時間窗內各往下了多少（手掌），取小的那個；除錯用 */
  travel = 0;

  /**
   * 每算完一格影像呼叫。ok = 這一格兩隻手的姿勢符合（沒在捏、手張開，由外面判斷）。
   * 回傳 true = 認到一次往下壓。
   */
  frame(t: number, palms: readonly Palm[], ok: boolean, cfg: PressConfig): boolean {
    this.travel = 0;
    if (palms.length !== 2 || !ok) {
      // 姿勢不對就重新算；只是一格沒看到（追丟）就先留著紀錄
      if (!ok) this.hist = [];
      return false;
    }
    // 照畫面左右排，兩隻手才不會前後格對調
    const [a, b] = [...palms].sort((p, q) => p.x - q.x) as [Palm, Palm];
    const size = (a.size + b.size) / 2;
    if (Math.hypot(a.x - b.x, a.y - b.y) / size < cfg.minGap) {
      this.hist = [];
      return false;
    }
    this.hist.push({ t, ya: a.y, yb: b.y });
    while (this.hist.length > 0 && t - (this.hist[0]?.t ?? t) > cfg.withinMs) this.hist.shift();
    let topA = a.y;
    let topB = b.y;
    for (const h of this.hist) {
      topA = Math.min(topA, h.ya);
      topB = Math.min(topB, h.yb);
    }
    this.travel = Math.min(a.y - topA, b.y - topB) / size;
    if (t < this.quietUntil || this.travel < cfg.travel) return false;
    this.hist = [];
    this.quietUntil = t + PRESS_QUIET_MS;
    return true;
  }

  reset(): void {
    this.hist = [];
    this.quietUntil = 0;
    this.travel = 0;
  }
}
