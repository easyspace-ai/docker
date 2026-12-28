/**
 * 参考件投影开孔：把导入的 STEP / STL / GLB 工件，按它贴在箱壁上的轮廓，
 * 在钣金上开一个多边形孔。视频里「导入工件 → 对齐开孔」这一步就是它。
 *
 * 做法：工件三角面 → 投影到指定面板的 (u,v) 平面 → 把每个三角填进 2mm 栅格
 * （只投顶点会把大平面投成空心环，必须填面）→ 沿占位区边界走一圈拿闭环 →
 * 抽稀成几十个点。凹形（L 形支架、带缺口的门板）也能出来，不是凸包凑数；
 * 栅格膨胀一点点，保证开孔只大不小，装配才放得进去。
 *
 * 纯函数，不碰 three.js / React，便于单测。
 */

import type { PanelKey, Vec2 } from '../doc/types';

export type P3 = [number, number, number];
/** 一个三角面（世界坐标） */
export type Tri3 = [P3, P3, P3];
export type Tri2 = [Vec2, Vec2, Vec2];

export interface Ring {
  /** 面板局部坐标下的闭环（首尾不重复） */
  pts: Vec2[];
  /** 面积 mm² */
  area: number;
  /** 包围盒 */
  box: { u0: number; v0: number; u1: number; v1: number };
}

