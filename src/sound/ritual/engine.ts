// RitualEngine：「暗」的新引擎（ritual）。把 SoundEngine 的事件與拍子翻成各聲部的呼叫，
// 持有唯一的音樂狀態（層、型、每株樹的種子）。起伏只來自使用者畫不畫：層跟著熱度一句一層地升降，
// 每一層裡面型不變、一直重複（spec §1、§4）。這個檔不 import Tone.js，聲音全部透過 deps 發出，
// 所以可以用假的聲部測。
import { mulberry32 } from '../../growth/rng';
import type { GrowthEvent } from '../../growth/types';
import type { StrokePoint } from '../../strokes/types';
import { TreeChoir } from '../botanica/treeChoir';
import type { PlantInfo, SoundEngine, WitherEvent } from '../engine';
import { HEAT_BUMP, Heat } from '../theory/heat';
import { type BarResult, LayerMachine } from './layerMachine';
import type { ExtraName, RitualParams, Toggle } from './params';
import { backbeatAt, type Hit, type Layer, lowHits, PATTERNS, type PatternId } from './patterns';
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
  type TreeVoices,
} from './types';

export type RitualDeps = {
  hits: HitVoice;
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

  constructor(
    private readonly params: RitualParams,
    private readonly deps: RitualDeps,
  ) {
    const seed = deps.seed ?? Date.now();
    // 型的抽籤和樹的留白各用一支：樹多樹少不會改變抽到哪個型
    this.machine = new LayerMachine(mulberry32(seed), params.layers);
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

  /** 放開一筆。所有植物種類都算、都有聲部 */
  onPlantStart(seed: number, _voice?: string, info?: PlantInfo): void {
    const now = this.deps.now();
    this.heatState.add(now, HEAT_BUMP.plant);
    const aliveBefore = this.choir.aliveCount;
    if (info) {
      this.choir.add(info.id, seed, info.gesture, now);
      this.seeds.set(info.id, seed);
    }
    this.machine.stroke(aliveBefore);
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

  /** 筆按著在動：speed 0..1（筆速 ÷ 最大筆速） */
  penMove(speed: number): void {
    if (!this.params.extras.throat.enabled) return;
    this.deps.extras.throat(clamp01(speed));
    this.penAt = this.deps.now();
  }

  penUp(): void {
    this.closeThroat();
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
    this.machine.setPattern(p.pattern);
    if (!p.extras.throat.enabled) this.closeThroat();
  }

  dispose(): void {
    this.stopTick?.();
    this.stopTick = null;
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
    const heat = this.heat();
    if (sixteenth === 0) this.onBar(time, heat);
    const p = this.params;
    const { hits, extras } = this.deps;
    const layer = this.machine.layer;
    const beatSec = 60 / this.bpm;

    // 低頻重擊：body、sub、harm 的開關只管音量，不影響呼叫
    const lenMul = PATTERNS[this.machine.pattern].lenMul * p.hitLength;
    for (const h of this.barHits) if (h.step === sixteenth) hits.low(time, h.vel, lenMul);
    if (backbeatAt(layer, sixteenth) && p.backbeat.enabled) hits.backbeat(time);

    // 已決定要換層的那一小節，最後一拍吸入（小節線切斷）
    const pending = this.barState?.pending ?? null;
    if (sixteenth === 12 && pending !== null && p.extras.inhale.enabled) {
      extras.inhale(time, beatSec);
    }

    const at32 = (bar & 1) * 16 + sixteenth;
    if (layer === 3 && p.extras.harp.enabled) {
      const i = HARP_STEPS.indexOf(at32);
      if (i >= 0) extras.harp(time, i);
    }
    if (layer >= 2 && p.extras.sprinkle.enabled) {
      const i = (layer === 3 ? SPRINKLE_FULL : SPRINKLE_STEPS).indexOf(at32);
      if (i >= 0) extras.sprinkle(time, i);
    }

    // 樹聲不看層：樹活著就響。層 3 不打留白的折
    if (p.trees.enabled) this.treeNotes(time, sixteenth, bar, heat, layer);
  }

  private onBar(time: number, heat: number): void {
    const prev = this.machine.layer;
    const r = this.machine.bar(heat);
    this.barState = r;
    const p = this.params;
    const { drone, extras, clock } = this.deps;
    const pattern = PATTERNS[r.pattern];
    if (r.patternChanged) clock.setBpm(pattern.bpm, time);
    this.barHits = lowHits(pattern, r.phraseBar, r.layer);

    if (prev === 0 && r.layer >= 1) drone.setOn(true, time);
    else if (prev >= 1 && r.layer === 0) drone.setOn(false, time);
    if (r.layer >= 1 && p.drone.enabled) drone.bar(time);

    if (r.changed && r.layer > prev && r.layer >= 2 && p.extras.gong.enabled) extras.gong(time);

    if (p.extras.breath.enabled) {
      const barSec = (60 / pattern.bpm) * 4;
      if (r.layer >= 1) extras.breath(time, r.phraseBar % 2 === 0 ? 0 : 1, barSec);
      else if (prev >= 1) extras.breath(time, 'off', barSec);
    }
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
