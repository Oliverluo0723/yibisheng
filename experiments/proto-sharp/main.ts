// 拋棄式試聽頁：「尖」的版本和現在的「暗」對照。試聽完會刪。
import * as Tone from 'tone';
import { createRitualEngine, freshRitualParams, type RitualEngine } from '../../src/sound/ritual';
import { EMPTY_GESTURE } from '../../src/strokes/gesture';
import { type Measure, measure } from '../sound-check/measure';
import { defaultOpts, KEY_D, MIX, type Opts, renderOffline, Sharp } from './synth';

declare global {
  interface Window {
    __proto?: {
      opts: Opts;
      mix: typeof MIX;
      readonly step: number;
      readonly playing: string | null;
      /** 離線算 8 小節量頻段（可以蓋掉幾個開關） */
      measure: (over?: Partial<Opts>) => Promise<Measure>;
    };
  }
}

const opts = defaultOpts();
let volume = 0.8;
let playing: 'new' | 'old' | 'both' | null = null;

// ---------- 新的 ----------
let ctx: AudioContext | null = null;
let synth: Sharp | null = null;
let timer = 0;
let nextStep = 0;
let nextTime = 0;

function startNew(): void {
  ctx = new AudioContext();
  synth = new Sharp(ctx, opts);
  synth.setVolume(volume);
  nextStep = 0;
  nextTime = ctx.currentTime + 0.08;
  timer = window.setInterval(() => {
    if (!ctx || !synth) return;
    // 往前排 0.15 秒
    while (nextTime < ctx.currentTime + 0.15) {
      synth.step(nextStep, nextTime);
      nextTime += 60 / opts.bpm / 4;
      nextStep++;
    }
  }, 25);
}

function stopNew(): void {
  window.clearInterval(timer);
  void ctx?.close();
  ctx = null;
  synth = null;
}

// ---------- 現在的「暗」：真的引擎，鎖在層 3、滾 ----------
let ritual: RitualEngine | null = null;
let heatTimer = 0;

/** withDrums＝false：它自己的低頻重擊和反拍關掉（「兩個一起」時換成新的） */
async function startOld(withDrums = true): Promise<void> {
  const params = freshRitualParams();
  params.pattern = 'roll';
  params.forceLayer = 3;
  if (!withDrums) {
    for (const k of ['body', 'sub', 'harm', 'backbeat'] as const) params[k].enabled = false;
  }
  const engine = createRitualEngine(params, { seed: 1 });
  ritual = engine;
  await engine.start();
  // 等的時候已經按了停或別的：這一個不要了
  if (ritual !== engine) {
    engine.dispose();
    return;
  }
  engine.setVolume(volume);
  engine.setHeat(0.9);
  heatTimer = window.setInterval(() => engine.setHeat(0.9), 500);
  [0.05, 0.2].forEach((energy, i) => {
    const id = i + 1;
    engine.onPlantStart([7, 23][i] ?? id, '押花樹', {
      id,
      gesture: { ...EMPTY_GESTURE, energy },
    });
    engine.onGrowth(
      { kind: 'branch', x: 0.5, y: 0.5, depth: 0, age: 0, progress: 1 },
      '押花樹',
      id,
    );
  });
}

// ---------- 兩個一起：「暗」的低鳴、樹聲、喉音那些留著，鼓換成新的，對齊同一個拍子（100 bpm、D） ----------
let bothEvent: number | null = null;

async function startBoth(): Promise<void> {
  await startOld(false);
  const engine = ritual;
  if (!engine || playing !== 'both') return;
  // 新的聲音建在 Tone 的那個 AudioContext 上，才能跟它的拍子對齊
  const raw = Tone.getContext().rawContext as unknown as BaseAudioContext;
  // 開關照面板的，速度跟引擎走
  const both: Opts = Object.create(opts);
  Object.defineProperty(both, 'bpm', { get: () => engine.bpm });
  const s = new Sharp(raw, both, KEY_D);
  synth = s;
  s.setVolume(volume * 0.8);
  engine.setVolume(volume * 0.8);
  const transport = Tone.getTransport();
  bothEvent = transport.scheduleRepeat((time) => {
    nextStep = Math.round(transport.getTicksAtTime(time) / (transport.PPQ / 4));
    s.step(nextStep, time);
  }, '16n');
}

