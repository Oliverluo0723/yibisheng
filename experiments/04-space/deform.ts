import * as THREE from 'three';
import type { Follow } from './effects';

/**
 * 形體置換（試玩版）：植物的每個頂點照一片流動的 3D noise 位移，像 TouchDesigner 的 Noise SOP。
 *
 * 只改「畫出來的位置」：植物的資料、生長、枯落都不知道這件事，關掉或音樂停了形狀就回來。
 * noise 取的是世界座標，所以接在一起的莖段在接點上被推到同一個地方，不會裂開。
 * 光照用的還是原本的法線（變形很大時明暗不會跟著變）。
 */
export type DeformParams = {
  enabled: boolean;
  /** 漂：整株被 noise 往各個方向推歪（世界單位，一株大約 1 高） */
  drift: number;
  /** 鼓：沿表面往外脹（世界單位；莖的半徑大約 0.01–0.02） */
  swell: number;
  /** noise 的粗細：小＝整株慢慢彎，大＝碎碎地抖 */
  scale: number;
  /** noise 流動的速度 */
  speed: number;
  /** 跟聲音的是漂和鼓的量 */
  follow: Follow;
};

export const defaultDeform = (): DeformParams => ({
  enabled: false,
  drift: 0.12,
  swell: 0.012,
  scale: 1.6,
  speed: 0.4,
  follow: { src: 'off', amt: 0.8 },
});

/**
 * 3D noise（值雜訊，格點上的亂數用五次曲線接起來），-1..1。
 * 畫面置換（effects.ts）也用同一份。
 */
export const NOISE_GLSL = /* glsl */ `
float deformHash(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}
float deformNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float x00 = mix(deformHash(i), deformHash(i + vec3(1.0, 0.0, 0.0)), u.x);
  float x10 = mix(deformHash(i + vec3(0.0, 1.0, 0.0)), deformHash(i + vec3(1.0, 1.0, 0.0)), u.x);
  float x01 = mix(deformHash(i + vec3(0.0, 0.0, 1.0)), deformHash(i + vec3(1.0, 0.0, 1.0)), u.x);
  float x11 = mix(deformHash(i + vec3(0.0, 1.0, 1.0)), deformHash(i + vec3(1.0, 1.0, 1.0)), u.x);
  return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z) * 2.0 - 1.0;
}
/** 兩層疊起來（第二層細一倍多、往另一個方向流），大致還是 -1..1 */
float deformFbm(vec3 p, vec3 flow) {
  return (deformNoise(p + flow) + 0.5 * deformNoise(p * 2.13 - flow * 1.3 + 7.7)) / 1.5;
}
`;

/** 所有植物材質共用同一組（同一個物件），改一次全部跟著動 */
const UNIFORMS = {
  uDeformDrift: { value: 0 },
  uDeformSwell: { value: 0 },
  uDeformScale: { value: 1 },
  uDeformPhase: { value: 0 },
};

const DEFORM_PARS = /* glsl */ `
uniform float uDeformDrift;
uniform float uDeformSwell;
uniform float uDeformScale;
uniform float uDeformPhase;
${NOISE_GLSL}
`;

/**
 * 取代 three 的 project_vertex：先算出世界座標，照 noise 推，再投影。
 * 原本那一段是 modelViewMatrix × instanceMatrix × 頂點，這裡拆成 model 和 view 兩步，中間插位移。
 */
const DEFORM_PROJECT = /* glsl */ `
vec4 deformPos = vec4( transformed, 1.0 );
vec3 deformDir = normal;
#ifdef USE_BATCHING
  deformPos = batchingMatrix * deformPos;
  deformDir = mat3( batchingMatrix ) * deformDir;
#endif
#ifdef USE_INSTANCING
  deformPos = instanceMatrix * deformPos;
  deformDir = mat3( instanceMatrix ) * deformDir;
#endif
deformPos = modelMatrix * deformPos;
deformDir = mat3( modelMatrix ) * deformDir;
if ( uDeformDrift != 0.0 || uDeformSwell != 0.0 ) {
  vec3 deformAt = deformPos.xyz * uDeformScale;
  vec3 deformFlow = vec3( 0.31, 1.0, 0.17 ) * uDeformPhase;
  vec3 deformPush = vec3(
    deformFbm( deformAt, deformFlow ),
    deformFbm( deformAt + vec3( 31.4, 17.3, 5.9 ), deformFlow ),
    deformFbm( deformAt + vec3( -11.7, 47.2, 23.1 ), deformFlow )
  );
  // 鼓只往外（0..1），不往內縮：往內會讓細的莖翻面
  float deformOut = 0.5 + 0.5 * deformFbm( deformAt * 1.7 + vec3( 5.2, -9.1, 13.3 ), deformFlow );
  float deformLen = length( deformDir );
  if ( deformLen > 1e-6 ) deformPos.xyz += deformDir / deformLen * deformOut * uDeformSwell;
  deformPos.xyz += deformPush * uDeformDrift;
}
vec4 mvPosition = viewMatrix * deformPos;
gl_Position = projectionMatrix * mvPosition;
`;

/** 讓這個材質的頂點跟著形體置換動。回傳同一個材質，方便包在 new 外面 */
export function deformable<T extends THREE.Material>(mat: T): T {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${DEFORM_PARS}`)
      .replace('#include <project_vertex>', DEFORM_PROJECT);
  };
  return mat;
}

/**
 * 影子用的材質：莖、花、草這些沒有挖洞的零件共用這一個（葉子要照葉形挖空，自己另外有）。
 * 不設的話 three 用它內建的，影子會留在沒變形的位置。
 */
export const DEFORM_DEPTH = deformable(
  new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }),
);

/** 每一格叫一次。gain 是跟聲音算出來的倍數（不跟＝1），dtSec 是這一格過了幾秒 */
export function updateDeform(p: DeformParams, gain: number, dtSec: number): void {
  const k = p.enabled ? gain : 0;
  UNIFORMS.uDeformDrift.value = p.drift * k;
  UNIFORMS.uDeformSwell.value = p.swell * k;
  UNIFORMS.uDeformScale.value = p.scale;
  // 用累加的：拉速度滑桿時 noise 不會整片跳走
  UNIFORMS.uDeformPhase.value += dtSec * p.speed;
}

/** 測試用：現在送進著色器的量 */
export const deformUniformsForTest = UNIFORMS;
