import { expect, test } from 'vitest';
import { defaultPinchParams, type Landmark } from './pinch';
import {
  type Detection,
  type FrameContext,
  GRACE_MS,
  LABEL_SWITCH_FRAMES,
  type Side,
  TwoHands,
} from './twoHands';

const ctx: FrameContext = { aspect: 1, params: defaultPinchParams };

/**
 * 假手：手掌中心大約在相機座標 (cx, 0.6)（鏡像後是 1 − cx）；gap = 拇指尖到食指尖的距離。
 * 手掌大小 0.2，所以捏合比例 = gap / 0.2。
 */
function hand(cx: number, gap: number): Landmark[] {
  const lm: Landmark[] = Array.from({ length: 21 }, () => ({ x: cx, y: 0.6 }));
  lm[0] = { x: cx, y: 0.8 };
  lm[5] = { x: cx, y: 0.6 };
  lm[4] = { x: cx - gap / 2, y: 0.4 };
  lm[8] = { x: cx + gap / 2, y: 0.4 };
  return lm;
}
const OPEN = 0.2; // 比例 1.0，放開
const PINCH = 0.02; // 比例 0.1，捏著

/** 使用者的左手出現在鏡像畫面左邊 → 相機座標右邊 */
const L = (gap = OPEN, cx = 0.75, label: Side | null = 'left'): Detection => ({
  lm: hand(cx, gap),
  label,
});
const R = (gap = OPEN, cx = 0.25, label: Side | null = 'right'): Detection => ({
  lm: hand(cx, gap),
  label,
});

test('分左右手：看標籤', () => {
  const h = new TwoHands();
  h.update([R(), L()], 0, ctx);
  expect(h.left.seen).toBe(true);
  expect(h.right.seen).toBe(true);
  expect(h.left.grabX).toBeCloseTo(0.25);
  expect(h.right.grabX).toBeCloseTo(0.75);
});

test('兩個標籤撞了：鏡像後右邊那隻是右手', () => {
  const h = new TwoHands();
  h.update([L(OPEN, 0.25, 'left'), L(OPEN, 0.75, 'left')], 0, ctx);
  expect(h.left.grabX).toBeCloseTo(0.25);
  expect(h.right.grabX).toBeCloseTo(0.75);
});

test('沒有標籤：看位置', () => {
  const h = new TwoHands();
  h.update([L(OPEN, 0.25, null)], 0, ctx);
  expect(h.right.seen).toBe(true);
  expect(h.left.seen).toBe(false);
});

test('捏要連續兩格才算；放開一格就算', () => {
  const h = new TwoHands();
  h.update([L(PINCH)], 0, ctx);
  expect(h.left.pinched).toBe(false);
  h.update([L(PINCH)], 33, ctx);
  expect(h.left.pinched).toBe(true);
  h.update([L(OPEN)], 66, ctx);
  expect(h.left.pinched).toBe(false);
  // 中間斷一格就重來
  h.update([L(PINCH)], 100, ctx);
  h.update([L(OPEN)], 133, ctx);
  h.update([L(PINCH)], 166, ctx);
  expect(h.left.pinched).toBe(false);
});

test('漏偵測幾格不斷筆：寬限期內維持捏著，超過才放開', () => {
  const h = new TwoHands();
  h.update([L(PINCH)], 0, ctx);
  h.update([L(PINCH)], 33, ctx);
  h.update([], 66, ctx);
  expect(h.left.seen).toBe(true);
  expect(h.left.held).toBe(true);
  expect(h.left.pinched).toBe(true);
  expect(h.left.fingers).toBeNull();
  h.update([], 33 + GRACE_MS, ctx);
  expect(h.left.pinched).toBe(true);
  // 回來時還捏著：同一筆繼續
  h.update([L(PINCH)], 33 + GRACE_MS + 10, ctx);
  expect(h.left.pinched).toBe(true);
  expect(h.left.held).toBe(false);
  // 真的不見了
  h.update([], 500, ctx);
  h.update([], 500 + GRACE_MS + 1, ctx);
  expect(h.left.seen).toBe(false);
  expect(h.left.pinched).toBe(false);
});

test('不見之後位置留著（收筆要用）', () => {
  const h = new TwoHands();
  h.update([L(PINCH)], 0, ctx);
  const x = h.left.grabX;
  h.update([], 1000, ctx);
  expect(h.left.seen).toBe(false);
  expect(h.left.grabX).toBe(x);
});

