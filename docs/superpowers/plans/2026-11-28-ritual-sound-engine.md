# 新的「暗」聲音引擎（ritual）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `src/sound/ritual/` 做一個獨立的聲音引擎：四個層級跟著熱度升降、兩個原樣重複的鼓型、每株樹一個聲部、六個特別聲音，並用一頁離線算圖驗收頻段比例。

**Architecture:** 照 Botanica 引擎的分法。純邏輯（音階、型、層的狀態機、樹的音高、引擎）不 import Tone.js，用假的聲部測；Tone.js 只出現在 `ritual/audio/` 與 `ritual/index.ts`。聲音的數值從試聽草稿 `experiments/proto-groove/z.ts`、`z-extras.ts` 移植，不重新設計。

**Tech Stack:** TypeScript strict、Tone.js 15、Vitest（node 環境）、Biome、Vite MPA。

**Spec:** `docs/superpowers/specs/2026-11-28-ritual-sound-engine-design.md`（先讀完再動手）

## Global Constraints

- **只新增檔案**：`src/sound/ritual/**`、`experiments/sound-check/**`。不編輯任何既有檔（`experiments/04-space/`、`src/sound/botanica/`、`src/sound/theory/`、`src/input/`、`src/growth/`、`vite.config.ts` 都不動）。另一個 session 正在同一個工作目錄改那些檔。
- 可以 import 的既有模組：`src/growth/rng.ts`（`mulberry32`）、`src/sound/engine.ts`（`SoundEngine`、`PlantInfo`、`WitherEvent`）、`src/sound/theory/heat.ts`（`Heat`、`HEAT_BUMP`）、`src/sound/theory/chords.ts`（型別 `Register`）、`src/sound/botanica/treeChoir.ts`、`src/sound/botanica/audio/loader.ts`、`src/sound/botanica/manifest.ts`（`SOUND_BASE`、`samplesByRole`）、`src/strokes/gesture.ts`。
- `engine.ts`、`scale.ts`、`patterns.ts`、`layerMachine.ts`、`treePitch.ts`、`types.ts`、`params.ts` **不得 import `tone`**。
- 亂數一律用 `mulberry32`，不用 `Math.random()`。
- Transport 回呼給的 `time` 原樣拿來排程，不要 `Math.max(time, Tone.now())`；包絡重觸發前先 `cancelAndHoldAtTime`（理由見 `src/sound/botanica/layers/bass.ts` 的註解）。
- 註解與介面文字用繁體中文，風格照現有檔案；格式照 Biome（單引號、2 格縮排、100 字寬）。
- **不要 git commit、不要切分支、不要 stash**。每個 Task 的 commit 由主控 session 檢查後執行，只指名這個 Task 的檔。
- 每個 Task 結束跑：`pnpm typecheck && pnpm exec biome check src/sound/ritual experiments/sound-check && pnpm test`。`pnpm lint` 若只錯在別人的檔，忽略並回報。
- 聲音數值以 spec §5–§8 為準；spec 沒寫到的細節照 `experiments/proto-groove/z.ts`、`z-extras.ts` 的現值。

## Review Focus

1. **素材還沒載完就畫了第一筆**：合成的聲部（重擊、反拍、鋸齒低鳴、喉音）要立刻能響；用到取樣的（弦樂、樹聲、風底）安靜地略過，不丟例外。→ Task 6 的步驟 3。
2. **復原、清空時樹被拿掉**：之後那株不能再響；全部拿掉且熱度退了要回得到無聲。→ Task 4 測試 `onPlantRemove`、Task 2 測試「退到無聲」。
3. **熱度是 NaN、負數或大於 1**：當成 0 或 1，不卡在某一層。→ Task 2 測試 `熱度不是有限數`。
4. **樹還活著時不能換速度**：否則每株的節奏全亂。→ Task 2 測試 `還有樹活著就不重抽型`。
5. **很多株樹（20 株以上）**：同時發聲的株數受留白預算限制（最多 4），每個音的節點播完要 dispose。→ Task 4 測試 `二十株時同一格最多四個音`、Task 6 的步驟 2。

---

### Task 1: 音階與兩個型

**Files:**
- Create: `src/sound/ritual/scale.ts`、`src/sound/ritual/scale.test.ts`
- Create: `src/sound/ritual/patterns.ts`、`src/sound/ritual/patterns.test.ts`

**Interfaces:**
- Produces:
  - `scale.ts`：`PENTA: readonly number[]`（`[0, 2, 5, 7, 9]`，D 小調五聲的音級）、`quantize(midi: number): number`（最近的五聲音，一樣近取低的）、`mtof(midi: number): number`
  - `patterns.ts`：
    ```ts
    export type Layer = 0 | 1 | 2 | 3;
    export type PatternId = 'roll' | 'sink';
    export type Hit = { step: number; vel: number };
    export type Pattern = {
      id: PatternId; bpm: number; lenMul: number;
      bar: readonly Hit[]; fill: readonly Hit[]; extra: readonly number[];
    };
    export const ACCENT = 1;
    export const WEAK = 0.55;
    export const PATTERNS: Record<PatternId, Pattern>;
    export const BACKBEAT_STEPS: readonly number[]; // [4, 12]
    /** 這一小節的低頻重擊，照 step 由小到大。phraseBar 0..3 */
    export function lowHits(p: Pattern, phraseBar: number, layer: Layer): Hit[];
    export function backbeatAt(layer: Layer, step: number): boolean;
    ```

- [ ] **Step 1: 寫失敗的測試**

