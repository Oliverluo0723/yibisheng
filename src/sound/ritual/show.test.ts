import { expect, test } from 'vitest';
import { type BarResult, defaultLayerOpts, LayerMachine } from './layerMachine';
import { ROOT_NAME, ROOTS, type Section, type ShowBar, VARIANTS } from './show';

/** 演出開著的狀態機；種子給演出那一支（抽型那一支固定 0.2＝滾） */
const showMachine = (seed = 1) => {
  const m = new LayerMachine(() => 0.2, defaultLayerOpts, seed);
  m.setShow(true);
  return m;
};
const run = (m: LayerMachine, n: number, heat: number): BarResult[] =>
  [...Array(n)].map(() => m.bar(heat));
const shows = (rs: BarResult[]): ShowBar[] =>
  rs.map((r) => {
    expect(r.show).not.toBeNull();
    return r.show as ShowBar;
  });
/** 放開一筆、照 heat 跑 n 小節 */
const play = (seed: number, n: number, heat: number) => {
  const m = showMachine(seed);
  m.stroke(0);
  return shows(run(m, n, heat));
};
/** 連續同一段（收另外算）併成一列：[段, 幾小節] */
const runsOf = (bs: ShowBar[]) => {
  const out: [string, number][] = [];
  for (const b of bs) {
    const name = b.retreat ? `收${b.section}` : b.section;
    const last = out.at(-1);
    if (last && last[0] === name) last[1]++;
    else out.push([name, 1]);
  }
  return out;
};
const layerOf: Record<Section, number> = { silent: 0, xu: 1, qi: 2, tui: 2, man: 3, po: 3 };

test('根音集合是 D 小調五聲：C D F G A（相對 D 的半音）', () => {
  expect([...ROOTS]).toEqual([-2, 0, 3, 5, 7]);
  expect(ROOTS.map((r) => ROOT_NAME[r])).toEqual(['C', 'D', 'F', 'G', 'A']);
  expect(VARIANTS).toBe(5);
});

test('放開一筆，下一個小節線進序：層 1、根音 D、−6 dB、明暗 0.45', () => {
  const m = showMachine();
  expect(m.bar(0.9).show).toMatchObject({ section: 'silent', layer: 0 });
  m.stroke(0);
  const r = m.bar(0.9);
  expect(r).toMatchObject({ layer: 1, phraseBar: 0, changed: true });
  expect(r.show).toMatchObject({
    section: 'xu',
    layer: 1,
    root: 0,
    gainDb: -6,
    bright: 0.45,
    phraseStart: true,
    retreat: false,
  });
});

test('熱度一直很高：序 4 → 起 8 → 推 8 → 滿 8 或 16 → 破 1 或 2 → 再起（推或滿）…', () => {
  const seen = { man: new Set<number>(), po: new Set<number>(), re: new Set<string>() };
  for (let seed = 1; seed <= 40; seed++) {
    const bs = play(seed, 160, 0.9);
    const rs = runsOf(bs);
    expect(rs.slice(0, 3)).toEqual([
      ['xu', 4],
      ['qi', 8],
      ['tui', 8],
    ]);
    expect(rs[3]?.[0]).toBe('man');
    // 破之後回到推（8 小節，再接滿）或直接滿；之後一直循環
    for (let i = 3; i < rs.length - 1; i++) {
      const [name, len] = rs[i] as [string, number];
      if (name === 'man') {
        expect([8, 16]).toContain(len);
        seen.man.add(len);
        expect(rs[i + 1]?.[0]).toBe('po');
      } else if (name === 'po') {
        expect([1, 2]).toContain(len);
        seen.po.add(len);
        const next = rs[i + 1]?.[0] as string;
        expect(['tui', 'man']).toContain(next);
        seen.re.add(next);
      } else {
        expect(name).toBe('tui');
        expect(len).toBe(8);
        expect(rs[i + 1]?.[0]).toBe('man');
      }
    }
    // 每一段的層
    for (const b of bs) expect(b.layer).toBe(layerOf[b.section]);
  }
  expect(seen.man).toEqual(new Set([8, 16]));
  expect(seen.po).toEqual(new Set([1, 2]));
  expect(seen.re).toEqual(new Set(['tui', 'man']));
});

