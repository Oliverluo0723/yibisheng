import { expect, test } from 'vitest';
import { toCanvasRect } from './recordComposite';

test('小畫面的位置：螢幕上的 CSS 座標換成錄影畫布的像素', () => {
  // 視窗 1920 寬、錄影畫布 1920 寬 → 一比一；視窗 1440、畫布 1920 → ×4/3
  expect(toCanvasRect({ left: 1600, top: 700, width: 300, height: 225 }, 1920, 1920)).toEqual({
    x: 1600,
    y: 700,
    w: 300,
    h: 225,
  });
  expect(toCanvasRect({ left: 1200, top: 600, width: 222, height: 166.5 }, 1440, 1920)).toEqual({
    x: 1600,
    y: 800,
    w: 296,
    h: 222,
  });
});

test('小畫面的位置：大小是 0 或視窗寬不合理時不畫', () => {
  expect(toCanvasRect({ left: 0, top: 0, width: 0, height: 100 }, 1920, 1920)).toBeNull();
  expect(toCanvasRect({ left: 0, top: 0, width: 100, height: 100 }, 0, 1920)).toBeNull();
});
