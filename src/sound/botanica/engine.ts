// BotanicaEngine：唯一的翻譯者。把 SoundEngine 的事件翻成各層的呼叫，
// 持有唯一的音樂狀態（調由 params 提供、和弦進行到第幾步、這一筆的配方）。
// 這個檔不 import Tone.js；聲音全部透過 deps 裡的層發出，所以可以用假的層測。
import { mulberry32 } from '../../growth/rng';
import type { GrowthEvent } from '../../growth/types';
import type { Gesture } from '../../strokes/gesture';
import type { StrokePoint } from '../../strokes/types';
import type { PlantInfo, SoundEngine, WitherEvent } from '../engine';
import {
  CHOP_DENSITY,
  CHOP_SLICES,
  type ChopPattern,
  chopPattern,
  mutateChop,
} from '../theory/chop';
import {
  bassMidi,
  chordAt,
  chordMidis,
  chordTones,
  darkChordAt,
  grainShift,
  minorChordTones,
  nextChordIndex,
  PROGRESSION,
  type Register,
  toRelativeMajor,
} from '../theory/chords';
import { HEAT_BUMP, Heat } from '../theory/heat';
import { type KeyName, keyPitchClass, keyShift, relativeMajor } from '../theory/keys';
import { brokenChord, cluster, makePhrase, phraseGapMs } from '../theory/phrase';
import { grainCategory } from '../theory/register';
import { STAGE_TONE_HZ, type Stage, StageMachine } from '../theory/stage';
import { tempoChoices } from '../theory/tempo';
import type {
  BassLayer,
  BedLayer,
  BloomLayer,
  ClockDep,
  DripLayer,
  GrainLayer,
  Layer,
  PadLayer,
  PianoLayer,
  SampleStore,
} from './layers/types';
import { type Sample, type SampleRole, samplesByRole } from './manifest';
import type { BotanicaParams, LayerName } from './params';
import { FreshPicker } from './pick';
import { type BloomColour, DEFAULT_RECIPE, darkColour, makeRecipe, type Recipe } from './recipe';
import { IdleScheduler } from './schedule/idle';
import { RateLimiter } from './schedule/rateLimit';
import { TreeChoir } from './treeChoir';
import { grainRole, type Voice, voiceFor } from './voices';

/** 主輸出：真正的實作在 index.ts（Tone.js），測試時省略。 */
export type EngineOutput = {
  start(): Promise<void>;
  setVolume(v: number): void;
  dispose(): void;
  /** 乾聲在 at（AudioContext 秒）抽掉 durationSec 秒 */
  cut?(at: number, durationSec: number): void;
  /** 整體低通 */
  setTone?(hz: number, rampSec: number): void;
};

export type EngineDeps = {
  bed: BedLayer;
  bloom: BloomLayer;
  grains: GrainLayer;
  drips: DripLayer;
  piano: PianoLayer;
  pad: PadLayer;
  /** 暗：合成低音 */
  bass: BassLayer;
  /** 暗：切碎 */
  chop: GrainLayer;
  store: SampleStore;
  clock: ClockDep;
  now: () => number;
  seed?: number;
  output?: EngineOutput;
};

/** 兩筆綻放之間至少隔這麼久，太近的只推進和弦 */
const BLOOM_GAP_MS = 1500;
/** 弦樂墊讓位：這麼久之內已經有這麼多層就不再疊（樹的第一拍就是它的登場） */
const PAD_RECENT_MS = 12000;
const PAD_RECENT_MAX = 2;
/** 只有這種植物走俳句（一株一個節奏物件） */
const TREE_VOICE = '押花樹';
const POLL_MS = 500;

