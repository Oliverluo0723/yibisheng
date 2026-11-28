import * as THREE from 'three';
import type { V3 } from '../../src/growth/branching3d';

/**
 * 畫的時候包住這一筆的網格（想法來自 InkField 畫的時候那個藍框，程式是自己寫的）。
 *
 * InkField 是平面的，框在畫布上；這裡是空間：下筆那一刻正對鏡頭的面就是網格的面，
 * 之後不再跟鏡頭轉。邊畫邊轉時筆跡會離開那個面，框就長出深度、變成一個盒子。
 * 放開後框變淡留著，下一筆放開時換成下一筆的。
 */

/** 下筆那一刻的面：origin 在面上，right / up 是面上的兩個方向，normal 朝鏡頭 */
export type GridBasis = { origin: V3; right: V3; up: V3; normal: V3 };
/** 這一筆在面上的範圍（u 往右、v 往上）和離面的深度（w 朝鏡頭） */
export type Bounds = { u0: number; u1: number; v0: number; v1: number; w0: number; w1: number };
export type GridBox = Bounds & { cell: number; cols: number; rows: number };

/** 一邊最多幾格；超過就把格子放大 */
const MAX_CELLS = 40;

/** 把一個長度往上取成好讀的數：1、2、5 × 10ⁿ */
export function niceStep(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  const m = x / p;
  const eps = 1e-9;
  return (m <= 1 + eps ? 1 : m <= 2 + eps ? 2 : m <= 5 + eps ? 5 : 10) * p;
}

const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;

/** 世界座標 → 面上的 u、v 和離面的深度 w */
export function toLocal(p: V3, b: GridBasis): { u: number; v: number; w: number } {
  const d = { x: p.x - b.origin.x, y: p.y - b.origin.y, z: p.z - b.origin.z };
  return { u: dot(d, b.right), v: dot(d, b.up), w: dot(d, b.normal) };
}

/**
 * 筆跡的範圍 → 貼在格線上的框：四邊往外留一點、取到格子的整數倍，至少兩格。
 * 深度不貼格（它只是盒子的厚度）。
 */
export function snapBox(b: Bounds, wantCell: number): GridBox {
  const pad = wantCell * 0.3;
  const span = Math.max(b.u1 - b.u0, b.v1 - b.v0) + pad * 2;
  const cell = niceStep(Math.max(wantCell, span / MAX_CELLS));
  const snap = (lo: number, hi: number) => {
    const a = Math.floor((lo - pad) / cell);
    const n = Math.max(2, Math.ceil((hi + pad) / cell) - a);
    return { lo: a * cell, hi: (a + n) * cell, n };
  };
  const u = snap(b.u0, b.u1);
  const v = snap(b.v0, b.v1);
  return { u0: u.lo, u1: u.hi, v0: v.lo, v1: v.hi, w0: b.w0, w1: b.w1, cell, cols: u.n, rows: v.n };
}

/** 深度超過這麼多格才畫成盒子（不然就是一張平的網格） */
const DEEP_CELLS = 0.25;
const isDeep = (box: GridBox) => box.w1 - box.w0 > box.cell * DEEP_CELLS;

function toWorld(u: number, v: number, w: number, b: GridBasis, out: THREE.Vector3) {
  return out.set(
    b.origin.x + b.right.x * u + b.up.x * v + b.normal.x * w,
    b.origin.y + b.right.y * u + b.up.y * v + b.normal.y * w,
    b.origin.z + b.right.z * u + b.up.z * v + b.normal.z * w,
  );
}