```ts
// scale.test.ts
test('量化到 D 小調五聲，一樣近取低的', () => {
  expect([59, 60, 61, 63, 64, 66, 70].map(quantize)).toEqual([60, 60, 60, 62, 65, 65, 69]);
  for (let m = 30; m < 90; m++) expect(PENTA).toContain(quantize(m) % 12);
});
test('mtof', () => expect(mtof(69)).toBeCloseTo(440, 6));

// patterns.test.ts
const steps = (h: Hit[]) => h.map((x) => x.step);
test('滾：一般小節 10 下，重音在 0、8', () => {
  const h = lowHits(PATTERNS.roll, 0, 2);
  expect(steps(h)).toEqual([0, 2, 3, 5, 6, 8, 10, 11, 13, 14]);
  expect(h.filter((x) => x.vel === ACCENT).map((x) => x.step)).toEqual([0, 8]);
});
test('滾：第 4 小節後半換成 fill', () =>
  expect(steps(lowHits(PATTERNS.roll, 3, 2))).toEqual([0, 2, 3, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15]));
test('沉：一般小節 3 下；第 4 小節後半 8、12、14、15', () => {
  expect(steps(lowHits(PATTERNS.sink, 1, 2))).toEqual([0, 8, 14]);
  expect(steps(lowHits(PATTERNS.sink, 3, 2))).toEqual([0, 8, 12, 14, 15]);
});
test('層 3 多補弱音，格子空著才補', () => {
  expect(steps(lowHits(PATTERNS.sink, 0, 3))).toEqual([0, 6, 8, 11, 14]);
  expect(steps(lowHits(PATTERNS.roll, 0, 3))).toEqual([0, 2, 3, 5, 6, 7, 8, 10, 11, 13, 14, 15]);
  // 第 4 小節的第 15 格已經有 fill，不重複
  expect(steps(lowHits(PATTERNS.roll, 3, 3)).filter((s) => s === 15)).toHaveLength(1);
});
test('層 1 只有第一拍一下重音；無聲什麼都沒有', () => {
  expect(lowHits(PATTERNS.roll, 2, 1)).toEqual([{ step: 0, vel: ACCENT }]);
  expect(lowHits(PATTERNS.roll, 0, 0)).toEqual([]);
});
test('反拍在第 4、12 格，層 2 以上', () => {
  expect([0, 4, 8, 12].map((s) => backbeatAt(2, s))).toEqual([false, true, false, true]);
  expect(backbeatAt(1, 4)).toBe(false);
});
test('型的速度與長度', () => {
  expect([PATTERNS.roll.bpm, PATTERNS.roll.lenMul]).toEqual([100, 1]);
  expect([PATTERNS.sink.bpm, PATTERNS.sink.lenMul]).toEqual([80, 1.8]);
});
```

- [ ] **Step 2: 跑測試確認失敗**　`pnpm vitest run src/sound/ritual` → FAIL（模組不存在）
- [ ] **Step 3: 實作兩個檔**。型的資料照 spec §5 的表。
- [ ] **Step 4: 跑測試確認通過**　`pnpm vitest run src/sound/ritual` → PASS
- [ ] **Step 5: Commit（主控）**　`feat(sound): ritual 的音階與兩個型（滾、沉）`

---

### Task 2: 層的狀態機

**Files:**
- Create: `src/sound/ritual/layerMachine.ts`、`src/sound/ritual/layerMachine.test.ts`

**Interfaces:**
- Consumes: `Layer`、`PatternId` from `./patterns`
- Produces:
  ```ts
  export type LayerOpts = { l2: number; l3: number; margin: number; floor: number };
  export const defaultLayerOpts: LayerOpts; // { l2: 0.3, l3: 0.6, margin: 0.1, floor: 0.05 }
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
  export class LayerMachine {
    constructor(rng: () => number, opts?: LayerOpts);
    opts: LayerOpts;
    readonly layer: Layer;
    readonly pattern: PatternId;
    /** 放開一筆；aliveBefore＝這一筆之前畫面上還活著的樹數 */
    stroke(aliveBefore: number): void;
    /** 每個小節線呼叫一次 */
    bar(heat: number): BarResult;
    /** 鎖在某一層（除錯、面板手動）；null 解除 */
    force(layer: Layer | null): void;
    /** 'auto'＝從無聲出來時抽；固定值＝下一個樂句開頭換過去 */
    setPattern(choice: 'auto' | PatternId): void;
    reset(): void;
  }
  ```

**規則**（spec §4，逐條對應測試）
- 起始：層 0、型 `roll`、還沒抽過型。
- 層 0 時 `stroke()` 之後的下一次 `bar()`：進層 1，`phraseBar` 0，`changed` true。這時若「還沒抽過型」或 `aliveBefore === 0`，而且 `setPattern` 是 `'auto'`：用 `rng() < 0.5 ? 'roll' : 'sink'` 抽；否則沿用。型和上一次不同就 `patternChanged` true。
- 層 ≥ 1 時每次 `bar()`：`phraseBar` 往前一格（3 之後回 0）。回到 0 的那一次若有 `pending` 就套用（`changed` true、`pending` 清掉）；固定型的換型也在這一次套用。
- `phraseBar` 變成 3 的那一次決定 `pending`（一次只走一層）：
  - 層 1：熱度 ≥ `l2` → 2；熱度 < `floor` → 0；否則 null
  - 層 2：熱度 ≥ `l3` → 3；熱度 < `l2 − margin` → 1；否則 null
  - 層 3：熱度 < `l3 − margin` → 2；否則 null
- 套用 `pending` 為 0：回到無聲，`phraseBar` 0，等下一筆。
- 熱度不是有限數當 0；大於 1 當 1。
- `force(n)`：之後每次 `bar()` 的層都是 n（和上一次不同就 `changed` true），`pending` 永遠 null，樂句照常數；`force(null)` 回到規則，從當下的層繼續。

