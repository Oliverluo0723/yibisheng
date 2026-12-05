import * as Tone from 'tone';
import type { RitualClock } from '../types';

/**
 * ritual 的拍子：Tone 的 Transport 以型的速度一直跑（滾 100、沉 80），換型時 setBpm。
 * 同一時間只能有一個引擎在跑 Transport（spec §3）。
 */
export class Clock implements RitualClock {
  private started = false;

  get running(): boolean {
    return this.started;
  }

  /** 聽得到的「現在」：AudioContext 的 currentTime（不含 lookAhead；拍子回呼給的 time 比它晚） */
  now(): number {
    return Tone.getContext().currentTime;
  }

  start(bpm: number): void {
    if (this.started) return;
    this.started = true;
    const t = Tone.getTransport();
    t.bpm.value = bpm;
    t.start();
  }

  /** 從第 0 小節第 0 格重新走：下一格（約 0.1 秒後，Tone 的 lookAhead）就是小節線 */
  restart(): void {
    // 離線算圖（驗收頁）：拍子本來就從第 0 格開始，不重設（離線的 Transport 不能這樣停了再起）
    if (!this.started || Tone.getContext().isOffline) return;
    const t = Tone.getTransport();
    t.stop();
    t.position = 0;
    t.start();
  }

  /** at 是拍子回呼給的 time，原樣用：速度從那個小節線起換 */
  setBpm(bpm: number, at: number): void {
    Tone.getTransport().bpm.setValueAtTime(bpm, at);
  }

  /**
   * 每個 16 分音符呼叫一次：time 是那一格的 AudioContext 時間，sixteenth 0..15、bar 從 0 數。
   * 照 botanica/audio/clock.ts 用 ticks 對齊格線（第三個參數是拍子時鐘上的位置，不是秒）。
   * 差別：Transport 剛起（ticks 還是 0）就從第 0 格開始，第一個小節線才不會晚一格；
   * 已經在跑才照 botanica 取「下一格」。
   */
  everySixteenth(fn: (time: number, sixteenth: number, bar: number) => void): () => void {
    const t = Tone.getTransport();
    const stepTicks = t.PPQ / 4;
    const ticks = t.ticks;
    const nextStep = ticks <= 0 ? 0 : Math.ceil((ticks + 1) / stepTicks) * stepTicks;
    const id = t.scheduleRepeat(
      (time) => {
        const step = Math.round(t.getTicksAtTime(time) / stepTicks);
        fn(time, step % 16, Math.floor(step / 16));
      },
      '16n',
      `${nextStep}i`,
    );
    return () => t.clear(id);
  }

  /** 停下並重設 Transport（引擎 dispose 時由 index.ts 呼叫；下一個引擎從第 0 格開始） */
  stop(): void {
    if (!this.started) return;
    this.started = false;
    const t = Tone.getTransport();
    t.stop();
    t.position = 0;
  }
}
