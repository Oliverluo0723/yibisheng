import { expect, test } from 'vitest';
import { tempoChoices } from './tempo';

const percs = [100, 100, 104, 113, 70, 120, 118].map((bpm, i) => ({ id: `p${i}`, bpm }));

test('速度從打擊 loop 的速度裡挑，重複的只算一次', () => {
  expect(tempoChoices(percs)).toEqual([70, 100, 104, 113, 118, 120]);
  expect(tempoChoices([])).toEqual([]);
});