- [ ] **Step 1: 寫失敗的測試**（每條一個 test，名稱照下面；用 `const m = new LayerMachine(() => 0.9)` 之類固定的 rng）
  - `一開始是無聲；沒有放開一筆就一直是無聲`：連叫 8 次 `bar(0.9)` 層都是 0。
  - `放開一筆，下一個小節線進層 1`：`stroke(0)`；`bar(0)` → `{ layer: 1, phraseBar: 0, changed: true }`。
  - `一次只走一層，而且只在樂句開頭換`：`stroke(0)` 後持續 `bar(0.9)`，層的序列是 `1,1,1,1,2,2,2,2,3,3,3,3,3`；`changed` 只在第 1、5、9 次為 true。
  - `在樂句第 4 小節就知道要換`：上例第 4 次 `bar` 的 `pending` 是 2、第 8 次是 3，其餘 null。
  - `往下退有 0.1 的遲滯`：到層 3 後給 0.55（≥ 0.6 − 0.1）停在 3；給 0.45 下一句退到 2；層 2 給 0.25 停在 2、給 0.15 退到 1。
  - `退到無聲`：層 1 給 0.04，下一句回到 0；之後 `bar(0.9)` 仍是 0，直到再 `stroke`。
  - `第一次一定抽型；rng < 0.5 是滾、否則沉`：`new LayerMachine(() => 0.2)` → `roll`；`() => 0.7` → `sink`，且第一次 `bar` 的 `patternChanged` 在抽到 `sink` 時為 true（起始是 `roll`）。
  - `還有樹活著就不重抽型`：rng 依序回 0.2、0.7；第一圈抽到 `roll`，退到無聲後 `stroke(3)` 再進層 1，型仍是 `roll`、`patternChanged` false；再退到無聲後 `stroke(0)`，型變 `sink`、`patternChanged` true。
  - `固定型在下一個樂句開頭換`：層 2 時 `setPattern('sink')`，下一次 `phraseBar` 為 0 的 `bar` 才 `patternChanged` true。
  - `熱度不是有限數`：`bar(Number.NaN)`、`bar(-1)` 當 0；`bar(5)` 當 1（照樣走得到層 3）。
  - `force 鎖層`：`force(3)` 後 `bar(0)` 是 3、`pending` null；`force(null)` 後照規則往下退。
  - `reset`：回到層 0、可以重新抽型。
- [ ] **Step 2: 跑測試確認失敗**　`pnpm vitest run src/sound/ritual/layerMachine.test.ts` → FAIL
- [ ] **Step 3: 實作 `LayerMachine`**
- [ ] **Step 4: 跑測試確認通過**
- [ ] **Step 5: Commit（主控）**　`feat(sound): ritual 的層狀態機（無聲、低鳴、鼓型、滿）`

---

### Task 3: 樹的音高

**Files:**
- Create: `src/sound/ritual/treePitch.ts`、`src/sound/ritual/treePitch.test.ts`

**Interfaces:**
- Consumes: `quantize` from `./scale`；`mulberry32`；型別 `Register` from `../theory/chords`
- Produces:
  ```ts
  export const REGISTER_CENTER: Record<Register, number>; // { low: 50, mid: 57, high: 62 }
  export type TreeNote = { midi: number; glide: number; vel: number };
  /**
   * 這株樹在這一格的音。seed＝這株的種子；sixteenth 0..15；bar＝小節編號（只看奇偶，所以是 2 小節的動機）；
   * range 0..1＝音高範圍（0 → 中心 ±6 半音、1 → ±12）。
   */
  export function treeNote(
    seed: number, register: Register, sixteenth: number, bar: number, range: number,
  ): TreeNote;
  ```
- 做法：用 `mulberry32((seed ^ Math.imul((bar & 1) * 16 + sixteenth + 1, 0x9e3779b1)) >>> 0)` 依序抽三個數：音高偏移 `(r × 2 − 1) × (6 + 6 × range)`、滑音從 `[-2, -1, 1, 2]` 抽、力度 `0.65 + r × 0.35`。`midi = quantize(REGISTER_CENTER[register] + 偏移)`。`range` 夾在 0..1。

- [ ] **Step 1: 寫失敗的測試**
```ts
test('同樣的輸入永遠同一個音', () =>
  expect(treeNote(42, 'mid', 6, 3, 0.5)).toEqual(treeNote(42, 'mid', 6, 3, 0.5)));
test('兩小節一輪：小節 0 和 2 一樣，0 和 1 的 16 格不全相同', () => {
  const row = (bar: number) => [...Array(16).keys()].map((s) => treeNote(7, 'low', s, bar, 1).midi);
  expect(row(0)).toEqual(row(2));
  expect(row(0)).not.toEqual(row(1));
});
test('都在五聲裡、落在音域內', () => {
  for (const reg of ['low', 'mid', 'high'] as const)
    for (let s = 0; s < 16; s++) {
      const narrow = treeNote(99, reg, s, 0, 0);
      const wide = treeNote(99, reg, s, 0, 1);
      expect(PENTA).toContain(narrow.midi % 12);
      expect(Math.abs(narrow.midi - REGISTER_CENTER[reg])).toBeLessThanOrEqual(7);
      expect(Math.abs(wide.midi - REGISTER_CENTER[reg])).toBeLessThanOrEqual(13);
      expect([-2, -1, 1, 2]).toContain(narrow.glide);
      expect(narrow.vel).toBeGreaterThanOrEqual(0.65);
      expect(narrow.vel).toBeLessThanOrEqual(1);
    }
});
test('不同的種子是不同的動機', () => {
  const row = (seed: number) => [...Array(16).keys()].map((s) => treeNote(seed, 'mid', s, 0, 1).midi);
  expect(row(1)).not.toEqual(row(2));
});
test('range 超出 0..1 會夾住', () =>
  expect(treeNote(5, 'mid', 3, 0, 9)).toEqual(treeNote(5, 'mid', 3, 0, 1)));
```
- [ ] **Step 2: 跑測試確認失敗**
- [ ] **Step 3: 實作**
- [ ] **Step 4: 跑測試確認通過**
- [ ] **Step 5: Commit（主控）**　`feat(sound): ritual 的樹聲音高（每株固定的兩小節動機）`

