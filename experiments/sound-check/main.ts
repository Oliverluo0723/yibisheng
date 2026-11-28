// 離線驗收頁：把 ritual 引擎真正的音訊圖用 OfflineAudioContext 算 16 小節，量頻段比例、RMS、波峰因數
// （spec §9）。頁面載入就自己跑，不出聲、不需要點擊。結果寫在頁面與 window.__check。
// 前三種情況鎖層量（鎖層＝不走段落）；第四種是演出開著、從無聲算 48 小節、跳過前 16 小節，
// 只判頻段，RMS 與波峰因數只記錄（ritual-show 設計 §5）。
import * as Tone from 'tone';
import { Loader } from '../../src/sound/botanica/audio/loader';
import { SLICE_FILES } from '../../src/sound/ritual/audio/slices';
import { createRitualEngine, freshRitualParams, SliceBank } from '../../src/sound/ritual/index';
import type { Toggle } from '../../src/sound/ritual/params';
import type { Layer, PatternId } from '../../src/sound/ritual/patterns';
import { PATTERNS } from '../../src/sound/ritual/patterns';
import { MIX_NAMES, type MixName } from '../../src/sound/ritual/types';
import { EMPTY_GESTURE } from '../../src/strokes/gesture';
import { type JudgeRow, judge, type Measure, measure } from './measure';

type CaseResult = {
  name: string;
  measure?: Measure;
  rows?: JudgeRow[];
  pass: boolean;
  error?: string;
};

declare global {
  interface Window {
    __check?: {
      done: boolean;
      error?: string;
      cases: CaseResult[];
      log: string[];
    };
  }
}

type CaseDef = {
  name: string;
  pattern: PatternId;
  /** 鎖在這一層；null＝不鎖、演出開著 */
  layer: Layer | null;
  energies: number[];
  /** 算幾小節、跳過前幾小節（預設 16、4） */
  bars?: number;
  skip?: number;
};

const CASES: CaseDef[] = [
  { name: '滾・層 3・兩株（吟）', pattern: 'roll', layer: 3, energies: [0.05, 0.2] },
  { name: '沉・層 3・兩株（吟）', pattern: 'sink', layer: 3, energies: [0.05, 0.2] },
  { name: '滾・層 2・沒有樹', pattern: 'roll', layer: 2, energies: [] },
  // 型固定成滾：自動抽的話事先不知道速度，算不出要算幾秒
  {
    name: '演出・滾・熱度 0.9・兩株（吟）',
    pattern: 'roll',
    layer: null,
    energies: [0.05, 0.2],
    bars: 48,
    skip: 16,
  },
];
const SAMPLE_RATE = 44100;
/** 沒寫的情況：算 16 小節、跳過前 4 小節 */
const DEFAULT_BARS = 16;
const DEFAULT_SKIP = 4;
/** 每株的種子（固定，結果可重現） */
const TREE_SEEDS = [7, 23];
/** 一個情況算超過這麼久就當卡住（ms） */
const CASE_TIMEOUT_MS = 180_000;

/**
 * 除錯用：?mute=body,sub,trees… 把這幾路關掉再算（名稱是 MixName），用來看每一路各佔多少。
 * 沒給就是 spec §9 的驗收。
 */
