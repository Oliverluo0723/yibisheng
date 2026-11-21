import { expect, test } from 'vitest';
import { applyMood, defaultBotanicaParams, freshBotanicaParams } from './params';

test('預設是明：C、鼓開；新欄位有預設值', () => {
  const p = defaultBotanicaParams;
  expect([p.mood, p.key, p.drums.enabled]).toEqual(['light', 'C', true]);
  expect(p.arc).toEqual({ surgeMinBars: 12, surgeMaxBars: 20, releaseBars: 8, threshold: 0.6 });
  expect(p.bass.enabled && p.chop.enabled).toBe(true);
});

test('applyMood：暗 → A、鼓關；切回明 → C、鼓開；其他欄位不動', () => {
  const p = freshBotanicaParams();
  p.bed.volume = 0.11;
  applyMood(p, 'dark');
  expect([p.mood, p.key, p.drums.enabled]).toEqual(['dark', 'A', false]);
  applyMood(p, 'light');
  expect([p.mood, p.key, p.drums.enabled]).toEqual(['light', 'C', true]);
  expect(p.bed.volume).toBe(0.11);
  expect(defaultBotanicaParams.mood).toBe('light');
});
