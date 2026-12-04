# 重播時鏡頭跟著筆尖（第 ③ 步）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 重播時下筆的地方鏡頭推近、注視點移向筆尖，放開後等一下退回記錄的鏡頭；播完多播幾秒等鏡頭退完，中途停下時緩緩退回才交還。

**Architecture:** 新的純邏輯模組 `experiments/04-space/followCam.ts`（不碰 three.js、DOM），重播開始時把事件整理成 `FollowPlan`，之後任何時間 t 由 t 和面板參數算出鏡頭，疊在 `cameraAt` 給的記錄鏡頭上。設定放在新的頂層鍵 `state.followCam`（不在演出檔的任何一類）。`main.ts` 只換 `replayCamera`、重播的結尾時間、停下後的「退回」。

**Tech Stack:** TypeScript strict、three.js 0.187、Vitest（node 環境）、Biome、Vite。

**Spec:** `docs/superpowers/specs/2026-12-05-exp04-replay-follow-design.md`（先讀完再動手）

## Global Constraints

- `followCam.ts` 不 import `three`、不碰 DOM；型別 `V3` 從 `../../src/growth/branching3d` 拿，事件型別從 `./performance` 拿。
- 事件時間 `t` 是毫秒；面板參數是秒（`inSec`、`outSec`、`holdSec`、`smoothSec`）。換算只在 `followCam.ts` 裡做。
- 不用 `Math.random()`；同樣輸入兩次結果一樣。
- 演出檔格式、`performance.ts`、`replay.ts` 都不改。
- 最近距離用 `controls.minDistance`（現在是 1），由 main.ts 傳進去。
- 註解與介面文字用繁體中文，風格照現有檔案；格式照 Biome（單引號、2 格縮排、100 字寬）。
- 每個 task 結束前 `pnpm test`、`pnpm typecheck`、`pnpm lint` 全過。

## Review Focus

1. 畫到一半按 Z 復原、或被下一筆打斷的筆（沒有 `lift`，只有 `finish`／`remove`）：鏡頭照常退回，不會一直推近到結尾。→ Task 1 的 `release 取 lift／finish／remove 最早的`。
2. 很短的一點（下筆 50 ms 就放開）：w 升不到 1 也要連續地升、降，不跳。→ Task 2 的 `短筆 w 連續`。
3. 一筆沒有任何 `seg`（只有 `down`、`lift`）、或鏡頭剛好在注視點上（距離 0）：不出 NaN。→ Task 1 的 `沒有 seg 的筆焦點是下筆點`、Task 2 的 `距離 0 原樣回傳`。
4. 重播中把「放開後等多久」調短，使結尾時間早於現在的 t：下一格就照播完收尾，不卡住、不重複停。→ Task 4 的實機項目。
5. 退回途中又按重播、打開檔案、鏡頭回正：退回馬上結束（跳到退完的位置）、新的動作照常做。→ Task 4 的實機項目。

---

### Task 1: 整理演出檔、算焦點

**Files:**
- Create: `experiments/04-space/followCam.ts`
- Test: `experiments/04-space/followCam.test.ts`

**Interfaces:**
- Consumes: `PerfEvent`（`./performance`）、`V3`（`../../src/growth/branching3d`）
- Produces:
  ```ts
  export type FollowCamParams = {
    enabled: boolean;
    push: number; // 0–0.8，距離縮到原本的 1 − push
    inSec: number;
    outSec: number;
    holdSec: number;
    follow: number; // 0 = 停在下筆點，1 = 跟著筆尖
    smoothSec: number;
  };
  export type FollowStroke = {
    no: number;
    down: number; // ms
    release: number; // ms：lift／finish／remove 最早的；都沒有用 durationMs
    start: V3;
    /** 放開以前（t <= release）的 seg：時間與 b，照時間排好 */
    tips: { t: number; b: V3 }[];
  };
  export type FollowPlan = { strokes: FollowStroke[] }; // 照 down 排好
  export function buildFollowPlan(events: readonly PerfEvent[], durationMs: number): FollowPlan;
  /** 原始焦點：在畫的那一筆 lerp(start, 筆尖, follow)；沒在畫時停在上一筆放開那一刻；第一筆以前 null */
  export function rawFocusAt(plan: FollowPlan, t: number, follow: number): V3 | null;
  /** [t − W/2, t + W/2] 取 9 個等距點的 rawFocusAt 平均（略過 null；全是 null 回 null）；W = 0 時等於 rawFocusAt */
  export function focusAt(plan: FollowPlan, t: number, follow: number, smoothSec: number): V3 | null;
  ```