test('換段只在樂句的第一個小節線（破的進出除外）；一個樂句之內型、fill、根音都不變', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const bs = play(seed, 160, 0.9);
    for (let i = 1; i < bs.length; i++) {
      const a = bs[i - 1] as ShowBar;
      const b = bs[i] as ShowBar;
      if (b.section !== a.section && b.section !== 'po' && a.section !== 'po') {
        expect(b.phraseStart).toBe(true);
      }
      if (!b.phraseStart && b.section !== 'po') {
        expect([b.variant, b.fill, b.root, b.backbeat]).toEqual([
          a.variant,
          a.fill,
          a.root,
          a.backbeat,
        ]);
        expect(b.phraseBar).toBe(a.phraseBar + 1);
      }
      if (b.phraseStart) expect(b.phraseBar).toBe(0);
    }
  }
});

test('第一輪：起＝變體 0 沒反拍、變體 1 有反拍；推逐句變密、根音往上；滿最密的兩個輪流', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const bs = play(seed, 40, 0.9);
    const at = (bar: number) => bs[bar] as ShowBar;
    expect([at(0).root, at(4).root, at(8).root]).toEqual([0, 0, 0]);
    expect([at(4).variant, at(4).backbeat, at(8).variant, at(8).backbeat]).toEqual([
      0,
      false,
      1,
      true,
    ]);
    // 推：2、3；根音 D → F 或 G → 再往上一步或兩步（到 A 為止）
    expect([at(12).variant, at(16).variant]).toEqual([2, 3]);
    expect([3, 5]).toContain(at(12).root);
    expect(at(16).root === 7 || at(16).root > at(12).root).toBe(true);
    // 滿：4、3 輪流；第一句停在推到的音，第二句回 D 或換 A／C
    expect([at(20).variant, at(24).variant]).toEqual([4, 3]);
    expect(at(20).root).toBe(at(16).root);
    expect([0, 7, -2]).toContain(at(24).root);
    expect(at(24).root).not.toBe(at(20).root);
    expect(at(20).backbeat && at(24).backbeat).toBe(true);
  }
});

test('fill 每個樂句輪著用，不連續重複同一個', () => {
  const bs = play(3, 120, 0.9).filter((b) => b.phraseStart && b.layer >= 2);
  for (let i = 1; i < bs.length; i++) expect(bs[i]?.fill).not.toBe(bs[i - 1]?.fill);
  expect(new Set(bs.map((b) => b.fill))).toEqual(new Set([0, 1, 2]));
});

test('破：低頻與反拍抽掉、−4 dB、明暗 0.5、進出瞬間切；最後一拍吸入；再起響暗鑼', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const bs = play(seed, 60, 0.9);
    const first = bs.findIndex((b) => b.section === 'po');
    expect(first).toBeGreaterThan(0);
    const po = bs.slice(first).findIndex((b) => b.section !== 'po');
    const after = bs[first + po] as ShowBar;
    for (let i = first; i < first + po; i++) {
      const b = bs[i] as ShowBar;
      expect(b).toMatchObject({ drop: true, backbeat: false, gainDb: -4, bright: 0.5 });
      expect(b.root).toBe(bs[first - 1]?.root);
      expect(b.instant).toBe(i === first);
      expect(b.inhale).toBe(i === first + po - 1);
    }
    expect(after).toMatchObject({ phraseStart: true, gong: true, instant: true, drop: false });
    expect(bs[first - 1]?.inhale).toBe(false);
  }
});

