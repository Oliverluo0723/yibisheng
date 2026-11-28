/**
 * 錄音區：使用者錄自己的聲音（五格）。只存在這個瀏覽器的 IndexedDB，不會上傳。
 * 錄完自動：去頭尾靜音、峰值正規化到 −3 dB、量音高（YIN）或切起音片段。
 * 這個檔不碰 Tone.js：用自己的 AudioContext 錄音與試聽，給外面的是原生 AudioBuffer。
 */

export type Pitch = { midi: number; off: number; dur: number };
export type Chop = { off: number; dur: number };
export type SlotData = {
  buffer: AudioBuffer;
  /** 第 1、2 格：最穩的 ≥0.3 秒那段的音高；量不到就 null */
  pitch: Pitch | null;
  /** 第 4、5 格：起音切出來的 0.05–0.2 秒片段 */
  chops: Chop[];
};
export type Recorder = {
  get(i: number): SlotData | null;
  recorded(): boolean[];
};

const SLOTS = [
  { label: '1 長音哼', hint: '閉著嘴「嗯——」，盡量平穩，一兩秒以上。' },
  { label: '2 喉音', hint: '壓著喉嚨的「呃——」「啊——」。' },
  { label: '3 氣聲', hint: '吸氣、吐氣、嘆氣。' },
  { label: '4 嘴巴的聲音', hint: '彈舌、咂嘴、「啵」，一個一個分開。' },
  { label: '5 音節', hint: '短促的「喝」「嘿」「呀」，一個一個分開。' },
];
const MAX_SEC = 5;
const DB_NAME = 'proto-groove-voice';
const STORE = 'slots';

// ───────────── IndexedDB ─────────────

type Stored = { data: Float32Array; sr: number };

function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

async function dbOp<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await openDb();
  return new Promise<T>((res, rej) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
    tx.oncomplete = () => db.close();
  });
}

// ───────────── 處理 ─────────────

function toMono(b: AudioBuffer): Float32Array {
  const out = new Float32Array(b.length);
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < d.length; i++)
      out[i] = (out[i] as number) + (d[i] as number) / b.numberOfChannels;
  }
  return out;
}

/** 10 ms 一格的 RMS（dB） */
function frameDb(x: Float32Array, sr: number): { hop: number; db: number[] } {
  const hop = Math.round(sr * 0.01);
  const db: number[] = [];
  for (let i = 0; i + hop <= x.length; i += hop) {
    let s = 0;
    for (let j = i; j < i + hop; j++) s += (x[j] as number) ** 2;
    db.push(10 * Math.log10(s / hop + 1e-12));
  }
  return { hop, db };
}

/** 去頭尾靜音（比最大格低 40 dB 或 −50 dBFS 以下算靜音）、峰值正規化到 −3 dB；太短回 null */
function cleanUp(x: Float32Array, sr: number): Float32Array | null {
  const { hop, db } = frameDb(x, sr);
  const top = Math.max(...db);
  const th = Math.max(-50, top - 40);
  const first = db.findIndex((d) => d > th);
  let last = -1;
  for (let i = db.length - 1; i >= 0; i--)
    if ((db[i] as number) > th) {
      last = i;
      break;
    }
  if (first < 0 || last < first) return null;
  const pad = hop;
  const a = Math.max(0, first * hop - pad);
  const b = Math.min(x.length, (last + 1) * hop + pad);
  if (b - a < sr * 0.05) return null;
  const y = x.slice(a, b);
  let pk = 0;
  for (const v of y) pk = Math.max(pk, Math.abs(v));
  if (pk < 1e-4) return null;
  const g = 10 ** (-3 / 20) / pk;
  for (let i = 0; i < y.length; i++) y[i] = (y[i] as number) * g;
  // 頭尾 5 ms 淡入淡出，免得切口爆音
  const f = Math.min(Math.round(sr * 0.005), Math.floor(y.length / 2));
  for (let i = 0; i < f; i++) {
    y[i] = (y[i] as number) * (i / f);
    y[y.length - 1 - i] = (y[y.length - 1 - i] as number) * (i / f);
  }
  return y;
}

/**
 * YIN：降到約 16 kHz、窗 512、每 20 ms 一格、找 70–500 Hz。
 * 再找連續有音高、每格離中位數 < 0.5 半音、長度 ≥ 0.3 秒的最長一段。
 */
