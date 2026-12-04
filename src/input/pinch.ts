/**
 * 手勢判斷（純計算）：從 MediaPipe 的 21 個手部關節點算出「捏著沒」和「筆在哪」。
 * 關節點座標是相機畫面的 0..1 比例；0 手腕、4 拇指尖、5 食指根、8 食指尖。
 *
 * 注意：x 是除以畫面寬、y 是除以畫面高。相機是 4:3 時兩個方向的 1 不一樣長，
 * 所以算距離前要把 x 乘上 aspect（= 畫面寬 ÷ 高），橫放、直放的手才量得一樣。
 */
export type Landmark = { x: number; y: number; z?: number };

export const WRIST = 0;
export const THUMB_TIP = 4;
export const INDEX_MCP = 5;
export const INDEX_TIP = 8;

export type PinchParams = {
  /** 捏合比例低於這個值算「捏下去」 */
  down: number;
  /** 高於這個值才算「放開」（比 down 大，避免在邊界抖來抖去） */
  up: number;
  /** 直向：相機畫面中間多大範圍對應到整個螢幕高（0.75 = 手不用伸到鏡頭邊緣） */
  reach: number;
  /** 橫向（左手畫畫用）：鏡像後從畫面寬的哪裡開始，對應到螢幕最左 */
  xFrom: number;
  /** 橫向：多寬的範圍對應到整個螢幕寬（0.6 = 左手不用伸進右手那一側） */
  xSpan: number;
  /** 拇指尖離食指根多遠（÷ 手掌大小）算拇指張開 */
  thumbOut: number;
  /** 手指第二指節（PIP）的夾角大於這個（度）算伸直（有 3D 關節點時用） */
  straightDeg: number;
};

export const defaultPinchParams: PinchParams = {
  down: 0.28,
  up: 0.42,
  reach: 0.75,
  xFrom: 0.05,
  xSpan: 0.6,
  thumbOut: 0.65,
  straightDeg: 140,
};

/** 兩點距離；aspect = 相機畫面寬 ÷ 高，把 x 換成跟 y 同一個單位 */
export const dist = (a: Landmark, b: Landmark, aspect = 1) =>
  Math.hypot((a.x - b.x) * aspect, a.y - b.y);

/** 手掌大小 = 手腕到食指根的距離；關節點不夠或太小回 null */
export function palmSize(lm: Landmark[], aspect = 1): number | null {
  const w = lm[WRIST];
  const m = lm[INDEX_MCP];
  if (!w || !m) return null;
  const palm = dist(w, m, aspect);
  return palm > 1e-6 ? palm : null;
}

/**
 * 捏合比例 = 拇指尖到食指尖的距離 ÷ 手掌大小。
 * 除以手掌大小，手離鏡頭遠近就不影響判斷。
 */
export function pinchRatio(lm: Landmark[], aspect = 1): number | null {
  const t = lm[THUMB_TIP];
  const i = lm[INDEX_TIP];
  const palm = palmSize(lm, aspect);
  if (!t || !i || palm === null) return null;
  return dist(t, i, aspect) / palm;
}

/**
 * 拇指張開：拇指尖離食指根夠遠。
 * 不用「離食指尖多遠」：四指伸直時食指尖本來就離拇指很遠，拇指收著也會被當成張開。
 */
export function isThumbOut(lm: Landmark[], p: PinchParams, aspect = 1): boolean {
  const t = lm[THUMB_TIP];
  const m = lm[INDEX_MCP];
  const palm = palmSize(lm, aspect);
  if (!t || !m || palm === null) return false;
  return dist(t, m, aspect) / palm > p.thumbOut;
}

/** 帶遲滯的捏合狀態：捏下去要夠緊、放開要夠開，中間維持原狀 */
export function nextPinched(prev: boolean, ratio: number | null, p: PinchParams): boolean {
  if (ratio === null) return false;
  if (prev) return ratio < p.up;
  return ratio < p.down;
}

/** 抓點：拇指尖和食指尖的中點，鏡像（像照鏡子）後的 0..1 比例座標 */
export function grabPoint(lm: Landmark[]): { x: number; y: number } | null {
  const t = lm[THUMB_TIP];
  const i = lm[INDEX_TIP];
  if (!t || !i) return null;
  return { x: 1 - (t.x + i.x) / 2, y: (t.y + i.y) / 2 };
}