export interface SilhouetteOpts {
  /** 栅格边长 mm，默认 2（越小越贴合，越慢） */
  cell?: number;
  /** 轮廓外扩 mm，默认 1（抵消栅格量化，且留装配间隙） */
  grow?: number;
  /** 抽稀容差 mm，默认 0.6 */
  tol?: number;
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** 世界坐标 → 面板局部 uv。箱体底面中心为原点，y 从 0 到 h。 */
export function toPanelUV(p: P3, panel: PanelKey, h: number): Vec2 {
  const [x, y, z] = p;
  const v = y - h / 2;
  switch (panel) {
    case 'front':
      return [x, v];
    case 'back':
      return [-x, v];
    case 'right':
      return [z, v];
    case 'left':
      return [-z, v];
    case 'top':
      return [x, z];
    default:
      return [x, z];
  }
}

/** 世界三角面 → 面板 uv 三角面 */
export function trisToPanelUV(tris: Tri3[], panel: PanelKey, h: number): Tri2[] {
  return tris.map((t) => [toPanelUV(t[0], panel, h), toPanelUV(t[1], panel, h), toPanelUV(t[2], panel, h)]);
}

/** 面板 uv → 世界坐标（开孔中心反算用） */
export function fromPanelUV(uv: Vec2, panel: PanelKey, enc: { w: number; h: number; d: number }): P3 {
  const W = enc.w / 2;
  const D = enc.d / 2;
  const y = uv[1] + enc.h / 2;
  switch (panel) {
    case 'front':
      return [uv[0], y, D];
    case 'back':
      return [-uv[0], y, -D];
    case 'right':
      return [W, y, uv[0]];
    case 'left':
      return [-W, y, -uv[0]];
    case 'top':
      return [uv[0], enc.h, uv[1]];
    default:
      return [uv[0], 0, uv[1]];
  }
}

/** 工件整体离哪个面最近（用包围盒到六个面的距离），用于「自动选面」 */
export function nearestPanel(tris: Tri3[], enc: { w: number; h: number; d: number }): PanelKey {
  if (tris.length === 0) return 'front';
  const min: P3 = [Infinity, Infinity, Infinity];
  const max: P3 = [-Infinity, -Infinity, -Infinity];
  for (const t of tris) {
    for (const p of t) {
      for (let i = 0; i < 3; i += 1) {
        if (p[i]! < min[i]!) min[i] = p[i]!;
        if (p[i]! > max[i]!) max[i] = p[i]!;
      }
    }
  }
  const W = enc.w / 2;
  const D = enc.d / 2;
  const dist: Record<PanelKey, number> = {
    left: Math.abs(min[0] + W),
    right: Math.abs(max[0] - W),
    back: Math.abs(min[2] + D),
    front: Math.abs(max[2] - D),
    top: Math.abs(max[1] - enc.h),
    bottom: Math.abs(min[1]),
  };
  let best: PanelKey = 'front';
  for (const k of Object.keys(dist) as PanelKey[]) if (dist[k] < dist[best]) best = k;
  return best;
}

/**
 * 从投影后的三角面里抠出轮廓闭环。返回按面积从大到小排的环，第一个就是主开口。
 * 工件不落在这个面上（栅格占不到格）时返回空数组。
 */
export function outlineOf(tris: Tri2[], opts: SilhouetteOpts = {}): Ring[] {
  const cell = Math.max(0.5, opts.cell ?? 2);
  const grow = Math.max(0, opts.grow ?? 1);
  const tol = Math.max(0.05, opts.tol ?? 0.6);
  if (tris.length === 0) return [];

  let u0 = Infinity;
  let v0 = Infinity;
  let u1 = -Infinity;
  let v1 = -Infinity;
  for (const t of tris) {
    for (const [u, v] of t) {
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
  }
  // 留一格边，避免边界格索引越界
  const gi = (u: number): number => Math.round((u - u0) / cell) + 1;
  const gj = (v: number): number => Math.round((v - v0) / cell) + 1;
  const nx = Math.max(0, gi(u1)) + 2;
  const ny = Math.max(0, gj(v1)) + 2;
  if (nx > 1600 || ny > 1600) return []; // 兜底：>3m 的件按 2mm 栅格会爆内存
  if (nx < 3 || ny < 3) return [];

  // 1) 栅格占位：每个三角按 bbox 扫描，格心落在三角形里就占上
  const grid = new Uint8Array(nx * ny);
  const at = (i: number, j: number): number => (i < 0 || j < 0 || i >= nx || j >= ny ? 0 : grid[j * nx + i]!);
  for (const t of tris) {
    const [a, b, c] = t;
    const minI = Math.max(0, Math.floor((Math.min(a[0], b[0], c[0]) - u0) / cell) + 1);
    const maxI = Math.min(nx - 1, Math.ceil((Math.max(a[0], b[0], c[0]) - u0) / cell) + 1);
    const minJ = Math.max(0, Math.floor((Math.min(a[1], b[1], c[1]) - v0) / cell) + 1);
    const maxJ = Math.min(ny - 1, Math.ceil((Math.max(a[1], b[1], c[1]) - v0) / cell) + 1);
    const d = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const flatTri = Math.abs(d) < 1e-9;
    for (let j = minJ; j <= maxJ; j += 1) {
      const py = v0 + (j - 1) * cell;
      for (let i = minI; i <= maxI; i += 1) {
        if (grid[j * nx + i]) continue;
        if (flatTri) {
          // 投影成一条线（正对侧面的薄板）：按包围盒占格，薄板也能出轮廓
          grid[j * nx + i] = 1;
          continue;
        }
        const px = u0 + (i - 1) * cell;
        const s1 = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
        const s2 = (c[0] - b[0]) * (py - b[1]) - (c[1] - b[1]) * (px - b[0]);
        const s3 = (a[0] - c[0]) * (py - c[1]) - (a[1] - c[1]) * (px - c[0]);
        const eps = 1e-7;
        if ((s1 > -eps && s2 > -eps && s3 > -eps) || (s1 < eps && s2 < eps && s3 < eps)) grid[j * nx + i] = 1;
      }
    }
  }

  // 2) 膨胀 grow：grow=0 不外扩（贴工件轮廓），有值就至少 1 格
  const rg = grow > 0 ? Math.max(1, Math.round(grow / cell)) : 0;
  const src = grid.slice();
  for (let j = 0; j < ny && rg > 0; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      if (src[j * nx + i]) continue;
      let hit = 0;
      for (let dj = -rg; dj <= rg && !hit; dj += 1) {
        for (let di = -rg; di <= rg; di += 1) {
          if (Math.abs(di) + Math.abs(dj) > rg + 0.5) continue;
          const jj = j + dj;
          const ii = i + di;
          if (jj < 0 || ii < 0 || jj >= ny || ii >= nx) continue;
          if (src[jj * nx + ii]) {
            hit = 1;
            break;
          }
        }
      }
      if (hit) grid[j * nx + i] = 1;
    }
  }

  // 3) 边界有向边：沿占用格逆时针走，邻格没占用那边就是边界
  const edges = new Map<string, [number, number]>();
  const key = (i: number, j: number): string => `${i},${j}`;
  const addEdge = (a: [number, number], b: [number, number]): void => {
    edges.set(key(a[0], a[1]), b);
  };
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      if (!at(i, j)) continue;
      if (!at(i, j - 1)) addEdge([i, j], [i + 1, j]);
      if (!at(i + 1, j)) addEdge([i + 1, j], [i + 1, j + 1]);
      if (!at(i, j + 1)) addEdge([i + 1, j + 1], [i, j + 1]);
      if (!at(i - 1, j)) addEdge([i, j + 1], [i, j]);
    }
  }

  // 4) 串闭环
  const rings: Ring[] = [];
  const used = new Set<string>();
  for (const startKey of edges.keys()) {
    if (used.has(startKey)) continue;
    const loop: [number, number][] = [];
    let cur = startKey;
    let guard = 0;
    while (!used.has(cur) && guard < edges.size + 4) {
      used.add(cur);
      const [i, j] = cur.split(',').map(Number) as [number, number];
      loop.push([i, j]);
      const nxt = edges.get(cur);
      if (!nxt) break;
      cur = key(nxt[0], nxt[1]);
      guard += 1;
    }
    if (loop.length < 4) continue;
    const raw: Vec2[] = loop.map(([i, j]) => [u0 + (i - 1) * cell, v0 + (j - 1) * cell]);
    const pts = simplify(dedupe(raw), tol).map(([u, v]) => [r2(u), r2(v)] as Vec2);
    if (pts.length < 3) continue;
    rings.push({ pts, area: polyArea(pts), box: bbox(pts) });
  }
  rings.sort((a, b) => b.area - a.area);
  return rings;
}

