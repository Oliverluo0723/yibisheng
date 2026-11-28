import { expect, test } from 'vitest';
import {
  analyseSlot,
  capSeconds,
  cleanUp,
  findChops,
  findPitch,
  frameDb,
  mixDown,
} from './analyse';

const SR = 48000;
const mtoHz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** sec 秒的正弦（振幅 amp） */
const sine = (hz: number, sec: number, sr = SR, amp = 0.5) =>
  Float32Array.from(
    { length: Math.round(sec * sr) },
    (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / sr),
  );

/** 把幾段接起來 */
const cat = (...xs: Float32Array[]) => {
  const out = new Float32Array(xs.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of xs) {
    out.set(x, o);
    o += x.length;
  }
  return out;
};
const silence = (sec: number, sr = SR) => new Float32Array(Math.round(sec * sr));

/** 固定種子的白噪音 */
const noise = (sec: number, sr = SR, amp = 0.5) => {
  let s = 12345;
  return Float32Array.from({ length: Math.round(sec * sr) }, () => {
    s = (s * 1103515245 + 12345) >>> 0;
    return amp * ((s / 2 ** 32) * 2 - 1);
  });
};

/** n 下 15 ms 的短促聲（2 kHz 正弦、指數衰減），每下隔 gap 秒，前後各留 0.2 秒靜音 */
const clicks = (n: number, gap: number, sr = SR) => {
  const one = Float32Array.from(
    { length: Math.round(0.015 * sr) },
    (_, i) => 0.8 * Math.exp(-i / (0.004 * sr)) * Math.sin((2 * Math.PI * 2000 * i) / sr),
  );
  const parts: Float32Array[] = [silence(0.2, sr)];
  for (let k = 0; k < n; k++) parts.push(one, silence(gap - 0.015, sr));
  parts.push(silence(0.2, sr));
  return cat(...parts);
};

test('frameDb：10 ms 一格；振幅 0.5 的正弦約 −9 dB', () => {
  const { hop, db } = frameDb(sine(1000, 0.1), SR);
  expect(hop).toBe(480);
  expect(db).toHaveLength(10);
  for (const d of db) expect(d).toBeCloseTo(10 * Math.log10(0.125), 1);
});

test('mixDown：各聲道平均', () => {
  const m = mixDown([Float32Array.from([1, 0, 0.5]), Float32Array.from([0, 1, 0.5])]);
  expect([...m]).toEqual([0.5, 0.5, 0.5]);
  expect([...mixDown([Float32Array.from([0.25, -1])])]).toEqual([0.25, -1]);
});

test('capSeconds：超過才截', () => {
  expect(capSeconds(silence(12), SR, 10)).toHaveLength(10 * SR);
  const short = silence(3);
  expect(capSeconds(short, SR, 10)).toBe(short);
});

test('cleanUp：去頭尾靜音、峰值 −3 dB', () => {
  const y = cleanUp(cat(silence(0.5), sine(220, 0.5), silence(0.5)), SR);
  expect(y).not.toBeNull();
  const len = (y as Float32Array).length / SR;
  expect(len).toBeGreaterThan(0.5);
  expect(len).toBeLessThan(0.55);
  let pk = 0;
  for (const v of y as Float32Array) pk = Math.max(pk, Math.abs(v));
  expect(pk).toBeCloseTo(10 ** (-3 / 20), 3);
  // 頭尾淡入淡出：第一個與最後一個樣本是 0
  expect((y as Float32Array)[0]).toBe(0);
});

test('cleanUp：全靜音或太短回 null', () => {
  expect(cleanUp(silence(1), SR)).toBeNull();
  expect(cleanUp(cat(silence(0.5), sine(220, 0.02), silence(0.5)), SR)).toBeNull();
  expect(cleanUp(new Float32Array(10), SR)).toBeNull();
});

test('findPitch：穩定的正弦量得到 MIDI（±0.3）', () => {
  for (const [midi, sr] of [
    [57, 48000],
    [45, 44100],
    [62, 48000],
  ] as const) {
    const p = findPitch(sine(mtoHz(midi), 1.5, sr), sr);
    expect(p).not.toBeNull();
    expect(Math.abs((p?.midi as number) - midi)).toBeLessThan(0.3);
    expect(p?.dur as number).toBeGreaterThan(1);
  }
});

test('findPitch：最穩的那段的起點與長度', () => {
  const p = findPitch(cat(noise(0.5), sine(mtoHz(50), 1)), SR);
  expect(p).not.toBeNull();
  expect(Math.abs((p?.midi as number) - 50)).toBeLessThan(0.3);
  expect(p?.off as number).toBeGreaterThan(0.4);
  expect(p?.off as number).toBeLessThan(0.6);
});

test('findPitch：靜音、噪音、太短回 null', () => {
  expect(findPitch(silence(1), SR)).toBeNull();
  expect(findPitch(noise(1), SR)).toBeNull();
  expect(findPitch(sine(220, 0.2), SR)).toBeNull();
});

test('findChops：分開的短促聲各一片', () => {
  const chops = findChops(clicks(5, 0.3), SR);
  expect(chops).toHaveLength(5);
  chops.forEach((c, k) => {
    expect(Math.abs(c.off - (0.2 + 0.3 * k))).toBeLessThan(0.02);
    expect(c.dur).toBeGreaterThanOrEqual(0.05);
    expect(c.dur).toBeLessThanOrEqual(0.2);
  });
  expect(findChops(clicks(8, 0.25), SR)).toHaveLength(8);
});

test('findChops：找不到起音就整段當一片', () => {
  expect(findChops(sine(220, 1), SR)).toEqual([{ off: 0, dur: 0.2 }]);
  expect(findChops(sine(220, 0.1), SR)).toEqual([{ off: 0, dur: 0.1 }]);
});

test('analyseSlot：第 1、2 格量音高、第 4、5 格切片、第 3 格都不做', () => {
  const tone = sine(mtoHz(57), 1);
  const a0 = analyseSlot(0, tone, SR);
  expect(a0.data).toBe(tone);
  expect(a0.sr).toBe(SR);
  expect(Math.abs((a0.pitch?.midi as number) - 57)).toBeLessThan(0.3);
  expect(a0.chops).toEqual([]);
  expect(analyseSlot(1, tone, SR).pitch).not.toBeNull();
  expect(analyseSlot(2, tone, SR)).toMatchObject({ pitch: null, chops: [] });
  const c = clicks(4, 0.3);
  expect(analyseSlot(3, c, SR).chops).toHaveLength(4);
  expect(analyseSlot(4, c, SR)).toMatchObject({ pitch: null });
});
