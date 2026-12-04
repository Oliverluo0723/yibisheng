import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { loadAllLeaves } from '../../src/brushes/leaves';
import { type PenSample, SpringPen } from '../../src/brushes/pen';
import { type NipponColor, PALETTES } from '../../src/color/nippon';
import { ARC_HEAT_BUMP, arcGrowth, arcLevel } from '../../src/growth/arc';
import { type Growth3DEvent, Plant3D, type V3 } from '../../src/growth/branching3d';
import { hashString, mulberry32 } from '../../src/growth/rng';
import { planGrass, planLilac, planLily, planStock } from '../../src/growth/species3d';
import {
  PlantSweep,
  PlantWither,
  type SweepOpts,
  sweepTargets,
  WitherClock,
} from '../../src/growth/wither';
import { GRAB_PITCH, GRAB_YAW } from '../../src/input/grabSpin';
import { HandControls } from '../../src/input/handControls';
import {
  type Backdrop,
  backdropFromFile,
  disposeBackdrop,
  loadBackdrop,
} from '../../src/render/backdrop';
import { dollyOffset, orbitOffset } from '../../src/render/orbit';
import {
  canCapture,
  capturePixelRatio,
  formatElapsed,
  mergeStreams,
  pickFormat,
  VideoCapture,
} from '../../src/render/videoCapture';
import { type BotanicaEngine, createBotanicaEngine, Loader } from '../../src/sound/botanica';
import { type CaptureTap, openCaptureTap } from '../../src/sound/captureTap';
import type { SoundEngine, WitherEvent } from '../../src/sound/engine';
import { createRitualEngine, type RitualEngine } from '../../src/sound/ritual';
import { Heat } from '../../src/sound/theory/heat';
import { WebAudioEngine } from '../../src/sound/webaudio';
import { analyzeGesture, type Gesture, type GestureSample } from '../../src/strokes/gesture';
import type { Thumb } from '../../src/ui/panels';
import { BG_PAPER, BG_SAMPLES, BG_USER } from '../02-brushes/backgrounds';
import { Atmosphere } from './atmosphere';
import { applyPerformPreset, defaultPen, defaultState } from './defaults';
import { updateDeform } from './deform';
import { Effects, followGain } from './effects';
import {
  buildFollowPlan,
  type FollowPlan,
  followCameraAt,
  followPose,
  type Pose,
  playEnd,
  settleWeight,
} from './followCam';
import { BG_SOLID, createUI, SPECIES, type State } from './panel';
import {
  type PerfData,
  type PerfEvent,
  type PerfInput,
  type PerformanceFile,
  PerformanceRecorder,
  parsePerformance,
  type SettingsSnapshot,
  type StrokeStart,
} from './performance';
import { onEnterPerform } from './performMode';
import { type LeafTex, makeLeafTextures, PlantView } from './plantView';
import { RecordComposite } from './recordComposite';
import { recordStatus, recordToggle, sameView, takesRecordKey, type ViewSize } from './recordUi';
import { applyGroups, cameraAt, groupsOf, sanitizeStart, Takeover, Timeline } from './replay';
import { heatLabel, soundKind, witherLeadMs } from './soundMode';
import { SoundProbe } from './soundProbe';
import { GrassView, type Grower, LILY_RED, LilacView, LilyView, StockView } from './species';
import { niceStep, StrokeGrid } from './strokeGrid';

/** 面板上所有能調的東西的預設值：見 defaults.ts */
const state: State = defaultState();
/** 重播時檔案裡一筆的葉、莖不對就用這組（預設值） */
const STROKE_FALLBACK = { leaf: defaultState().leaf, stem: defaultState().stem };
const ui = { palette: 0, color: 0, auto: false, autoNext: 0, hand: false };
const penParams = defaultPen();
const pen = new SpringPen(penParams);
// 聲音：原本＝三角波引擎（一直在）；Botanica 的「明」＝Botanica、「暗」＝ritual（見 soundMode.ts）。
// 兩個 Tone 引擎共用 Tone 的 Transport，而 Botanica 的靜音只把音量調 0、拍子照走，
// 所以同一時間只讓一個 Tone 引擎活著：換的時候舊的整個 dispose（Transport 停、歸 0），新建一個再 start。
// dispose 過的引擎不能再 start，所以每次換過去都是新的一個。
const basic = new WebAudioEngine(13);
/** 兩個 Tone 引擎共用的素材：明暗來回切不用每次重載、重新解碼 */
const samples = new Loader();
type ToneSound =
  | { kind: 'botanica'; engine: BotanicaEngine }
  | { kind: 'ritual'; engine: RitualEngine };
/** 現在活著的 Tone 引擎；原本、或還沒互動過時是 null */
let tone: ToneSound | null = null;
let audioStarted = false;
/** 正在換引擎（等新的 start 完）：這段時間再呼叫 syncEngine 不重入，換完會再對一次 */
let switching = false;
const engine = (): SoundEngine => tone?.engine ?? basic;
/** 「暗」的 ritual 引擎（喉音、拍手退到無聲、熱度條的層與型只有它有） */
const ritual = (): RitualEngine | null => (tone?.kind === 'ritual' ? tone.engine : null);
/** 畫面聽聲音（音量與低中高三段），給畫面處理跟；聲音起來後才接上 */
const probe = new SoundProbe();
/** 把面板上的聲音設定推給引擎；Tone 引擎在關聲音時整個靜音（拍子照走，樹的格子才會跟著長） */
function syncSound() {
  basic.setVolume(state.sound.volume);
  const t = tone?.engine;
  if (!t) return;
  // 往上到層 3 的門檻和畫面的翻面門檻是同一個
  state.sound.ritual.layers.l3 = state.arc.threshold;
  t.applyParams();
  t.setVolume(state.sound.volume);
  t.setMuted(!state.sound.enabled);
}

/** 面板現在要的 Tone 引擎；原本是 null */
function wantedTone(): ToneSound['kind'] | null {
  const k = soundKind(state.sound);
  return k === 'basic' ? null : k;
}

function makeTone(kind: ToneSound['kind']): ToneSound {
  if (kind === 'botanica') {
    return { kind, engine: createBotanicaEngine(state.sound.botanica, { loader: samples }) };
  }
  state.sound.ritual.layers.l3 = state.arc.threshold;
  return { kind, engine: createRitualEngine(state.sound.ritual, { loader: samples }) };
}

/**
 * 讓活著的 Tone 引擎＝面板選的那個（設計 §4.1）。還沒互動過（瀏覽器還不讓出聲）就不建。
 * 舊的要等它 start 完才 dispose：start 到一半 dispose，start 之後還是會把拍子排上去，變成看不見的引擎。
 */
async function syncEngine(): Promise<void> {
  if (!audioStarted || switching) return;
  switching = true;
  try {
    for (;;) {
      const want = wantedTone();
      if ((tone?.kind ?? null) === want) break;
      tone?.engine.dispose();
      tone = null;
      if (!want) break;
      const next = makeTone(want);
      tone = next;
      syncSound();
      adoptPlants(next);
      await next.engine.start();
    }
  } catch (err) {
    console.error(err);
  } finally {
    switching = false;
  }
  syncSound();
}
let leafTex: LeafTex[] = [];
const backdrops = new Map<string, Backdrop>();
/**
 * 畫面自己的熱度（草稿）：和聲音引擎同一套衰減，但權重不同（筆重、枝葉輕，見 ARC_HEAT_BUMP），
 * 也不受聲音開關影響。放開一筆、長出一枝、一片葉都加一點；停手後以半衰期退。
 */
const heat = new Heat({ halfLifeMs: state.arc.halfLifeMs });
/** 枯的時鐘：停手夠久、熱度夠低才走；每株從出生算，掉了的不回來。重播開始時換一個新的（見 wipeScene） */
let witherClock = new WitherClock();
// 除錯：在 console 看熱度、乾燥時鐘、現在的聲音引擎（window.__exp04.sound.kind / .engine）
Object.assign(window as unknown as Record<string, unknown>, {
  __exp04: {
    heat,
    get witherClock() {
      return witherClock;
    },
    probe,
    basic,
    get sound() {
      return tone;
    },
  },
});

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const status = (msg: string) => {
  $('status').textContent = msg;
};
const palette = () => PALETTES[ui.palette] ?? (PALETTES[0] as (typeof PALETTES)[number]);

// ---------- three.js 場景 ----------
// 不開 preserveDrawingBuffer（開了有些平台每一格要多抄一次畫面）；存圖改在畫完那一格當下抓，見 save
const renderer = new THREE.WebGLRenderer({ antialias: true });
const normalRatio = () => Math.min(2, window.devicePixelRatio);
renderer.setPixelRatio(normalRatio());
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.01, 100);
const HOME = new THREE.Vector3(0, 0.25, 4.2);
camera.position.copy(HOME);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0, 0);
// 左鍵留給畫畫；旋轉改用鍵盤 E / Q（見 stepOrbit）；中鍵 / 滾輪縮放
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: null };
// 觸控：單指留給畫畫；雙指＝轉（兩指一起移）與縮放（捏）
controls.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE };
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 1;
controls.maxDistance = 12;
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
let lastInteract = -1e9;
controls.addEventListener('start', () => {
  lastInteract = performance.now();
});
controls.addEventListener('end', () => {
  lastInteract = performance.now();
});

const hemi = new THREE.HemisphereLight(0xfff6e8, 0x6b6150, 1.6);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
sun.position.set(2.5, 4, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -3;
sun.shadow.camera.right = 3;
sun.shadow.camera.top = 3;
sun.shadow.camera.bottom = -3;
sun.shadow.bias = -0.0005;
scene.add(sun);

const GROUND_Y = -1.25;
const groundMat = new THREE.ShadowMaterial({ opacity: state.view.shadow });
const ground = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), groundMat);
ground.rotation.x = -Math.PI / 2;
ground.position.y = GROUND_Y;
ground.receiveShadow = true;
scene.add(ground);

// 「紙」背景的空間：天、遠山、地、浮塵（選了圖片 / 影片時藏起來）
const atmosphere = new Atmosphere(GROUND_Y);
scene.add(atmosphere.group);

