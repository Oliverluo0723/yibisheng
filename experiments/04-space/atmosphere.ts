/**
 * 「紙」背景的空間感：不再是一個色塊，而是一個看得出遠近的地方。
 *
 * 四層，從遠到近：
 *   天   — 跟著鏡頭的大球，地平線亮、天頂深，帶慢慢飄的水彩暈染與紙的顆粒
 *   遠山 — 三圈山稜，越遠越淡，山腳化在霧裡（轉鏡頭、縮放時有視差）
 *   地   — 一大片暈染的地面，邊緣淡出到地平線
 *   草   — 地上一片很矮的細草，隨風晃，一塊一塊的、中間留白
 *   浮塵 — 飄在植物周圍的細點，近大遠小
 *
 * 顏色全部從這張紙（底色 + 顆粒色）推出來，換紙就跟著換。
 * 選了圖片 / 影片背景時整組藏起來。
 */
import * as THREE from 'three';

export type AtmosphereParams = {
  /** 天的漸層與暈染有多明顯，0 = 純紙色（原本的樣子） */
  sky: number;
  /** 遠山的濃淡，0 = 沒有 */
  hills: number;
  /** 浮塵的濃淡，0 = 沒有 */
  motes: number;
  /** 地上的草有多密，0 = 沒有 */
  grass: number;
};

export const defaultAtmosphere: AtmosphereParams = {
  sky: 1,
  hills: 0.6,
  motes: 0.7,
  grass: 0.5,
};

/**
 * 山稜線的高度（0..1），角度繞一圈（2π）剛好接回來。
 * 只用整數倍頻的正弦疊加，所以一定首尾相接。
 */
export function ridgeHeight(angle: number, seed: number): number {
  const h =
    0.5 +
    0.28 * Math.sin(2 * angle + seed) +
    0.16 * Math.sin(5 * angle + seed * 2.3) +
    0.09 * Math.sin(11 * angle + seed * 4.1) +
    0.05 * Math.sin(23 * angle + seed * 7.7);
  // 理論範圍 -0.08..1.08，壓回 0..1；再平方一點，讓谷寬、峰尖
  const n = Math.min(1, Math.max(0, (h + 0.08) / 1.16));
  return n ** 1.4;
}

export type AtmosphereColors = {
  paper: THREE.Color;
  zenith: THREE.Color;
  horizon: THREE.Color;
  ground: THREE.Color;
  glow: THREE.Color;
  hill: THREE.Color;
  mote: THREE.Color;
  /** 草：根部與葉尖 */
  grassBase: THREE.Color;
  grassTip: THREE.Color;
};

/** 從紙色與顆粒色推出整個空間的顏色。淺色紙：地平線發亮、遠處偏顆粒色；深色紙：天頂更暗、地平線透出顆粒色的光。 */
export function atmosphereColors(
  paperHex: string,
  grainHex: string,
  dark: boolean,
): AtmosphereColors {
  const paper = new THREE.Color(paperHex);
  const grain = new THREE.Color(grainHex);
  const white = new THREE.Color(0xffffff);
  const black = new THREE.Color(0x000000);
  const mix = (a: THREE.Color, b: THREE.Color, t: number) => a.clone().lerp(b, t);
  if (dark) {
    return {
      paper,
      zenith: mix(paper, black, 0.5),
      horizon: mix(paper, grain, 0.34),
      ground: mix(paper, black, 0.28),
      glow: mix(grain, white, 0.35),
      hill: mix(paper, black, 0.45),
      mote: mix(grain, white, 0.6),
      grassBase: mix(paper, black, 0.4),
      grassTip: mix(paper, grain, 0.5),
    };
  }
  return {
    paper,
    zenith: mix(paper, grain, 0.26),
    horizon: mix(paper, white, 0.6),
    ground: mix(paper, grain, 0.12),
    glow: white.clone(),
    hill: mix(paper, grain, 0.6),
    mote: mix(grain, black, 0.1),
    grassBase: mix(paper, grain, 0.5),
    grassTip: mix(paper, grain, 0.24),
  };
}