- [ ] **Step 1: 寫會失敗的測試**

  在 `followCam.test.ts` 用小工廠造事件（照 `replay.test.ts` 的寫法），寫這些 test：
  - `release 取 lift／finish／remove 最早的`：
    - 筆 1：down 0、lift 500、finish 900，release 是 500；
    - 筆 2：down 1000、finish 1200、remove 1300（沒有 lift），release 是 1200；
    - 筆 3：down 2000、remove 2100（沒有 lift、沒有 finish），**不在** `plan.strokes` 裡（拍手取消的筆不跟）；
    - 筆 4：只有 down 3000，`durationMs` 5000，release 是 5000。
  - `放開後的 seg 不算筆尖`：down 0、seg 100（b = (1,0,0)）、lift 200、seg 300（b = (9,0,0)、`main: false`）→ `tips` 只有 t = 100 那一個。
  - `沒有 seg 的筆焦點是下筆點`：start (2,0,0)，`rawFocusAt(plan, 50, 1)` 是 (2,0,0)。
  - `follow 決定在下筆點和筆尖之間`：start (0,0,0)、seg 100 b = (4,0,0)，在 t = 150：follow 0 → x 0；follow 0.5 → x 2；follow 1 → x 4。
  - `沒在畫時停在上一筆放開那一刻`：上例 lift 在 200，t = 5000 時 follow 1 → x 4；第一筆 down 以前 → `null`。
  - `平滑取前後平均`：start (0,0,0)、seg 1000 b = (10,0,0)、lift 3000；`focusAt(plan, 1000, 1, 0)` 的 x 是 10；`focusAt(plan, 1000, 1, 1)` 的 x 嚴格介於 0 和 10 之間；同樣呼叫兩次結果一樣（`toEqual`）。

- [ ] **Step 2: 跑測試確認失敗**

  Run: `pnpm vitest run experiments/04-space/followCam.test.ts`
  Expected: FAIL（`followCam` 模組不存在）

- [ ] **Step 3: 在 `followCam.ts` 實作 `buildFollowPlan`、`rawFocusAt`、`focusAt`**

  - 檔頭註解照 `replay.ts` 的寫法，指向 spec。
  - `buildFollowPlan` 用事件的穩定排序（同 `Timeline`：同時間保持原順序）。
  - 「t 時在畫的那一筆」：`down <= t < release` 的筆中 `down` 最大的；用二分找到 `down <= t` 的最後一筆再往前看即可，筆不會重疊，不用為重疊優化。
  - 「筆尖」：`tips` 裡 `t' <= t` 的最後一個 `b`；沒有就是 `start`。

- [ ] **Step 4: 跑測試確認通過**

  Run: `pnpm vitest run experiments/04-space/followCam.test.ts`
  Expected: PASS

- [ ] **Step 5: Commit**

  ```bash
  git add experiments/04-space/followCam.ts experiments/04-space/followCam.test.ts
  git commit -m "feat(exp04): 跟筆鏡頭——整理演出檔、算焦點"
  ```

### Task 2: 推近的程度、結尾時間、合成鏡頭

