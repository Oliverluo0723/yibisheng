import { expect, test } from 'vitest';
import type { Section } from '../../src/sound/ritual/show';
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

test('熱度條後面的字：演出在走時顯示段落、型與根音（D 不寫）', () => {
  const at = (section: Section, pattern: 'roll' | 'sink', root = 0, retreat = false) =>
    heatLabel({ layer: 2, pattern, section, root, retreat });
  expect(at('silent', 'roll')).toBe('無聲');
  expect(at('xu', 'roll')).toBe('序・滾');
  expect(at('qi', 'roll')).toBe('起・滾');
  expect(at('tui', 'roll', 3)).toBe('推・滾 F');
  expect(at('tui', 'sink', 0)).toBe('推・沉');
  expect(at('man', 'sink', 7)).toBe('滿・沉 A');
  expect(at('man', 'roll', -2)).toBe('滿・滾 C');
  expect(at('po', 'roll', 5)).toBe('破');
  expect(at('qi', 'roll', 0, true)).toBe('收・滾');
  expect(at('xu', 'sink', 0, true)).toBe('收・沉');
  // 演出關掉或鎖層（section 是 null）：照舊顯示層
  expect(heatLabel({ layer: 2, pattern: 'roll', section: null, root: 0, retreat: false })).toBe(
    '層 2・滾',
  );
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
