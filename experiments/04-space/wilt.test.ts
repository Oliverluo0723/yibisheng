import * as THREE from 'three';
import { expect, test } from 'vitest';
import { droopMatrix, Wilt, wiltColorK, wiltDroopK } from './wilt';

test('顏色走在前面、垂萎跟在後面；0 什麼都沒有、1 全到', () => {
  expect(wiltColorK(0)).toBe(0);
  expect(wiltDroopK(0)).toBe(0);
  expect(wiltDroopK(0.1)).toBe(0);
  expect(wiltColorK(0.6)).toBe(1);
  expect(wiltColorK(1)).toBe(1);
  expect(wiltDroopK(1)).toBe(1);
  expect(wiltColorK(0.4)).toBeGreaterThan(wiltDroopK(0.4));
});

test('倒下：底不動，頂往本來歪的那一邊、往下走', () => {
  const base = { x: 0.3, y: -1, z: 0.2 };
  const axis = new THREE.Vector3(0.2, 1, 0).normalize();
  const m = droopMatrix(base, axis, 1, 1, new THREE.Matrix4());
  const b = new THREE.Vector3(base.x, base.y, base.z).applyMatrix4(m);
  expect(b.distanceTo(new THREE.Vector3(base.x, base.y, base.z))).toBeLessThan(1e-9);
  const top = new THREE.Vector3(base.x, base.y, base.z).add(axis.clone().multiplyScalar(0.5));
  const moved = top.clone().applyMatrix4(m);
  expect(moved.y).toBeLessThan(top.y);
  expect(moved.x).toBeGreaterThan(top.x);
  // 剛體：長度不變
  expect(moved.distanceTo(b)).toBeCloseTo(0.5);
});

test('Wilt：還沒開始倒是 null；枯度變了才算要重畫；到底之後 finished', () => {
  const w = new Wilt();
  const out = new THREE.Matrix4();
  expect(w.lean({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 3, 1, out)).toBe(null);
  w.drawn();
  expect(w.dirty).toBe(false);
  w.value = 0.5;
  expect(w.dirty).toBe(true);
  expect(w.lean({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 3, 1, out)).not.toBe(null);
  w.drawn();
  expect(w.dirty).toBe(false);
  expect(w.finished).toBe(false);
  w.value = 1;
  w.drawn();
  expect(w.finished).toBe(true);
});

test('Wilt：顏色從原本的褪成乾色；枯度 0 時一點都不動', () => {
  const mesh = new THREE.InstancedMesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial(),
    2,
  );
  const red = new THREE.Color('#C8102E');
  mesh.setColorAt(0, red);
  mesh.setColorAt(1, new THREE.Color('#5DAC81'));
  const w = new Wilt();
  w.track(mesh);
  const at = (i: number) => {
    const c = new THREE.Color();
    mesh.getColorAt(i, c);
    return c;
  };
  const before = at(0);
  w.drawn();
  expect(at(0).equals(before)).toBe(true);
  expect(at(0).r).toBeCloseTo(red.r, 5);
  w.value = 1;
  w.drawn();
  const dry0 = at(0);
  const dry1 = at(1);
  // 乾了：紅色不再是紅色（綠、藍跟上來），兩株都偏褐（紅 > 綠 > 藍）
  expect(dry0.g).toBeGreaterThan(red.g * 5);
  for (const c of [dry0, dry1]) {
    expect(c.r).toBeGreaterThan(c.g);
    expect(c.g).toBeGreaterThan(c.b);
  }
});
