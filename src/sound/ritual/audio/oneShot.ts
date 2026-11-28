import type * as Tone from 'tone';

type OneShot = Tone.ToneBufferSource | Tone.ToneOscillatorNode;

/**
 * 每個音自己建的一次性節點：音源播完時把它和跟著它的節點（包絡、聲像、濾波）一起 dispose。
 * 離線算圖時不 dispose：OfflineContext 先把整段的拍子與 onended 都跑完、最後才真的算音訊，
 * 這時 dispose 等於在出聲前把節點拔掉（Tone 自己的 OneShotSource 也只在線上 context 才自動 dispose）。
 * 離線的 context 算完就丟，不會累積。
 */
export function disposeOnEnd(src: OneShot, ...rest: Tone.ToneAudioNode[]): void {
  src.onended = () => {
    if (src.context.isOffline) return;
    src.dispose();
    for (const n of rest) n.dispose();
  };
}
