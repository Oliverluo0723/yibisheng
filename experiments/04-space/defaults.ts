/**
 * 04 空間：面板上每一個能調的東西，打開頁面時的預設值都在這裡。
 *
 * 要改預設值：用面板上顯示的那幾個中文字搜這個檔，改那一行的數字就好。
 * 每一行後面的註解 = 面板上的名稱（滑桿範圍）。範圍要改的話，滑桿在 panel.ts（「手」分頁在
 * src/input/handControls.ts）。標「面板沒有」的是只能在這裡改的。
 *
 * 排列順序跟面板的分頁一樣：此種 → 鏡 → 景 → 效 → 聲 → 筆尖 → 手。
 *
 * 注意：這裡的數字是 04 自己的。src 裡同名的預設（defaultGrowth3DParams、defaultPenParams、
 * defaultHandSettings…）給 01–03 和測試用，改這裡不會影響它們，改它們也不會影響 04。
 */
import type { PenParams } from '../../src/brushes/pen';
import { BG_PAPER } from '../02-brushes/backgrounds';
import type { AtmosphereParams } from './atmosphere';
import type { DeformParams } from './deform';
import type { FxParams } from './effects';
import { BG_SOLID, type State } from './panel';
import type { FallStyle, LeafStyle, StemStyle } from './plantView';

// ============================== 此種 ==============================

/** 落下的感覺（押花樹「枯」那一段） */
export const defaultFallStyle = (): FallStyle => ({
  leafFall: 0.32, // 落葉速度（0.1–1.5）
  tumble: 1, // 斷枝翻滾（0–3）
});

/** 押花樹的葉（「葉與枝」那一段） */
export const defaultLeafStyle = (): LeafStyle => ({
  size: 0.1, // 葉大小（0.03–0.4）
  angle: 50, // 進階 › 張角（0–90 度）
  curl: 0.35, // 進階 › 捲曲（0–1）
  tint: 0.2, // 進階 › 染色（0–1）
  sets: 0, // 進階 › 葉種 0=全（0–4）
});

/** 押花樹的枝 */
export const defaultStemStyle = (): StemStyle => ({
  radius: 0.012, // 枝粗（0.002–0.05）
  ageThin: 0.4, // 老了變細多少（面板沒有）
});

// ============================== 景 ==============================

/** 「紙」背景的空間感 */
export const defaultAtmosphere = (): AtmosphereParams => ({
  sky: 1, // 天光（紙）（0–1.5）
  hills: 0.6, // 遠山（紙）（0–1）
  motes: 0.7, // 浮塵（紙）（0–1.5）
  grass: 0.5, // 地上的草（紙）（0–1）
});

// ============================== 效 ==============================
// 每個效果底下都有一摺「跟聲音」：src = 聽哪一段（'off' 不跟 / level 音量 / low / mid / high / hit 衝），
// amt = 跟多少（0–1）。

/** 形體置換：植物本身照 noise 變形 */
export const defaultDeform = (): DeformParams => ({
  enabled: false, // 開
  drift: 0.12, // 漂（0–0.6）
  swell: 0.012, // 鼓（0–0.15）
  scale: 1.6, // 粗細（0.3–12）
  speed: 0.4, // 流動速度（0–3）
  follow: { src: 'off', amt: 0.8 }, // 跟聲音
});

