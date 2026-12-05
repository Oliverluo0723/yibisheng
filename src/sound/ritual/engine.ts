// RitualEngine：「暗」的新引擎（ritual）。把 SoundEngine 的事件與拍子翻成各聲部的呼叫，
// 持有唯一的音樂狀態（層、型、段落、每株樹的種子）。演出開著（預設）時音樂自己往前走：
// 序 → 起 → 推 → 滿 → 破 → 再起…，有變體、根音會移、音量與明暗有起伏，熱度是天花板（ritual-show 設計）。
// 演出關掉或鎖層時是原本的行為：層跟著熱度一句一層地升降，每一層裡面型不變（spec §1、§4）。
// 這個檔不 import Tone.js，聲音全部透過 deps 發出，所以可以用假的聲部測。
import { mulberry32 } from '../../growth/rng';
import type { GrowthEvent } from '../../growth/types';
import type { Gesture } from '../../strokes/gesture';
import type { StrokePoint } from '../../strokes/types';
import { TreeChoir } from '../botanica/treeChoir';
import type { PlantInfo, SoundEngine, WitherEvent } from '../engine';
import { HEAT_BUMP, Heat } from '../theory/heat';
import { type BarResult, LayerMachine } from './layerMachine';
import type { ExtraName, RitualParams, Toggle } from './params';
import {
  backbeatAt,
  type Hit,
  type Layer,
  lowHits,
  PATTERNS,
  type PatternId,
  topAt,
} from './patterns';
import type { Section, ShowBar } from './show';
import { treeNote } from './treePitch';
import {
  type BedVoice,
  type DroneVoice,
  type ExtraVoices,
  type HitVoice,
  MIX_NAMES,
  type MixName,
  type RitualClock,
  type RitualOutput,
  type TopVoice,
  type TreeVoices,
} from './types';

export type RitualDeps = {
  hits: HitVoice;
  /** 尖的一層與重擊起音的尖；沒給＝沒有這些聲音 */
  top?: TopVoice;
  drone: DroneVoice;
  bed: BedVoice;
  trees: TreeVoices;
  extras: ExtraVoices;
  clock: RitualClock;
  output: RitualOutput;
  /** 毫秒（performance.now()）：熱度、枯聲的間隔、喉音的逾時用 */
  now: () => number;
  seed?: number;
};

/** 口簧：2 小節 32 格裡的固定動機，都不在 0、4、8、12 這些拍點上 */
export const HARP_STEPS: readonly number[] = [3, 7, 10, 14, 18, 19, 23, 26, 27, 30, 31];
/** 人聲點綴：層 2 以上這兩格；層 3 再多 SPRINKLE_DENSE（2 小節 32 格，都避開拍點） */
export const SPRINKLE_STEPS: readonly number[] = [6, 22];
export const SPRINKLE_DENSE: readonly number[] = [2, 14, 26];
const SPRINKLE_FULL: readonly number[] = [...SPRINKLE_STEPS, ...SPRINKLE_DENSE].sort(
  (a, b) => a - b,
);
/**
 * 人聲點綴每一格的小幅變調（半音），用試聽頁 z-extras.ts 的 SPRINKLE 裡的值。
 * 用哪一片：這一格在 SPRINKLE_FULL 的第幾個（層 2、層 3 同一格同一片），後兩小節再往後挪 5 片，
 * 所以 4 小節裡最多 10 片不同的（試聽頁是 4 小節 20 格）。
 */
export const SPRINKLE_SEMI: Readonly<Record<number, number>> = {
  2: 3,
  6: 0,
  14: -5,
  22: 2,
  26: -2,
};

/** 枝斷的枯聲至少隔這麼久（ms）：一株全枯時幾十條枝擠在幾秒內斷 */
const CRACK_GAP_MS = 1500;
/** 筆停這麼久（ms）沒有 penMove 就當放開，喉音自己收 */
const THROAT_TIMEOUT_MS = 250;
/** 層 3 樹聲不打留白的折：密度乘這個（等於一定過） */
const NO_THINNING = 1e6;

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

