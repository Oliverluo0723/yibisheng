// 人聲的處理（從試聽頁 experiments/proto-groove/z-rec.ts 搬來，兩邊只有這一份）：
// 去頭尾靜音、正規化、量音高（YIN）、切起音。不碰 Tone.js、不碰 DOM：只吃 Float32Array 與取樣率，
// 所以可以單元測試；試聽頁和 ritual 引擎的人聲（樹聲「人」、人聲點綴）都用它。

export type Pitch = { midi: number; off: number; dur: number };
export type Chop = { off: number; dur: number };

/** 一格分析完的結果：data 是處理過的單聲道（第 1、2 格量音高、第 4、5 格切片） */
export type VoiceAnalysis = {
  data: Float32Array;
  sr: number;
  /** 第 1、2 格：最穩的 ≥0.3 秒那段的音高；量不到（或其他格）是 null */
  pitch: Pitch | null;
  /** 第 4、5 格：起音切出來的 0.05–0.2 秒片段；其他格是空的 */
  chops: Chop[];
};

/** 錄音區的格數：1 長音哼、2 喉音、3 氣聲、4 嘴巴的聲音、5 音節 */
export const VOICE_SLOTS = 5;

/** 各聲道平均成單聲道（順序照聲道加，跟試聽頁原本的 toMono 一樣） */
export function mixDown(channels: readonly Float32Array[]): Float32Array {
  const n = channels.length;
  const out = new Float32Array(channels[0]?.length ?? 0);
  for (const d of channels) {
    for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) + (d[i] as number) / n;
  }
  return out;
}

/** 超過 maxSec 秒只取前面那段（拖進來的檔、CC0 素材最多取 10 秒） */
export function capSeconds(x: Float32Array, sr: number, maxSec: number): Float32Array {
  return x.length / sr > maxSec ? x.slice(0, Math.round(maxSec * sr)) : x;
}

/** 10 ms 一格的 RMS（dB） */
export function frameDb(x: Float32Array, sr: number): { hop: number; db: number[] } {
  const hop = Math.round(sr * 0.01);
  const db: number[] = [];
  for (let i = 0; i + hop <= x.length; i += hop) {
    let s = 0;
    for (let j = i; j < i + hop; j++) s += (x[j] as number) ** 2;
    db.push(10 * Math.log10(s / hop + 1e-12));
  }
  return { hop, db };
}

/** 去頭尾靜音（比最大格低 40 dB 或 −50 dBFS 以下算靜音）、峰值正規化到 −3 dB；太短回 null */
export function cleanUp(x: Float32Array, sr: number): Float32Array | null {
  const { hop, db } = frameDb(x, sr);
  const top = Math.max(...db);
  const th = Math.max(-50, top - 40);
  const first = db.findIndex((d) => d > th);
  let last = -1;
  for (let i = db.length - 1; i >= 0; i--)
    if ((db[i] as number) > th) {
      last = i;
      break;
    }
  if (first < 0 || last < first) return null;
  const pad = hop;
  const a = Math.max(0, first * hop - pad);
  const b = Math.min(x.length, (last + 1) * hop + pad);
  if (b - a < sr * 0.05) return null;
  const y = x.slice(a, b);
  let pk = 0;
  for (const v of y) pk = Math.max(pk, Math.abs(v));
  if (pk < 1e-4) return null;
  const g = 10 ** (-3 / 20) / pk;
  for (let i = 0; i < y.length; i++) y[i] = (y[i] as number) * g;
  // 頭尾 5 ms 淡入淡出，免得切口爆音
  const f = Math.min(Math.round(sr * 0.005), Math.floor(y.length / 2));
  for (let i = 0; i < f; i++) {
    y[i] = (y[i] as number) * (i / f);
    y[y.length - 1 - i] = (y[y.length - 1 - i] as number) * (i / f);
  }
  return y;
}

/**
 * YIN：降到約 16 kHz、窗 512、每 20 ms 一格、找 70–500 Hz。
 * 再找連續有音高、每格離中位數 < 0.5 半音、長度 ≥ 0.3 秒的最長一段。
 */
