/**
 * 錄音區：使用者錄自己的聲音（五格）。只存在這個瀏覽器的 IndexedDB，不會上傳。
 * 錄完自動：去頭尾靜音、峰值正規化到 −3 dB、量音高（YIN）或切起音片段。
 * 這個檔不碰 Tone.js：用自己的 AudioContext 錄音與試聽，給外面的是原生 AudioBuffer。
 */

import {
  analyseSlot,
  type Chop,
  cleanUp,
  mixDown,
  type Pitch,
} from '../../src/sound/ritual/voice/analyse';

export type { Chop, Pitch };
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
/**
 * CC0 人聲素材（BigSoundBank、Karoryfer 272 Merry Orks），轉檔見 scripts/convert-voices.sh、
 * 出處見 public/sounds/README.md。每格的第一個是預設：那格沒錄過音就先載它（不存進 IndexedDB，
 * 所以自己錄的或手動選的永遠優先；按「清除」後那格是空的，重新整理又會回到預設）。
 */
const CC0: readonly (readonly [file: string, label: string])[][] = [
  [
    ['voice-1-overtone-c.mp3', '泛音唱法 C'],
    ['voice-1-overtone-d.mp3', '泛音唱法 D'],
    ['voice-1-overtone-e.mp3', '泛音唱法 E'],
    ['voice-1-overtone-g.mp3', '泛音唱法 G'],
    ['voice-1-overtone-a.mp3', '泛音唱法 A'],
  ],
  [
    ['voice-2-orks-vowels.mp3', 'Orks 吼的長母音 ×4'],
    ['voice-2-overtone-c-down12.mp3', '泛音唱法 C 降八度'],
  ],
  [
    ['voice-3-sigh-mouth.mp3', '嘆氣（嘴）'],
    ['voice-3-sigh-nose.mp3', '嘆氣（鼻）'],
    ['voice-3-man-breathing.mp3', '男聲呼吸（前 10 秒）'],
    ['voice-3-orks-inhales.mp3', 'Orks 吸氣 ×6'],
  ],
  [
    ['voice-4-tongue-clicks.mp3', '彈舌'],
    ['voice-4-mouth-noises-1.mp3', '嘴巴聲 #1'],
    ['voice-4-mouth-noises-3.mp3', '嘴巴聲 #3'],
  ],
  [
    ['voice-5-orks-shouts-1.mp3', 'Orks 吼的單音節（第一組）'],
    ['voice-5-orks-shouts-2.mp3', 'Orks 吼的單音節（第二組）'],
  ],
];
const CC0_BASE = `${import.meta.env.BASE_URL}sounds/`;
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
  return mixDown(Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c)));
}

/** 處理（去靜音、正規化、量音高、切片）在 src/sound/ritual/voice/analyse.ts，這裡只包成 AudioBuffer */
function analyse(i: number, data: Float32Array, sr: number): SlotData {
  const a = analyseSlot(i, data, sr);
  const buffer = new AudioBuffer({ length: data.length, sampleRate: sr, numberOfChannels: 1 });
  buffer.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
  return { buffer, pitch: a.pitch, chops: a.chops };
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
  /** 這格現在是哪個 CC0 檔（自己錄的、拖進來的、清除後是 null） */
  const cc0Name: (string | null)[] = [null, null, null, null, null];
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
    '錄的聲音只存在這個瀏覽器，不會上傳。每格最長 5 秒；錄完會自動去掉頭尾靜音、音量拉齊。也可以把音檔拖進格子裡。沒錄過的格子先用 CC0 素材，「CC0 素材…」可以換。';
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
    const pick = document.createElement('select');
    pick.append(new Option('CC0 素材…', ''));
    for (const [f, label] of CC0[i] ?? []) pick.append(new Option(label, f));
    btns.append(pick);
    pick.addEventListener('change', () => {
      const f = pick.value;
      pick.value = '';
      if (f) void loadCc0(i, f);
    });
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
    const name = cc0Name[i];
    const label = name ? CC0[i]?.find(([f]) => f === name)?.[1] : undefined;
    const src = label ? `CC0：${label}　` : '';
    r.status.textContent = `${src}${sec} 秒${extra}${dbOk ? '' : '　（不能存：重新整理後會不見）'}`;
  }

  async function setSlot(i: number, data: Stored | null, save = true) {
    raw[i] = data;
    cc0Name[i] = null;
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

  async function fromAudioBuffer(i: number, b: AudioBuffer, save = true) {
    const clean = cleanUp(toMono(b), b.sampleRate);
    if (!clean) {
      row(i).status.textContent = '太短或太小聲，請再錄一次（或靠近麥克風一點）。';
      return;
    }
    await setSlot(i, { data: clean, sr: b.sampleRate }, save);
  }

  /** save＝false：預設載入，不存（見 CC0 的說明） */
  async function loadCc0(i: number, name: string, save = true) {
    row(i).status.textContent = '讀取中…';
    try {
      const res = await fetch(CC0_BASE + name);
      if (!res.ok) throw new Error(String(res.status));
      await loadFile(i, await res.blob(), save);
      if (!slots[i]) return;
      cc0Name[i] = name;
      describe(i);
    } catch {
      row(i).status.textContent = `讀不到 ${name}。`;
    }
  }

  async function loadFile(i: number, f: Blob, save = true) {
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
        await fromAudioBuffer(i, cut, save);
      } else await fromAudioBuffer(i, b, save);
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
  // 載入存著的；沒存東西的格子載那格的預設 CC0 素材
  void (async () => {
    if (dbOk) {
      try {
        for (let i = 0; i < SLOTS.length; i++) {
          const v = await dbOp<Stored | undefined>('readonly', (s) => s.get(i));
          if (v?.data && v.sr) await setSlot(i, v, false);
        }
      } catch {
        dbOk = false;
        head.append('（這個瀏覽器不能存錄音：重新整理後要重錄）');
      }
    }
    for (let i = 0; i < SLOTS.length; i++) {
      const first = CC0[i]?.[0]?.[0];
      if (!slots[i] && first) await loadCc0(i, first, false);
    }
  })();

  return {
    get: (i) => slots[i] ?? null,
    recorded: () => slots.map((s) => s !== null),
  };
}