export class RitualEngine implements SoundEngine {
  private readonly machine: LayerMachine;
  private readonly choir: TreeChoir;
  private readonly heatState = new Heat();
  /** 畫面那份熱度；null = 用引擎自己的 */
  private externalHeat: number | null = null;
  /** 每株的種子：樹聲的動機由它決定 */
  private readonly seeds = new Map<number, number>();
  private starting: Promise<void> | null = null;
  private stopTick: (() => void) | null = null;
  private volume = 0.8;
  private muted = false;
  /** 最近一個小節線的結果：這一小節的樂句位置、要不要換層 */
  private barState: BarResult | null = null;
  /** 這一小節的低頻重擊（小節線算一次） */
  private barHits: Hit[] = [];
  private lastCrackAt = Number.NEGATIVE_INFINITY;
  /** 喉音開著時最近一次 penMove 的時間；null = 收著 */
  private penAt: number | null = null;
  /** 最近排的那一格（拍子回呼給的 AudioContext 秒、第幾格）：算「離下一個小節線還多久」用 */
  private lastStep: { time: number; sixteenth: number } | null = null;
  /** 這一小節有沒有反拍（演出：起的前半、收、破沒有；原本＝層 2 以上） */
  private barBackbeat = true;
  /** 現在的根音（相對 D 的半音）：低頻重擊與低鳴跟著它 */
  private rootSemi = 0;
  private muffled = false;
  /** 最近送給總線的演出音量與明暗（一樣的不重送） */
  private sentShow = { gainDb: 0, bright: 1 };
  /** 最後一次在畫（筆按著在動、放開一筆）的時間（ms）。植物自己在長不算 */
  private drawnAt = Number.NEGATIVE_INFINITY;
  /** 這一筆的進場已經排了（等第一個小節線） */
  private entryArmed = false;

  constructor(
    private readonly params: RitualParams,
    private readonly deps: RitualDeps,
  ) {
    const seed = deps.seed ?? Date.now();
    // 型的抽籤、樹的留白、演出的走法各用一支：樹多樹少、段落怎麼走都不會改變抽到哪個型
    this.machine = new LayerMachine(mulberry32(seed), params.layers, (seed ^ 0x2c1b3c6d) >>> 0);
    this.choir = new TreeChoir(mulberry32((seed ^ 0x5bd1e995) >>> 0));
  }

  get layer(): Layer {
    return this.machine.layer;
  }

  get pattern(): PatternId {
    return this.machine.pattern;
  }

  get bpm(): number {
    return PATTERNS[this.machine.pattern].bpm;
  }

  /** 演出現在在哪一段；演出關掉、鎖層、還沒走過任何小節線是 null（熱度條照舊顯示層） */
  get section(): Section | null {
    return this.barState?.show?.section ?? null;
  }

  /** 收：這一句是往下退的那一段 */
  get retreating(): boolean {
    return this.barState?.show?.retreat ?? false;
  }

  /** 根音：相對 D 的半音（0 D、3 F、5 G、7 A、−2 C）；演出關掉時是 0 */
  get root(): number {
    return this.rootSemi;
  }

  /** 整幅畫目前的熱度 0..1：畫面給的優先，否則引擎自己算的。不是有限數當 0 */
  heat(nowMs = this.deps.now()): number {
    return clamp01(this.externalHeat ?? this.heatState.value(nowMs));
  }

  /** 畫面那份熱度；null = 回到引擎自己的 */
  setHeat(h: number | null): void {
    this.externalHeat = h;
  }

  /** 重複呼叫只做一次（同時呼叫也是同一個 Promise） */
  start(): Promise<void> {
    this.starting ??= this.boot();
    return this.starting;
  }