const NOISE_GLSL = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), f.x),
        mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x),
        mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec3(11.7, 3.1, 5.9);
    a *= 0.5;
  }
  return s / 0.9375;
}
float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
`;

const SKY_RADIUS = 50;
/** 遠山三圈：半徑、最高的峰、顏色有多接近山色（其餘是地平線的顏色） */
const HILL_LAYERS = [
  { radius: 30, height: 8.5, ink: 0.22, seed: 1.7 },
  { radius: 22, height: 5.2, ink: 0.4, seed: 4.2 },
  { radius: 16, height: 3.0, ink: 0.62, seed: 8.9 },
];
const GROUND_RADIUS = 16;
const MOTE_COUNT = 340;

function makeSky(): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    toneMapped: false,
    uniforms: {
      uPaper: { value: new THREE.Color() },
      uZenith: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uGround: { value: new THREE.Color() },
      uGlow: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0.45, 0.32, -0.83).normalize() },
      uStrength: { value: 1 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uPaper;
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uGround;
      uniform vec3 uGlow;
      uniform vec3 uSunDir;
      uniform float uStrength;
      uniform float uTime;
      varying vec3 vDir;
      ${NOISE_GLSL}
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        // 地平線亮，往天頂變深；地平線以下接到地的顏色
        vec3 col = mix(uHorizon, uZenith, pow(smoothstep(0.0, 0.7, h), 0.75));
        col = mix(col, uGround, smoothstep(0.0, -0.3, h));
        // 水彩暈染：大塊的濃淡，慢慢飄
        float wash = fbm(d * 2.4 + vec3(uTime * 0.012, 0.0, uTime * 0.007));
        col *= 1.0 + (wash - 0.5) * 0.2;
        // 天光：某個方向比較亮，轉鏡頭時看得出自己在轉
        float sun = pow(max(dot(d, uSunDir), 0.0), 4.0);
        col = mix(col, uGlow, sun * 0.32);
        col = mix(uPaper, col, uStrength);
        // 紙的顆粒（貼在螢幕上，不跟著轉）
        col += (hash21(gl_FragCoord.xy) - 0.5) * 0.02;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 48, 24), mat);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

function makeHill(
  layer: (typeof HILL_LAYERS)[number],
  baseY: number,
  order: number,
): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const segs = 360;
  const pos = new Float32Array((segs + 1) * 2 * 3);
  const rise = new Float32Array((segs + 1) * 2);
  const index: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const x = Math.cos(a) * layer.radius;
    const z = Math.sin(a) * layer.radius;
    const top = (0.18 + 0.82 * ridgeHeight(a, layer.seed)) * layer.height;
    pos.set([x, baseY, z, x, baseY + top, z], i * 6);
    rise.set([0, top], i * 2);
    if (i < segs) {
      const k = i * 2;
      index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aRise', new THREE.BufferAttribute(rise, 1));
  geo.setIndex(index);
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    uniforms: {
      uColor: { value: new THREE.Color() },
      uOpacity: { value: 1 },
      uMist: { value: layer.height * 0.55 },
    },
    vertexShader: /* glsl */ `
      attribute float aRise;
      varying float vRise;
      void main() {
        vRise = aRise;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uMist;
      varying float vRise;
      void main() {
        // 山腳化在霧裡，越高越實
        float a = smoothstep(0.0, uMist, vRise);
        gl_FragColor = vec4(uColor, a * uOpacity);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = order;
  mesh.frustumCulled = false;
  return mesh;
}

function makeGround(y: number): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    uniforms: {
      uGround: { value: new THREE.Color() },
      uLight: { value: new THREE.Color() },
      uRadius: { value: GROUND_RADIUS },
      uStrength: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uGround;
      uniform vec3 uLight;
      uniform float uRadius;
      uniform float uStrength;
      varying vec3 vWorld;
      ${NOISE_GLSL}
      void main() {
        float r = length(vWorld.xz);
        // 一灘一灘的暈染
        float wash = fbm(vec3(vWorld.xz * 0.55, 0.0));
        vec3 col = uGround * (1.0 + (wash - 0.5) * 0.34);
        // 植物腳下亮一點，像一塊被照到的地
        col = mix(col, uLight, 0.3 * (1.0 - smoothstep(0.0, 4.5, r)));
        float a = (1.0 - smoothstep(uRadius * 0.3, uRadius, r)) * uStrength;
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(GROUND_RADIUS * 2, GROUND_RADIUS * 2), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  mesh.renderOrder = -5;
  return mesh;
}

const GRASS_MAX = 16000;
const GRASS_RADIUS = 11;

/**
 * 這個位置長不長草（0..1 的機率）：幾個正弦疊出一塊一塊的草地，中間留禿的地方。
 */
export function grassPatch(x: number, z: number): number {
  const n =
    Math.sin(x * 0.9 + 1.3) * Math.sin(z * 1.1 + 0.7) +
    0.5 * Math.sin(x * 2.3 + z * 1.7) +
    0.3 * Math.sin(x * 0.31 - z * 0.43 + 2.1);
  return Math.min(1, Math.max(0, 0.45 + n * 0.6));
}

/** 地上的草：一大片很矮的細葉（一次畫完），隨風晃；越遠越矮，顏色化進地面。 */
function makeGrass(
  groundY: number,
): THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial> {
  // 一片葉：底寬、往上收尖；x = -0.5..0.5（寬），y = 0..1（高）
  const levels = 4;
  const pos: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= levels; i++) {
    const t = i / levels;
    const w = 0.5 * (1 - t) ** 0.7;
    pos.push(-w, t, 0, w, t, 0);
    if (i < levels) {
      const k = i * 2;
      index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);

  let s = 7391;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const offset = new Float32Array(GRASS_MAX * 3);
  /** 朝向、高度、亂數、天生的彎度 */
  const info = new Float32Array(GRASS_MAX * 4);
  let n = 0;
  for (let guard = 0; n < GRASS_MAX && guard < GRASS_MAX * 20; guard++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * GRASS_RADIUS;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (rnd() > grassPatch(x, z)) continue;
    offset.set([x, groundY, z], n * 3);
    info.set([rnd() * Math.PI * 2, 0.07 + 0.2 * rnd() ** 2, rnd(), (rnd() - 0.5) * 0.9], n * 4);
    n++;
  }
  geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offset, 3));
  geo.setAttribute('aInfo', new THREE.InstancedBufferAttribute(info, 4));
  geo.instanceCount = n;

  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
    uniforms: {
      uBase: { value: new THREE.Color() },
      uTip: { value: new THREE.Color() },
      uGround: { value: new THREE.Color() },
      uTime: { value: 0 },
      uRadius: { value: GRASS_RADIUS },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aOffset;
      attribute vec4 aInfo;
      uniform float uTime;
      uniform float uRadius;
      varying float vT;
      varying float vFar;
      void main() {
        float t = position.y;
        float r = length(aOffset.xz);
        // 越遠越矮，到邊緣縮成沒有
        vFar = smoothstep(uRadius * 0.35, uRadius, r);
        float height = aInfo.y * (1.0 - vFar);
        float c = cos(aInfo.x);
        float s = sin(aInfo.x);
        float w = position.x * 0.014;
        vec3 p = vec3(w * c, t * height, w * s);
        // 風：一陣一陣掃過去的大波 + 每片自己的小晃
        float gust = sin(uTime * 0.8 + aOffset.x * 0.6 + aOffset.z * 0.35);
        float flutter = sin(uTime * 2.3 + aInfo.z * 40.0);
        float k = t * t * height;
        float lean = aInfo.w + flutter * 0.12;
        p.x += (-s * lean + gust * 0.45) * k;
        p.z += (c * lean + gust * 0.2) * k;
        vT = t;
        gl_Position = projectionMatrix * viewMatrix * vec4(aOffset + p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBase;
      uniform vec3 uTip;
      uniform vec3 uGround;
      varying float vT;
      varying float vFar;
      void main() {
        vec3 col = mix(uBase, uTip, vT);
        col = mix(col, uGround, vFar * 0.85);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

function makeMotes(groundY: number): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const pos = new Float32Array(MOTE_COUNT * 3);
  const seed = new Float32Array(MOTE_COUNT);
  // 固定的亂數（每次開都一樣，測試截圖才能比）
  let s = 20261121;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < MOTE_COUNT; i++) {
    const a = rnd() * Math.PI * 2;
    const r = 0.4 + Math.sqrt(rnd()) * 7;
    pos.set([Math.cos(a) * r, groundY + 0.1 + rnd() * 5, Math.sin(a) * r], i * 3);
    seed[i] = rnd();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    uniforms: {
      uColor: { value: new THREE.Color() },
      uOpacity: { value: 1 },
      uTime: { value: 0 },
      /** 世界單位換成像素：畫面高（px）/ 2 / tan(fov / 2) */
      uScale: { value: 1000 },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      uniform float uScale;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        float t = uTime * 0.06 + aSeed * 6.2832;
        p.x += sin(t * 1.3 + aSeed * 40.0) * 0.4;
        p.y += sin(t * 0.9 + aSeed * 17.0) * 0.3;
        p.z += cos(t * 1.1 + aSeed * 29.0) * 0.4;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float dist = -mv.z;
        gl_PointSize = (0.018 + 0.05 * aSeed * aSeed) * uScale / max(dist, 0.1);
        // 慢慢明滅；貼到鏡頭前的淡掉，太遠的也淡掉
        float twinkle = 0.55 + 0.45 * sin(uTime * 0.5 + aSeed * 90.0);
        vAlpha = twinkle * smoothstep(0.4, 1.4, dist) * (1.0 - smoothstep(7.0, 14.0, dist));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d);
        gl_FragColor = vec4(uColor, a * a * vAlpha * uOpacity);
        #include <colorspace_fragment>
      }
    `,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 5;
  return pts;
}

type Uniforms = Record<string, THREE.IUniform>;
/** 取出一個顏色 uniform（建材質時一定有放） */
function col(u: Uniforms, name: string): THREE.Color {
  return num(u, name).value as THREE.Color;
}
function num(u: Uniforms, name: string): THREE.IUniform {
  const x = u[name];
  if (!x) throw new Error(`少了 uniform：${name}`);
  return x;
}

export class Atmosphere {
  readonly group = new THREE.Group();
  private readonly sky = makeSky();
  private readonly hills: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[];
  private readonly ground: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly motes: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly grass: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  /** 草實際種了幾片（滑桿 1 = 全部） */
  private readonly grassTotal: number;
  private colors = atmosphereColors('#ffffff', '#888888', false);
  private params: AtmosphereParams = { ...defaultAtmosphere };
  private dark = false;

  /** groundY = 地面的高度（影子那一面）；暈染的地放在它下面一點點，才不會和影子搶 */
  constructor(groundY: number) {
    this.hills = HILL_LAYERS.map((l, i) => makeHill(l, groundY - 0.6, -9 + i));
    this.ground = makeGround(groundY - 0.002);
    this.motes = makeMotes(groundY);
    this.grass = makeGrass(groundY);
    this.grassTotal = this.grass.geometry.instanceCount;
    this.group.add(this.sky, ...this.hills, this.ground, this.grass, this.motes);
  }

  setPalette(paperHex: string, grainHex: string, dark: boolean): void {
    this.colors = atmosphereColors(paperHex, grainHex, dark);
    this.dark = dark;
    this.apply();
  }

  setParams(p: AtmosphereParams): void {
    this.params = { ...p };
    this.apply();
  }

  private apply(): void {
    const c = this.colors;
    const p = this.params;
    const sky = this.sky.material.uniforms;
    col(sky, 'uPaper').copy(c.paper);
    col(sky, 'uZenith').copy(c.zenith);
    col(sky, 'uHorizon').copy(c.horizon);
    col(sky, 'uGround').copy(c.ground);
    col(sky, 'uGlow').copy(c.glow);
    num(sky, 'uStrength').value = p.sky;

    // 天的漸層關掉時，遠山要化進紙色而不是地平線的顏色
    const far = c.paper.clone().lerp(c.horizon, Math.min(1, p.sky));
    this.hills.forEach((h, i) => {
      const layer = HILL_LAYERS[i];
      if (!layer) return;
      const u = h.material.uniforms;
      col(u, 'uColor').copy(far).lerp(c.hill, layer.ink);
      num(u, 'uOpacity').value = Math.min(1, p.hills);
      h.visible = p.hills > 0;
    });

    const g = this.ground.material.uniforms;
    col(g, 'uGround').copy(c.ground);
    col(g, 'uLight').copy(c.horizon);
    num(g, 'uStrength').value = Math.min(1, p.sky);
    this.ground.visible = p.sky > 0;

    const m = this.motes.material;
    col(m.uniforms, 'uColor').copy(c.mote);
    // 深色紙上的浮塵會發光（相加）；淺色紙上是比紙深的細點
    num(m.uniforms, 'uOpacity').value = p.motes * (this.dark ? 0.9 : 0.5);
    const blending = this.dark ? THREE.AdditiveBlending : THREE.NormalBlending;
    if (m.blending !== blending) {
      m.blending = blending;
      m.needsUpdate = true;
    }
    this.motes.visible = p.motes > 0;

    const gr = this.grass.material.uniforms;
    col(gr, 'uBase').copy(c.grassBase);
    col(gr, 'uTip').copy(c.grassTip);
    // 天的漸層關掉時地是紙色，草遠處也要化進紙色
    col(gr, 'uGround').copy(c.paper).lerp(c.ground, Math.min(1, p.sky));
    // 草是亂數順序種的，只畫前面幾成就是均勻變稀
    this.grass.geometry.instanceCount = Math.round(
      this.grassTotal * Math.min(1, Math.max(0, p.grass)),
    );
    this.grass.visible = p.grass > 0;
  }

  /** 每幀呼叫：天跟著鏡頭走（永遠在無限遠），浮塵與暈染跟著時間動。 */
  update(nowMs: number, camera: THREE.PerspectiveCamera, bufferHeight: number): void {
    if (!this.group.visible) return;
    const t = nowMs / 1000;
    this.sky.position.copy(camera.position);
    const sky = this.sky.material.uniforms;
    num(sky, 'uTime').value = t;
    const m = this.motes.material.uniforms;
    num(m, 'uTime').value = t;
    num(this.grass.material.uniforms, 'uTime').value = t;
    num(m, 'uScale').value = bufferHeight / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  }
}