/**
 * 筆尖位置：抓點放大到整個螢幕（見 screenFromGrab）。回傳螢幕像素。
 */
export function cursorFrom(lm: Landmark[], w: number, h: number, p: PinchParams) {
  const g = grabPoint(lm);
  return g ? screenFromGrab(g.x, g.y, w, h, p) : null;
}

/** 抓點（鏡像後 0..1）換成筆尖的螢幕像素：橫向 [xFrom, xFrom + xSpan]、直向中間 reach，超出截在邊上 */
export function screenFromGrab(gx: number, gy: number, w: number, h: number, p: PinchParams) {
  const my = (1 - p.reach) / 2;
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  return { x: clamp((gx - p.xFrom) / p.xSpan) * w, y: clamp((gy - my) / p.reach) * h };
}

const PALM = [0, 5, 9, 13, 17];

/** 手掌中心（手腕和四個指根的平均），鏡像後的 0..1 比例座標（分左右手時比位置用） */
export function palmCenter(lm: Landmark[]): { x: number; y: number } | null {
  let x = 0;
  let y = 0;
  for (const i of PALM) {
    const q = lm[i];
    if (!q) return null;
    x += q.x;
    y += q.y;
  }
  return { x: 1 - x / PALM.length, y: y / PALM.length };
}

/** 量遠近用的手掌骨架：手腕到四個指根、指根之間（手指怎麼彎、捏不捏都不影響） */
const PALM_SPANS: readonly (readonly [number, number])[] = [
  [0, 5],
  [0, 9],
  [0, 13],
  [0, 17],
  [5, 9],
  [9, 13],
  [13, 17],
  [5, 17],
];
/** 3D 骨架在畫面平面上的投影總長短於這麼多（公尺）就不算：整個手掌正對著鏡頭的方向，量不準 */
const MIN_WORLD_SPAN = 0.02;

/**
 * 手在畫面上的放大倍率（越靠近鏡頭越大）：手掌骨架在畫面上的總長 ÷ 它真實的總長。
 * world = 3D 關節點（公尺，方向跟相機畫面一樣）。分母只算那幾段在畫面平面上的投影（丟掉 z）：
 * 手掌轉向側面時，畫面上變短、投影也一起變短，比值不變，剩下的就只有遠近。
 * 沒有 world 時分母當 1（等於畫面上的長度，手一轉就會變）。只拿來比前後兩格的比例，單位不重要。
 */
export function handScale(lm: Landmark[], aspect = 1, world?: Landmark[]): number | null {
  let image = 0;
  let real = 0;
  for (const [a, b] of PALM_SPANS) {
    const p = lm[a];
    const q = lm[b];
    if (!p || !q) return null;
    image += dist(p, q, aspect);
    if (!world) continue;
    const wp = world[a];
    const wq = world[b];
    if (!wp || !wq) return null;
    real += dist(wp, wq);
  }
  if (image <= 1e-6) return null;
  if (!world) return image;
  return real >= MIN_WORLD_SPAN ? image / real : null;
}

/** 直向範圍的上下限（相機畫面高的比例） */
export const REACH_MIN = 0.45;
export const REACH_MAX = 0.9;

/**
 * 直向範圍自動算：讓手實際移動 1 公分，橫向和直向對到一樣多的螢幕像素。
 * 推導：橫向增益 = screenW / (xSpan × camW)，直向增益 = screenH / (reach × camH)，
 * 兩者相等 → reach = xSpan × (camW / camH) × (screenH / screenW)。
 * scale 是面板上的倍率（1 = 剛好一樣），最後夾在 REACH_MIN..REACH_MAX。
 */
export function autoReach(
  xSpan: number,
  camAspect: number,
  screenW: number,
  screenH: number,
  scale = 1,
): number {
  if (screenW <= 0 || screenH <= 0 || camAspect <= 0) return defaultPinchParams.reach;
  const r = xSpan * camAspect * (screenH / screenW) * scale;
  return Math.max(REACH_MIN, Math.min(REACH_MAX, r));
}
