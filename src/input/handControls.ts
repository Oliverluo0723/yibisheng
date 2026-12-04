/**
 * 手勢的整套流程，02 筆（2D）、03 景深（2.5D）、04 空間（3D）共用：
 * 開關攝影機、面板設定、兩個游標、左手捏＝下筆／放開＝收筆、右手捏住拖、右手捏著推拉、右手比數字、兩手拍一下。
 * 右下角的鏡像小畫面疊上關節的點點，底下一行小字寫現在把兩隻手認成什麼。
 * 每一頁只要說「下筆、收筆、拖了多少、推拉了多少、比了幾」各要做什麼（HandControlsOptions）。
 *
 * 跟畫圖用的函式庫無關：p5 或 three.js 的頁面都一樣接。
 */
import { fold, type Panel, slider, toggle } from '../ui/panels';
import { type ClapConfig, ClapDetector, defaultClap, type Palm } from './clap';
import { StableCount } from './fingers';
import { GrabPush } from './grabPush';
import { GrabSpin } from './grabSpin';
import { HandTracker } from './hand';
import { autoReach, defaultPinchParams, INDEX_TIP, screenFromGrab, THUMB_TIP } from './pinch';
import type { Side } from './twoHands';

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

/** 拍手的設定：enabled = 認不認；其餘是靈敏度（見 clap.ts） */
export type ClapSettings = ClapConfig & { enabled: boolean };

export const defaultClapSettings = (): ClapSettings => ({ enabled: true, ...defaultClap() });

/**
 * 右手捏著推拉的設定：enabled = 認不認；gain = 手的遠近每變 1（ln 倍率），push 收到多少；
 * reverse = 反過來（手往鏡頭推時給負的）。
 */
export type PushSettings = { enabled: boolean; gain: number; reverse: boolean };

export const defaultPushSettings = (): PushSettings => ({ enabled: true, gain: 2, reverse: false });

/**
 * 拍手的時候兩手轉成側面，拇指尖和食指尖在畫面上靠得很近，可能被當成「捏」。
 * 認到拍手時，從「開始靠攏」再往前這麼久（ms）以來的下筆和轉動，都算這一下連帶的、要收回。
 */
export const CLAP_UNDO_LEAD_MS = 150;
/** 認到拍手之後至少這麼久（ms）、而且兩手都鬆開了，才再接受捏（下筆、轉） */
const CLAP_MUTE_MS = 400;
/** 小字寫「推」「拉」之後留多久（ms）：推拉是一小段一小段給的，免得字一直閃回「轉」 */
const PUSH_TAG_MS = 300;
/** 轉動的紀錄留多久（ms）：要夠蓋住一次拍手（靠攏的時間窗 + 追丟的寬限） */
const GRAB_LOG_MS = 1500;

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
  /**
   * 右手捏著往鏡頭推、往回拉（選用；沒給就不認前後）。d = 手靠近了多少（ln 倍率）× pushSettings.gain：
   * 手往鏡頭推為正、往回拉為負（reverse 開著時反過來）。每個畫面格最多一次，放開就停、沒有慣性。
   * 可以跟 grab 同時來（邊拖邊推）。
   */
  push?(d: number): void;
  /** 推拉的設定（每格讀）；沒給用預設 */
  pushSettings?: PushSettings;
  /** 右手比的數字（1–4、6），同一個數字撐半秒才報一次；5（張開手掌）不報 */
  number?(n: number): void;
  /**
   * 兩手拍一下（選用；沒給就完全不認拍手）。since = 這一下的起點（ms，跟 performance.now 同一個時鐘）：
   * 這之後才下的、手畫的筆由頁面收回（不留植物）。這之後右手轉的、推拉的畫面在呼叫前已經轉回去、慣性也停了。
   * 呼叫完之後如果左手還在畫（下筆比 since 早），照常收筆。
   */
  clap?(since: number): void;
  /** 拍手的設定（每格讀）；沒給用預設 */
  clapSettings?: ClapSettings;
  /** 狀態列 */
  status(msg: string): void;
  /** 開好之後狀態列顯示的說明 */
  help: string;
};