---

### Task 4: 聲部介面、參數、引擎

**Files:**
- Create: `src/sound/ritual/types.ts`、`src/sound/ritual/params.ts`
- Create: `src/sound/ritual/engine.ts`、`src/sound/ritual/engine.test.ts`

**Interfaces:**
- Consumes: Task 1–3 全部；`TreeChoir`（`add`、`grow`、`witherTo`、`remove`、`clear`、`has`、`aliveCount`、`tick`）；`Heat`、`HEAT_BUMP`；`SoundEngine`、`PlantInfo`、`WitherEvent`
- Produces:
  ```ts
  // types.ts（不 import tone）
  export type TreeTimbre = 'yin' | 'wood' | 'bell' | 'human';
  export type MixName =
    | 'body' | 'sub' | 'harm' | 'backbeat' | 'drone' | 'bed' | 'trees'
    | 'throat' | 'gong' | 'harp' | 'inhale' | 'crack' | 'breath' | 'sprinkle';
  export interface HitVoice {
    /** lenMul＝型的長度倍率 × 面板的重擊長度 */
    low(at: number, vel: number, lenMul: number): void;
    backbeat(at: number): void;
  }
  export interface DroneVoice { setOn(on: boolean, at: number): void; /** 每小節重彈弦樂 */ bar(at: number): void }
  export interface BedVoice { start(): void }
  export type TreeNoteOpts = {
    at: number; treeId: number; midi: number; glide: number; vel: number;
    durSec: number; pan: number; gainDb: number;
  };
  export interface TreeVoices { note(timbre: TreeTimbre, o: TreeNoteOpts): void; setTone(hz: number): void }
  export interface ExtraVoices {
    gong(at: number): void;
    /** index＝動機裡第幾個音 */
    harp(at: number, index: number): void;
    inhale(at: number, beatSec: number): void;
    crack(at?: number): void;
    /** 兩小節一吸一吐：phase 0＝這小節吸、1＝這小節吐；off＝收掉 */
    breath(at: number, phase: 0 | 1 | 'off', barSec: number): void;
    /** 0..1＝母音張開多少；null＝放開 */
    throat(open: number | null): void;
    sprinkle(at: number, index: number): void;
  }
  export interface RitualClock {
    readonly running: boolean;
    start(bpm: number): void;
    setBpm(bpm: number, at: number): void;
    everySixteenth(fn: (time: number, sixteenth: number, bar: number) => void): () => void;
  }
  export interface RitualOutput {
    start(): Promise<void>;
    setVolume(v: number): void;
    setLowpass(hz: number): void;
    setLevel(name: MixName, v: number): void;
    dispose(): void;
  }

  // params.ts
  export type Toggle = { enabled: boolean; volume: number };
  export type RitualParams = {
    lowpassHz: number;               // 3500
    pattern: 'auto' | PatternId;     // 'auto'
    forceLayer: Layer | null;        // null
    layers: LayerOpts;               // defaultLayerOpts
    hitLength: number;               // 1
    body: Toggle; sub: Toggle; harm: Toggle; backbeat: Toggle; drone: Toggle; bed: Toggle; // 都 enabled、volume 1
    trees: Toggle & {
      timbre: TreeTimbre;            // 'yin'
      toneHz: number;                // 3000
      range: number;                 // 0.5
      maxActive: number;             // 0＝跟熱度
      density: number;               // 1
    };
    extras: Record<'throat' | 'gong' | 'harp' | 'inhale' | 'crack' | 'breath' | 'sprinkle', Toggle>;
    // 預設 enabled：throat、gong、breath 為 true；harp、inhale、crack、sprinkle 為 false；volume 都 1
  };
  export const defaultRitualParams: RitualParams;
  export function freshRitualParams(): RitualParams; // structuredClone

  // engine.ts
  export type RitualDeps = {
    hits: HitVoice; drone: DroneVoice; bed: BedVoice; trees: TreeVoices; extras: ExtraVoices;
    clock: RitualClock; output: RitualOutput; now: () => number; seed?: number;
  };
  export class RitualEngine implements SoundEngine {
    constructor(params: RitualParams, deps: RitualDeps);
    readonly layer: Layer; readonly pattern: PatternId; readonly bpm: number;
    heat(nowMs?: number): number;
    setHeat(h: number | null): void;
    applyParams(): void;
    setMuted(b: boolean): void;
    /** 筆按著在動：speed 0..1（筆速 ÷ 最大筆速） */
    penMove(speed: number): void;
    penUp(): void;
    dispose(): void;
    // 以及 SoundEngine 的 start、onStrokePoint（no-op）、onGrowth、setVolume、onPlantStart、onPlantDone（no-op）、
    // onWither、onPlantWither、onPlantRemove
  }
  ```

