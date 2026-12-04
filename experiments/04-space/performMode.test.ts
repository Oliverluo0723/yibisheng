import { expect, test } from 'vitest';
import { onEnterPerform } from './performMode';

test('平常模式記下的（試畫、放著不動）不問，直接清空重來', () => {
  expect(onEnterPerform({ fromPerform: false, dirty: true, strokes: 5 })).toBe('fresh');
});

test('上一次表演還沒存、有筆：先問（Esc 不小心退出再進來，不會一下子就沒了）', () => {
  expect(onEnterPerform({ fromPerform: true, dirty: true, strokes: 3 })).toBe('ask');
});

test('上一次表演存過了、或一筆都沒有：直接清空', () => {
  expect(onEnterPerform({ fromPerform: true, dirty: false, strokes: 3 })).toBe('fresh');
  expect(onEnterPerform({ fromPerform: true, dirty: true, strokes: 0 })).toBe('fresh');
});
