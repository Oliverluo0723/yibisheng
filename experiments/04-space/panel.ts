import type { PenParams } from '../../src/brushes/pen';
import type { BrushPalette } from '../../src/color/nippon';
import type { ArcParams } from '../../src/growth/arc';
import type { Growth3DParams } from '../../src/growth/branching3d';
import { type HandSettings, handSettingsUI } from '../../src/input/handControls';
import { applyMood, type BotanicaParams, type Mood } from '../../src/sound/botanica/params';
import { KEY_NAMES, type KeyName } from '../../src/sound/theory/keys';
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
import type { FallStyle, LeafStyle, StemStyle } from './plantView';

export type State = {
  growth: Growth3DParams;
  grow: { enabled: boolean };
  /** kind 是 SPECIES 的索引 */
  species: { kind: number; useSwatch: boolean; density: number; height: number };
  leaf: LeafStyle;
  stem: StemStyle;
  /** 枯：停手 graceSec 秒且熱度低於 heatThreshold 才開始走，fullSec 秒掉光；manual > 0 時取大（除錯用） */
  wither: {
    auto: boolean;
    manual: number;
    graceSec: number;
    heatThreshold: number;
    fullSec: number;
  };
  /** 落下的感覺 */
  fall: FallStyle;
  /** 起伏（草稿）：熱度決定每一筆長多少、停手冷了就枯 */
  arc: ArcParams;
  view: { autoRotate: boolean; rotateSpeed: number; fog: number; shadow: number };
  sound: {
    enabled: boolean;
    volume: number;
    /** basic = 第一版三角波；botanica = 四層取樣 */
    engine: 'basic' | 'botanica';
    botanica: BotanicaParams;
  };
  /** 「紙」背景的空間感（天、遠山、浮塵），見 atmosphere.ts */
  space: AtmosphereParams;
  bg: { choice: string };
  /** 手勢設定（見 src/input/handControls.ts） */
  hand: HandSettings;
};

export const SPECIES = [
  { name: '押花樹', note: '分枝 + 真實葉片照片' },
  { name: '草', note: '一叢細長草葉，隨風晃' },
  { name: '曼珠沙華', note: '無葉直莖，頂端一圈紅花，花瓣後捲、花絲上翹' },
  { name: '紫羅蘭', note: '下半部披針葉，上半部花穗由下往上開' },
  { name: '丁香', note: '木質直枝、對生心形葉，頂端一串圓錐花序的小花由下往上開' },
];

const TABS = ['此種', '鏡', '景', '聲', '筆尖', '手'] as const;
type Tab = (typeof TABS)[number];

