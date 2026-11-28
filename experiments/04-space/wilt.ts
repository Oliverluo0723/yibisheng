import * as THREE from 'three';
import type { V3 } from '../../src/growth/branching3d';

/**
 * 草、曼珠沙華、紫羅蘭、丁香共用的簡單枯法（只在一拍枯園時用）：褪成乾色、整株垂萎。
 * 不落葉、不斷枝、不留殘骸。跟押花樹吃同一個 0..1 的枯度。
 *
 * - 顏色走在前面：枯度 0 → COLOR_END 之間褪成乾草褐（亮的褪成淺褐、暗的褪成深褐）。
 * - 垂萎跟在後面：DROOP_START 之後，每一根（一片草葉、一根花莖連同上面的花和葉）
 *   以自己的底為軸心，往它本來就歪的那一邊倒下去，越到後面倒得越快（像撐不住）。
 */
export const COLOR_END = 0.6;
export const DROOP_START = 0.15;
/** 乾掉的顏色（線性色彩空間） */
const DRY = new THREE.Color('#8a7452');
const DRY_LUM = 0.3 * DRY.r + 0.59 * DRY.g + 0.11 * DRY.b;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** 枯度 → 顏色褪了幾成 */
export function wiltColorK(w: number): number {
  const k = clamp01(w / COLOR_END);
  return k * k * (3 - 2 * k);
}

/** 枯度 → 倒下了幾成（起步慢、越後面越快） */
export function wiltDroopK(w: number): number {
  const k = clamp01((w - DROOP_START) / (1 - DROOP_START));
  return k * k;
}

/** 0..1 的固定亂數（同一個 salt 永遠同一個值） */
const hash01 = (n: number) => {
  const x = Math.sin(n * 91.7 + 17.3) * 43758.5453;
  return x - Math.floor(x);
};

/** 一個顏色乾掉之後的樣子：乾草褐，保留原本的深淺 */
export function dryColor(r: number, g: number, b: number, out: THREE.Color): THREE.Color {
  const lum = 0.3 * r + 0.59 * g + 0.11 * b;
  const k = Math.min(1.4, Math.max(0.45, 0.55 + (0.45 * lum) / Math.max(1e-6, DRY_LUM)));
  return out.copy(DRY).multiplyScalar(k);
}

const UP = new THREE.Vector3(0, 1, 0);
const tmpDir = new THREE.Vector3();
const tmpAxis = new THREE.Vector3();
const tmpR = new THREE.Matrix4();
const tmpT = new THREE.Matrix4();

/**
 * 一根往下倒的矩陣：以 base 為軸心，把 axis 往它本來歪的那一邊（水平方向）再轉 angle 弧度。
 * 幾乎直立的就用 salt 決定往哪倒。
 */
export function droopMatrix(
  base: V3,
  axis: V3,
  salt: number,
  angle: number,
  out: THREE.Matrix4,
): THREE.Matrix4 {
  tmpDir.set(axis.x, 0, axis.z);
  if (tmpDir.lengthSq() < 1e-4) {
    const a = hash01(salt + 0.37) * Math.PI * 2;
    tmpDir.set(Math.cos(a), 0, Math.sin(a));
  }
  tmpDir.normalize();
  // 繞 UP × dir 轉正的角度，UP 會轉向 dir
  tmpAxis.crossVectors(UP, tmpDir).normalize();
  tmpR.makeRotationAxis(tmpAxis, angle);
  out.makeTranslation(base.x, base.y, base.z);
  out.multiply(tmpR);
  out.multiply(tmpT.makeTranslation(-base.x, -base.y, -base.z));
  return out;
}

/** 一株（一個 Grower）的枯：外面寫 value，每次重畫時拿 lean() 套在每個零件上、呼叫 drawn() */
export class Wilt {
  /** 枯度 0..1；只增不減由外面管 */
  value = 0;
  private drawnAt = -1;
  private paintedAt = 0;
  private readonly sources: { mesh: THREE.InstancedMesh; from: Float32Array }[] = [];
  private readonly c = new THREE.Color();

  /** 記下這些零件原本的顏色（建構完、setColorAt 之後呼叫一次） */
  track(...meshes: THREE.InstancedMesh[]): void {
    for (const mesh of meshes) {
      const arr = mesh.instanceColor?.array;
      if (arr) this.sources.push({ mesh, from: Float32Array.from(arr) });
    }
  }

  /** 枯度變了、還沒重畫 */
  get dirty(): boolean {
    return this.value !== this.drawnAt;
  }

  /** 已經枯到底、也畫好了：之後不用再重畫 */
  get finished(): boolean {
    return this.drawnAt >= 1;
  }

  /** 倒下了幾成（草葉的搖晃跟著收掉用） */
  get droop(): number {
    return wiltDroopK(this.value);
  }

  /**
   * 一根（base、axis 是它的底和方向）現在往下倒的矩陣，寫進 out；還沒開始倒回傳 null。
   * maxRad = 枯到底時倒下多少弧度（每根再依 salt 少一點，不會齊步）。
   */
  lean(base: V3, axis: V3, salt: number, maxRad: number, out: THREE.Matrix4): THREE.Matrix4 | null {
    const k = wiltDroopK(this.value);
    if (k <= 0) return null;
    return droopMatrix(base, axis, salt, maxRad * k * (0.75 + 0.25 * hash01(salt)), out);
  }

  /** 這一格重畫完：顏色跟上 */
  drawn(): void {
    this.drawnAt = this.value;
    const w = this.value;
    if (Math.abs(w - this.paintedAt) < 0.004 && !(w >= 1 && this.paintedAt < 1)) return;
    this.paintedAt = w;
    const k = wiltColorK(w);
    const c = this.c;
    for (const s of this.sources) {
      const attr = s.mesh.instanceColor;
      if (!attr) continue;
      const arr = attr.array as Float32Array;
      const f = s.from;
      for (let i = 0; i + 2 < f.length; i += 3) {
        const r = f[i] ?? 0;
        const g = f[i + 1] ?? 0;
        const b = f[i + 2] ?? 0;
        dryColor(r, g, b, c);
        arr[i] = r + (c.r - r) * k;
        arr[i + 1] = g + (c.g - g) * k;
        arr[i + 2] = b + (c.b - b) * k;
      }
      attr.needsUpdate = true;
    }
  }
}
