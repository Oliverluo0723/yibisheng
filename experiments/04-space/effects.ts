import * as THREE from 'three';
import { AfterimagePass } from 'three/examples/jsm/postprocessing/AfterimagePass.js';
import { DotScreenPass } from 'three/examples/jsm/postprocessing/DotScreenPass.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { FilmPass } from 'three/examples/jsm/postprocessing/FilmPass.js';
import { GlitchPass } from 'three/examples/jsm/postprocessing/GlitchPass.js';
import { HalftonePass } from 'three/examples/jsm/postprocessing/HalftonePass.js';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { HueSaturationShader } from 'three/examples/jsm/shaders/HueSaturationShader.js';
import { RGBShiftShader } from 'three/examples/jsm/shaders/RGBShiftShader.js';
import { SepiaShader } from 'three/examples/jsm/shaders/SepiaShader.js';
import { VignetteShader } from 'three/examples/jsm/shaders/VignetteShader.js';
import { type DeformParams, defaultDeform, NOISE_GLSL } from './deform';
import type { SoundLevels, SoundSource } from './soundProbe';

/**
 * 畫面處理（試玩版）：先把幾個經典效果接上來，用面板手動開關，看哪些留得住。
 * 全部關掉時完全不經過這裡，走原本的 renderer.render（畫面與效能都和沒有這個檔一樣）。
 */
/**
 * 跟聲音：src 是聽哪一段（off = 不跟），amt 是跟多少。
 * 跟了之後，這個效果的「主要那一個量」＝面板上的值 ×（1 − amt + amt × 聲音）：
 * amt 拉滿時沒聲音就完全沒有效果、最響時才到面板上的值。
 * Glitch 例外：跟了之後不再自己隨機抖，改成聲音超過（1 − amt）才抖。
 */
export type Follow = { src: SoundSource | 'off'; amt: number };
/** 跟聲音算出來的倍數：不跟＝1；跟了＝1 − amt + amt × 聲音 */
export const followGain = (f: Follow, sound: SoundLevels): number =>
  f.src === 'off' ? 1 : 1 - f.amt + f.amt * sound[f.src];

export type FxParams = {
  /** 形體置換：植物本身照 noise 變形、背景不動。不是畫面處理，是植物著色器裡的頂點位移，見 deform.ts */
  deform: DeformParams;
  /**
   * 畫面置換：整張算好的畫面照 noise 推歪（背景一起），像隔著水或熱氣看。
   * amount = 最多推畫面高度的幾分之幾；scale = noise 粗細（畫面高度裡有幾格）。跟聲音的是推多遠
   */
  warp: { enabled: boolean; amount: number; scale: number; speed: number; follow: Follow };
  /** 橫向撕裂＋色偏；wild = 一直抖（否則每 2–4 秒抖一下）；snow = 抖的時候疊多少白雪花（原版 200，淺色紙上會整片泛白） */
  glitch: { enabled: boolean; wild: boolean; snow: number; follow: Follow };
  /** 色散：紅藍兩版往相反方向錯開。跟聲音的是錯開的量 */
  rgb: { enabled: boolean; amount: number; angle: number; follow: Follow };
  /** 跟聲音的是強度 */
  grain: { enabled: boolean; intensity: number; gray: boolean; follow: Follow };
  /** 掃描線；spacing = 幾個 CSS 像素一條。跟聲音的是深淺 */
  scan: { enabled: boolean; strength: number; spacing: number; follow: Follow };
  /** 彩色網點；shape 1 圓 2 橢圓 3 線 4 方 5 菱；mode 1 一般 2 相乘 3 相加 4 取亮 5 取暗。跟聲音的是點大小 */
  halftone: {
    enabled: boolean;
    radius: number;
    blend: number;
    gray: boolean;
    shape: number;
    mode: number;
    follow: Follow;
  };
  /** 黑白點陣。跟聲音的是疏密 */
  dots: { enabled: boolean; scale: number; follow: Follow };
  /** 殘影；damp 越接近 1 拖越久。跟聲音的是拖多久 */
  trail: { enabled: boolean; damp: number; follow: Follow };
  /** 跟聲音的是多暗 */
  vignette: { enabled: boolean; darkness: number; offset: number; follow: Follow };
  /** 色調：三個都是 0 時等於沒開。跟聲音時三個一起動 */
  tone: { enabled: boolean; sepia: number; saturation: number; hue: number; follow: Follow };
};

