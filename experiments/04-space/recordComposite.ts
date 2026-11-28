/**
 * 錄影用的合成畫布：每一格先畫作品的畫布，再把右下角的手勢小畫面照螢幕上的樣子疊上去，
 * 讓影片裡也看得到「是人在鏡頭前用手畫」。小畫面本身是網頁元素（樣式在 src/input/handControls.ts），
 * 這裡照那份樣式用 2D canvas 重畫一次：鏡像、灰階、邊緣淡出、疊進紙裡、手的點點、四角細線。
 * 底下那行小字不畫。
 */

export type CssRect = { left: number; top: number; width: number; height: number };
export type CanvasRect = { x: number; y: number; w: number; h: number };

/** 螢幕上的 CSS 座標 → 錄影畫布的像素；大小不合理回 null（不畫） */
export function toCanvasRect(r: CssRect, viewW: number, canvasW: number): CanvasRect | null {
  if (!(viewW > 0) || !(canvasW > 0) || !(r.width > 0) || !(r.height > 0)) return null;
  const k = canvasW / viewW;
  return { x: r.left * k, y: r.top * k, w: r.width * k, h: r.height * k };
}

/** 四角細線的長度（CSS px，跟 .hand-preview::after 的 --t 一樣） */
const TICK_CSS = 9;

export class RecordComposite {
  readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d') as CanvasRenderingContext2D;
  /** 小畫面的影像先在這裡做鏡像、灰階、邊緣淡出 */
  private readonly cam = document.createElement('canvas');
  private readonly camCtx = this.cam.getContext('2d') as CanvasRenderingContext2D;

  /** 開始錄的時候：跟作品畫布一樣大 */
  setSize(w: number, h: number): void {
    this.canvas.width = w;
    this.canvas.height = h;
  }

  /** 每一格、作品畫完之後馬上叫（WebGL 畫布沒開 preserveDrawingBuffer，過了這一格就讀不到） */
  draw(gl: HTMLCanvasElement): void {
    const { ctx, canvas } = this;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(gl, 0, 0, canvas.width, canvas.height);
    const preview = document.querySelector<HTMLElement>('.hand-preview');
    if (!preview || preview.hidden) return;
    const video = preview.querySelector('video');
    const dots = preview.querySelector('canvas');
    const r = toCanvasRect(preview.getBoundingClientRect(), window.innerWidth, canvas.width);
    if (!r || !video || video.readyState < 2) return;
    const dark = document.body.classList.contains('dark');
    const w = Math.max(1, Math.round(r.w));
    const h = Math.max(1, Math.round(r.h));

    // 影像：鏡像、灰階加一點對比與亮度，邊緣用橢圓漸層淡出
    const { cam, camCtx: c } = this;
    if (cam.width !== w || cam.height !== h) {
      cam.width = w;
      cam.height = h;
    }
    c.save();
    c.clearRect(0, 0, w, h);
    c.globalCompositeOperation = 'source-over';
    c.filter = 'grayscale(1) contrast(1.2) brightness(1.1)';
    c.translate(w, 0);
    c.scale(-1, 1);
    c.drawImage(video, 0, 0, w, h);
    c.restore();
    c.save();
    c.globalCompositeOperation = 'destination-in';
    c.translate(w / 2, h / 2);
    c.scale(w / 2, h / 2);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0.4, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.fillRect(-1, -1, 2, 2);
    c.restore();

    // 疊進紙裡：淺色紙 multiply、深色紙 screen（跟網頁上一樣）
    ctx.save();
    ctx.globalCompositeOperation = dark ? 'screen' : 'multiply';
    ctx.globalAlpha = dark ? 0.4 : 0.5;
    ctx.drawImage(cam, r.x, r.y, r.w, r.h);
    ctx.restore();

    // 手的點點（鏡像，跟影像一起）
    if (dots && dots.width > 0 && dots.height > 0) {
      ctx.save();
      ctx.globalCompositeOperation = dark ? 'screen' : 'multiply';
      ctx.translate(r.x + r.w, r.y);
      ctx.scale(-1, 1);
      ctx.drawImage(dots, 0, 0, r.w, r.h);
      ctx.restore();
    }

    // 四角細線
    const k = canvas.width / window.innerWidth;
    const t = TICK_CSS * k;
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = getComputedStyle(preview).color;
    ctx.lineWidth = Math.max(1, k);
    ctx.beginPath();
    for (const [x, y, dx, dy] of [
      [r.x, r.y, 1, 1],
      [r.x + r.w, r.y, -1, 1],
      [r.x, r.y + r.h, 1, -1],
      [r.x + r.w, r.y + r.h, -1, -1],
    ] as const) {
      ctx.moveTo(x + dx * t, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + dy * t);
    }
    ctx.stroke();
    ctx.restore();
  }
}
