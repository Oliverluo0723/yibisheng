import { describe, expect, test } from 'vitest';
import { BELL, nearestSlice, SLICE_FILES, WOOD, YIN_FILE } from './slices';

describe('切片表', () => {
  test('用到的檔不重複、含吟的來源', () => {
    expect(new Set(SLICE_FILES).size).toBe(SLICE_FILES.length);
    expect(SLICE_FILES).toContain(YIN_FILE);
    expect(SLICE_FILES).toHaveLength(12);
  });

  test('挑降一個八度後最接近的片', () => {
    // WOOD 裡降八度後是 60 的有五片、48 一片、72 一片；目標 49 → 只有 48 那片在 ±2 內
    expect(nearestSlice(WOOD, 49, 0).midi).toBe(60);
    expect(nearestSlice(WOOD, 71, 3).midi).toBe(84);
  });

  test('同樣近的片用 turn 輪流，turn 是負數或很大也不會出界', () => {
    const a = nearestSlice(BELL, 60, 0);
    const b = nearestSlice(BELL, 60, 1);
    expect(a).not.toBe(b);
    expect(nearestSlice(BELL, 60, -7)).toBeDefined();
    expect(nearestSlice(BELL, 60, 1e9)).toBeDefined();
  });
});
