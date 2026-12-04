import type { PenParams } from '../../src/brushes/pen';
import type { BrushPalette } from '../../src/color/nippon';
import type { ArcParams } from '../../src/growth/arc';
import type { Growth3DParams } from '../../src/growth/branching3d';
import {
  type ClapSettings,
  clapSettingsUI,
  type HandSettings,
  handSettingsUI,
  type PushSettings,
  pushSettingsUI,
} from '../../src/input/handControls';
import { formatElapsed } from '../../src/render/videoCapture';
import { applyMood, type BotanicaParams, type Mood } from '../../src/sound/botanica/params';
import type { RitualParams, Toggle } from '../../src/sound/ritual/params';
import type { Layer, PatternId } from '../../src/sound/ritual/patterns';
import type { TreeTimbre } from '../../src/sound/ritual/types';
import { KEY_NAMES, type KeyName } from '../../src/sound/theory/keys';
import {
  FULLSCREEN_LABEL,
  FULLSCREEN_TITLE,
  installFullscreen,
  toggleFullscreen,
} from '../../src/ui/fullscreen';
import {
  button,
  fold,
  Panel,
  region,
  section,
  segmented,
  slider,
  type Thumb,
  tabs,
  thumbs,
  toggle,
} from '../../src/ui/panels';
import type { AtmosphereParams } from './atmosphere';
import type { Follow, FxParams } from './effects';
import type { FollowCamParams } from './followCam';
import type { FallStyle, LeafStyle, StemStyle } from './plantView';
import { RECORD_TITLE } from './recordUi';
import type { SoundLevels, SoundSource } from './soundProbe';

/** 面板綁的整份設定。打開頁面時的預設值都在 defaults.ts（用面板上的中文名稱搜得到） */
export type State = {
  growth: Growth3DParams;
  grow: { enabled: boolean };
  /** kind 是 SPECIES 的索引 */
  species: {
    kind: number;
    useSwatch: boolean;
    density: number;
    height: number;
  };
  leaf: LeafStyle;
  stem: StemStyle;
  /**
   * 枯：停手 graceSec 秒且熱度低於 heatThreshold 才開始走，fullSec 秒掉光；manual > 0 時取大（除錯用）。
   * 一拍枯園（拍手、K）：每株錯開 0..clapStaggerSec 秒起步，各花 clapSec 秒枯完。
   */
  wither: {
    auto: boolean;
    manual: number;
    graceSec: number;
    heatThreshold: number;
    fullSec: number;
    clapStaggerSec: number;
    clapSec: number;
  };
  /** 落下的感覺 */
  fall: FallStyle;
  /** 起伏（草稿）：熱度決定每一筆長多少、停手冷了就枯 */
  arc: ArcParams;
  /** grid = 畫的時候顯示包住這一筆的網格與座標，見 strokeGrid.ts */
  view: {
    autoRotate: boolean;
    rotateSpeed: number;
    fog: number;
    shadow: number;
    grid: boolean;
  };
  /** 錄影：畫布長邊上限（0 = 原樣）、影像位元率 Mbps */
  record: { maxLong: number; mbps: number };
  /** 重播時鏡頭跟筆尖：怎麼重播的設定，不存進演出檔（跟 record 一樣不在 groupsOf） */
  followCam: FollowCamParams;
  sound: {
    enabled: boolean;
    volume: number;
    /** basic = 第一版三角波；botanica = 四層取樣（明＝Botanica、暗＝ritual，見 soundMode.ts） */
    engine: 'basic' | 'botanica';
    botanica: BotanicaParams;
    /** 「暗」的 ritual 引擎；layers.l3 執行時跟著 arc.threshold（翻面門檻） */
    ritual: RitualParams;
  };
  /** 「紙」背景的空間感（天、遠山、浮塵），見 atmosphere.ts */
  space: AtmosphereParams;
  /** solid = 選「純色」時的顏色（#rrggbb） */
  bg: { choice: string; solid: string };
  /** 手勢設定（見 src/input/handControls.ts） */
  hand: HandSettings;
  /** 右手捏著推拉＝鏡頭前後：認不認、靈敏度、方向（見 src/input/grabPush.ts） */
  push: PushSettings;
  /** 拍手＝一拍枯園：認不認、靈敏度（見 src/input/clap.ts） */
  clap: ClapSettings;
  /** 畫面處理（試玩版），見 effects.ts */
  fx: FxParams;
  /** 畫面聽聲音的靈敏度（1 = 原樣），見 soundProbe.ts */
  listen: { gain: number };
};

/** 背景選項：一整片自己挑的顏色（沒有天、遠山、草） */
export const BG_SOLID = '純色';

export const SPECIES = [
  { name: '押花樹', note: '分枝 + 真實葉片照片' },
  { name: '草', note: '一叢細長草葉，隨風晃' },
  { name: '曼珠沙華', note: '無葉直莖，頂端一圈紅花，花瓣後捲、花絲上翹' },
  { name: '紫羅蘭', note: '下半部披針葉，上半部花穗由下往上開' },
  {
    name: '丁香',
    note: '木質直枝、對生心形葉，頂端一串圓錐花序的小花由下往上開',
  },
];

const TABS = ['此種', '鏡', '景', '效', '聲', '筆尖', '手'] as const;
type Tab = (typeof TABS)[number];