test('破之後的變體與根音跟前一輪不同', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const bs = play(seed, 200, 0.9);
    let roundStart = 0;
    for (let i = 1; i < bs.length; i++) {
      const prev = bs[i - 1] as ShowBar;
      const b = bs[i] as ShowBar;
      if (prev.section !== 'po' || b.section === 'po') continue;
      let k = i - 1;
      while ((bs[k] as ShowBar).section === 'po') k--;
      const before = bs[k] as ShowBar;
      expect(b.variant).not.toBe(before.variant);
      expect(b.root).not.toBe(prev.root);
      expect(b.root).not.toBe(roundStart);
      roundStart = b.root;
    }
  }
});

test('再起之後換成這一場最久沒用的變體', () => {
  // 第一輪用過 0（起）、1、2、3、4：再起到推時是 1（最久沒用、還能往密走），到滿時是 2 與另一個
  for (let seed = 1; seed <= 40; seed++) {
    const bs = play(seed, 80, 0.9);
    const i = bs.findIndex((b, k) => k > 0 && bs[k - 1]?.section === 'po' && b.section !== 'po');
    const b = bs[i] as ShowBar;
    if (b.section === 'tui') expect(b.variant).toBe(1);
    else expect(b.variant).toBe(2);
  }
});

test('熱度停在 l2 與 l3 之間：到得了推、到不了滿；留著時每個樂句換變體或根音，不同時換', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const bs = play(seed, 120, 0.45);
    expect(bs.some((b) => b.section === 'tui')).toBe(true);
    expect(bs.some((b) => b.section === 'man' || b.section === 'po')).toBe(false);
    expect(bs.every((b) => !b.retreat)).toBe(true);
    const starts = bs.filter((b) => b.phraseStart && b.section === 'tui').slice(2);
    expect(starts.length).toBeGreaterThan(10);
    let prev = bs.filter((b) => b.phraseStart && b.section === 'tui')[1] as ShowBar;
    for (const b of starts) {
      const v = b.variant !== prev.variant;
      const r = b.root !== prev.root;
      expect(v !== r).toBe(true);
      // 相鄰的變體，留在推的範圍（1..4）
      if (v) expect(Math.abs(b.variant - prev.variant)).toBe(1);
      expect(b.variant).toBeGreaterThanOrEqual(1);
      prev = b;
    }
    // 留著的推：明暗已經開到 1
    expect(starts.every((b) => b.bright === 1 && b.gainDb === -1.5)).toBe(true);
  }
});

test('推的明暗在這一段裡線性打開 0.8 → 1', () => {
  const bs = play(5, 20, 0.9).slice(12, 20);
  expect(bs.every((b) => b.section === 'tui')).toBe(true);
  bs.forEach((b, k) => {
    expect(b.bright).toBeCloseTo(0.8 + 0.2 * ((k + 1) / 8), 9);
  });
  expect(bs.every((b) => !b.instant)).toBe(true);
});

test('熱度掉下來：每 4 小節退一段（收），根音回 D，最後無聲', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const m = showMachine(seed);
    m.stroke(0);
    run(m, 21, 0.9); // 進滿的第 1 小節（第 20 小節）
    expect(m.layer).toBe(3);
    const bs = shows(run(m, 20, 0));
    // 滿的這一句還剩 3 小節 → 收・起 4 小節 → 收・序 4 小節 → 無聲
    expect(runsOf(bs)).toEqual([
      ['man', 3],
      ['收qi', 4],
      ['收xu', 4],
      ['silent', 9],
    ]);
    const qi = bs[3] as ShowBar;
    expect(qi).toMatchObject({ root: 0, variant: 0, backbeat: false, layer: 2 });
    expect(bs[7]).toMatchObject({ root: 0, layer: 1 });
    expect(m.layer).toBe(0);
    // 換層的前一小節照舊知道要換：第 4 小節 pending、吸入
    expect(bs[2]).toMatchObject({ pending: 2, inhale: true });
  }
});