/** 播一段素材的顏色 → 用哪一類素材 */
const SAMPLE_COLOURS: Partial<Record<BloomColour, SampleRole>> = {
  strings: 'strings',
  piano: 'piano',
  swell: 'swell',
  clarinet: 'clarinet',
};
/** 弦樂和弦的顏色 → 音域 */
const PAD_COLOURS: Partial<Record<BloomColour, Register>> = {
  pad: 'mid',
  padLow: 'low',
  padHigh: 'high',
};
/** 這些類別是幾秒到十幾秒的長素材，當顆粒用時要切片 */
const BRANCH_SOUND_GAP_MS = 1500;
const LONG_ROLES = new Set<SampleRole>(['piano', 'glitchfx', 'strings', 'swell', 'clarinet']);
/** 明：整體低通全開 */
const OPEN_TONE_HZ = 20000;
/** 切碎用的素材：短促的 glitch 與打擊切片（不用弦樂句，過去造成「一直的長高音」） */
const CHOP_ROLES: readonly SampleRole[] = ['glitch', 'glitchfx', 'perc'];
/** 切碎的基準音量（dB）：比俳句小，它是氣氛 */
const CHOP_BASE_DB = { brew: -12, surge: -8 } as const;
type ChopSlice = { sample: Sample; offsetFrac: number; durationSec: number };
type ChopState = {
  stage: 'brew' | 'surge';
  pattern: ChopPattern;
  slices: (ChopSlice | undefined)[];
  /** 產生之後過了幾個小節線 */
  barsUsed: number;
  /** 原樣循環幾次（一次 2 小節）才變異 */
  loops: number;
};

export class BotanicaEngine implements SoundEngine {
  private chord = PROGRESSION.length - 1; // 從 I 開始，第一筆走到 IV
  private recipe: Recipe = DEFAULT_RECIPE;
  private lastBloomAt = Number.NEGATIVE_INFINITY;
  private volume = 0.8;
  private muted = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly rng: () => number;
  private readonly rate = new RateLimiter(DEFAULT_RECIPE.grains.maxPerSec);
  private readonly idle: IdleScheduler;
  private readonly pickers = new Map<SampleRole, FreshPicker>();
  private readonly heatState = new Heat();
  /** 畫面那份熱度；null = 用引擎自己的 */
  private externalHeat: number | null = null;
  private nextPhraseAt: number | null = null;
  /** 俳句：每株押花樹一個節奏物件；素材在出生時挑定（沒載好就等下一拍再挑） */
  private readonly choir: TreeChoir;
  private readonly treeSamples = new Map<number, Sample>();
  /** 曾經進過合唱的株（含已經死的）：它們的枝斷不走舊的枝斷聲 */
  private readonly everTree = new Set<number>();
  private treesWereOn: boolean;
  private stopTick: (() => void) | null = null;
  private padTimes: number[] = [];
  /** 枝斷的聲音至少隔這麼久（ms）：一株全枯時幾十條枝擠在幾秒內斷，不能每條都響 */
  private lastBranchSoundAt = Number.NEGATIVE_INFINITY;
  /** 最近放開的植物的聲音：決定鋼琴的份量 */
  private voice: Voice = voiceFor(undefined);
  private mix = { piano: 1 };
  /** 這次的速度：從打擊 loop 有的速度裡抽 */
  readonly bpm: number;
  /** 暗：四段起伏 */
  private readonly machine: StageMachine;
  private lastMood: BotanicaParams['mood'];
  private chopState: ChopState | null = null;

  constructor(
    private readonly params: BotanicaParams,
    private readonly deps: EngineDeps,
  ) {
    this.rng = mulberry32(deps.seed ?? Date.now());
    this.idle = new IdleScheduler(this.rng);
    this.choir = new TreeChoir(this.rng);
    this.treesWereOn = params.trees.enabled;
    const loopInfo = (role: SampleRole) =>
      samplesByRole(role).flatMap((s) => (s.bpm ? [{ id: s.id, bpm: s.bpm }] : []));
    const choices = tempoChoices(loopInfo('perc'));
    this.bpm = choices[Math.floor(this.rng() * choices.length)] ?? 100;
    this.machine = new StageMachine(this.rng, params.arc);
    this.lastMood = params.mood;
  }

