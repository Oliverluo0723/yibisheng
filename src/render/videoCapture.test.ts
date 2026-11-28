import { expect, test } from 'vitest';
import {
  CAPTURE_FORMATS,
  capturePixelRatio,
  formatElapsed,
  pickFormat,
  type RecorderLike,
  VideoCapture,
} from './videoCapture';

test('挑格式：mp4 優先，沒有就 webm，都沒有是 null', () => {
  expect(pickFormat(() => true)).toEqual(CAPTURE_FORMATS[0]);
  expect(pickFormat((m) => m === 'video/mp4')).toEqual({ mime: 'video/mp4', ext: 'mp4' });
  expect(pickFormat((m) => m.startsWith('video/webm'))?.ext).toBe('webm');
  expect(pickFormat(() => false)).toBeNull();
});

test.each([
  [1440, 900, 2, 1920, 1920], // Retina：長邊壓到 1920
  [1920, 1080, 1, 1920, 1920],
  [900, 1440, 2, 1920, 1920], // 直式
  [1440, 900, 2, 0, 2880], // 原樣
  [1367, 769, 1, 1920, 1366], // 奇數視窗：往下取偶數
  [800, 600, 1, 1920, 800], // 比上限小：不放大
])('錄影的 pixel ratio：%i×%i @%f 上限 %i → 長邊 %i', (w, h, pr, max, long) => {
  const r = capturePixelRatio(w, h, pr, max);
  const cw = Math.floor(w * r);
  const ch = Math.floor(h * r);
  expect(Math.max(cw, ch)).toBeLessThanOrEqual(long);
  expect(Math.max(cw, ch)).toBeGreaterThanOrEqual(long - 64);
  expect(cw % 2).toBe(0);
  expect(ch % 2).toBe(0);
});

test('錄影的 pixel ratio：尺寸不合理時回原本的', () => {
  expect(capturePixelRatio(0, 0, 2, 1920)).toBe(2);
  expect(capturePixelRatio(Number.NaN, 900, 2, 1920)).toBe(2);
  const tiny = capturePixelRatio(1, 1, 1, 1920);
  expect(Number.isFinite(tiny) && tiny > 0).toBe(true);
});

test('時間字串', () => {
  expect(formatElapsed(0)).toBe('0:00');
  expect(formatElapsed(7_400)).toBe('0:07');
  expect(formatElapsed(65_000)).toBe('1:05');
  expect(formatElapsed(3_725_000)).toBe('62:05');
  expect(formatElapsed(-5)).toBe('0:00');
  expect(formatElapsed(Number.NaN)).toBe('0:00');
});

/** 假的 MediaRecorder：stop 時先吐最後一塊再 onstop，跟真的一樣是非同步 */
function fake(chunks: string[]) {
  const made: RecorderLike[] = [];
  const stopped: string[] = [];
  const stream = {
    getTracks: () => [{ stop: () => stopped.push('track') }],
  } as unknown as MediaStream;
  const make = () => {
    const r: RecorderLike = {
      ondataavailable: null,
      onstop: null,
      onerror: null,
      start: () => {},
      stop: () =>
        queueMicrotask(() => {
          for (const c of chunks) r.ondataavailable?.({ data: new Blob([c]) });
          r.onstop?.();
        }),
    };
    made.push(r);
    return r;
  };
  return { made, stopped, stream, make };
}
const MP4 = { mime: 'video/mp4', ext: 'mp4' } as const;

test('錄完回整個檔，型別是選的格式，track 停掉', async () => {
  const f = fake(['abc', 'de']);
  let t = 1000;
  const cap = new VideoCapture(f.make, () => t);
  expect(cap.start(f.stream, MP4, 12e6)).toBe(true);
  expect(cap.recording).toBe(true);
  t = 3500;
  expect(cap.elapsedMs).toBe(2500);
  const blob = await cap.stop();
  expect(blob?.size).toBe(5);
  expect(blob?.type).toBe('video/mp4');
  expect(cap.recording).toBe(false);
  expect(cap.elapsedMs).toBe(0);
  expect(f.stopped).toEqual(['track']);
});

test('已經在錄就不再開', () => {
  const f = fake([]);
  const cap = new VideoCapture(f.make);
  expect(cap.start(f.stream, MP4, 12e6)).toBe(true);
  expect(cap.start(f.stream, MP4, 12e6)).toBe(false);
  expect(f.made.length).toBe(1);
});

test('沒有資料回 null；沒在錄也回 null', async () => {
  const f = fake([]);
  const cap = new VideoCapture(f.make);
  expect(await cap.stop()).toBeNull();
  cap.start(f.stream, MP4, 12e6);
  expect(await cap.stop()).toBeNull();
});

test('錄影自己出錯：不算在錄了，stop 仍拿得到前面的部分', async () => {
  const f = fake([]);
  const cap = new VideoCapture(f.make);
  cap.start(f.stream, MP4, 12e6);
  f.made[0]?.ondataavailable?.({ data: new Blob(['xyz']) });
  f.made[0]?.onerror?.(new Error('boom'));
  expect(cap.recording).toBe(false);
  expect((await cap.stop())?.size).toBe(3);
});

test('一叫 stop 就不算在錄了（不用等收尾完）', async () => {
  const f = fake(['a']);
  const cap = new VideoCapture(f.make);
  cap.start(f.stream, MP4, 12e6);
  const done = cap.stop();
  expect(cap.recording).toBe(false);
  expect(cap.elapsedMs).toBe(0);
  expect(cap.start(f.stream, MP4, 12e6)).toBe(false);
  await done;
  expect(cap.start(f.stream, MP4, 12e6)).toBe(true);
});