**行為**
- `start()`：`output.start()` → `applyParams()` → `bed.start()` → `clock.start(PATTERNS[pattern].bpm)` → 訂 `everySixteenth`。重複呼叫只做一次。
- 熱度：`setHeat` 給的優先；沒給用自己的 `Heat`（`onPlantStart` 加 `HEAT_BUMP.plant`、`onGrowth` 加 branch／leaf）。
- `onPlantStart(seed, _voice, info)`：`aliveBefore = choir.aliveCount`；有 `info` 就 `choir.add(info.id, seed, info.gesture, now)` 並記下這株的 `seed`；`machine.stroke(aliveBefore)`。所有植物種類都算。
- `onGrowth`：`e.kind === 'branch'` 且這株在合唱裡 → `choir.grow(plantId, e.progress)`。不直接出聲。
- `onPlantWither(id, p)`：`choir.witherTo(id, p)`；回 `'died'` 時若枯聲開著 → `extras.crack()`。
- `onWither(e)`：`kind === 'branch'` 且枯聲開著，距上次 ≥ 1500 ms → `extras.crack()`。葉子不出聲。
- `onPlantRemove(id)`：`choir.remove(id)`，忘掉它的 seed。
- 每個十六分音符 `(time, sixteenth, bar)`：
  1. `sixteenth === 0`：`r = machine.bar(heat)`。
     - `r.patternChanged` → `clock.setBpm(PATTERNS[r.pattern].bpm, time)`。
     - 層從 0 變 ≥ 1 → `drone.setOn(true, time)`；變回 0 → `drone.setOn(false, time)`。層 ≥ 1 且低鳴開著 → `drone.bar(time)`。
     - `r.changed`、層變高、新層 ≥ 2、暗鑼開著 → `extras.gong(time)`。
     - 呼吸開著：層 ≥ 1 → `extras.breath(time, r.phraseBar % 2 === 0 ? 0 : 1, 一小節秒數)`；剛回到層 0 → `extras.breath(time, 'off', …)`。
  2. 這一格的低頻重擊：`lowHits(PATTERNS[pattern], phraseBar, layer)` 裡 `step === sixteenth` 的 → `hits.low(time, vel, lenMul × params.hitLength)`。`body`、`sub`、`harm` 的開關只管音量（`setLevel`），不影響呼叫。
  3. `backbeatAt(layer, sixteenth)` 且反拍開著 → `hits.backbeat(time)`。
  4. `sixteenth === 12`、`pending !== null`、吸入開著 → `extras.inhale(time, 一拍秒數)`。
  5. 口簧開著且層 3：`HARP_STEPS`（引擎裡的常數，2 小節 32 格裡的 `[3, 7, 10, 14, 18, 19, 23, 26, 27, 30, 31]`，都不在 0、4、8、12 這些拍點上）含 `(bar & 1) * 16 + sixteenth` → `extras.harp(time, 第幾個)`。
  6. 人聲點綴開著且層 ≥ 2：`SPRINKLE_STEPS`（`[6, 22]`；層 3 再加 `[2, 14, 26]`）→ `extras.sprinkle(time, 第幾個)`。
  7. 樹聲開著：`choir.tick(sixteenth, bar, heat, { maxActive, density })`，層 3 時 `density` 傳 `params.trees.density × 1e6`（等於不打折）。每個 hit：`n = treeNote(這株的 seed, voice.register, sixteenth, bar, params.trees.range)` → `trees.note(params.trees.timbre, { at: time, treeId, midi: n.midi, glide: voice.reverse ? -Math.abs(n.glide) : n.glide, vel: n.vel, durSec: voice.lengthSec, pan: voice.pan * 0.5, gainDb: voice.gainDb })`。**不看層**：層 0 時樹活著照樣響。
- `penMove(speed)`：喉音開著 → `extras.throat(clamp01(speed))`，記下時間；`penUp()` → `extras.throat(null)`。距上次 `penMove` 超過 250 ms（在十六分音符回呼裡檢查）自動 `throat(null)`。
- `applyParams()`：`output.setLowpass`；每個 `MixName` 呼叫 `output.setLevel(name, enabled ? volume : 0)`；`trees.setTone(toneHz)`；`machine.opts = params.layers`；`machine.force(params.forceLayer)`；`machine.setPattern(params.pattern)`。
- `setVolume`／`setMuted`：`output.setVolume(muted ? 0 : volume)`。
- `dispose()`：取消拍子回呼、`extras.throat(null)`、`output.dispose()`。