export function findPitch(x: Float32Array, sr: number): Pitch | null {
  const dec = Math.max(1, Math.round(sr / 16000));
  const fs = sr / dec;
  const n = Math.floor(x.length / dec);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < dec; j++) s += x[i * dec + j] as number;
    y[i] = s / dec;
  }
  const W = 512;
  const tmin = Math.floor(fs / 500);
  const tmax = Math.ceil(fs / 70);
  const hop = Math.round(fs * 0.02);
  const midis: number[] = [];
  const d = new Float32Array(tmax + 2);
  for (let i0 = 0; i0 + W + tmax + 1 < n; i0 += hop) {
    let e = 0;
    for (let j = i0; j < i0 + W; j++) e += (y[j] as number) ** 2;
    if (e / W < 1e-5) {
      midis.push(Number.NaN);
      continue;
    }
    for (let tau = 1; tau <= tmax + 1; tau++) {
      let s = 0;
      for (let j = i0; j < i0 + W; j++) {
        const v = (y[j] as number) - (y[j + tau] as number);
        s += v * v;
      }
      d[tau] = s;
    }
    let run = 0;
    let found = Number.NaN;
    const cm = new Float32Array(tmax + 2);
    cm[0] = 1;
    for (let tau = 1; tau <= tmax + 1; tau++) {
      run += d[tau] as number;
      cm[tau] = run > 0 ? ((d[tau] as number) * tau) / run : 1;
    }
    for (let tau = tmin; tau <= tmax; tau++) {
      if ((cm[tau] as number) < 0.15 && (cm[tau] as number) <= (cm[tau + 1] as number)) {
        const a = cm[tau - 1] as number;
        const b = cm[tau] as number;
        const c = cm[tau + 1] as number;
        const den = a - 2 * b + c;
        const off = den ? (0.5 * (a - c)) / den : 0;
        found = 69 + 12 * Math.log2(fs / (tau + off) / 440);
        break;
      }
    }
    midis.push(found);
  }
  const minLen = Math.ceil(0.3 / 0.02);
  let best: { s: number; len: number; med: number } | null = null;
  for (let s = 0; s < midis.length; s++) {
    if (!Number.isFinite(midis[s] as number)) continue;
    let e = s;
    const seg: number[] = [];
    while (e < midis.length && Number.isFinite(midis[e] as number)) {
      seg.push(midis[e] as number);
      const sorted = [...seg].sort((p, q) => p - q);
      const med = sorted[Math.floor(sorted.length / 2)] as number;
      if (seg.some((m) => Math.abs(m - med) > 0.5)) {
        seg.pop();
        break;
      }
      e++;
    }
    if (seg.length >= minLen && (!best || seg.length > best.len)) {
      const sorted = [...seg].sort((p, q) => p - q);
      best = { s, len: seg.length, med: sorted[Math.floor(sorted.length / 2)] as number };
    }
  }
  if (!best) return null;
  return { midi: best.med, off: (best.s * hop) / fs, dur: (best.len * hop + W) / fs };
}

/** 起音偵測：10 ms 一格，比前一格高 6 dB 且離最大格 35 dB 以內算起音；片段 0.05–0.2 秒 */
export function findChops(x: Float32Array, sr: number): Chop[] {
  const { hop, db } = frameDb(x, sr);
  const top = Math.max(...db);
  const out: Chop[] = [];
  let lastOn = -100;
  for (let i = 1; i < db.length; i++) {
    const v = db[i] as number;
    if (v > top - 35 && v - (db[i - 1] as number) > 6 && i - lastOn >= 6) {
      // 往後找到掉 25 dB 或下一個起音為止
      let peak = v;
      let e = i + 1;
      while (e < db.length && e - i < 20) {
        const w = db[e] as number;
        peak = Math.max(peak, w);
        if (w < peak - 25) break;
        if (w - (db[e - 1] as number) > 6 && e - i >= 5) break;
        e++;
      }
      const dur = Math.min(0.2, Math.max(0.05, ((e - i) * hop) / sr));
      out.push({ off: Math.max(0, (i * hop) / sr - 0.005), dur });
      lastOn = i;
    }
  }
  // 一個起音都找不到：整段當一片
  if (out.length === 0) out.push({ off: 0, dur: Math.min(0.2, x.length / sr) });
  return out;
}

/** 一格的分析：第 1、2 格（i 0、1）量音高，第 4、5 格（i 3、4）切起音；data 原樣帶著 */
export function analyseSlot(i: number, data: Float32Array, sr: number): VoiceAnalysis {
  return {
    data,
    sr,
    pitch: i <= 1 ? findPitch(data, sr) : null,
    chops: i >= 3 ? findChops(data, sr) : [],
  };
}