const MUTE = new Set(
  (new URLSearchParams(location.search).get('mute') ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter((x): x is MixName => (MIX_NAMES as readonly string[]).includes(x)),
);

const check: NonNullable<Window['__check']> = { done: false, cases: [], log: [] };
window.__check = check;

const $ = (sel: string) => document.querySelector(sel) as HTMLElement;
const statusEl = $('#status');
const casesEl = $('#cases');
const logEl = $('#log');
const t0 = performance.now();

function log(msg: string): void {
  const line = `[${((performance.now() - t0) / 1000).toFixed(2)}s] ${msg}`;
  check.log.push(line);
  logEl.textContent = check.log.join('\n');
  console.log('[sound-check]', msg);
}

function describeError(err: unknown): string {
  if (err instanceof Error) {
    const stack = (err.stack ?? '').split('\n').slice(0, 6).join('\n');
    return stack.includes(err.message) ? stack : `${err.name}: ${err.message}\n${stack}`;
  }
  return String(err);
}

function addError(msg: string): void {
  check.error = check.error ? `${check.error}\n---\n${msg}` : msg;
}

window.addEventListener('error', (e) => {
  const msg = `未接住的錯誤：${describeError(e.error ?? e.message)}`;
  log(msg);
  addError(msg);
  draw();
});
window.addEventListener('unhandledrejection', (e) => {
  const msg = `未接住的 Promise 拒絕：${describeError(e.reason)}`;
  log(msg);
  addError(msg);
  draw();
});

const fmt = (v: number) => (Math.abs(v) < 10 ? v.toFixed(2) : v.toFixed(1));

function draw(): void {
  casesEl.replaceChildren();
  for (const c of check.cases) {
    const h = document.createElement('h2');
    h.textContent = `${c.name}　${c.error ? '出錯' : c.pass ? '通過' : '不通過'}`;
    h.className = c.error || !c.pass ? 'fail' : 'pass';
    casesEl.append(h);
    if (c.error) {
      const pre = document.createElement('div');
      pre.className = 'err';
      pre.textContent = c.error;
      casesEl.append(pre);
    }
    if (!c.rows) continue;
    const table = document.createElement('table');
    table.innerHTML = '<thead><tr><th>項目</th><th>量到的</th><th>範圍</th><th></th></tr></thead>';
    const body = document.createElement('tbody');
    for (const r of c.rows) {
      const tr = document.createElement('tr');
      const verdict = r.recordOnly ? '只記錄' : r.pass ? '通過' : '不通過';
      const cells = [r.name, fmt(r.value), `${r.min} 到 ${r.max}`, verdict];
      for (const text of cells) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      (tr.lastElementChild as HTMLElement).className = r.pass ? 'pass' : 'fail';
      body.append(tr);
    }
    table.append(body);
    casesEl.append(table);
  }
  const done = check.cases.filter((c) => c.rows || c.error).length;
  if (!check.done) {
    statusEl.textContent = `計算中…（${done}／${CASES.length}）`;
    return;
  }
  const passed = check.cases.filter((c) => c.pass).length;
  statusEl.className = check.error || passed < CASES.length ? 'fail' : 'pass';
  statusEl.textContent =
    `${passed}／${CASES.length} 個情況全部通過` +
    (check.error ? '；有錯誤（見下面與 __check.error）' : '');
  if (check.error && !check.cases.some((c) => c.error)) {
    const pre = document.createElement('div');
    pre.className = 'err';
    pre.textContent = check.error;
    casesEl.append(pre);
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = window.setTimeout(() => reject(new Error(`${what} 超過 ${ms / 1000} 秒沒算完`)), ms);
    p.then(
      (v) => {
        window.clearTimeout(id);
        resolve(v);
      },
      (err) => {
        window.clearTimeout(id);
        reject(err);
      },
    );
  });
}

/**
 * 像 Tone.Offline，但算圖時全域的 context 一直是離線的那個。Tone.Offline 在跑拍子之前就把全域 context
 * 換回線上的，拍子回呼裡新建的節點（每個音的音源、包絡、聲像）會建在線上的 context，
 * 接到離線的節點就丟 InvalidAccessError；Tone.now()、Tone.getTransport() 也會拿到線上的。
 * setup 在離線 context 裡建圖並回傳 probe：算完之後（還在離線 context 裡）呼叫，拿來記紀錄。
 */
async function renderOffline(
  seconds: number,
  setup: () => Promise<() => void>,
): Promise<Tone.ToneAudioBuffer> {
  const original = Tone.getContext();
  const ctx = new Tone.OfflineContext(2, seconds, SAMPLE_RATE);
  Tone.setContext(ctx);
  try {
    const probe = await setup();
    const buffer = await ctx.render();
    probe();
    return buffer;
  } finally {
    Tone.setContext(original);
  }
}