  private get dark(): boolean {
    return this.params.mood === 'dark';
  }

  /** 目前的段；明的時候永遠是 still */
  stage(): Stage {
    return this.dark ? this.machine.stage : 'still';
  }

  /**
   * 素材要移到的調：明＝面板的調；暗＝面板的調是小調主音，素材照關係大調移，整句才都在調內。
   * 和弦音（currentTones）也相對這個調，所以 chordMidis、grainShift、鋼琴句都不用分兩套。
   */
  private materialKey(): KeyName {
    return this.dark ? relativeMajor(this.params.key) : this.params.key;
  }

  private keyPc(): number {
    return keyPitchClass(this.materialKey());
  }

  private get beat(): number {
    return 60 / this.bpm;
  }

  /** 整幅畫目前的熱度 0..1：畫面給的優先，否則引擎自己算的 */
  heat(nowMs = this.deps.now()): number {
    return this.externalHeat ?? this.heatState.value(nowMs);
  }

  /** 畫面那份熱度（筆重枝葉輕）；null = 回到引擎自己的。鋼琴、合唱都用它 */
  setHeat(h: number | null): void {
    this.externalHeat = h;
  }

  get chordIndex(): number {
    return this.chord;
  }

  async start(): Promise<void> {
    await this.deps.output?.start();
    this.applyParams();
    if (this.dark) this.deps.output?.setTone?.(STAGE_TONE_HZ.still, 0.3);
    this.deps.output?.setVolume(this.muted ? 0 : this.volume);
    this.deps.bed.start();
    this.deps.piano.start(this.bpm);
    if (this.timer === null) this.timer = setInterval(() => this.poll(), POLL_MS);
    this.stopTick ??= this.deps.clock.everySixteenth((time, s, bar) =>
      this.onSixteenth(time, s, bar),
    );
  }

  /** 畫線中不出聲（使用者決定：放開、開始長了才出聲）。 */
  onStrokePoint(_p: StrokePoint): void {}

  onPlantStart(seed: number, voiceName?: string, info?: PlantInfo): void {
    const now = this.deps.now();
    // 放開那一刻、還沒加上這一筆的熱度：和畫面決定翻面用的是同一個值
    const before = this.heat(now);
    this.idle.activity(now);
    this.heatState.add(now, HEAT_BUMP.plant);
    if (this.dark) this.machine.stroke(before, this.params.arc.threshold);
    const v = voiceFor(voiceName);
    this.voice = v;
    if (info && this.treesOn(voiceName)) {
      const tv = this.choir.add(info.id, seed, info.gesture, now);
      this.everTree.add(info.id);
      const s = this.pick(tv.role);
      if (s) this.treeSamples.set(info.id, s);
    }
    let r = makeRecipe(seed, this.params.randomness, v);
    const stage = this.stage();
    if (this.dark) {
      r = { ...r, colour: darkColour(r.colour, stage) };
      // 放掉期間的筆：綻放照響但小聲
      if (stage === 'release') r = { ...r, gain: r.gain * 0.5 };
    }
    this.recipe = r;
    this.chord = nextChordIndex(this.chord, r.chord);
    this.rate.setMax(Math.max(1, Math.round(r.grains.maxPerSec * v.grains.density)));
    // 醞釀：每一筆一個低音長音（推高的低音由小節線發）；不受綻放間隔限制
    if (this.dark && stage === 'brew') {
      this.deps.bass.note(bassMidi(this.keyPc(), this.currentTones()[0] ?? 0), {
        attack: 1.5,
        hold: 4 + this.rng() * 4,
        release: 4,
        velocity: 0.8,
      });
    }
    if (r.colour === 'none' || now - this.lastBloomAt < BLOOM_GAP_MS) return;
    // 弦樂墊讓位只對俳句（其他植物、俳句關著時照舊）
    if (this.bloomWith(r, this.treesOn(voiceName))) this.lastBloomAt = now;
  }

