/**
 * 錄影在 04 的小規則（純計算，main.ts 接線）：狀態列怎麼說、V 什麼時候算數、
 * 按 V 是開始還是收尾、視窗大小算不算變了，以及按鈕上的說明。
 */

/** 錄影按鈕的說明（設計 §4.4 的限制都要寫出來） */
export const RECORD_TITLE =
  'V　畫面和聲音錄成 mp4（再按一次停）。介面、游標、網格的座標小字不會進影片；' +
  '錄的途中改視窗大小會先存檔（要在表演模式錄：先按 F 再按 V）；' +
  '分頁切到背景時畫面會凍住；電腦跟不上時影片會掉格';

/** 停下來之後狀態列的話：有存到檔才說已存檔；reason 是被迫停下的原因 */
export function recordStatus(reason: string | undefined, file: string | null): string {
  const head = reason ? `${reason}，` : '';
  return file ? `${head}已存檔：${file}` : `${head}沒錄到東西`;
}

/** 按住 V 不放時瀏覽器會一直送 keydown（repeat），那些不算 */
export function takesRecordKey(ev: { key: string; repeat: boolean }): boolean {
  return ev.key.toLowerCase() === 'v' && !ev.repeat;
}

/**
 * 按 V 要做什麼。pending＝錄影用的狀態還沒收（錄影自己出錯停了、下一格才會收尾）：
 * 這時按 V 是收尾，不是再開一個（再開會失敗，前面的部分也存不下來）
 */
export function recordToggle(s: { recording: boolean; pending: boolean }): 'start' | 'stop' {
  return s.recording || s.pending ? 'stop' : 'start';
}

export type ViewSize = { w: number; h: number; dpr: number };

/** 寬、高、像素比都沒變：瀏覽器送了 resize 但畫面其實一樣，錄影不用停 */
export function sameView(a: ViewSize, b: ViewSize): boolean {
  return a.w === b.w && a.h === b.h && a.dpr === b.dpr;
}