// 畫的時候包住這一筆的網格與座標（見 strokeGrid.ts）
const grid = new StrokeGrid(document.body);
scene.add(grid.group);
/** 一格在螢幕上大約幾個像素（下筆那一刻的遠近） */
const GRID_CELL_PX = 24;

// 畫面處理（試玩版）：全部關掉時等於沒有，見 effects.ts
const effects = new Effects(renderer, scene, camera);

let bgKey = '';
function applyLook() {
  // 純色：一整片自己挑的顏色，沒有天、遠山、草；霧也跟著這個顏色
  const solid = state.bg.choice === BG_SOLID;
  const paper = new THREE.Color(solid ? state.bg.solid : palette().paper.hex);
  const b = state.bg.choice === BG_PAPER || solid ? undefined : backdrops.get(state.bg.choice);
  // 背景只有在換了背景、換了紙或換了純色的顏色時才重建（拉滑桿不用）
  const key = `${state.bg.choice}|${ui.palette}|${b ? 1 : 0}|${solid ? state.bg.solid : ''}`;
  atmosphere.setParams(state.space);
  if (key === bgKey) {
    scene.fog = state.view.fog > 0 ? new THREE.FogExp2(paper, state.view.fog) : null;
    groundMat.opacity = state.view.shadow;
    controls.autoRotateSpeed = state.view.rotateSpeed;
    return;
  }
  bgKey = key;
  if (b) {
    const tex =
      b.el instanceof HTMLVideoElement ? new THREE.VideoTexture(b.el) : new THREE.Texture(b.el);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    const old = scene.background;
    if (old instanceof THREE.Texture) old.dispose();
    scene.background = tex;
    fitBackground();
  } else {
    const old = scene.background;
    if (old instanceof THREE.Texture) old.dispose();
    scene.background = paper;
  }
  scene.fog = state.view.fog > 0 ? new THREE.FogExp2(paper, state.view.fog) : null;
  groundMat.opacity = state.view.shadow;
  controls.autoRotateSpeed = state.view.rotateSpeed;
  atmosphere.setPalette(palette().paper.hex, palette().grain, palette().dark);
  atmosphere.group.visible = b === undefined && !solid;
  // 介面的深淺：純色看那個顏色本身暗不暗，其餘跟著紙
  const hsl = paper.getHSL({ h: 0, s: 0, l: 0 });
  document.body.classList.toggle('dark', solid ? hsl.l < 0.45 : palette().dark);
  document.body.classList.toggle('media', b !== undefined);
  document.body.style.background = `#${paper.getHexString()}`;
}

/**
 * three.js 會把背景圖硬撐滿整個畫面（會變形）；改成 cover：保持比例、裁掉多的部分。
 * 影片的尺寸要等第一格載入後才知道，所以每次換背景、縮放視窗都重算。
 */
function fitBackground() {
  const tex = scene.background;
  if (!(tex instanceof THREE.Texture)) return;
  const el = tex.image as HTMLImageElement | HTMLVideoElement | undefined;
  const iw = el instanceof HTMLVideoElement ? el.videoWidth : (el?.naturalWidth ?? 0);
  const ih = el instanceof HTMLVideoElement ? el.videoHeight : (el?.naturalHeight ?? 0);
  if (!iw || !ih) return;
  const screen = window.innerWidth / window.innerHeight;
  const image = iw / ih;
  tex.matrixAutoUpdate = true;
  if (image > screen) {
    tex.repeat.set(screen / image, 1);
    tex.offset.set((1 - screen / image) / 2, 0);
  } else {
    tex.repeat.set(1, image / screen);
    tex.offset.set(0, (1 - image / screen) / 2);
  }
}

// ---------- 植物 ----------
/** 現場正在畫的這一筆：筆尖、對準鏡頭的面、平均方向這些輸入的狀態；場景那邊的資料在 strokes.get(no) */
type Drawing = {
  /** 這一筆的編號（strokes、items 用它認） */
  no: number;
  last: PenSample;
  lastWorld: V3;
  lifted: boolean;
  tx: number;
  ty: number;
  /** 這一格畫在哪個面上（每一格重新對準鏡頭：邊畫邊轉，筆跡就變成立體的線） */
  plane: THREE.Plane;
  /** 整筆的平均方向（朝鏡頭，歸一化），長的時候芽往它的正反方向偏 */
  normal: V3;
  /** 每一格的面法線加總（算平均用） */
  normalSum: V3;
  worldPerPx: number;
  /** 這一筆是手畫的（手不見、關掉手勢時要收筆；滑鼠畫的不管） */
  byHand: boolean;
};
let drawing: Drawing | null = null;
/** 一筆在場景裡的資料（現場和重播共用）；放開前的主幹點、筆速樣本都在這裡 */
type StrokeScene = {
  no: number;
  view: PlantView;
  /** 這一筆要長什麼（SPECIES 的索引） */
  kind: number;
  color: THREE.Color;
  points: V3[];
  /** 每幀的筆速（0..1），放開後交給聲音分析手勢 */
  samples: GestureSample[];
};
const strokes = new Map<number, StrokeScene>();
/** 現場的記錄器：現場做的每件事都記一筆（下筆、線段、設定、鏡頭…），可以存成檔重播 */
const recorder = new PerformanceRecorder();
recorder.reset(groupsOf(state, ui.palette));
/** 每一筆：畫出來的主莖（PlantView）+ 放開後長出的東西 */
/** voice = 這株的植物名，聲音引擎用它決定「一種植物一種聲音」 */
type Item = {
  /** 這一筆的編號（= strokes 的 key） */
  no: number;
  /** 下筆了、還沒放開長出來（sceneFinish 之前）：一拍枯園不算在場 */
  open: boolean;
  view: PlantView;
  grower?: Grower;
  wasAlive?: boolean;
  voice?: string;
  /** 押花樹才有：這株的枯（從出生時的乾燥時間算起） */
  wither?: PlantWither;
  /** 這株的識別（= 種子），聲音用它認出是哪一株 */
  id?: number;
  /** 上次告訴聲音的枯進度 */
  witherSent?: number;
  /** 放開那一筆的手勢：換聲音引擎時照它重新登記（id 就是種子） */
  gesture?: Gesture;
  /** 一拍枯園掃到了這株：停止生長，從當時的枯度走到 1 */
  sweep?: PlantSweep;
  /** 手畫的、什麼時候下筆（performance.now）：拍手連帶的筆要收回時用 */
  byHand?: boolean;
  downAt?: number;
};
let items: Item[] = [];

/** 正在重播的這一場（見「重播」那一段）；沒在重播是 null */
type Replay = {
  timeline: Timeline;
  data: PerfData;
  startAt: number;
  takeover: Takeover;
  mp4: boolean;
  /** 最近一次照記錄套上的形狀類（套完之後 state 的樣子）：形狀類一律照記錄，看的人改了就套回去 */
  shape: unknown;
  /** 錄影是這次重播自己開的、還在錄：停止重播時只停這一個 */
  ownsRecording: boolean;
  /** 跟筆鏡頭用：每一筆的下筆、放開、筆尖路徑（followCam.ts） */
  follow: FollowPlan;
};
let replay: Replay | null = null;
/**
 * 重播中途停下時鏡頭還推近著：用 outSec 緩緩退回記錄的鏡頭，退完才交還 OrbitControls
 * （不然注視點停在那一筆上，之後自轉、轉鏡頭、下筆的面都繞著它）。
 * base＝停下那一刻記錄的鏡頭；focus、w0＝停下那一刻的焦點與推近程度；done＝退完時狀態列說的話。
 * outSec、push 也在停下那一刻定住：退的途中拉滑桿不會讓鏡頭跳。
 */
let settling: {
  base: Pose;
  focus: V3 | null;
  w0: number;
  outSec: number;
  push: number;
  startAt: number;
  done: string;
} | null = null;
/** startReplay 正在等聲音、葉子、錄影起來（還沒開始播）：這段時間也不收畫、復原、清空 */
let replayStarting = false;
/** 重播中（或正要開始）：畫、轉鏡頭、復原、清空、全枯、換種類都不理 */
const replayBusy = () => replay !== null || replayStarting || settling !== null;
/** 表演模式（全螢幕）：重播、存檔、打開演出檔只在這裡 */
const inPerform = () => Boolean(document.fullscreenElement);
/** 現在這一場是不是在表演模式裡開始的（進表演模式、在表演模式裡清空或打開檔案）；開頁面時不是 */
let recordedInPerform = false;
/** 狀態列的提示要留著幾秒，重播的計時先不蓋掉它（performance.now） */
let replayNoteUntil = 0;
function replayNote(msg: string) {
  status(msg);
  replayNoteUntil = performance.now() + 4000;
}
/** 重播中擋下一個動作時呼叫：回 true＝擋下了（狀態列說明） */
function blockedInReplay(): boolean {
  if (!replayBusy()) return false;
  replayNote(
    settling ? '鏡頭退回中，等它退完再操作' : '重播中不能畫、復原、清空、全枯（先停止重播）',
  );
  return true;
}