  /**
   * 安靜登記一株已經在畫面上的植物（04 從別的引擎切過來時）：押花樹進合唱，但不綻放、不推熱度、
   * 不算活動。grown01＝長到幾成（照比例點亮格子；長完的株不會再送 onGrowth），再照 wither01 熄格；
   * 枯到 1 的只是不登記，不響尾音。其他植物不走合唱，什麼都不做。
   */
  adoptPlant(
    id: number,
    seed: number,
    gesture: Gesture,
    grown01: number,
    wither01: number,
    voiceName?: string,
  ): void {
    if (!this.treesOn(voiceName) || wither01 >= 1) return;
    const tv = this.choir.add(id, seed, gesture, this.deps.now());
    this.everTree.add(id);
    const s = this.pick(tv.role);
    if (s) this.treeSamples.set(id, s);
    this.choir.grow(id, grown01);
    if (wither01 > 0) this.choir.witherTo(id, wither01);
  }

  /** 照配方的顏色綻放；回傳有沒有真的出聲。yield = 弦樂墊要不要讓位 */
  private bloomWith(r: Recipe, yieldPad = false): boolean {
    const keyPc = this.keyPc();
    const tones = this.currentTones();
    const sampleRole = SAMPLE_COLOURS[r.colour];
    if (sampleRole) {
      const s = this.pick(sampleRole);
      if (!s) return false;
      this.deps.bloom.bloom(s.id, {
        shift: keyShift(s.sourceKey, this.materialKey()),
        sliceStart: r.sliceStart,
        sliceLen: r.sliceLen,
        reverse: r.reverse,
        attack: r.attack,
        reverbSend: r.reverbSend,
        octave: r.octave,
        pan: r.pan,
        lowpassHz: r.lowpassHz,
        gain: r.gain,
      });
      return true;
    }
    const register = PAD_COLOURS[r.colour];
    if (register) {
      // 弦樂墊讓位：12 秒內已經兩層就不再疊
      const now = this.deps.now();
      this.padTimes = this.padTimes.filter((t) => now - t < PAD_RECENT_MS);
      if (yieldPad && this.padTimes.length >= PAD_RECENT_MAX) return false;
      const ok = this.padChord(chordMidis(keyPc, tones, register), r, r.gain);
      if (ok) this.padTimes.push(now);
      return ok;
    }
    if (r.colour === 'keys') {
      if (!this.deps.store.ready('keys')) return false;
      const notes = brokenChord(this.rng, chordMidis(keyPc, tones, 'mid'));
      // 放掉期間的筆：和其他綻放一樣小聲
      const k = this.dark && this.machine.stage === 'release' ? 0.5 : 1;
      this.deps.piano.phrase(notes.map((n) => ({ ...n, velocity: n.velocity * k })));
      return true;
    }
    if (r.colour === 'cluster') {
      // 丁香：高音弦樂軟墊 + 一串密集的小鋼琴音
      const padOk = this.padChord(chordMidis(keyPc, tones, 'high'), r, r.gain * 0.45);
      let keysOk = false;
      if (this.deps.store.ready('keys')) {
        this.deps.piano.phrase(cluster(this.rng, keyPc, tones));
        keysOk = true;
      }
      return padOk || keysOk;
    }
    return false;
  }

  private padChord(midis: number[], r: Recipe, velocity: number): boolean {
    if (!this.deps.store.ready('ostr')) return false;
    this.deps.pad.chord(midis, {
      attack: Math.max(1, r.attack * 1.5),
      hold: 4 + this.rng() * 6,
      release: 3 + this.rng() * 2,
      velocity,
      pan: r.pan,
      lowpassHz: r.lowpassHz,
      reverbSend: r.reverbSend,
    });
    return true;
  }