export const defaultFx = (): FxParams => ({
  deform: defaultDeform(),
  // 畫面置換
  warp: {
    enabled: false, // 開
    amount: 0.03, // 推多遠（0–0.15）
    scale: 3, // 粗細（0.5–20）
    speed: 0.5, // 流動速度（0–3）
    follow: { src: 'off', amt: 0.8 },
  },
  // Glitch
  glitch: {
    enabled: false, // 開
    wild: false, // 一直抖（關＝每 2–4 秒抖一下）
    snow: 30, // 雪花（原版 200）（0–200）
    follow: { src: 'off', amt: 0.5 }, // amt = 多容易抖
  },
  // 色散
  rgb: {
    enabled: false, // 開
    amount: 0.004, // 錯開多少（0–0.03）
    angle: 0, // 方向（度）（0–360）
    follow: { src: 'off', amt: 0.8 },
  },
  // 顆粒
  grain: {
    enabled: false, // 開
    intensity: 0.5, // 強度（0–1.5）
    gray: false, // 變黑白
    follow: { src: 'off', amt: 0.8 },
  },
  // 掃描線
  scan: {
    enabled: false, // 開
    strength: 0.25, // 深淺（0–1）
    spacing: 3, // 線距（像素）（2–12）
    follow: { src: 'off', amt: 0.8 },
  },
  // 網點（彩色）
  halftone: {
    enabled: false, // 開
    radius: 5, // 點大小（1–20）
    blend: 0.8, // 蓋多少（0 = 原圖）（0–1）
    gray: false, // 變黑白
    shape: 1, // 1 圓 / 2 橢圓 / 3 線 / 4 方 / 5 菱
    mode: 2, // 1 一般 / 2 相乘 / 3 相加 / 4 取亮 / 5 取暗
    follow: { src: 'off', amt: 0.8 },
  },
  // 點陣（黑白）
  dots: {
    enabled: false, // 開
    scale: 1, // 點的疏密（0.2–3）
    follow: { src: 'off', amt: 0.8 },
  },
  // 殘影
  trail: {
    enabled: false, // 開
    damp: 0.9, // 拖多久（0.5–0.99）
    follow: { src: 'off', amt: 0.8 },
  },
  // 暗角
  vignette: {
    enabled: false, // 開
    darkness: 1.1, // 多暗（0–2）
    offset: 1, // 範圍（0.3–2）
    follow: { src: 'off', amt: 0.8 },
  },
  // 色調
  tone: {
    enabled: false, // 開
    saturation: -0.4, // 飽和（負＝褪色）（-1–1）
    sepia: 0, // Sepia（0–1）
    hue: 0, // 色相偏移（-1–1）
    follow: { src: 'off', amt: 0.8 },
  },
});

// ============================== 全部 ==============================

