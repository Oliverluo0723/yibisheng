import * as Tone from 'tone';
import type { TopVoice } from '../types';
import type { RitualBus } from './bus';

// 各聲音的基準音量（試聽頁 experiments/proto-sharp 量過的比例；面板的音量乘在 bus.channel 上）
const LEVEL = 2.5;
const CLICK = 0.35;
const CLAP_BODY = 0.8;
const CLAP_TOP = 0.18;
const METAL = 0.07;
const HAT = 0.07;

/**
 * 尖的一層（拍、金屬、細碎高音）與重擊起音的尖，移植自試聽頁 experiments/proto-sharp/synth.ts。
 * 每一下都是用完就丟的原生節點，建在 Tone 的那個 AudioContext 上（離線算圖時就是離線的那個）。
 * 這幾路在總線上不過低通（bus.ts 的 OPEN）。
 */
export class Top implements TopVoice {
  private readonly ctx = Tone.getContext().rawContext as unknown as BaseAudioContext;
  private readonly noise: AudioBuffer;
  private readonly out: GainNode;
  private readonly clickOut: GainNode;

  constructor(bus: RitualBus) {
    const { ctx } = this;
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    // 固定種子：離線算出來每次一樣
    let s = 20261205;
    for (let i = 0; i < data.length; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      data[i] = (s / 4294967296) * 2 - 1;
    }
    this.out = ctx.createGain();
    this.out.gain.value = LEVEL;
    this.clickOut = ctx.createGain();
    this.clickOut.gain.value = LEVEL;
    Tone.connect(this.out, bus.channel('top'));
    Tone.connect(this.clickOut, bus.channel('body'));
  }

  click(at: number, vel: number): void {
    this.burst(at, 0.02, 2500, CLICK * vel, 0.012, this.clickOut);
  }

  clap(at: number, vel: number): void {
    const { ctx } = this;
    const n = this.src(at, 0.3);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1900;
    bp.Q.value = 0.6;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 700;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    // 三下很近的小爆破再散開
    for (const d of [0, 0.009, 0.019]) {
      g.gain.setValueAtTime(CLAP_BODY * vel, at + d);
      g.gain.exponentialRampToValueAtTime(CLAP_BODY * 0.22 * vel, at + d + 0.008);
    }
    g.gain.setValueAtTime(CLAP_BODY * 0.9 * vel, at + 0.028);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.19);
    n.connect(bp).connect(hp).connect(g).connect(this.out);
    this.burst(at, 0.08, 5500, CLAP_TOP * vel, 0.06, this.out);
  }

  metal(at: number, vel: number): void {
    const { ctx } = this;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 6800;
    bp.Q.value = 0.9;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3800;
    const g = ctx.createGain();
    const dur = 0.03 + 0.07 * vel;
    g.gain.setValueAtTime(METAL * vel, at);
    g.gain.exponentialRampToValueAtTime(0.0008, at + dur);
    // 六支不成整數比的方波
    for (const r of [2, 3.01, 4.16, 5.43, 6.79, 8.21]) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = 330 * r;
      o.connect(bp);
      o.start(at);
      o.stop(at + dur + 0.02);
    }
    bp.connect(hp).connect(g).connect(this.out);
  }

  hat(at: number, vel: number): void {
    this.burst(at, 0.05, 8500, HAT * vel, 0.03, this.out);
  }

  dispose(): void {
    this.out.disconnect();
    this.clickOut.disconnect();
  }

  /** 一小段過高通的噪音，從 level 指數衰減 */
  private burst(
    at: number,
    len: number,
    hpHz: number,
    level: number,
    decay: number,
    to: AudioNode,
  ): void {
    const { ctx } = this;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = hpHz;
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.max(0.0011, level), at);
    g.gain.exponentialRampToValueAtTime(0.001, at + decay);
    this.src(at, len).connect(hp).connect(g).connect(to);
  }

  private src(at: number, dur: number): AudioBufferSourceNode {
    const n = this.ctx.createBufferSource();
    n.buffer = this.noise;
    // 每一下從噪音的不同位置開始
    n.start(at, (at * 7.31) % 1.5, dur);
    return n;
  }
}
