import { expect, test } from 'vitest';
import { heatLabel, soundKind, witherLeadMs } from './soundMode';

test('選哪個引擎：原本＝三角波；Botanica 明＝Botanica；Botanica 暗＝ritual', () => {
  expect(soundKind({ engine: 'basic', botanica: { mood: 'dark' } })).toBe('basic');
  expect(soundKind({ engine: 'basic', botanica: { mood: 'light' } })).toBe('basic');
  expect(soundKind({ engine: 'botanica', botanica: { mood: 'light' } })).toBe('botanica');
  expect(soundKind({ engine: 'botanica', botanica: { mood: 'dark' } })).toBe('ritual');
});

test('熱度條後面的字：只有 ritual 有，顯示層與型', () => {
  expect(heatLabel(null)).toBeNull();
  expect(heatLabel({ layer: 0, pattern: 'roll' })).toBe('無聲');
  expect(heatLabel({ layer: 0, pattern: 'sink' })).toBe('無聲');
  expect(heatLabel({ layer: 1, pattern: 'roll' })).toBe('層 1・滾');
  expect(heatLabel({ layer: 2, pattern: 'sink' })).toBe('層 2・沉');
  expect(heatLabel({ layer: 3, pattern: 'roll' })).toBe('層 3・滾');
});

test('一拍枯園的起步延遲：ritual＝到下一個小節線＋一拍；Botanica 一拍；原本 0.6 秒', () => {
  const ritual = { bpm: 100, msToNextBar: () => 1234 };
  expect(witherLeadMs('ritual', ritual)).toBe(1234 + 600);
  expect(witherLeadMs('botanica', { bpm: 120 })).toBe(500);
  expect(witherLeadMs('basic', null)).toBe(600);
  // 引擎還沒建（還沒互動過）：照原本的 0.6 秒
  expect(witherLeadMs('ritual', null)).toBe(600);
  expect(witherLeadMs('botanica', null)).toBe(600);
});
