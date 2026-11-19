import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { HandMotion } from './handMotion';
import { defaultPinchParams, type PinchParams } from './pinch';
import { type Detection, type HandSide, type Side, TwoHands } from './twoHands';

/**
 * 網路攝影機手勢追蹤（MediaPipe Hand Landmarker）。影像只在瀏覽器裡處理，不會上傳。
 * 草稿階段：WASM 從 jsDelivr、模型從 Google 官方網址載入（版本固定），所以第一次要連網。
 *
 * 偵測由 requestVideoFrameCallback 觸發：影像一到就算，不等下一個畫面格；
 * 不支援的瀏覽器退回 poll()（主迴圈每格呼叫，看 currentTime 有沒有變）。
 * 每算完一格影像呼叫 onFrame，所以「捏下、放開、拖了多少」一格都不會漏。
 */
const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm';
const MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export type { HandSide, Side };

/** 瀏覽器支不支援「影像一到就叫我」 */
const hasVideoFrameCallback = () => 'requestVideoFrameCallback' in HTMLVideoElement.prototype;

export class HandTracker {
  readonly video: HTMLVideoElement;
  private landmarker?: HandLandmarker;
  private stream?: MediaStream;
  private lastVideoTime = -1;
  private lastTs = 0;
  private vfcId: number | undefined;
  private readonly hands = new TwoHands();
  /** 每隻手的平滑與補點 */
  readonly motion: Record<Side, HandMotion> = { left: new HandMotion(), right: new HandMotion() };
  private wasSeen: Record<Side, boolean> = { left: false, right: false };
  params: PinchParams = { ...defaultPinchParams };
  /** 左右手對調（MediaPipe 標反了時用） */
  swap = false;
  /** 每算完一格影像呼叫一次（tMs 是這一格的時間，跟 performance.now 同一個時鐘） */
  onFrame: ((tMs: number) => void) | undefined;

  constructor() {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
  }

  /** 使用者的左手（畫） */
  get left(): Readonly<HandSide> {
    return this.hands.left;
  }
  /** 使用者的右手（轉） */
  get right(): Readonly<HandSide> {
    return this.hands.right;
  }

  get running(): boolean {
    return this.stream !== undefined;
  }

  /** 開相機、載模型。失敗會丟出中文錯誤訊息。 */
  async start(): Promise<void> {
    if (this.running) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('這個瀏覽器不支援攝影機');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, frameRate: { ideal: 60 }, facingMode: 'user' },
        audio: false,
      });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      throw new Error(
        name === 'NotAllowedError'
          ? '攝影機權限被拒絕（可以在網址列左邊的鎖頭重新允許）'
          : '打不開攝影機',
      );
    }
    this.video.srcObject = this.stream;
    await this.video.play();
    if (!this.landmarker) {
      const fileset = await FilesetResolver.forVisionTasks(WASM);
      this.landmarker = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands: 2,
      });
    }
    this.watchFrames();
  }

  stop(): void {
    if (this.vfcId !== undefined) this.video.cancelVideoFrameCallback(this.vfcId);
    this.vfcId = undefined;
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.stream = undefined;
    this.video.srcObject = null;
    this.hands.reset();
    this.motion.left.reset();
    this.motion.right.reset();
    this.wasSeen = { left: false, right: false };
  }

  /** 不支援 requestVideoFrameCallback 時，主迴圈每格呼叫；同一格影像不重算 */
  poll(nowMs: number): void {
    if (hasVideoFrameCallback()) return;
    if (this.video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.video.currentTime;
    this.detect(nowMs);
  }

  private watchFrames(): void {
    if (!hasVideoFrameCallback()) return;
    const v = this.video;
    const tick = (now: number) => {
      if (!this.running) return;
      this.detect(now);
      this.vfcId = v.requestVideoFrameCallback(tick);
    };
    this.vfcId = v.requestVideoFrameCallback(tick);
  }

  /**
   * 算一格影像。MediaPipe 的左右是「被拍的人」的左右（輸入沒鏡像時），swap 可以整個翻過來。
   */
  private detect(nowMs: number): void {
    if (!this.landmarker || !this.running || this.video.readyState < 2) return;
    // detectForVideo 的時間戳必須一直往上
    const t = Math.max(nowMs, this.lastTs + 1);
    this.lastTs = t;
    const result = this.landmarker.detectForVideo(this.video, t);
    const dets: Detection[] = result.landmarks.map((lm, i) => {
      const name = result.handedness[i]?.[0]?.categoryName;
      const side = name === 'Left' ? 'left' : name === 'Right' ? 'right' : null;
      const flip = side === null ? null : side === 'left' ? 'right' : 'left';
      return { lm, label: this.swap ? flip : side };
    });
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    const aspect = vw > 0 && vh > 0 ? vw / vh : 4 / 3;
    this.hands.update(dets, t, { aspect, params: this.params });
    for (const side of ['left', 'right'] as const) {
      const h = this.hands[side];
      if (h.seen && !h.held) {
        // 不見之後重新出現：從頭平滑，不從舊位置滑過去
        if (!this.wasSeen[side]) this.motion[side].reset();
        this.motion[side].push(t, h.grabX, h.grabY, h.ratio, h.pinched, this.params.down);
      }
      this.wasSeen[side] = h.seen;
    }
    this.onFrame?.(t);
  }
}