/** 打開頁面時整個面板的狀態（每次呼叫都給一份新的） */
export const defaultState = (): State => ({
  // ---------- 此種 ----------
  grow: {
    enabled: true, // 放開後會長（G）
  },
  /** 押花樹以外的四種（草、曼珠沙華、紫羅蘭、丁香）共用這幾條 */
  species: {
    kind: 0, // 一開始選哪一種：0 押花樹 / 1 草 / 2 曼珠沙華 / 3 紫羅蘭 / 4 丁香
    useSwatch: false, // 用色票的顏色
    density: 1, // 密度（0.2–3）
    height: 1, // 高度（0.3–2.5）
  },
  // 起伏（草稿）：畫越多越熱，越熱一筆長越多
  arc: {
    enabled: true, // 長多少跟熱度
    threshold: 0.6, // 翻面門檻（熱度）（0.05–1）
    cold: 0.5, // 冷時量（成）（0.1–1）
    burst: 1.4, // 翻面後量（倍）（1–4）
    halfLifeMs: 20000, // 熱度半衰期 ms（3000–90000）
  },
  // 枯：停手夠久、熱度退了才開始
  wither: {
    auto: true, // 枯跟熱度
    graceSec: 7, // 停手幾秒開始枯（5–90）
    heatThreshold: 0.5, // 熱度門檻（0–1）
    fullSec: 100, // 全枯幾秒（10–150）
    manual: 0, // 枯（手動，除錯）（0–1）
    // 一拍枯園（拍手、K）
    clapStaggerSec: 1.5, // 起步錯開（秒）（0–4）
    clapSec: 3.5, // 一株枯完（秒）（1–12）
  },
  fall: defaultFallStyle(), // 落葉速度、斷枝翻滾：見上面
  leaf: defaultLeafStyle(), // 葉大小、張角…：見上面
  stem: defaultStemStyle(), // 枝粗：見上面
  // 押花樹的分枝（「葉與枝」那一段＋進階）
  growth: {
    // 大小與快慢（使用者：「押花樹太容易滿版了，長很快」「那一株本身就已經太大太快了」）
    reach: 0.28, // 枝長（0–1.2）：每支起始芽能長多遠，各帶 ±30% 隨機；0 = 改版前的長法（都長到生命結束）
    reachDecay: 0.58, // 每深一層短多少（0.3–1）：側枝是上一層的幾成長
    speed: 0.08, // 速度（0.02–0.5）
    stagger: 1500, // 出發錯開 ms（0–5000）：起始芽最晚的一支晚多久才冒出來
    leafTaper: 0.5, // 葉往枝梢變小（0–1）
    leafEvery: 2, // 每幾段一葉（1–8）
    outOfPlane: 0.7, // 往裡外長（0–1）
    branchChance: 0.24, // 分岔機率（0–1）：枝短了、分岔的機會少，所以比改版前（0.14）高
    spread: 0.8, // 進階 › 分岔夾角（0.1–2）
    noise: 0.5, // 進階 › 彎曲（0–2）
    tropism: 0.35, // 進階 › 向上（0–1.5）
    maxDepth: 3, // 進階 › 最深層數（1–6）
    life: 16000, // 進階 › 生命 ms（1000–30000）：枝長開著時只是保險的上限，芽到了自己的枝長就停
    tipsPerStroke: 5, // 進階 › 起始芽數（1–16）
    segmentLength: 0.03, // 每段長度（面板沒有）
    maxTips: 60, // 一株最多幾個芽（面板沒有）
  },

  // ---------- 鏡 ----------
  view: {
    autoRotate: false, // 沒在動時自己轉（R）
    rotateSpeed: 0.6, // 自轉速度（0.1–4）
    fog: 0.08, // 霧（0–0.4）
    shadow: 0.22, // 影子（0–0.6）
    grid: true, // 畫的時候顯示網格與座標（X）
  },
  // 錄影（V）：錄的途中改這兩項，下一次錄才生效
  record: {
    maxLong: 1920, // 錄影時畫布長邊上限（0 = 原樣）
    mbps: 12, // 影像位元率 Mbps（8／12／20）
  },
  // 重播時鏡頭跟筆尖：怎麼重播的設定，不存進演出檔；重播中調，下一格就變
  followCam: {
    enabled: true, // 重播時鏡頭跟筆尖
    push: 0.45, // 推近多少：距離縮到原本的 1 − push（0–0.8）
    inSec: 0.8, // 推近要多久（秒，0.1–3）
    outSec: 1.5, // 退回要多久（秒，0.1–4）
    holdSec: 1.2, // 放開後等多久才退（秒，0–5）
    follow: 0.6, // 跟多少：0 停在下筆點、1 跟著筆尖
    smoothSec: 0.6, // 筆尖平滑（秒，0–2）
  },

  // ---------- 景 ----------
  bg: {
    choice: BG_PAPER, // 一開始的背景（紙）
    solid: '#17171c', // 純色的顏色
  },
  space: defaultAtmosphere(), // 天光、遠山、浮塵、地上的草：見上面

  // ---------- 效 ----------
  listen: {
    gain: 1, // 靈敏度（0.2–4）
  },
  fx: defaultFx(), // 各種畫面處理：見上面

  // ---------- 聲 ----------
  sound: {
    enabled: true, // 發聲（M）
    volume: 0.8, // 音量（0–1）
    engine: 'botanica', // 'basic' 原本 / 'botanica' Botanica
    botanica: {
      // 「明」＝Botanica（下面這些設定）；「暗」＝ritual 引擎（設定在下面的 ritual）
      // 面板上按「明」「暗」時，調會被換成那個氣氛的預設（明 → C；暗 → A）
      mood: 'dark', // 'light' 明 / 'dark' 暗
      key: 'A', // 調（暗：選的是小調主音）
      randomness: 0.7, // 隨機幅度（0–1）
      // 以下每一層：enabled = 開，volume = 音量（0–1）
      bed: { enabled: true, volume: 0.25 }, // 底：風、水
      bloom: { enabled: true, volume: 0.7 }, // 和弦：放開時綻放
      pad: { enabled: true, volume: 0.8 }, // 弦樂：拉長的和弦
      grains: {
        enabled: true, // 顆粒：分枝時
        volume: 0.9,
        lowpassHz: 3000, // 顆粒低通 Hz（太刺耳就往下拉）（500–12000）
      },
      drips: { enabled: true, volume: 0.6 }, // 偶發：水滴、glitch
      piano: { enabled: true, volume: 0.5 }, // 鋼琴：熱起來時隨手彈
      bass: { enabled: true, volume: 0.6 }, // 低音：跟著和弦（暗）
      chop: { enabled: true, volume: 0.5 }, // 切碎：glitch 當節奏（暗）
      // 起伏（暗）：靜 → 醞釀 → 推高 → 放掉
      arc: {
        surgeMinBars: 12, // 推高最短（小節）（4–32）
        surgeMaxBars: 20, // 推高最長（小節）（4–32）
        releaseBars: 8, // 放掉（小節）（2–16）
        threshold: 0.6, // 面板沒有：執行時會跟著上面「此種 › 翻面門檻」走
      },
      // 俳句：一株一個節奏物件（押花樹）
      trees: {
        enabled: true, // 開
        maxActive: 0, // 同時幾株（0 = 跟熱度）（0–6）
        density: 1, // 密度（0.2–2）
      },
    },
    // 「暗」：ritual 引擎（重低音、律動）。數值等於 src/sound/ritual/params.ts 的 defaultRitualParams，
    // 只有「人聲點綴」預設開（那邊預設關）
    ritual: {
      pattern: 'auto', // 型：'auto' 自動（從無聲出來時抽）/ 'roll' 滾（100 bpm）/ 'sink' 沉（80 bpm）
      forceLayer: null, // 鎖層（除錯）：null 跟熱度 / 0 無聲 / 1 / 2 / 3（鎖著時不走段落）
      // 演出：段落（序 起 推 滿 破 收）、變體、根音、音量與明暗的起伏
      show: {
        enabled: true, // 開（關 = 原本：層跟熱度、型不變、音量平）
        dynamics: 1, // 起伏幅度：音量與明暗（0 = 各段一樣大聲、一樣亮）（0–1）
        idleSec: 6, // 停手幾秒收（之後每 2 小節退一段到無聲）（2–30）
        direct: true, // 第一筆直接進鼓：放開的那一下重擊就進來，不走悶的「序」（關 = 原本）
        stopBeat: true, // 進滿前停一拍
        quick: true, // 快點進高潮：熱度過翻面門檻時，序、起、推各一句就進滿，第 12 小節（關 = 照完整的路走 20 小節）
      },
      lowpassHz: 3500, // 總低通 Hz（1500–6000）
      hitLength: 1, // 重擊長度（倍）（0.5–2）
      // 層門檻：熱度到多少往上一層
      layers: {
        l2: 0.3, // 往上到層 2（0.05–1）
        l3: 0.6, // 面板沒有：往上到層 3，執行時跟著「此種 › 翻面門檻」走
        margin: 0.1, // 往下的遲滯（0–0.3）
        floor: 0.05, // 退到無聲（層 1 熱度低於這個）（0–0.3）
      },
      // 以下每一路：enabled = 開，volume = 音量（0–1.5）
      body: { enabled: true, volume: 1 }, // 低頻身體（D2 的重擊）
      sub: { enabled: true, volume: 1 }, // 超低（D1）
      harm: { enabled: true, volume: 1 }, // 泛音（重擊的中頻）
      backbeat: { enabled: true, volume: 1 }, // 反拍
      top: { enabled: true, volume: 1 }, // 尖：拍、金屬、細碎高音，只在滿
      drone: { enabled: true, volume: 1 }, // 低鳴（層 1 以上）
      bed: { enabled: true, volume: 1 }, // 風底（無聲時也在）
      // 樹聲：一株一個 2 小節的動機
      trees: {
        enabled: true, // 開
        volume: 1, // 音量（0–1.5）
        timbre: 'yin', // 音色：'yin' 吟 / 'wood' 木 / 'bell' 暗鐘 / 'human' 人
        toneHz: 3000, // 明暗 Hz（600–3000）
        range: 0.5, // 音高範圍（0 → ±6 半音、1 → ±12）（0–1）
        maxActive: 0, // 同時幾株（0 = 跟熱度）（0–6）
        density: 1, // 密度（0.2–2）
      },
      // 特別聲音：enabled = 開，volume = 音量（0–1.5）
      extras: {
        throat: { enabled: true, volume: 1 }, // 喉音：筆按著時，筆速決定母音張多開
        gong: { enabled: true, volume: 1 }, // 暗鑼：往上換到層 2、層 3 的小節線
        harp: { enabled: false, volume: 1 }, // 口簧：只在層 3
        inhale: { enabled: false, volume: 1 }, // 吸入：要換層的那一小節，換之前漸強一拍
        crack: { enabled: false, volume: 1 }, // 枯聲：枝斷、一株枯完
        breath: { enabled: true, volume: 1 }, // 呼吸：層 1 以上，兩小節一吸一吐
        sprinkle: { enabled: true, volume: 1 }, // 人聲點綴：層 2 以上點在反拍之間（04 預設開）
      },
    },
  },

  // ---------- 手 ----------
  hand: {
    swap: false, // 左右手對調
    down: 0.28, // 捏下門檻（0.1–0.5）
    up: 0.42, // 放開門檻（0.2–0.8）
    xSpan: 0.6, // 左手橫向（0.35–0.9）
    reachScale: 1, // 直向倍率（0.6–1.6）
    // 信心門檻
    detect: 0.5, // 偵測（0.1–0.95）
    presence: 0.5, // 在場（0.1–0.95）
    track: 0.5, // 追蹤（0.1–0.95）
  },
  push: {
    enabled: false, // 認推拉（右手捏著往螢幕推＝畫面往前、往回拉＝往後）；預設關，要用再到「手」分頁打開
    gain: 2, // 前後靈敏度（0.5–5）：手靠近鏡頭一成，鏡頭離注視點近大約兩成
    reverse: false, // 前後反過來（推＝退後）
  },
  clap: {
    enabled: true, // 認拍手
    // 拍手靈敏度
    speed: 6, // 靠攏速度（手掌／秒）（2–15）
    travel: 1, // 至少靠近（手掌）（0.5–3）
    closeGap: 0.9, // 多近算合起來（手掌）（0.3–2）
    nearGap: 2.2, // 追丟前多近才算（手掌）（1–4）
  },
});