function dedupe(pts: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.abs(last[0] - p[0]) > 1e-6 || Math.abs(last[1] - p[1]) > 1e-6) out.push(p);
  }
  while (out.length > 1) {
    const a = out[0]!;
    const b = out[out.length - 1]!;
    if (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) out.pop();
    else break;
  }
  return out;
}

/** 抽稀：先保留所有拐点，再把长直边上偏离超过 tol 的点补回（栅格台阶最吃这一步） */
export function simplify(pts: Vec2[], tol: number): Vec2[] {
  const n = pts.length;
  if (n < 4) return pts;
  const keep = new Array<boolean>(n).fill(false);
  keep[0] = true;
  for (let i = 1; i < n; i += 1) {
    const a = pts[(i - 1 + n) % n]!;
    const b = pts[i]!;
    const c = pts[(i + 1) % n]!;
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) > 1e-9) keep[i] = true;
  }
  for (let i = 1; i < n; i += 1) {
    if (keep[i]) continue;
    let p = i - 1;
    while (p >= 0 && !keep[p]) p -= 1;
    let q = i + 1;
    while (q < n && !keep[q % n]) q += 1;
    if (p < 0) continue;
    const a = pts[p]!;
    const b = pts[q % n]!;
    const c = pts[i]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const dist = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / len;
    if (dist > tol) keep[i] = true;
  }
  const out = pts.filter((_, i) => keep[i]);
  return out.length >= 3 ? out : pts;
}

export function polyArea(pts: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s / 2);
}

function bbox(pts: Vec2[]): Ring['box'] {
  let u0 = Infinity;
  let v0 = Infinity;
  let u1 = -Infinity;
  let v1 = -Infinity;
  for (const [u, v] of pts) {
    if (u < u0) u0 = u;
    if (u > u1) u1 = u;
    if (v < v0) v0 = v;
    if (v > v1) v1 = v;
  }
  return { u0, v0, u1, v1 };
}

/** 环 → 开孔参数：uv 取包围盒中心，poly 转成相对孔心的局部坐标 */
export function ringToCutout(ring: Ring): { uv: Vec2; poly: Vec2[]; w: number; h: number } {
  const { u0, v0, u1, v1 } = ring.box;
  const cu = (u0 + u1) / 2;
  const cv = (v0 + v1) / 2;
  return {
    uv: [r2(cu), r2(cv)],
    poly: ring.pts.map(([u, v]) => [r2(u - cu), r2(v - cv)] as Vec2),
    w: r2(u1 - u0),
    h: r2(v1 - v0),
  };
}
