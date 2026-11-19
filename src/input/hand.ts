import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { defaultPinchParams, type PinchParams } from './pinch';
import { type Detection, type HandSide, TwoHands } from './twoHands';

/**
 * 網路攝影機手勢追蹤（MediaPipe Hand Landmarker）。影像只在瀏覽器裡處理，不會上傳。
 * 草稿階段：WASM 從 jsDelivr、模型從 Google 官方網址載入（版本固定），所以第一次要連網。
 */
const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm';
const MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export type { HandSide };

export class HandTracker {
  readonly video: HTMLVideoElement;
  private landmarker?: HandLandmarker;
  private stream?: MediaStream;
  private lastVideoTime = -1;
  private readonly hands = new TwoHands();
  params: PinchParams = { ...defaultPinchParams };
  /** 左右手對調（MediaPipe 標反了時用） */
  swap = false;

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
        video: { width: 640, height: 480, facingMode: 'user' },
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
  }

  stop(): void {
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.stream = undefined;
    this.video.srcObject = null;
    this.hands.reset();
  }

  /**
   * 每幀呼叫；同一格影像不重算。有新影像、算過了回傳 true。
   * MediaPipe 的左右是「被拍的人」的左右（輸入沒鏡像時），swap 可以整個翻過來。
   */
  update(nowMs: number, w: number, h: number): boolean {
    if (!this.landmarker || !this.running || this.video.readyState < 2) return false;
    if (this.video.currentTime === this.lastVideoTime) return false;
    this.lastVideoTime = this.video.currentTime;
    const result = this.landmarker.detectForVideo(this.video, nowMs);
    const dets: Detection[] = result.landmarks.map((lm, i) => {
      const name = result.handedness[i]?.[0]?.categoryName;
      const side = name === 'Left' ? 'left' : name === 'Right' ? 'right' : null;
      const flip = side === null ? null : side === 'left' ? 'right' : 'left';
      return { lm, label: this.swap ? flip : side };
    });
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    const aspect = vw > 0 && vh > 0 ? vw / vh : 4 / 3;
    this.hands.update(dets, nowMs, { aspect, w, h, params: this.params });
    return true;
  }
}