  private async boot(): Promise<void> {
    await this.deps.output.start();
    this.applyParams();
    this.pushVolume();
    this.deps.bed.start();
    this.deps.clock.start(this.bpm);
    this.stopTick ??= this.deps.clock.everySixteenth((time, s, bar) =>
      this.onSixteenth(time, s, bar),
    );
  }

  /** 畫線中不出聲：放開、開始長了才算（喉音另外走 penMove） */
  onStrokePoint(_p: StrokePoint): void {}

  /** 放開一筆。所有植物種類都算、都有聲部；換了一種植物是演出的重音 */
  onPlantStart(seed: number, voice?: string, info?: PlantInfo): void {
    const now = this.deps.now();
    this.drawnAt = now;
    this.heatState.add(now, HEAT_BUMP.plant);
    const aliveBefore = this.choir.aliveCount;
    if (info) {
      this.choir.add(info.id, seed, info.gesture, now);
      this.seeds.set(info.id, seed);
    }
    if (voice !== undefined) this.machine.plant(voice);
    if (!this.armEntry(aliveBefore)) this.machine.stroke(aliveBefore);
  }

  /**
   * 安靜登記一株已經在畫面上的植物（從別的引擎切過來時，04 的設計 §4.1）：
   * 加進合唱但不算一筆（不碰層的狀態機、不推熱度），所以光是切換不會從無聲出來。
   * grown01＝長到幾成：點亮對應的格子（長完的株不會再送 onGrowth）；再照 wither01 熄格，
   * 跟 onPlantWither 一樣，但枯到 1 只是不登記，不響枯聲（安靜）。
   */
  adoptPlant(id: number, seed: number, gesture: Gesture, grown01: number, wither01: number): void {
    this.choir.add(id, seed, gesture, this.deps.now());
    this.seeds.set(id, seed);
    this.choir.grow(id, clamp01(grown01));
    const w = clamp01(wither01);
    if (w > 0 && this.choir.witherTo(id, w) === 'died') this.seeds.delete(id);
  }

  /**
   * 拍手枯園（04 的設計 §4.5）：下一個小節線直接退到無聲，只剩風底。型不重抽；
   * 下一筆照「無聲 → 層 1」的規則重新開始。樹聲不歸這裡管：照每株的枯度熄格。
   */
  fade(): void {
    this.machine.fade();
  }

  /**
   * 離下一個還沒排的小節線（fade() 生效的那一個）還有幾毫秒，照現在的速度、從聽得到的「現在」算。
   * 拍子會提早排（Tone 的 lookAhead），所以剛好在小節線前一點點問，得到的是再下一個小節線。
   * nowMs（跟 deps.now() 同一個時鐘，預設就是它）：問的是那個時間點離小節線多久，不會是負的。
   * 拍子還沒走（還沒 start、還沒排過任何一格、dispose 之後）回一小節的長度（現在的速度）。
   */
  msToNextBar(nowMs?: number): number {
    const barMs = (60000 / this.bpm) * 4;
    const last = this.lastStep;
    if (!last || !this.stopTick || !this.deps.clock.running) return barMs;
    const stepSec = 60 / this.bpm / 4;
    const barAt = last.time + (16 - last.sixteenth) * stepSec;
    const later = nowMs === undefined ? 0 : nowMs - this.deps.now();
    const ms = (barAt - this.deps.clock.now()) * 1000 - later;
    return Number.isFinite(ms) ? Math.max(0, ms) : barMs;
  }

  /** 枝不直接出聲：點亮這株的格子，等拍子 */
  onGrowth(e: GrowthEvent, _voice?: string, plantId?: number): void {
    this.heatState.add(this.deps.now(), e.kind === 'leaf' ? HEAT_BUMP.leaf : HEAT_BUMP.branch);
    if (e.kind === 'branch' && plantId !== undefined && this.choir.has(plantId)) {
      this.choir.grow(plantId, e.progress);
    }
  }

