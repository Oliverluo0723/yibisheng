/**
 * One Euro Filter（Casiez、Roussel、Vogel 2012）：慢的時候強力平滑（去抖），快的時候幾乎不延遲。
 * cutoff = minCutoff + beta × |速度|；速度本身也先低通過（dCutoff）。
 * 時間用 ms 傳進來，內部換成秒；minCutoff、dCutoff 的單位是 Hz。
 */
const alpha = (cutoffHz: number, dtS: number) => {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dtS);
};

export class OneEuro {
  private x: number | undefined;
  private dx = 0;
  private t = 0;

  constructor(
    private readonly minCutoff: number,
    private readonly beta: number,
    private readonly dCutoff = 1,
  ) {}

  filter(v: number, tMs: number): number {
    if (this.x === undefined) {
      this.x = v;
      this.dx = 0;
      this.t = tMs;
      return v;
    }
    const dt = Math.max(1e-3, (tMs - this.t) / 1000);
    this.t = tMs;
    const d = (v - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (d - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (v - this.x);
    return this.x;
  }

  reset(): void {
    this.x = undefined;
    this.dx = 0;
  }
}