async function runCase(c: CaseDef, loader: Loader, slices: SliceBank): Promise<CaseResult> {
  const bpm = PATTERNS[c.pattern].bpm;
  const barSec = (60 / bpm) * 4;
  const bars = c.bars ?? DEFAULT_BARS;
  const skip = c.skip ?? DEFAULT_SKIP;
  const show = c.layer === null;
  const seconds = bars * barSec;
  log(`「${c.name}」開始：${bpm} bpm、${bars} 小節＝${seconds.toFixed(2)} 秒`);
  /** 演出：每小節的段（拍子回呼裡記，晚小節線一格，引擎那一格已經換好段） */
  const walk: string[] = [];
  const started = performance.now();
  const buffer = await renderOffline(seconds, async () => {
    const params = freshRitualParams();
    params.pattern = c.pattern;
    params.forceLayer = c.layer;
    params.show.enabled = show;
    for (const name of MUTE) {
      if (name in params.extras) params.extras[name as keyof typeof params.extras].enabled = false;
      else (params[name as Exclude<MixName, keyof typeof params.extras>] as Toggle).enabled = false;
    }
    const engine = createRitualEngine(params, { loader, slices, now: () => 0, seed: 1 });
    await engine.start();
    // 主音量放在 limiter 之後；量的是 limiter 的輸出，所以設成 1（預設 0.8）
    engine.setVolume(1);
    engine.setHeat(0.9);
    c.energies.forEach((energy, i) => {
      const id = i + 1;
      engine.onPlantStart(TREE_SEEDS[i] ?? id, '押花樹', {
        id,
        gesture: { ...EMPTY_GESTURE, energy },
      });
      engine.onGrowth(
        { kind: 'branch', x: 0.5, y: 0.5, depth: 0, age: 0, progress: 1 },
        '押花樹',
        id,
      );
    });
    if (show) {
      Tone.getTransport().scheduleRepeat(
        () => {
          const root = engine.root === 0 ? '' : `${engine.root}`;
          walk.push(`${engine.retreating ? '收' : ''}${engine.section ?? '-'}${root}`);
        },
        '1m',
        '16n',
      );
    }
    log(`  圖建好了：${c.energies.length} 株、transport ${Tone.getTransport().state}`);
    return () => {
      const t = Tone.getTransport();
      log(
        `  算完：引擎在 層 ${engine.layer}・${engine.pattern}（${engine.bpm} bpm）；` +
          `transport bpm @1s=${t.bpm.getValueAtTime(1).toFixed(1)}、@${(seconds - 1).toFixed(0)}s=` +
          `${t.bpm.getValueAtTime(seconds - 1).toFixed(1)}、走了 ${(t.ticks / t.PPQ / 4).toFixed(2)} 小節`,
      );
      engine.dispose();
    };
  });
  log(
    `  算圖 ${((performance.now() - started) / 1000).toFixed(1)} 秒；音訊 ${buffer.duration.toFixed(2)} 秒、` +
      `${buffer.numberOfChannels} 聲道、${buffer.sampleRate} Hz`,
  );
  const chans = buffer.toArray();
  const [left, right] = Array.isArray(chans) ? chans : [chans, chans];
  if (!left) throw new Error('算出來的 buffer 沒有聲道');
  const r = right ?? left;
  const from = Math.round(skip * barSec * buffer.sampleRate);
  const to = Math.min(left.length, Math.round(bars * barSec * buffer.sampleRate));
  const mono = new Float32Array(Math.max(0, to - from));
  let peak = 0;
  let peakAt = 0;
  for (let i = 0; i < mono.length; i++) {
    const v = ((left[from + i] as number) + (r[from + i] as number)) / 2;
    mono[i] = v;
    if (Math.abs(v) > peak) {
      peak = Math.abs(v);
      peakAt = (from + i) / buffer.sampleRate;
    }
  }
  let fullPeak = 0;
  for (const v of left) fullPeak = Math.max(fullPeak, Math.abs(v));
  log(
    `  量第 ${skip + 1}–${bars} 小節：${mono.length} 個樣本；峰值 ${peak.toFixed(4)}` +
      `（${(20 * Math.log10(peak || 1e-10)).toFixed(1)} dBFS，在 ${peakAt.toFixed(2)} 秒）；` +
      `整段左聲道峰值 ${fullPeak.toFixed(4)}`,
  );
  if (peak === 0) throw new Error('量的那一段全是 0（沒有出聲）');
  const m = measure(mono, buffer.sampleRate);
  if (show) log(`  每小節的段（根音相對 D 的半音）：${walk.join(' ')}`);
  const rows = judge(m, { bandsOnly: show });
  log(
    `  頻段 ${m.bands.map((b) => b.toFixed(2)).join('／')}%、RMS ${m.rmsDb.toFixed(1)}、` +
      `波峰因數 ${m.crestDb.toFixed(1)}；${
        rows
          .filter((x) => !x.pass)
          .map((x) => x.name)
          .join('、') || '全過'
      }`,
  );
  return { name: c.name, measure: m, rows, pass: rows.every((x) => x.pass) };
}

async function main(): Promise<void> {
  if (MUTE.size > 0) log(`除錯：關掉 ${[...MUTE].join('、')}（這不是驗收）`);
  log(
    `線上 context：${Tone.getContext().sampleRate} Hz、${Tone.getContext().state}；Tone ${Tone.version}`,
  );
  const loader = new Loader();
  const slices = new SliceBank();
  for (const role of ['bed', 'ostr'] as const) {
    await loader.loadRole(role);
    log(`素材 ${role}：載了 ${loader.loadedIds(role).length} 個（ready=${loader.ready(role)}）`);
  }
  await slices.load();
  log(`樹聲切片：載了 ${slices.loadedCount}／${SLICE_FILES.length} 個檔`);
  for (const c of CASES) {
    let result: CaseResult;
    try {
      result = await withTimeout(runCase(c, loader, slices), CASE_TIMEOUT_MS, `「${c.name}」`);
    } catch (err) {
      const msg = describeError(err);
      log(`「${c.name}」出錯：${msg}`);
      addError(`「${c.name}」：${msg}`);
      result = { name: c.name, pass: false, error: msg };
    }
    check.cases.push(result);
    log(`「${c.name}」結束：${result.error ? '出錯' : result.pass ? '通過' : '不通過'}`);
    draw();
  }
}

main()
  .catch((err) => {
    const msg = describeError(err);
    log(`出錯：${msg}`);
    addError(msg);
  })
  .finally(() => {
    check.done = true;
    log('完成');
    draw();
  });