  onPlantDone(): void {}

  /** 枝斷響枯聲（至少隔 1.5 秒）；葉子不出聲。不推熱度 */
  onWither(e: WitherEvent, _voice?: string, _plantId?: number): void {
    if (e.kind !== 'branch') return;
    this.crack(this.deps.now(), true);
  }

  /** 一株枯到幾成：照比例熄格，到 1 全熄＝死，響一次枯聲 */
  onPlantWither(plantId: number, progress: number, _voice?: string): void {
    if (this.choir.witherTo(plantId, progress) !== 'died') return;
    this.seeds.delete(plantId);
    this.crack(this.deps.now(), false);
  }

  /** 復原、清空：這株從合唱消失，之後不再響也不占株數 */
  onPlantRemove(plantId: number): void {
    this.choir.remove(plantId);
    this.seeds.delete(plantId);
  }

  setVolume(v: number): void {
    this.volume = v;
    this.pushVolume();
  }

  setMuted(b: boolean): void {
    this.muted = b;
    this.pushVolume();
  }

  /**
   * 筆按著（04 每一格都叫，筆停著不動也叫，speed 0）：speed 0..1（筆速 ÷ 最大筆速）。
   * 喉音開著才出聲；在畫的時間不管喉音開不開都記（演出的停手就收看它）
   */
  penMove(speed: number): void {
    const now = this.deps.now();
    this.drawnAt = now;
    if (!this.params.extras.throat.enabled) return;
    this.deps.extras.throat(clamp01(speed));
    this.penAt = now;
  }

  penUp(): void {
    this.closeThroat();
    // 筆一放開就進場：04 要等收筆的筆鋒畫完（約 0.1–0.2 秒）才叫 onPlantStart，等它就晚了
    this.armEntry(this.choir.aliveCount);
  }

  /**
   * 第一筆直接進鼓：無聲時放開一筆，拍子從這一下重新起算，下一格就是第 0 小節第 0 格，
   * 重擊馬上進來（不等小節線）。回傳有沒有接手這一筆的進場。同一筆的 penUp 與 onPlantStart 只算一次。
   */
  private armEntry(aliveBefore: number): boolean {
    const p = this.params;
    if (!p.show.enabled || !p.show.direct || p.forceLayer !== null) return false;
    if (this.machine.layer !== 0 || !this.stopTick) return false;
    if (this.entryArmed) return true;
    this.entryArmed = true;
    this.deps.clock.restart?.();
    this.lastStep = null;
    this.machine.stroke(aliveBefore);
    return true;
  }

  /** 面板改了之後呼叫：音量推到每一路、低通、門檻、鎖層、型 */
  applyParams(): void {
    const p = this.params;
    const out = this.deps.output;
    out.setLowpass(p.lowpassHz);
    for (const name of MIX_NAMES) {
      const t = this.toggle(name);
      out.setLevel(name, t.enabled ? t.volume : 0);
    }
    this.deps.trees.setTone(p.trees.toneHz);
    this.machine.opts = { ...p.layers };
    this.machine.force(p.forceLayer);
    this.machine.setShow(p.show.enabled, p.show.quick, p.show.direct);
    this.machine.setPattern(p.pattern);
    if (!p.extras.throat.enabled) this.closeThroat();
  }

  dispose(): void {
    this.stopTick?.();
    this.stopTick = null;
    this.lastStep = null;
    this.penAt = null;
    this.deps.extras.throat(null);
    this.deps.output.dispose();
  }

  private toggle(name: MixName): Toggle {
    const p = this.params;
    switch (name) {
      case 'body':
      case 'sub':
      case 'harm':
      case 'backbeat':
      case 'top':
      case 'drone':
      case 'bed':
      case 'trees':
        return p[name];
      default:
        return p.extras[name as ExtraName];
    }
  }

  private pushVolume(): void {
    this.deps.output.setVolume(this.muted ? 0 : this.volume);
  }

