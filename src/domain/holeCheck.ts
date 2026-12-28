import type { Cutout, Enclosure, PanelKey, Part, Vec2 } from '../doc/types';
import { cutLoopAt } from './cutshape';
import { PANEL_LABEL } from './enclosure';

/**
 * 钣金开孔冲突检查（v4.6）
 *
 * 对齐参考工具里「取消 30 开孔与开关盒重合」这类提示：孔不是画上去就算完，
 * 得能当场发现「两个孔叠在一起」「孔开在元器件安装面上」「孔压到折弯圆角」
 * 这几种出图就报废的情况。
 *
 * 全部按面板局部坐标 (u, v) 算（原点在面板中心，u 沿板宽、v 沿板高，单位 mm），
 * 和 cutLoopAt / partCutout 用同一套口径，所以判定结果和 3D、展开图、DXF 天然一致。
 */

export type HoleIssueKind = 'hole-hole' | 'hole-part' | 'hole-bend' | 'hole-edge';

export interface HoleIssue {
  /** 稳定 key：kind + 涉及对象，UI 用来去重 / 高亮 */
  key: string;
  kind: HoleIssueKind;
  panel: PanelKey;
  /** 涉及的手绘开孔 id */
  cutIds: string[];
  /** 涉及的元器件 id（仅 hole-part） */
  partId?: string;
  /** 重叠面积 mm²（仅重叠类） */
  area?: number;
  /** 面板局部坐标的交点中心，3D 标注用 */
  at?: Vec2;
  sev: 'bad' | 'warn';
  text: string;
}

export interface HoleCheckResult {
  issues: HoleIssue[];
  /** 每个手绘开孔 id → 它卷入的问题 */
  byCut: Record<string, HoleIssue[]>;
  /** 每个元器件 id → 它卷入的问题 */
  byPart: Record<string, HoleIssue[]>;
  badCount: number;
  warnCount: number;
}

/** 小于这个面积（mm²）当噪声，不报 */
const MIN_AREA = 0.8;
/** 采样格边长（mm）：重叠面积按格子中心点落在两个轮廓内来数 */
const CELL = 2;
/** 单对孔最多采样点数，超过就自动放大格子 */
const MAX_SAMPLES = 60000;

const r1 = (v: number): number => Math.round(v * 10) / 10;

function bboxOf(loop: Vec2[]): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of loop) {
    if (p[0] < x0) x0 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[0] > x1) x1 = p[0];
    if (p[1] > y1) y1 = p[1];
  }
  if (!Number.isFinite(x0)) return [0, 0, 0, 0];
  return [x0, y0, x1, y1];
}

/** 射线法判点在多边形内（偶数相交），对凹多边形也成立 */
export function pointInLoop(x: number, y: number, loop: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i, i += 1) {
    const a = loop[i]!;
    const b = loop[j]!;
    if (a[1] > y !== b[1] > y) {
      const xc = ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1] || 1e-9) + a[0];
      if (x < xc) inside = !inside;
    }
  }
  return inside;
}

