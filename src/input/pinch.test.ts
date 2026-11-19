import { expect, test } from 'vitest';
import {
  autoReach,
  cursorFrom,
  defaultPinchParams,
  grabPoint,
  isThumbOut,
  type Landmark,
  nextPinched,
  palmCenter,
  pinchRatio,
} from './pinch';

/** 做一隻假手：手腕在 (0.5, 0.8)，食指根在 (0.5, 0.6)，拇指尖與食指尖相距 gap */
function hand(gap: number, cx = 0.5, cy = 0.4, palm = 0.2): Landmark[] {
  const lm: Landmark[] = Array.from({ length: 21 }, () => ({ x: cx, y: cy }));
  lm[0] = { x: cx, y: cy + palm * 2 };
  lm[5] = { x: cx, y: cy + palm };
  lm[4] = { x: cx - gap / 2, y: cy };
  lm[8] = { x: cx + gap / 2, y: cy };
  return lm;
}

test('pinch ratio is independent of hand size', () => {
  const near = pinchRatio(hand(0.1, 0.5, 0.4, 0.2));
  const far = pinchRatio(hand(0.05, 0.5, 0.4, 0.1));
  expect(near).toBeCloseTo(0.5);
  expect(far).toBeCloseTo(0.5);
  expect(pinchRatio([])).toBeNull();
});

test('pinch has hysteresis between down and up', () => {
  const p = defaultPinchParams;
  expect(nextPinched(false, 0.35, p)).toBe(false); // 不夠緊，不算捏
  expect(nextPinched(false, 0.2, p)).toBe(true);
  expect(nextPinched(true, 0.35, p)).toBe(true); // 已經捏著，稍微鬆一點還算
  expect(nextPinched(true, 0.5, p)).toBe(false);
  expect(nextPinched(true, null, p)).toBe(false); // 手不見了就放開
});

test('pinch ratio uses equal units on both axes (aspect)', () => {
  // 4:3 的相機：同一隻手直放和橫放（轉 90°），換成像素後一樣大
  const aspect = 4 / 3;
  const upright = hand(0.1, 0.5, 0.4, 0.2); // 手掌直的、兩指橫向分開
  const sideways: Landmark[] = upright.map((q) => ({
    x: 0.5 + (q.y - 0.5) / aspect,
    y: 0.5 - (q.x - 0.5) * aspect,
  }));
  expect(pinchRatio(sideways, aspect)).toBeCloseTo(pinchRatio(upright, aspect) as number);
  // 不帶 aspect 就會差（這正是要修的）
  expect(pinchRatio(sideways)).not.toBeCloseTo(pinchRatio(upright) as number);
});

test('cursor: horizontal span xFrom..xFrom+xSpan and vertical central reach map to the screen', () => {
  const p = { ...defaultPinchParams, reach: 0.5, xFrom: 0.1, xSpan: 0.5 };
  // 鏡像後 x = 0.6（相機的 0.4）→ 螢幕最右
  const right = cursorFrom(hand(0, 0.4, 0.25), 1000, 500, p);
  expect(right?.x).toBeCloseTo(1000);
  expect(right?.y).toBeCloseTo(0);
  // 鏡像後 x = 0.35 → 正中間
  const mid = cursorFrom(hand(0, 0.65, 0.5), 1000, 500, p);
  expect(mid?.x).toBeCloseTo(500);
  expect(mid?.y).toBeCloseTo(250);
  // 超出範圍截在邊上
  const out = cursorFrom(hand(0, 0.1, 0.9), 1000, 500, p);
  expect(out?.x).toBeCloseTo(1000);
  expect(out?.y).toBeCloseTo(500);
  const left = cursorFrom(hand(0, 0.95, 0.5), 1000, 500, p);
  expect(left?.x).toBeCloseTo(0);
});

test('grab point is the mirrored midpoint of thumb and index tips', () => {
  const g = grabPoint(hand(0.1, 0.3, 0.4));
  expect(g?.x).toBeCloseTo(0.7);
  expect(g?.y).toBeCloseTo(0.4);
  expect(grabPoint([])).toBeNull();
});

test('thumb out: thumb tip far from the index knuckle; tucked thumb is not', () => {
  const p = defaultPinchParams;
  const lm = hand(0.1);
  // 食指根 (0.5, 0.6)、手掌 0.2；拇指尖放遠一點 / 貼著食指根
  lm[4] = { x: 0.3, y: 0.6 };
  expect(isThumbOut(lm, p)).toBe(true);
  lm[4] = { x: 0.47, y: 0.62 };
  expect(isThumbOut(lm, p)).toBe(false);
  expect(isThumbOut([], p)).toBe(false);
});

test('palm center is mirrored', () => {
  const lm = hand(0.1);
  const c = palmCenter(lm);
  expect(c?.x).toBeCloseTo(0.5);
  expect(c?.y).toBeCloseTo((0.8 + 0.6 + 0.4 * 3) / 5);
  lm[17] = { x: 0.9, y: 0.4 };
  expect(palmCenter(lm)?.x).toBeCloseTo(1 - (0.5 * 4 + 0.9) / 5);
});

test('直向範圍自動算：4:3 相機配 16:9 螢幕、橫向 60% → 約 45%，橫直手感一樣', () => {
  const r = autoReach(0.6, 4 / 3, 1600, 900);
  expect(r).toBeCloseTo(0.45);
  // 橫向增益 = 螢幕寬 ÷ (xSpan × 相機寬)；直向增益 = 螢幕高 ÷ (reach × 相機高)（相機 640×480）
  const gx = 1600 / (0.6 * 640);
  const gy = 900 / (r * 480);
  expect(gy).toBeCloseTo(gx);
  // 倍率、上下限
  expect(autoReach(0.6, 4 / 3, 1600, 900, 1.5)).toBeCloseTo(0.675);
  expect(autoReach(0.6, 4 / 3, 1600, 900, 0.5)).toBeCloseTo(0.45);
  expect(autoReach(0.6, 4 / 3, 900, 1600)).toBeCloseTo(0.9);
  expect(autoReach(0.6, 4 / 3, 0, 0)).toBeCloseTo(defaultPinchParams.reach);
});