  /** 目前的和弦音，相對 materialKey() 的主音 */
  private currentTones(): readonly number[] {
    const sub = this.recipe.chord === 'substitute';
    if (this.dark) {
      return toRelativeMajor(minorChordTones(darkChordAt(this.machine.stage, this.chord, sub)));
    }
    return chordTones(chordAt(this.chord, sub));
  }

  onGrowth(e: GrowthEvent, voiceName?: string, plantId?: number): void {
    const now = this.deps.now();
    this.idle.activity(now);
    this.heatState.add(now, e.kind === 'leaf' ? HEAT_BUMP.leaf : HEAT_BUMP.branch);
    // 俳句：枝不直接出聲，點亮這株的一格，等拍子
    if (plantId !== undefined && this.treesOn(voiceName) && this.choir.has(plantId)) {
      if (e.kind === 'branch') this.choir.grow(plantId, e.progress);
      return;
    }
    if (e.kind === 'leaf' && this.rng() < 0.5) return;
    // 同一毫秒算一次：performance.now() 帶小數，同一幀的好幾個分枝時間戳都不同
    if (!this.rate.allow(Math.floor(now))) return;
    // 顆粒的素材跟著「發事件的那株」的聲音；沒給就用最近放開的
    const v = voiceName === undefined ? this.voice : voiceFor(voiceName);
    this.grainFor(e.depth, e.x, v, {
      gainDb: v.grains.gainDb + (e.kind === 'leaf' ? -8 : 0),
      reverseChance: this.recipe.grains.reverseChance,
    });
  }

  /** 枯：葉落地＝很輕的顆粒，枝斷＝反轉的 swell 或 glitch。不算活動、不推熱度。 */
  onWither(e: WitherEvent, voiceName?: string, plantId?: number): void {
    const now = this.deps.now();
    const v = voiceName === undefined ? this.voice : voiceFor(voiceName);
    // 俳句的樹：枝斷本身不出聲、不熄格；熄格與尾音由 onPlantWither 的進度決定
    if (e.kind === 'branch' && plantId !== undefined && this.everTree.has(plantId)) return;
    if (e.kind === 'leaf') {
      if (this.rng() < 0.5) return;
      if (!this.rate.allow(Math.floor(now))) return;
      this.grainFor(e.depth, e.x, v, { gainDb: v.grains.gainDb - 16, reverseChance: 0.6 });
      return;
    }
    this.branchBreakSound(now);
  }

  /** 一株枯到幾成：俳句照比例熄格，到 1 全熄＝死，響一次尾音 */
  onPlantWither(plantId: number, progress: number, voiceName?: string): void {
    if (!this.treesOn(voiceName) || !this.choir.has(plantId)) return;
    if (this.choir.witherTo(plantId, progress) !== 'died') return;
    this.treeSamples.delete(plantId);
    this.branchBreakSound(this.deps.now());
  }

  /** 復原、清空：這株從合唱消失，之後不再響也不占株數 */
  onPlantRemove(plantId: number): void {
    this.choir.remove(plantId);
    this.treeSamples.delete(plantId);
    this.everTree.delete(plantId);
  }

  /** 枝斷：反轉的 swell 或 glitch，至少隔 BRANCH_SOUND_GAP_MS */
  private branchBreakSound(now: number): void {
    if (now - this.lastBranchSoundAt < BRANCH_SOUND_GAP_MS) return;
    const s = this.pick(this.rng() < 0.5 ? 'swell' : 'glitchfx');
    if (!s) return;
    this.lastBranchSoundAt = now;
    this.deps.drips.glitch(s.id, keyShift(s.sourceKey, this.materialKey()), {
      reverse: true,
      gainDb: -6,
    });
  }

  private treesOn(voiceName: string | undefined): boolean {
    return this.params.trees.enabled && voiceName === TREE_VOICE;
  }

