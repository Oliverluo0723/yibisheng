import { HandLandmarker } from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import { defaultPinchParams, palmCenter, palmSize } from '../../src/input/pinch';
import { type Detection, TwoHands } from '../../src/input/twoHands';
import { ClapDetector, defaultClap, defaultPress, type Palm, PressDetector } from './detect';

/**
 * 拋棄式草稿：攝影機認「拍手」和「雙手往下壓」各有多準，給人在鏡頭前試。
 * 不抽象化、不處理錯誤；試完就刪。
 *
 * 自己開相機、自己跑 MediaPipe（不走 HandTracker），因為要拿到原始關節點算手掌距離；
 * 「捏著沒、手張開沒」還是交給 04 在用的 TwoHands，這樣才看得出拍手時 04 會不會誤以為在捏。
 */
const MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>('video');
const overlay = $<HTMLCanvasElement>('overlay');
const ctx = overlay.getContext('2d') as CanvasRenderingContext2D;

const clapCfg = defaultClap();
const pressCfg = defaultPress();
const opts = { needOpen: true };

const hands = new TwoHands();
const clap = new ClapDetector();
const press = new PressDetector();

const count = { clap: 0, near: 0, clapLost: 0, pinchL: 0, pinchR: 0, press: 0 };
/** 最近半秒左右手有沒有被判成捏（拍手那一下 04 會不會多畫一筆、多轉一下） */
let pinchLog: { t: number; l: boolean; r: boolean }[] = [];

// ───────────── 畫面 ─────────────

function flash(kind: 'clap' | 'press') {
  document.body.classList.remove('clap', 'press');
  document.body.classList.add(kind);
  setTimeout(() => document.body.classList.remove(kind), 120);
}

function log(text: string, cls = '') {
  const li = document.createElement('li');
  li.textContent = text;
  li.className = cls;
  const list = $('log');
  list.prepend(li);
  while (list.children.length > 14) list.lastElementChild?.remove();
}

function renderCounts() {
  $('clapN').textContent = String(count.clap);
  $('pressN').textContent = String(count.press);
  $('clapSub').innerHTML =
    `其中靠攏途中追丟才認到的 ${count.clapLost} 次<br />` +
    `靠攏了但不夠快／不夠遠、沒算的 ${count.near} 次<br />` +
    `拍的時候左手被當成捏 <b>${count.pinchL}</b> 次、右手 <b>${count.pinchR}</b> 次`;
  $('pressSub').innerHTML = '';
}

function bind<T extends object>(id: string, obj: T, key: keyof T) {
  const input = $<HTMLInputElement>(id);
  const out = input.nextElementSibling as HTMLOutputElement;
  input.value = String(obj[key]);
  const show = () => {
    out.textContent = input.value;
  };
  input.oninput = () => {
    (obj[key] as number) = Number(input.value);
    show();
  };
  show();
}
bind('speed', clapCfg, 'speed');
bind('travel', clapCfg, 'travel');
bind('closeGap', clapCfg, 'closeGap');
bind('pressTravel', pressCfg, 'travel');
bind('withinMs', pressCfg, 'withinMs');
$<HTMLInputElement>('needOpen').onchange = (e) => {
  opts.needOpen = (e.target as HTMLInputElement).checked;
};

$('zero').onclick = () => {
  for (const k of Object.keys(count) as (keyof typeof count)[]) count[k] = 0;
  $('log').replaceChildren();
  clap.reset();
  press.reset();
  renderCounts();
};
renderCounts();

// ───────────── 每一格影像 ─────────────

let fps = 0;
let fpsFrames = 0;
let fpsSince = 0;
let lastTs = 0;