**Files:**
- Modify: `experiments/04-space/followCam.ts`
- Test: `experiments/04-space/followCam.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `FollowPlan`、`FollowCamParams`、`focusAt`
- Produces:
  ```ts
  export type Pose = { p: V3; target: V3 };
  /** 推近的程度 0..1；enabled 為 false 時 0 */
  export function weightAt(plan: FollowPlan, t: number, prm: FollowCamParams): number;
  /** 重播實際播到哪（ms）：max(durationMs, 最後一段的放開 + hold + out)；enabled 為 false 或沒有筆時 durationMs */
  export function playEnd(plan: FollowPlan, durationMs: number, prm: FollowCamParams): number;
  /** 把記錄的鏡頭 base 往 focus 推：注視點 lerp(base.target, focus, w)，視角方向照 base，距離 max(min(minDist, d0), d0 × (1 − push × w)) */
  export function followPose(base: Pose, focus: V3 | null, w: number, push: number, minDist: number): Pose;
  /** 上面三個的組合，main.ts 每格呼叫 */
  export function followCameraAt(
    plan: FollowPlan, base: Pose, t: number, prm: FollowCamParams, minDist: number,
  ): { pose: Pose; w: number; focus: V3 | null };
  /** 中途停下後的退回：w0 在 outSec 內用 smoothstep 降到 0 */
  export function settleWeight(w0: number, elapsedMs: number, outSec: number): number;
  ```

- [ ] **Step 1: 寫會失敗的測試**

  參數基準 `prm = { enabled: true, push: 0.5, inSec: 1, outSec: 2, holdSec: 1, follow: 1, smoothSec: 0 }`，一筆 down 0、lift 5000：
  - `沒有筆時 w 是 0`：空的 plan，任何 t → 0。
  - `進、等、出的時間點`：t = 0 → 0；t = 500 → 介於 0 和 1 之間；t = 1000 到 6000 → 1；t = 7000 → 介於 0 和 1 之間；t = 8000 以後 → 0。
  - `holdSec 內接起來的兩筆 w 不退`：第二筆 down 5800、lift 9000；t 從 5000 到 9000 每 50 ms 取 w，全部是 1。
  - `短筆 w 連續`：一筆 down 0、lift 50；t 從 0 到 4000 每 1 ms 取 w，相鄰兩個差都 < 0.01，最大值 > 0 且 < 1。
  - `enabled false 時 w 是 0，鏡頭等於記錄`：`followCameraAt(...).pose` `toEqual` base。
  - `playEnd`：上面一筆、`durationMs` 5500 → 5000 + 1000 + 2000 = 8000；`durationMs` 10000 → 10000；`enabled: false` → `durationMs`。
  - `followPose`：base p (0,0,4)、target (0,0,0)、focus (1,0,0)、push 0.5、minDist 1：
    - w 1 → target (1,0,0)、p (1,0,2)；
    - w 0 → 等於 base；
    - push 0、w 1 → 距離仍是 4（target 移到 (1,0,0)）；
    - push 0.9、w 1 → 距離是 1（minDist）；
    - focus `null` → target 不動；
    - base 的 p 等於 target（距離 0）→ 原樣回傳，沒有 NaN。
  - `settleWeight`：(0.8, 0, 2) → 0.8；(0.8, 1000, 2) → 介於 0 和 0.8 之間；(0.8, 2000, 2) → 0。

- [ ] **Step 2: 跑測試確認失敗**

  Run: `pnpm vitest run experiments/04-space/followCam.test.ts`
  Expected: FAIL（新函式不存在）

- [ ] **Step 3: 實作**

  `weightAt` 的演算法（spec §4.2-5，測試決定不了曲線的組合方式，照這個寫）：

  ```ts
  // 段：照 down 走，下一筆 down <= 這一段的 release + holdMs 就接進來（release 取兩者大）
  // 每一段：rise = smoothstep(clamp01((t - start) / inMs))
  //         fall = smoothstep(clamp01((t - (release + holdMs)) / outMs))
  //         env  = t < start ? 0 : rise * (1 - fall)
  // w = 所有段的 env 取最大
  ```

  `smoothstep(x) = x * x * (3 - 2 * x)`。`inMs`、`outMs` 小於 1 時當 1，避免除以 0。`playEnd` 用同一組段。

- [ ] **Step 4: 跑測試確認通過**

  Run: `pnpm vitest run experiments/04-space/followCam.test.ts`
  Expected: PASS

- [ ] **Step 5: Commit**

  ```bash
  git add experiments/04-space/followCam.ts experiments/04-space/followCam.test.ts
  git commit -m "feat(exp04): 跟筆鏡頭——推近的程度、結尾時間、合成鏡頭"
  ```

### Task 3: 設定與面板

**Files:**
- Modify: `experiments/04-space/panel.ts`（`State` 型別約 81 行 `record` 旁邊；「鏡」分頁約 195–225 行）
- Modify: `experiments/04-space/defaults.ts`（約 207 行 `record` 後面）
- Test: `experiments/04-space/defaults.test.ts`、`experiments/04-space/replay.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `FollowCamParams`
- Produces: `State.followCam: FollowCamParams`，預設值如下