  /** 拍子：這個 16 分音符誰響，照各自的個性丟顆粒 */
  private onSixteenth(time: number, sixteenth: number, bar: number): void {
    if (this.dark) this.darkSixteenth(time, sixteenth, bar);
    if (!this.params.trees.enabled) return;
    const hits = this.choir.tick(sixteenth, bar, this.heat(), this.params.trees);
    if (hits.length === 0) return;
    const tones = this.currentTones();
    for (const h of hits) {
      let s = this.treeSamples.get(h.treeId);
      if (!s) {
        s = this.pick(h.voice.role);
        if (!s) continue;
        this.treeSamples.set(h.treeId, s);
      }
      // 聲部 3 是根音再一次（不拉高八度：拉上去的素材會刺）
      const tone = tones[h.slot % tones.length] ?? 0;
      const shift = grainShift(keyShift(s.sourceKey, this.materialKey()), tone);
      const slice = LONG_ROLES.has(h.voice.role)
        ? { offsetFrac: h.voice.sliceFrac, durationSec: h.voice.lengthSec }
        : {};
      this.deps.grains.grain(s.id, {
        shift,
        pan: h.voice.pan,
        reverse: h.voice.reverse,
        gainDb: h.voice.gainDb,
        at: time,
        ...slice,
      });
    }
  }

  /** 暗：小節線推進四段；推高時低音跟著小節走、偶爾短切斷；放掉時切斷、一個高音的點 */
  private darkSixteenth(time: number, sixteenth: number, bar: number): void {
    const out = this.deps.output;
    const beat = this.beat;
    const root = () => bassMidi(this.keyPc(), this.currentTones()[0] ?? 0);
    if (sixteenth === 0) {
      const a = this.params.arc;
      this.machine.opts = {
        surgeMinBars: a.surgeMinBars,
        surgeMaxBars: a.surgeMaxBars,
        releaseBars: a.releaseBars,
      };
      const entered = this.machine.bar(this.heat(), a.threshold);
      const stage = this.machine.stage;
      if (entered === 'surge') out?.setTone?.(STAGE_TONE_HZ.surge, 16 * beat);
      if (entered === 'release') {
        this.deps.bass.stop(0.05, time);
        out?.cut?.(time, (1 + this.rng()) * beat);
        out?.setTone?.(STAGE_TONE_HZ.release, 0.05);
      }
      if (entered === 'brew' || entered === 'still') out?.setTone?.(STAGE_TONE_HZ.brew, 2);
      if (stage === 'surge') {
        this.deps.bass.note(root(), {
          attack: 0.05,
          hold: 2 * beat,
          release: 1.5 * beat,
          velocity: 1,
          at: time,
        });
        // 每兩小節最多一次很短的切斷
        if (entered !== 'surge' && bar % 2 === 1 && this.rng() < 0.5) {
          const k = 4 + Math.floor(this.rng() * 12);
          const n = this.rng() < 0.5 ? 1 : 2;
          out?.cut?.(time + (k * beat) / 4, (n * beat) / 4);
        }
      }
      this.chopBar(stage);
      if (stage === 'release' && this.machine.barsInStage === 1) {
        out?.setTone?.(STAGE_TONE_HZ.brew, 28 * beat);
        if (this.deps.store.ready('keys')) {
          const m = chordMidis(this.keyPc(), this.currentTones(), 'high');
          const midi = (this.rng() < 0.5 ? m[0] : m[2]) ?? m[0] ?? 72;
          this.deps.piano.phrase([{ midi: midi + 12, eighth: 0, velocity: 0.5 }]);
        }
      }
    }
    this.chopStep(time, sixteenth);
    if (sixteenth === 8 && this.machine.stage === 'surge' && this.rng() < 0.4) {
      this.deps.bass.note(root() + (this.rng() < 0.5 ? 7 : 12), {
        attack: 0.03,
        hold: beat,
        release: 0.8 * beat,
        velocity: 0.85,
        at: time,
      });
    }
  }

