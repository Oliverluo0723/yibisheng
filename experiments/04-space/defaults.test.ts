import { expect, test } from 'vitest';
import { defaultRitualParams } from '../../src/sound/ritual/params';
import { defaultState } from './defaults';

test('「暗」的預設＝ritual 的預設，只有人聲點綴改成開', () => {
  const r = defaultState().sound.ritual;
  expect(r.extras.sprinkle.enabled).toBe(true);
  const back = structuredClone(r);
  back.extras.sprinkle.enabled = defaultRitualParams.extras.sprinkle.enabled;
  expect(back).toEqual(defaultRitualParams);
});

test('Botanica 沒有鼓了', () => {
  expect('drums' in defaultState().sound.botanica).toBe(false);
});

test('錄影的預設：長邊 1920、12 Mbps', () => {
  expect(defaultState().record).toEqual({ maxLong: 1920, mbps: 12 });
});