test('從推退：熱度掉到 l2 − margin 以下，退到收・起；回到夠熱就照常往上走', () => {
  const m = showMachine(2);
  m.stroke(0);
  run(m, 13, 0.45); // 推的第 1 小節
  const bs = shows(run(m, 3 + 4 + 4, 0.15));
  expect(runsOf(bs).map((x) => x[0])).toEqual(['tui', '收qi', '收xu']);
  // 熱度回來：序 → 起
  const up = shows(run(m, 12, 0.9));
  expect(up.map((b) => b.section).slice(0, 8)).toEqual([
    'xu',
    'xu',
    'xu',
    'xu',
    'qi',
    'qi',
    'qi',
    'qi',
  ]);
  expect(up.every((b) => !b.retreat)).toBe(true);
});

test('熱度一直高的時候不會自己退', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const bs = play(seed, 300, 0.9).slice(4);
    expect(bs.every((b) => b.layer >= 2 && !b.retreat)).toBe(true);
  }
});

test('留在序：熱度在 floor 與 l2 之間就一直是序、根音 D', () => {
  const bs = play(1, 24, 0.2);
  expect(bs.every((b) => b.section === 'xu' && b.root === 0 && b.layer === 1)).toBe(true);
});

test('音量與明暗：序 −6／0.45、起 −3／0.65、推 −1.5、滿 0／1、無聲 0／1；換段滑一小節', () => {
  const bs = play(1, 24, 0.9);
  expect([bs[0]?.gainDb, bs[0]?.bright]).toEqual([-6, 0.45]);
  expect([bs[4]?.gainDb, bs[4]?.bright]).toEqual([-3, 0.65]);
  expect(bs[12]?.gainDb).toBe(-1.5);
  expect([bs[20]?.gainDb, bs[20]?.bright]).toEqual([0, 1]);
  expect(bs.every((b) => !b.instant)).toBe(true);
  const m = showMachine();
  expect(m.bar(0).show).toMatchObject({ gainDb: 0, bright: 1 });
});

test('fade：下一個小節線到無聲；下一筆從序重新開始，是新的一場（走法不同）', () => {
  const a = showMachine(9);
  a.stroke(0);
  const first = shows(run(a, 30, 0.9));
  a.fade();
  expect(a.bar(0.9).show).toMatchObject({ section: 'silent', layer: 0 });
  expect(shows(run(a, 3, 0.9)).every((b) => b.section === 'silent')).toBe(true);
  a.stroke(0);
  const second = shows(run(a, 30, 0.9));
  expect(second[0]).toMatchObject({ section: 'xu', phraseStart: true, root: 0 });
  const key = (bs: ShowBar[]) => bs.map((b) => [b.section, b.root, b.variant].join());
  // 段落的骨架一樣（熱度一樣），抽的部分不一樣
  expect(second.slice(0, 20).map((b) => b.section)).toEqual(
    first.slice(0, 20).map((b) => b.section),
  );
  let differs = false;
  for (let seed = 1; seed <= 10 && !differs; seed++) {
    const m = showMachine(seed);
    m.stroke(0);
    const x = shows(run(m, 60, 0.9));
    m.fade();
    m.bar(0.9);
    m.stroke(0);
    const y = shows(run(m, 60, 0.9));
    differs = key(x).join('|') !== key(y).join('|');
  }
  expect(differs).toBe(true);
});

test('退到無聲之後的下一筆也是新的一場', () => {
  const m = showMachine(4);
  m.stroke(0);
  run(m, 4, 0.9);
  run(m, 9, 0); // 起 → 收・序 → 無聲
  expect(m.layer).toBe(0);
  m.stroke(0);
  expect(m.bar(0.9).show).toMatchObject({ section: 'xu', phraseStart: true });
});

