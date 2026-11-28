import * as Tone from 'tone';

/**
 * 錄影用的聲音出口：Tone 的總輸出（明、暗都走這裡）加上別的 AudioContext 來的串流
 * （「原本」的引擎用自己的 AudioContext，節點不能直接接過來），混成一條。
 * 只在 Tone 的總輸出多接一條往外的線，畫面聽聲音的 FFT、Meter 不受影響。
 */
export type CaptureTap = { stream: MediaStream; dispose(): void };

/** 會 await Tone.start()，所以要在使用者手勢裡呼叫。dispose 只拆自己接的線 */
export async function openCaptureTap(extra: readonly MediaStream[]): Promise<CaptureTap> {
  await Tone.start();
  const ctx = Tone.getContext();
  const out = ctx.createMediaStreamDestination();
  const master = Tone.getDestination();
  master.connect(out);
  const sources = extra
    .filter((s) => s.getAudioTracks().length > 0)
    .map((s) => {
      const src = ctx.createMediaStreamSource(s);
      src.connect(out);
      return src;
    });
  return {
    stream: out.stream,
    dispose() {
      master.disconnect(out);
      for (const s of sources) s.disconnect();
    },
  };
}