function stopBoth(): void {
  if (bothEvent !== null) Tone.getTransport().clear(bothEvent);
  bothEvent = null;
  synth?.setVolume(0);
  synth = null;
  stopOld();
}

function stopOld(): void {
  window.clearInterval(heatTimer);
  ritual?.dispose();
  ritual = null;
}

// ---------- 介面 ----------
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const statusEl = $('#status');

function stopAll(): void {
  if (playing === 'new') stopNew();
  if (playing === 'old') stopOld();
  if (playing === 'both') stopBoth();
  playing = null;
}

function show(): void {
  $('#play-new').classList.toggle('on', playing === 'new');
  $('#play-old').classList.toggle('on', playing === 'old');
  $('#play-both').classList.toggle('on', playing === 'both');
  statusEl.textContent =
    playing === 'new'
      ? '正在播：新的'
      : playing === 'old'
        ? '正在播：現在的「暗」（層 3、滾、兩株）。下面的開關只管「新的」'
        : playing === 'both'
          ? '正在播：兩個一起。「暗」的低鳴、樹聲、喉音留著，鼓換成新的（100 bpm，速度的選項這時沒用）'
          : '停著';
}

$('#play-new').addEventListener('click', () => {
  stopAll();
  startNew();
  playing = 'new';
  show();
});
$('#play-old').addEventListener('click', () => {
  stopAll();
  playing = 'old';
  show();
  startOld().catch((err) => {
    statusEl.textContent = `現在的「暗」起不來：${err instanceof Error ? err.message : err}`;
  });
});
$('#play-both').addEventListener('click', () => {
  stopAll();
  playing = 'both';
  show();
  startBoth().catch((err) => {
    statusEl.textContent = `兩個一起起不來：${err instanceof Error ? err.message : err}`;
  });
});
$('#stop').addEventListener('click', () => {
  stopAll();
  show();
});
$('#drop').addEventListener('click', () => {
  if (playing === 'new' || playing === 'both') synth?.drop(nextStep, 2);
});

for (const el of document.querySelectorAll<HTMLInputElement>('input[data-opt]')) {
  const key = el.dataset.opt as keyof Opts;
  el.checked = opts[key] as boolean;
  el.addEventListener('change', () => {
    (opts[key] as boolean) = el.checked;
  });
}
for (const el of document.querySelectorAll<HTMLInputElement>('input[name="bpm"]')) {
  el.checked = Number(el.value) === opts.bpm;
  el.addEventListener('change', () => {
    if (el.checked) opts.bpm = Number(el.value);
  });
}
for (const el of document.querySelectorAll<HTMLInputElement>('input[name="tuned"]')) {
  el.checked = Number(el.value) === opts.tuned;
  el.addEventListener('change', () => {
    if (el.checked) opts.tuned = Number(el.value);
  });
}
$<HTMLInputElement>('#volume').addEventListener('input', (e) => {
  volume = Number((e.target as HTMLInputElement).value);
  const k = playing === 'both' ? 0.8 : 1;
  synth?.setVolume(volume * k);
  ritual?.setVolume(volume * k);
});

// ---------- 量 ----------
async function runMeasure(over: Partial<Opts> = {}): Promise<Measure> {
  const mono = await renderOffline({ ...opts, ...over }, 8);
  return measure(mono, 44100);
}
window.__proto = {
  opts,
  mix: MIX,
  measure: runMeasure,
  // 除錯：排到第幾格、哪個在播
  get step() {
    return nextStep;
  },
  get playing() {
    return playing;
  },
};

$('#measure').addEventListener('click', async () => {
  const out = $('#measured');
  out.textContent = '計算中…';
  const m = await runMeasure();
  const [a, b, c, d] = m.bands.map((x) => x.toFixed(1));
  out.textContent = `${a}%／${b}%／${c}%／${d}%，RMS ${m.rmsDb.toFixed(1)} dBFS，波峰因數 ${m.crestDb.toFixed(1)} dB`;
});

show();