test('同一個種子同樣的結果；不同的種子走法不同', () => {
  const key = (bs: ShowBar[]) => JSON.stringify(bs);
  expect(key(play(11, 120, 0.9))).toBe(key(play(11, 120, 0.9)));
  const all = new Set([1, 2, 3, 4, 5, 6].map((s) => key(play(s, 120, 0.9))));
  expect(all.size).toBeGreaterThan(1);
});

test('演出關掉：跟原本的狀態機一模一樣，沒有段落', () => {
  for (const heats of [
    [0.9, 0.9, 0.5, 0.2, 0],
    [0.4, 0.7, 0.1, 0.9, 0.04],
  ]) {
    const old = new LayerMachine(() => 0.2);
    const off = new LayerMachine(() => 0.2, defaultLayerOpts, 3);
    off.setShow(false);
    old.stroke(0);
    off.stroke(0);
    for (const h of heats) {
      const a = run(old, 12, h);
      const b = run(off, 12, h);
      expect(b.map((r) => r.show)).toEqual(b.map(() => null));
      expect(b.map(({ show: _s, ...rest }) => rest)).toEqual(
        a.map(({ show: _s, ...rest }) => rest),
      );
    }
  }
});

test('鎖層：不走段落，照原本的行為；解鎖後從那一層接著演', () => {
  const m = showMachine();
  m.force(3);
  const rs = run(m, 8, 0.9);
  expect(rs.every((r) => r.show === null && r.layer === 3)).toBe(true);
  m.force(null);
  const after = shows(run(m, 4, 0.9));
  expect(after.every((b) => b.section === 'man' && b.layer === 3)).toBe(true);
  // 鎖在 2 再解鎖：接成推（已經走完、留著）
  m.force(2);
  m.bar(0.45);
  m.force(null);
  const tui = shows(run(m, 8, 0.45));
  expect(tui.every((b) => b.section === 'tui')).toBe(true);
});

test('演出中途關掉：從當下的層照原本的規則；再打開就從那一層接著演', () => {
  const m = showMachine();
  m.stroke(0);
  run(m, 22, 0.9);
  expect(m.layer).toBe(3);
  m.setShow(false);
  const rs = run(m, 6, 0.9);
  expect(rs.every((r) => r.show === null && r.layer === 3)).toBe(true);
  m.setShow(true);
  const bs = shows(run(m, 4, 0.9));
  expect(bs.every((b) => b.layer === 3)).toBe(true);
});

test('換了一種植物：下一個樂句開頭換變體、響暗鑼；同一種不算；層 1 不響', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const m = showMachine(seed);
    m.stroke(0);
    m.plant('押花樹');
    run(m, 4, 0.45);
    run(m, 8 + 8 + 4, 0.45); // 推留著的第 1 句
    const base = shows(run(m, 4, 0.45));
    m.plant('押花樹');
    const same = shows(run(m, 4, 0.45));
    expect(same.some((b) => b.gong)).toBe(false);
    run(m, 1, 0.45); // 樂句開頭過了
    m.plant('草');
    const mid = shows(run(m, 3, 0.45));
    expect(mid.some((b) => b.gong)).toBe(false);
    const next = m.bar(0.45).show as ShowBar;
    expect(next).toMatchObject({ phraseStart: true, gong: true });
    expect(next.variant).not.toBe((mid.at(-1) as ShowBar).variant);
    expect(base.length).toBe(4);
  }
  // 序（層 1）：換植物不響
  const m = showMachine();
  m.stroke(0);
  m.plant('押花樹');
  m.bar(0.2);
  m.plant('草');
  const bs = shows(run(m, 8, 0.2));
  expect(bs.some((b) => b.gong)).toBe(false);
});