status('葉片素材載入中…');
/** 葉子貼圖載完（或載入失敗）時 resolve：重播、打開檔案要等它，失敗也放行（狀態列已經說了） */
const leavesReady: Promise<void> = loadAllLeaves()
  .then((sprites) => {
    leafTex = makeLeafTextures(sprites);
    status('');
  })
  .catch((err) => {
    console.error(err);
    status('葉片素材載入失敗（看 console）');
  });

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function screenToPlane(px: number, py: number, plane: THREE.Plane): V3 | null {
  ndc.set((px / window.innerWidth) * 2 - 1, -(py / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hit = new THREE.Vector3();
  return raycaster.ray.intersectPlane(plane, hit) ? { x: hit.x, y: hit.y, z: hit.z } : null;
}

function pickColor(): NipponColor {
  const inks = palette().inks;
  const c = ui.auto ? inks[ui.autoNext++ % inks.length] : inks[ui.color];
  return c ?? (inks[0] as NipponColor);
}

let mouseX = 0;
let mouseY = 0;
/** 正在畫的那根手指（或滑鼠）；別的指標動了不算 */
let drawPointer: number | null = null;
renderer.domElement.addEventListener('pointermove', (e) => {
  if (drawing?.byHand && !drawing.lifted) return; // 手在畫，滑鼠別搶
  if (drawPointer !== null && e.pointerId !== drawPointer) return;
  mouseX = e.clientX;
  mouseY = e.clientY;
});

/** 現在正對鏡頭、穿過注視點的那個面，和那個面上一個螢幕像素有多長 */
/** viewH：換算像素用的畫面高度（重播時用錄的時候的高度，格子大小才一樣） */
function facingPlane(viewH = window.innerHeight) {
  const normal = new THREE.Vector3();
  camera.getWorldDirection(normal).negate();
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, controls.target);
  const dist = camera.position.distanceTo(controls.target);
  const worldPerPx = (2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / viewH;
  return { normal, plane, worldPerPx };
}

/**
 * 第一次互動（下筆、按錄影）時把聲音起起來：瀏覽器規定要等使用者手勢。
 * 回傳的 promise 在原本的引擎起來後 resolve（錄影要拿它的輸出）；重複呼叫沒關係
 */
let basicStarted: Promise<void> | null = null;
function startAudio(): Promise<void> {
  if (!audioStarted) {
    audioStarted = true;
    basicStarted = basic.start();
    void syncEngine().then(() => probe.start());
  }
  return basicStarted ?? Promise.resolve();
}

// ---------- 對場景做的事 ----------
// 現場（beginDraw、stepDrawing…）和重播都只透過這組函式動場景：這裡不讀 drawing、筆尖、滑鼠，
// 要的東西都從參數和 strokes.get(no) 來。

/** 網格底下那行字的開頭：種類、主幹點數 */
const gridNote = (st: StrokeScene) => `${SPECIES[st.kind]?.name ?? ''} · ${st.points.length} 點`;

/** 下筆：開一株 PlantView、放進 items 與 strokes、網格從這裡開始 */
/** viewH：格子大小照哪個畫面高度算（重播時傳錄的時候的高度；換了視窗大小格子也一樣） */
function sceneBegin(s: StrokeStart, viewH = window.innerHeight): void {
  const color = new THREE.Color(s.color);
  const view = new PlantView(color, leafTex, s.leaf, s.stem);
  view.groundY = GROUND_Y;
  scene.add(view.group);
  items.push({ no: s.no, open: true, view, byHand: s.byHand, downAt: performance.now() });
  strokes.set(s.no, { no: s.no, view, kind: s.kind, color, points: [s.start], samples: [] });
  // 格子大小照下筆這一刻的遠近（重播時鏡頭這一刻也在同一個位置）
  grid.begin(camera, controls.target, niceStep(GRID_CELL_PX * facingPlane(viewH).worldPerPx));
}

/** 一段莖 a → b（半徑 r）；main＝放開前畫的，算進主幹的點（收筆漸細那段不算） */
function sceneSegment(no: number, a: V3, b: V3, r: number, main: boolean): void {
  const st = strokes.get(no);
  if (!st) return;
  grid.track(b, gridNote(st));
  st.view.addStem(a, b, r);
  if (main) st.points.push(b);
}

/** 這一格的筆速（0..1，放開前才有） */
function sceneSpeed(no: number, v: number): void {
  const st = strokes.get(no);
  if (!st) return;
  witherClock.activity(performance.now());
  st.samples.push({ t: performance.now(), speed: v });
  // 暗：筆按著在畫，喉音跟著筆速張開
  ritual()?.penMove(v);
}

/** 放開（之後是收筆漸細） */
function sceneLift(_no: number): void {
  ritual()?.penUp();
}

/**
 * 長出來（收筆漸細結束，或復原、清空、下一筆時還沒收完的那一筆）。
 * seed、heat（那一刻的熱度）、grow（有沒有開生長）、normal（整筆的平均方向）由呼叫的人給：
 * 現場當下量，重播用記下來的，長的量才會一樣。
 */
function sceneFinish(
  no: number,
  f: { seed: number; heat: number; grow: boolean; normal: V3 },
): void {
  const st = strokes.get(no);
  const item = items.find((x) => x.no === no);
  if (item) item.open = false;
  // 復原、清空時還按著的筆：喉音也收
  ritual()?.penUp();
  grid.commit();
  if (!f.grow || !st || st.points.length < 2) return;
  if (!item) return;
  const seed = f.seed;
  const rng = mulberry32(seed);
  const now = performance.now();
  const sp = state.species;
  const tint = sp.useSwatch ? st.color : undefined;
  const fp = { density: sp.density, height: sp.height };
  item.voice = SPECIES[st.kind]?.name;
  item.id = seed;
  const info = { id: seed, gesture: analyzeGesture(st.samples) };
  item.gesture = info.gesture;
  // 這一筆算進熱度；放開那一刻的熱度（f.heat）決定它長多少（押花樹）
  heat.add(now, ARC_HEAT_BUMP.plant);
  witherClock.activity(now);
  if (st.kind === 0) {
    const params = arcGrowth(state.growth, f.heat, state.arc);
    st.view.plant = new Plant3D(st.points, params, seed, f.normal);
    st.view.salt = seed;
    item.wither = new PlantWither(witherClock.seconds);
    engine().onPlantStart?.(seed, item.voice, info);
    if (arcLevel(f.heat, state.arc).burst) status('翻面：這一筆長滿');
    return;
  }
  let grower: Grower;
  if (st.kind === 1) grower = new GrassView(planGrass(st.points, fp, rng), now, tint);
  else if (st.kind === 2)
    grower = new LilyView(planLily(st.points, fp, rng), now, tint ?? new THREE.Color(LILY_RED));
  else if (st.kind === 4) grower = new LilacView(planLilac(st.points, fp, rng), now, tint);
  else grower = new StockView(planStock(st.points, fp, rng), now, tint);
  item.grower = grower;
  scene.add(grower.group);
  engine().onPlantStart?.(seed, item.voice, info);
}

/** 下筆（滑鼠左鍵或左手捏）：x、y 是螢幕像素；重播中不畫（回 false） */
function beginDraw(x: number, y: number, byHand = false): boolean {
  if (blockedInReplay()) return false;
  void startAudio();
  finishDrawing();
  mouseX = x;
  mouseY = y;
  // 畫在「穿過鏡頭注視點、正對鏡頭」的那個面上（之後每一格重新對準，見 stepDrawing）
  const { normal, plane, worldPerPx } = facingPlane();
  const start = screenToPlane(x, y, plane);
  if (!start) return false;
  const color = new THREE.Color(pickColor().hex);
  const no = recorder.nextNo;
  const s: StrokeStart = {
    no,
    start,
    kind: state.species.kind,
    color: `#${color.getHexString()}`,
    leaf: { ...state.leaf },
    stem: { ...state.stem },
    byHand,
  };
  // 形狀類剛改、250 ms 的比對還沒記到：先記，重播時這一筆才會用到一樣的值
  recorder.settings(groupsOf(state, ui.palette));
  sceneBegin(s);
  recorder.push({ type: 'down', s });
  const first = pen.reset(x, y);
  drawing = {
    no,
    last: first,
    lastWorld: start,
    lifted: false,
    tx: x,
    ty: y,
    plane,
    normal: { x: normal.x, y: normal.y, z: normal.z },
    normalSum: { x: normal.x, y: normal.y, z: normal.z },
    worldPerPx,
    byHand,
  };
  renderHud();
  return true;
}

/** 收筆：之後筆尖滑到 (x, y) 並漸細 */
function liftDraw(x: number, y: number) {
  if (!drawing || drawing.lifted) return;
  drawing.lifted = true;
  drawing.tx = x;
  drawing.ty = y;
  pen.lift();
  sceneLift(drawing.no);
  recorder.push({ type: 'lift', no: drawing.no });
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  // 第二根以後的手指：收掉正在畫的這一筆，不開新的（雙指交給 OrbitControls 轉與縮放）
  if (e.pointerType === 'touch' && !e.isPrimary) {
    if (drawPointer !== null) {
      drawPointer = null;
      liftDraw(mouseX, mouseY);
    }
    return;
  }
  if (e.button !== 0) return;
  if (beginDraw(e.clientX, e.clientY)) {
    drawPointer = e.pointerId;
    renderer.domElement.setPointerCapture(e.pointerId);
  }
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (e.pointerId !== drawPointer) return;
  drawPointer = null;
  if (e.button === 0) liftDraw(e.clientX, e.clientY);
});
// 系統打斷觸控（來電、手勢、捲動接手）＝收筆，停在最後的位置
renderer.domElement.addEventListener('pointercancel', (e) => {
  if (e.pointerId !== drawPointer) return;
  drawPointer = null;
  liftDraw(mouseX, mouseY);
});

// ---------- 手勢：左手捏＝畫，右手捏住拖＝轉、捏著推拉＝前後（流程在 src/input/handControls.ts，三頁共用） ----------
const hand = new HandControls({
  settings: state.hand,
  penDown: (x, y) => {
    const ok = beginDraw(x, y, true);
    if (ok) {
      mouseX = x;
      mouseY = y;
    }
    return ok;
  },
  penUp: (x, y) => {
    if (drawing?.byHand && !drawing.lifted) liftDraw(x, y);
  },
  // 像撥地球儀：手往右拉，植物正面往右走
  grab: (yaw, pitch) => orbitBy(yaw, pitch),
  grabGain: { x: -GRAB_YAW, y: GRAB_PITCH },
  // 右手捏著往螢幕推＝鏡頭往前、往回拉＝往後（跟滾輪一樣沿著視線走）
  push: (forward) => {
    dollyBy(forward);
    lastInteract = performance.now();
  },
  pushSettings: state.push,
  // 1–4 → 前四種；六 → 第五種（丁香）
  number: (n) => {
    if (replayBusy()) return;
    const kind = n === 6 ? 4 : n - 1;
    if (kind >= 0 && kind < SPECIES.length && state.species.kind !== kind) {
      state.species.kind = kind;
      renderHud();
      panel.refresh();
    }
  },
  // 拍手＝一拍枯園；這一下連帶的轉動 HandControls 已經轉回去了，筆在這裡收（枯下去本身就是回應，不另外顯示）
  clap: (since) => {
    if (replayBusy()) return;
    cancelHandStrokes(since);
    witherAll();
  },
  clapSettings: state.clap,
  status,
  help: '兩隻手：左手捏＝下筆、鬆開＝收筆；右手捏住拖＝轉畫面（「手」分頁打開「認推拉」後，捏著往螢幕推＝往前、往回拉＝往後）；右手比 1、2、3、4 半秒＝換植物，比六（拇指小指）＝丁香；拍手＝整園枯',
});

async function toggleHand() {
  const p = hand.toggle();
  ui.hand = hand.active;
  panel.refresh();
  await p;
  ui.hand = hand.active;
  panel.refresh();
}

/** 每個畫面格：慣性、游標；左手在畫時筆尖當滑鼠 */
function stepHand(now: number, dtMs: number) {
  const pen = hand.step(now, dtMs);
  if (hand.spinning) lastInteract = now;
  if (pen && drawing?.byHand && !drawing.lifted) {
    mouseX = pen.x;
    mouseY = pen.y;
  }
}

/** 現場的長出來：種子、熱度在這一刻量，交給 sceneFinish */
/** 收完一筆時長出來要的值（存檔時還在畫的那一筆也用這個，補在檔案結尾） */
function finishFields(d: Drawing) {
  const n = strokes.get(d.no)?.points.length ?? 0;
  return {
    seed: hashString(`${performance.now()}-${n}`),
    // 放開那一刻的熱度決定它長多少（押花樹）
    heat: heat.value(performance.now()),
    grow: state.grow.enabled,
    normal: d.normal,
  };
}

function finishDrawing() {
  const d = drawing;
  if (!d) return;
  drawing = null;
  // 形狀類剛改、250 ms 的比對還沒記到：先記，重播時這一筆才會用到一樣的值
  recorder.settings(groupsOf(state, ui.palette));
  const f = finishFields(d);
  sceneFinish(d.no, f);
  recorder.push({ type: 'finish', no: d.no, ...f });
}

function stepDrawing() {
  const d = drawing;
  if (!d) return;
  const st = strokes.get(d.no);
  if (!st) return;
  const s = d.lifted ? pen.step(d.tx, d.ty) : pen.step(mouseX, mouseY);
  // 每一格重新對準鏡頭：畫到一半轉畫面，筆跡跟著轉、變成立體的線
  const f = facingPlane();
  d.plane = f.plane;
  d.worldPerPx = f.worldPerPx;
  if (!d.lifted) {
    const v = Math.min(1, s.speed / penParams.maxSpeed);
    sceneSpeed(d.no, v);
    recorder.push({ type: 'speed', no: d.no, v });
    d.normalSum.x += f.normal.x;
    d.normalSum.y += f.normal.y;
    d.normalSum.z += f.normal.z;
    const len = Math.hypot(d.normalSum.x, d.normalSum.y, d.normalSum.z);
    if (len > 1e-6)
      d.normal = {
        x: d.normalSum.x / len,
        y: d.normalSum.y / len,
        z: d.normalSum.z / len,
      };
  }
  const w = screenToPlane(s.x, s.y, d.plane);
  if (w) {
    // 押花樹的主莖粗；草和花的那一筆只是細細的「種下去的線」
    const r = Math.max(0.0015, s.width * d.worldPerPx * (st.kind === 0 ? 0.35 : 0.1));
    const dx = w.x - d.lastWorld.x;
    const dy = w.y - d.lastWorld.y;
    const dz = w.z - d.lastWorld.z;
    if (Math.hypot(dx, dy, dz) > d.worldPerPx * 1.5) {
      const main = !d.lifted;
      sceneSegment(d.no, d.lastWorld, w, r, main);
      recorder.push({ type: 'seg', no: d.no, a: d.lastWorld, b: w, r, main });
      d.lastWorld = w;
    } else {
      // 不夠長、不成一段的這一格：網格的框照樣跟著筆尖走（只有現場有；重播只跟著成段的點，差不到一格）
      grid.track(w, gridNote(st));
    }
  }
  d.last = s;
  if (d.lifted && pen.done) finishDrawing();
}

// ---------- 背景 ----------
async function selectBackground(choice: string) {
  state.bg.choice = choice;
  panel.updateBackground();
  if (choice !== BG_PAPER && choice !== BG_SOLID && !backdrops.has(choice)) {
    const sample = BG_SAMPLES.find((x) => x.name === choice);
    if (!sample) return;
    status(`背景載入中：${choice}…`);
    try {
      backdrops.set(choice, await loadBackdrop(sample.src, sample.kind, sample.name));
      status('');
    } catch (err) {
      console.error(err);
      status(`背景載入失敗：${choice}`);
      return;
    }
  }
  for (const b of backdrops.values()) {
    if (b.el instanceof HTMLVideoElement) {
      if (b.name === choice || (choice === BG_USER && b === backdrops.get(BG_USER)))
        void b.el.play().catch(() => {});
      else b.el.pause();
    }
  }
  applyLook();
}

async function useFile(file: File) {
  try {
    const b = await backdropFromFile(file);
    disposeBackdrop(backdrops.get(BG_USER));
    backdrops.set(BG_USER, b);
    await selectBackground(BG_USER);
  } catch (err) {
    status(err instanceof Error ? err.message : String(err));
  }
}

function backgroundThumbs(): Thumb[] {
  const user = backdrops.get(BG_USER);
  return [
    { label: BG_PAPER, kind: 'color', src: palette().paper.hex },
    { label: BG_SOLID, kind: 'color', src: state.bg.solid },
    ...BG_SAMPLES.map((x) => ({ label: x.name, kind: x.kind, src: x.src })),
    ...(user?.objectUrl ? [{ label: BG_USER, kind: user.kind, src: user.objectUrl }] : []),
  ];
}

window.addEventListener('dragover', (ev) => ev.preventDefault());
/** 拖進來的是演出檔（.json）：看副檔名或 type */
const isPerformanceFile = (f: File) =>
  f.name.toLowerCase().endsWith('.json') || f.type === 'application/json';
window.addEventListener('drop', (ev) => {
  ev.preventDefault();
  const file = ev.dataTransfer?.files[0];
  if (!file) return;
  if (isPerformanceFile(file)) {
    if (inPerform()) void openPerformance(file);
    else status('演出檔要在表演模式裡打開：先按 F');
  } else void useFile(file);
});

// ---------- 動作 ----------
/** 這株從畫面上拿掉了：俳句的合唱也要知道，不然會留下看不見卻一直響的樹 */
function removedFromScene(it: Item) {
  if (it.id !== undefined) engine().onPlantRemove?.(it.id);
}
/** 拿掉一株（復原、拍手連帶的筆收回）：從畫面、聲音、items 與 strokes 拿掉 */
function sceneRemove(no: number): void {
  strokes.delete(no);
  const i = items.findIndex((it) => it.no === no);
  const it = items[i];
  if (!it) return;
  items.splice(i, 1);
  // 現場的復原、拍手收筆在這之前都已經清過網格；重播沒有那一步，這裡也清（清兩次一樣）
  grid.clear();
  it.view.dispose();
  it.grower?.dispose();
  removedFromScene(it);
}
function undo() {
  finishDrawing();
  grid.clear();
  const last = items[items.length - 1];
  if (!last) return;
  sceneRemove(last.no);
  recorder.push({ type: 'remove', no: last.no });
}
function clear() {
  finishDrawing();
  grid.clear();
  for (const it of items) {
    it.view.dispose();
    it.grower?.dispose();
    removedFromScene(it);
  }
  items = [];
  strokes.clear();
  // 清空＝新的一場（reset 之前不記任何東西）
  recorder.reset(groupsOf(state, ui.palette));
  recordedInPerform = inPerform();
}
/** 這株現在枯到幾成（四種花草看自己的 wilt，押花樹和沒長東西的線看 view） */
function witherOf(it: Item): number {
  return it.grower ? it.grower.wilt.value : it.view.wither;
}

/** 這株長到幾成（0..1）：押花樹看年齡 ÷ 生命（自己長完了就是 1），四種花草看自己的 grown */
function grownOf(it: Item, now: number): number {
  if (it.grower) return it.grower.grown(now);
  const p = it.view.plant;
  if (!p) return 0;
  return p.alive || it.sweep ? Math.min(1, p.age / p.params.life) : 1;
}

/**
 * 換到新的 Tone 引擎時，畫面上還活著的植物照原本的種子與手勢安靜登記過去（設計 §4.1）：
 * 不算一筆（不會因為切換就從無聲出來）、格子補到它已經長到的程度，再照現在的枯度熄格。
 */
function adoptPlants(t: ToneSound) {
  const now = performance.now();
  for (const it of items) {
    if (it.id === undefined || !it.gesture) continue;
    const w = witherOf(it);
    if (w >= 1) continue;
    const grown = grownOf(it, now);
    if (t.kind === 'ritual') t.engine.adoptPlant(it.id, it.id, it.gesture, grown, w);
    else t.engine.adoptPlant(it.id, it.id, it.gesture, grown, w, it.voice);
    it.witherSent = w;
  }
}

/**
 * 一拍枯園（拍手、K、面板鈕）：在場的每一株停止生長，空一拍、錯開起步，幾秒內枯完；
 * 熱度歸零，鋼琴、推高跟著退（聲音那邊每格吃這份熱度），下一筆從冷的開始。
 * 暗（ritual）：音樂先收——下一個小節線直接退到無聲，再空一拍才開始枯（拍手設計的順序）。
 * 正在畫、還沒長的那一筆（open）不算在場（放開後從 0 開始）。空的、或已經全枯（或都正在枯）：什麼都不做。
 * 回傳有沒有真的做。
 */
function sceneWitherAll(): boolean {
  const now = performance.now();
  const present = items.filter((it) => !it.open);
  const targets = sweepTargets(
    present.map((it) => ({
      wither: witherOf(it),
      swept: it.sweep !== undefined,
    })),
  );
  if (targets.length === 0) return false;
  // 先問離小節線多久，再叫它收：起步延遲＝到那個小節線＋一拍
  const opts: SweepOpts = {
    leadMs: witherLeadMs(tone?.kind ?? 'basic', tone?.engine ?? null),
    staggerMs: state.wither.clapStaggerSec * 1000,
    durationMs: state.wither.clapSec * 1000,
  };
  for (const i of targets) {
    const it = present[i];
    if (!it) continue;
    it.sweep = new PlantSweep(witherOf(it), now, it.id ?? hashString(`sweep-${i}`), opts);
    it.view.stopGrowing();
    it.grower?.stopGrowing(now);
    // 停止生長不是「長完」：不響長完的那一聲
    it.wasAlive = false;
  }
  ritual()?.fade();
  heat.reset(now);
  heatShown = -1;
  return true;
}
/** 一拍枯園（拍手、K、面板鈕）：見 sceneWitherAll */
function witherAll(): boolean {
  const did = sceneWitherAll();
  if (did) recorder.push({ type: 'witherAll' });
  return did;
}

/**
 * 拍手連帶的筆：拍的時候兩手轉成側面，可能被當成「捏」而下筆。
 * 手畫的、下筆時間在 since 之後的，整株拿掉（不留植物、不留網格）；滑鼠畫的不動。
 */
function cancelHandStrokes(since: number) {
  const stray = items.filter((it) => it.byHand && (it.downAt ?? Number.NEGATIVE_INFINITY) >= since);
  if (stray.length === 0) return;
  const d = drawing;
  if (d && stray.some((it) => it.no === d.no)) {
    // 正在畫的那一筆也在裡面：不長出來，喉音收掉
    drawing = null;
    sceneLift(d.no);
    recorder.push({ type: 'lift', no: d.no });
  }
  grid.clear();
  for (const it of stray) {
    sceneRemove(it.no);
    recorder.push({ type: 'remove', no: it.no });
  }
}

/** 畫布的內容只在畫完的那一格讀得到，所以存圖是記一筆、由主迴圈在下一格畫完後抓（captureFrame） */
let saveRequested = false;
function save() {
  saveRequested = true;
}
function captureFrame() {
  renderer.domElement.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `04-空間-${Date.now()}.png`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
}
// ---------- 錄影 ----------
// 畫布的串流＋聲音（Tone 的總輸出和原本的引擎混成一條），交給 MediaRecorder。設計見
// docs/superpowers/specs/2026-11-28-exp04-record-mp4-design.md
const capture = new VideoCapture();
const composite = new RecordComposite();
let tap: CaptureTap | null = null;
let recExt: 'mp4' | 'webm' = 'mp4';
/** 開始或停止做到一半：這段時間的 V 不理 */
let recBusy = false;
/** 錄影中畫布用的 pixel ratio；沒在錄是 null */
let recordRatio: number | null = null;
/** 上次按鈕上顯示的秒數（變了才更新） */
let recShownSec = -1;

/** 畫布、效果的緩衝用這個 pixel ratio、鋪滿視窗 */
function applyCanvasSize(ratio: number) {
  renderer.setPixelRatio(ratio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  effects.setPixelRatio(ratio);
  effects.setSize(window.innerWidth, window.innerHeight);
}

function toggleRecord() {
  if (recBusy) return;
  if (recordToggle({ recording: capture.recording, pending: recordRatio !== null }) === 'stop')
    void stopRecord();
  else void startRecord();
}

/** 現在的視窗大小與像素比（開始錄時記一份，resize 時比對） */
const viewNow = (): ViewSize => ({
  w: window.innerWidth,
  h: window.innerHeight,
  dpr: window.devicePixelRatio,
});
/** 開始錄時的視窗；沒在錄是 null */
let recView: ViewSize | null = null;

/** 收掉錄影用的東西、畫布放回平常的大小（同步做完，resize 才接得下去） */
function endRecordState() {
  recordRatio = null;
  recView = null;
  applyCanvasSize(normalRatio());
  tap?.dispose();
  tap = null;
  document.body.classList.remove('recording');
  recShownSec = -1;
  panel.setRecording(null);
}

async function startRecord() {
  recBusy = true;
  try {
    const format = pickFormat((m) => MediaRecorder.isTypeSupported(m));
    if (!format) {
      status('這個瀏覽器不能錄影');
      return;
    }
    recExt = format.ext;
    await startAudio();
    const extra = basic.outputStream();
    tap = await openCaptureTap(extra ? [extra] : []);
    recordRatio = capturePixelRatio(
      window.innerWidth,
      window.innerHeight,
      normalRatio(),
      state.record.maxLong,
    );
    applyCanvasSize(recordRatio);
    recView = viewNow();
    // 錄的是合成畫布：作品畫面＋右下角的手勢小畫面（不然影片裡看不到人）
    composite.setSize(renderer.domElement.width, renderer.domElement.height);
    composite.draw(renderer.domElement);
    const stream = mergeStreams(composite.canvas, tap.stream);
    if (!capture.start(stream, format, state.record.mbps * 1e6)) {
      for (const t of stream.getTracks()) t.stop();
      endRecordState();
      return;
    }
    document.body.classList.add('recording');
    panel.setRecording(0);
    status(format.ext === 'webm' ? '這個瀏覽器不支援 mp4，錄成 webm' : '錄影中（V 停止）');
  } catch (err) {
    console.error(err);
    endRecordState();
    status('錄影開不起來（看 console）');
  } finally {
    recBusy = false;
  }
}

/** reason：被迫停下的原因（視窗大小變了、錄影中斷了）；自己按停是 undefined */
async function stopRecord(reason?: string) {
  recBusy = true;
  try {
    const done = capture.stop();
    endRecordState();
    const blob = await done;
    if (!blob) {
      status(recordStatus(reason, null));
      return;
    }
    const name = `04-空間-${Date.now()}.${recExt}`;
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = name;
    a.click();
    // 檔案大：等下載真的開始再放掉
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    status(recordStatus(reason, name));
  } catch (err) {
    console.error(err);
    status('錄影存檔失敗（看 console）');
  } finally {
    recBusy = false;
  }
}

// ---------- 演出：存成檔案 ----------
/** 把這一場存成 JSON 檔（沒有任何一筆就不存） */
function savePerformance(): void {
  if (recorder.strokeCount === 0) {
    status('這一場還沒有任何一筆');
    return;
  }
  const savedAt = Date.now();
  // 還在畫的那一筆：檔案結尾補上放開、長出來（記錄本身不動），重播時才不會停在半截
  const d = drawing;
  const pending: PerfInput[] = d
    ? [
        ...(d.lifted ? [] : [{ type: 'lift' as const, no: d.no }]),
        { type: 'finish', no: d.no, ...finishFields(d) },
      ]
    : [];
  const name = `04-空間-演出-${savedAt}.json`;
  try {
    const file = recorder.toFile({ w: window.innerWidth, h: window.innerHeight }, savedAt, pending);
    const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    console.error(err);
    status('存檔失敗（看 console），這一場的記錄還在，可以再存一次');
    return;
  }
  recorder.markSaved();
  status(`已存檔：${name}`);
}

// ---------- 演出：重播、重播並錄成 mp4、打開檔案 ----------
// 設計：docs/superpowers/specs/2026-11-28-exp04-replay-design.md §4.4–§4.6

/** 面板的設定變了（面板、重播套記錄都走這裡）：先換引擎（換的那一段是同步做完的），再把設定推下去 */
function onSettingsChanged(): void {
  void syncEngine();
  syncSound();
  applyLook();
  renderHud();
  heat.halfLifeMs = state.arc.halfLifeMs;
  heatShown = -1;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * 重播開始前：畫面清空，像剛開頁面（不是「清空」：這一場的記錄不動）。
 * 熱度、乾燥時鐘歸零；Tone 引擎整個換一個新的（ritual 的段落從頭）。
 * 引擎正在起（start 還沒好）時不動它：start 到一半 dispose 會留下看不見的引擎，而它也還沒走過任何段落。
 */
function wipeScene(): void {
  finishDrawing();
  drawPointer = null;
  grid.clear();
  for (const it of items) {
    it.view.dispose();
    it.grower?.dispose();
    removedFromScene(it);
  }
  items = [];
  strokes.clear();
  const now = performance.now();
  heat.reset(now);
  heatShown = -1;
  dryShown = -1;
  witherClock = new WitherClock();
  if (!switching) {
    tone?.engine.dispose();
    tone = null;
    void syncEngine();
  }
}

/** 主迴圈每格對 state 做的兩件同步（門檻跟著畫面）；套完記錄先做，接管的比對才不會把它當成看的人改的 */
function syncThresholds(): void {
  state.sound.ritual.layers.l3 = state.arc.threshold;
  state.sound.botanica.arc.threshold = state.arc.threshold;
}

/**
 * 把一組設定寫進 state 並生效：紙色、引擎與畫面、面板、背景。
 * 記錄要的是使用者自己拖進來的背景、這次又沒有：用紙，狀態列說明。
 */
function applySettings(groups: Partial<SettingsSnapshot>): void {
  if (Object.keys(groups).length === 0) return;
  const bgBefore = state.bg.choice;
  const pal = applyGroups(state, groups);
  // 紙色是 PALETTES 的索引；檔案裡不是整數就不換
  if (pal !== null && Number.isInteger(pal) && PALETTES[pal]) ui.palette = pal;
  syncThresholds();
  onSettingsChanged();
  if (state.bg.choice === BG_USER && !backdrops.has(BG_USER)) {
    void selectBackground(BG_PAPER);
    replayNote('這一場用了自己的背景，要的話先把那個檔拖進來再重播');
  } else if (state.bg.choice !== bgBefore) void selectBackground(state.bg.choice);
  panel.refresh();
}

/** 只取 snap 裡 keys 有的那幾類 */
function pick(snap: SettingsSnapshot, keys: Partial<SettingsSnapshot>): Partial<SettingsSnapshot> {
  const out: Partial<SettingsSnapshot> = {};
  for (const g of Object.keys(keys) as (keyof SettingsSnapshot)[]) out[g] = snap[g];
  return out;
}

/**
 * 記錄裡的「設定變了」：看的人接管了的類不套（「照原本，碰了就換你」）。
 * 套之前先比一次：看的人剛改、250 ms 的比對還沒看到的，也不會被記錄蓋掉。
 * 「上次套上去的」記的是套完之後 state 真的長什麼樣（背景退回紙時是紙），之後才不會被誤當成接管。
 */
function applyRecordedSettings(r: Replay, groups: Partial<SettingsSnapshot>): void {
  holdShape(r);
  r.takeover.check(groupsOf(state, ui.palette));
  const g = r.takeover.filter(groups);
  if (Object.keys(g).length === 0) return;
  applySettings(g);
  const now = groupsOf(state, ui.palette);
  r.takeover.applied(pick(now, g));
  if ('shape' in g) r.shape = now.shape;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 形狀類一律照記錄（spec §4.4）：看的人在面板、G、種類列改了，就套回記錄的值；
 * 門檻的鏡像（l3、botanica）跟著回來，接管的比對才不會把聲音當成被改了。回傳有沒有套回去。
 */
function holdShape(r: Replay): boolean {
  if (sameJson(groupsOf(state, ui.palette).shape, r.shape)) return false;
  applyGroups(state, { shape: r.shape });
  syncThresholds();
  onSettingsChanged();
  panel.refresh();
  return true;
}

/** 重播的一個事件照 type 交給「對場景做的事」 */
function playEvent(r: Replay, e: PerfEvent): void {
  switch (e.type) {
    case 'down':
      // 檔案是別人給的：種類、顏色、葉、莖換成安全的值再種
      sceneBegin(
        sanitizeStart(e.s, STROKE_FALLBACK, SPECIES.length),
        r.data.viewH ?? window.innerHeight,
      );
      break;
    case 'seg':
      sceneSegment(e.no, e.a, e.b, e.r, e.main);
      break;
    case 'speed':
      sceneSpeed(e.no, e.v);
      break;
    case 'lift':
      sceneLift(e.no);
      break;
    case 'finish':
      sceneFinish(e.no, { seed: e.seed, heat: e.heat, grow: e.grow, normal: e.normal });
      break;
    case 'remove':
      sceneRemove(e.no);
      break;
    case 'witherAll':
      sceneWitherAll();
      break;
    case 'settings':
      applyRecordedSettings(r, e.groups);
      break;
  }
}

/**
 * 重播（mp4：一起錄成影片）。會早退的檢查都在 recorder.beginReplay 之前，
 * 早退時記錄器和鏡頭都還是原本的樣子。
 */
async function startReplay(mp4: boolean): Promise<void> {
  if (!inPerform()) {
    status('重播只在表演模式：先按 F');
    return;
  }
  if (settling) endSettle();
  if (recorder.strokeCount === 0) {
    status('這一場還沒有任何一筆');
    return;
  }
  if (replayBusy()) {
    if (replayStarting) status('重播準備中，等它開始');
    return;
  }
  if (mp4 && (capture.recording || recordRatio !== null || recBusy)) {
    status('正在錄 mp4：先按 V 停掉，再重播並錄成 mp4');
    return;
  }
  replayStarting = true;
  // 開始前要等聲音、葉子（最多幾秒）：先讓人知道按到了
  status('重播準備中…');
  /** 這次呼叫自己開了錄影（出錯時要收掉的只有這一個） */
  let startedRecording = false;
  try {
    finishDrawing();
    // 聲音：還沒起過的話這一下把它起起來。瀏覽器還不讓出聲（例如剛開頁面就拖檔進來）時 resume 會一直等，
    // 所以最多等幾秒，重播先無聲開始，之後一點畫面聲音就會起來
    await Promise.race([startAudio(), wait(3000)]);
    await leavesReady;
    // 引擎正在換（start 還沒好）：等它好，wipeScene 才能整個換新的
    for (let i = 0; switching && i < 60; i++) await wait(50);
    if (mp4) {
      // 上面等的時候可能按了 V：已經在錄就不再開一個（再開會蓋掉現在的錄影）
      if (capture.recording || recordRatio !== null || recBusy) {
        status('正在錄 mp4：先按 V 停掉，再重播並錄成 mp4');
        return;
      }
      await startRecord();
      if (!capture.recording) {
        status('錄影開不起來，重播沒有開始');
        return;
      }
      startedRecording = true;
    }
    // 等的時候還在收尾的那一筆（不會有新的：上面擋著）
    finishDrawing();
    const data = recorder.beginReplay();
    wipeScene();
    const takeover = new Takeover();
    applySettings(data.initial);
    takeover.start(groupsOf(state, ui.palette));
    replay = {
      timeline: new Timeline(data.events),
      data,
      startAt: performance.now(),
      takeover,
      mp4,
      shape: groupsOf(state, ui.palette).shape,
      ownsRecording: startedRecording,
      follow: buildFollowPlan(data.events, data.durationMs),
    };
    replayShownSec = -1;
    controls.enabled = false;
    panel.setReplaying(true);
  } catch (err) {
    // 出錯了：記錄器回到能用的狀態（停在 0、記錄先不動）、鏡頭與按鈕還原、自己開的錄影收掉
    console.error(err);
    replay = null;
    if (recorder.mode === 'replaying') recorder.holdAt(0, [], groupsOf(state, ui.palette));
    controls.enabled = true;
    panel.setReplaying(false);
    if (startedRecording && (capture.recording || recordRatio !== null)) void stopRecord();
    status('重播開不起來（看 console）');
  } finally {
    replayStarting = false;
  }
}

/** 上次狀態列顯示的重播秒數（變了才更新） */
let replayShownSec = -1;

/** 把鏡頭擺到 pose（重播與退回時用；不呼叫 controls.update：阻尼會把鏡頭拉走） */
function placeCamera(pose: Pose): void {
  camera.position.set(pose.p.x, pose.p.y, pose.p.z);
  controls.target.set(pose.target.x, pose.target.y, pose.target.z);
  camera.lookAt(controls.target);
}

/**
 * 重播的鏡頭：照記錄走，跟筆開著時再疊上推近（followCam.ts）。
 * 回傳記錄的鏡頭、這一格的推近程度與焦點（停下時要用）；沒有鏡頭記錄時 null。
 */
function replayCamera(r: Replay, t: number): { base: Pose; w: number; focus: V3 | null } | null {
  const base = cameraAt(r.data.camera, t);
  if (!base) return null;
  if (!state.followCam.enabled) {
    placeCamera(base);
    return { base, w: 0, focus: null };
  }
  const f = followCameraAt(r.follow, base, t, state.followCam, controls.minDistance);
  placeCamera(f.pose);
  return { base, w: f.w, focus: f.focus };
}

/** 重播實際播到哪：跟筆開著時多播到鏡頭退完（收尾），每格算（重播中調滑桿也對） */
const replayEnd = (r: Replay) => playEnd(r.follow, r.data.durationMs, state.followCam);

/** 主迴圈每格（stepDrawing 之前）：到時間的事件交給場景、鏡頭照記錄、狀態列計時、播完就停 */
function stepReplay(now: number): void {
  const r = replay;
  if (!r) return;
  // 重播只在表演模式：退出表演模式（Esc）就停
  if (!inPerform()) {
    stopReplay(false);
    return;
  }
  const t = now - r.startAt;
  if (now - lastSettingsCheck >= 250) {
    lastSettingsCheck = now;
    // 形狀類先套回記錄（連門檻的鏡像），再看別的類有沒有被接管
    if (holdShape(r)) replayNote('重播中形狀類的設定照記錄（先停止重播再改）');
    syncThresholds();
    r.takeover.check(groupsOf(state, ui.palette));
  }
  // 自己開的錄影途中自己停了（視窗大小變了、中斷）：之後 V 再開的那個不歸重播管
  if (r.ownsRecording && !capture.recording && recordRatio === null) r.ownsRecording = false;
  // 鏡頭先到位：這一格下筆的網格大小照這一刻的遠近
  replayCamera(r, t);
  for (const e of r.timeline.due(t)) playEvent(r, e);
  // 收尾（超過記錄的長度）一開始就換字，不等下一個整秒
  const sec = t > r.data.durationMs ? -2 : Math.floor(t / 1000);
  if (sec !== replayShownSec && now >= replayNoteUntil) {
    replayShownSec = sec;
    status(
      t > r.data.durationMs
        ? '重播收尾中（鏡頭退回）'
        : `重播中 ${formatElapsed(t)} / ${formatElapsed(r.data.durationMs)}`,
    );
  }
  if (t >= replayEnd(r)) stopReplay(true);
}

/**
 * 停止重播（finished：播完了）。畫面停在那個時間點；記錄先不動（holdAt），
 * 第一個新動作進來時才截到這裡、從這裡接著記。正畫到一半的重播筆照記錄收完並長出來。
 */
function stopReplay(finished: boolean): void {
  const r = replay;
  if (!r) return;
  // 鏡頭的時間可能超過記錄的長度（收尾）；記錄只到 durationMs
  const end = replayEnd(r);
  const tCam = finished ? end : Math.min(end, performance.now() - r.startAt);
  const T = Math.min(r.data.durationMs, tCam);
  // 上一格到現在之間到時間的事件也做掉：畫面和截到 T 的記錄才對得上
  for (const e of r.timeline.due(T)) playEvent(r, e);
  const cam = replayCamera(r, tCam);
  const keep: number[] = [];
  for (const it of items.filter((x) => x.open)) {
    for (const e of r.timeline.takeStroke(it.no)) playEvent(r, e);
    keep.push(it.no);
  }
  // 停下後面板停在記錄裡的形狀類（看的人最後 250 ms 內改的也套回去）
  holdShape(r);
  recorder.holdAt(T, keep, groupsOf(state, ui.palette));
  replay = null;
  replayNoteUntil = 0;
  panel.setReplaying(false);
  const done = finished
    ? '重播完了，接著畫就從這裡接下去'
    : `重播停在 ${formatElapsed(T)}，接著畫就從這裡接下去`;
  if (cam && cam.w > 0) {
    // 還推近著：先緩緩退回記錄的鏡頭，退完才交還（endSettle）
    settling = {
      base: cam.base,
      focus: cam.focus,
      w0: cam.w,
      outSec: state.followCam.outSec,
      push: state.followCam.push,
      startAt: performance.now(),
      done,
    };
    status('鏡頭退回中…');
  } else {
    controls.enabled = true;
    status(done);
  }
  // 重播並錄成 mp4：一起停錄、存檔（只停這次重播自己開、還在錄的那一個）
  if (r.ownsRecording && (capture.recording || recordRatio !== null)) void stopRecord();
}

/** 主迴圈每格：中途停下後的退回；退完就交還 */
function stepSettle(now: number): void {
  const st = settling;
  if (!st) return;
  const w = settleWeight(st.w0, now - st.startAt, st.outSec);
  if (w <= 0) {
    endSettle();
    return;
  }
  placeCamera(followPose(st.base, st.focus, w, st.push, controls.minDistance));
}

/** 退回馬上結束：鏡頭擺到記錄的位置、交還 OrbitControls */
function endSettle(): void {
  const st = settling;
  if (!st) return;
  settling = null;
  placeCamera(st.base);
  controls.enabled = true;
  status(st.done);
}

/**
 * 打開演出檔：讀檔、驗證；這一場有筆又還沒存就先問（取消的話正在播的重播照常）；正在重播就停；然後載入、直接開始重播。
 * 載入（recorder.load）之前把會早退的都先做完，載入之後馬上同步進 startReplay，不會停在「載入了卻沒播」。
 */
async function openPerformance(file: File): Promise<void> {
  if (settling) endSettle();
  // 從點選、拖放這一下開始起聲音（之後的 await 會讓瀏覽器不認這是使用者的動作）
  void startAudio();
  let parsed: PerformanceFile;
  try {
    const text = await file.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error('這個檔打不開：不是 JSON');
    }
    parsed = parsePerformance(json);
  } catch (err) {
    status(err instanceof Error ? err.message : String(err));
    return;
  }
  if (!parsed.events.some((e) => e.type === 'down')) {
    status('這個檔裡沒有任何一筆');
    return;
  }
  // 先問再停：按了取消，正在播的重播照常播下去
  if (recorder.dirty && recorder.strokeCount > 0) {
    const answer = await panel.askUnsaved();
    if (answer === 'cancel') {
      status('沒有打開');
      return;
    }
    if (answer === 'save') savePerformance();
  }
  // 正在重播（或問的時候按了重播）：停掉再打開
  if (replay) stopReplay(false);
  if (replayStarting) {
    status('重播正在準備，等它開始後再打開');
    return;
  }
  recorder.load(parsed);
  recordedInPerform = true;
  await startReplay(false);
}

/** 每一格：按鈕上的秒數；錄影自己出錯停掉了就收尾、存下前面的部分 */
function stepRecord() {
  if (capture.recording) {
    const sec = Math.floor(capture.elapsedMs / 1000);
    if (sec !== recShownSec) {
      recShownSec = sec;
      panel.setRecording(capture.elapsedMs);
    }
  } else if (recordRatio !== null && !recBusy) {
    void stopRecord('錄影中斷了');
  }
}

function resetView() {
  if (settling) endSettle();
  camera.position.copy(HOME);
  controls.target.set(0, 0, 0);
  controls.update();
}

// ---------- HUD ----------
function renderHud() {
  const pal = palette();
  $('brush-name').textContent = SPECIES[state.species.kind]?.name ?? '押花';
  const shown = ui.auto ? undefined : pal.inks[ui.color];
  const small = (t: string) => Object.assign(document.createElement('small'), { textContent: t });
  $('color-name').replaceChildren(shown ? `${shown.kanji}　` : '自動配色　', small('空間'));
}
/** 正上方的熱度條：越熱越長，刻度是翻面門檻，過了整條變實 */
const heatEl = {
  root: $('heat'),
  fill: document.querySelector('#heat .fill') as HTMLElement,
  tick: document.querySelector('#heat .tick') as HTMLElement,
  num: document.querySelector('#heat .num') as HTMLElement,
};
let heatShown = -1;
let dryShown = -1;
let stageShown: string | null = null;
/** 熱度條後面的字：只有「暗」（ritual）才有。演出在走：無聲／序・滾／推・滾 F／破／收・滾…；演出關掉或鎖層：層 N・滾 */
function soundStage(): string | null {
  const r = ritual();
  return heatLabel(
    r
      ? {
          layer: r.layer,
          pattern: r.pattern,
          section: r.section,
          root: r.root,
          retreat: r.retreating,
        }
      : null,
  );
}
function renderHeat(h: number, drySeconds: number, stage: string | null) {
  const arc = state.arc;
  heatEl.root.hidden = !arc.enabled;
  if (!arc.enabled) return;
  const shown = Math.round(h * 100);
  const dry = Math.floor(drySeconds);
  if (shown === heatShown && dry === dryShown && stage === stageShown) return;
  heatShown = shown;
  dryShown = dry;
  stageShown = stage;
  heatEl.fill.style.width = `${shown}%`;
  heatEl.tick.style.left = `${arc.threshold * 100}%`;
  const stageText = stage ? `　${stage}` : '';
  heatEl.num.textContent = `${(shown / 100).toFixed(2)}${stageText}${dry > 0 ? `　枯 ${dry}s` : ''}`;
  heatEl.root.classList.toggle('burst', h >= arc.threshold);
}

const panel = createUI(state, penParams, {
  hand: () => ui.hand,
  toggleHand: () => void toggleHand(),
  palette,
  colorIndex: () => (ui.auto ? -1 : ui.color),
  setColor: (i) => {
    ui.auto = i < 0;
    if (i >= 0) ui.color = i;
    renderHud();
  },
  onChange: onSettingsChanged,
  // 復原、清空、全枯：重播中不做（跟 Z、C、K 一樣）
  undo: () => {
    if (!blockedInReplay()) undo();
  },
  save,
  clear: () => {
    if (!blockedInReplay()) clear();
  },
  witherAll: () => {
    if (!blockedInReplay()) witherAll();
  },
  resetView,
  selectBackground: (c) => void selectBackground(c),
  backgroundThumbs,
  openFile: (f) => void useFile(f),
  record: canCapture() ? toggleRecord : null,
  replayMenu: {
    replay: () => void startReplay(false),
    replayMp4: () => void startReplay(true),
    save: savePerformance,
    open: (f) => void openPerformance(f),
    stop: () => stopReplay(false),
  },
});

// ---------- 表演模式 ----------
// 進全螢幕（表演模式）換上 defaults.ts 的那組設定，退出時還原；介面收起來的部分在 src/ui/fullscreen.ts
let undoPerform: (() => void) | null = null;
document.addEventListener('fullscreenchange', () => {
  const on = Boolean(document.fullscreenElement);
  if (on === Boolean(undoPerform)) return;
  if (on) undoPerform = applyPerformPreset(state);
  else {
    undoPerform?.();
    undoPerform = null;
  }
  void selectBackground(state.bg.choice);
  panel.refresh();
  if (on) void enterPerform();
});

/**
 * 進表演模式＝清空、開始新的一場（使用者：重播只能在表演模式、進去時清空）：之前試畫、放著不動的
 * 時間都不算進重播。上一次表演還沒存就先問；按「不清空，接著演」照舊記下去。
 * 退出表演模式時正在重播就停（stepReplay）；記錄留著，再進來時才決定。
 */
async function enterPerform(): Promise<void> {
  if (settling) endSettle();
  const how = onEnterPerform({
    fromPerform: recordedInPerform,
    dirty: recorder.dirty,
    strokes: recorder.strokeCount,
  });
  if (how === 'ask') {
    const answer = await panel.askUnsaved({ discard: '不存，清空重來', cancel: '不清空，接著演' });
    if (answer === 'cancel') {
      status('接著演：這一場照舊記下去');
      return;
    }
    if (answer === 'save') savePerformance();
    // 問的時候又退出了：清空等下一次進來再說
    if (!inPerform()) return;
  }
  // 重播一定在表演模式裡，剛進來不會有；保險
  if (replay) stopReplay(false);
  if (replayBusy()) return;
  wipeScene();
  recorder.reset(groupsOf(state, ui.palette));
  recordedInPerform = true;
  status('表演開始：畫面清空，從現在開始記錄');
}

// ---------- E / Q 旋轉 ----------
/** 按住的旋轉鍵：+1 = E（順時針）、-1 = Q（逆時針） */
const orbitKeys = new Set<string>();
/** 每秒轉幾度 */
const ORBIT_DEG_PER_SEC = 75;
window.addEventListener('keydown', (ev) => {
  if (ev.target instanceof HTMLInputElement || ev.metaKey || ev.ctrlKey) return;
  const k = ev.key.toLowerCase();
  if (k === 'e' || k === 'q') {
    orbitKeys.add(k);
    ev.preventDefault();
  }
});
window.addEventListener('keyup', (ev) => orbitKeys.delete(ev.key.toLowerCase()));
window.addEventListener('blur', () => orbitKeys.clear());

/**
 * 從上往下看：E 讓植物順時針轉、Q 逆時針。
 * 植物順時針轉 = 鏡頭繞注視點逆時針走（右手定則下繞 +Y 正方向轉）。
 */
function stepOrbit(dtMs: number, now: number) {
  // 重播中鏡頭照記錄走
  if (replayBusy()) return;
  const dir = (orbitKeys.has('e') ? 1 : 0) - (orbitKeys.has('q') ? 1 : 0);
  if (dir === 0) return;
  orbitBy(THREE.MathUtils.degToRad(ORBIT_DEG_PER_SEC) * (dtMs / 1000) * dir, 0);
  lastInteract = now;
}

/** 俯仰的範圍：離正上方、正下方至少這麼多（弧度），避免翻過頭 */
const PITCH_MARGIN = THREE.MathUtils.degToRad(12);

/**
 * 鏡頭繞注視點轉：yaw > 0 = 從上往下看植物順時針轉；pitch > 0 = 鏡頭往上（從上面看下來）。
 */
function orbitBy(yaw: number, pitch: number) {
  if (replayBusy()) return;
  const o = camera.position.clone().sub(controls.target);
  const next = orbitOffset({ x: o.x, y: o.y, z: o.z }, yaw, pitch, PITCH_MARGIN);
  camera.position.set(
    controls.target.x + next.x,
    controls.target.y + next.y,
    controls.target.z + next.z,
  );
}

/**
 * 鏡頭沿著視線往前、往後（照比例，見 dollyOffset）：forward > 0 靠近注視點。
 * 遠近的範圍跟滾輪一樣（controls.minDistance..maxDistance）。
 */
function dollyBy(forward: number) {
  if (replayBusy()) return;
  const o = camera.position.clone().sub(controls.target);
  const next = dollyOffset(
    { x: o.x, y: o.y, z: o.z },
    forward,
    controls.minDistance,
    controls.maxDistance,
  );
  camera.position.set(
    controls.target.x + next.x,
    controls.target.y + next.y,
    controls.target.z + next.z,
  );
}

window.addEventListener('keydown', (ev) => {
  if (ev.target instanceof HTMLInputElement || ev.metaKey || ev.ctrlKey) return;
  if (ev.key.toLowerCase() === 'e' || ev.key.toLowerCase() === 'q') return;
  const k = ev.key.toLowerCase();
  const n = Number.parseInt(k, 10);
  // 重播中：Z、C、K、數字鍵不做事（P、B 照常：那是接管）
  if ((k === 'z' || k === 'c' || k === 'k' || (n >= 1 && n <= SPECIES.length)) && blockedInReplay())
    return;
  if (n >= 1 && n <= SPECIES.length) state.species.kind = n - 1;
  else if (k === 'p') {
    ui.palette = (ui.palette + 1) % PALETTES.length;
    ui.color = 0;
    applyLook();
    panel.updateBackground();
  } else if (k === 'a') ui.auto = !ui.auto;
  else if (k === 'b') {
    const list = backgroundThumbs().map((t) => t.label);
    void selectBackground(list[(list.indexOf(state.bg.choice) + 1) % list.length] ?? BG_PAPER);
  } else if (k === 'r') state.view.autoRotate = !state.view.autoRotate;
  else if (k === 'g') state.grow.enabled = !state.grow.enabled;
  else if (k === 'x') state.view.grid = !state.view.grid;
  else if (k === 'm') {
    state.sound.enabled = !state.sound.enabled;
    syncSound();
  } else if (k === 'z') undo();
  else if (k === 's') save();
  else if (k === 'v') {
    if (takesRecordKey(ev)) toggleRecord();
  } else if (k === 'c') clear();
  else if (k === 'k') witherAll();
  else if (k === 'h') document.body.classList.toggle('hide-hud');
  else if (k === 't' && !ev.repeat)
    void toggleHand(); // 手（te）：開關手勢，表演模式裡也能用
  else if (k === '`') panel.toggleSettings();
  else return;
  panel.refresh();
  renderHud();
});

window.addEventListener('resize', () => {
  // 影片的大小在開始錄時就定了：大小一變，這一段先收尾存檔（stopRecord 同步把畫布放回平常的比例）
  // 瀏覽器有時送 resize 但大小沒變：那種不停
  if (capture.recording && recView && !sameView(recView, viewNow()))
    void stopRecord('視窗大小變了（要在表演模式錄：先按 F 再按 V）');
  fitBackground();
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  applyCanvasSize(recordRatio ?? normalRatio());
});

// ---------- 主迴圈 ----------
let prev = performance.now();
let lastSettingsCheck = prev;
renderer.setAnimationLoop((now: number) => {
  const dt = Math.min(100, now - prev);
  prev = now;
  stepHand(now, dt);
  stepOrbit(dt, now);
  stepReplay(now);
  stepSettle(now);
  stepDrawing();
  // 舊的聲音引擎吃 0..1 的畫面座標；用 x、y 大略換算
  const screen01 = (at: V3) => ({
    x: Math.min(1, Math.max(0, (at.x + 1.5) / 3)),
    y: Math.min(1, Math.max(0, 0.5 - at.y / 3)),
  });
  // progress = 這株長到幾成（0..1），有的話給聲音
  const sound = (
    events: Growth3DEvent[],
    voice: string | undefined,
    id: number | undefined,
    progress?: number,
  ) => {
    for (const e of events)
      heat.add(now, e.kind === 'leaf' ? ARC_HEAT_BUMP.leaf : ARC_HEAT_BUMP.branch);
    if (events.length > 0) witherClock.activity(now);
    // Tone 引擎關聲音時是整個靜音，事件照送（樹的格子才會跟著長）；原本的引擎沒有靜音，要擋
    if (!state.sound.enabled && !tone) return;
    for (const e of events) {
      engine().onGrowth(
        {
          kind: e.kind,
          ...screen01(e.at),
          depth: e.depth,
          age: e.age,
          ...(progress === undefined ? {} : { progress }),
        },
        voice,
        id,
      );
    }
  };
  // 鋼琴、俳句、ritual 的層都吃畫面這份熱度（筆重枝葉輕）
  tone?.engine.setHeat(heat.value(now));
  // 推高（Botanica）、往上到層 3（ritual）的門檻和畫面的翻面門檻是同一個；ritual 要 applyParams 才吃到
  state.sound.botanica.arc.threshold = state.arc.threshold;
  if (state.sound.ritual.layers.l3 !== state.arc.threshold) {
    state.sound.ritual.layers.l3 = state.arc.threshold;
    ritual()?.applyParams();
  }
  witherClock.opts.graceMs = state.wither.graceSec * 1000;
  witherClock.opts.heatThreshold = state.wither.heatThreshold;
  const dry = witherClock.tick(now, heat.value(now));
  for (const it of items) {
    const p = it.view.plant;
    // 一拍枯園掃到的株停止生長
    if (p?.alive && !it.sweep) sound(p.step(dt), it.voice, it.id, p.progress);
    // 一拍枯園：從觸發時的枯度走到 1（還沒掃到是 0）
    const swept = it.sweep?.value(now) ?? 0;
    // 枯：跟著乾燥時鐘（只增不減）；「枯跟熱度」關掉時只看手動滑桿（除錯，可來回拉）；一拍枯園取大
    if (it.wither) {
      const manual = Math.max(state.wither.manual, swept);
      it.view.wither = state.wither.auto
        ? it.wither.update(dry, state.wither.fullSec, manual)
        : manual;
    } else if (it.sweep) it.view.wither = swept;
    // 四種花草只在一拍枯園時枯（不接乾燥時鐘）
    if (it.grower && it.sweep) it.grower.wilt.value = Math.max(it.grower.wilt.value, swept);
    // 枯的進度交給聲音（照比例熄格、到 1 響尾音）；每變 2% 說一次，到 1 一定說。
    // 四種花草也要說：ritual 給每一種都有聲部，不說的話拍手枯完它們還一直響
    if (it.id !== undefined && (it.wither || it.grower)) {
      const w = witherOf(it);
      const sent = it.witherSent ?? 0;
      if ((w > 0 && w - sent >= 0.02) || (w >= 1 && sent < 1)) {
        it.witherSent = w;
        engine().onPlantWither?.(it.id, w, it.voice);
      }
    }
    it.view.fall = state.fall;
    const fell = it.view.sync(now);
    if (state.sound.enabled) {
      for (const e of fell) {
        const ev: WitherEvent = {
          kind: e.kind,
          ...screen01(e.at),
          depth: e.depth,
        };
        engine().onWither?.(ev, it.voice, it.id);
      }
    }
    if (it.grower && (it.grower.alive || it.sweep)) sound(it.grower.step(now), it.voice, it.id);
    // 長完那一刻通知聲音（草一直隨風晃、永遠 alive，不會觸發；一拍枯園停掉的不算長完）
    const alive = Boolean((p?.alive && !it.sweep) || it.grower?.alive);
    if (it.wasAlive && !alive && state.sound.enabled) engine().onPlantDone?.();
    it.wasAlive = alive;
  }
  // 重播中鏡頭照記錄走（stepReplay），退回中照 stepSettle：不自轉、不 update（阻尼會把鏡頭拉走），也不記；設定的比對交給接管
  if (!replay && !settling) {
    // 畫畫時、剛轉過鏡頭的 3 秒內不自轉
    controls.autoRotate = state.view.autoRotate && !drawing && now - lastInteract > 3000;
    controls.update();
    // 記下這一格的鏡頭（更新完之後），設定每 250 ms 對一次
    recorder.camera(camera.position, controls.target);
    if (now - lastSettingsCheck >= 250) {
      lastSettingsCheck = now;
      recorder.settings(groupsOf(state, ui.palette));
    }
  }
  renderHeat(heat.value(now), dry, soundStage());
  atmosphere.update(now, camera, renderer.domElement.height);
  probe.update(dt, state.listen.gain);
  panel.levels(probe.levels);
  // 形體置換：把這一格的量（乘上聲音）推進植物的著色器
  updateDeform(state.fx.deform, followGain(state.fx.deform.follow, probe.levels), dt / 1000);
  // 網格是畫的時候的輔助：藏介面（H）和存圖的那一格不畫；全螢幕雖然也收介面，網格留著
  const body = document.body.classList;
  grid.frame(camera, window.innerWidth, window.innerHeight, {
    show:
      state.view.grid &&
      !saveRequested &&
      (!body.contains('hide-hud') || body.contains('fullscreen')),
    dark: body.contains('dark'),
  });
  effects.render(state.fx, probe.levels);
  // 錄影中：作品剛畫完，趁這一格把它和手勢小畫面合成到錄影畫布
  if (capture.recording) composite.draw(renderer.domElement);
  if (saveRequested) {
    saveRequested = false;
    captureFrame();
  }
  stepRecord();
});

applyLook();
renderHud();
