// ritual 的演出（ritual-show 設計 §4）：在層（哪些聲部在）上面再加一層「段」——序、起、推、滿、破，
// 往下退的路上叫「收」。段決定在哪一層、用哪個型的變體與 fill、根音、整體音量、明暗、低頻在不在。
// 持續畫就自己往下走，熱度是天花板；停手只照熱度往回收。純狀態機，不碰 Tone.js。
// 停手就收（§4.7）：停手超過 idleSec（引擎判斷，每個小節線傳 idle 進來）就不看熱度，每 2 小節退一段到無聲。
// LayerMachine 在演出開著、沒有鎖層時每個小節線呼叫 bar()；「無聲 → 序」、fade、型的抽籤仍歸 LayerMachine。
import { mulberry32 } from '../../growth/rng';
import type { LayerOpts } from './layerMachine';
import { FILL_COUNT, type Layer, VARIANT_COUNT } from './patterns';

/** silent 無聲、xu 序、qi 起、tui 推、man 滿、po 破（收不是一段：是往下退時的那一句，見 retreat） */
export type Section = 'silent' | 'xu' | 'qi' | 'tui' | 'man' | 'po';

/** 根音：D 小調五聲，相對 D 的半音，由低到高（C D F G A） */
export const ROOTS = [-2, 0, 3, 5, 7] as const;
export const ROOT_NAME: Readonly<Record<number, string>> = {
  [-2]: 'C',
  0: 'D',
  3: 'F',
  5: 'G',
  7: 'A',
};
/** 滿的第二句之後：回 D 或換 A／C */
const MAN_ROOTS: readonly number[] = [0, 7, -2];
export const VARIANTS = VARIANT_COUNT;

/** 一個小節線之後這一小節的樣子 */
export type ShowBar = {
  section: Section;
  /** 收：這一句是往下退下來的（序、起的樣子，熱度條寫「收」） */
  retreat: boolean;
  layer: Layer;
  /** 樂句的第幾小節 0..3；破裡是破的第幾小節 */
  phraseBar: number;
  /** 這個小節線是一個樂句的開頭（換段、換變體、換根音只在這裡） */
  phraseStart: boolean;
  /** 型的第幾個變體（0 最疏）；層 1 以下用不到 */
  variant: number;
  /** 這一句第 4 小節用第幾個 fill */
  fill: number;
  /** 這一小節有沒有反拍（起的前半、收、破沒有） */
  backbeat: boolean;
  /** 破：低頻重擊與反拍抽掉、低鳴悶掉 */
  drop: boolean;
  /** 根音：相對 D 的半音（ROOTS 之一） */
  root: number;
  /** 整體音量（dB），還沒乘面板的起伏幅度 */
  gainDb: number;
  /** 明暗：乘在面板的總低通上，還沒乘起伏幅度 */
  bright: number;
  /** 音量、明暗在這個小節線瞬間切（進破、出破）；否則用約一小節滑過去 */
  instant: boolean;
  /** 這個小節線響暗鑼（再起、換了一種植物）；往上換層的暗鑼照舊由引擎另外判斷 */
  gong: boolean;
  /** 這一小節第 12 格吸入（下一個小節線要換層、或破的最後一小節） */
  inhale: boolean;
  /** 下一個小節線要換到哪一層；沒有要換是 null */
  pending: Layer | null;
};

const PHRASE_BARS = 4;
/** 停手的收：每幾小節退一段（熱度的收是一個樂句 4 小節） */
const IDLE_STEP_BARS = 2;
const XU_BARS = 4;
const QI_PHRASES = 2;
const TUI_PHRASES = 2;
const TUI_BARS = TUI_PHRASES * PHRASE_BARS;

/** 每一段的層、音量（dB）、明暗。推的明暗另外算（在這一段裡從 0.8 線性開到 1） */
const LOOK: Record<Section, { layer: Layer; gainDb: number; bright: number }> = {
  silent: { layer: 0, gainDb: 0, bright: 1 },
  xu: { layer: 1, gainDb: -6, bright: 0.45 },
  qi: { layer: 2, gainDb: -3, bright: 0.65 },
  tui: { layer: 2, gainDb: -1.5, bright: 0.8 },
  man: { layer: 3, gainDb: 0, bright: 1 },
  po: { layer: 3, gainDb: -4, bright: 0.5 },
};

