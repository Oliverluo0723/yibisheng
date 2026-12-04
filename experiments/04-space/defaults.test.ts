import { expect, test } from 'vitest';
import { defaultRitualParams } from '../../src/sound/ritual/params';
import { applyPerformPreset, defaultState } from './defaults';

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

test('表演模式：殘影預設打開，退出時還原', () => {
  const s = defaultState();
  const before = s.fx.trail.enabled;
  const undo = applyPerformPreset(s);
  expect(s.fx.trail.enabled).toBe(true);
  undo();
  expect(s.fx.trail.enabled).toBe(before);
});

test('跟筆鏡頭的預設', () => {
  expect(defaultState().followCam).toEqual({
    enabled: true,
    push: 0.45,
    inSec: 0.8,
    outSec: 1.5,
    holdSec: 1.2,
    follow: 0.6,
    smoothSec: 0.6,
  });
});