- [ ] **Step 1: 寫會失敗的測試**

  - `defaults.test.ts`：`跟筆鏡頭的預設`：`defaultState().followCam` `toEqual({ enabled: true, push: 0.45, inSec: 0.8, outSec: 1.5, holdSec: 1.2, follow: 0.6, smoothSec: 0.6 })`。
  - `replay.test.ts`：`跟筆鏡頭的設定不在演出檔的任何一類`：`JSON.stringify(groupsOf(defaultState(), 0))` 不含 `'followCam'`；`applyGroups` 套一份 `scene` 後 `state.followCam` 跟套之前 `toEqual`。

- [ ] **Step 2: 跑測試確認失敗**

  Run: `pnpm vitest run experiments/04-space/defaults.test.ts experiments/04-space/replay.test.ts`
  Expected: FAIL（`followCam` 是 undefined）

- [ ] **Step 3: 加型別、預設值、面板**

  - `panel.ts` 的 `State` 加 `/** 重播時鏡頭跟筆尖：怎麼重播的設定，不存進演出檔（跟 record 一樣不在 groupsOf） */ followCam: FollowCamParams;`（`import type` 自 `./followCam`）。
  - `defaults.ts` 在 `record` 後面加 `followCam`，每個值後面照現有風格寫中文註解與範圍。
  - 「鏡」分頁在 `鏡頭回正` 按鈕之後、錄影那段之前，加：

    | 元件 | 文字 | 鍵 | min | max | step |
    |---|---|---|---|---|---|
    | section | `重播時鏡頭跟筆尖（重播中調，下一格就變）` | | | | |
    | toggle | `重播時鏡頭跟筆尖` | `enabled` | | | |
    | slider | `推近多少` | `push` | 0 | 0.8 | 0.01 |
    | slider | `推近要多久（秒）` | `inSec` | 0.1 | 3 | 0.05 |
    | slider | `退回要多久（秒）` | `outSec` | 0.1 | 4 | 0.05 |
    | slider | `放開後等多久（秒）` | `holdSec` | 0 | 5 | 0.1 |
    | slider | `跟多少（0 停在下筆點、1 跟著筆尖）` | `follow` | 0 | 1 | 0.01 |
    | slider | `筆尖平滑（秒）` | `smoothSec` | 0 | 2 | 0.05 |

    `onChange` 用同一個 `changed`。

- [ ] **Step 4: 跑全部測試、型別、lint**

  Run: `pnpm test && pnpm typecheck && pnpm lint`
  Expected: 全過

- [ ] **Step 5: Commit**

  ```bash
  git add experiments/04-space/panel.ts experiments/04-space/defaults.ts experiments/04-space/defaults.test.ts experiments/04-space/replay.test.ts
  git commit -m "feat(exp04): 跟筆鏡頭的設定與面板（鏡分頁）"
  ```

### Task 4: 接到重播

**Files:**
- Modify: `experiments/04-space/main.ts`（`Replay` 型別約 374 行、`replayBusy` 約 389 行、`startReplay` 約 1248 行、`replayCamera`／`stepReplay`／`stopReplay` 約 1318–1385 行、`resetView` 約 1443 行、主迴圈約 1740 行）

**Interfaces:**
- Consumes: Task 1–2 的 `buildFollowPlan`、`followCameraAt`、`playEnd`、`followPose`、`settleWeight`、`FollowPlan`、`Pose`；Task 3 的 `state.followCam`

這個 task 沒有單元測試（main.ts 一直沒有），驗證靠型別、lint、全部測試和實機。

- [ ] **Step 1: 重播用跟筆鏡頭**

  - `Replay` 加 `follow: FollowPlan`；`startReplay` 建 `Timeline` 時一起 `buildFollowPlan(data.events, data.durationMs)`。
  - `replayCamera(r, t)` 回傳這一格的 `w` 和 `focus`（停下時要用）：先 `cameraAt` 拿 base；`state.followCam.enabled` 時再 `followCameraAt(r.follow, base, t, state.followCam, controls.minDistance)`，把 `pose` 寫到 `camera.position`、`controls.target`、`camera.lookAt`；沒開時照舊寫 base、`w` 是 0。

- [ ] **Step 2: 播完多播到鏡頭退完（收尾）**

  - `stepReplay`：`if (t >= r.data.durationMs) stopReplay(true)` 改成 `if (t >= playEnd(r.follow, r.data.durationMs, state.followCam)) stopReplay(true)`（每格算，重播中調滑桿也對）。
  - 狀態列：`t > durationMs` 時顯示 `重播收尾中（鏡頭退回）`，否則照舊。
  - `stopReplay(true)`：記錄器照舊 `holdAt(durationMs, …)`（`T` 不變）；鏡頭用收尾結束那一刻的 t 呼叫 `replayCamera`（這時 w 是 0，等於記錄）。

