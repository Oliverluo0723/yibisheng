import * as Tone from 'tone';
import { mulberry32 } from '../../src/growth/rng';
import type { Recorder } from './z-rec';

/**
 * 六個特別聲音 ＋ 人聲點綴。每個一個開關、一支音量滑桿，都進 z 頁同一條總線。
 * 時間都用 Transport 回呼給的 time（不另外 max(now)）；手動的（敲、折一枝、喉音）才用 Tone.now()。
 */

export type ExtraId = 'throat' | 'gong' | 'harp' | 'inhale' | 'crack' | 'breath' | 'sprinkle';
type ExtraDef = { id: ExtraId; name: string; hint: string; base: number; needs?: string };
const DEFS: ExtraDef[] = [
  {
    id: 'throat',
    name: '喉音',
    hint: '在下面「畫這裡」按住拖：慢＝嗚、快＝啊；上下選音高。',
    base: 0.5,
  },
  { id: 'gong', name: '暗鑼', hint: '層往上換（進層 2、層 3）的小節線自動敲一下。', base: 0.35 },
  { id: 'harp', name: '口簧', hint: '只在層 3：反拍之間的十六分音符上「嗡哇」。', base: 0.3 },
  {
    id: 'inhale',
    name: '吸入',
    hint: '有換層在排隊時，在換層前最後一拍漸強，小節線切斷。',
    base: 0.35,
  },
  { id: 'crack', name: '枯聲', hint: '每 2–4 小節自動折一枝（也可手動）。', base: 0.4 },
  {
    id: 'breath',
    name: '呼吸',
    hint: '兩小節一吸一吐，很小聲；有錄第 3 格就用你的氣聲。',
    base: 0.25,
  },
  {
    id: 'sprinkle',
    name: '人聲點綴',
    hint: '用第 4、5 格的切片點在反拍之間（層 2 稀、層 3 密）。',
    base: 0.4,
    needs: '要先在錄音區錄第 4 或第 5 格',
  },
];

export type BarInfo = {
  layer: number;
  prevLayer: number;
  bar: number;
  phrase: number;
  sixteenth: number;
};
export type StepInfo = {
  layer: number;
  phrase: number;
  bar: number;
  sixteenth: number;
  queued: boolean;
};

export type Extras = {
  onBar(time: number, b: BarInfo): void;
  onStep(time: number, s: number, st: StepInfo): void;
  stopAll(): void;
  /** 主音訊圖建好後接上總線與房間殘響（在那之前什麼都不出聲） */
  attach(bus: Tone.ToneAudioNode, room: Tone.ToneAudioNode): void;
  /** 錄音改變時呼叫：換呼吸的音源、更新點綴是否可用 */
  refreshSources(): void;
  state(): Record<ExtraId, boolean>;
};

const mtof = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** 喉音母音：嗚 → 喔 → 啊（男聲的前三個共振峰，略往暗的方向調） */
const VOWELS = [
  [300, 870, 2240],
  [470, 820, 2300],
  [730, 1090, 2440],
];
const FORMANT_GAIN = [1, 0.45, 0.12];

/** 口簧：2 小節的固定動機（自己寫的），落在反拍之間；peak＝帶通掃到多高 */
const HARP: { at: number; peak: number; vel: number }[] = [
  { at: 1, peak: 1300, vel: 0.8 },
  { at: 6, peak: 1000, vel: 0.6 },
  { at: 7, peak: 1400, vel: 0.9 },
  { at: 10, peak: 900, vel: 0.6 },
  { at: 14, peak: 1200, vel: 0.8 },
  { at: 17, peak: 1400, vel: 0.9 },
  { at: 19, peak: 1000, vel: 0.6 },
  { at: 22, peak: 1300, vel: 0.8 },
  { at: 25, peak: 900, vel: 0.5 },
  { at: 27, peak: 1200, vel: 0.7 },
  { at: 30, peak: 1400, vel: 0.9 },
];

