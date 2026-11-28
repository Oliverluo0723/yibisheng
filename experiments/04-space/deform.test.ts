import * as THREE from 'three';
import { expect, test } from 'vitest';
import { defaultDeform } from './defaults';
import { deformable, deformUniformsForTest as U, updateDeform } from './deform';

test('關著的時候位移量是 0（畫面和沒有這個效果一樣）', () => {
  updateDeform({ ...defaultDeform(), enabled: false, drift: 0.3, swell: 0.1 }, 1, 0.016);
  expect(U.uDeformDrift.value).toBe(0);
  expect(U.uDeformSwell.value).toBe(0);
});

test('開著：量＝面板上的值 × 跟聲音的倍數', () => {
  updateDeform({ ...defaultDeform(), enabled: true, drift: 0.3, swell: 0.1, scale: 2 }, 0.5, 0.016);
  expect(U.uDeformDrift.value).toBeCloseTo(0.15);
  expect(U.uDeformSwell.value).toBeCloseTo(0.05);
  expect(U.uDeformScale.value).toBe(2);
});

test('流動的相位照速度累加，速度 0 就停住', () => {
  const p = { ...defaultDeform(), enabled: true, speed: 2 };
  const before = U.uDeformPhase.value;
  updateDeform(p, 1, 0.5);
  expect(U.uDeformPhase.value).toBeCloseTo(before + 1);
  updateDeform({ ...p, speed: 0 }, 1, 0.5);
  expect(U.uDeformPhase.value).toBeCloseTo(before + 1);
});

// three 改版若把這兩段的名字換掉，置換會悄悄失效；這裡用它真正的著色器原始碼擋著
test.each([
  ['standard', new THREE.MeshStandardMaterial()],
  ['depth', new THREE.MeshDepthMaterial()],
] as const)('接得上 three 的 %s 頂點著色器', (name, mat) => {
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib[name].vertexShader };
  deformable(mat).onBeforeCompile(
    shader as unknown as THREE.WebGLProgramParametersWithUniforms,
    null as unknown as THREE.WebGLRenderer,
  );
  expect(shader.vertexShader).toContain('uniform float uDeformDrift;');
  expect(shader.vertexShader).toContain('vec4 mvPosition = viewMatrix * deformPos;');
  expect(shader.vertexShader).not.toContain('#include <project_vertex>');
  expect(shader.uniforms).toHaveProperty('uDeformPhase');
});
