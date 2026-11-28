// ritual 的音階：D 小調五聲（D F G A C），沒有和弦進行（參考曲的音高集中在小調五聲）。
// 樹聲的音高與口簧都量化到這裡。純函式。

/** D 小調五聲的音級（以 C 為 0）：C D F G A */
export const PENTA: readonly number[] = [0, 2, 5, 7, 9];

const inPenta = (m: number) => PENTA.includes(((m % 12) + 12) % 12);

/** 最近的五聲音；一樣近取低的。五聲相鄰兩音最多差 3 個半音，所以往兩邊各找 3 格就夠 */
export function quantize(midi: number): number {
  const lo = Math.floor(midi) - 3;
  const hi = Math.ceil(midi) + 3;
  let best = Math.round(midi);
  let bestDist = Number.POSITIVE_INFINITY;
  // 由低往高找、距離嚴格變小才換：一樣近時留下低的
  for (let m = lo; m <= hi; m++) {
    const d = Math.abs(m - midi);
    if (inPenta(m) && d < bestDist) {
      best = m;
      bestDist = d;
    }
  }
  return best;
}

export function mtof(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}