/** 小畫面顯示多寬（px） */
const PREVIEW_CSS_W = 184;
/** 小畫面的手畫在多寬的畫布上（px；顯示寬的兩倍才不糊） */
const PREVIEW_W = PREVIEW_CSS_W * 2;
/** 手畫成一株小枝：手腕是根，每根手指一條枝（拇、食、中、無名、小），指尖是芽 */
const TWIGS: readonly (readonly number[])[] = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];
/** 一條枝從根到梢每一節多粗（顯示 px）：越往外越細 */
const TWIG_WIDTHS = [1.5, 1.25, 1, 0.8];
/** 拍手那一下的漣漪多久散完（ms） */
const RIPPLE_MS = 800;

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
/* 右下角的小畫面：影像褪成灰、邊緣化開、疊進紙裡（深色紙是透亮），像印在紙上的一塊；四角是網格那種細角標 */
.hand-preview, .hand-tags {
  position: fixed; right: 16px; width: ${PREVIEW_CSS_W}px; pointer-events: none; z-index: 18;
  --seal: #c0492f; color: var(--hud, #3a3328);
}
body.dark .hand-preview, body.dark .hand-tags { --seal: #f0876a; }
.hand-preview { bottom: 62px; mix-blend-mode: multiply; }
body.dark .hand-preview { mix-blend-mode: screen; }
.hand-preview[hidden], .hand-tags[hidden] { display: none; }
.hand-preview video {
  display: block; width: 100%; transform: scaleX(-1);
  filter: grayscale(1) contrast(1.2) brightness(1.1); opacity: 0.5;
  -webkit-mask-image: radial-gradient(ellipse 50% 50% at 50% 50%, #000 40%, transparent 100%);
  mask-image: radial-gradient(ellipse 50% 50% at 50% 50%, #000 40%, transparent 100%);
}
body.dark .hand-preview video { opacity: 0.4; }
.hand-preview canvas {
  position: absolute; left: 0; top: 0; width: 100%; height: 100%; transform: scaleX(-1);
}
.hand-preview::after {
  content: ''; position: absolute; inset: 0; opacity: 0.5; --t: 9px;
  background:
    linear-gradient(currentColor, currentColor) left top / var(--t) 1px,
    linear-gradient(currentColor, currentColor) left top / 1px var(--t),
    linear-gradient(currentColor, currentColor) right top / var(--t) 1px,
    linear-gradient(currentColor, currentColor) right top / 1px var(--t),
    linear-gradient(currentColor, currentColor) left bottom / var(--t) 1px,
    linear-gradient(currentColor, currentColor) left bottom / 1px var(--t),
    linear-gradient(currentColor, currentColor) right bottom / var(--t) 1px,
    linear-gradient(currentColor, currentColor) right bottom / 1px var(--t);
  background-repeat: no-repeat;
}
/* 小畫面底下的一行小字：跟 04 網格旁的座標同一種字（數字等寬、中文明體）；左手靠左、右手靠右、一下的事在中間 */
.hand-tags {
  bottom: 40px; display: grid; grid-template-columns: 1fr auto 1fr; align-items: baseline;
  font: 10px/1.6 ui-monospace, 'SF Mono', Menlo, 'Noto Serif TC', 'Songti TC', serif;
  letter-spacing: 0.12em; white-space: pre; font-variant-numeric: tabular-nums;
  color: var(--hud-soft, #8a7f6a); transition: opacity 0.4s;
}
.hand-tags .on { color: var(--hud, #3a3328); }
.hand-tags .right { text-align: right; }
.hand-tags .event { color: var(--seal); letter-spacing: 0.3em; text-indent: 0.3em; }
.hand-tags .event.miss { color: inherit; letter-spacing: 0.12em; text-indent: 0; }
/* 全螢幕裡介面全收，這行字留著 */
body.hide-hud:not(.fullscreen) .hand-tags { opacity: 0; }
body.media .hand-tags { text-shadow: 0 0 4px rgba(255, 255, 255, 0.9), 0 0 10px rgba(255, 255, 255, 0.6); }
body.media.dark .hand-tags { text-shadow: 0 0 4px rgba(0, 0, 0, 0.9), 0 0 10px rgba(0, 0, 0, 0.6); }
`;

/** 拍手、比數字這種「一下」的事，小字留多久（ms） */
const EVENT_MS = 1400;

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
  private readonly pusher = new GrabPush();
  /** 還沒送出去的推拉 */
  private pendingPush = 0;
  /** 最近一次推拉的方向（手往鏡頭推 +1、往回拉 −1）與小字留到什麼時候 */
  private pushDir = 0;
  private pushTagUntil = 0;
  private readonly penCursor: HTMLDivElement;
  private readonly grabCursor: HTMLDivElement;
  private statusTimer: ReturnType<typeof setTimeout> | undefined;
  /** 這次載入被取消了（之後就算載入失敗也不顯示錯誤） */
  private cancelled = false;
  private readonly clapDetector = new ClapDetector();
  /** 拍手之後暫時不接受捏（直到這個時間、而且兩手都鬆開） */
  private muted = false;
  private muteUntil = 0;
  /** 最近送出去的轉動與推拉（拍手時要轉回去） */
  private grabLog: { t: number; dx: number; dy: number; dz: number }[] = [];
  /** 右下角的小畫面：影像、疊在上面的手、底下的小字 */
  private readonly preview: HTMLDivElement;
  private readonly dots: HTMLCanvasElement;
  private readonly tagRow: HTMLDivElement;
  private readonly tags: Record<Side | 'event', HTMLSpanElement>;
  private eventUntil = 0;
  /** 拍手那一下的漣漪：什麼時候、在小畫面的哪裡（相機畫面的 0..1，沒鏡像） */
  private ripple: { t: number; x: number; y: number } | null = null;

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
    this.preview = Object.assign(document.createElement('div'), { className: 'hand-preview' });
    this.preview.hidden = true;
    this.dots = document.createElement('canvas');
    const span = (className: string) =>
      Object.assign(document.createElement('span'), { className });
    this.tags = { left: span('left'), right: span('right'), event: span('event') };
    this.tagRow = Object.assign(document.createElement('div'), { className: 'hand-tags' });
    this.tagRow.hidden = true;
    this.tagRow.append(this.tags.left, this.tags.event, this.tags.right);
    // 小字不放進小畫面裡：小畫面整塊疊進紙裡（mix-blend-mode），字要自己留著光暈才讀得到
    this.preview.append(this.tracker.video, this.dots);
    document.body.append(this.penCursor, this.grabCursor, this.preview, this.tagRow);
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
      this.pusher.stop();
      this.pendingPush = 0;
      this.pushTagUntil = 0;
      this.clapDetector.reset();
      this.muted = false;
      this.grabLog = [];
      this.penCursor.hidden = true;
      this.grabCursor.hidden = true;
      this.preview.hidden = true;
      this.tagRow.hidden = true;
      this.eventUntil = 0;
      this.ripple = null;
      this.o.status('');
      return;
    }
    this.o.status('開啟攝影機、載入手勢模型中…（第一次要連網，約幾秒；再按一次「手」取消）');
    this.applySettings();
    this.cancelled = false;
    try {
      await t.start();
      if (!t.running) return; // 中途取消了
      this.preview.hidden = false;
      this.tagRow.hidden = false;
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
    const dz = this.pendingPush;
    this.pendingPush = 0;
    const turned = dx !== 0 || dy !== 0;
    if (turned) this.o.grab?.(dx, dy);
    if (dz !== 0) this.o.push?.(dz);
    if ((turned || dz !== 0) && this.o.clap) {
      this.grabLog.push({ t: nowMs, dx, dy, dz });
      while (this.grabLog.length > 0 && nowMs - (this.grabLog[0]?.t ?? nowMs) > GRAB_LOG_MS)
        this.grabLog.shift();
    }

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
    this.renderTags(nowMs);
    return L.seen ? pen : null;
  }

  /**
   * 小字：現在把兩隻手認成什麼（– 沒看到、開、捏、畫、轉、推、拉、比的數字），換了就亮一下；
   * 拍手、比數字那種一下的事寫在右邊，留一會兒。
   */
  private renderTags(nowMs: number) {
    const L = this.tracker.left;
    const R = this.tracker.right;
    const n = R.fingers;
    const counting = this.o.number && n !== null && ((n >= 1 && n <= 4) || n === 6);
    const left = !L.seen ? '–' : this.penIsDown ? '畫' : L.pinched ? '捏' : '開';
    const right = !R.seen
      ? '–'
      : R.pinched
        ? nowMs < this.pushTagUntil
          ? this.pushDir > 0
            ? '推'
            : '拉'
          : this.o.grab && !this.muted
            ? '轉'
            : '捏'
        : counting
          ? String(n)
          : '開';
    this.setTag('left', `左 ${left}`, L.seen);
    this.setTag('right', `右 ${right}`, R.seen);
    if (this.eventUntil > 0 && nowMs >= this.eventUntil) {
      this.eventUntil = 0;
      this.tags.event.textContent = '';
    }
  }

  private setTag(which: Side, text: string, on: boolean) {
    const e = this.tags[which];
    e.classList.toggle('on', on);
    if (e.textContent === text) return;
    e.textContent = text;
    this.flash(e);
  }

  /** 剛換的那一下：小字先是印泥的紅，再退回原本的墨色 */
  private flash(e: HTMLElement) {
    const seal = getComputedStyle(this.tagRow).getPropertyValue('--seal').trim();
    e.animate([{ color: seal }, {}], { duration: 600, easing: 'ease-out' });
  }

  /** 一下的事（拍手、比了幾）：寫在小字中間，留 EVENT_MS；miss = 沒算成的（淡一點） */
  private showEvent(text: string, miss = false) {
    const e = this.tags.event;
    e.textContent = text;
    e.classList.toggle('miss', miss);
    if (miss) this.flash(e);
    this.eventUntil = performance.now() + EVENT_MS;
  }

  /**
   * 小畫面上的手，畫成一株小枝：手腕是根，五根手指各一條越來越細的枝，指尖一個芽。
   * 左手捏著＝拇指和食指之間蓋一個紅點（下筆）；右手捏著＝一個紅圈（抓住）。
   * 拍手那一下，從兩手之間散開兩圈漣漪。顏色跟著頁面的字（--hud）走。
   */
  private drawDots(t: number) {
    const c = this.dots;
    const h = Math.round(PREVIEW_W / this.tracker.aspect);
    if (c.width !== PREVIEW_W || c.height !== h) {
      c.width = PREVIEW_W;
      c.height = h;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const style = getComputedStyle(this.preview);
    const ink = style.color;
    const seal = style.getPropertyValue('--seal').trim();
    // 畫布是顯示寬的兩倍
    const k = PREVIEW_W / PREVIEW_CSS_W;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.lineCap = 'round';
    for (const { side, lm } of this.tracker.seenHands) {
      const wrist = lm[0];
      if (!wrist) continue;
      // 還沒分出左右的手淡一點
      ctx.globalAlpha = side ? 1 : 0.45;
      ctx.strokeStyle = ink;
      ctx.fillStyle = ink;
      for (const twig of TWIGS) {
        let from = wrist;
        twig.forEach((id, n) => {
          const to = lm[id];
          if (!to) return;
          ctx.lineWidth = (TWIG_WIDTHS[n] ?? 0.8) * k;
          ctx.beginPath();
          ctx.moveTo(from.x * c.width, from.y * c.height);
          ctx.lineTo(to.x * c.width, to.y * c.height);
          ctx.stroke();
          from = to;
        });
        ctx.beginPath();
        ctx.arc(from.x * c.width, from.y * c.height, 1.7 * k, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(wrist.x * c.width, wrist.y * c.height, 2 * k, 0, Math.PI * 2);
      ctx.fill();
      const thumb = lm[THUMB_TIP];
      const index = lm[INDEX_TIP];
      if (side && this.tracker[side].pinched && thumb && index) {
        const x = ((thumb.x + index.x) / 2) * c.width;
        const y = ((thumb.y + index.y) / 2) * c.height;
        ctx.globalAlpha = 1;
        ctx.beginPath();
        if (side === 'left') {
          ctx.fillStyle = seal;
          ctx.arc(x, y, 3.6 * k, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.strokeStyle = seal;
          ctx.lineWidth = 1.3 * k;
          ctx.arc(x, y, 5.5 * k, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    const r = this.ripple;
    if (!r) return;
    const age = (t - r.t) / RIPPLE_MS;
    if (age >= 1) {
      this.ripple = null;
      return;
    }
    ctx.strokeStyle = seal;
    ctx.lineWidth = 1.2 * k;
    // 兩圈：第二圈晚一點出發
    for (const lag of [0, 0.22]) {
      const a = (age - lag) / (1 - lag);
      if (a <= 0) continue;
      ctx.globalAlpha = (1 - a) ** 1.5;
      ctx.beginPath();
      ctx.arc(r.x * c.width, r.y * c.height, (5 + 40 * (1 - (1 - a) ** 3)) * k, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  /** 每算完一格影像：捏下、放開、拖了多少、比了什麼數字（一格都不漏） */
  private onFrame(t: number) {
    const L = this.tracker.left;
    const R = this.tracker.right;
    // 先認拍手：同一格裡被當成「捏」的，不會先下筆、先轉
    if (this.o.clap) this.detectClap(t);
    this.drawDots(t);
    if (this.muted && t >= this.muteUntil && !L.pinched && !R.pinched) this.muted = false;
    if (this.o.grab) {
      const g = this.tracker.motion.right.latest ?? { x: R.grabX, y: R.grabY };
      const s = this.spin.frame(R.seen && R.pinched && !this.muted, g.x, g.y, t);
      this.pending.x += s.x;
      this.pending.y += s.y;
    }
    if (this.o.push) {
      const cfg = this.o.pushSettings ?? defaultPushSettings();
      const g = this.tracker.motion.right.latest ?? { x: R.grabX, y: R.grabY };
      // 寬限期裡遠近是舊的：這一格不量
      const d = this.pusher.frame(
        cfg.enabled && R.seen && R.pinched && !this.muted,
        R.held ? null : R.scale,
        g.x * this.tracker.aspect,
        g.y,
        t,
      );
      if (d !== 0) {
        this.pendingPush += d * cfg.gain * (cfg.reverse ? -1 : 1);
        this.pushDir = Math.sign(d);
        this.pushTagUntil = t + PUSH_TAG_MS;
      }
    }
    if (this.o.number) {
      const n = this.vote.update(
        R.seen && !R.held && !R.pinched && !this.muted ? R.fingers : null,
        t,
      );
      if (n !== null) {
        this.o.number(n);
        this.showEvent(`比 ${n}`);
      }
    }
    if (L.pinched && !this.leftWasPinched && !this.muted) {
      const at = this.pen(t);
      if (at) this.penIsDown = this.o.penDown(at.x, at.y);
    } else if (!L.pinched && this.leftWasPinched) this.liftPen(t);
    this.leftWasPinched = L.pinched;
  }

  /**
   * 拍手：兩隻手這一格都真的看到時才有手掌位置（寬限期裡沿用的舊位置不算）。
   * 認到了：這一下連帶的轉動與推拉轉回去、慣性停掉；交給頁面收回連帶的筆；暫時不接受捏。
   */
  private detectClap(t: number) {
    const cfg = this.o.clapSettings ?? defaultClapSettings();
    if (!cfg.enabled) {
      this.clapDetector.reset();
      return;
    }
    const aspect = this.tracker.aspect;
    const palms: Palm[] = [];
    for (const h of [this.tracker.left, this.tracker.right]) {
      if (h.seen && !h.held && h.palmSize !== null)
        palms.push({ x: h.palmX * aspect, y: h.palmY, size: h.palmSize });
    }
    const r = this.clapDetector.frame(t, palms, cfg);
    if (!r) return;
    if (!r.fired) {
      // 靠攏了但沒算：寫出差在哪（調靈敏度時看）
      this.showEvent(
        r.speed < cfg.speed ? `太慢 ${r.speed.toFixed(1)}` : `太短 ${r.travel.toFixed(1)}`,
        true,
      );
      return;
    }
    this.showEvent('拍手');
    // 漣漪從兩手之間散開（palmX 是鏡像後的，畫布自己會鏡像，所以翻回來）
    const L = this.tracker.left;
    const R = this.tracker.right;
    this.ripple = { t, x: 1 - (L.palmX + R.palmX) / 2, y: (L.palmY + R.palmY) / 2 };
    const since = r.startedAt - CLAP_UNDO_LEAD_MS;
    // 轉動與推拉：還沒送出去的丟掉、慣性停掉、這一下以來送出去的轉回去
    this.spin.stop();
    this.pending.x = 0;
    this.pending.y = 0;
    this.pusher.stop();
    this.pendingPush = 0;
    this.pushTagUntil = 0;
    let ux = 0;
    let uy = 0;
    let uz = 0;
    for (const g of this.grabLog) {
      if (g.t < since) continue;
      ux += g.dx;
      uy += g.dy;
      uz += g.dz;
    }
    this.grabLog = [];
    if (uz !== 0) this.o.push?.(-uz);
    if ((ux !== 0 || uy !== 0) && this.o.grab) this.o.grab(-ux, -uy);
    this.muted = true;
    this.muteUntil = t + CLAP_MUTE_MS;
    this.o.clap?.(since);
    // 頁面沒收回的那一筆（下筆比這一下早）照常收筆
    this.liftPen(t);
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

/** 面板上「拍手」的設定列：開關與靈敏度（只有接了 clap 的頁面才放） */
export function clapSettingsUI(
  panel: Panel,
  c: ClapSettings,
  changed?: () => void,
  parent: HTMLElement = panel.body,
): void {
  toggle(panel, '認拍手', c, 'enabled', changed, parent);
  const adv = fold('拍手靈敏度（還沒在鏡頭前調過）', parent);
  slider(panel, '靠攏速度（手掌／秒）', c, 'speed', 2, 15, 0.5, changed, adv);
  slider(panel, '至少靠近（手掌）', c, 'travel', 0.5, 3, 0.1, changed, adv);
  slider(panel, '多近算合起來（手掌）', c, 'closeGap', 0.3, 2, 0.05, changed, adv);
  slider(panel, '追丟前多近才算（手掌）', c, 'nearGap', 1, 4, 0.1, changed, adv);
}

/** 面板上「右手推拉」的設定列：開關、靈敏度、方向（只有接了 push 的頁面才放） */
export function pushSettingsUI(
  panel: Panel,
  c: PushSettings,
  changed?: () => void,
  parent: HTMLElement = panel.body,
): void {
  toggle(panel, '認推拉', c, 'enabled', changed, parent);
  slider(panel, '前後靈敏度', c, 'gain', 0.5, 5, 0.1, changed, parent);
  toggle(panel, '前後反過來（推＝退後）', c, 'reverse', changed, parent);
}
