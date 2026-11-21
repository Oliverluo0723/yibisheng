import { describe, expect, it } from 'vitest';
import { atmosphereColors, grassPatch, ridgeHeight } from './atmosphere';

describe('ridgeHeight', () => {
  it('永遠在 0..1 之間', () => {
    for (const seed of [0, 1.7, 4.2, 8.9]) {
      for (let i = 0; i < 2000; i++) {
        const h = ridgeHeight((i / 2000) * Math.PI * 2, seed);
        expect(h).toBeGreaterThanOrEqual(0);
        expect(h).toBeLessThanOrEqual(1);
      }
    }
  });

  it('繞一圈接得回來（沒有接縫）', () => {
    for (const seed of [1.7, 4.2, 8.9]) {
      expect(ridgeHeight(Math.PI * 2, seed)).toBeCloseTo(ridgeHeight(0, seed), 9);
    }
  });

  it('不同的 seed 是不同的山', () => {
    expect(ridgeHeight(1, 1.7)).not.toBeCloseTo(ridgeHeight(1, 4.2), 3);
  });

  it('真的有起伏', () => {
    const hs = Array.from({ length: 360 }, (_, i) => ridgeHeight((i / 360) * Math.PI * 2, 4.2));
    expect(Math.max(...hs) - Math.min(...hs)).toBeGreaterThan(0.5);
  });
});

describe('atmosphereColors', () => {
  const lum = (c: { r: number; g: number; b: number }) =>
    0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

  it('淺色紙：地平線比紙亮，天頂比紙深', () => {
    const c = atmosphereColors('#DAC9A6', '#897D55', false);
    expect(lum(c.horizon)).toBeGreaterThan(lum(c.paper));
    expect(lum(c.zenith)).toBeLessThan(lum(c.paper));
    expect(lum(c.hill)).toBeLessThan(lum(c.horizon));
  });

  it('深色紙：地平線比紙亮，天頂更暗，浮塵是亮的', () => {
    const c = atmosphereColors('#261E47', '#8B81C3', true);
    expect(lum(c.horizon)).toBeGreaterThan(lum(c.paper));
    expect(lum(c.zenith)).toBeLessThan(lum(c.paper));
    expect(lum(c.mote)).toBeGreaterThan(lum(c.horizon));
  });
});

describe('grassPatch', () => {
  it('是 0..1 的機率，而且有長草的地方也有禿的地方', () => {
    let bare = 0;
    let lush = 0;
    for (let x = -11; x <= 11; x += 0.5) {
      for (let z = -11; z <= 11; z += 0.5) {
        const p = grassPatch(x, z);
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThanOrEqual(1);
        if (p < 0.1) bare++;
        if (p > 0.8) lush++;
      }
    }
    expect(bare).toBeGreaterThan(50);
    expect(lush).toBeGreaterThan(50);
  });
});