/** 樂句第 4 小節決定的下一句：to 跟現在同一段＝留著 */
type Plan = { to: Section; retreat: boolean };

/** 每一場的亂數：種子往前走一步（黃金比例的跳距，讓相鄰的場不相關） */
const showSeed = (seed: number, n: number) => (seed + Math.imul(n, 0x9e3779b9)) >>> 0;

export class Show {
  /**
   * 抄近路（使用者聽過後：「有點難進入到高潮，高潮前畫面就滿了」）：熱度 ≥ l3 時，起與推各一句就往上，
   * 最快第 12 小節進滿（原本第 20 小節）。熱度沒過 l3 照原本的路走。
   * 第一版序 2 小節就跳推、第 6 小節進滿，使用者聽了「太快」，改回序走滿一句、不跳過起。
   */
  quick = false;
  /**
   * 第一筆直接進鼓（使用者：「直接重擊進來」）：begin() 不經過序，直接是起（變體 1、第一句沒有反拍），
   * 起固定走兩句（抄近路也是），所以最快還是第 12 小節進滿。序只留在往下收的尾巴。
   */
  direct = false;
  private rng: () => number;
  private shows = 0;
  private sec: Section = 'silent';
  private retreat = false;
  private phraseBar = 0;
  /** 這一段的第幾句（0 起） */
  private phraseNo = 0;
  /** 這一段的第幾小節（0 起） */
  private barNo = 0;
  private variant = 0;
  /** 每句加一，fill＝它除以 FILL_COUNT 的餘數：輪著用、不連續重複 */
  private fillNo = 0;
  private root = 0;
  /** 這一輪開始的根音（第一輪是 D；再起要換一個不同的） */
  private roundStart = 0;
  private manLen = 8;
  private poLen = 1;
  /** 滿裡輪流的兩個變體 */
  private manPair: [number, number] = [VARIANTS - 1, VARIANTS - 2];
  /** 留在同一段時：false＝這一句換變體、true＝換根音（錯開，不同時換） */
  private stayRoot = false;
  private plan: Plan | null = null;
  /** 破完之後回到哪一段（破的最後一小節就抽好，好知道要不要換層） */
  private reTarget: 'tui' | 'man' = 'tui';
  /** 每個變體最近一次用在這一場的第幾小節：再起時挑最久沒用的 */
  private used: number[] = [];
  private clock = 0;
  /** 換了一種植物：下一個樂句開頭換變體、響暗鑼 */
  private accent = false;
  private lastVoice: string | undefined;
  /** 停手的收從這一場的第幾小節退了最近一段；null＝沒有在停手的收 */
  private idleAt: number | null = null;

  constructor(private readonly seed: number) {
    this.rng = mulberry32(showSeed(seed, 0));
  }

  get section(): Section {
    return this.sec;
  }

  /** 無聲 → 序：新的一場（種子往前走一步，走法跟上一場不同） */
  begin(): ShowBar {
    this.shows++;
    this.rng = mulberry32(showSeed(this.seed, this.shows));
    this.sec = 'xu';
    this.retreat = false;
    this.phraseBar = 0;
    this.phraseNo = 0;
    this.barNo = 0;
    this.variant = 0;
    this.fillNo = 0;
    this.root = 0;
    this.roundStart = 0;
    this.plan = null;
    this.accent = false;
    this.stayRoot = false;
    this.idleAt = null;
    this.clock = 0;
    this.used = Array.from({ length: VARIANTS }, () => Number.NEGATIVE_INFINITY);
    if (this.direct) {
      this.sec = 'qi';
      this.variant = 1;
      this.used[1] = 0;
    }
    return this.out({ phraseStart: true });
  }

  /** 回到無聲（fade、退到底、reset）。下一次 begin() 是新的一場 */
  silence(): void {
    this.sec = 'silent';
    this.retreat = false;
    this.plan = null;
    this.accent = false;
    this.idleAt = null;
  }