/** 一批線段，頂點每一格重填 */
class Lines {
  readonly obj: THREE.LineSegments;
  readonly mat: THREE.LineBasicMaterial;
  private readonly pos: THREE.BufferAttribute;
  private n = 0;
  constructor(maxSegments: number) {
    this.pos = new THREE.BufferAttribute(new Float32Array(maxSegments * 6), 3);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', this.pos);
    geo.setDrawRange(0, 0);
    this.mat = new THREE.LineBasicMaterial({
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    this.obj = new THREE.LineSegments(geo, this.mat);
    // 頂點一直在變，不值得每一格重算包圍球
    this.obj.frustumCulled = false;
  }
  reset() {
    this.n = 0;
  }
  seg(a: THREE.Vector3, b: THREE.Vector3) {
    if (this.n + 2 > this.pos.count) return;
    this.pos.setXYZ(this.n++, a.x, a.y, a.z);
    this.pos.setXYZ(this.n++, b.x, b.y, b.z);
  }
  done() {
    this.pos.needsUpdate = true;
    this.obj.geometry.setDrawRange(0, this.n);
  }
}

/** 一個框：外框（深的時候是盒子的 12 條邊）＋ 後面那一面上的格線 */
class Cage {
  readonly group = new THREE.Group();
  private readonly frame = new Lines(12);
  private readonly cells = new Lines((MAX_CELLS + 2) * 2);
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  constructor() {
    this.group.add(this.frame.obj, this.cells.obj);
    this.group.visible = false;
  }
  look(color: string, frameOpacity: number, cellOpacity: number) {
    this.frame.mat.color.set(color);
    this.frame.mat.opacity = frameOpacity;
    this.cells.mat.color.set(color);
    this.cells.mat.opacity = cellOpacity;
  }
  draw(basis: GridBasis, box: GridBox) {
    const { u0, u1, v0, v1, w0, w1, cell } = box;
    const seg = (
      lines: Lines,
      ua: number,
      va: number,
      wa: number,
      ub: number,
      vb: number,
      wb: number,
    ) => lines.seg(toWorld(ua, va, wa, basis, this.a), toWorld(ub, vb, wb, basis, this.b));
    const rect = (w: number) => {
      seg(this.frame, u0, v0, w, u1, v0, w);
      seg(this.frame, u1, v0, w, u1, v1, w);
      seg(this.frame, u1, v1, w, u0, v1, w);
      seg(this.frame, u0, v1, w, u0, v0, w);
    };
    this.frame.reset();
    rect(w0);
    if (isDeep(box)) {
      rect(w1);
      seg(this.frame, u0, v0, w0, u0, v0, w1);
      seg(this.frame, u1, v0, w0, u1, v0, w1);
      seg(this.frame, u1, v1, w0, u1, v1, w1);
      seg(this.frame, u0, v1, w0, u0, v1, w1);
    }
    this.frame.done();
    // 格線畫在離下筆時的鏡頭最遠的那一面（像筆跡後面的一面牆）
    this.cells.reset();
    for (let i = 1; i < box.cols; i++)
      seg(this.cells, u0 + i * cell, v0, w0, u0 + i * cell, v1, w0);
    for (let j = 1; j < box.rows; j++)
      seg(this.cells, u0, v0 + j * cell, w0, u1, v0 + j * cell, w0);
    this.cells.done();
    this.group.visible = true;
  }
}

/** 世界的 x、y、z 三個方向的顏色（朱、綠、藍） */
const AXIS_COLORS = ['#c0492f', '#4f8a3c', '#2f62b0'] as const;
const AXIS_NAMES = ['x', 'y', 'z'] as const;
const AXIS_DIRS: readonly V3[] = [
  { x: 1, y: 0, z: 0 },
  { x: 0, y: 1, z: 0 },
  { x: 0, y: 0, z: 1 },
];

/** 兩位小數；負號佔一格，數字才不會左右跳 */
const fmt = (n: number) => {
  const s = Math.abs(n).toFixed(2);
  return (n < 0 && s !== '0.00' ? '-' : ' ') + s;
};

export class StrokeGrid {
  /** 加進場景的東西：正在畫的框、上一筆的框、角落的 xyz 三條軸 */
  readonly group = new THREE.Group();
  private readonly live = new Cage();
  private readonly prev = new Cage();
  private readonly axes: THREE.LineSegments;
  private readonly axisPos: THREE.BufferAttribute;
  private readonly top: HTMLElement;
  private readonly bottom: HTMLElement;
  private readonly letters: HTMLElement[];
  private basis: GridBasis | null = null;
  private bounds: Bounds | null = null;
  private box: GridBox | null = null;
  private wantCell = 0.1;
  private dark: boolean | null = null;
  private readonly tmp = new THREE.Vector3();

  /** host：小字要掛在哪個元素底下（座標、尺寸、軸的名字） */
  constructor(host: HTMLElement) {
    this.axisPos = new THREE.BufferAttribute(new Float32Array(18), 3);
    this.axisPos.setUsage(THREE.DynamicDrawUsage);
    const colors = new Float32Array(18);
    AXIS_COLORS.forEach((hex, i) => {
      const c = new THREE.Color(hex);
      colors.set([c.r, c.g, c.b, c.r, c.g, c.b], i * 6);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', this.axisPos);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.axes = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.axes.frustumCulled = false;
    this.axes.visible = false;
    this.group.add(this.prev.group, this.live.group, this.axes);

    const tag = (text = '') => {
      const e = document.createElement('div');
      e.className = 'hud grid-tag';
      e.textContent = text;
      e.style.display = 'none';
      host.append(e);
      return e;
    };
    this.top = tag();
    this.bottom = tag();
    this.letters = AXIS_NAMES.map((name, i) => {
      const e = tag(name);
      e.style.color = AXIS_COLORS[i] ?? '';
      return e;
    });
  }

  /**
   * 下筆：記住這一刻正對鏡頭、穿過 target 的面。
   * cell 是想要的格子大小（世界單位）；筆畫太大時會自己放大。
   */
  begin(camera: THREE.Camera, target: THREE.Vector3, cell: number) {
    camera.updateMatrixWorld();
    const axis = (i: number): V3 => {
      const v = this.tmp.setFromMatrixColumn(camera.matrixWorld, i).normalize();
      return { x: v.x, y: v.y, z: v.z };
    };
    this.basis = {
      origin: { x: target.x, y: target.y, z: target.z },
      right: axis(0),
      up: axis(1),
      normal: axis(2),
    };
    this.bounds = null;
    this.box = null;
    this.wantCell = cell;
  }

  /** 筆尖走到 p：框跟著長大，字跟著更新。note 是底下那行字的開頭（種類、點數） */
  track(p: V3, note: string) {
    const basis = this.basis;
    if (!basis) return;
    const { u, v, w } = toLocal(p, basis);
    const b = this.bounds;
    this.bounds = b
      ? {
          u0: Math.min(b.u0, u),
          u1: Math.max(b.u1, u),
          v0: Math.min(b.v0, v),
          v1: Math.max(b.v1, v),
          w0: Math.min(b.w0, w),
          w1: Math.max(b.w1, w),
        }
      : { u0: u, u1: u, v0: v, v1: v, w0: w, w1: w };
    const raw = this.bounds;
    const box = snapBox(raw, this.wantCell);
    this.box = box;
    this.live.draw(basis, box);

    // 框的左下角（後面那一面）放世界的 x、y、z 三條軸，各長一格
    const corner = toWorld(box.u0, box.v0, box.w0, basis, this.tmp);
    AXIS_DIRS.forEach((d, i) => {
      this.axisPos.setXYZ(i * 2, corner.x, corner.y, corner.z);
      this.axisPos.setXYZ(
        i * 2 + 1,
        corner.x + d.x * box.cell,
        corner.y + d.y * box.cell,
        corner.z + d.z * box.cell,
      );
    });
    this.axisPos.needsUpdate = true;
    this.axes.visible = true;

    this.top.textContent = `x${fmt(p.x)}  y${fmt(p.y)}  z${fmt(p.z)}`;
    const size = [raw.u1 - raw.u0, raw.v1 - raw.v0, raw.w1 - raw.w0].map((n) => n.toFixed(2));
    this.bottom.textContent = `${note} · 格 ${box.cell.toFixed(2)} · ${size.join(' × ')}`;
  }

  /** 這一筆畫完：框變淡留著（取代上一筆的），字和軸收掉 */
  commit() {
    if (this.basis && this.box) this.prev.draw(this.basis, this.box);
    this.endLive();
  }

  /** 全部拿掉（復原、清空） */
  clear() {
    this.prev.group.visible = false;
    this.endLive();
  }

  private endLive() {
    this.basis = null;
    this.bounds = null;
    this.box = null;
    this.live.group.visible = false;
    this.axes.visible = false;
  }

  /**
   * 每一格、畫面算出來之前叫一次：開關、跟著介面的深淺換顏色、把小字擺到框的旁邊。
   * width、height 是視窗的 CSS 像素。
   */
  frame(
    camera: THREE.Camera,
    width: number,
    height: number,
    opts: { show: boolean; dark: boolean },
  ) {
    this.group.visible = opts.show;
    if (opts.dark !== this.dark) {
      this.dark = opts.dark;
      this.live.look(opts.dark ? '#b9c4ff' : '#1b2a8a', 0.8, 0.3);
      this.prev.look(opts.dark ? '#fcfaf2' : '#3b352b', 0.35, 0.14);
    }
    const tags = [this.top, this.bottom, ...this.letters];
    const { basis, box } = this;
    const hide = () => {
      for (const t of tags) t.style.display = 'none';
    };
    if (!opts.show || !basis || !box) return hide();

    camera.updateMatrixWorld();
    /** 世界座標 → 螢幕像素；在鏡頭後面就回傳 null */
    const project = (p: THREE.Vector3) => {
      p.project(camera);
      if (p.z > 1 || p.z < -1) return null;
      return { x: (p.x * 0.5 + 0.5) * width, y: (-p.y * 0.5 + 0.5) * height };
    };
    let minX = Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const w of isDeep(box) ? [box.w0, box.w1] : [box.w0]) {
      for (const u of [box.u0, box.u1]) {
        for (const v of [box.v0, box.v1]) {
          const s = project(toWorld(u, v, w, basis, this.tmp));
          if (!s) return hide();
          minX = Math.min(minX, s.x);
          minY = Math.min(minY, s.y);
          maxY = Math.max(maxY, s.y);
        }
      }
    }
    const place = (el: HTMLElement, x: number, y: number) => {
      el.style.display = '';
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    };
    const x = Math.min(Math.max(8, minX), Math.max(8, width - 260));
    place(this.top, x, Math.max(8, minY - 16));
    // 往下多讓一點：z 軸朝鏡頭時，它的名字會落在框的左下角外面
    place(this.bottom, x, Math.min(height - 18, maxY + 14));

    // 軸的名字放在每條軸的尖端外面一點
    this.letters.forEach((el, i) => {
      const tip = this.tmp.fromBufferAttribute(this.axisPos, i * 2 + 1);
      const from = new THREE.Vector3().fromBufferAttribute(this.axisPos, i * 2);
      tip.addScaledVector(tip.clone().sub(from), 0.25);
      const s = project(tip);
      if (!s) {
        el.style.display = 'none';
        return;
      }
      place(el, s.x - 3, s.y - 5);
    });
  }
}