export type Actions = {
  onChange(): void;
  undo(): void;
  save(): void;
  clear(): void;
  /** 一拍枯園：在場的每一株幾秒內枯完（跟拍手同一件事） */
  witherAll(): void;
  resetView(): void;
  selectBackground(choice: string): void;
  backgroundThumbs(): Thumb[];
  openFile(file: File): void;
  palette(): BrushPalette;
  /** 目前選的色票；-1 = 自動 */
  colorIndex(): number;
  setColor(i: number): void;
  /** 手勢追蹤開著沒 */
  hand(): boolean;
  toggleHand(): void;
  /** 開始／停止錄影；null＝這個瀏覽器不能錄，不放按鈕 */
  record: (() => void) | null;
  /** 重播選單：重播、重播並錄成 mp4、存成檔案、打開檔案（選好的 .json）、停止重播；null＝不放按鈕 */
  replayMenu: {
    replay(): void;
    replayMp4(): void;
    save(): void;
    open(file: File): void;
    stop(): void;
  } | null;
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/**
 * 介面分兩層：
 * - 前台：底部一條橫列（種｜色票｜景）＋ 左上角（調、復原、存圖、清空）。一直在。
 * - 後台：一張「調」卡片，分頁切換，內容跟著目前的種變；平常藏著，按 ` 或「調」打開。
 */
export function createUI(s: State, pen: PenParams, actions: Actions) {
  const changed = () => actions.onChange();
  let tab: Tab = '此種';

  // ---------- 後台：調 ----------
  const panel = new Panel({
    id: 's4-settings',
    title: '調',
    sub: '` 開關',
    right: 16,
    y: 16,
    open: false,
  });
  tabs(
    panel,
    TABS,
    () => tab,
    (t) => {
      tab = t;
      render();
    },
  );
  const content = region(panel);

  /** 「效」分頁上那幾條即時的聲音量表（換分頁就沒了） */
  let meter: { key: SoundSource; fill: HTMLElement }[] = [];

  function render() {
    meter = [];
    content((parent) => {
      if (tab === '此種') renderSpecies(parent);
      else if (tab === '鏡') {
        toggle(panel, '沒在動時自己轉（R）', s.view, 'autoRotate', changed, parent);
        slider(panel, '自轉速度', s.view, 'rotateSpeed', 0.1, 4, 0.05, changed, parent);
        slider(panel, '霧', s.view, 'fog', 0, 0.4, 0.005, changed, parent);
        slider(panel, '影子', s.view, 'shadow', 0, 0.6, 0.01, changed, parent);
        toggle(panel, '畫的時候顯示網格與座標（X）', s.view, 'grid', changed, parent);
        button(panel, '鏡頭回正', () => actions.resetView(), parent);
        section(panel, '重播時鏡頭跟筆尖（重播中調，下一格就變）', parent);
        const fc = s.followCam;
        toggle(panel, '重播時鏡頭跟筆尖', fc, 'enabled', changed, parent);
        slider(panel, '推近多少', fc, 'push', 0, 0.8, 0.01, changed, parent);
        slider(panel, '推近要多久（秒）', fc, 'inSec', 0.1, 3, 0.05, changed, parent);
        slider(panel, '退回要多久（秒）', fc, 'outSec', 0.1, 4, 0.05, changed, parent);
        slider(panel, '放開後等多久（秒）', fc, 'holdSec', 0, 5, 0.1, changed, parent);
        slider(
          panel,
          '跟多少（0 停在下筆點、1 跟著筆尖）',
          fc,
          'follow',
          0,
          1,
          0.01,
          changed,
          parent,
        );
        slider(panel, '筆尖平滑（秒）', fc, 'smoothSec', 0, 2, 0.05, changed, parent);
        if (actions.record) {
          section(panel, '錄 mp4（V）：錄的途中改，下一次錄才生效', parent);
          section(panel, '長邊上限', parent);
          segmented(
            panel,
            [
              { label: '1920', value: 1920 },
              { label: '原樣', value: 0 },
            ],
            () => s.record.maxLong,
            (v) => {
              s.record.maxLong = v;
            },
            parent,
          );
          section(panel, '位元率 Mbps', parent);
          segmented(
            panel,
            [8, 12, 20].map((v) => ({ label: String(v), value: v })),
            () => s.record.mbps,
            (v) => {
              s.record.mbps = v;
            },
            parent,
          );
        }
      } else if (tab === '景') {
        thumbs(
          panel,
          () => actions.backgroundThumbs(),
          (label) => s.bg.choice === label,
          (label) => actions.selectBackground(label),
          parent,
        );
        button(panel, '＋ 選自己的圖片或影片（也可以拖進畫面）', pickFile, parent);
        if (s.bg.choice === BG_SOLID) {
          const row = el('div');
          row.style.cssText = 'display:flex;align-items:center;gap:8px';
          const input = el('input');
          input.type = 'color';
          input.value = s.bg.solid;
          input.style.cssText =
            'flex:1;height:28px;padding:0;border:0;background:none;cursor:pointer';
          // 拖的時候畫面和底部的鈕即時跟；放開才重畫這一頁（不然選色器會被重畫掉）
          input.addEventListener('input', () => {
            s.bg.solid = input.value;
            changed();
            renderBar();
          });
          input.addEventListener('change', () => render());
          row.append(el('span', 'ui-sub', '純色的顏色'), input);
          parent.append(row);
        }
        // 以下只管「紙」：紙不是一個色塊，是一個有遠近的地方
        slider(panel, '天光（紙）', s.space, 'sky', 0, 1.5, 0.01, changed, parent);
        slider(panel, '遠山（紙）', s.space, 'hills', 0, 1, 0.01, changed, parent);
        slider(panel, '浮塵（紙）', s.space, 'motes', 0, 1.5, 0.01, changed, parent);
        slider(panel, '地上的草（紙）', s.space, 'grass', 0, 1, 0.01, changed, parent);
      } else if (tab === '效') {
        renderFx(parent);
      } else if (tab === '聲') {
        renderSound(parent);
      } else if (tab === '手') {
        handSettingsUI(panel, s.hand, changed, parent);
        section(panel, '右手捏著往螢幕推＝畫面往前、往回拉＝往後（預設關）', parent);
        pushSettingsUI(panel, s.push, changed, parent);
        section(panel, '拍手＝一拍枯園（不能復原；寧可多拍一次也不要誤觸）', parent);
        clapSettingsUI(panel, s.clap, changed, parent);
      } else {
        slider(panel, '粗細', pen, 'size', 2, 60, 0.5, changed, parent);
        const adv = fold('進階', parent);
        slider(panel, '彈力', pen, 'spring', 0.05, 1, 0.01, changed, adv);
        slider(panel, '阻尼', pen, 'damping', 0.05, 0.95, 0.01, changed, adv);
        slider(panel, '快則細', pen, 'thinning', 0, 1, 0.01, changed, adv);
      }
    });
    panel.refresh();
  }

  /** 「效」分頁：畫面處理（試玩版）。每個效果一個開關，可以疊著開 */
  function renderFx(parent: HTMLElement) {
    const fx = s.fx;
    button(
      panel,
      '全部關掉',
      () => {
        for (const v of Object.values(fx)) v.enabled = false;
        changed();
        panel.refresh();
      },
      parent,
    );
    // 畫面聽到的聲音：五條量表＋靈敏度。各效果底下的「跟聲音」跟的就是這五條。
    // 前四條是「現在多響」，「衝」是突然變大的那一下（鼓點、切碎）
    section(panel, '畫面聽到的聲音（只聽 Botanica 與「暗」；音量拉小這裡也變小）', parent);
    const bars = el('div');
    bars.style.cssText =
      'display:grid;grid-template-columns:auto 1fr;gap:4px 8px;align-items:center';
    for (const [key, label] of [
      ['level', '音量'],
      ['low', '低'],
      ['mid', '中'],
      ['high', '高'],
      ['hit', '衝'],
    ] as const) {
      const track = el('div');
      track.style.cssText =
        'height:4px;border-radius:2px;background:var(--ui-line);overflow:hidden';
      const fill = el('div');
      fill.style.cssText = 'height:100%;width:0;background:var(--ui-fg)';
      track.append(fill);
      bars.append(el('span', 'ui-sub', label), track);
      meter.push({ key, fill });
    }
    parent.append(bars);
    slider(panel, '靈敏度', s.listen, 'gain', 0.2, 4, 0.05, changed, parent);

    /** 每個效果底下那一摺：聽哪一段、跟多少 */
    const follow = (f: Follow, amtLabel = '跟多少（滿＝沒聲音就沒效果）') => {
      const inner = fold('跟聲音', parent, f.src !== 'off');
      segmented<Follow['src']>(
        panel,
        [
          { label: '不跟', value: 'off' },
          { label: '音量', value: 'level' },
          { label: '低', value: 'low' },
          { label: '中', value: 'mid' },
          { label: '高', value: 'high' },
          { label: '衝', value: 'hit' },
        ],
        () => f.src,
        (v) => {
          f.src = v;
          changed();
        },
        inner,
      );
      slider(panel, amtLabel, f, 'amt', 0, 1, 0.01, changed, inner);
    };

    section(
      panel,
      '形體置換：植物本身照 noise 變形，背景不動。漂＝整株被推歪，鼓＝往外脹；粗細小＝慢慢彎、大＝碎',
      parent,
    );
    toggle(panel, '開', fx.deform, 'enabled', changed, parent);
    slider(panel, '漂', fx.deform, 'drift', 0, 0.6, 0.005, changed, parent);
    slider(panel, '鼓', fx.deform, 'swell', 0, 0.15, 0.001, changed, parent);
    slider(panel, '粗細', fx.deform, 'scale', 0.3, 12, 0.05, changed, parent);
    slider(panel, '流動速度', fx.deform, 'speed', 0, 3, 0.01, changed, parent);
    follow(fx.deform.follow);
    section(panel, '畫面置換：整張畫面照 noise 推歪，背景一起。粗細小＝大片、大＝碎', parent);
    toggle(panel, '開', fx.warp, 'enabled', changed, parent);
    slider(panel, '推多遠', fx.warp, 'amount', 0, 0.15, 0.001, changed, parent);
    slider(panel, '粗細', fx.warp, 'scale', 0.5, 20, 0.1, changed, parent);
    slider(panel, '流動速度', fx.warp, 'speed', 0, 3, 0.01, changed, parent);
    follow(fx.warp.follow);
    section(panel, 'Glitch：橫向撕裂＋色偏', parent);
    toggle(panel, '開', fx.glitch, 'enabled', changed, parent);
    toggle(panel, '一直抖（關＝每 2–4 秒抖一下）', fx.glitch, 'wild', changed, parent);
    slider(panel, '雪花（原版 200）', fx.glitch, 'snow', 0, 200, 1, changed, parent);
    follow(fx.glitch.follow, '多容易抖（跟了就不再自己抖）');
    section(panel, '色散', parent);
    toggle(panel, '開', fx.rgb, 'enabled', changed, parent);
    slider(panel, '錯開多少', fx.rgb, 'amount', 0, 0.03, 0.0005, changed, parent);
    slider(panel, '方向（度）', fx.rgb, 'angle', 0, 360, 1, changed, parent);
    follow(fx.rgb.follow);
    section(panel, '顆粒', parent);
    toggle(panel, '開', fx.grain, 'enabled', changed, parent);
    slider(panel, '強度', fx.grain, 'intensity', 0, 1.5, 0.01, changed, parent);
    toggle(panel, '變黑白', fx.grain, 'gray', changed, parent);
    follow(fx.grain.follow);
    section(panel, '掃描線', parent);
    toggle(panel, '開', fx.scan, 'enabled', changed, parent);
    slider(panel, '深淺', fx.scan, 'strength', 0, 1, 0.01, changed, parent);
    slider(panel, '線距（像素）', fx.scan, 'spacing', 2, 12, 0.5, changed, parent);
    follow(fx.scan.follow);
    section(panel, '網點（彩色）', parent);
    toggle(panel, '開', fx.halftone, 'enabled', changed, parent);
    slider(panel, '點大小', fx.halftone, 'radius', 1, 20, 0.5, changed, parent);
    slider(panel, '蓋多少（0 = 原圖）', fx.halftone, 'blend', 0, 1, 0.01, changed, parent);
    segmented<number>(
      panel,
      [
        { label: '圓', value: 1 },
        { label: '橢圓', value: 2 },
        { label: '線', value: 3 },
        { label: '方', value: 4 },
        { label: '菱', value: 5 },
      ],
      () => fx.halftone.shape,
      (v) => {
        fx.halftone.shape = v;
        changed();
      },
      parent,
    );
    segmented<number>(
      panel,
      [
        { label: '一般', value: 1 },
        { label: '相乘', value: 2 },
        { label: '相加', value: 3 },
        { label: '取亮', value: 4 },
        { label: '取暗', value: 5 },
      ],
      () => fx.halftone.mode,
      (v) => {
        fx.halftone.mode = v;
        changed();
      },
      parent,
    );
    toggle(panel, '變黑白', fx.halftone, 'gray', changed, parent);
    follow(fx.halftone.follow);
    section(panel, '點陣（黑白）', parent);
    toggle(panel, '開', fx.dots, 'enabled', changed, parent);
    slider(panel, '點的疏密', fx.dots, 'scale', 0.2, 3, 0.01, changed, parent);
    follow(fx.dots.follow);
    section(panel, '殘影：動過的地方拖一條尾巴', parent);
    toggle(panel, '開', fx.trail, 'enabled', changed, parent);
    slider(panel, '拖多久', fx.trail, 'damp', 0.5, 0.99, 0.005, changed, parent);
    follow(fx.trail.follow);
    section(panel, '暗角', parent);
    toggle(panel, '開', fx.vignette, 'enabled', changed, parent);
    slider(panel, '多暗', fx.vignette, 'darkness', 0, 2, 0.01, changed, parent);
    slider(panel, '範圍', fx.vignette, 'offset', 0.3, 2, 0.01, changed, parent);
    follow(fx.vignette.follow);
    section(panel, '色調', parent);
    toggle(panel, '開', fx.tone, 'enabled', changed, parent);
    slider(panel, '飽和（負＝褪色）', fx.tone, 'saturation', -1, 1, 0.01, changed, parent);
    slider(panel, 'Sepia', fx.tone, 'sepia', 0, 1, 0.01, changed, parent);
    slider(panel, '色相偏移', fx.tone, 'hue', -1, 1, 0.01, changed, parent);
    follow(fx.tone.follow);
  }

  /** 「聲」分頁：發聲、音量、原本／Botanica、明／暗；明＝Botanica 的設定，暗＝ritual 的設定 */
  function renderSound(parent: HTMLElement) {
    const snd = s.sound;
    const b = snd.botanica;
    toggle(panel, '發聲（M）', snd, 'enabled', changed, parent);
    slider(panel, '音量', snd, 'volume', 0, 1, 0.01, changed, parent);
    segmented<'basic' | 'botanica'>(
      panel,
      [
        { label: '原本', value: 'basic' },
        { label: 'Botanica', value: 'botanica' },
      ],
      () => snd.engine,
      (v) => {
        snd.engine = v;
        changed();
      },
      parent,
    );
    segmented<Mood>(
      panel,
      [
        { label: '明', value: 'light' },
        { label: '暗', value: 'dark' },
      ],
      () => b.mood,
      (v) => {
        // 換氣氛時調跟著換成該氣氛的預設；明暗的設定不一樣，整頁重畫
        applyMood(b, v);
        changed();
        render();
      },
      parent,
    );
    if (b.mood === 'dark') renderRitual(parent);
    else renderBotanica(parent);
  }

  /** 明：Botanica 的調、隨機幅度、各層 */
  function renderBotanica(parent: HTMLElement) {
    const b = s.sound.botanica;
    section(panel, '調', parent);
    const label = (k: KeyName) => k.replace('b', '♭');
    for (const row of [KEY_NAMES.slice(0, 6), KEY_NAMES.slice(6)]) {
      segmented<KeyName>(
        panel,
        row.map((k) => ({ label: label(k), value: k })),
        () => b.key,
        (v) => {
          b.key = v;
          changed();
        },
        parent,
      );
    }
    slider(panel, '隨機幅度', b, 'randomness', 0, 1, 0.01, changed, parent);
    for (const [name, key] of [
      ['底：風、水', 'bed'],
      ['和弦：放開時綻放', 'bloom'],
      ['弦樂：拉長的和弦', 'pad'],
      ['顆粒：分枝時', 'grains'],
      ['偶發：水滴、glitch', 'drips'],
      ['鋼琴：熱起來時隨手彈', 'piano'],
      ['低音：跟著和弦（暗）', 'bass'],
      ['切碎：glitch 當節奏（暗）', 'chop'],
    ] as const) {
      section(panel, name, parent);
      toggle(panel, '開', b[key], 'enabled', changed, parent);
      slider(panel, '音量', b[key], 'volume', 0, 1, 0.01, changed, parent);
    }
    slider(
      panel,
      '顆粒低通 Hz（太刺耳就往下拉）',
      b.grains,
      'lowpassHz',
      500,
      12000,
      100,
      changed,
      parent,
    );
    section(panel, '起伏（暗）：靜 → 醞釀 → 推高 → 放掉', parent);
    slider(panel, '推高最短（小節）', b.arc, 'surgeMinBars', 4, 32, 1, changed, parent);
    slider(panel, '推高最長（小節）', b.arc, 'surgeMaxBars', 4, 32, 1, changed, parent);
    slider(panel, '放掉（小節）', b.arc, 'releaseBars', 2, 16, 1, changed, parent);
    section(panel, '俳句：一株一個節奏物件（押花樹）', parent);
    toggle(panel, '開', b.trees, 'enabled', changed, parent);
    slider(panel, '同時幾株（0 = 跟熱度）', b.trees, 'maxActive', 0, 6, 1, changed, parent);
    slider(panel, '密度', b.trees, 'density', 0.2, 2, 0.05, changed, parent);
  }

  /** 暗：ritual 引擎的設定，順序照設計 §4.6；名稱照試聽頁 */
  function renderRitual(parent: HTMLElement) {
    const r = s.sound.ritual;
    /** 一個開關＋一條音量（0–1.5，跟試聽頁一樣可以推過 1） */
    const onVol = (name: string, t: Toggle) => {
      section(panel, name, parent);
      toggle(panel, '開', t, 'enabled', changed, parent);
      slider(panel, '音量', t, 'volume', 0, 1.5, 0.01, changed, parent);
    };
    section(panel, '演出：序 → 起 → 推 → 滿 → 破，停手就收（關＝層跟熱度、型不變）', parent);
    toggle(panel, '開', r.show, 'enabled', changed, parent);
    slider(panel, '起伏幅度（音量、明暗）', r.show, 'dynamics', 0, 1, 0.01, changed, parent);
    slider(panel, '停手幾秒收', r.show, 'idleSec', 2, 30, 1, changed, parent);
    toggle(panel, '快點進高潮（熱度過翻面門檻就抄近路）', r.show, 'quick', changed, parent);
    section(panel, '型（從無聲出來時抽；換型就換速度）', parent);
    segmented<'auto' | PatternId>(
      panel,
      [
        { label: '自動', value: 'auto' },
        { label: '滾', value: 'roll' },
        { label: '沉', value: 'sink' },
      ],
      () => r.pattern,
      (v) => {
        r.pattern = v;
        changed();
      },
      parent,
    );
    section(panel, '鎖層（除錯；鎖著時不走段落）', parent);
    // 面板的分段鈕只吃字串或數字：-1 代表「跟熱度」（null）
    segmented<-1 | Layer>(
      panel,
      [
        { label: '跟熱度', value: -1 },
        { label: '無聲', value: 0 },
        { label: '1', value: 1 },
        { label: '2', value: 2 },
        { label: '3', value: 3 },
      ],
      () => r.forceLayer ?? -1,
      (v) => {
        r.forceLayer = v === -1 ? null : v;
        changed();
      },
      parent,
    );
    slider(panel, '總低通 Hz', r, 'lowpassHz', 1500, 6000, 50, changed, parent);
    slider(panel, '重擊長度', r, 'hitLength', 0.5, 2, 0.01, changed, parent);
    section(panel, '層門檻（熱度）', parent);
    slider(panel, '往上到層 2', r.layers, 'l2', 0.05, 1, 0.01, changed, parent);
    parent.append(el('div', 'ui-sub', '往上到層 3：跟著「此種 › 翻面門檻」'));
    slider(panel, '往下的遲滯', r.layers, 'margin', 0, 0.3, 0.01, changed, parent);
    slider(panel, '退到無聲', r.layers, 'floor', 0, 0.3, 0.01, changed, parent);
    for (const [name, key] of [
      ['低頻身體', 'body'],
      ['超低', 'sub'],
      ['泛音', 'harm'],
      ['反拍', 'backbeat'],
      ['低鳴', 'drone'],
      ['風底', 'bed'],
    ] as const) {
      onVol(name, r[key]);
    }
    onVol('樹聲：一株一個 2 小節的動機', r.trees);
    segmented<TreeTimbre>(
      panel,
      [
        { label: '吟', value: 'yin' },
        { label: '木', value: 'wood' },
        { label: '暗鐘', value: 'bell' },
        { label: '人', value: 'human' },
      ],
      () => r.trees.timbre,
      (v) => {
        r.trees.timbre = v;
        changed();
      },
      parent,
    );
    slider(panel, '明暗 Hz', r.trees, 'toneHz', 600, 3000, 10, changed, parent);
    slider(panel, '音高範圍', r.trees, 'range', 0, 1, 0.01, changed, parent);
    slider(panel, '同時幾株（0 = 跟熱度）', r.trees, 'maxActive', 0, 6, 1, changed, parent);
    slider(panel, '密度', r.trees, 'density', 0.2, 2, 0.05, changed, parent);
    for (const [name, key] of [
      ['喉音：筆按著時', 'throat'],
      ['暗鑼：往上換到層 2、3 時', 'gong'],
      ['口簧：只在層 3', 'harp'],
      ['吸入：換層前一拍', 'inhale'],
      ['枯聲：枝斷、一株枯完', 'crack'],
      ['呼吸：層 1 以上', 'breath'],
      ['人聲點綴：層 2 以上', 'sprinkle'],
    ] as const) {
      onVol(name, r.extras[key]);
    }
  }

  function renderSpecies(parent: HTMLElement) {
    const sp = SPECIES[s.species.kind];
    parent.append(el('div', 'ui-section', `${sp?.name ?? ''}　${sp?.note ?? ''}`));
    toggle(panel, '放開後會長（G）', s.grow, 'enabled', changed, parent);
    if (s.species.kind === 0) {
      section(panel, '起伏（草稿）：畫越多越熱，越熱一筆長越多；停手冷了就枯', parent);
      toggle(panel, '長多少跟熱度', s.arc, 'enabled', changed, parent);
      slider(panel, '翻面門檻（熱度）', s.arc, 'threshold', 0.05, 1, 0.01, changed, parent);
      slider(panel, '冷時量（成）', s.arc, 'cold', 0.1, 1, 0.05, changed, parent);
      slider(panel, '翻面後量（倍）', s.arc, 'burst', 1, 4, 0.1, changed, parent);
      slider(panel, '熱度半衰期 ms', s.arc, 'halfLifeMs', 3000, 90000, 1000, changed, parent);
      section(panel, '枯：停手夠久、熱度退了才開始，掉了的不回來', parent);
      toggle(panel, '枯跟熱度', s.wither, 'auto', changed, parent);
      slider(panel, '停手幾秒開始枯', s.wither, 'graceSec', 5, 90, 1, changed, parent);
      slider(panel, '熱度門檻', s.wither, 'heatThreshold', 0, 1, 0.01, changed, parent);
      slider(panel, '全枯幾秒', s.wither, 'fullSec', 10, 150, 5, changed, parent);
      slider(panel, '落葉速度', s.fall, 'leafFall', 0.1, 1.5, 0.01, changed, parent);
      slider(panel, '斷枝翻滾', s.fall, 'tumble', 0, 3, 0.05, changed, parent);
      slider(panel, '枯（手動，除錯）', s.wither, 'manual', 0, 1, 0.005, changed, parent);
      section(panel, '一拍枯園（拍手、K）：在場的每一株停住、幾秒內枯完', parent);
      slider(panel, '起步錯開（秒）', s.wither, 'clapStaggerSec', 0, 4, 0.1, changed, parent);
      slider(panel, '一株枯完（秒）', s.wither, 'clapSec', 1, 12, 0.5, changed, parent);
      button(panel, '現在全枯（K）', () => actions.witherAll(), parent);
      section(panel, '大小與快慢：下一筆才生效', parent);
      slider(panel, '枝長（0＝舊的長法）', s.growth, 'reach', 0, 1.2, 0.01, changed, parent);
      slider(panel, '每深一層短多少', s.growth, 'reachDecay', 0.3, 1, 0.01, changed, parent);
      slider(panel, '速度', s.growth, 'speed', 0.02, 0.5, 0.005, changed, parent);
      slider(panel, '出發錯開 ms', s.growth, 'stagger', 0, 5000, 100, changed, parent);
      section(panel, '葉與枝', parent);
      slider(panel, '葉大小', s.leaf, 'size', 0.03, 0.4, 0.005, changed, parent);
      slider(panel, '葉往枝梢變小', s.growth, 'leafTaper', 0, 1, 0.01, changed, parent);
      slider(panel, '每幾段一葉', s.growth, 'leafEvery', 1, 8, 1, changed, parent);
      slider(panel, '往裡外長', s.growth, 'outOfPlane', 0, 1, 0.01, changed, parent);
      slider(panel, '分岔機率', s.growth, 'branchChance', 0, 1, 0.01, changed, parent);
      slider(panel, '枝粗', s.stem, 'radius', 0.002, 0.05, 0.001, changed, parent);
      const adv = fold('進階', parent);
      slider(panel, '張角', s.leaf, 'angle', 0, 90, 1, changed, adv);
      slider(panel, '捲曲', s.leaf, 'curl', 0, 1, 0.01, changed, adv);
      slider(panel, '染色', s.leaf, 'tint', 0, 1, 0.01, changed, adv);
      slider(panel, '葉種 0=全', s.leaf, 'sets', 0, 4, 1, changed, adv);
      slider(panel, '分岔夾角', s.growth, 'spread', 0.1, 2, 0.01, changed, adv);
      slider(panel, '彎曲', s.growth, 'noise', 0, 2, 0.01, changed, adv);
      slider(panel, '向上', s.growth, 'tropism', 0, 1.5, 0.01, changed, adv);
      slider(panel, '最深層數', s.growth, 'maxDepth', 1, 6, 1, changed, adv);
      slider(panel, '生命 ms', s.growth, 'life', 1000, 30000, 100, changed, adv);
      slider(panel, '起始芽數', s.growth, 'tipsPerStroke', 1, 16, 1, changed, adv);
    } else {
      toggle(panel, '用色票的顏色', s.species, 'useSwatch', changed, parent);
      slider(panel, '密度', s.species, 'density', 0.2, 3, 0.05, changed, parent);
      slider(panel, '高度', s.species, 'height', 0.3, 2.5, 0.05, changed, parent);
    }
  }

  // ---------- 前台：左上角 ----------
  const top = el('div', 'ui-top');
  const gear = el('button', 'ui-dock-btn', '調');
  gear.title = '調整（`）';
  gear.onclick = () => toggleSettings();
  top.append(gear);
  const handBtn = el('button', 'ui-dock-btn', '手');
  handBtn.classList.add('perform-keep');
  handBtn.title =
    'T　用手畫（要開攝影機）：左手捏住拇指和食指＝下筆、鬆開＝收筆；右手捏住拖＝轉畫面（「手」分頁打開「認推拉」後，捏著往螢幕推＝往前、往回拉＝往後）；' +
    '右手比 1–4 半秒＝換植物、比六（拇指小指）＝丁香；兩手拍一下＝整園枯（不能復原）';
  handBtn.onclick = () => actions.toggleHand();
  top.append(handBtn);
  const record = actions.record;
  const recordBtn = record ? el('button', 'ui-dock-btn ui-action', '錄 mp4') : null;
  if (recordBtn && record) {
    recordBtn.classList.add('perform-keep');
    recordBtn.title = RECORD_TITLE;
    recordBtn.onclick = () => record();
  }
  // 重播：錄影後面的一顆，點開小選單（樣式跟底部橫列的 ui-pop 同一種）
  const menu = actions.replayMenu;
  let replaying = false;
  const replayBtn = menu ? el('button', 'ui-dock-btn ui-action', '重播') : null;
  // 樣式在 index.html（.ui-replay-pop、.ui-replay-list）：表演模式（介面收起來）也看得到、按得到
  const replayPop = el('div', 'ui-pop ui-replay-pop');
  replayPop.hidden = true;
  // 直排的版面放在裡面那一層：.ui-pop 本身不能有 display，不然蓋過 [hidden]、關不掉
  const replayList = el('div', 'ui-replay-list');
  replayPop.append(replayList);
  if (replayBtn && menu) {
    // 打開檔案：只收演出檔（.json）
    const perfInput = el('input');
    perfInput.type = 'file';
    perfInput.accept = '.json,application/json';
    perfInput.style.display = 'none';
    document.body.append(perfInput);
    perfInput.addEventListener('change', () => {
      const file = perfInput.files?.[0];
      if (file) menu.open(file);
      perfInput.value = '';
    });
    for (const [label, title, fn] of [
      ['重播', '從頭播這一場：畫面先清空，這一場的記錄不動；重播中不能畫、不能轉鏡頭', menu.replay],
      [
        '重播並錄成 mp4',
        '重播時一起錄成 mp4，播完自動存檔；中途停止重播也一起停錄。' +
          '分頁切到背景時畫面會凍住；電腦跟不上時影片會掉格；' +
          '錄的途中改視窗大小會先存檔，但重播照常播完',
        menu.replayMp4,
      ],
      ['存成檔案', '把這一場存成 .json 檔，之後可以打開來重播', menu.save],
      [
        '打開檔案',
        '打開存過的演出檔並重播；也可以把 .json 拖進畫面；自己拖進來的背景不在檔案裡',
        () => perfInput.click(),
      ],
    ] as const) {
      const b = el('button', 'ui-dock-btn ui-action', label);
      b.title = title;
      b.onclick = () => {
        replayPop.hidden = true;
        fn();
      };
      replayList.append(b);
    }
    // 重播只在表演模式：平常模式看不到（index.html 的 .ui-replay-btn）
    replayBtn.classList.add('perform-keep', 'ui-replay-btn');
    replayBtn.title =
      '重播這一場、存成檔案、打開別場的檔案（只在表演模式：進表演模式＝清空、從那一刻開始記錄）';
    replayBtn.onclick = () => {
      if (replaying) {
        menu.stop();
        return;
      }
      replayPop.hidden = !replayPop.hidden;
      if (!replayPop.hidden) {
        const r = replayBtn.getBoundingClientRect();
        replayPop.style.left = `${r.left}px`;
        replayPop.style.top = `${r.bottom + 8}px`;
      }
    };
    document.body.append(replayPop);
    window.addEventListener('pointerdown', (ev) => {
      const t = ev.target as Node;
      if (!replayPop.hidden && !replayPop.contains(t) && !replayBtn.contains(t))
        replayPop.hidden = true;
    });
  }
  for (const [label, key, fn] of [
    ['復原', 'Z', actions.undo],
    ['存圖', 'S', actions.save],
    ['清空', 'C　清空會開始新的一場；還沒存的這一場就沒了', actions.clear],
    ['全枯', 'K　在場的每一株幾秒內枯完（開著「手」也可以拍手）；不能復原', actions.witherAll],
  ] as const) {
    const b = el('button', 'ui-dock-btn ui-action', label);
    b.title = key;
    b.onclick = () => fn();
    // 表演模式（介面全收）裡留下存圖、錄 mp4、手、重播（樣式在 index.html）
    if (label === '存圖') b.classList.add('perform-keep');
    top.append(b);
    if (label === '存圖') {
      if (recordBtn) top.append(recordBtn);
      if (replayBtn) top.append(replayBtn);
    }
  }
  if (installFullscreen()) {
    const b = el('button', 'ui-dock-btn ui-action', FULLSCREEN_LABEL);
    b.title = FULLSCREEN_TITLE;
    b.onclick = toggleFullscreen;
    top.append(b);
  }
  document.body.append(top);

  const syncGear = () => gear.classList.toggle('on', panel.open);
  function toggleSettings() {
    panel.setOpen(!panel.open);
    if (panel.open) panel.setCollapsed(false);
    syncGear();
  }
  panel.onVisibility = syncGear;
  syncGear();

  // ---------- 前台：底部橫列 ----------
  const bar = el('div', 'ui-bar');
  document.body.append(bar);
  const pop = el('div', 'ui-pop');
  pop.hidden = true;
  document.body.append(pop);

  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*,video/*';
  fileInput.style.display = 'none';
  document.body.append(fileInput);
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) actions.openFile(file);
    fileInput.value = '';
  });
  function pickFile() {
    fileInput.click();
  }

  function thumbEl(t: Thumb, cls: string): HTMLButtonElement {
    const b = el('button', cls);
    b.title = t.label;
    if (t.kind === 'color') b.style.background = t.src;
    else if (t.kind === 'image') {
      const img = el('img');
      img.src = t.src;
      b.append(img);
    } else {
      const v = el('video');
      v.src = `${t.src}#t=1`;
      v.muted = true;
      v.preload = 'metadata';
      b.append(v);
    }
    return b;
  }

  function renderPop() {
    pop.replaceChildren();
    const grid = el('div', 'ui-thumbs');
    for (const t of actions.backgroundThumbs()) {
      const on = t.label === s.bg.choice ? ' on' : '';
      const b = thumbEl(t, `ui-thumb${t.kind === 'color' ? ' plain' : ''}${on}`);
      b.append(el('span', undefined, t.label));
      b.onclick = () => {
        actions.selectBackground(t.label);
        pop.hidden = true;
      };
      grid.append(b);
    }
    const more = el('button', 'ui-button', '＋ 自己的圖片或影片');
    more.style.marginTop = '8px';
    more.style.width = '100%';
    more.onclick = () => {
      pop.hidden = true;
      pickFile();
    };
    pop.append(grid, more);
  }

  function renderBar() {
    bar.replaceChildren();
    const species = el('div', 'ui-bar-group ui-bar-kinds');
    SPECIES.forEach((sp, i) => {
      const b = el('button', `ui-chip${s.species.kind === i ? ' on' : ''}`, sp.name);
      b.title = `${i + 1}　${sp.note}`;
      b.onclick = () => {
        s.species.kind = i;
        renderBar();
        if (tab === '此種') render();
        changed();
      };
      species.append(b);
    });
    const colors = el('div', 'ui-bar-group ui-bar-colors');
    const pal = actions.palette();
    const name = el('span', 'ui-sub', pal.name);
    name.title = 'P 換紙';
    colors.append(name);
    pal.inks.forEach((c, i) => {
      const b = el('button', `ui-swatch${actions.colorIndex() === i ? ' on' : ''}`);
      b.style.background = c.hex;
      b.title = `${c.kanji} ${c.romaji}`;
      b.onclick = () => {
        actions.setColor(i);
        renderBar();
      };
      colors.append(b);
    });
    const auto = el('button', `ui-swatch auto${actions.colorIndex() < 0 ? ' on' : ''}`, '自');
    auto.title = '自動：每一筆輪流換色（A）';
    auto.onclick = () => {
      actions.setColor(actions.colorIndex() < 0 ? 0 : -1);
      renderBar();
    };
    colors.append(auto);
    const current = actions.backgroundThumbs().find((t) => t.label === s.bg.choice);
    const bgBtn = current ? thumbEl(current, 'ui-bgbtn') : el('button', 'ui-bgbtn');
    bgBtn.title = `景：${s.bg.choice}（B）`;
    bgBtn.onclick = () => {
      if (pop.hidden) {
        renderPop();
        const r = bgBtn.getBoundingClientRect();
        pop.style.left = `${Math.min(window.innerWidth - 276, Math.max(16, r.right - 260))}px`;
        pop.style.bottom = `${window.innerHeight - r.top + 12}px`;
      }
      pop.hidden = !pop.hidden;
    };
    bar.append(species, el('span', 'ui-bar-sep'), colors, el('span', 'ui-bar-sep'), bgBtn);
  }

  window.addEventListener('pointerdown', (ev) => {
    if (pop.hidden) return;
    const t = ev.target as Node;
    if (!pop.contains(t) && !bar.contains(t)) pop.hidden = true;
  });
  window.addEventListener('resize', () => panel.clamp());

  // ---------- 打開檔案前問一聲：這一場還沒存 ----------
  /** 現在開著的那一個問句：再問一次時，舊的當「取消」收掉 */
  let asking: ((v: 'save' | 'discard' | 'cancel') => void) | null = null;
  /** labels：「不存」「取消」兩顆的字（預設是打開檔案那一次的說法） */
  function askUnsaved(
    labels: { discard: string; cancel: string } = { discard: '不存，直接打開', cancel: '取消' },
  ): Promise<'save' | 'discard' | 'cancel'> {
    asking?.('cancel');
    return new Promise((resolve) => {
      // 樣式在 index.html（.ui-ask）：畫面正中，藏介面（H、表演模式）時也看得到、按得到
      const box = el('div', 'ui-pop ui-ask');
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.append(el('div', 'ui-sub', '現在這一場還沒存，要先存嗎？'));
      const row = el('div', 'ui-ask-row');
      /** 問的時候：Esc＝取消；其他按鍵不交給頁面的快速鍵（不然按 C 會清空），按鈕照常能用 Tab、Enter */
      const onKey = (ev: KeyboardEvent) => {
        ev.stopImmediatePropagation();
        if (ev.key === 'Escape') {
          ev.preventDefault();
          done('cancel');
        }
      };
      const done = (v: 'save' | 'discard' | 'cancel') => {
        if (asking !== done) return;
        asking = null;
        window.removeEventListener('keydown', onKey, true);
        box.remove();
        resolve(v);
      };
      for (const [label, v] of [
        ['先存檔', 'save'],
        [labels.discard, 'discard'],
        [labels.cancel, 'cancel'],
      ] as const) {
        const b = el('button', 'ui-dock-btn ui-action', label);
        b.onclick = () => done(v);
        row.append(b);
      }
      box.append(row);
      asking = done;
      window.addEventListener('keydown', onKey, true);
      document.body.append(box);
      // 鍵盤焦點放在第一顆（先存檔）：Enter 就是存，Tab 換下一顆
      row.querySelector('button')?.focus();
    });
  }

  render();
  renderBar();

  // 正在拖滑桿的時候不整個重畫（重播中記錄的設定一變就會 refresh，重畫會把拖到一半的滑桿換掉）：
  // 只更新各控制項的值，放開後再重畫
  let dragging = false;
  let pendingRender = false;
  document.addEventListener(
    'pointerdown',
    (ev) => {
      if (ev.target instanceof HTMLInputElement && ev.target.type === 'range') dragging = true;
    },
    true,
  );
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    if (pendingRender) {
      pendingRender = false;
      render();
    }
  };
  window.addEventListener('pointerup', endDrag, true);
  window.addEventListener('pointercancel', endDrag, true);

  return {
    /** 種、色、紙、景變了：重畫前台，「此種」分頁也跟著換（正在拖滑桿時先只更新值，放開再重畫） */
    refresh() {
      handBtn.classList.toggle('on', actions.hand());
      renderBar();
      if (dragging) {
        panel.refresh();
        pendingRender = true;
        return;
      }
      render();
    },
    updateBackground() {
      renderBar();
      if (!pop.hidden) renderPop();
      if (tab === '景') render();
    },
    toggleSettings,
    /** 錄影按鈕：null＝沒在錄；否則顯示「停止」加經過時間 */
    setRecording(elapsedMs: number | null) {
      if (!recordBtn) return;
      recordBtn.textContent = elapsedMs === null ? '錄 mp4' : `停止 ${formatElapsed(elapsedMs)}`;
      recordBtn.classList.toggle('on', elapsedMs !== null);
    },
    /** 重播中：按鈕變「停止重播」，點它就停；否則是「重播」，點開選單 */
    setReplaying(on: boolean) {
      replaying = on;
      if (!replayBtn) return;
      replayBtn.textContent = on ? '停止重播' : '重播';
      replayBtn.classList.toggle('on', on);
      if (on) replayPop.hidden = true;
    },
    /** 頁面內的小對話框（先存檔／不存，直接打開／取消）：按了就關、resolve 那一個 */
    askUnsaved,
    /** 每一格：更新「效」分頁上的聲音量表（不在那一頁時沒事做） */
    levels(l: SoundLevels) {
      for (const m of meter) m.fill.style.width = `${(l[m.key] * 100).toFixed(0)}%`;
    },
  };
}
