import * as Tone from 'tone';

/**
 * 畫面聽到的聲音，全部 0..1。
 * level 整體音量、low / mid / high 三段頻率：講的是「現在多響」，音樂一直在響時就一直高。
 * hit 是「突然變大的那一下」（跟前半秒的平均比）：一直很響也是 0，鼓點、切碎冒出來才跳一下。
 */
export type SoundLevels = { level: number; low: number; mid: number; high: number; hit: number };
export type SoundSource = keyof SoundLevels;

/** 三段的分界（Hz）：低＝鼓的底、低音；中＝鋼琴、和弦的身體；高＝顆粒、切碎、葉子的沙沙聲 */
const LOW_HZ = 200;
const HIGH_HZ = 2500;
/**
 * 分貝換成 0..1 的範圍，[沒聲音, 滿]。每一段各自抓：Botanica 的高頻本來就比低頻小 40 dB 左右，
 * 用同一把尺高頻永遠是 0。數字是量「暗」氣氛、畫得很熱鬧的一小段抓的，很粗，不合用就拉靈敏度。
 */
const RANGE_DB = {
  level: [-46, -10],
  low: [-58, -22],
  mid: [-70, -36],
  high: [-95, -60],
} satisfies Record<string, [number, number]>;
/** hit：比「剛剛的音量」大這麼多分貝就算滿 */
const HIT_FULL_DB = 6;
/**
 * hit 拿來比的「剛剛的音量」：聲音變大時很快跟上去（所以只跳一下），變小時慢慢掉
 * （所以兩拍之間的空檔不會讓下一拍每次都算成滿的；停得夠久再響才是滿的）。
 */
const HIT_CATCH_MS = 80;
const HIT_FALL_DB_PER_SEC = 24;
/** 放掉的速度：一響就跟上，退下來要這麼久（ms）退到三分之一 */
const RELEASE_MS = 160;

/** 換成 0..1 後再平方：分貝本身把大小聲壓得很扁，平方讓「響的那一下」和平常拉得開 */
const norm = (db: number, [floor, ceil]: [number, number]) => {
  const x = Math.min(1, Math.max(0, (db - floor) / (ceil - floor)));
  return x * x;
};

/**
 * 接在 Tone 的總輸出上聽（試玩版）：只聽得到 Botanica，「原本」的引擎走自己的輸出、不在這裡。
 * 聽的是實際送出去的聲音，所以音量滑桿拉小、關聲音，這裡也跟著變小。
 */
export class SoundProbe {
  readonly levels: SoundLevels = { level: 0, low: 0, mid: 0, high: 0, hit: 0 };
  /** hit 用的「剛剛的音量」（分貝）：整體音量與低頻各一個 */
  private readonly avg = { level: RANGE_DB.level[0], low: RANGE_DB.low[0] };
  /** 還沒乘靈敏度、沒做起落的原始分貝（除錯、校準用） */
  readonly rawDb = { level: -Infinity, low: -Infinity, mid: -Infinity, high: -Infinity };
  private fft: Tone.FFT | null = null;
  private meter: Tone.Meter | null = null;

  /** 聲音起來之後才能接（瀏覽器規定使用者互動後才有 AudioContext） */
  start(): void {
    if (this.fft) return;
    this.fft = new Tone.FFT({ size: 1024, smoothing: 0.5 });
    this.meter = new Tone.Meter({ smoothing: 0.3 });
    Tone.getDestination().connect(this.fft);
    Tone.getDestination().connect(this.meter);
  }

  /** 每一格呼叫一次；gain 是靈敏度（1 = 原樣） */
  update(dtMs: number, gain: number): void {
    const { fft, meter } = this;
    if (!fft || !meter) return;
    const bins = fft.getValue();
    let low = -Infinity;
    let mid = -Infinity;
    let high = -Infinity;
    // 每一段取最響的那一格：聲音常常只有幾個頻率在響，取平均會被一堆空的格子拉低
    for (let i = 1; i < bins.length; i++) {
      const hz = fft.getFrequencyOfIndex(i);
      const db = bins[i] ?? -Infinity;
      if (hz < LOW_HZ) low = Math.max(low, db);
      else if (hz < HIGH_HZ) mid = Math.max(mid, db);
      else high = Math.max(high, db);
    }
    const m = meter.getValue();
    const level = typeof m === 'number' ? m : Math.max(...m);
    this.rawDb.level = level;
    this.rawDb.low = low;
    this.rawDb.mid = mid;
    this.rawDb.high = high;
    const keep = Math.exp(-dtMs / RELEASE_MS);
    const follow = (k: SoundSource, target: number) => {
      const t = Math.min(1, target * gain);
      this.levels[k] = Math.max(t, this.levels[k] * keep);
    };
    follow('level', norm(level, RANGE_DB.level));
    follow('low', norm(low, RANGE_DB.low));
    follow('mid', norm(mid, RANGE_DB.mid));
    follow('high', norm(high, RANGE_DB.high));
    // 突然變大：整體和低頻各自跟自己剛剛的音量比，取大的（鼓的底常常只在低頻冒出來）
    const catchUp = 1 - Math.exp(-dtMs / HIT_CATCH_MS);
    const fall = (HIT_FALL_DB_PER_SEC * dtMs) / 1000;
    const jump = (k: 'level' | 'low', db: number) => {
      // 比「沒聲音」那條線還小的都當作在那條線上，免得從全靜到一點點聲音也算成一大跳
      const now = Math.max(RANGE_DB[k][0], db);
      const over = now - this.avg[k];
      this.avg[k] += over > 0 ? over * catchUp : Math.max(over, -fall);
      return Math.min(1, Math.max(0, over / HIT_FULL_DB));
    };
    follow('hit', Math.max(jump('level', level), jump('low', low)));
  }
}