  /** 無聲時的小節：只有風，音量與明暗回到原本的 */
  idle(): ShowBar {
    this.silence();
    return this.out({});
  }

  /**
   * 從鎖層或演出關掉的狀態接回來：照當下的層接成一段，樂句位置照舊。
   * 層 1＝序（已經滿 4 小節）、層 2＝推（已經走完、留著）、層 3＝滿（從頭算）。
   */
  resume(layer: Layer, phraseBar: number): void {
    if (layer === 0) {
      this.silence();
      return;
    }
    if (this.used.length === 0) {
      this.used = Array.from({ length: VARIANTS }, () => Number.NEGATIVE_INFINITY);
    }
    this.sec = layer === 1 ? 'xu' : layer === 2 ? 'tui' : 'man';
    this.retreat = false;
    this.phraseBar = phraseBar % PHRASE_BARS;
    this.phraseNo = layer === 1 ? 1 : layer === 2 ? TUI_PHRASES : 0;
    this.barNo = layer === 2 ? TUI_BARS : XU_BARS;
    this.variant = layer === 3 ? VARIANTS - 1 : layer === 2 ? 2 : 0;
    this.root = 0;
    this.manLen = 8;
    this.manPair = [VARIANTS - 1, VARIANTS - 2];
    this.stayRoot = false;
    this.plan = null;
    this.idleAt = null;
  }

  /** 放開一筆的植物種類：跟上一筆不同＝重音（無聲時不算，那一筆是開場） */
  plant(voice: string): void {
    if (this.lastVoice !== undefined && voice !== this.lastVoice && this.sec !== 'silent') {
      this.accent = true;
    }
    this.lastVoice = voice;
  }

  /**
   * 每個小節線（不在無聲時）。h＝熱度 0..1；idle＝停手超過 idleSec：
   * 第一個小節線就退一段，之後每 2 小節再退一段，熱度多高都一樣。又在畫了就照規則從所在的段往上走。
   */
  bar(h: number, o: LayerOpts, idle = false): ShowBar {
    this.clock++;
    if (this.sec === 'silent') return this.out({});
    if (idle) {
      if (this.idleAt === null || this.clock - this.idleAt >= IDLE_STEP_BARS)
        return this.idleStep();
      this.phraseBar = (this.phraseBar + 1) % PHRASE_BARS;
      this.barNo++;
      return this.out({});
    }
    this.idleAt = null;
    if (this.sec === 'po') {
      this.barNo++;
      this.phraseBar = this.barNo;
      if (this.barNo < this.poLen) {
        if (this.barNo === this.poLen - 1) this.drawReTarget();
        return this.out({});
      }
      return this.restart();
    }
    this.phraseBar = (this.phraseBar + 1) % PHRASE_BARS;
    this.barNo++;
    if (this.phraseBar === 0) {
      const gong = this.startPhrase(this.plan ?? { to: this.sec, retreat: false });
      this.plan = null;
      // 進破：out() 的預設（破的第 0 小節）就是瞬間切
      return this.out({ phraseStart: true, gong });
    }
    if (this.phraseBar === PHRASE_BARS - 1) this.plan = this.decide(h, o);
    return this.out({});
  }

  /** 樂句開頭：照第 4 小節的決定換段或留著，挑這一句的變體與根音。回傳要不要響暗鑼 */
  private startPhrase(plan: Plan): boolean {
    const before = this.variant;
    if (plan.to !== this.sec) this.enter(plan.to);
    else this.stay();
    this.retreat = plan.retreat && plan.to !== 'silent';
    this.fillNo++;
    if (this.sec === 'po') return false; // 換植物的重音等破完、再起一起響
    let gong = false;
    if (this.accent) {
      this.accent = false;
      if (LOOK[this.sec].layer >= 2) {
        if (this.variant === before) this.variant = this.neighbor(this.variant, 0);
        gong = true;
      }
    }
    this.used[this.variant] = this.clock;
    return gong;
  }

