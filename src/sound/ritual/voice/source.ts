// 人聲的五格從哪來（瀏覽器端，不碰 Tone.js）：試聽頁錄過的優先（同一個網址底下的 IndexedDB，
// 只讀：不寫、不建資料庫），沒有就載那格的預設 CC0 素材。載進來照試聽頁的規則處理：
// 單聲道、最多 10 秒、去頭尾靜音、正規化，再量音高或切片（voice/analyse.ts）。
import { SOUND_BASE } from '../../botanica/manifest';
import {
  analyseSlot,
  type Chop,
  capSeconds,
  cleanUp,
  mixDown,
  type Pitch,
  VOICE_SLOTS,
} from './analyse';

/** 一格：處理過的聲音（原生 AudioBuffer，單聲道）與它的音高、片段 */
export type VoiceSlot = {
  buffer: AudioBuffer;
  /** 第 1、2 格：最穩那段的音高；量不到是 null */
  pitch: Pitch | null;
  /** 第 4、5 格：起音切出來的片段 */
  chops: Chop[];
};

/** 引擎（樹聲「人」、人聲點綴）只看這個：沒載好或沒有的格子是 null，那個聲音就安靜略過 */
export interface VoiceSource {
  get(i: number): VoiceSlot | null;
  /** 開始載；重複呼叫是同一個 Promise，載不到只警告、不丟例外 */
  load(): Promise<void>;
}

/** 試聽頁（experiments/proto-groove/z-rec.ts）存錄音的地方 */
export const VOICE_DB = 'proto-groove-voice';
export const VOICE_STORE = 'slots';

/** 每格的預設 CC0 素材（試聽頁每格清單的第一個；出處見 public/sounds/README.md） */
export const DEFAULT_VOICE_FILES: readonly string[] = [
  'voice-1-overtone-c.mp3',
  'voice-2-orks-vowels.mp3',
  'voice-3-sigh-mouth.mp3',
  'voice-4-tongue-clicks.mp3',
  'voice-5-orks-shouts-1.mp3',
];

/** 素材最多取 10 秒（跟試聽頁的「載入」一樣） */
const MAX_SEC = 10;
/** 解碼用的取樣率（自己開一個離線 context 解，不用等使用者互動、也不碰 Tone 的 context） */
const DECODE_SR = 48000;

type Stored = { data: Float32Array; sr: number };

export type VoiceBankOpts = {
  /** 素材的網址前綴（預設 SOUND_BASE） */
  base?: string;
  /** 每格的預設檔；null＝那格沒有預設 */
  files?: readonly (string | null)[];
  /** false＝不讀試聽頁的錄音（只用預設素材） */
  recorded?: boolean;
};

export class VoiceBank implements VoiceSource {
  private readonly slots: (VoiceSlot | null)[] = Array.from({ length: VOICE_SLOTS }, () => null);
  /** 每格的來源：'recorded'＝試聽頁錄的、檔名＝預設素材；沒有是 null（給除錯頁看） */
  readonly from: (string | null)[] = Array.from({ length: VOICE_SLOTS }, () => null);
  private loading: Promise<void> | null = null;

  constructor(private readonly opts: VoiceBankOpts = {}) {}

  get(i: number): VoiceSlot | null {
    return this.slots[i] ?? null;
  }

  get loadedCount(): number {
    return this.slots.filter((s) => s !== null).length;
  }

  load(): Promise<void> {
    this.loading ??= this.boot();
    return this.loading;
  }

  private async boot(): Promise<void> {
    const stored =
      this.opts.recorded === false ? [] : await readRecorded().catch(() => [] as Stored[]);
    const base = this.opts.base ?? SOUND_BASE;
    const files = this.opts.files ?? DEFAULT_VOICE_FILES;
    await Promise.all(
      Array.from({ length: VOICE_SLOTS }, async (_, i) => {
        const s = stored[i];
        if (s) {
          // 試聽頁存的已經處理過（去靜音、正規化），跟它重新整理時一樣只重新分析
          this.slots[i] = toSlot(i, s.data, s.sr);
          this.from[i] = 'recorded';
          return;
        }
        const file = files[i];
        if (!file) return;
        try {
          const res = await fetch(base + file);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const audio = await decode(await res.arrayBuffer());
          const chans = Array.from({ length: audio.numberOfChannels }, (_, c) =>
            audio.getChannelData(c),
          );
          const sr = audio.sampleRate;
          const clean = cleanUp(capSeconds(mixDown(chans), sr, MAX_SEC), sr);
          if (!clean) throw new Error('太短或太小聲');
          this.slots[i] = toSlot(i, clean, sr);
          this.from[i] = file;
        } catch (err) {
          console.warn(`[聲音] 人聲第 ${i + 1} 格載不到 ${file}`, err);
        }
      }),
    );
  }
}

function toSlot(i: number, data: Float32Array, sr: number): VoiceSlot {
  const a = analyseSlot(i, data, sr);
  const buffer = new AudioBuffer({ length: data.length, sampleRate: sr, numberOfChannels: 1 });
  buffer.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
  return { buffer, pitch: a.pitch, chops: a.chops };
}

function decode(ab: ArrayBuffer): Promise<AudioBuffer> {
  return new OfflineAudioContext(1, 1, DECODE_SR).decodeAudioData(ab);
}

/**
 * 讀試聽頁存的錄音（第 i 格在 key i）。只讀：不指定版本開，資料庫不存在時會觸發 onupgradeneeded
 * （oldVersion 0），這時取消那個 transaction，資料庫就不會被建起來，當成沒有錄音。
 * 任何錯誤都當成沒有錄音（回空陣列），不丟例外。
 */
function readRecorded(): Promise<(Stored | null)[]> {
  const none: (Stored | null)[] = [];
  if (typeof indexedDB === 'undefined') return Promise.resolve(none);
  return new Promise((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(VOICE_DB);
    } catch {
      resolve(none);
      return;
    }
    req.onupgradeneeded = () => req.transaction?.abort();
    req.onerror = (e) => {
      e.preventDefault();
      resolve(none);
    };
    req.onblocked = () => resolve(none);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(VOICE_STORE)) {
        db.close();
        resolve(none);
        return;
      }
      const out: (Stored | null)[] = Array.from({ length: VOICE_SLOTS }, () => null);
      try {
        const tx = db.transaction(VOICE_STORE, 'readonly');
        const store = tx.objectStore(VOICE_STORE);
        for (let i = 0; i < VOICE_SLOTS; i++) {
          const r = store.get(i);
          r.onsuccess = () => {
            const v = r.result as Partial<Stored> | undefined;
            if (v?.data instanceof Float32Array && v.data.length > 0 && Number(v.sr) > 0) {
              out[i] = { data: v.data, sr: Number(v.sr) };
            }
          };
        }
        tx.oncomplete = () => {
          db.close();
          resolve(out);
        };
        const fail = () => {
          db.close();
          resolve(none);
        };
        tx.onerror = fail;
        tx.onabort = fail;
      } catch {
        db.close();
        resolve(none);
      }
    };
  });
}
