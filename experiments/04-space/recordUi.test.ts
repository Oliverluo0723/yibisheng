import { expect, test } from 'vitest';
import { RECORD_TITLE, recordStatus, recordToggle, sameView, takesRecordKey } from './recordUi';

test('狀態列：有存到檔才說已存檔', () => {
  expect(recordStatus(undefined, '04-空間-1.mp4')).toBe('已存檔：04-空間-1.mp4');
  expect(recordStatus('視窗大小變了', '04-空間-1.mp4')).toBe('視窗大小變了，已存檔：04-空間-1.mp4');
  expect(recordStatus(undefined, null)).toBe('沒錄到東西');
  expect(recordStatus('錄影中斷了', null)).toBe('錄影中斷了，沒錄到東西');
});

test('V：按住不放的重複不算', () => {
  expect(takesRecordKey({ key: 'v', repeat: false })).toBe(true);
  expect(takesRecordKey({ key: 'V', repeat: false })).toBe(true);
  expect(takesRecordKey({ key: 'v', repeat: true })).toBe(false);
  expect(takesRecordKey({ key: 'b', repeat: false })).toBe(false);
});

test('開關：錄影自己停了但還沒收尾，按 V 是收尾不是再開', () => {
  expect(recordToggle({ recording: true, pending: true })).toBe('stop');
  expect(recordToggle({ recording: false, pending: true })).toBe('stop');
  expect(recordToggle({ recording: false, pending: false })).toBe('start');
});

test('視窗大小：寬、高、像素比都沒變就不算變', () => {
  const a = { w: 1920, h: 958, dpr: 2 };
  expect(sameView(a, { ...a })).toBe(true);
  expect(sameView(a, { ...a, h: 902 })).toBe(false);
  expect(sameView(a, { ...a, w: 1919 })).toBe(false);
  expect(sameView(a, { ...a, dpr: 1 })).toBe(false);
});

test('錄影按鈕的說明寫出設計列的限制', () => {
  for (const s of ['V', '座標小字', '視窗大小', '背景', '掉格']) expect(RECORD_TITLE).toContain(s);
});
