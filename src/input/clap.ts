/**
 * 認「拍手」（純計算，不碰畫面）：兩隻手的手掌快速靠攏，然後看到合起來、或靠攏途中追丟
 * （兩手一疊 MediaPipe 就會追丟，所以不能只認「合起來」）。合起來之後要先分開才會再認下一次。
 * 起點是 experiments/proto-clap/detect.ts 的草稿；預設值都還沒在鏡頭前驗過，要實際拍來調。
 *
 * 單位：位置是相機畫面高的比例（x 已乘 aspect），size = 手掌大小（手腕到食指根，同一個單位）。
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

/**
 * 一次靠攏的結果：fired = 算拍手；how = 看到合起來，或靠攏途中追丟；
 * startedAt = 這一下從什麼時候開始靠攏（紀錄裡兩手最開的那一格，ms）。
 */
export type ClapResult = {
  fired: boolean;
  how: 'touch' | 'lost';
  speed: number;
  travel: number;
  startedAt: number;
};

/** 往回看多久的距離紀錄（ms） */
export const CLAP_WINDOW_MS = 350;
/** 算速度時兩個取樣至少隔多久（ms）：隔太近，關節點抖一下就是很大的速度 */
const SPEED_SPAN_MS = 50;
/** 兩手都看到之後多久沒再同時看到，才算追丟（ms） */
const LOST_MS = 40;
/** 追丟之後超過這麼久就不算了（ms） */
export const CLAP_LOST_MAX_MS = 250;
/** 認到之後多久不再認（ms） */
const CLAP_QUIET_MS = 500;
/** 合起來之後，兩手要分開到比 closeGap 再多這麼多（手掌）才會再認 */
const REARM_EXTRA = 0.6;
/** 靠近不到這麼多（手掌）就不算一次靠攏（例如兩手本來就靠著） */
const MIN_MOVE = 0.5;

export class ClapDetector {
  private hist: { t: number; gap: number }[] = [];
  private quietUntil = 0;
  /** 合起來之後要先分開才會再認下一次 */
  private armed = true;

  /** 目前兩手距離（手掌）；沒同時看到兩隻手是 null（除錯用） */
  gap: number | null = null;

  /**
   * 每算完一格影像呼叫；palms = 這一格「真的看到」的手（不含寬限期裡沿用舊位置的）。
   * 一次靠攏結束時回傳結果（算或不算都回），其他時候 null。
   */
  frame(t: number, palms: readonly Palm[], cfg: ClapConfig): ClapResult | null {
    const both = palms.length === 2;
    if (both) {
      const [a, b] = palms as [Palm, Palm];
      const size = (a.size + b.size) / 2;
      this.gap = size > 1e-6 ? Math.hypot(a.x - b.x, a.y - b.y) / size : null;
    } else this.gap = null;
    if (this.gap !== null) {
      this.hist.push({ t, gap: this.gap });
      if (!this.armed && this.gap > cfg.closeGap + REARM_EXTRA) this.armed = true;
    }
    while (this.hist.length > 0 && t - (this.hist[0]?.t ?? t) > CLAP_WINDOW_MS) this.hist.shift();
    const last = this.hist[this.hist.length - 1];
    if (!last || this.hist.length < 2 || !this.armed || t < this.quietUntil) return null;

    let widest = last;
    let lowest = last.gap;
    let speed = 0;
    for (let i = 0; i < this.hist.length; i++) {
      const a = this.hist[i];
      if (!a) continue;
      if (a.gap > widest.gap) widest = a;
      lowest = Math.min(lowest, a.gap);
      for (let j = i + 1; j < this.hist.length; j++) {
        const b = this.hist[j];
        if (!b || b.t - a.t < SPEED_SPAN_MS) continue;
        speed = Math.max(speed, ((a.gap - b.gap) / (b.t - a.t)) * 1000);
      }
    }
    const travel = widest.gap - last.gap;
    const since = t - last.t;
    const seenBoth = this.gap !== null;
    const touch = seenBoth && last.gap <= cfg.closeGap;
    // 追丟：最後看到的那一格是這段裡最近的（還在靠攏），而且已經夠近
    const lost =
      !seenBoth &&
      since >= LOST_MS &&
      since <= CLAP_LOST_MAX_MS &&
      last.gap <= cfg.nearGap &&
      last.gap <= lowest + 0.15;
    if (!touch && !lost) return null;
    if (travel < MIN_MOVE) {
      if (touch) this.armed = false;
      return null;
    }
    const fired = speed >= cfg.speed && travel >= cfg.travel;
    this.hist = [];
    this.armed = false;
    if (fired) this.quietUntil = t + CLAP_QUIET_MS;
    return { fired, how: touch ? 'touch' : 'lost', speed, travel, startedAt: widest.t };
  }

  reset(): void {
    this.hist = [];
    this.armed = true;
    this.quietUntil = 0;
    this.gap = null;
  }
}