  private closeThroat(): void {
    if (this.penAt === null) return;
    this.penAt = null;
    this.deps.extras.throat(null);
  }

  /** gap＝枝斷要隔 CRACK_GAP_MS；一株枯完不受限，但也算進間隔 */
  private crack(now: number, gap: boolean): void {
    if (!this.params.extras.crack.enabled) return;
    if (gap && now - this.lastCrackAt < CRACK_GAP_MS) return;
    this.lastCrackAt = now;
    this.deps.extras.crack();
  }

  private onSixteenth(time: number, sixteenth: number, bar: number): void {
    if (this.penAt !== null && this.deps.now() - this.penAt > THROAT_TIMEOUT_MS) {
      this.closeThroat();
    }
    this.lastStep = { time, sixteenth };
    const heat = this.heat();
    if (sixteenth === 0) this.onBar(time, heat);
    const p = this.params;
    const { hits, extras } = this.deps;
    const layer = this.machine.layer;
    const beatSec = 60 / this.bpm;

    // 低頻重擊：body、sub、harm 的開關只管音量，不影響呼叫
    const lenMul = PATTERNS[this.machine.pattern].lenMul * p.hitLength;
    const semi = this.rootSemi;
    const show = this.barState?.show ?? null;
    // 進滿前停一拍：推的最後一小節最後一拍全部切掉，小節線砸回來
    const stop =
      !!show && p.show.stopBeat && show.section === 'tui' && show.pending === 3 && sixteenth >= 12;
    if (stop && sixteenth === 12) this.deps.output.cut?.(time, time + beatSec);
    const top = this.deps.top;
    if (!stop) {
      for (const h of this.barHits) {
        if (h.step !== sixteenth) continue;
        hits.low(time, h.vel, lenMul, semi);
        top?.click(time, h.vel);
      }
      if (this.barBackbeat && backbeatAt(layer, sixteenth) && p.backbeat.enabled) {
        hits.backbeat(time);
      }
    }
    // 尖的一層：只在層 3（滿、破；鎖層 3）。破裡拍抽掉，金屬與細碎高音留著
    if (top && layer === 3 && p.top.enabled) {
      const t = topAt(this.barState?.phraseBar ?? 0, sixteenth);
      if (t.clap > 0 && !show?.drop) top.clap(time, t.clap);
      if (t.metal > 0) {
        top.metal(time, t.metal);
        if (t.roll) top.metal(time + beatSec / 8, t.metal * 0.6);
      }
      top.hat(time, t.hat);
    }

    // 已決定要換層的那一小節（演出另外加破的最後一小節），最後一拍吸入（小節線切斷）
    if (sixteenth === 12 && !stop && this.barState?.inhale && p.extras.inhale.enabled) {
      extras.inhale(time, beatSec);
    }

    const at32 = (bar & 1) * 16 + sixteenth;
    if (layer === 3 && p.extras.harp.enabled) {
      const i = HARP_STEPS.indexOf(at32);
      if (i >= 0) extras.harp(time, i);
    }
    if (layer >= 2 && !stop && p.extras.sprinkle.enabled) {
      const steps = layer === 3 ? SPRINKLE_FULL : SPRINKLE_STEPS;
      if (steps.includes(at32)) {
        const i = SPRINKLE_FULL.indexOf(at32) + SPRINKLE_FULL.length * ((bar >> 1) & 1);
        extras.sprinkle(time, i, SPRINKLE_SEMI[at32] ?? 0);
      }
    }

    // 樹聲：演出裡跟著音樂停——無聲時不響、序時照留白預算最疏的走（§4.7）；
    // 演出關掉或鎖層時照原本，不看層：樹活著就響。層 3 不打留白的折
    const section = this.barState?.show?.section;
    if (p.trees.enabled && section !== 'silent' && !stop) {
      this.treeNotes(time, sixteenth, bar, section === 'xu' ? 0 : heat, layer);
    }
  }