  /** 小節線：進醞釀／推高（或兩者互換）就換一份 pattern 與切片包；循環夠了就變異；其他段清掉 */
  private chopBar(stage: Stage): void {
    if (stage !== 'brew' && stage !== 'surge') {
      this.chopState = null;
      return;
    }
    const c = this.chopState;
    if (!c || c.stage !== stage) {
      this.chopState = {
        stage,
        pattern: chopPattern(this.seedFromRng(), CHOP_DENSITY[stage]),
        slices: this.chopSlices(),
        barsUsed: 0,
        loops: 2 + Math.floor(this.rng() * 3),
      };
      return;
    }
    c.barsUsed++;
    if (c.slices.every((x) => x === undefined)) c.slices = this.chopSlices();
    if (c.barsUsed >= 2 * c.loops) {
      c.pattern = mutateChop(c.pattern, this.seedFromRng());
      c.barsUsed = 0;
      c.loops = 2 + Math.floor(this.rng() * 3);
    }
  }

  /** 切片包：每片從 glitch／glitchfx／perc 裡抽一個已載好的素材 */
  private chopSlices(): (ChopSlice | undefined)[] {
    return Array.from({ length: CHOP_SLICES }, () => {
      const first = Math.floor(this.rng() * CHOP_ROLES.length);
      for (let k = 0; k < CHOP_ROLES.length; k++) {
        const s = this.pick(CHOP_ROLES[(first + k) % CHOP_ROLES.length] as SampleRole);
        if (s) return { sample: s, offsetFrac: this.rng(), durationSec: 0.05 + this.rng() * 0.1 };
      }
      return undefined;
    });
  }

  private chopStep(time: number, sixteenth: number): void {
    const c = this.chopState;
    if (!c) return;
    const step = c.pattern[(c.barsUsed % 2) * 16 + sixteenth];
    if (!step) return;
    const sl = c.slices[step.slice];
    if (!sl) return;
    this.deps.chop.grain(sl.sample.id, {
      shift: keyShift(sl.sample.sourceKey, this.materialKey()),
      pan: (step.slice / (CHOP_SLICES - 1) - 0.5) * 1.2,
      reverse: false,
      gainDb: CHOP_BASE_DB[c.stage] + step.gainDb,
      offsetFrac: sl.offsetFrac,
      durationSec: sl.durationSec,
      at: time,
    });
  }

  private seedFromRng(): number {
    return Math.floor(this.rng() * 0x7fffffff);
  }

  /** 挑這株、這個深度的顆粒素材，位移到目前和弦音上，丟給顆粒層 */
  private grainFor(
    depth: number,
    x: number,
    v: Voice,
    o: { gainDb: number; reverseChance: number },
  ): void {
    const role = grainRole(v, grainCategory(depth));
    const s = this.pick(role);
    if (!s) return;
    const g = this.recipe.grains;
    const ks = keyShift(s.sourceKey, this.materialKey());
    const shifts = this.currentTones().map((t) => grainShift(ks, t));
    const bias = g.bias !== 0 ? g.bias : v.grains.bias;
    const shift =
      bias < 0
        ? Math.min(...shifts)
        : bias > 0
          ? Math.max(...shifts)
          : (shifts[Math.floor(this.rng() * shifts.length)] as number);
    const slice = LONG_ROLES.has(role)
      ? { offsetFrac: this.rng(), durationSec: 0.4 + this.rng() * 0.8 }
      : {};
    this.deps.grains.grain(s.id, {
      shift,
      pan: (x - 0.5) * 1.6,
      reverse: this.rng() < o.reverseChance,
      // 暗：鐘聲退後
      gainDb: o.gainDb + (this.dark && role === 'bell' ? -6 : 0),
      ...slice,
    });
  }

  onPlantDone(): void {
    const s = this.pick('drip');
    if (s) this.deps.drips.drip(s.id);
  }

