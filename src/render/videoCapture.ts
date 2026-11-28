/**
 * 錄影：畫布的串流加上聲音的串流，交給瀏覽器的 MediaRecorder，錄完拿到一個檔。
 * 純計算（挑格式、錄影時畫布要多大、時間字串）和 MediaRecorder 的包裝都在這裡；
 * 包裝收一個可替換的工廠，測試給假的。這個檔不碰 three.js、不碰 Tone。
 */

export type CaptureFormat = { mime: string; ext: 'mp4' | 'webm' };

/** 照順序試：mp4（H.264 + AAC）優先，不行退 webm */
export const CAPTURE_FORMATS: readonly CaptureFormat[] = [
  { mime: 'video/mp4;codecs=avc1.640028,mp4a.40.2', ext: 'mp4' },
  { mime: 'video/mp4', ext: 'mp4' },
  { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
  { mime: 'video/webm', ext: 'webm' },
];

export function pickFormat(isSupported: (mime: string) => boolean): CaptureFormat | null {
  return CAPTURE_FORMATS.find((f) => isSupported(f.mime)) ?? null;
}

/**
 * 錄影時 renderer 要用的 pixel ratio：畫布（floor(css × 它)）的長邊 ≤ maxLong（0 = 不壓）、寬高都是偶數
 * （H.264 要偶數）。three 的畫布大小是 floor(css × pixelRatio)，一個比例管不住寬高兩邊的奇偶，所以往下找。
 */
export function capturePixelRatio(
  cssW: number,
  cssH: number,
  pixelRatio: number,
  maxLong: number,
): number {
  const long = Math.max(cssW, cssH);
  const short = Math.min(cssW, cssH);
  if (!(long > 0) || !(short > 0) || !(pixelRatio > 0)) return pixelRatio;
  const natural = Math.floor(long * pixelRatio);
  const cap = maxLong > 0 ? Math.min(natural, maxLong) : natural;
  // +0.5：floor(long × r) 一定剛好是 L，不怕浮點誤差
  for (let L = cap - (cap % 2), n = 0; L >= 2 && n < 32; L -= 2, n++) {
    const r = (L + 0.5) / long;
    if (Math.floor(short * r) % 2 === 0) return r;
  }
  return Math.min(pixelRatio, cap / long);
}

/** 'm:ss'；不是有限數或負的當 0 */
export function formatElapsed(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** MediaRecorder 用到的那一小塊（測試給假的） */
export type RecorderLike = {
  ondataavailable: ((ev: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: ((ev: unknown) => void) | null;
  start(timesliceMs?: number): void;
  stop(): void;
};

export type RecorderFactory = (
  stream: MediaStream,
  opts: { mimeType: string; videoBitsPerSecond: number; audioBitsPerSecond: number },
) => RecorderLike;

const defaultFactory: RecorderFactory = (stream, opts) =>
  new MediaRecorder(stream, opts) as unknown as RecorderLike;

/** 每隔多久吐一塊資料：錄到一半出錯，前面的還留得住 */
const TIMESLICE_MS = 1000;
const AUDIO_BPS = 192_000;

export class VideoCapture {
  private rec: RecorderLike | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private mime = '';
  private startedAt = 0;
  /** 錄影自己出錯停掉了（還沒被 stop 收尾） */
  private failed = false;
  /** 叫了 stop、正在等最後一塊資料：已經不算在錄，但還不能開下一個 */
  private stopping = false;

  constructor(
    private readonly make: RecorderFactory = defaultFactory,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** 正在錄（錄影自己出錯停掉之後、或一叫 stop 之後是 false） */
  get recording(): boolean {
    return this.rec !== null && !this.failed && !this.stopping;
  }

  /** 從 start 到現在；沒在錄是 0 */
  get elapsedMs(): number {
    return this.recording ? this.now() - this.startedAt : 0;
  }

  /** 已經在錄回 false、不再開一個 */
  start(stream: MediaStream, format: CaptureFormat, videoBitsPerSecond: number): boolean {
    if (this.rec) return false;
    const rec = this.make(stream, {
      mimeType: format.mime,
      videoBitsPerSecond,
      audioBitsPerSecond: AUDIO_BPS,
    });
    this.rec = rec;
    this.stream = stream;
    this.chunks = [];
    this.mime = format.mime.split(';')[0] ?? format.mime;
    this.failed = false;
    this.startedAt = this.now();
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) this.chunks.push(ev.data);
    };
    rec.onerror = (ev) => {
      console.error('錄影出錯', ev);
      this.failed = true;
    };
    rec.start(TIMESLICE_MS);
    return true;
  }

  /** 收尾：把這個 stream 的 track 都停掉；回整個檔。沒有資料（總長 0）回 null */
  async stop(): Promise<Blob | null> {
    const rec = this.rec;
    if (!rec || this.stopping) return null;
    this.stopping = true;
    if (!this.failed) {
      await new Promise<void>((resolve) => {
        rec.onstop = () => resolve();
        try {
          rec.stop();
        } catch {
          resolve();
        }
      });
    }
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    const chunks = this.chunks;
    const mime = this.mime;
    this.rec = null;
    this.stream = null;
    this.chunks = [];
    this.failed = false;
    this.stopping = false;
    const blob = new Blob(chunks, { type: mime });
    return blob.size > 0 ? blob : null;
  }
}

export function canCapture(): boolean {
  return (
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function'
  );
}

/** 畫布的影像軌 + audio 的音軌（clone 一份，stop 時停的是 clone，不會弄壞來源） */
export function mergeStreams(
  canvas: HTMLCanvasElement,
  audio: MediaStream | null,
  fps = 60,
): MediaStream {
  const video = canvas.captureStream(fps);
  const tracks = [
    ...video.getVideoTracks(),
    ...(audio?.getAudioTracks() ?? []).map((t) => t.clone()),
  ];
  return new MediaStream(tracks);
}