  /** 停手超過 show.idleSec（演出關掉或鎖層時狀態機不看它） */
  private idle(): boolean {
    const sec = this.params.show.idleSec;
    const limit = Number.isFinite(sec) && sec > 0 ? sec * 1000 : 0;
    return this.deps.now() - this.drawnAt > limit;
  }

  private onBar(time: number, heat: number): void {
    this.entryArmed = false;
    const prev = this.machine.layer;
    const r = this.machine.bar(heat, this.idle());
    this.barState = r;
    const p = this.params;
    const { drone, extras, clock } = this.deps;
    const pattern = PATTERNS[r.pattern];
    if (r.patternChanged) clock.setBpm(pattern.bpm, time);
    const barSec = (60 / pattern.bpm) * 4;
    const s = r.show;
    // 演出：這一句的變體與 fill，破抽掉低頻；原本：基本的型
    if (!s) this.barHits = lowHits(pattern, r.phraseBar, r.layer);
    else this.barHits = s.drop ? [] : lowHits(pattern, r.phraseBar, r.layer, s.variant, s.fill);
    this.barBackbeat = s ? s.backbeat : true;

    const root = s ? s.root : 0;
    if (root !== this.rootSemi) {
      this.rootSemi = root;
      drone.setRoot(root, time, barSec / 2);
    }
    const muffled = s?.drop ?? false;
    if (muffled !== this.muffled) {
      this.muffled = muffled;
      drone.muffle(muffled, time);
    }
    if (prev === 0 && r.layer >= 1) drone.setOn(true, time);
    else if (prev >= 1 && r.layer === 0) drone.setOn(false, time);
    if (r.layer >= 1 && p.drone.enabled) drone.bar(time);

    // 往上換到層 2、層 3；演出另外在再起與換了一種植物時響
    // 從無聲直接進場的那一下不響暗鑼（只要重擊）
    const up = r.changed && r.layer > prev && r.layer >= 2 && prev !== 0;
    if ((up || s?.gong) && p.extras.gong.enabled) extras.gong(time);

    if (p.extras.breath.enabled) {
      if (r.layer >= 1) extras.breath(time, r.phraseBar % 2 === 0 ? 0 : 1, barSec);
      else if (prev >= 1) extras.breath(time, 'off', barSec);
    }
    this.pushShow(s, time, barSec);
  }

  /** 演出的音量與明暗：乘上面板的起伏幅度；一小節滑過去（進出破瞬間切）。一樣的值不重送 */
  private pushShow(s: ShowBar | null, at: number, barSec: number): void {
    const d = clamp01(this.params.show.dynamics);
    const gainDb = s && d > 0 ? s.gainDb * d : 0;
    const bright = s && d > 0 ? s.bright + (1 - s.bright) * (1 - d) : 1;
    const last = this.sentShow;
    if (gainDb === last.gainDb && bright === last.bright) return;
    this.sentShow = { gainDb, bright };
    this.deps.output.setShow(gainDb, bright, at, s?.instant ? 0 : barSec);
  }

  private treeNotes(time: number, sixteenth: number, bar: number, heat: number, layer: Layer) {
    const t = this.params.trees;
    const density = layer === 3 ? t.density * NO_THINNING : t.density;
    const hits = this.choir.tick(sixteenth, bar, heat, { maxActive: t.maxActive, density });
    for (const h of hits) {
      const v = h.voice;
      const n = treeNote(this.seeds.get(h.treeId) ?? h.treeId, v.register, sixteenth, bar, t.range);
      this.deps.trees.note(t.timbre, {
        at: time,
        treeId: h.treeId,
        midi: n.midi,
        glide: v.reverse ? -Math.abs(n.glide) : n.glide,
        vel: n.vel,
        durSec: v.lengthSec,
        pan: v.pan * 0.5,
        gainDb: v.gainDb,
      });
    }
  }
}