const noFollow = (amt = 0.8): Follow => ({ src: 'off', amt });

export const defaultFx = (): FxParams => ({
  deform: defaultDeform(),
  warp: { enabled: false, amount: 0.03, scale: 3, speed: 0.5, follow: noFollow() },
  glitch: { enabled: false, wild: false, snow: 30, follow: noFollow(0.5) },
  rgb: { enabled: false, amount: 0.004, angle: 0, follow: noFollow() },
  grain: { enabled: false, intensity: 0.5, gray: false, follow: noFollow() },
  scan: { enabled: false, strength: 0.25, spacing: 3, follow: noFollow() },
  halftone: {
    enabled: false,
    radius: 5,
    blend: 0.8,
    gray: false,
    shape: 1,
    mode: 2,
    follow: noFollow(),
  },
  dots: { enabled: false, scale: 1, follow: noFollow() },
  trail: { enabled: false, damp: 0.9, follow: noFollow() },
  vignette: { enabled: false, darkness: 1.1, offset: 1, follow: noFollow() },
  tone: { enabled: false, sepia: 0, saturation: -0.4, hue: 0, follow: noFollow() },
});

/** three 內附的 FilmShader 已經沒有掃描線了，自己補一個 */
const ScanlineShader = {
  name: 'ScanlineShader',
  uniforms: {
    tDiffuse: { value: null },
    count: { value: 300 },
    strength: { value: 0.25 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float count;
    uniform float strength;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float line = 0.5 + 0.5 * sin(vUv.y * count * 6.2831853);
      gl_FragColor = vec4(c.rgb * (1.0 - strength * line), c.a);
    }`,
};

/** 畫面置換：每個像素改去讀旁邊的像素，往哪邊偏由一片隨時間變的 noise 決定 */
const WarpShader = {
  name: 'WarpShader',
  uniforms: {
    tDiffuse: { value: null },
    amount: { value: 0.03 },
    scale: { value: 3 },
    phase: { value: 0 },
    aspect: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float amount;
    uniform float scale;
    uniform float phase;
    uniform float aspect;
    varying vec2 vUv;
    ${NOISE_GLSL}
    void main() {
      // 乘上長寬比，noise 的格子才是正的；時間走第三個軸，所以是原地翻湧、不是整片平移
      vec3 p = vec3(vUv.x * aspect, vUv.y, 0.0) * scale;
      vec3 t = vec3(0.0, 0.0, phase);
      vec2 push = vec2(deformFbm(p, t), deformFbm(p + vec3(19.7, 43.3, 0.0), t));
      vec2 uv = vUv + vec2(push.x / aspect, push.y) * amount;
      gl_FragColor = texture2D(tDiffuse, clamp(uv, 0.0, 1.0));
    }`,
};

type Uniforms = { [name: string]: THREE.IUniform };
const set = (u: Uniforms, name: string, value: unknown) => {
  const x = u[name];
  if (x) x.value = value;
};

/**
 * 第一關：照原本的方式把場景直接畫到畫布上，再把畫布那一格抄成貼圖交給後面的效果。
 * 不另外畫進緩衝再補色調映射，是因為背景那幾層（天、遠山、草、紙色、照片）刻意不做色調映射，
 * 整張補一次會把它們洗白。這樣抄，效果吃到的就是和沒開效果時一模一樣的畫面（含抗鋸齒）。
 *
 * 直接抄進 composer 的緩衝（它是 8-bit、和畫布同格式，見 Effects 的建構式），
 * 不另外留一張貼圖再全螢幕複製一次。
 */
class ScenePass extends Pass {
  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
  ) {
    super();
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget): void {
    // 緩衝要先在顯卡上建好才抄得進去（只有第一次、換過大小或釋放過之後才真的做事）
    renderer.initRenderTarget(writeBuffer);
    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
    renderer.copyFramebufferToTexture(writeBuffer.texture);
  }
}

/**
 * 網點在每個格點周圍多取幾個點來平均。three 原版是 8：每個像素 3 色版 × 4 格點 × 9 = 108 次貼圖讀取，
 * 高解析螢幕上是所有效果裡最重的。3 是 48 次，點的大小只粗一點點。
 */
const HALFTONE_SAMPLES = 3;

