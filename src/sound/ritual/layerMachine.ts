// ritual 的層：無聲 → 層 1 低鳴 → 層 2 鼓型 → 層 3 滿，跟著熱度一句一層地升降（spec §4）。
// 純狀態機，不碰 Tone.js。起伏不來自音樂自己，只來自使用者畫不畫：每一層裡面型不變、一直重複。
// 兩種輸入：放開一筆（stroke）與小節線（bar）。除了「無聲 → 層 1」，換層只在樂句的第一個小節線。
import type { Layer, PatternId } from './patterns';

export type LayerOpts = {
  /** 熱度 ≥ 這個往上到層 2 */
  l2: number;
  /** 熱度 ≥ 這個往上到層 3（接線時跟畫面的翻面門檻同步） */
  l3: number;
  /** 往下退的遲滯 */
  margin: number;
  /** 層 1 熱度低於這個退到無聲 */
  floor: number;
};
export const defaultLayerOpts: LayerOpts = { l2: 0.3, l3: 0.6, margin: 0.1, floor: 0.05 };

export type BarResult = {
  layer: Layer;
  /** 樂句的第幾小節 0..3（無聲時 0） */
  phraseBar: number;
  /** 這個小節線剛換層 */
  changed: boolean;
  /** 下一個樂句開頭要換到哪一層；沒有要換是 null */
  pending: Layer | null;
  pattern: PatternId;
  /** 這個小節線剛換型（速度要跟著換） */
  patternChanged: boolean;
};

const PHRASE_BARS = 4;

/** 熱度不是有限數當 0；夾在 0..1 */
const sane = (h: number) => (Number.isFinite(h) ? Math.min(1, Math.max(0, h)) : 0);

export class LayerMachine {
  /** 可以中途改（面板） */
  opts: LayerOpts;
  private current: Layer = 0;
  private phrase = 0;
  private next: Layer | null = null;
  private pat: PatternId = 'roll';
  /** 從無聲出來過至少一次（之後才看「畫面上還有沒有樹」決定要不要重抽） */
  private settled = false;
  private choice: 'auto' | PatternId = 'auto';
  private forced: Layer | null = null;
  /** 無聲時放開了一筆：下一個小節線進層 1；值＝要不要重抽型 */
  private entry: { redraw: boolean } | null = null;
  /** fade() 了：下一個小節線直接退到無聲 */
  private fading = false;

  constructor(
    private readonly rng: () => number,
    opts: LayerOpts = defaultLayerOpts,
  ) {
    this.opts = { ...opts };
  }

  get layer(): Layer {
    return this.current;
  }

  get pattern(): PatternId {
    return this.pat;
  }

  /**
   * 放開一筆；aliveBefore＝這一筆之前畫面上還活著的樹數。無聲以外的層不看筆，只看熱度。
   * fade() 之後、小節線之前的那一筆也記著：退到無聲之後的下一個小節線進層 1。
   */
  stroke(aliveBefore: number): void {
    if ((this.current !== 0 && !this.fading) || this.entry) return;
    // 畫面上還有樹時不重抽：換型就換速度，每株樹的節奏會全亂
    this.entry = { redraw: !this.settled || aliveBefore <= 0 };
  }

  /** 每個小節線呼叫一次 */
  bar(heat: number): BarResult {
    const h = sane(heat);
    const prevLayer = this.current;
    const prevPat = this.pat;
    if (this.forced !== null) {
      // 鎖層時不理 fade（鎖層是面板的設定）；解鎖之後也不補退
      this.fading = false;
      this.forcedBar();
    } else if (this.fading) this.fadeBar();
    else this.ruledBar(h);
    if (this.current !== 0) this.entry = null;
    return {
      layer: this.current,
      phraseBar: this.phrase,
      changed: this.current !== prevLayer,
      pending: this.next,
      pattern: this.pat,
      patternChanged: this.pat !== prevPat,
    };
  }

  /** 鎖在某一層（除錯、面板手動）；null 解除，從當下的層照規則繼續 */
  force(layer: Layer | null): void {
    this.forced = layer;
    if (layer !== null) this.next = null;
  }

  /**
   * 拍手枯園（04 的設計 §4.5）：下一個小節線直接退到無聲，不等樂句、不一層一層退。
   * 型不重抽；已經決定的換層作廢；無聲時還沒進層 1 的那一筆也取消。之後照常：下一筆從無聲出來。
   */
  fade(): void {
    this.entry = null;
    if (this.current === 0) return;
    this.fading = true;
    this.next = null;
  }

  /** 'auto'＝從無聲出來時抽；固定值＝下一個樂句開頭換過去 */
  setPattern(choice: 'auto' | PatternId): void {
    this.choice = choice;
  }

  /** 回到無聲、下一次從無聲出來一定重抽型。型本身留著（拍子的速度還是它），鎖層也留著（那是面板的設定） */
  reset(): void {
    this.current = 0;
    this.phrase = 0;
    this.next = null;
    this.settled = false;
    this.entry = null;
    this.fading = false;
  }

  private ruledBar(h: number): void {
    if (this.current === 0) {
      this.phrase = 0;
      if (!this.entry) return;
      const { redraw } = this.entry;
      this.current = 1;
      this.enterFromSilence(redraw);
      return;
    }
    this.phrase = (this.phrase + 1) % PHRASE_BARS;
    if (this.phrase === 0) {
      if (this.next !== null) {
        this.current = this.next;
        this.next = null;
      }
      if (this.current === 0) return;
      this.applyFixedPattern();
      return;
    }
    if (this.phrase === PHRASE_BARS - 1) this.next = this.decide(h);
  }

  private fadeBar(): void {
    this.fading = false;
    this.current = 0;
    this.phrase = 0;
    this.next = null;
  }

  private forcedBar(): void {
    const target = this.forced as Layer;
    this.next = null;
    const wasSilent = this.current === 0;
    this.current = target;
    if (target === 0) {
      this.phrase = 0;
      return;
    }
    if (wasSilent) {
      // 鎖層把無聲直接拉起來：當成從無聲出來。有筆照那一筆決定；沒有筆不知道畫面上有幾株，只在第一次抽
      this.enterFromSilence(this.entry?.redraw ?? !this.settled);
      return;
    }
    this.phrase = (this.phrase + 1) % PHRASE_BARS;
    if (this.phrase === 0) this.applyFixedPattern();
  }

  /** 剛從無聲進來：樂句從第 1 小節算；型照面板（固定）或重抽（auto） */
  private enterFromSilence(redraw: boolean): void {
    this.phrase = 0;
    if (this.choice !== 'auto') this.pat = this.choice;
    else if (redraw) this.pat = this.rng() < 0.5 ? 'roll' : 'sink';
    this.settled = true;
  }

  private applyFixedPattern(): void {
    if (this.choice !== 'auto') this.pat = this.choice;
  }

  /** 樂句第 4 小節的小節線：下一句要不要換（一次只走一層） */
  private decide(h: number): Layer | null {
    const { l2, l3, margin, floor } = this.opts;
    switch (this.current) {
      case 1:
        return h >= l2 ? 2 : h < floor ? 0 : null;
      case 2:
        return h >= l3 ? 3 : h < l2 - margin ? 1 : null;
      case 3:
        return h < l3 - margin ? 2 : null;
      default:
        return null;
    }
  }
}
