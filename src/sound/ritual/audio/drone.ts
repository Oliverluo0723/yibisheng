import * as Tone from 'tone';
import type { Loader } from '../../botanica/audio/loader';
import { samplesByRole } from '../../botanica/manifest';
import { mtof } from '../scale';
import type { DroneVoice } from '../types';
import type { RitualBus } from './bus';

/** 弦樂 D3、A3、D4（在 150–800 Hz 裡）；演出時跟著根音整組移 */
const DRONE_MIDI = [50, 57, 62];
/** 兩支鋸齒 D3、A3（A3 微走音） */
const SAW_HZ = [mtof(50), mtof(57) * 1.003];
/**
 * 弦樂樣本約 3 秒、不循環：每小節重彈，靠 attack 1.2／release 3 交疊成一直續。
 * 長度與力度照試聽頁的現值（2.2 秒、0.7；量表是用這組驗的），不是計畫寫的「一小節多 0.6 秒、0.5」。
 */
const STRING_DUR = 2.2;
const STRING_VEL = 0.7;
const STRING_DB = -14;
const DRONE_BASE = 1;
const DRONE_SEND = 0.12;
/** 鋸齒的量；簧片感（鋸齒在 1 kHz 附近的泛音，2026-11-28 從 1.6 kHz 調低）補持續的 1–3 kHz，不增加波峰 */
const SAW_GAIN = 0.05;
const AIR_VOL = 2;
/** 低鳴開 0.6 秒、關 1.5 秒 */
const ON_SEC = 0.6;
const OFF_SEC = 1.5;
/** 破：悶掉時簧片感剩這麼多、弦樂的低通降到這裡；進出用這麼久（幾乎瞬間，跟著破的衝擊） */
const MUFFLE_AIR = 0.15;
const MUFFLE_STR_HZ = 350;
const STR_HZ = 700;
const MUFFLE_SEC = 0.03;

/**
 * 低鳴（spec §6，移植 z.ts）：弦樂取樣過低通 700 Hz ＋ 兩支微走音的鋸齒（D3、A3）過會晃的低通
 * ＋ 同一組鋸齒的 1 kHz 簧片感，全部經過一個開關（gate）。弦樂素材沒載好時 bar() 安靜略過。
 */
export class Drone implements DroneVoice {
  private readonly gate = new Tone.Gain(0);
  private readonly vol = new Tone.Gain(DRONE_BASE);
  private readonly send = new Tone.Gain(DRONE_SEND);
  private readonly strLP = new Tone.Filter({ frequency: STR_HZ, type: 'lowpass', rolloff: -24 });
  private readonly saws = SAW_HZ.map((hz) => new Tone.Oscillator(hz, 'sawtooth'));
  private readonly sawGain = new Tone.Gain(SAW_GAIN);
  private readonly sawLP = new Tone.Filter({ frequency: 550, type: 'lowpass', rolloff: -24 });
  // 慢慢晃一點，不然太死
  private readonly sawLfo = new Tone.LFO({ frequency: 0.07, min: 420, max: 700 });
  private readonly airBP = new Tone.Filter({ frequency: 1000, type: 'bandpass', Q: 0.8 });
  private readonly airVol = new Tone.Gain(AIR_VOL);
  private sampler: Tone.Sampler | null = null;
  private disposed = false;
  /** 根音（相對 D 的半音） */
  private semi = 0;

  constructor(
    bus: RitualBus,
    private readonly loader: Loader,
  ) {
    this.gate.chain(this.vol, bus.channel('drone'));
    this.vol.chain(this.send, bus.send('drone'));
    this.strLP.connect(this.gate);
    for (const s of this.saws) s.connect(this.sawGain);
    this.sawGain.chain(this.sawLP, this.gate);
    this.sawGain.chain(this.airBP, this.airVol, this.gate);
    this.sawLfo.connect(this.sawLP.frequency);
    this.sawLfo.start();
    for (const s of this.saws) s.start();
    if (loader.ready('ostr')) this.makeSampler();
    else void loader.loadRole('ostr').then(() => this.makeSampler());
  }

  /** 用 Loader 已經載好的 buffer 建（不在這裡另外發請求，離線算圖也不用等） */
  private makeSampler(): void {
    if (this.disposed || this.sampler || !this.loader.ready('ostr')) return;
    const urls: Record<number, Tone.ToneAudioBuffer> = {};
    for (const s of samplesByRole('ostr')) {
      const buf = this.loader.get(s.id);
      if (buf && s.midi !== undefined) urls[s.midi] = buf;
    }
    this.sampler = new Tone.Sampler({ urls, attack: 1.2, release: 3, volume: STRING_DB });
    this.sampler.connect(this.strLP);
  }

  setOn(on: boolean, at: number): void {
    const g = this.gate.gain;
    g.cancelAndHoldAtTime(at);
    g.linearRampToValueAtTime(on ? 1 : 0, at + (on ? ON_SEC : OFF_SEC));
  }

  /** 每小節重彈弦樂（用現在的根音）；素材沒載好就略過 */
  bar(at: number): void {
    if (!this.sampler) return;
    const notes = DRONE_MIDI.map((m) => Tone.Frequency(m + this.semi, 'midi').toNote());
    this.sampler.triggerAttackRelease(notes, STRING_DUR, at, STRING_VEL);
  }

  /**
   * 換根音：兩支鋸齒從 at 起用 glideSec 滑過去（不重新起音）。弦樂取樣不能滑：
   * 下一次每小節重彈起用新的音，跟還在放的舊音交疊（attack 1.2、release 3）
   */
  setRoot(semi: number, at: number, glideSec: number): void {
    this.semi = Number.isFinite(semi) ? semi : 0;
    const r = 2 ** (this.semi / 12);
    const g = Number.isFinite(glideSec) && glideSec > 0 ? glideSec : 0.01;
    this.saws.forEach((s, i) => {
      const f = s.frequency;
      f.cancelAndHoldAtTime(at);
      f.exponentialRampToValueAtTime((SAW_HZ[i] as number) * r, at + g);
    });
  }

  /** 破：簧片感收掉、弦樂的低通往下（悶）；false 回來 */
  muffle(on: boolean, at: number): void {
    const air = this.airVol.gain;
    air.cancelAndHoldAtTime(at);
    air.linearRampToValueAtTime(on ? AIR_VOL * MUFFLE_AIR : AIR_VOL, at + MUFFLE_SEC);
    const f = this.strLP.frequency;
    f.cancelAndHoldAtTime(at);
    f.exponentialRampToValueAtTime(on ? MUFFLE_STR_HZ : STR_HZ, at + MUFFLE_SEC);
  }

  dispose(): void {
    this.disposed = true;
    this.sampler?.dispose();
    this.sampler = null;
    this.sawLfo.dispose();
    for (const s of this.saws) s.dispose();
    for (const n of [
      this.gate,
      this.vol,
      this.send,
      this.strLP,
      this.sawGain,
      this.sawLP,
      this.airBP,
      this.airVol,
    ]) {
      n.dispose();
    }
  }
}