  private enter(to: Section): void {
    this.sec = to;
    this.phraseNo = 0;
    this.barNo = 0;
    this.stayRoot = false;
    switch (to) {
      case 'silent':
      case 'xu':
        this.root = 0;
        break;
      case 'qi':
        // 起（也是收的樣子）：最疏的變體、沒有反拍、根音 D
        this.variant = 0;
        this.root = 0;
        break;
      case 'tui':
        this.variant = Math.min(VARIANTS - 1, this.variant + 1);
        this.root = this.up(this.root);
        break;
      case 'man':
        this.manLen = this.rng() < 0.5 ? 8 : 16;
        this.manPair = [VARIANTS - 1, VARIANTS - 2];
        this.variant = this.manPair[0];
        break;
      case 'po':
        this.poLen = this.rng() < 0.5 ? 1 : 2;
        if (this.poLen === 1) this.drawReTarget();
        break;
    }
  }

  /** 留在同一段的下一句 */
  private stay(): void {
    this.phraseNo++;
    switch (this.sec) {
      case 'qi':
        this.variant = this.direct ? 2 : 1;
        break;
      case 'tui':
        if (this.phraseNo < TUI_PHRASES) {
          // 推還沒走完：每句往密走一步、根音往上一步
          this.variant = Math.min(VARIANTS - 1, this.variant + 1);
          this.root = this.up(this.root);
        } else if (this.stayRoot) {
          this.root = this.pick(ROOTS.filter((r) => r !== this.root));
          this.stayRoot = false;
        } else {
          this.variant = this.neighbor(this.variant, 1);
          this.stayRoot = true;
        }
        break;
      case 'man':
        this.variant = this.manPair[this.phraseNo % 2] as number;
        if (this.phraseNo === 1) this.root = this.pick(MAN_ROOTS.filter((r) => r !== this.root));
        break;
      default:
        // 序：只有第一拍一下，型與根音都用不到（根音照舊 D）
        break;
    }
  }

  /** 樂句第 4 小節：下一句去哪。往下只看熱度 */
  private decide(h: number, o: LayerOpts): Plan {
    const { l2, l3, margin, floor } = o;
    const stay: Plan = { to: this.sec, retreat: false };
    switch (this.sec) {
      case 'xu':
        if (h < floor) return { to: 'silent', retreat: true };
        return h >= l2 ? { to: 'qi', retreat: false } : stay;
      case 'qi':
        if (h < l2 - margin) return { to: 'xu', retreat: true };
        if (this.quick && h >= l3 && !this.direct) return { to: 'tui', retreat: false };
        return this.phraseNo + 1 >= QI_PHRASES ? { to: 'tui', retreat: false } : stay;
      case 'tui':
        if (h < l2 - margin) return { to: 'qi', retreat: true };
        if (this.quick && h >= l3) return { to: 'man', retreat: false };
        return this.phraseNo + 1 >= TUI_PHRASES && h >= l3 ? { to: 'man', retreat: false } : stay;
      case 'man':
        if (h < l3 - margin) return { to: 'qi', retreat: true };
        return this.phraseNo + 1 >= this.manLen / PHRASE_BARS ? { to: 'po', retreat: false } : stay;
      default:
        return stay;
    }
  }

  /** 停手的收退一段：滿／推／破 → 起 → 序 → 無聲（起是最疏的變體、沒有反拍；根音回 D） */
  private idleStep(): ShowBar {
    const to: Section = this.sec === 'xu' ? 'silent' : this.sec === 'qi' ? 'xu' : 'qi';
    this.enter(to);
    this.retreat = to !== 'silent';
    this.phraseBar = 0;
    this.plan = null;
    this.accent = false;
    this.fillNo++;
    this.idleAt = to === 'silent' ? null : this.clock;
    this.used[this.variant] = this.clock;
    return this.out({ phraseStart: true });
  }

  private drawReTarget(): void {
    this.reTarget = this.rng() < 0.5 ? 'tui' : 'man';
  }

