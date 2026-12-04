// 重播只在表演模式：進表演模式＝清空、開始新的一場（之前試畫、放著不動的時間都不算）。純函式，可以單元測試。

/**
 * 進表演模式時怎麼辦。fresh＝直接清空、開始新的一場；ask＝先問要不要存。
 * 只有「現在這一場是上一次表演記下的、還沒存、有筆」才問（Esc 不小心退出再進來，不會一下子就沒了）；
 * 平常模式記下的（試畫）存不了也重播不了，不問。
 */
export function onEnterPerform(s: {
  /** 現在這一場是不是在表演模式裡開始的 */
  fromPerform: boolean;
  dirty: boolean;
  strokes: number;
}): 'fresh' | 'ask' {
  return s.fromPerform && s.dirty && s.strokes > 0 ? 'ask' : 'fresh';
}