- [ ] **Step 1: 寫失敗的測試**（`engine.test.ts`，仿 `src/sound/botanica/engine.test.ts` 的 `fake()`：每個聲部把呼叫記成字串或物件；`clock.everySixteenth` 存下回呼；提供 `runBars(n)` 逐格呼叫 16 × n 次，時間照 bpm 累加）。每條一個 test：
  - `start 只做一次`：呼叫兩次，`bed.start`、`clock.start` 各一次；`clock.start` 的參數是 100。
  - `沒畫之前什麼都不響`：`runBars(4)` 後 `hits.low`、`hits.backbeat`、`trees.note` 都沒被呼叫。
  - `第一筆之後進層 1：低鳴打開、每小節第一拍一下重音`：`setHeat(0.1)`、`onPlantStart`、`runBars(2)` → `drone.setOn(true)` 一次；`hits.low` 兩次，都在第 0 格、`vel` 1；沒有反拍。
  - `熱度夠就一句一層：層 2 有反拍在第 4、12 格`：`setHeat(0.9)`，`runBars(6)` → 第 5、6 小節每小節 `hits.backbeat` 兩次，時間對應第 4、12 格。
  - `滾的層 2 一小節 10 下`、`第 4 小節是 13 下`（用 `forceLayer: 2` 與 `pattern: 'roll'`）。
  - `型的長度倍率乘上面板的重擊長度`：`pattern: 'sink'`、`hitLength: 0.5` → `hits.low` 的 `lenMul` 是 0.9。
  - `抽到沉就把速度設成 80`：seed 讓第一次抽到 `sink` → `clock.setBpm(80, t)` 一次。
  - `往上換到層 2、層 3 時敲暗鑼，往下不敲`：升到 3 再降，`extras.gong` 共 2 次。
  - `要換層的那一小節第 12 格吸入`：吸入開著，升層過程中 `extras.inhale` 的次數＝換層次數（不含無聲 → 層 1），時間在第 12 格。
  - `關掉的聲部不呼叫`：`backbeat.enabled = false`、`extras.gong.enabled = false` 後 `applyParams()` → 不再有 `hits.backbeat`、`extras.gong`。
  - `applyParams 把每一路的音量推到 output`：`body.volume = 0.4`、`sub.enabled = false` → `setLevel('body', 0.4)`、`setLevel('sub', 0)`；`setLowpass(3500)`。
  - `樹聲：種下一株，它的格子上有音，音在五聲裡`：`onPlantStart(7, '草', { id: 1, gesture })` 後 `runBars(2)` → `trees.note` 至少 2 次，`timbre` 是 `'yin'`，`midi % 12` 在 `PENTA` 裡，`treeId` 1。
  - `所有植物種類都有聲部`：voice 傳 `'曼珠沙華'` 一樣有 `trees.note`。
  - `無聲時活著的樹照樣響`：升到層 1 後 `setHeat(0)` 退回層 0，`runBars(2)` 仍有 `trees.note`、沒有 `hits.low`。
  - `onPlantRemove 之後那株不再響`。
  - `枯到 1 的樹不再響；枯聲開著時響一次 crack`。
  - `枝斷的 crack 至少隔 1.5 秒`：`now` 前進 500 ms 連叫三次 `onWither({ kind: 'branch', … })` → `extras.crack` 一次；葉子不響。
  - `二十株時同一格最多四個音`：種 20 株、`setHeat(0.9)`、`forceLayer: 3`，`runBars(4)`，把 `trees.note` 依 `at` 分組，每組 ≤ 4。
  - `口簧只在層 3`、`人聲點綴只在層 2 以上`（各自開關打開後數呼叫）。
  - `喉音：penMove 張開、penUp 收掉、250 ms 沒動自己收`。
  - `呼吸：層 1 以上每小節一次，奇偶小節輪流 0、1；回到無聲時 'off'`。
  - `靜音與音量`：`setVolume(0.5)` → `output.setVolume(0.5)`；`setMuted(true)` → `output.setVolume(0)`。
  - `熱度沒給就用自己的`：不呼叫 `setHeat`，連種 6 株後 `heat()` > 0.5。
- [ ] **Step 2: 跑測試確認失敗**
- [ ] **Step 3: 實作 `types.ts`、`params.ts`、`engine.ts`**
- [ ] **Step 4: 跑測試確認通過**；`grep -n "from 'tone'" src/sound/ritual/*.ts` 沒有任何結果
- [ ] **Step 5: Commit（主控）**　`feat(sound): RitualEngine——層、型、樹聲、特別聲音的排程（假聲部測）`

---

### Task 5: 音訊圖（總線、拍子、重擊、反拍、低鳴、風底）與工廠

**Files:**
- Create: `src/sound/ritual/audio/bus.ts`、`clock.ts`、`hits.ts`、`drone.ts`、`bed.ts`
- Create: `src/sound/ritual/index.ts`

**Interfaces:**
- Consumes: Task 4 的介面與 `RitualEngine`；`Loader`、`SOUND_BASE`、`samplesByRole`
- Produces:
  ```ts
  // audio/bus.ts
  export class RitualBus {
    /** 所有聲部接這裡 */
    readonly input: Tone.Gain;
    /** 進房間殘響的 aux */
    readonly roomSend: Tone.Gain;
    /** limiter 之後，給量表接 */
    readonly tap: Tone.ToneAudioNode;
    constructor();
    /** 殘響的脈衝響應算好 */
    ready(): Promise<void>;
    /** 每一路一個 Gain（接到 input），setLevel 調它 */
    channel(name: MixName): Tone.Gain;
    setLevel(name: MixName, v: number): void;
    setLowpass(hz: number): void;   // 夾在 1500..6000
    setVolume(v: number): void;
    dispose(): void;
  }
  // index.ts
  export { RitualEngine } from './engine';
  export { freshRitualParams, type RitualParams } from './params';
  export type RitualOpts = { loader?: Loader; now?: () => number; seed?: number };
  export function createRitualEngine(params: RitualParams, opts?: RitualOpts): RitualEngine;
  ```
- `createRitualEngine` 照 `src/sound/botanica/index.ts` 的做法：Tone 節點延到 `output.start()` 才建，之前的呼叫都是 no-op。`output.start()`：context 不是離線（`Tone.getContext().isOffline` 為 false）才 `await Tone.start()`；建圖；`await bus.ready()`；開始載素材（`ostr`、`bed`、`clarinet`、`kalimba`、`bell`、`piano`）但不等。

