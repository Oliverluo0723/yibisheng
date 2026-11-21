import { expect, test } from 'vitest';
import {
  bassMidi,
  chordAt,
  chordMidis,
  chordTones,
  darkChordAt,
  foldShift,
  grainShift,
  minorChordTones,
  nearestOffset,
  nextChordIndex,
  PROGRESSION,
  toRelativeMajor,
} from './chords';

test('王道進行與代換', () => {
  expect(PROGRESSION).toEqual(['IV', 'V', 'vi', 'I']);
  expect(nextChordIndex(3, 'advance')).toBe(0);
  expect(nextChordIndex(1, 'stay')).toBe(1);
  expect(nextChordIndex(1, 'substitute')).toBe(1);
  expect(chordAt(0, true)).toBe('ii');
  expect(chordAt(3, true)).toBe('vi');
  expect(chordAt(1, true)).toBe('V');
  expect(chordAt(2, false)).toBe('vi');
});

test('和弦音相對主音', () => {
  expect(chordTones('I')).toEqual([0, 4, 7]);
  expect(chordTones('ii')).toEqual([2, 5, 9]);
  expect(chordTones('IV')).toEqual([5, 9, 0]);
  expect(chordTones('V')).toEqual([7, 11, 2]);
  expect(chordTones('vi')).toEqual([9, 0, 4]);
});

test('位移折回 ±7', () => {
  expect(foldShift(9)).toBe(-3);
  expect(foldShift(-8)).toBe(4);
  expect(foldShift(7)).toBe(7);
  expect(nearestOffset(9)).toBe(-3);
  expect(nearestOffset(6)).toBe(6);
  for (const k of [-6, -5, 0, 5])
    for (const t of [0, 4, 7, 9, 11]) expect(Math.abs(grainShift(k, t))).toBeLessThanOrEqual(7);
});

test('chordMidis：和弦音放到指定音域，低到高排好', () => {
  // C 大調 IV（F：5,9,0）
  expect(chordMidis(0, [5, 9, 0], 'mid')).toEqual([53, 57, 60]);
  expect(chordMidis(0, [5, 9, 0], 'low')).toEqual([41, 45, 48]);
  expect(chordMidis(0, [5, 9, 0], 'high')).toEqual([65, 69, 72]);
  // G 大調 I（0,4,7）→ G B D，根音 55
  expect(chordMidis(7, [0, 4, 7], 'mid')).toEqual([55, 59, 62]);
});

test('小調和弦音都落在自然小調音階裡', () => {
  const scale = new Set([0, 2, 3, 5, 7, 8, 10]);
  for (const d of ['i', 'III', 'iv', 'v', 'VI', 'VII'] as const) {
    expect(minorChordTones(d).every((t) => scale.has(t))).toBe(true);
  }
  expect(minorChordTones('i')).toEqual([0, 3, 7]);
  expect(minorChordTones('VI')).toEqual([8, 0, 3]);
});

test('各段的進行：醞釀兩個和弦來回、推高四個、放掉停在 i', () => {
  expect([0, 1, 2, 3].map((i) => darkChordAt('brew', i, false))).toEqual(['i', 'VI', 'i', 'VI']);
  expect([0, 1, 2, 3].map((i) => darkChordAt('surge', i, false))).toEqual([
    'i',
    'VI',
    'III',
    'VII',
  ]);
  expect([0, 1, 5].map((i) => darkChordAt('release', i, false))).toEqual(['i', 'i', 'i']);
  expect(darkChordAt('surge', 1, true)).toBe('iv');
  expect(darkChordAt('surge', 2, true)).toBe('v');
  expect(darkChordAt('surge', 0, true)).toBe('i');
});

test('換到關係大調的音：小調 i（0,3,7）＝ 大調的 9,0,4', () => {
  expect(toRelativeMajor([0, 3, 7])).toEqual([9, 0, 4]);
});

test('低音落在 36..47：A 小調的 i 是 45，VI（F）是 41，C 是 36，B 是 47', () => {
  expect(bassMidi(9, 0)).toBe(45);
  expect(bassMidi(9, 8)).toBe(41);
  expect(bassMidi(0, 0)).toBe(36);
  expect(bassMidi(11, 0)).toBe(47);
});
