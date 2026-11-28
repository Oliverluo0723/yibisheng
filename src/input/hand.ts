import { HandLandmarker } from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import { HandMotion } from './handMotion';
import { defaultPinchParams, type Landmark, type PinchParams, palmCenter } from './pinch';
import { type Detection, type HandSide, type Side, TwoHands } from './twoHands';

/**
 * 網路攝影機手勢追蹤（MediaPipe Hand Landmarker）。影像只在瀏覽器裡處理，不會上傳。
 * WASM 由 Vite 從套件裡帶出來（跟著網站部署）；模型還是從 Google 官方網址載入（版本固定），第一次要連網。
 * 開相機和載模型同時進行；GPU 建不起來就退回 CPU；載入中呼叫 stop() 會取消。
 *
 * 偵測由 requestVideoFrameCallback 觸發：影像一到就算，不等下一個畫面格；
 * 不支援的瀏覽器退回 poll()（主迴圈每格呼叫，看 currentTime 有沒有變）。
 * 每算完一格影像呼叫 onFrame，所以「捏下、放開、拖了多少」一格都不會漏。
 */
const MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export type { HandSide, Side };

/** MediaPipe 的三個信心門檻（0..1，預設都是 0.5） */
export type HandConfidence = { detect: number; presence: number; track: number };

const stopTracks = (s: MediaStream | undefined) => {
  for (const t of s?.getTracks() ?? []) t.stop();
};

/** 瀏覽器支不支援「影像一到就叫我」 */
const hasVideoFrameCallback = () => 'requestVideoFrameCallback' in HTMLVideoElement.prototype;

export class HandTracker {
  readonly video: HTMLVideoElement;
  private landmarker?: HandLandmarker;
  private stream?: MediaStream;
  private lastVideoTime = -1;
  private lastTs = 0;
  private vfcId: number | undefined;
  /** 每次 start / stop 加一：載入中被 stop 的話，載完發現不一樣就收掉 */
  private gen = 0;
  private startP: Promise<void> | undefined;
  private landmarkerP: Promise<HandLandmarker> | undefined;
  private confidence: HandConfidence = { detect: 0.5, presence: 0.5, track: 0.5 };
  /** 實際用的是 GPU 還是 CPU（還沒載好是 null） */
  delegate: 'GPU' | 'CPU' | null = null;
  private readonly hands = new TwoHands();
  /** 每隻手的平滑與補點 */
  readonly motion: Record<Side, HandMotion> = { left: new HandMotion(), right: new HandMotion() };
  private wasSeen: Record<Side, boolean> = { left: false, right: false };
  /**
   * 最新一格影像裡看到的手：lm = 關節點（相機畫面的 0..1，沒鏡像）；side = 分給哪隻手（沒分到是 null）。
   * 給小畫面疊點點用；寬限期裡沿用舊位置的手不在這裡。
   */
  seenHands: { side: Side | null; lm: Landmark[] }[] = [];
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

  /** 正在開相機、載模型 */
  get starting(): boolean {
    return this.startP !== undefined;
  }

  /** 相機畫面寬 ÷ 高（還沒開是 4:3） */
  get aspect(): number {
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    return vw > 0 && vh > 0 ? vw / vh : 4 / 3;
  }

  /** 改 MediaPipe 的信心門檻；模型還沒載好就等載好時套用 */
  setConfidence(c: HandConfidence): void {
    const o = this.confidence;
    if (o.detect === c.detect && o.presence === c.presence && o.track === c.track) return;
    this.confidence = { ...c };
    void this.landmarkerP
      ?.then((lm) => lm.setOptions(this.mediapipeConfidence()))
      .catch((err) => console.error(err));
  }

  private mediapipeConfidence() {
    return {
      minHandDetectionConfidence: this.confidence.detect,
      minHandPresenceConfidence: this.confidence.presence,
      minTrackingConfidence: this.confidence.track,
    };
  }

  /** 開相機、載模型（同時進行）。失敗會丟出中文錯誤訊息；載入中被 stop() 就安靜地結束。 */
  start(): Promise<void> {
    if (this.running) return Promise.resolve();
    if (this.startP) return this.startP;
    const gen = ++this.gen;
    this.startP = (async () => {
      const [cam, model] = await Promise.allSettled([this.openCamera(), this.loadLandmarker()]);
      if (cam.status === 'rejected') throw cam.reason;
      if (model.status === 'rejected') {
        stopTracks(cam.value);
        throw model.reason;
      }
      if (gen !== this.gen) {
        stopTracks(cam.value);
        return;
      }
      this.stream = cam.value;
      this.video.srcObject = cam.value;
      await this.video.play();
      if (gen !== this.gen) return; // play 的時候被 stop 了（stop 已經收掉相機）
      this.watchFrames();
    })().finally(() => {
      if (gen === this.gen) this.startP = undefined;
    });
    return this.startP;
  }

  private async openCamera(): Promise<MediaStream> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('這個瀏覽器不支援攝影機');
    try {
      return await navigator.mediaDevices.getUserMedia({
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
  }

  /** 載模型（只載一次）；GPU 建不起來就用 CPU 再試 */
  private loadLandmarker(): Promise<HandLandmarker> {
    this.landmarkerP ??= (async () => {
      const fileset = { wasmLoaderPath, wasmBinaryPath };
      const make = (delegate: 'GPU' | 'CPU') =>
        HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          ...this.mediapipeConfidence(),
        });
      try {
        const lm = await make('GPU');
        this.delegate = 'GPU';
        return lm;
      } catch (err) {
        console.warn('手勢模型用 GPU 建不起來，改用 CPU', err);
        const lm = await make('CPU');
        this.delegate = 'CPU';
        return lm;
      }
    })().then(
      (lm) => {
        this.landmarker = lm;
        return lm;
      },
      (err) => {
        this.landmarkerP = undefined; // 下次再試
        console.error(err);
        throw new Error('手勢模型載入失敗（要連網；看 console）');
      },
    );
    return this.landmarkerP;
  }

  stop(): void {
    this.gen++;
    this.startP = undefined;
    if (this.vfcId !== undefined) this.video.cancelVideoFrameCallback(this.vfcId);
    this.vfcId = undefined;
    stopTracks(this.stream);
    this.stream = undefined;
    this.video.srcObject = null;
    this.hands.reset();
    this.motion.left.reset();
    this.motion.right.reset();
    this.wasSeen = { left: false, right: false };
    this.seenHands = [];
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
      return { lm, world: result.worldLandmarks[i], label: this.swap ? flip : side };
    });
    this.hands.update(dets, t, { aspect: this.aspect, params: this.params });
    // 哪個偵測結果分給了哪隻手：手掌中心跟那隻手這一格記下的一樣（同一個算法，所以完全相等）
    this.seenHands = dets.slice(0, 2).map((d) => {
      const pc = palmCenter(d.lm);
      const is = (side: Side) => {
        const h = this.hands[side];
        return pc !== null && h.seen && !h.held && h.palmX === pc.x && h.palmY === pc.y;
      };
      return { side: is('left') ? 'left' : is('right') ? 'right' : null, lm: d.lm };
    });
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
