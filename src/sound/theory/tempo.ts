export type LoopInfo = { id: string; bpm: number };

/** 可以當這次速度的 BPM：打擊 loop 有的速度，各取一次（由小到大） */
export function tempoChoices(loops: readonly LoopInfo[]): number[] {
  return [...new Set(loops.map((l) => l.bpm))].sort((a, b) => a - b);
}
