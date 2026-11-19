/**
 * 手勢的整套流程，02 筆（2D）、03 景深（2.5D）、04 空間（3D）共用：
 * 開關攝影機、面板設定、兩個游標、左手捏＝下筆／放開＝收筆、右手捏住拖、右手比數字。
 * 每一頁只要說「下筆、收筆、拖了多少、比了幾」各要做什麼（HandControlsOptions）。
 *
 * 跟畫圖用的函式庫無關：p5 或 three.js 的頁面都一樣接。
 */
import { fold, type Panel, slider, toggle } from '../ui/panels';
import { StableCount } from './fingers';
import { GrabSpin } from './grabSpin';
import { HandTracker } from './hand';
import { autoReach, defaultPinchParams, screenFromGrab } from './pinch';

/**
 * 面板上的手勢設定：swap = 左右手對調（MediaPipe 標反了時用）；down / up = 捏下、放開的捏合比例門檻；
 * xSpan = 左手用相機多寬的範圍畫滿螢幕；reachScale = 直向範圍（自動算）的倍率；
 * detect / presence / track = MediaPipe 的三個信心門檻。
 */
export type HandSettings = {
  swap: boolean;
  down: number;
  up: number;
  xSpan: number;
  reachScale: number;
  detect: number;
  presence: number;
  track: number;
};

export const defaultHandSettings = (): HandSettings => ({
  swap: false,
  down: defaultPinchParams.down,
  up: defaultPinchParams.up,
  xSpan: defaultPinchParams.xSpan,
  reachScale: 1,
  detect: 0.5,
  presence: 0.5,
  track: 0.5,
});

export type HandControlsOptions = {
  /** 面板改的設定（每格讀） */
  settings: HandSettings;
  /** 左手捏下：在螢幕 (x, y) 下筆；回傳有沒有真的開始 */
  penDown(x: number, y: number): boolean;
  /** 左手放開、不見超過寬限期、或關掉手勢：在 (x, y) 收筆（不是手畫的那一筆就忽略） */
  penUp(x: number, y: number): void;
  /** 右手拖了多少（抓點位移 × grabGain），每個畫面格最多一次，含放開後的慣性 */
  grab?(dx: number, dy: number): void;
  /** 抓點每移動畫面寬（高）的 1 倍，grab 收到多少 */
  grabGain?: { x: number; y: number };
  /** 右手比的數字（1–4、6），同一個數字撐半秒才報一次；5（張開手掌）不報 */
  number?(n: number): void;
  /** 狀態列 */
  status(msg: string): void;
  /** 開好之後狀態列顯示的說明 */
  help: string;
};

const CSS = `
.hand-cursor {
  position: fixed; left: -11px; top: -11px; width: 22px; height: 22px;
  border-radius: 50%; border: 2px solid var(--hud, #3a3328);
  pointer-events: none; z-index: 30;
  transition: background 0.1s, width 0.1s, height 0.1s;
}
.hand-cursor.down { background: var(--hud, #3a3328); }
.hand-cursor.grab { left: -18px; top: -18px; width: 36px; height: 36px; border-style: dashed; }
.hand-cursor.grab.down { background: none; border-style: solid; border-width: 4px; }
.hand-cursor[hidden] { display: none; }
.hand-preview {
  position: fixed; right: 16px; bottom: 16px; width: 160px; border-radius: 10px;
  transform: scaleX(-1); opacity: 0.75; z-index: 18; pointer-events: none;
}
.hand-preview[hidden] { display: none; }
`;

let cssInjected = false;
function injectCss() {
  if (cssInjected) return;
  cssInjected = true;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
}

export class HandControls {
  readonly tracker = new HandTracker();
  private readonly spin: GrabSpin;
  private readonly vote = new StableCount(500);
  private leftWasPinched = false;
  private penIsDown = false;
  private readonly pending = { x: 0, y: 0 };
  private readonly penCursor: HTMLDivElement;
  private readonly grabCursor: HTMLDivElement;
  private statusTimer: ReturnType<typeof setTimeout> | undefined;
  /** 這次載入被取消了（之後就算載入失敗也不顯示錯誤） */
  private cancelled = false;

  constructor(private readonly o: HandControlsOptions) {
    injectCss();
    const g = o.grabGain;
    this.spin = g ? new GrabSpin(g.x, g.y) : new GrabSpin();
    this.penCursor = Object.assign(document.createElement('div'), { className: 'hand-cursor' });
    this.grabCursor = Object.assign(document.createElement('div'), {
      className: 'hand-cursor grab',
    });
    this.penCursor.hidden = true;
    this.grabCursor.hidden = true;
    const preview = this.tracker.video;
    preview.className = 'hand-preview';
    preview.hidden = true;
    document.body.append(this.penCursor, this.grabCursor, preview);
    this.tracker.onFrame = (t) => this.onFrame(t);
  }

  /** 開著或正在開 */
  get active(): boolean {
    return this.tracker.running || this.tracker.starting;
  }

  /** 右手正抓著，或放開後還在滑 */
  get spinning(): boolean {
    return this.spin.active;
  }

  /** 左手正在畫（下筆了、還沒收） */
  get drawing(): boolean {
    return this.penIsDown;
  }

  /** 左手筆尖的螢幕座標（平滑、補點過；正在放開時停在張開前）；還沒看過左手是 null */
  pen(nowMs: number): { x: number; y: number } | null {
    const g = this.tracker.motion.left.pen(nowMs);
    return g ? this.toScreen(g.x, g.y) : null;
  }

  private toScreen(gx: number, gy: number) {
    return screenFromGrab(gx, gy, window.innerWidth, window.innerHeight, this.tracker.params);
  }