function onVideoFrame(landmarker: HandLandmarker, now: number) {
  const t = Math.max(now, lastTs + 1);
  lastTs = t;
  const result = landmarker.detectForVideo(video, t);
  const aspect = video.videoWidth / video.videoHeight || 4 / 3;

  const dets: Detection[] = result.landmarks.map((lm, i) => {
    const name = result.handedness[i]?.[0]?.categoryName;
    return {
      lm,
      world: result.worldLandmarks[i],
      label: name === 'Left' ? 'left' : name === 'Right' ? 'right' : null,
    };
  });
  hands.update(dets, t, { aspect, params: defaultPinchParams });
  const L = hands.left;
  const R = hands.right;
  pinchLog.push({ t, l: L.seen && L.pinched, r: R.seen && R.pinched });
  pinchLog = pinchLog.filter((p) => t - p.t <= 500);

  const palms: Palm[] = [];
  for (const lm of result.landmarks.slice(0, 2)) {
    const c = palmCenter(lm);
    const size = palmSize(lm, aspect);
    if (c && size !== null) palms.push({ x: c.x * aspect, y: c.y, size });
  }

  const r = clap.frame(t, palms, clapCfg);
  if (r) {
    const detail = `速度 ${r.speed.toFixed(1)}、靠近 ${r.travel.toFixed(1)}`;
    if (r.fired) {
      count.clap++;
      if (r.how === 'lost') count.clapLost++;
      const pl = pinchLog.some((p) => p.l);
      const pr = pinchLog.some((p) => p.r);
      if (pl) count.pinchL++;
      if (pr) count.pinchR++;
      flash('clap');
      const pinchNote = pl || pr ? `　※ ${pl ? '左' : ''}${pr ? '右' : ''}手被當成捏` : '';
      log(
        `拍手 #${count.clap}（${r.how === 'touch' ? '看到合起來' : '途中追丟'}）${detail}${pinchNote}`,
        pl || pr ? 'warn' : 'hit',
      );
    } else {
      count.near++;
      log(`沒算：${detail}（門檻：速度 ${clapCfg.speed}、靠近 ${clapCfg.travel}）`);
    }
    renderCounts();
  }

  const open = (n: number | null) => (n ?? 0) >= 4;
  const poseOk =
    L.seen &&
    R.seen &&
    !L.pinched &&
    !R.pinched &&
    (!opts.needOpen || (open(L.fingers) && open(R.fingers)));
  if (press.frame(t, palms, poseOk, pressCfg)) {
    count.press++;
    flash('press');
    log(`往下壓 #${count.press}`, 'hit');
    renderCounts();
  }

  fpsFrames++;
  if (t - fpsSince >= 1000) {
    fps = Math.round((fpsFrames * 1000) / (t - fpsSince));
    fpsFrames = 0;
    fpsSince = t;
  }
  const side = (name: string, h: typeof L) =>
    `${name} ${h.seen ? (h.pinched ? '<b>捏著</b>' : `張 ${h.fingers ?? '–'} 指`) : '沒看到'}`;
  $('live').innerHTML =
    `看到 <b>${result.landmarks.length}</b> 隻手　每秒算 <b>${fps}</b> 格（${delegate}）<br />` +
    `兩手距離 <b>${clap.gap === null ? '–' : clap.gap.toFixed(1)}</b> 手掌　` +
    `往下 <b>${press.travel.toFixed(1)}</b> 手掌<br />` +
    `${side('左手', L)}　${side('右手', R)}`;

  // 關節點和手掌中心（畫布跟影像一起用 CSS 鏡像）
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  for (const lm of result.landmarks) {
    ctx.fillStyle = '#b9a8ff';
    for (const p of lm) ctx.fillRect(p.x * overlay.width - 2, p.y * overlay.height - 2, 4, 4);
  }
  if (result.landmarks.length === 2) {
    const [a, b] = result.landmarks.map((lm) => palmCenter(lm));
    if (a && b) {
      ctx.strokeStyle = (clap.gap ?? 9) <= clapCfg.closeGap ? '#e0a070' : '#fcfaf2';
      ctx.lineWidth = 2;
      ctx.beginPath();
      // palmCenter 回的是鏡像後的 x，畫布本身已經鏡像，所以翻回來
      ctx.moveTo((1 - a.x) * overlay.width, a.y * overlay.height);
      ctx.lineTo((1 - b.x) * overlay.width, b.y * overlay.height);
      ctx.stroke();
    }
  }
}

// ───────────── 開攝影機 ─────────────

let delegate: 'GPU' | 'CPU' = 'GPU';
let started = false;

async function loadLandmarker(): Promise<HandLandmarker> {
  const fileset = { wasmLoaderPath, wasmBinaryPath };
  const make = (d: 'GPU' | 'CPU') =>
    HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL, delegate: d },
      runningMode: 'VIDEO',
      numHands: 2,
    });
  try {
    return await make('GPU');
  } catch {
    delegate = 'CPU';
    return make('CPU');
  }
}

$('cam').onclick = async () => {
  if (started) return;
  started = true;
  $('status').textContent = '開啟攝影機、載入手勢模型中…（第一次要連網，約幾秒）';
  try {
    // 跟 04 一樣的相機設定，量到的才是 04 會遇到的狀況
    const [stream, landmarker] = await Promise.all([
      navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, frameRate: { ideal: 60 }, facingMode: 'user' },
        audio: false,
      }),
      loadLandmarker(),
    ]);
    video.srcObject = stream;
    await video.play();
    overlay.width = video.videoWidth || 640;
    overlay.height = video.videoHeight || 480;
    $('status').textContent = '';
    $('cam').classList.add('on');
    $('cam').textContent = '攝影機開著';
    const tick = (now: number) => {
      onVideoFrame(landmarker, now);
      video.requestVideoFrameCallback(tick);
    };
    video.requestVideoFrameCallback(tick);
  } catch (err) {
    console.error(err);
    started = false;
    $('status').textContent = `開不起來：${err instanceof Error ? err.message : String(err)}`;
  }
};