- [ ] **Step 3: 中途停下時緩緩退回（settle）**

  - 新的模組層變數：
    ```ts
    /** 重播中途停下後鏡頭退回記錄的那幾秒：base 是停下那一刻記錄的鏡頭，focus、w0 是停下那一刻的 */
    let settling: { base: Pose; focus: V3 | null; w0: number; startAt: number } | null = null;
    ```
  - `stopReplay(false)`：用「現在的 t」（`performance.now() - r.startAt`，不超過 `playEnd`）呼叫 `replayCamera`；`w > 0` 時設 `settling`、**不**把 `controls.enabled` 設回 true；`w` 是 0 時照舊。記錄器照舊 `holdAt(T, …)`，`T` 的算法不變。狀態列先說 `鏡頭退回中…`，退完再說原本的 `重播停在 …，接著畫就從這裡接下去`。
  - 主迴圈每格（`stepReplay` 旁邊）：`settling` 時 `w = settleWeight(w0, now - startAt, state.followCam.outSec)`，`followPose(base, focus, w, state.followCam.push, controls.minDistance)` 寫進鏡頭；`w` 到 0 時呼叫 `endSettle()`。
  - `endSettle()`：鏡頭寫成 `base`、`settling = null`、`controls.enabled = true`、狀態列說停在哪。
  - `replayBusy` 加上 `|| settling !== null`（退回中不能畫、不能轉鏡頭）。
  - 主迴圈的 `if (!replay)`（自轉、`controls.update()`、記鏡頭）改成 `if (!replay && !settling)`。
  - `startReplay` 開頭（在 `replayBusy()` 檢查之前）、`openPerformance` 開頭、`resetView` 開頭：`if (settling) endSettle();`。

- [ ] **Step 4: 跑全部測試、型別、lint**

  Run: `pnpm test && pnpm typecheck && pnpm lint`
  Expected: 全過

- [ ] **Step 5: 實機（Chrome，`pnpm dev` 開 04）**

  逐項做，記下結果（沒做到的寫「沒驗」）：
  1. 用滑鼠畫三筆，按重播：每一筆下筆時推近、跟著走，放開後約 1.2 秒退回；
  2. 很快連畫三筆（間隔小於 1 秒），重播：中間不退回全景；
  3. 重播中拉「推近多少」「跟多少」，下一格就變；關掉開關，鏡頭回到記錄；
  4. 最後一筆放開後馬上存檔，「重播並錄成 mp4」：影片比記錄長、最後是全景（用 `ffprobe` 看長度）；
  5. 推近時按停止重播：鏡頭緩緩退回，退完才能畫；之後按 E／Q 轉鏡頭是繞著原點；
  6. 退回途中按重播、打開檔案、鏡頭回正：退回馬上結束，新的動作照常；
  7. 重播中把「放開後等多久」調到 0：播完照常停，不卡住；
  8. 畫一筆、畫到一半按 Z，重播：那一筆的推近照常退回。

- [ ] **Step 6: Commit**

  ```bash
  git add experiments/04-space/main.ts
  git commit -m "feat(exp04): 重播時鏡頭跟筆尖；播完多播到鏡頭退完、中途停下緩緩退回"
  ```

### Task 5: 紀錄

**Files:**
- Modify: `docs/todo.md`、`docs/process-log.md`

- [ ] **Step 1: 更新 `docs/todo.md`**

  第 ③ 步那一節改成「做完了，待使用者試玩」：列 Task 4 Step 5 沒驗的項目、預設值是起點要調、spec 的非目標（轉到正對那一筆、彈簧手感、防穿過別株）留作之後的候選。「第 ② 步留下來的」不動。

- [ ] **Step 2: `docs/process-log.md` 加一行 `exp04-ac`**

  照 `exp04-ab` 那一行的格式：日期、設計與計畫的路徑、做了什麼、測試數、實機結果、沒驗的。

- [ ] **Step 3: Commit**（不打 tag：本機沒有 `exp04-aa`、`exp04-ab` 的 tag，要不要補由使用者決定）

  ```bash
  git add docs/todo.md docs/process-log.md
  git commit -m "docs: 第 ③ 步（重播時鏡頭跟筆尖）的過程紀錄與待辦"
  ```