test('換植物的重音碰到破：等破完的再起一起響（只響一次）', () => {
  const m = showMachine(1);
  m.stroke(0);
  m.plant('押花樹');
  const bs = shows(run(m, 120, 0.9));
  const i = bs.findIndex((b) => b.section === 'po');
  // 從頭再跑一次，在進破的那一小節之前換植物
  const m2 = showMachine(1);
  m2.stroke(0);
  m2.plant('押花樹');
  run(m2, i, 0.9);
  m2.plant('草');
  const rest = shows(run(m2, 6, 0.9));
  expect(rest[0]?.section).toBe('po');
  expect(rest.filter((b) => b.gong)).toHaveLength(1);
  expect(rest.find((b) => b.gong)?.section).not.toBe('po');
});

test('演出中固定型：下一個樂句開頭換（再起也算樂句開頭）', () => {
  const m = showMachine();
  m.stroke(0);
  run(m, 5, 0.9); // 起的第 2 小節
  m.setPattern('sink');
  const rs = run(m, 4, 0.9);
  expect(rs.map((r) => r.pattern)).toEqual(['roll', 'roll', 'roll', 'sink']);
  expect(rs[3]?.patternChanged).toBe(true);
});

test('熱度不是有限數當 0：照規則退', () => {
  const m = showMachine();
  m.stroke(0);
  const bs = shows(run(m, 8, Number.NaN));
  expect(bs.at(-1)?.section).toBe('silent');
});

// ---- 停手就收（§4.7）：idle＝停手超過 idleSec，由引擎判斷後每個小節線傳進來 ----

const runIdle = (m: LayerMachine, n: number, heat: number, idle: boolean) =>
  shows([...Array(n)].map(() => m.bar(heat, idle)));

test('停手：熱度還很高也照收，每 2 小節退一段（滿 → 收・起 → 收・序 → 無聲）', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const m = showMachine(seed);
    m.stroke(0);
    run(m, 22, 0.9); // 滿的第 3 小節
    expect(m.layer).toBe(3);
    const bs = runIdle(m, 8, 0.9, true);
    expect(runsOf(bs)).toEqual([
      ['收qi', 2],
      ['收xu', 2],
      ['silent', 4],
    ]);
    expect(bs[0]).toMatchObject({ phraseStart: true, root: 0, variant: 0, backbeat: false });
    expect(bs.every((b) => !b.gong && !b.drop)).toBe(true);
    expect(m.layer).toBe(0);
  }
});

test('停手：從推、起、序、破都是一個小節線退一段，再每 2 小節', () => {
  const at = (bars: number, heat = 0.9) => {
    const m = showMachine(3);
    m.stroke(0);
    run(m, bars, heat);
    return runsOf(runIdle(m, 7, heat, true)).map((x) => x.join(':'));
  };
  expect(at(14)).toEqual(['收qi:2', '收xu:2', 'silent:3']); // 推
  expect(at(6)).toEqual(['收xu:2', 'silent:5']); // 起
  expect(at(2, 0.2)).toEqual(['silent:7']); // 序
  // 破
  const m = showMachine(3);
  m.stroke(0);
  const bs = shows(run(m, 60, 0.9));
  const po = bs.findIndex((b) => b.section === 'po');
  const m2 = showMachine(3);
  m2.stroke(0);
  run(m2, po + 1, 0.9);
  expect(runsOf(runIdle(m2, 5, 0.9, true)).map((x) => x.join(':'))).toEqual([
    '收qi:2',
    '收xu:2',
    'silent:1',
  ]);
});

test('收到一半又在畫：停止收，從所在的段照規則往上走', () => {
  const m = showMachine(5);
  m.stroke(0);
  run(m, 22, 0.9);
  const down = runIdle(m, 1, 0.9, true);
  expect(down[0]).toMatchObject({ section: 'qi', retreat: true });
  const up = runIdle(m, 20, 0.9, false);
  // 起（收）這一句走完：第 4 小節（樂句第 3 小節）決定，下一句是起的第二句（反拍進來）、再推
  expect(up.slice(0, 3).every((b) => b.section === 'qi')).toBe(true);
  expect(up[3]).toMatchObject({ section: 'qi', retreat: false, backbeat: true, phraseStart: true });
  expect(up[7]).toMatchObject({ section: 'tui', phraseStart: true });
  expect(up.slice(3).every((b) => !b.retreat)).toBe(true);
});