function findPitch(x: Float32Array, sr: number): Pitch | null {
  const dec = Math.max(1, Math.round(sr / 16000));
  const fs = sr / dec;
  const n = Math.floor(x.length / dec);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < dec; j++) s += x[i * dec + j] as number;
    y[i] = s / dec;
  }
  const W = 512;
  const tmin = Math.floor(fs / 500);
  const tmax = Math.ceil(fs / 70);
  const hop = Math.round(fs * 0.02);
  const midis: number[] = [];
  const d = new Float32Array(tmax + 2);
  for (let i0 = 0; i0 + W + tmax + 1 < n; i0 += hop) {
    let e = 0;
    for (let j = i0; j < i0 + W; j++) e += (y[j] as number) ** 2;
    if (e / W < 1e-5) {
      midis.push(Number.NaN);
      continue;
    }
    for (let tau = 1; tau <= tmax + 1; tau++) {
      let s = 0;
      for (let j = i0; j < i0 + W; j++) {
        const v = (y[j] as number) - (y[j + tau] as number);
        s += v * v;
      }
      d[tau] = s;
    }
    let run = 0;
    let found = Number.NaN;
    const cm = new Float32Array(tmax + 2);
    cm[0] = 1;
    for (let tau = 1; tau <= tmax + 1; tau++) {
      run += d[tau] as number;
      cm[tau] = run > 0 ? ((d[tau] as number) * tau) / run : 1;
    }
    for (let tau = tmin; tau <= tmax; tau++) {
      if ((cm[tau] as number) < 0.15 && (cm[tau] as number) <= (cm[tau + 1] as number)) {
        const a = cm[tau - 1] as number;
        const b = cm[tau] as number;
        const c = cm[tau + 1] as number;
        const den = a - 2 * b + c;
        const off = den ? (0.5 * (a - c)) / den : 0;
        found = 69 + 12 * Math.log2(fs / (tau + off) / 440);
        break;
      }
    }
    midis.push(found);
  }
  const minLen = Math.ceil(0.3 / 0.02);
  let best: { s: number; len: number; med: number } | null = null;
  for (let s = 0; s < midis.length; s++) {
    if (!Number.isFinite(midis[s] as number)) continue;
    let e = s;
    const seg: number[] = [];
    while (e < midis.length && Number.isFinite(midis[e] as number)) {
      seg.push(midis[e] as number);
      const sorted = [...seg].sort((p, q) => p - q);
      const med = sorted[Math.floor(sorted.length / 2)] as number;
      if (seg.some((m) => Math.abs(m - med) > 0.5)) {
        seg.pop();
        break;
      }
      e++;
    }
    if (seg.length >= minLen && (!best || seg.length > best.len)) {
      const sorted = [...seg].sort((p, q) => p - q);
      best = { s, len: seg.length, med: sorted[Math.floor(sorted.length / 2)] as number };
    }
  }
  if (!best) return null;
  return { midi: best.med, off: (best.s * hop) / fs, dur: (best.len * hop + W) / fs };
}

/** 起音偵測：10 ms 一格，比前一格高 6 dB 且離最大格 35 dB 以內算起音；片段 0.05–0.2 秒 */
function findChops(x: Float32Array, sr: number): Chop[] {
  const { hop, db } = frameDb(x, sr);
  const top = Math.max(...db);
  const out: Chop[] = [];
  let lastOn = -100;
  for (let i = 1; i < db.length; i++) {
    const v = db[i] as number;
    if (v > top - 35 && v - (db[i - 1] as number) > 6 && i - lastOn >= 6) {
      // 往後找到掉 25 dB 或下一個起音為止
      let peak = v;
      let e = i + 1;
      while (e < db.length && e - i < 20) {
        const w = db[e] as number;
        peak = Math.max(peak, w);
        if (w < peak - 25) break;
        if (w - (db[e - 1] as number) > 6 && e - i >= 5) break;
        e++;
      }
      const dur = Math.min(0.2, Math.max(0.05, ((e - i) * hop) / sr));
      out.push({ off: Math.max(0, (i * hop) / sr - 0.005), dur });
      lastOn = i;
    }
  }
  // 一個起音都找不到：整段當一片
  if (out.length === 0) out.push({ off: 0, dur: Math.min(0.2, x.length / sr) });
  return out;
}

function analyse(i: number, data: Float32Array, sr: number): SlotData {
  const buffer = new AudioBuffer({ length: data.length, sampleRate: sr, numberOfChannels: 1 });
  buffer.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
  return {
    buffer,
    pitch: i <= 1 ? findPitch(data, sr) : null,
    chops: i >= 3 ? findChops(data, sr) : [],
  };
}