  /** 開關手勢；載入中再按一次＝取消 */
  async toggle(): Promise<void> {
    const t = this.tracker;
    if (t.starting) {
      this.cancelled = true;
      t.stop();
      this.o.status('');
      return;
    }
    if (t.running) {
      this.liftPen(performance.now());
      t.stop();
      this.spin.stop();
      this.leftWasPinched = false;
      this.pending.x = 0;
      this.pending.y = 0;
      this.penCursor.hidden = true;
      this.grabCursor.hidden = true;
      t.video.hidden = true;
      this.o.status('');
      return;
    }
    this.o.status('開啟攝影機、載入手勢模型中…（第一次要連網，約幾秒；再按一次「手」取消）');
    this.applySettings();
    this.cancelled = false;
    try {
      await t.start();
      if (!t.running) return; // 中途取消了
      t.video.hidden = false;
      const cpu = t.delegate === 'CPU' ? '（這台用 CPU 跑手勢，可能比較慢）' : '';
      this.o.status(`${this.o.help}${cpu}`);
      clearTimeout(this.statusTimer);
      this.statusTimer = setTimeout(() => this.o.status(''), 6000);
    } catch (err) {
      console.error(err);
      if (this.cancelled || t.starting || t.running) return;
      this.o.status(err instanceof Error ? err.message : String(err));
    }
  }

  /** 每個畫面格呼叫：套設定、放開後的慣性、游標。回傳左手筆尖（沒有是 null） */
  step(nowMs: number, dtMs: number): { x: number; y: number } | null {
    const t = this.tracker;
    if (!t.running) return null;
    this.applySettings();
    t.poll(nowMs);
    const c = this.spin.coast(dtMs);
    const dx = this.pending.x + c.x;
    const dy = this.pending.y + c.y;
    this.pending.x = 0;
    this.pending.y = 0;
    if ((dx !== 0 || dy !== 0) && this.o.grab) this.o.grab(dx, dy);

    const L = t.left;
    const R = t.right;
    const pen = this.pen(nowMs);
    this.penCursor.hidden = !L.seen || !pen;
    this.penCursor.classList.toggle('down', L.pinched);
    if (pen) this.penCursor.style.transform = `translate(${pen.x}px, ${pen.y}px)`;
    const rg = t.motion.right.at(nowMs);
    this.grabCursor.hidden = !R.seen || !rg;
    this.grabCursor.classList.toggle('down', R.pinched);
    if (rg)
      this.grabCursor.style.transform = `translate(${rg.x * window.innerWidth}px, ${rg.y * window.innerHeight}px)`;
    return L.seen ? pen : null;
  }

  /** 每算完一格影像：捏下、放開、拖了多少、比了什麼數字（一格都不漏） */
  private onFrame(t: number) {
    const L = this.tracker.left;
    const R = this.tracker.right;
    if (this.o.grab) {
      const g = this.tracker.motion.right.latest ?? { x: R.grabX, y: R.grabY };
      const s = this.spin.frame(R.seen && R.pinched, g.x, g.y, t);
      this.pending.x += s.x;
      this.pending.y += s.y;
    }
    if (this.o.number) {
      const n = this.vote.update(R.seen && !R.held && !R.pinched ? R.fingers : null, t);
      if (n !== null) this.o.number(n);
    }
    if (L.pinched && !this.leftWasPinched) {
      const at = this.pen(t);
      if (at) this.penIsDown = this.o.penDown(at.x, at.y);
    } else if (!L.pinched && this.leftWasPinched) this.liftPen(t);
    this.leftWasPinched = L.pinched;
  }

  /** 收筆：收在放開前停住的位置（沒有就用現在的筆尖） */
  private liftPen(nowMs: number) {
    if (!this.penIsDown) return;
    this.penIsDown = false;
    const m = this.tracker.motion.left;
    const g = m.liftPoint ?? m.pen(nowMs);
    if (g) {
      const at = this.toScreen(g.x, g.y);
      this.o.penUp(at.x, at.y);
    }
  }

  /** 面板上的設定套到追蹤器（每格呼叫，很便宜） */
  private applySettings() {
    const h = this.o.settings;
    const t = this.tracker;
    const p = t.params;
    t.swap = h.swap;
    p.down = h.down;
    p.up = Math.max(h.up, h.down + 0.05); // 放開門檻一定要比捏下大，否則會一直抖
    p.xSpan = h.xSpan;
    p.xFrom = Math.max(0, Math.min(0.05, 1 - h.xSpan));
    p.reach = autoReach(h.xSpan, t.aspect, window.innerWidth, window.innerHeight, h.reachScale);
    t.setConfidence({ detect: h.detect, presence: h.presence, track: h.track });
  }
}

/** 面板上「手」的設定列：左右對調、門檻、範圍、信心門檻（收在摺疊裡） */
export function handSettingsUI(
  panel: Panel,
  h: HandSettings,
  changed?: () => void,
  parent: HTMLElement = panel.body,
): void {
  toggle(panel, '左右手對調', h, 'swap', changed, parent);
  slider(panel, '捏下門檻', h, 'down', 0.1, 0.5, 0.01, changed, parent);
  slider(panel, '放開門檻', h, 'up', 0.2, 0.8, 0.01, changed, parent);
  slider(panel, '左手橫向', h, 'xSpan', 0.35, 0.9, 0.01, changed, parent);
  slider(panel, '直向倍率', h, 'reachScale', 0.6, 1.6, 0.01, changed, parent);
  const adv = fold('信心門檻', parent);
  slider(panel, '偵測', h, 'detect', 0.1, 0.95, 0.05, changed, adv);
  slider(panel, '在場', h, 'presence', 0.1, 0.95, 0.05, changed, adv);
  slider(panel, '追蹤', h, 'track', 0.1, 0.95, 0.05, changed, adv);
}