test('收到無聲之後再畫：從序開始，是新的一場', () => {
  const m = showMachine(5);
  m.stroke(0);
  run(m, 22, 0.9);
  runIdle(m, 8, 0.9, true);
  expect(m.layer).toBe(0);
  // 不放開一筆就一直無聲（筆按著不算進場）
  expect(runIdle(m, 3, 0.9, false).every((b) => b.section === 'silent')).toBe(true);
  m.stroke(0);
  expect(m.bar(0.9, false).show).toMatchObject({ section: 'xu', phraseStart: true, root: 0 });
});

test('停手不適用於演出關掉與鎖層', () => {
  const off = new LayerMachine(() => 0.2, defaultLayerOpts, 1);
  off.stroke(0);
  const rs = [...Array(16)].map(() => off.bar(0.9, true));
  expect(rs.at(-1)?.layer).toBe(3);
  const locked = showMachine();
  locked.force(2);
  const ls = [...Array(8)].map(() => locked.bar(0.9, true));
  expect(ls.every((r) => r.layer === 2 && r.show === null)).toBe(true);
});

// ───── 抄近路（使用者 2026-11-28：「有點難進入到高潮，高潮前畫面就滿了」）─────
const quickMachine = (seed = 1) => {
  const m = new LayerMachine(() => 0.2, defaultLayerOpts, seed);
  m.setShow(true, true);
  return m;
};
const playQuick = (seed: number, n: number, heat: number) => {
  const m = quickMachine(seed);
  m.stroke(0);
  return shows(run(m, n, heat));
};

test('抄近路：熱度過 l3，序、起、推各一句就進滿（第 12 小節）', () => {
  for (const seed of [1, 2, 3, 7]) {
    const bs = playQuick(seed, 14, 0.9);
    expect(runsOf(bs).slice(0, 3)).toEqual([
      ['xu', 4],
      ['qi', 4],
      ['tui', 4],
    ]);
    expect(bs[12]).toMatchObject({ section: 'man', layer: 3, phraseStart: true });
    // 進推的那個小節線是樂句開頭，推比序密、根音往上
    expect(bs[8]).toMatchObject({ section: 'tui', phraseStart: true, phraseBar: 0 });
    expect(bs[8]?.variant).toBeGreaterThan(0);
    expect(bs[8]?.root).toBeGreaterThan(0);
  }
});

test('抄近路：熱度在 l2 與 l3 之間照原本的路走（序 4、起 8、推留著）', () => {
  const bs = playQuick(1, 28, 0.45);
  expect(runsOf(bs).slice(0, 2)).toEqual([
    ['xu', 4],
    ['qi', 8],
  ]);
  expect(bs.slice(12).every((b) => b.section === 'tui')).toBe(true);
});

test('抄近路：起的途中熱度過 l3，這一句完就進推', () => {
  const m = quickMachine(1);
  m.stroke(0);
  const a = shows(run(m, 6, 0.45)); // 序 4 小節、起的前 2 小節
  const b = shows(run(m, 7, 0.9)); // 起剩下的 2 小節 → 推 4 小節 → 滿
  expect(runsOf(a)).toEqual([
    ['xu', 4],
    ['qi', 2],
  ]);
  expect(runsOf(b)).toEqual([
    ['qi', 2],
    ['tui', 4],
    ['man', 1],
  ]);
});

test('沒開抄近路：熱度再高也走完整的路', () => {
  const bs = play(1, 21, 0.9);
  expect(runsOf(bs).slice(0, 3)).toEqual([
    ['xu', 4],
    ['qi', 8],
    ['tui', 8],
  ]);
});
