/**
 * 全螢幕（按鈕上叫「表演模式」）：按鈕或 F 進去，介面（卡片、圓鈕、HUD）全部收起來；Esc 退出（瀏覽器內建），
 * 退出後介面回到進去之前的樣子。全螢幕裡想叫介面回來，照舊按 H。
 * 網格（04）和右下的手勢小字是畫的時候要看的，全螢幕裡留著（body 多掛 FS 這個 class 給它們認）。
 *
 * iPhone 的 Safari 不給網頁全螢幕（document.fullscreenEnabled 是 false），那裡就不放按鈕。
 */

const HIDE = 'hide-hud';
/** 全螢幕中掛在 body 上；網格、手勢小字看到它就不跟著 hide-hud 藏 */
export const FS = 'fullscreen';

export const FULLSCREEN_LABEL = '表演模式';
export const FULLSCREEN_TITLE = 'F　表演模式：全螢幕、介面全部收起來（H 叫回來），Esc 退出';

export function canFullscreen(): boolean {
  return document.fullscreenEnabled === true;
}

export function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else void document.documentElement.requestFullscreen().catch(() => {});
}

let installed = false;

/** 掛上監聽（重複呼叫沒關係）；不支援全螢幕就回 false，頁面就別放按鈕 */
export function installFullscreen(): boolean {
  if (!canFullscreen()) return false;
  if (installed) return true;
  installed = true;

  /** 進全螢幕前介面本來是不是藏著的 */
  let hiddenBefore = false;
  document.addEventListener('fullscreenchange', () => {
    const body = document.body.classList;
    body.toggle(FS, Boolean(document.fullscreenElement));
    if (document.fullscreenElement) {
      hiddenBefore = body.contains(HIDE);
      body.add(HIDE);
    } else {
      body.toggle(HIDE, hiddenBefore);
    }
  });

  window.addEventListener('keydown', (ev) => {
    if (ev.target instanceof HTMLInputElement || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.key.toLowerCase() !== 'f' || ev.repeat) return;
    ev.preventDefault();
    toggleFullscreen();
  });
  return true;
}
