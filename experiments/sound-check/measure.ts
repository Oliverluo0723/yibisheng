// 離線驗收的量表：頻段比例（Welch 法）、RMS、波峰因數。純函式，不 import Tone.js，可以在 node 測。

export type Measure = { bands: [number, number, number, number]; rmsDb: number; crestDb: number };

/** 四個頻段的上緣（Hz）：<150、150–1000、1000–3000、>3000 */
const EDGES = [150, 1000, 3000] as const;
const WINDOW = 4096;
const HOP = 2048;
/** 全靜音時 RMS 給這個，不給 −Infinity */
const SILENT_DB = -200;

/** spec §9 的表；順序：四個頻段、RMS、波峰因數 */
export const TARGETS: { name: string; min: number; max: number }[] = [
  { name: '150 Hz 以下（%）', min: 38, max: 52 },
  { name: '150–1000 Hz（%）', min: 40, max: 56 },
  { name: '1000–3000 Hz（%）', min: 3, max: 9 },
  { name: '3000 Hz 以上（%）', min: 0.1, max: 1 },
  { name: 'RMS（dBFS）', min: -14, max: -9 },
  { name: '波峰因數（dB）', min: 9, max: 14 },
];

export type JudgeRow = {
  name: string;
  value: number;
  min: number;
  max: number;
  pass: boolean;
  /** 只記錄、不判（算通過） */
  recordOnly?: boolean;
};

/** 頻段在前四列 */
const BAND_ROWS = 4;

/**
 * 照 TARGETS 判定。bandsOnly＝只判四個頻段，RMS 與波峰因數只記錄
 * （演出開著的那一種情況：音量本來就會起伏，ritual-show 設計 §5）
 */
export function judge(m: Measure, opts: { bandsOnly?: boolean } = {}): JudgeRow[] {
  const values = [...m.bands, m.rmsDb, m.crestDb];
  return TARGETS.map((t, i) => {
    const value = values[i] as number;
    if (opts.bandsOnly && i >= BAND_ROWS) return { ...t, value, pass: true, recordOnly: true };
    return { ...t, value, pass: Number.isFinite(value) && value >= t.min && value <= t.max };
  });
}

/**
 * mono＝單聲道取樣；回傳四個頻段佔的能量百分比（加起來 100）、RMS 與波峰因數（dB）。
 * 頻段：Hann 窗 4096、hop 2048 的功率譜平均（Welch 法）；RMS 與峰值從時域算。
 */
export function measure(mono: Float32Array, sampleRate: number): Measure {
  let sumSq = 0;
  let peak = 0;
  for (const x of mono) {
    sumSq += x * x;
    const a = Math.abs(x);
    if (a > peak) peak = a;
  }
  const meanSq = mono.length > 0 ? sumSq / mono.length : 0;
  const rmsDb = meanSq > 0 ? 10 * Math.log10(meanSq) : SILENT_DB;
  const crestDb = meanSq > 0 && peak > 0 ? 20 * Math.log10(peak) - rmsDb : 0;

  const energy = [0, 0, 0, 0];
  const bandOf = binBands(sampleRate);
  const hann = Float64Array.from(
    { length: WINDOW },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW),
  );
  const re = new Float64Array(WINDOW);
  const im = new Float64Array(WINDOW);
  // 比一個視窗短：補零量一次
  const last = Math.max(0, mono.length - WINDOW);
  for (let start = 0; start <= last; start += HOP) {
    for (let i = 0; i < WINDOW; i++) {
      re[i] = (mono[start + i] ?? 0) * (hann[i] as number);
      im[i] = 0;
    }
    fft(re, im);
    // 只取 0..N/2（實數訊號的另一半是鏡像）；直流不算
    for (let k = 1; k <= WINDOW / 2; k++) {
      const p = (re[k] as number) ** 2 + (im[k] as number) ** 2;
      const b = bandOf[k] as number;
      energy[b] = (energy[b] as number) + p;
    }
  }
  const total = energy.reduce((a, b) => a + b, 0);
  const bands = energy.map((e) => (total > 0 ? (100 * e) / total : 0)) as Measure['bands'];
  return { bands, rmsDb, crestDb };
}

/** 每個 bin 落在第幾個頻段 */
function binBands(sampleRate: number): Uint8Array {
  const out = new Uint8Array(WINDOW / 2 + 1);
  for (let k = 0; k < out.length; k++) {
    const hz = (k * sampleRate) / WINDOW;
    let b = 0;
    while (b < EDGES.length && hz >= (EDGES[b] as number)) b++;
    out[k] = b;
  }
  return out;
}

/** 原地 radix-2 FFT（長度要是 2 的次方） */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const xr = (re[b] as number) * cr - (im[b] as number) * ci;
        const xi = (re[b] as number) * ci + (im[b] as number) * cr;
        re[b] = (re[a] as number) - xr;
        im[b] = (im[a] as number) - xi;
        re[a] = (re[a] as number) + xr;
        im[a] = (im[a] as number) + xi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}