**做法**（數值照 spec §6；實作直接移植 `experiments/proto-groove/z.ts`）
- `bus.ts` ← `buildGraph()` 的總線與 `room` 那段。`channel(name)` 的 Gain 預設 1；各聲部自己的基準音量（`BODY_VOL 0.7`、`SUB_BASE 0.35`、`HARM_BASE 0.35`、反拍 `0.5`／`0.25`／`SNAP_VOL 1.4`、`CLICK_AMP 0.5`、`AIR_VOL 2`、弦樂 `-14 dB`）寫在各聲部裡。敲擊聲跟 `body` 那一路。
- `hits.ts` ← `lowHit()`、`backbeat()`。`class Hits implements HitVoice`，建構子收 `RitualBus`。
- `drone.ts` ← 低鳴那段（`sampler`、兩支鋸齒、`sawLfo`、簧片感）。`setOn` 用 0.6 秒斜坡開、1.5 秒斜坡關；`bar(at)` 重彈弦樂 `['D3', 'A3', 'D4']`、長度一小節多 0.6 秒、力度 0.5；素材沒載好就略過。
- `bed.ts`：`bed` 類別的第一個取樣循環播放 → 低通 800 Hz → `channel('bed')`，基準音量 0.12；沒載好時等 `loader.loadRole('bed')` 再開始。
- `clock.ts`：`class Clock implements RitualClock`，`everySixteenth` 照 `src/sound/botanica/audio/clock.ts` 的寫法（用 ticks 對齊格線）；`setBpm(bpm, at)` 用 `Tone.getTransport().bpm.setValueAtTime(bpm, at)`。

- [ ] **Step 1: 寫 `bus.ts`、`clock.ts`、`hits.ts`、`drone.ts`、`bed.ts`**
- [ ] **Step 2: 寫 `index.ts`**，樹聲與特別聲音先接空實作（Task 6 換掉）
- [ ] **Step 3: 驗證**　`pnpm typecheck && pnpm exec biome check src/sound/ritual && pnpm test` 全過。這一步沒有新的單元測試（node 沒有 Web Audio）；實際出聲由 Task 7 的離線頁驗。
- [ ] **Step 4: Commit（主控）**　`feat(sound): ritual 的音訊圖——總線、重擊、反拍、低鳴、風底`

---

### Task 6: 樹聲與特別聲音

**Files:**
- Create: `src/sound/ritual/audio/slices.ts`、`trees.ts`、`extras.ts`
- Modify: `src/sound/ritual/index.ts`（把空實作換成真的）

**Interfaces:**
- Consumes: `RitualBus`、`Loader`、Task 4 的 `TreeVoices`、`ExtraVoices`、`TreeNoteOpts`
- Produces:
  ```ts
  // audio/slices.ts：從 z.ts 原樣搬的切片表
  export type Slice = { file: string; off: number; midi: number; gainDb: number };
  export const WOOD: readonly Slice[];
  export const BELL: readonly Slice[];
  export const YIN_FILE: string;       // 'clarinet-01.mp3'
  export const YIN_SRC_MIDI: number;   // 53
  export const YIN_OFFS: readonly number[];
  // audio/trees.ts
  export class Trees implements TreeVoices { constructor(bus: RitualBus); /** 載入切片表用到的檔 */ load(): Promise<void> }
  // audio/extras.ts
  export class Extras implements ExtraVoices { constructor(bus: RitualBus) }
  ```

**做法**
- `trees.ts` ← `z.ts` 的樹聲那段（`treeNote` 播放、四種音色）。切片表裡的檔用 `Tone.ToneAudioBuffer.fromUrl(SOUND_BASE + file)` 直接載（它們是檔名，不是 manifest 的 id）。
  - 吟：`playbackRate = 2 ** ((midi − 53) / 12)`，起音從 `glide` 個半音滑進（60 ms）；過兩個平行帶通（每個 `treeId % 4` 一組：`[650, 1800]`、`[520, 2300]`、`[820, 1600]`、`[600, 1950]`，Q 3 與 4，第二個的增益 2）；音色量 0.85、送殘響 0.12。
  - 木：挑「降一個八度後」最接近目標音的切片再變調；3 ms 起、指數衰減；音色量 0.5。
  - 暗鐘：`playbackRate` 0.5 不變調，挑最接近的切片，同樣近的用 `treeId + 計數` 輪流；音色量 0.42、送殘響 0.5。
  - 人：這一輪沒有素材，直接 return。
  - 全部進一個「明暗」低通（−12 dB/oct）→ `bus.channel('trees')`；每個音一個 `Tone.Panner`。
- `extras.ts` ← `z-extras.ts` 的喉音、暗鑼、口簧、吸入、枯聲、呼吸，各接自己的 `bus.channel(name)`。呼吸只做噪音版（錄音版不搬）。`sprinkle` 直接 return。口簧的 `index` 對到帶通峰值（照 z-extras 的動機，原本 900–1400 Hz，2026-11-28 調低成 580–900 Hz）。
  - z-extras 的喉音由畫面上的指標事件驅動；這裡改成 `throat(open | null)`：`open` 是數字就開門（起 80 ms）並把母音內插到那個位置，`null` 收掉（400 ms）；音高固定 D2。

- [ ] **Step 1: 寫 `slices.ts`、`trees.ts`、`extras.ts`，接進 `index.ts`**
- [ ] **Step 2: 每個音自己建的節點（`ToneBufferSource`、`Gain`、`Panner`、帶通）在 `onended` 裡 dispose**；逐一檢查 `trees.ts`、`extras.ts` 裡每個 `new Tone.` 的一次性節點都有對應的 dispose。
- [ ] **Step 3: 素材沒載好時不丟例外**：`Trees.note` 在 buffer 還沒 `loaded` 時直接 return；`Extras` 全部是合成的，不依賴素材。
- [ ] **Step 4: 驗證**　`pnpm typecheck && pnpm exec biome check src/sound/ritual && pnpm test` 全過
- [ ] **Step 5: Commit（主控）**　`feat(sound): ritual 的樹聲（吟、木、暗鐘）與特別聲音`

---

### Task 7: 離線驗收頁

**Files:**
- Create: `experiments/sound-check/index.html`、`experiments/sound-check/main.ts`、`experiments/sound-check/measure.ts`、`experiments/sound-check/measure.test.ts`