/**
 * 人聲點綴：4 小節的固定型（自己寫的），每小節的格子都避開 0、4、8、12。
 * dense＝只有層 3 才響的那幾下；semi＝小幅變調。
 */
const SPRINKLE: { bar: number; s: number; dense: boolean; semi: number }[] = [
  { bar: 0, s: 3, dense: false, semi: 0 },
  { bar: 0, s: 6, dense: true, semi: -3 },
  { bar: 0, s: 10, dense: false, semi: 2 },
  { bar: 0, s: 14, dense: true, semi: -5 },
  { bar: 1, s: 2, dense: true, semi: 3 },
  { bar: 1, s: 7, dense: false, semi: 0 },
  { bar: 1, s: 11, dense: true, semi: -2 },
  { bar: 1, s: 13, dense: false, semi: 5 },
  { bar: 1, s: 15, dense: true, semi: 0 },
  { bar: 2, s: 3, dense: false, semi: -3 },
  { bar: 2, s: 5, dense: true, semi: 2 },
  { bar: 2, s: 9, dense: true, semi: 0 },
  { bar: 2, s: 14, dense: false, semi: -5 },
  { bar: 3, s: 1, dense: true, semi: 3 },
  { bar: 3, s: 6, dense: false, semi: 0 },
  { bar: 3, s: 10, dense: false, semi: 2 },
  { bar: 3, s: 11, dense: true, semi: -2 },
  { bar: 3, s: 15, dense: true, semi: 5 },
];

/** 暗鑼：不成整數比的分音（基頻 98 Hz，G2 在五聲裡），各自的衰減秒數 */
const GONG = [
  { r: 1, a: 1, d: 5.5 },
  { r: 1.47, a: 0.6, d: 5 },
  { r: 2.09, a: 0.45, d: 4.5 },
  { r: 2.56, a: 0.35, d: 4 },
  { r: 3.18, a: 0.25, d: 3.5 },
  { r: 3.74, a: 0.18, d: 3 },
  { r: 4.53, a: 0.12, d: 2.5 },
];