test('標籤閃一格不換手：已經在追的手靠位置延續', () => {
  const h = new TwoHands();
  h.update([L(PINCH), R()], 0, ctx);
  h.update([L(PINCH), R()], 33, ctx);
  expect(h.left.pinched).toBe(true);
  // 左手被標成右、右手被標成左，但位置沒變
  h.update([L(PINCH, 0.75, 'right'), R(OPEN, 0.25, 'left')], 66, ctx);
  expect(h.left.pinched).toBe(true);
  expect(h.left.held).toBe(false);
  expect(h.left.grabX).toBeCloseTo(0.25);
  expect(h.right.pinched).toBe(false);
  expect(h.right.grabX).toBeCloseTo(0.75);
});

test('只有一隻手、標籤一直說是另一邊：連續夠多格才換', () => {
  const h = new TwoHands();
  h.update([L()], 0, ctx);
  for (let k = 1; k < LABEL_SWITCH_FRAMES; k++) {
    h.update([L(OPEN, 0.75, 'right')], k * 33, ctx);
    expect(h.left.held).toBe(false);
    expect(h.right.seen).toBe(false);
  }
  h.update([L(OPEN, 0.75, 'right')], LABEL_SWITCH_FRAMES * 33, ctx);
  expect(h.right.seen).toBe(true);
  expect(h.left.held).toBe(true);
});

test('換過身分之後不會再跳回去（左手還在寬限期、位置一樣近）', () => {
  const h = new TwoHands();
  h.update([L()], 0, ctx);
  for (let k = 1; k <= LABEL_SWITCH_FRAMES; k++) h.update([L(OPEN, 0.75, 'right')], k * 33, ctx);
  const t = LABEL_SWITCH_FRAMES * 33;
  for (let k = 1; k <= LABEL_SWITCH_FRAMES * 3; k++) {
    h.update([L(OPEN, 0.75, 'right')], t + k * 33, ctx);
    expect(h.right.held).toBe(false);
  }
  expect(h.left.seen).toBe(false);
});

test('換過身分之後不會再跳回去（反方向：右手一直被標成左）', () => {
  const h = new TwoHands();
  h.update([R()], 0, ctx);
  for (let k = 1; k <= LABEL_SWITCH_FRAMES; k++) h.update([R(OPEN, 0.25, 'left')], k * 33, ctx);
  const t = LABEL_SWITCH_FRAMES * 33;
  for (let k = 1; k <= LABEL_SWITCH_FRAMES * 3; k++) {
    h.update([R(OPEN, 0.25, 'left')], t + k * 33, ctx);
    expect(h.left.held).toBe(false);
  }
  expect(h.right.seen).toBe(false);
});

test('兩隻手靠很近、標籤閃一格：還是照位置', () => {
  const h = new TwoHands();
  h.update([L(OPEN, 0.55), R(OPEN, 0.45)], 0, ctx);
  h.update([L(OPEN, 0.55, 'right'), R(OPEN, 0.45, 'left')], 33, ctx);
  expect(h.left.grabX).toBeCloseTo(0.45);
  expect(h.right.grabX).toBeCloseTo(0.55);
});

test('一隻手跳很遠（超過配對距離）：當成新出現的手，照標籤分', () => {
  const h = new TwoHands();
  h.update([L(OPEN, 0.75)], 0, ctx);
  h.update([R(OPEN, 0.1)], 33, ctx);
  expect(h.right.seen).toBe(true);
  expect(h.left.held).toBe(true);
});

test('數字：寬限期裡是 null；重置後全都沒看到', () => {
  const h = new TwoHands();
  h.update([R()], 0, ctx);
  expect(h.right.fingers).not.toBeNull();
  h.update([], 33, ctx);
  expect(h.right.fingers).toBeNull();
  h.reset();
  expect(h.right.seen).toBe(false);
  expect(h.left.seen).toBe(false);
});

test('公開手掌中心與手掌大小（認拍手用）；不見之後大小是 null', () => {
  const h = new TwoHands();
  h.update([R(), L()], 0, ctx);
  expect(h.left.palmX).toBeCloseTo(0.25);
  expect(h.right.palmX).toBeCloseTo(0.75);
  expect(h.left.palmSize).toBeCloseTo(0.2);
  h.update([R()], GRACE_MS + 50, ctx);
  expect(h.left.seen).toBe(false);
  expect(h.left.palmSize).toBe(null);
  expect(h.right.palmSize).toBeCloseTo(0.2);
});