  /** 破完：再起。回到推或直接滿，換這一場最久沒用的變體、根音從跟上一輪不同的音開始，響暗鑼 */
  private restart(): ShowBar {
    const to = this.reTarget;
    const roots = ROOTS.filter(
      (r) => r !== this.root && r !== this.roundStart && !(to === 'tui' && r === 7),
    );
    this.root = this.pick(roots);
    this.roundStart = this.root;
    this.sec = to;
    this.retreat = false;
    this.phraseBar = 0;
    this.phraseNo = 0;
    this.barNo = 0;
    this.stayRoot = false;
    this.fillNo++;
    if (to === 'tui') {
      // 推會往密走：從還能往上走的那幾個裡挑最久沒用的
      this.variant = this.leastUsed(range(1, VARIANTS - 2))[0] as number;
    } else {
      this.manLen = this.rng() < 0.5 ? 8 : 16;
      const [a, b] = this.leastUsed(range(Math.floor(VARIANTS / 2), VARIANTS - 1));
      this.manPair = [a as number, b as number];
      this.variant = this.manPair[0];
    }
    this.accent = false;
    this.used[this.variant] = this.clock;
    return this.out({ phraseStart: true, gong: true, instant: true });
  }

  private out(o: { phraseStart?: boolean; gong?: boolean; instant?: boolean }): ShowBar {
    const look = LOOK[this.sec];
    const po = this.sec === 'po';
    const bright =
      this.sec === 'tui'
        ? look.bright + (1 - look.bright) * Math.min(1, (this.barNo + 1) / TUI_BARS)
        : look.bright;
    const backbeat =
      look.layer >= 2 && !po && !(this.sec === 'qi' && (this.phraseNo === 0 || this.retreat));
    const pending = this.pendingLayer();
    const poLast = po && this.barNo === this.poLen - 1;
    return {
      section: this.sec,
      retreat: this.retreat,
      layer: look.layer,
      phraseBar: this.phraseBar,
      phraseStart: o.phraseStart ?? false,
      variant: this.variant,
      fill: this.fillNo % FILL_COUNT,
      backbeat,
      drop: po,
      root: this.root,
      // 第一筆直接進鼓時，起與推再低 1 dB（−4、−2.5）：跟滿的差拉開
      gainDb:
        this.direct && (this.sec === 'qi' || this.sec === 'tui') ? look.gainDb - 1 : look.gainDb,
      bright,
      instant: o.instant ?? (po && this.barNo === 0),
      gong: o.gong ?? false,
      inhale: pending !== null || poLast,
      pending,
    };
  }

  private pendingLayer(): Layer | null {
    const now = LOOK[this.sec].layer;
    let next: Section | null = null;
    if (this.sec === 'po') {
      if (this.barNo === this.poLen - 1) next = this.reTarget;
    } else if (this.plan && this.phraseBar === PHRASE_BARS - 1) next = this.plan.to;
    if (next === null) return null;
    const layer = LOOK[next].layer;
    return layer === now ? null : layer;
  }

  /** 根音往上一步或兩步（抽），到 A 為止 */
  private up(root: number): number {
    const i = Math.max(0, ROOTS.indexOf(root as (typeof ROOTS)[number]));
    const step = this.rng() < 0.5 ? 1 : 2;
    return ROOTS[Math.min(ROOTS.length - 1, i + step)] as number;
  }

  /** 相鄰的變體（±1，抽），夾在 min..VARIANTS−1 */
  private neighbor(v: number, min: number): number {
    const down = v - 1 >= min;
    const upOk = v + 1 <= VARIANTS - 1;
    if (down && upOk) return this.rng() < 0.5 ? v - 1 : v + 1;
    return down ? v - 1 : v + 1;
  }

  private pick<T>(xs: readonly T[]): T {
    return xs[Math.floor(this.rng() * xs.length)] as T;
  }

  /** 照最近一次用到的時間由舊到新排（一樣舊的照編號） */
  private leastUsed(vs: number[]): number[] {
    const at = (v: number) => this.used[v] ?? Number.NEGATIVE_INFINITY;
    return [...vs].sort((a, b) => at(a) - at(b) || a - b);
  }
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