  /** 閒置偶發、鋼琴的下一句；start() 之後每 500 ms 自動呼叫一次。 */
  poll(nowMs = this.deps.now()): void {
    const h = this.heat(nowMs);
    // 鋼琴的份量滑向最近放開的植物
    this.mix.piano += (this.voice.piano - this.mix.piano) * 0.5;
    this.pianoTick(nowMs, h * this.mix.piano);
    const ev = this.idle.poll(nowMs);
    if (ev === 'drip') this.onPlantDone();
    else if (ev === 'glitch') {
      const s = this.pick('glitchfx');
      if (s) this.deps.drips.glitch(s.id, keyShift(s.sourceKey, this.materialKey()));
    }
  }

  /** 熱度夠就隔一陣子彈一句；冷下來就停。第一句來得快一點。 */
  private pianoTick(now: number, h: number): void {
    // 暗：只有推高才隨手彈
    if (this.dark && this.machine.stage !== 'surge') {
      this.nextPhraseAt = null;
      return;
    }
    const gap = phraseGapMs(h, this.rng);
    if (gap === null) {
      this.nextPhraseAt = null;
      return;
    }
    if (this.nextPhraseAt === null) {
      this.nextPhraseAt = now + gap * 0.3;
      return;
    }
    if (now < this.nextPhraseAt) return;
    this.nextPhraseAt = now + gap;
    if (!this.deps.store.ready('keys')) return;
    this.deps.piano.phrase(makePhrase(this.rng, this.keyPc(), this.currentTones()));
  }

  /** 面板改了 params 之後呼叫：把各層的開關、音量推下去。調是每次事件即時讀的。 */
  applyParams(): void {
    const layers: [LayerName, Layer][] = [
      ['bed', this.deps.bed],
      ['bloom', this.deps.bloom],
      ['grains', this.deps.grains],
      ['drips', this.deps.drips],
      ['piano', this.deps.piano],
      ['pad', this.deps.pad],
      ['bass', this.deps.bass],
      ['chop', this.deps.chop],
    ];
    for (const [name, layer] of layers) {
      layer.setEnabled(this.params[name].enabled);
      layer.setVolume(this.params[name].volume);
    }
    this.deps.grains.setLowpass(this.params.grains.lowpassHz);
    // 玩到一半關掉俳句：合唱清空，再打開時舊樹不會用過期的格子繼續響
    if (this.treesWereOn && !this.params.trees.enabled) {
      this.choir.clear();
      this.treeSamples.clear();
      this.everTree.clear();
    }
    this.treesWereOn = this.params.trees.enabled;
    // 換氣氛：四段歸零、低音收掉、整體低通回到該氣氛的起點
    if (this.params.mood !== this.lastMood) {
      this.lastMood = this.params.mood;
      this.machine.reset();
      this.chopState = null;
      this.deps.bass.stop(0.3);
      this.deps.output?.setTone?.(this.dark ? STAGE_TONE_HZ.still : OPEN_TONE_HZ, 0.3);
    }
  }

  setVolume(v: number): void {
    this.volume = v;
    this.deps.output?.setVolume(this.muted ? 0 : v);
  }

  setMuted(b: boolean): void {
    this.muted = b;
    this.deps.output?.setVolume(b ? 0 : this.volume);
  }

  dispose(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.stopTick?.();
    this.stopTick = null;
    const { bed, bloom, grains, drips, piano, pad, bass, chop } = this.deps;
    for (const l of [bed, bloom, grains, drips, piano, pad, bass, chop]) l.dispose();
    this.deps.output?.dispose();
  }

  private pick(role: SampleRole): Sample | undefined {
    if (!this.deps.store.ready(role)) return undefined;
    let p = this.pickers.get(role);
    if (!p) {
      p = new FreshPicker(8);
      this.pickers.set(role, p);
    }
    return p.pick(samplesByRole(role), this.rng);
  }
}
