/**
 * 「暗」的四段：靜 → 醞釀 → 推高 → 放掉。純狀態機，不碰 Tone.js。
 * 兩種輸入：放開一筆（stroke）與小節線（bar）。除了「靜的時候放開一筆」，所有換段都在小節線上。
 * 推高由「放開那一刻熱度已過門檻」的那一筆觸發，和畫面的翻面同一個條件（spec §5.1）。
 */
export type Stage = 'still' | 'brew' | 'surge' | 'release';
export type StageOpts = { surgeMinBars: number; surgeMaxBars: number; releaseBars: number };
export const defaultStageOpts: StageOpts = { surgeMinBars: 12, surgeMaxBars: 20, releaseBars: 8 };
/** 放掉結束後再過幾小節才重新上膛 */
export const REARM_BARS = 8;
export const BREW_IN = 0.15;
export const BREW_OUT = 0.1;
export const SURGE_EXIT_MARGIN = 0.1;
/** 每段的整體低通目標（Hz） */
export const STAGE_TONE_HZ: Record<Stage, number> = {
  still: 2500,
  brew: 2500,
  surge: 6000,
  release: 1500,
};

const finite = (x: number) => (Number.isFinite(x) ? x : 0);

export class StageMachine {
  /** 可以中途改（面板） */
  opts: StageOpts;
  private current: Stage = 'still';
  private bars = 0;
  private armed = true;
  /** 離開放掉之後過了幾個小節線；null = 不在等上膛 */
  private rearmBars: number | null = null;
  private pendingSurge = false;
  private surgeLen = 0;

  constructor(
    private readonly rng: () => number,
    opts: StageOpts = defaultStageOpts,
  ) {
    this.opts = { ...opts };
  }

  get stage(): Stage {
    return this.current;
  }

  /** 進入目前這一段之後過了幾個小節線 */
  get barsInStage(): number {
    return this.bars;
  }

  /** 放開一筆；heat 是加上這一筆之前的熱度。回傳剛進入的段，沒換段回 null */
  stroke(heat: number, threshold: number): Stage | null {
    const h = finite(heat);
    let entered: Stage | null = null;
    if (this.current === 'still') entered = this.enter('brew');
    if (this.current === 'brew' && this.armed && h >= threshold) this.pendingSurge = true;
    return entered;
  }

  /** 小節線。回傳剛進入的段，沒換段回 null */
  bar(heat: number, threshold: number): Stage | null {
    const h = finite(heat);
    this.bars++;
    if (this.rearmBars !== null) {
      this.rearmBars++;
      if (this.rearmBars >= REARM_BARS) {
        this.armed = true;
        this.rearmBars = null;
      }
    }
    switch (this.current) {
      case 'still':
        return h >= BREW_IN ? this.enter('brew') : null;
      case 'brew':
        if (this.pendingSurge) return this.enterSurge();
        if (h < BREW_OUT) return this.enter('still');
        return null;
      case 'surge':
        if (this.bars >= this.surgeLen || h < threshold - SURGE_EXIT_MARGIN) {
          return this.enter('release');
        }
        return null;
      case 'release':
        if (this.bars < Math.max(1, Math.round(this.opts.releaseBars))) return null;
        this.rearmBars = 0;
        return this.enter(h >= BREW_IN ? 'brew' : 'still');
    }
  }

  reset(): void {
    this.current = 'still';
    this.bars = 0;
    this.armed = true;
    this.rearmBars = null;
    this.pendingSurge = false;
    this.surgeLen = 0;
  }

  private enterSurge(): Stage {
    const a = Math.max(1, Math.round(this.opts.surgeMinBars));
    const b = Math.max(1, Math.round(this.opts.surgeMaxBars));
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    this.surgeLen = lo + Math.floor(this.rng() * (hi - lo + 1));
    this.pendingSurge = false;
    this.armed = false;
    return this.enter('surge');
  }

  private enter(s: Stage): Stage {
    this.current = s;
    this.bars = 0;
    if (s === 'still') this.pendingSurge = false;
    return s;
  }
}