export class Effects {
  private readonly composer: EffectComposer;
  private readonly trail = new AfterimagePass();
  private readonly hueSat = new ShaderPass(HueSaturationShader);
  private readonly sepia = new ShaderPass(SepiaShader);
  private readonly warp = new ShaderPass(WarpShader);
  private warpAt = performance.now();
  private readonly halftone = new HalftonePass({});
  private readonly dots = new DotScreenPass();
  private readonly rgb = new ShaderPass(RGBShiftShader);
  private readonly glitch = new GlitchPass();
  private readonly scan = new ShaderPass(ScanlineShader);
  private readonly grain = new FilmPass();
  private readonly vignette = new ShaderPass(VignetteShader);
  private readonly passes: Pass[];
  private readonly size = new THREE.Vector2();
  /** 上一格面板上有沒有任何效果開著、殘影開著沒：關掉的那一刻把緩衝還給顯卡 */
  private wanted = false;
  private trailOn = false;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
  ) {
    // 效果吃的是從畫布抄來的 8-bit 畫面，中間的緩衝用 8-bit、不帶深度就夠
    // （composer 自己建的是半浮點＋深度，記憶體兩倍多，也沒辦法直接從畫布抄進去）。
    // 自己給緩衝時 composer 會把緩衝的大小當成畫面大小，所以先給 1×1 再用 setSize 設對
    this.composer = new EffectComposer(
      renderer,
      new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }),
    );
    const css = renderer.getSize(this.size);
    this.composer.setSize(css.x, css.y);
    // 網點的取樣數寫死在 shader 裡；換成少一點的。字串對不上（three 改版）就維持原樣
    const hm = this.halftone.material;
    const SAMPLES = 'const int samples = 8;';
    if (hm.fragmentShader.includes(SAMPLES)) {
      hm.fragmentShader = hm.fragmentShader.replace(
        SAMPLES,
        `const int samples = ${HALFTONE_SAMPLES};`,
      );
    }
    // 內附的 glitch 把雪花量寫死在 shader 裡；換成可調的。字串對不上（three 改版）就維持原樣
    const gm = this.glitch.material;
    const DECL = 'uniform float amount;';
    const SNOW = '200.*amount';
    if (gm.fragmentShader.includes(DECL) && gm.fragmentShader.includes(SNOW)) {
      gm.fragmentShader = gm.fragmentShader
        .replace(DECL, `${DECL}\nuniform float snow;`)
        .replace(SNOW, 'snow*amount');
      gm.uniforms.snow = { value: 200 };
    }
    // 順序：先動顏色，再動形狀（網點），再錯位（色散、glitch），最後才是蓋在最上面的線、顆粒、暗角
    this.passes = [
      this.trail,
      this.hueSat,
      this.sepia,
      this.warp,
      this.halftone,
      this.dots,
      this.rgb,
      this.glitch,
      this.scan,
      this.grain,
      this.vignette,
    ];
    this.composer.addPass(new ScenePass(scene, camera));
    for (const p of this.passes) this.composer.addPass(p);
  }

  /** 每一格：把面板上的設定（乘上聲音）推進各個效果，再畫。全部關掉時直接走原本的畫法 */
  render(p: FxParams, sound: SoundLevels): void {
    const k = (f: Follow) => followGain(f, sound);

    this.trail.enabled = p.trail.enabled;
    this.trail.damp = p.trail.damp * k(p.trail.follow);

    const tone = k(p.tone.follow);
    this.hueSat.enabled = p.tone.enabled && (p.tone.hue !== 0 || p.tone.saturation !== 0);
    set(this.hueSat.uniforms, 'hue', p.tone.hue * tone);
    set(this.hueSat.uniforms, 'saturation', p.tone.saturation * tone);
    this.sepia.enabled = p.tone.enabled && p.tone.sepia > 0;
    set(this.sepia.uniforms, 'amount', p.tone.sepia * tone);

    // 畫面置換：量是 0 時畫面不變，這一格不經過這一關；時間用累加的，拉速度時 noise 不會整片跳走
    const now = performance.now();
    const warpAmount = p.warp.amount * k(p.warp.follow);
    this.warp.enabled = p.warp.enabled && warpAmount !== 0;
    set(this.warp.uniforms, 'amount', warpAmount);
    set(this.warp.uniforms, 'scale', p.warp.scale);
    const phase = this.warp.uniforms.phase;
    if (phase) phase.value += (Math.min(100, now - this.warpAt) / 1000) * p.warp.speed;
    this.warpAt = now;
    const css = this.renderer.getSize(this.size);
    set(this.warp.uniforms, 'aspect', css.x / Math.max(1, css.y));

    // 「一般」模式蓋 0、又沒變黑白時就是原圖，不用跑（其他模式蓋 0 是純網點，要跑）
    const htPlain = p.halftone.blend === 0 && p.halftone.mode === 1 && !p.halftone.gray;
    this.halftone.enabled = p.halftone.enabled && !htPlain;
    const ht = this.halftone.material.uniforms;
    // 面板上的半徑是 CSS 像素，shader 要的是實際像素
    const radius = Math.max(1, p.halftone.radius * k(p.halftone.follow));
    set(ht, 'radius', radius * this.renderer.getPixelRatio());
    set(ht, 'blending', p.halftone.blend);
    set(ht, 'greyscale', p.halftone.gray);
    set(ht, 'shape', p.halftone.shape);
    set(ht, 'blendingMode', p.halftone.mode);

    this.dots.enabled = p.dots.enabled;
    set(this.dots.material.uniforms, 'scale', p.dots.scale * Math.max(0.2, k(p.dots.follow)));

    // 以下三個：量是 0（面板拉到 0，或跟著的聲音是靜的）時畫面不變，這一格就不經過那一關
    const rgbAmount = p.rgb.amount * k(p.rgb.follow);
    this.rgb.enabled = p.rgb.enabled && rgbAmount !== 0;
    set(this.rgb.uniforms, 'amount', rgbAmount);
    set(this.rgb.uniforms, 'angle', THREE.MathUtils.degToRad(p.rgb.angle));

    // Glitch 跟聲音時：聲音過了門檻那幾格才抖（抖的那幾格用「一直抖」的強度），其餘不經過這一關
    const gf = p.glitch.follow;
    const fired = gf.src !== 'off' && sound[gf.src] > 1 - gf.amt;
    this.glitch.enabled = p.glitch.enabled && (gf.src === 'off' || fired);
    this.glitch.goWild = gf.src === 'off' ? p.glitch.wild : true;
    set(this.glitch.material.uniforms, 'snow', p.glitch.snow);

    const scanStrength = p.scan.strength * k(p.scan.follow);
    this.scan.enabled = p.scan.enabled && scanStrength > 0;
    set(this.scan.uniforms, 'strength', scanStrength);
    const h = this.renderer.getSize(this.size).y;
    set(this.scan.uniforms, 'count', h / Math.max(1, p.scan.spacing));

    const grainIntensity = p.grain.intensity * k(p.grain.follow);
    this.grain.enabled = p.grain.enabled && (grainIntensity > 0 || p.grain.gray);
    set(this.grain.material.uniforms, 'intensity', grainIntensity);
    set(this.grain.material.uniforms, 'grayscale', p.grain.gray);

    this.vignette.enabled = p.vignette.enabled;
    set(this.vignette.uniforms, 'darkness', p.vignette.darkness * k(p.vignette.follow));
    set(this.vignette.uniforms, 'offset', p.vignette.offset);

    this.release(p);
    if (this.passes.some((x) => x.enabled)) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  /**
   * 關掉之後把緩衝還給顯卡（高解析螢幕上一張就幾十 MB），下次打開 three 會自己重建。
   * 看的是面板上的開關、不是這一格有沒有真的跑：跟聲音的效果每幾格就進進出出，不能跟著一直拆了又建。
   */
  private release(p: FxParams): void {
    const wanted =
      p.warp.enabled ||
      p.trail.enabled ||
      p.tone.enabled ||
      p.halftone.enabled ||
      p.dots.enabled ||
      p.rgb.enabled ||
      p.glitch.enabled ||
      p.scan.enabled ||
      p.grain.enabled ||
      p.vignette.enabled;
    if (this.wanted && !wanted) {
      this.composer.renderTarget1.dispose();
      this.composer.renderTarget2.dispose();
    }
    this.wanted = wanted;
    // 殘影自己另外有兩張（three 沒開放，名字對不上就不釋放）；順便讓下次打開不會先閃一下上次留下的畫面
    if (this.trailOn && !p.trail.enabled) {
      const t = this.trail as unknown as Record<string, unknown>;
      for (const name of ['_textureComp', '_textureOld']) {
        const rt = t[name];
        if (rt instanceof THREE.WebGLRenderTarget) rt.dispose();
      }
    }
    this.trailOn = p.trail.enabled;
  }

  setSize(width: number, height: number): void {
    this.composer.setSize(width, height);
  }
}