**Interfaces:**
- Consumes: `createRitualEngine`、`freshRitualParams`、`Loader`、`EMPTY_GESTURE`
- Produces:
  ```ts
  // measure.ts（純函式，不 import tone）
  export type Measure = { bands: [number, number, number, number]; rmsDb: number; crestDb: number };
  /** mono＝單聲道取樣；回傳四個頻段（<150、150–1000、1000–3000、>3000 Hz）佔的能量百分比，加起來 100 */
  export function measure(mono: Float32Array, sampleRate: number): Measure;
  export const TARGETS: { name: string; min: number; max: number }[]; // spec §9 的表，順序：四個頻段、RMS、波峰因數
  export function judge(m: Measure): { name: string; value: number; min: number; max: number; pass: boolean }[];
  ```
  `window.__check = { done: boolean; error?: string; cases: { name: string; measure: Measure; rows: ReturnType<typeof judge>; pass: boolean }[] }`

**做法**
- `measure`：Welch 法，視窗 4096、Hann、hop 2048，自己寫 radix-2 FFT（不加套件）；RMS 與峰值從時域算，`crestDb = 20·log10(峰值 ÷ RMS)`。
- `main.ts`：頁面載入就自己跑，不需要點擊、不出聲。
  1. 先用一個 `Loader` 把 `ostr`、`bed`、`clarinet`、`kalimba`、`bell`、`piano` 載完，樹聲的切片也載完（等 `Trees.load()`；若工廠沒有暴露，改成在工廠 opts 加 `preload?: boolean` 並回報）。
  2. 每個情況用 `Tone.Offline(async () => { … }, 秒數, 2, 44100)`：在回呼裡 `createRitualEngine(params, { loader, now: () => 0, seed: 1 })`、`await engine.start()`、`engine.setHeat(0.9)`、需要樹時 `onPlantStart(seed, '押花樹', { id, gesture })` 並 `onGrowth` 推到長完（`progress: 1`）。
  3. 三個情況（spec §9）：`forceLayer` 3 ＋ `pattern` `'roll'` ＋ 兩株（一株 `energy: 0.05`、一株 `energy: 0.2`）；`forceLayer` 3 ＋ `'sink'` ＋ 同樣兩株；`forceLayer` 2 ＋ `'roll'` ＋ 沒有樹。各算 16 小節，丟掉前 4 小節再量。特別聲音用預設（喉音不會響，因為沒有 `penMove`）。
  4. 畫一張表：每個情況六列（名稱、量到的值、範圍、通過與否），底下一句總結；同時寫 `window.__check`。出錯時把訊息寫進頁面與 `__check.error`。
- 這頁不加進 `vite.config.ts` 的 build input（只在 `pnpm dev` 下用）。

- [ ] **Step 1: 寫 `measure.test.ts`（失敗）**
```ts
const sine = (hz: number, sec = 2, sr = 44100, amp = 0.5) =>
  Float32Array.from({ length: sec * sr }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / sr));
test('一個正弦的能量落在對的頻段', () => {
  expect(measure(sine(80), 44100).bands[0]).toBeGreaterThan(99);
  expect(measure(sine(500), 44100).bands[1]).toBeGreaterThan(99);
  expect(measure(sine(2000), 44100).bands[2]).toBeGreaterThan(99);
  expect(measure(sine(5000), 44100).bands[3]).toBeGreaterThan(99);
});
test('四個頻段加起來是 100', () => {
  const m = measure(sine(80).map((v, i) => v + sine(2000)[i]), 44100);
  expect(m.bands.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 3);
  expect(m.bands[0]).toBeCloseTo(50, 0);
});
test('正弦的 RMS 與波峰因數', () => {
  const m = measure(sine(440, 2, 44100, 0.5), 44100);
  expect(m.rmsDb).toBeCloseTo(-9.03, 1);
  expect(m.crestDb).toBeCloseTo(3.01, 1);
});
test('全靜音不會出現 NaN', () => {
  const m = measure(new Float32Array(44100), 44100);
  expect(m.bands.every(Number.isFinite)).toBe(true);
});
test('judge 照範圍判定', () => {
  const rows = judge({ bands: [46, 46, 7.5, 0.5], rmsDb: -11, crestDb: 12 });
  expect(rows.every((r) => r.pass)).toBe(true);
  expect(judge({ bands: [30, 60, 9.9, 0.1], rmsDb: -11, crestDb: 12 })[0].pass).toBe(false);
});
```
- [ ] **Step 2: 跑測試確認失敗**　`pnpm vitest run experiments/sound-check` → FAIL
- [ ] **Step 3: 實作 `measure.ts`**，測試通過
- [ ] **Step 4: 寫 `index.html`、`main.ts`**
- [ ] **Step 5: 驗證**　`pnpm typecheck && pnpm exec biome check src/sound/ritual experiments/sound-check && pnpm test` 全過
- [ ] **Step 6: 主控在瀏覽器開 `http://localhost:5173/experiments/sound-check/index.html`，讀 `window.__check`**。有不通過的項目就回頭調 Task 5／6 的基準音量（不要調 TARGETS），重跑到三個情況全過；調了哪些值寫進 commit 訊息。
- [ ] **Step 7: Commit（主控）**　`feat(sound): ritual 的離線驗收頁——頻段比例、音量、波峰因數`

---

### Task 8: 紀錄

**Files:**
- Modify: `docs/process-log.md`（最後加一列）

- [ ] **Step 1（主控）**：加一列，tag 用 `ritual-a`：這一輪做了什麼、三個情況量到的數字、明講「沒接進 04、沒有人聽過引擎版」、列出 spec §10 的待辦。
- [ ] **Step 2（主控）**：commit `docs: process-log 記 ritual-a` 並打 tag `ritual-a`。