function wav(data: Float32Array, sr: number): Blob {
  const buf = new ArrayBuffer(44 + data.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + data.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) {
    const s = Math.max(-1, Math.min(1, data[i] as number));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// ───────────── UI ─────────────

export function initRecorder(root: HTMLElement, onChange: () => void): Recorder {
  const slots: (SlotData | null)[] = [null, null, null, null, null];
  const raw: (Stored | null)[] = [null, null, null, null, null];
  let ctx: AudioContext | null = null;
  const getCtx = () => {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  };
  let busy = false;
  let dbOk = typeof indexedDB !== 'undefined';

  const head = document.createElement('p');
  head.className = 'rec-note';
  head.textContent =
    '錄的聲音只存在這個瀏覽器，不會上傳。每格最長 5 秒；錄完會自動去掉頭尾靜音、音量拉齊。也可以把音檔拖進格子裡。';
  const clearAll = document.createElement('button');
  clearAll.type = 'button';
  clearAll.textContent = '全部清除';
  head.append(' ', clearAll);
  root.append(head);

  type Row = {
    status: HTMLSpanElement;
    meter: HTMLSpanElement;
    rec: HTMLButtonElement;
    play: HTMLButtonElement;
    dl: HTMLButtonElement;
    clear: HTMLButtonElement;
    stop?: () => void;
  };
  const rows: Row[] = SLOTS.map((s, i) => {
    const box = document.createElement('div');
    box.className = 'rec-slot';
    const title = document.createElement('div');
    title.className = 'rec-title';
    title.textContent = s.label;
    const hint = document.createElement('div');
    hint.className = 'rec-hint';
    hint.textContent = s.hint;
    const btns = document.createElement('div');
    btns.className = 'rec-btns';
    const mk = (t: string) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = t;
      btns.append(b);
      return b;
    };
    const rec = mk('● 錄');
    const play = mk('▶ 聽');
    const dl = mk('下載');
    const clear = mk('清除');
    const load = mk('載入');
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = 'audio/*';
    file.hidden = true;
    btns.append(file);
    const meterWrap = document.createElement('span');
    meterWrap.className = 'rec-meter';
    const meter = document.createElement('span');
    meterWrap.append(meter);
    btns.append(meterWrap);
    const status = document.createElement('span');
    status.className = 'rec-status';
    box.append(title, hint, btns, status);
    root.append(box);

    rec.addEventListener('click', () => void record(i));
    play.addEventListener('click', () => listen(i));
    dl.addEventListener('click', () => download(i));
    clear.addEventListener('click', () => void setSlot(i, null));
    load.addEventListener('click', () => file.click());
    file.addEventListener('change', () => {
      const f = file.files?.[0];
      if (f) void loadFile(i, f);
      file.value = '';
    });
    box.addEventListener('dragover', (e) => {
      e.preventDefault();
      box.classList.add('drag');
    });
    box.addEventListener('dragleave', () => box.classList.remove('drag'));
    box.addEventListener('drop', (e) => {
      e.preventDefault();
      box.classList.remove('drag');
      const f = e.dataTransfer?.files[0];
      if (f) void loadFile(i, f);
    });
    return { status, meter, rec, play, dl, clear };
  });

  const row = (i: number) => rows[i] as Row;

  function describe(i: number) {
    const r = row(i);
    const sd = slots[i];
    r.play.disabled = !sd;
    r.dl.disabled = !sd;
    r.clear.disabled = !sd;
    if (!sd) {
      r.status.textContent = '（空）';
      return;
    }
    const sec = sd.buffer.duration.toFixed(2);
    let extra = '';
    if (i <= 1)
      extra = sd.pitch
        ? `　最穩的一段音高約 MIDI ${sd.pitch.midi.toFixed(1)}（${sd.pitch.off.toFixed(2)} 秒起、${sd.pitch.dur.toFixed(2)} 秒）`
        : '　量不到穩定音高：樹聲「人」會不變調，只過共振峰';
    if (i >= 3) extra = `　切出 ${sd.chops.length} 片`;
    r.status.textContent = `${sec} 秒${extra}${dbOk ? '' : '　（不能存：重新整理後會不見）'}`;
  }

  async function setSlot(i: number, data: Stored | null, save = true) {
    raw[i] = data;
    slots[i] = data ? analyse(i, data.data, data.sr) : null;
    describe(i);
    onChange();
    if (!save || !dbOk) return;
    try {
      if (data) await dbOp('readwrite', (s) => s.put(data, i));
      else await dbOp('readwrite', (s) => s.delete(i));
    } catch {
      dbOk = false;
      describe(i);
    }
  }

  async function fromAudioBuffer(i: number, b: AudioBuffer) {
    const clean = cleanUp(toMono(b), b.sampleRate);
    if (!clean) {
      row(i).status.textContent = '太短或太小聲，請再錄一次（或靠近麥克風一點）。';
      return;
    }
    await setSlot(i, { data: clean, sr: b.sampleRate });
  }

  async function loadFile(i: number, f: File) {
    try {
      const ab = await f.arrayBuffer();
      const b = await getCtx().decodeAudioData(ab);
      // 拖進來的檔最多取 10 秒
      if (b.duration > 10) {
        const cut = new AudioBuffer({
          length: Math.round(10 * b.sampleRate),
          sampleRate: b.sampleRate,
          numberOfChannels: 1,
        });
        cut.copyToChannel(toMono(b).slice(0, cut.length), 0);
        await fromAudioBuffer(i, cut);
      } else await fromAudioBuffer(i, b);
    } catch {
      row(i).status.textContent = '這個檔讀不了（瀏覽器不支援這種格式）。';
    }
  }

  async function record(i: number) {
    const r = row(i);
    if (r.stop) {
      r.stop();
      return;
    }
    if (busy) {
      r.status.textContent = '另一格正在錄，先停掉那一格。';
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      r.status.textContent =
        '這個瀏覽器不能錄音（或網址不是 https／localhost）。可以改用「載入」放音檔。';
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch (e) {
      const name = e instanceof DOMException ? e.name : '';
      r.status.textContent =
        name === 'NotAllowedError' || name === 'SecurityError'
          ? '麥克風被拒絕了。請在網址列旁的權限設定允許麥克風，再按一次「錄」。'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? '找不到麥克風。'
            : '麥克風打不開（可能被別的程式占用）。';
      return;
    }
    busy = true;
    const ac = getCtx();
    const srcNode = ac.createMediaStreamSource(stream);
    const an = ac.createAnalyser();
    an.fftSize = 1024;
    srcNode.connect(an);
    const buf = new Float32Array(an.fftSize);
    const chunks: Blob[] = [];
    const mr = new MediaRecorder(stream);
    mr.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    const t0 = performance.now();
    r.rec.textContent = '■ 停';
    const timer = setInterval(() => {
      const left = MAX_SEC - (performance.now() - t0) / 1000;
      an.getFloatTimeDomainData(buf);
      let s = 0;
      for (const v of buf) s += v * v;
      const db = 10 * Math.log10(s / buf.length + 1e-12);
      r.meter.style.width = `${Math.max(0, Math.min(100, ((db + 60) / 60) * 100))}%`;
      r.status.textContent = `錄音中… 還有 ${Math.max(0, left).toFixed(1)} 秒`;
      if (left <= 0) finish();
    }, 50);
    let done = false;
    function finish() {
      if (done) return;
      done = true;
      clearInterval(timer);
      if (mr.state !== 'inactive') mr.stop();
    }
    r.stop = finish;
    mr.onstop = async () => {
      for (const tr of stream.getTracks()) tr.stop();
      srcNode.disconnect();
      r.meter.style.width = '0%';
      r.rec.textContent = '● 錄';
      r.stop = undefined;
      busy = false;
      try {
        const blob = new Blob(chunks, { type: mr.mimeType });
        const b = await ac.decodeAudioData(await blob.arrayBuffer());
        await fromAudioBuffer(i, b);
      } catch {
        r.status.textContent = '錄到的聲音解不開，請再錄一次。';
      }
    };
    mr.start();
  }

  function listen(i: number) {
    const sd = slots[i];
    if (!sd) return;
    const ac = getCtx();
    const s = ac.createBufferSource();
    s.buffer = sd.buffer;
    s.connect(ac.destination);
    s.start();
  }

  function download(i: number) {
    const d = raw[i];
    if (!d) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(wav(d.data, d.sr));
    a.download = `proto-groove-voice-${i + 1}.wav`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  clearAll.addEventListener('click', () => {
    for (let i = 0; i < SLOTS.length; i++) void setSlot(i, null);
  });

  for (let i = 0; i < SLOTS.length; i++) describe(i);
  // 載入存著的
  if (dbOk) {
    void (async () => {
      try {
        for (let i = 0; i < SLOTS.length; i++) {
          const v = await dbOp<Stored | undefined>('readonly', (s) => s.get(i));
          if (v?.data && v.sr) await setSlot(i, v, false);
        }
      } catch {
        dbOk = false;
        head.append('（這個瀏覽器不能存錄音：重新整理後要重錄）');
      }
    })();
  }

  return {
    get: (i) => slots[i] ?? null,
    recorded: () => slots.map((s) => s !== null),
  };
}
