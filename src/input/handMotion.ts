/**
 * 一隻手的動態（純計算）：把每一格影像的抓點平滑、在兩格影像之間補點，並處理收筆的鉤。
 *
 * - 平滑：One Euro（慢的時候去抖、快的時候不拖）。
 * - 補點：相機 30 / 60fps、畫面 60 / 120Hz，目標一跳一跳會讓筆速變成鋸齒（筆速會進聲音的手勢分析）。
 *   at(now) 回傳「晚一個影像間隔」的位置，在最近兩格之間內插，所以永遠是平順的；代價是多一格延遲。
 *   不外推：外推遇到急轉彎會衝過頭。
 * - 收筆的鉤：放開時拇指和食指不對稱地張開，中點會滑掉；等比例超過 up 才判定放開，筆尾已經勾出去了。
 *   所以捏著的時候，比例一格就跳升超過 RELEASE_RISE、而且已經高過 down，就當成「正在放開」，
 *   筆尖停在張開前的位置（pen()），直到比例回到 down 以下（沒放開，繼續畫）或真的放開（收筆就收在那裡）。
 */
import { OneEuro } from './oneEuro';

/** One Euro 參數：座標是鏡像後的 0..1 比例，速度單位是「畫面寬 / 秒」 */
export const SMOOTH_MIN_CUTOFF = 1.2;
export const SMOOTH_BETA = 6;
/** 捏著時比例一格跳升超過這麼多，當成正在放開 */
export const RELEASE_RISE = 0.04;
/** 影像間隔的估計（ms）：起點與上下限 */
const DEFAULT_INTERVAL = 33;
const MIN_INTERVAL = 8;
const MAX_INTERVAL = 100;

type Sample = { t: number; x: number; y: number };

export class HandMotion {
  private readonly fx = new OneEuro(SMOOTH_MIN_CUTOFF, SMOOTH_BETA);
  private readonly fy = new OneEuro(SMOOTH_MIN_CUTOFF, SMOOTH_BETA);
  private prev: Sample | null = null;
  private cur: Sample | null = null;
  private interval = DEFAULT_INTERVAL;
  private lastRatio: number | null = null;
  private holding = false;
  private holdAt: { x: number; y: number } | null = null;
  private liftAt: { x: number; y: number } | null = null;

  /** 最新一格平滑後的抓點（沒有就 null） */
  get latest(): { x: number; y: number } | null {
    return this.cur ? { x: this.cur.x, y: this.cur.y } : null;
  }

  /**
   * 這一格剛放開：收筆該收在哪（放開前停住的位置）。不是剛放開、或放開前沒停住就是 null。
   * 下一格 push 就清掉。
   */
  get liftPoint(): { x: number; y: number } | null {
    return this.liftAt ? { ...this.liftAt } : null;
  }

  /** 正在放開（筆尖停住） */
  get releasing(): boolean {
    return this.holding;
  }

  /**
   * 新的一格影像（這隻手有被看到才呼叫）。
   * gx、gy = 原始抓點；ratio = 捏合比例；pinched = 這一格判定捏著；down = 捏下門檻。
   */
  push(tMs: number, gx: number, gy: number, ratio: number | null, pinched: boolean, down: number) {
    const x = this.fx.filter(gx, tMs);
    const y = this.fy.filter(gy, tMs);
    if (this.cur && tMs > this.cur.t) {
      const dt = Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, tMs - this.cur.t));
      this.interval += (dt - this.interval) * 0.2;
    }
    // 正在放開：筆尖停在跳升前那一格
    this.liftAt = null;
    if (!pinched) {
      if (this.holding) this.liftAt = this.holdAt;
      this.holding = false;
      this.holdAt = null;
    } else if (ratio !== null) {
      if (ratio < down) {
        this.holding = false;
        this.holdAt = null;
      } else if (
        !this.holding &&
        this.lastRatio !== null &&
        ratio - this.lastRatio > RELEASE_RISE &&
        this.cur
      ) {
        this.holding = true;
        this.holdAt = { x: this.cur.x, y: this.cur.y };
      }
    }
    this.lastRatio = ratio;
    this.prev = this.cur;
    this.cur = { t: tMs, x, y };
  }

  /** 畫面這一格要用的抓點：晚一個影像間隔、在最近兩格之間內插 */
  at(nowMs: number): { x: number; y: number } | null {
    const c = this.cur;
    if (!c) return null;
    const p = this.prev;
    if (!p || c.t <= p.t) return { x: c.x, y: c.y };
    const r = nowMs - this.interval;
    const k = Math.max(0, Math.min(1, (r - p.t) / (c.t - p.t)));
    return { x: p.x + (c.x - p.x) * k, y: p.y + (c.y - p.y) * k };
  }

  /** 筆尖：跟 at() 一樣，但正在放開時停在張開前的位置 */
  pen(nowMs: number): { x: number; y: number } | null {
    if (this.holding && this.holdAt) return { ...this.holdAt };
    return this.at(nowMs);
  }

  /**
   * 手不見了又重新出現時呼叫：從頭開始，不從舊位置滑過去。
   * （手剛不見時不要呼叫：收筆還要用最後的位置。）
   */
  reset(): void {
    this.fx.reset();
    this.fy.reset();
    this.prev = null;
    this.cur = null;
    this.lastRatio = null;
    this.holding = false;
    this.holdAt = null;
    this.liftAt = null;
  }
}