export type Actions = {
  onChange(): void;
  undo(): void;
  save(): void;
  clear(): void;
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

  function render() {
    content((parent) => {
      if (tab === '此種') renderSpecies(parent);
      else if (tab === '鏡') {
        toggle(panel, '沒在動時自己轉（R）', s.view, 'autoRotate', changed, parent);
        slider(panel, '自轉速度', s.view, 'rotateSpeed', 0.1, 4, 0.05, changed, parent);
        slider(panel, '霧', s.view, 'fog', 0, 0.4, 0.005, changed, parent);
        slider(panel, '影子', s.view, 'shadow', 0, 0.6, 0.01, changed, parent);
        button(panel, '鏡頭回正', () => actions.resetView(), parent);
      } else if (tab === '景') {
        thumbs(
          panel,
          () => actions.backgroundThumbs(),
          (label) => s.bg.choice === label,
          (label) => actions.selectBackground(label),
          parent,
        );
        button(panel, '＋ 選自己的圖片或影片（也可以拖進畫面）', pickFile, parent);
        // 以下只管「紙」：紙不是一個色塊，是一個有遠近的地方
        slider(panel, '天光（紙）', s.space, 'sky', 0, 1.5, 0.01, changed, parent);
        slider(panel, '遠山（紙）', s.space, 'hills', 0, 1, 0.01, changed, parent);
        slider(panel, '浮塵（紙）', s.space, 'motes', 0, 1.5, 0.01, changed, parent);
        slider(panel, '地上的草（紙）', s.space, 'grass', 0, 1, 0.01, changed, parent);
      } else if (tab === '聲') {
        renderSound(parent);
      } else if (tab === '手') {
        handSettingsUI(panel, s.hand, changed, parent);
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

  /** 「此種」分頁：只放目前這種植物用得到的設定 */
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
        // 換氣氛時調與鼓的開關跟著換成該氣氛的預設
        applyMood(b, v);
        changed();
      },
      parent,
    );
    section(panel, '調（暗：選的是小調主音）', parent);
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
      ['鼓：畫得越熱鬧越近', 'drums'],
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
      slider(panel, '全枯幾秒', s.wither, 'fullSec', 20, 300, 5, changed, parent);
      slider(panel, '落葉速度', s.fall, 'leafFall', 0.1, 1.5, 0.01, changed, parent);
      slider(panel, '斷枝翻滾', s.fall, 'tumble', 0, 3, 0.05, changed, parent);
      slider(panel, '枯（手動，除錯）', s.wither, 'manual', 0, 1, 0.005, changed, parent);
      section(panel, '葉與枝', parent);
      slider(panel, '葉大小', s.leaf, 'size', 0.03, 0.4, 0.005, changed, parent);
      slider(panel, '每幾段一葉', s.growth, 'leafEvery', 1, 8, 1, changed, parent);
      slider(panel, '往裡外長', s.growth, 'outOfPlane', 0, 1, 0.01, changed, parent);
      slider(panel, '分岔機率', s.growth, 'branchChance', 0, 1, 0.01, changed, parent);
      slider(panel, '枝粗', s.stem, 'radius', 0.002, 0.05, 0.001, changed, parent);
      const adv = fold('進階', parent);
      slider(panel, '張角', s.leaf, 'angle', 0, 90, 1, changed, adv);
      slider(panel, '捲曲', s.leaf, 'curl', 0, 1, 0.01, changed, adv);
      slider(panel, '染色', s.leaf, 'tint', 0, 1, 0.01, changed, adv);
      slider(panel, '葉種 0=全', s.leaf, 'sets', 0, 4, 1, changed, adv);
      slider(panel, '速度', s.growth, 'speed', 0.02, 0.5, 0.005, changed, adv);
      slider(panel, '分岔夾角', s.growth, 'spread', 0.1, 2, 0.01, changed, adv);
      slider(panel, '彎曲', s.growth, 'noise', 0, 2, 0.01, changed, adv);
      slider(panel, '向上', s.growth, 'tropism', 0, 1.5, 0.01, changed, adv);
      slider(panel, '最深層數', s.growth, 'maxDepth', 1, 6, 1, changed, adv);
      slider(panel, '生命 ms', s.growth, 'life', 1000, 30000, 250, changed, adv);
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
  handBtn.title =
    '用手畫：捏起拇指和食指＝下筆；張開手掌左右上下揮＝轉向；比 1–4 換植物、比六＝丁香（要開攝影機）';
  handBtn.onclick = () => actions.toggleHand();
  top.append(handBtn);
  for (const [label, key, fn] of [
    ['復原', 'Z', actions.undo],
    ['存圖', 'S', actions.save],
    ['清空', 'C', actions.clear],
  ] as const) {
    const b = el('button', 'ui-dock-btn ui-action', label);
    b.title = key;
    b.onclick = () => fn();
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

  render();
  renderBar();

  return {
    /** 種、色、紙、景變了：重畫前台，「此種」分頁也跟著換 */
    refresh() {
      handBtn.classList.toggle('on', actions.hand());
      renderBar();
      render();
    },
    updateBackground() {
      renderBar();
      if (!pop.hidden) renderPop();
      if (tab === '景') render();
    },
    toggleSettings,
  };
}