export function createExtras(env: {
  rec: Recorder;
  root: HTMLElement;
  pad: HTMLElement;
  onChange: () => void;
}): Extras {
  const { rec } = env;
  const bus = new Tone.Gain(1);
  const room = new Tone.Gain(1);
  let attached = false;
  const on = Object.fromEntries(DEFS.map((d) => [d.id, false])) as Record<ExtraId, boolean>;
  const vol = Object.fromEntries(DEFS.map((d) => [d.id, new Tone.Gain(0).connect(bus)])) as Record<
    ExtraId,
    Tone.Gain
  >;
  const level = Object.fromEntries(DEFS.map((d) => [d.id, 1])) as Record<ExtraId, number>;
  const setVol = (id: ExtraId) =>
    vol[id].gain.rampTo(
      on[id] ? (DEFS.find((d) => d.id === id) as ExtraDef).base * level[id] : 0,
      0.05,
    );

  // ───── 喉音 ─────
  const tSaw = new Tone.Oscillator(mtof(38), 'sawtooth');
  const tPulse = new Tone.PulseOscillator(mtof(38), 0.3);
  const tPulseGain = new Tone.Gain(0.5);
  const tSrc = new Tone.Gain(0.5);
  tSaw.connect(tSrc);
  tPulse.chain(tPulseGain, tSrc);
  // 抖動（很慢的隨機）＋ 很慢的顫音，都加在 detune 上（cents）
  const jitter = new Tone.Noise('brown');
  const jitLP = new Tone.Filter(6, 'lowpass');
  const jitAmt = new Tone.Gain(60);
  jitter.chain(jitLP, jitAmt);
  const vib = new Tone.LFO({ frequency: 3.2, min: -10, max: 10 });
  for (const o of [tSaw, tPulse]) {
    jitAmt.connect(o.detune);
    vib.connect(o.detune);
  }
  const tEnv = new Tone.Gain(0);
  const tLP = new Tone.Filter({ frequency: 2500, type: 'lowpass', rolloff: -24 });
  tEnv.chain(tLP, vol.throat);
  const formants = VOWELS[0]?.map((f, i) => {
    const bp = new Tone.Filter({ frequency: f, type: 'bandpass', Q: 6 + i * 2 });
    const g = new Tone.Gain((FORMANT_GAIN[i] as number) * 4);
    tSrc.chain(bp, g, tEnv);
    return bp;
  }) as Tone.Filter[];
  let throatStarted = false;
  function startThroatSources() {
    if (throatStarted) return;
    throatStarted = true;
    tSaw.start();
    tPulse.start();
    jitter.start();
    vib.start();
  }
  function setVowel(open: number) {
    const x = Math.max(0, Math.min(1, open)) * 2;
    const i = Math.min(1, Math.floor(x));
    const f = x - i;
    formants.forEach((bp, k) => {
      const a = (VOWELS[i] as number[])[k] as number;
      const b = (VOWELS[i + 1] as number[])[k] as number;
      bp.frequency.rampTo(a + (b - a) * f, 0.08);
    });
  }

  // ───── 暗鑼 ─────
  const gongLP = new Tone.Filter({ frequency: 900, type: 'lowpass', rolloff: -12 });
  gongLP.connect(vol.gong);
  const gongSend = new Tone.Gain(0.6).connect(room);
  vol.gong.connect(gongSend);
  function strike(t: number) {
    for (const p of GONG) {
      const o = new Tone.ToneOscillatorNode(98 * p.r, 'sine');
      const e = new Tone.Gain(0);
      o.chain(e, gongLP);
      e.gain.setValueAtTime(0, t);
      e.gain.linearRampToValueAtTime(p.a * 0.25, t + 0.006);
      e.gain.setTargetAtTime(0, t + 0.006, p.d / 5);
      o.onended = () => {
        o.dispose();
        e.dispose();
      };
      o.start(t);
      o.stop(t + p.d + 0.2);
    }
  }

  // ───── 口簧 ─────
  const hOsc = new Tone.PulseOscillator(mtof(38), 0.15);
  const hBP = new Tone.Filter({ frequency: 400, type: 'bandpass', Q: 9 });
  const hEnv = new Tone.Gain(0);
  hOsc.chain(hBP, hEnv, vol.harp);
  let harpStarted = false;
  function harpNote(t: number, peak: number, v: number) {
    if (!harpStarted) {
      harpStarted = true;
      hOsc.start();
    }
    const f = hBP.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(400, t);
    f.exponentialRampToValueAtTime(peak, t + 0.04);
    f.exponentialRampToValueAtTime(600, t + 0.18);
    const e = hEnv.gain;
    e.cancelAndHoldAtTime(t);
    e.linearRampToValueAtTime(v, t + 0.004);
    e.setTargetAtTime(0, t + 0.004, 0.07);
  }

  // ───── 吸入 ─────
  const iNoise = new Tone.Noise('pink');
  const iBP = new Tone.Filter({ frequency: 500, type: 'bandpass', Q: 1.2 });
  const iTone = new Tone.Oscillator(mtof(50), 'triangle');
  const iToneGain = new Tone.Gain(0.15);
  const iEnv = new Tone.Gain(0);
  iNoise.connect(iBP);
  iBP.connect(iEnv);
  iTone.chain(iToneGain, iEnv);
  iEnv.connect(vol.inhale);
  let inhaleStarted = false;
  function inhale(t: number, beat: number) {
    if (!inhaleStarted) {
      inhaleStarted = true;
      iNoise.start();
      iTone.start();
    }
    const end = t + beat;
    iBP.frequency.cancelScheduledValues(t);
    iBP.frequency.setValueAtTime(500, t);
    iBP.frequency.exponentialRampToValueAtTime(1500, end);
    iTone.frequency.cancelScheduledValues(t);
    iTone.frequency.setValueAtTime(mtof(50), t);
    iTone.frequency.exponentialRampToValueAtTime(mtof(62), end);
    const e = iEnv.gain;
    e.cancelAndHoldAtTime(t);
    e.setValueAtTime(0.003, t);
    e.exponentialRampToValueAtTime(1, end - 0.003);
    // 在小節線瞬間切斷
    e.linearRampToValueAtTime(0, end);
  }

  // ───── 枯聲 ─────
  const cNoise = new Tone.NoiseSynth({
    noise: { type: 'white' },
    envelope: { attack: 0.0005, decay: 0.008, sustain: 0, release: 0.003 },
  });
  const cBP = new Tone.Filter({ frequency: 1500, type: 'bandpass', Q: 2.5 });
  cNoise.chain(cBP, vol.crack);
  const crackRng = mulberry32(3131);
  let nextCrack = 2;
  function crack(t: number, r: () => number) {
    const n = 3 + Math.floor(r() * 4);
    let tt = t;
    for (let i = 0; i < n; i++) {
      const dur = 0.005 + r() * 0.01;
      cBP.frequency.setValueAtTime(800 + r() * 1700, tt);
      cNoise.triggerAttackRelease(dur, tt, 0.6 + r() * 0.4);
      tt += dur + 0.02 + r() * 0.04;
    }
    // 很低的悶響
    const o = new Tone.ToneOscillatorNode(60, 'sine');
    const e = new Tone.Gain(0);
    o.chain(e, vol.crack);
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(0.6, t + 0.004);
    e.gain.setTargetAtTime(0, t + 0.004, 0.025);
    o.onended = () => {
      o.dispose();
      e.dispose();
    };
    o.start(t);
    o.stop(t + 0.12);
  }

  // ───── 呼吸 ─────
  const bNoise = new Tone.Noise('pink');
  const bBP = new Tone.Filter({ frequency: 700, type: 'bandpass', Q: 0.7 });
  const bEnv = new Tone.Gain(0);
  bBP.chain(bEnv, vol.breath);
  let breathSrc: Tone.Noise | Tone.GrainPlayer = bNoise;
  let breathStarted = false;
  let breathBuf: AudioBuffer | null = null;
  function ensureBreath() {
    if (breathStarted) return;
    breathStarted = true;
    breathSrc.connect(bBP);
    breathSrc.start();
  }
  function setBreathSource() {
    const b = rec.get(2)?.buffer ?? null;
    if (b === breathBuf) return;
    breathBuf = b;
    const was = breathStarted;
    if (breathStarted) {
      breathSrc.stop();
      breathSrc.disconnect();
      if (breathSrc !== bNoise) breathSrc.dispose();
    }
    breathStarted = false;
    breathSrc = b
      ? new Tone.GrainPlayer({
          url: new Tone.ToneAudioBuffer(b),
          loop: true,
          grainSize: 0.25,
          overlap: 0.12,
        })
      : bNoise;
    if (was) ensureBreath();
  }

  // ───── 人聲點綴 ─────
  const spSend = new Tone.Gain(0.25).connect(room);
  vol.sprinkle.connect(spSend);
  let spBufs: { buf: Tone.ToneAudioBuffer; off: number; dur: number }[] = [];
  let spKey = '';
  function setSprinkleSource() {
    const parts = [3, 4].map((i) => rec.get(i));
    const key = parts.map((p) => (p ? p.buffer.length : 0)).join(',');
    if (key === spKey) return;
    spKey = key;
    spBufs = [];
    for (const p of parts) {
      if (!p) continue;
      const buf = new Tone.ToneAudioBuffer(p.buffer);
      for (const c of p.chops) spBufs.push({ buf, off: c.off, dur: c.dur });
    }
  }
  function sprinkle(t: number, idx: number, semi: number) {
    if (spBufs.length === 0) return;
    const c = spBufs[idx % spBufs.length] as (typeof spBufs)[number];
    const src = new Tone.ToneBufferSource({
      url: c.buf,
      playbackRate: 2 ** (semi / 12),
      fadeIn: 0.003,
      fadeOut: 0.02,
    }).connect(vol.sprinkle);
    src.onended = () => src.dispose();
    src.start(t, c.off, c.dur / 2 ** (semi / 12));
  }

  // ───── UI ─────
  const btnEls: Partial<Record<ExtraId, HTMLButtonElement>> = {};
  const chkEls: Partial<Record<ExtraId, HTMLInputElement>> = {};
  const needEls: Partial<Record<ExtraId, HTMLSpanElement>> = {};
  for (const d of DEFS) {
    const row = document.createElement('div');
    row.className = 'ex-row';
    const lab = document.createElement('label');
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    lab.append(chk, ` ${d.name}`);
    const range = document.createElement('input');
    range.type = 'range';
    range.min = '0';
    range.max = '1.5';
    range.step = '0.01';
    range.value = '1';
    const out = document.createElement('output');
    out.textContent = '×1.00';
    const hint = document.createElement('span');
    hint.className = 'ex-hint';
    hint.textContent = d.hint;
    row.append(lab, range, out);
    if (d.id === 'gong' || d.id === 'crack') {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = d.id === 'gong' ? '敲' : '折一枝';
      b.addEventListener('click', async () => {
        if (!attached) return;
        await Tone.start();
        const t = Tone.now() + 0.02;
        if (d.id === 'gong') strike(t);
        else crack(t, Math.random);
      });
      row.append(b);
      btnEls[d.id] = b;
    }
    row.append(hint);
    if (d.needs) {
      const n = document.createElement('span');
      n.className = 'ex-need';
      n.textContent = `（${d.needs}）`;
      row.append(n);
      needEls[d.id] = n;
    }
    chk.addEventListener('change', () => {
      on[d.id] = chk.checked;
      setVol(d.id);
      if (d.id === 'breath' && !chk.checked) bEnv.gain.rampTo(0, 0.2);
      env.onChange();
    });
    range.addEventListener('input', () => {
      level[d.id] = Number(range.value);
      out.textContent = `×${level[d.id].toFixed(2)}`;
      setVol(d.id);
    });
    chkEls[d.id] = chk;
    env.root.append(row);
  }

  // 喉音的「畫這裡」：按下出聲、拖動速度決定母音、上下決定音高
  const PAD_NOTES = [38, 41, 43, 45, 48]; // D2 F2 G2 A2 C3
  let down = false;
  let lastX = 0;
  let lastY = 0;
  let lastT = 0;
  let speed = 0;
  const pad = env.pad;
  pad.addEventListener('pointerdown', async (e) => {
    pad.setPointerCapture(e.pointerId);
    if (!attached) {
      pad.dataset.msg = '（先按上面任一顆層的按鈕開始，才接得上聲音）';
      return;
    }
    await Tone.start();
    startThroatSources();
    down = true;
    const rect = pad.getBoundingClientRect();
    const yN = 1 - (e.clientY - rect.top) / rect.height;
    const m = PAD_NOTES[
      Math.min(PAD_NOTES.length - 1, Math.floor(yN * PAD_NOTES.length))
    ] as number;
    const t = Tone.now();
    for (const o of [tSaw, tPulse]) o.frequency.setValueAtTime(mtof(m), t);
    tEnv.gain.cancelAndHoldAtTime(t);
    tEnv.gain.linearRampToValueAtTime(1, t + 0.08);
    lastX = e.clientX;
    lastY = e.clientY;
    lastT = performance.now();
    speed = 0;
    setVowel(0);
    pad.classList.add('down');
    if (!on.throat) pad.dataset.msg = '（喉音的開關沒開，開了才聽得到）';
    else delete pad.dataset.msg;
  });
  pad.addEventListener('pointermove', (e) => {
    if (!down) return;
    const now = performance.now();
    const dt = Math.max(1, now - lastT) / 1000;
    const v = Math.hypot(e.clientX - lastX, e.clientY - lastY) / dt;
    // 平滑一下（px/s）
    speed = speed * 0.7 + v * 0.3;
    lastX = e.clientX;
    lastY = e.clientY;
    lastT = now;
    setVowel(speed / 1500);
  });
  const release = () => {
    if (!down) return;
    down = false;
    const t = Tone.now();
    tEnv.gain.cancelAndHoldAtTime(t);
    tEnv.gain.linearRampToValueAtTime(0, t + 0.4);
    pad.classList.remove('down');
  };
  pad.addEventListener('pointerup', release);
  pad.addEventListener('pointercancel', release);
  pad.addEventListener('lostpointercapture', release);
  // 停著不動時母音慢慢合回來
  setInterval(() => {
    if (!down) return;
    if (performance.now() - lastT > 60) {
      speed *= 0.8;
      setVowel(speed / 1500);
    }
  }, 60);

  function refreshSources() {
    setBreathSource();
    setSprinkleSource();
    const has = spBufs.length > 0;
    const n = needEls.sprinkle;
    if (n) n.hidden = has;
  }
  refreshSources();

  return {
    onBar(time, b) {
      // 暗鑼：層往上換到 2、3 的那個小節線
      if (on.gong && b.layer > b.prevLayer && b.layer >= 2) strike(time);
      // 枯聲：每 2–4 小節（固定種子），落在小節裡某個十六分音符上
      if (on.crack && b.layer > 0 && b.bar >= nextCrack) {
        const s = Math.floor(crackRng() * 16);
        crack(time + s * b.sixteenth, crackRng);
        nextCrack = b.bar + 2 + Math.floor(crackRng() * 3);
      }
      // 呼吸：兩小節一循環，一小節吸（漸強、帶通往上）、一小節吐
      const e = bEnv.gain;
      const barSec = b.sixteenth * 16;
      if (on.breath && b.layer >= 1) {
        ensureBreath();
        const inhaling = b.bar % 2 === 0;
        e.cancelAndHoldAtTime(time);
        e.linearRampToValueAtTime(inhaling ? 1 : 0.05, time + barSec);
        bBP.frequency.cancelScheduledValues(time);
        bBP.frequency.setValueAtTime(inhaling ? 600 : 1000, time);
        bBP.frequency.exponentialRampToValueAtTime(inhaling ? 1000 : 600, time + barSec);
      } else {
        e.cancelAndHoldAtTime(time);
        e.linearRampToValueAtTime(0, time + 0.2);
      }
    },
    onStep(time, s, st) {
      if (st.layer === 0) return;
      if (on.harp && st.layer === 3) {
        const at = (st.phrase % 2) * 16 + s;
        for (const h of HARP) if (h.at === at) harpNote(time, h.peak, h.vel);
      }
      if (on.inhale && st.queued && s === 12) inhale(time, st.sixteenth * 4);
      if (on.sprinkle && st.layer >= 2) {
        SPRINKLE.forEach((x, idx) => {
          if (x.bar === st.phrase && x.s === s && (st.layer === 3 || !x.dense))
            sprinkle(time, idx, x.semi);
        });
      }
    },
    stopAll() {
      const t = Tone.now();
      for (const g of [tEnv, hEnv, iEnv, bEnv]) {
        g.gain.cancelAndHoldAtTime(t);
        g.gain.linearRampToValueAtTime(0, t + 0.1);
      }
    },
    refreshSources,
    attach(b, r) {
      if (attached) return;
      attached = true;
      bus.connect(b);
      room.connect(r);
      delete pad.dataset.msg;
    },
    state: () => ({ ...on }),
  };
}