// ============================== 表演模式 ==============================

/**
 * 按「表演模式」（F）進全螢幕時換上的設定。回傳一個還原用的函式：
 * 退出時只把這幾項放回進去之前的樣子，表演中另外調的滑桿不會被蓋掉。
 */
export function applyPerformPreset(s: State): () => void {
  const { bg, fx } = s;
  const was = {
    bg: bg.choice,
    deform: fx.deform.enabled,
    warp: fx.warp.enabled,
    halftone: fx.halftone.enabled,
    gray: fx.halftone.gray,
    vignette: fx.vignette.enabled,
    trail: fx.trail.enabled,
  };
  bg.choice = BG_SOLID; // 景：純色
  fx.deform.enabled = true; // 效：形體置換
  fx.warp.enabled = true; // 效：畫面置換
  fx.halftone.enabled = true; // 效：網點（彩色）› 開
  fx.halftone.gray = true; // 效：網點（彩色）› 變黑白
  fx.vignette.enabled = true; // 效：暗角
  fx.trail.enabled = true; // 效：殘影
  return () => {
    bg.choice = was.bg;
    fx.deform.enabled = was.deform;
    fx.warp.enabled = was.warp;
    fx.halftone.enabled = was.halftone;
    fx.halftone.gray = was.gray;
    fx.vignette.enabled = was.vignette;
    fx.trail.enabled = was.trail;
  };
}

// ============================== 筆尖 ==============================

/** 「筆尖」分頁（不在 State 裡，main.ts 另外拿） */
export const defaultPen = (): PenParams => ({
  size: 14, // 粗細（2–60）
  spring: 0.5, // 進階 › 彈力（0.05–1）
  damping: 0.5, // 進階 › 阻尼（0.05–0.95）
  thinning: 0.6, // 進階 › 快則細（0–1）
  maxSpeed: 40, // 多快算「最快」（px／幀）（面板沒有）
  taperFrames: 14, // 收筆漸細幾幀（面板沒有）
  widthEase: 0.25, // 筆寬跟上的速度（面板沒有）
});
