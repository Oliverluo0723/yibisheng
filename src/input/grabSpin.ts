/**
 * 右手捏住拖曳（純計算）：像抓住地球儀撥。04 拿來轉鏡頭，03 拿來移動視角。
 *
 * - frame()：每一格新影像呼叫一次。捏住的第一格只記下抓點；之後的位移乘上倍率（gainX、gainY）立刻給出去。
 *   沒有新影像的畫面格不呼叫，所以不會有「位移 0、速度砍半」的頓挫。
 * - coast()：每個畫面格呼叫。放開後照最後的角速度繼續轉，照時間衰減（跟幀率無關）。
 * - 單一格位移太大（標籤錯配、手重新出現）當雜訊丟掉。
 */

/** 04 轉鏡頭用：抓點每移動畫面寬（高）的 1 倍 = 轉幾弧度（手往右拉，植物正面往右走 → yaw 取負） */
export const GRAB_YAW = Math.PI * 1.6;
export const GRAB_PITCH = Math.PI * 0.9;
/** 慣性衰減的時間常數（ms）：約等於 60fps 下每格 ×0.93 */
export const COAST_TAU_MS = 230;
/** 單一格抓點位移超過這麼多（鏡像後比例座標）就丟掉 */
export const MAX_JUMP = 0.15;
/** 速度（輸出單位 / ms）小於這個就停 */
const STOP_W = 5e-6;
/** 兩格影像間隔超過這麼久（ms），不拿來估速度 */
const MAX_DT = 200;
/** 角速度估計的平滑時間常數（ms）：照時間算，相機 30 或 60fps 手感一樣 */
const VELOCITY_TAU_MS = 50;

/** 這一格要動多少（輸出單位 = 抓點位移 × 倍率） */
export type Spin = { x: number; y: number };
const ZERO: Spin = { x: 0, y: 0 };

export class GrabSpin {
  private grabbing = false;
  private lastX = 0;
  private lastY = 0;
  private lastT = 0;
  /** 速度（輸出單位 / ms） */
  private wYaw = 0;
  private wPitch = 0;

  /** gainX、gainY：抓點每移動畫面寬（高）的 1 倍，輸出動多少；預設是 04 轉鏡頭的 yaw、pitch */
  constructor(
    private readonly gainX = -GRAB_YAW,
    private readonly gainY = GRAB_PITCH,
  ) {}

  /** 正在抓著，或放開後還在轉 */
  get active(): boolean {
    return this.grabbing || Math.abs(this.wYaw) + Math.abs(this.wPitch) > STOP_W;
  }

  /** 新的一格影像：pinched = 右手捏著；x、y = 抓點（鏡像後 0..1）；回傳這一格要轉多少 */
  frame(pinched: boolean, x: number, y: number, tMs: number): Spin {
    if (!pinched) {
      this.grabbing = false;
      return ZERO;
    }
    if (!this.grabbing) {
      this.grabbing = true;
      this.lastX = x;
      this.lastY = y;
      this.lastT = tMs;
      this.wYaw = 0;
      this.wPitch = 0;
      return ZERO;
    }
    const dx = x - this.lastX;
    const dy = y - this.lastY;
    const dt = tMs - this.lastT;
    this.lastX = x;
    this.lastY = y;
    this.lastT = tMs;
    if (Math.hypot(dx, dy) > MAX_JUMP) return ZERO;
    const yaw = dx * this.gainX;
    const pitch = dy * this.gainY;
    if (dt > 0 && dt <= MAX_DT) {
      const a = 1 - Math.exp(-dt / VELOCITY_TAU_MS);
      this.wYaw += (yaw / dt - this.wYaw) * a;
      this.wPitch += (pitch / dt - this.wPitch) * a;
    }
    return { x: yaw, y: pitch };
  }

  /** 每個畫面格：放開後的慣性，回傳這段 dtMs 要轉多少 */
  coast(dtMs: number): Spin {
    if (this.grabbing || dtMs <= 0) return ZERO;
    if (Math.abs(this.wYaw) + Math.abs(this.wPitch) <= STOP_W) {
      this.wYaw = 0;
      this.wPitch = 0;
      return ZERO;
    }
    // ω(t) = ω0·e^(−t/τ)，這段時間轉過的角度 = ω0·τ·(1 − e^(−dt/τ))
    const k = Math.exp(-dtMs / COAST_TAU_MS);
    const gain = COAST_TAU_MS * (1 - k);
    const out = { x: this.wYaw * gain, y: this.wPitch * gain };
    this.wYaw *= k;
    this.wPitch *= k;
    return out;
  }

  stop(): void {
    this.grabbing = false;
    this.wYaw = 0;
    this.wPitch = 0;
  }
}