function segCross(p1: Vec2, p2: Vec2, p3: Vec2, p4: Vec2): boolean {
  const d = (a: Vec2, b: Vec2, c: Vec2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = d(p3, p4, p1);
  const d2 = d(p3, p4, p2);
  const d3 = d(p1, p2, p3);
  const d4 = d(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** 两条轮廓是否有任何接触（边相交 / 顶点互含） */
export function loopsTouch(a: Vec2[], b: Vec2[]): boolean {
  const [ax0, ay0, ax1, ay1] = bboxOf(a);
  const [bx0, by0, bx1, by1] = bboxOf(b);
  if (ax1 < bx0 || bx1 < ax0 || ay1 < by0 || by1 < ay0) return false;
  for (let i = 0; i < a.length; i += 1) {
    const a1 = a[i]!;
    const a2 = a[(i + 1) % a.length]!;
    for (let j = 0; j < b.length; j += 1) {
      const b1 = b[j]!;
      const b2 = b[(j + 1) % b.length]!;
      if (segCross(a1, a2, b1, b2)) return true;
    }
  }
  if (a.length >= 3 && pointInLoop(a[0]![0], a[0]![1], b)) return true;
  if (b.length >= 3 && pointInLoop(b[0]![0], b[0]![1], a)) return true;
  return false;
}

/** 两个轮廓的重叠面积（mm²，格子采样，2mm 精度） */
export function overlapArea(a: Vec2[], b: Vec2[]): number {
  const [ax0, ay0, ax1, ay1] = bboxOf(a);
  const [bx0, by0, bx1, by1] = bboxOf(b);
  const x0 = Math.max(ax0, bx0);
  const y0 = Math.max(ay0, by0);
  const x1 = Math.min(ax1, bx1);
  const y1 = Math.min(ay1, by1);
  if (x1 - x0 <= 0 || y1 - y0 <= 0) return 0;
  let cell = CELL;
  if (((x1 - x0) / cell) * ((y1 - y0) / cell) > MAX_SAMPLES) {
    cell = Math.sqrt(((x1 - x0) * (y1 - y0)) / MAX_SAMPLES);
  }
  let hits = 0;
  for (let x = x0 + cell / 2; x < x1; x += cell) {
    for (let y = y0 + cell / 2; y < y1; y += cell) {
      if (pointInLoop(x, y, a) && pointInLoop(x, y, b)) hits += 1;
    }
  }
  if (hits === 0) return loopsTouch(a, b) ? 0.1 : 0;
  return hits * cell * cell;
}

/** 面板半宽 / 半高（与 parts.ts 的越界判定同一口径） */
export function panelHalf(enc: Enclosure, panel: PanelKey): [number, number] {
  switch (panel) {
    case 'front':
    case 'back':
      return [enc.w / 2, enc.h / 2];
    case 'left':
    case 'right':
      return [enc.d / 2, enc.h / 2];
    default:
      return [enc.w / 2, enc.d / 2];
  }
}

/** 元器件在面板上的占地轮廓（矩形，落在 uv 处） */
export function partLoopAt(p: Part): Vec2[] {
  const hw = p.size[0] / 2;
  const hh = p.size[1] / 2;
  return [
    [p.uv[0] - hw, p.uv[1] - hh],
    [p.uv[0] + hw, p.uv[1] - hh],
    [p.uv[0] + hw, p.uv[1] + hh],
    [p.uv[0] - hw, p.uv[1] + hh],
  ];
}

/** 孔到所在板四条边的最近距离（负数 = 已经出去） */
export function edgeGap(enc: Enclosure, c: Cutout): number {
  const [hw, hh] = panelHalf(enc, c.panel);
  const loop = cutLoopAt(c);
  const [x0, y0, x1, y1] = bboxOf(loop);
  return Math.min(hw + x0, hw - x1, hh + y0, hh - y1);
}

const HINT: Record<HoleIssueKind, string> = {
  'hole-hole': '两个孔叠在一起',
  'hole-part': '孔开在元器件安装面上',
  'hole-bend': '孔压到折弯圆角',
  'hole-edge': '孔离板边太近',
};

export function issueHint(kind: HoleIssueKind): string {
  return HINT[kind];
}

/**
 * 检查所有手绘开孔（含工件投影孔）：
 * 1. 同面板孔与孔重叠
 * 2. 孔与元器件占地重叠（元器件自带联动孔不算冲突，只算手绘孔压到安装面）
 * 3. 孔距折弯圆角不足（bend.r + 壁厚）
 * 4. 孔距板边不足（2 倍板厚，最小 2mm）
 */
export function checkHoles(enc: Enclosure): HoleCheckResult {
  const issues: HoleIssue[] = [];
  const manual = enc.cutouts.filter((c) => !c.partId);
  const parts = enc.parts ?? [];
  const shellT = Math.max(0.8, enc.shell?.t ?? enc.wall ?? 1.5);
  const bendR = enc.bend?.r ?? 1;
  const bendMin = enc.shell?.enabled === false ? 0 : bendR + shellT;
  const edgeMin = Math.max(2, shellT * 2);

  const loops = new Map<string, Vec2[]>();
  for (const c of manual) loops.set(c.id, cutLoopAt(c));

  // 1. 孔与孔
  for (let i = 0; i < manual.length; i += 1) {
    const a = manual[i]!;
    const la = loops.get(a.id)!;
    for (let j = i + 1; j < manual.length; j += 1) {
      const b = manual[j]!;
      if (a.panel !== b.panel) continue;
      const area = overlapArea(la, loops.get(b.id)!);
      if (area < MIN_AREA) continue;
      issues.push({
        key: `hh:${a.id}:${b.id}`,
        kind: 'hole-hole',
        panel: a.panel,
        cutIds: [a.id, b.id],
        area: r1(area),
        sev: 'bad',
        text: `${PANEL_LABEL[a.panel]}开孔「${a.label}」与「${b.label}」重叠 ${r1(area)} mm²`,
      });
    }
  }

  // 2. 孔与元器件安装面
  for (const c of manual) {
    const lc = loops.get(c.id)!;
    for (const p of parts) {
      if (p.panel !== c.panel) continue;
      const lp = partLoopAt(p);
      const area = overlapArea(lc, lp);
      if (area < MIN_AREA) continue;
      issues.push({
        key: `hp:${c.id}:${p.id}`,
        kind: 'hole-part',
        panel: c.panel,
        cutIds: [c.id],
        partId: p.id,
        area: r1(area),
        sev: 'bad',
        text: `${PANEL_LABEL[c.panel]}开孔「${c.label}」压到元器件「${p.label}」安装面，重叠 ${r1(area)} mm²`,
      });
    }
  }

  // 3. 折弯圆角 / 4. 板边
  for (const c of manual) {
    const gap = edgeGap(enc, c);
    if (gap < 0) continue; // 越界由 cutoutOverflow 报，别重复
    if (bendMin > 0 && gap < bendMin) {
      issues.push({
        key: `hb:${c.id}`,
        kind: 'hole-bend',
        panel: c.panel,
        cutIds: [c.id],
        sev: 'warn',
        text: `${PANEL_LABEL[c.panel]}开孔「${c.label}」距板边 ${r1(gap)} mm，小于折弯圆角 + 壁厚 ${r1(bendMin)} mm`,
      });
      continue;
    }
    if (gap < edgeMin) {
      issues.push({
        key: `he:${c.id}`,
        kind: 'hole-edge',
        panel: c.panel,
        cutIds: [c.id],
        sev: 'warn',
        text: `${PANEL_LABEL[c.panel]}开孔「${c.label}」距板边 ${r1(gap)} mm，钣金边距建议 ≥ ${r1(edgeMin)} mm`,
      });
    }
  }

  const byCut: Record<string, HoleIssue[]> = {};
  const byPart: Record<string, HoleIssue[]> = {};
  for (const it of issues) {
    for (const id of it.cutIds) (byCut[id] ??= []).push(it);
    if (it.partId) (byPart[it.partId] ??= []).push(it);
  }
  const badCount = issues.filter((i) => i.sev === 'bad').length;
  return { issues, byCut, byPart, badCount, warnCount: issues.length - badCount };
}
