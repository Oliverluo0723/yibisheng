/**
 * 右手捏著往鏡頭推、往回拉（純計算）：04 拿來讓鏡頭往前、往後。跟 GrabSpin（拖＝轉）同時作用。
 *
 * 量的是手在畫面上的放大倍率（handScale）取 ln：手靠近鏡頭 10% 和遠離 10% 一樣多、跟手本來多遠無關。
 *
 * - frame()：每一格新影像呼叫一次。捏住的第一格只記下遠近；之後回傳「手靠近了多少」（ln 倍率，靠近為正）。
 * - 死區（PUSH_DEAD）：遠近要離開停住的地方這麼多才開始算，之後跟著走；換方向要再走過一次死區。
 *   量出來的遠近每一格都會抖一點，沒有死區鏡頭會跟著抖。
 * - 橫著拖（轉畫面）的時候手臂是繞著手肘、肩膀畫弧，遠近會跟著慢慢變：橫向明顯比前後快時，
 *   把停住的地方拉向現在的遠近（這段前後不算），所以轉畫面不會順便推拉。
 * - 單一格遠近跳太多（認錯手、手重新出現）當雜訊：從那裡重新記，不算。
 * - 沒有慣性：放開就停。
 */
import { OneEuro } from './oneEuro';

/** 死區（ln 倍率）：0.03 ≈ 手離鏡頭 50 公分時前後 1.5 公分 */
export const PUSH_DEAD = 0.03;
/** 單一格 ln 倍率變化超過這麼多就當雜訊 */
export const PUSH_MAX_JUMP = 0.2;
/** One Euro 參數：值是 ln 倍率，速度單位是「ln 倍率 / 秒」 */
const SMOOTH_MIN_CUTOFF = 1;
const SMOOTH_BETA = 4;
/** 速度估計的平滑時間常數（ms） */
const SPEED_TAU_MS = 120;
/** 兩格影像間隔超過這麼久（ms），不拿來估速度 */
const MAX_DT = 200;
/** 橫向速度（畫面高 / 秒）低於這個不算在拖；到兩倍才完全算 */
const SIDE_MIN = 0.15;
/** 橫向速度 ÷ 前後速度：超過 SIDE_FROM 開始當成「在拖」，到 SIDE_FULL 完全當成拖 */
const SIDE_FROM = 1.5;
const SIDE_FULL = 4;
/** 在拖的時候，停住的地方多快跟上現在的遠近（ms） */
const FOLLOW_TAU_MS = 100;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export class GrabPush {
  private readonly smooth = new OneEuro(SMOOTH_MIN_CUTOFF, SMOOTH_BETA);
  private grabbing = false;
  /** 停住的地方（ln 倍率）：現在的遠近離它超過死區才算推拉 */
  private anchor = 0;
  private lastRaw = 0;
  private lastV = 0;
  private lastX = 0;
  private lastY = 0;
  private lastT = 0;
  /** 橫向速度（畫面高 / 秒，永遠為正）與前後速度（ln 倍率 / 秒，有正負） */
  private sideSpeed = 0;
  private depthSpeed = 0;

  /**
   * 新的一格影像：pinched = 右手捏著；scale = 手的放大倍率（這一格量不到給 null）；
   * x、y = 抓點（兩個方向同一個單位：畫面高的比例，所以 x 要先乘 aspect）。
   * 回傳這一格手靠近了多少（ln 倍率；遠離為負）。
   */
  frame(pinched: boolean, scale: number | null, x: number, y: number, tMs: number): number {
    if (!pinched) {
      this.grabbing = false;
      return 0;
    }
    if (scale === null || !(scale > 0)) return 0;
    const raw = Math.log(scale);
    if (!this.grabbing || Math.abs(raw - this.lastRaw) > PUSH_MAX_JUMP) {
      this.grabbing = true;
      this.smooth.reset();
      this.anchor = this.smooth.filter(raw, tMs);
      this.lastRaw = raw;
      this.lastV = this.anchor;
      this.lastX = x;
      this.lastY = y;
      this.lastT = tMs;
      this.sideSpeed = 0;
      this.depthSpeed = 0;
      return 0;
    }
    const dt = tMs - this.lastT;
    const v = this.smooth.filter(raw, tMs);
    const side = Math.hypot(x - this.lastX, y - this.lastY);
    const dv = v - this.lastV;
    this.lastRaw = raw;
    this.lastV = v;
    this.lastX = x;
    this.lastY = y;
    this.lastT = tMs;
    if (dt > 0 && dt <= MAX_DT) {
      const a = 1 - Math.exp(-dt / SPEED_TAU_MS);
      this.sideSpeed += ((side / dt) * 1000 - this.sideSpeed) * a;
      this.depthSpeed += ((dv / dt) * 1000 - this.depthSpeed) * a;
      const ratio = this.sideSpeed / (Math.abs(this.depthSpeed) + 1e-9);
      const dragging =
        clamp01((this.sideSpeed - SIDE_MIN) / SIDE_MIN) *
        clamp01((ratio - SIDE_FROM) / (SIDE_FULL - SIDE_FROM));
      this.anchor += (v - this.anchor) * dragging * (1 - Math.exp(-dt / FOLLOW_TAU_MS));
    }
    const over = v - this.anchor;
    if (Math.abs(over) <= PUSH_DEAD) return 0;
    const d = over - Math.sign(over) * PUSH_DEAD;
    this.anchor += d;
    return d;
  }

  stop(): void {
    this.grabbing = false;
  }
}
