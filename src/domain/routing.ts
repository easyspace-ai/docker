import type { BarPath, Cell, CellType, Pack, TopoEdge, Vec3 } from '../doc/types';
import { terminals } from './layout';

const BAR_W = 26;
const BAR_T = 1.4;

export interface Topology {
  edges: TopoEdge[];
  groups: Cell[][];
}

/** 串并联拓扑求解：先分组、组内并联、组间串联，再并入用户手连的线 */
export function buildTopology(pack: Pack, type: CellType): Topology {
  const cells = [...pack.cells].sort((a, b) => a.no - b.no);
  const edges: TopoEdge[] = [];
  if (cells.length === 0) return { edges, groups: [] };
  const alive = new Set(cells.map((c) => c.id));

  const P = Math.max(1, Math.min(pack.parallel, cells.length));
  const groups: Cell[][] = [];
  for (let i = 0; i < cells.length; i += P) groups.push(cells.slice(i, i + P));

  for (const g of groups) {
    for (let i = 1; i < g.length; i += 1) {
      edges.push({
        id: `p+_${g[0].id}_${g[i].id}`,
        kind: 'parallel',
        from: { cellId: g[0].id, pole: '+' },
        to: { cellId: g[i].id, pole: '+' },
      });
      edges.push({
        id: `p-_${g[0].id}_${g[i].id}`,
        kind: 'parallel',
        from: { cellId: g[0].id, pole: '-' },
        to: { cellId: g[i].id, pole: '-' },
      });
    }
  }
  for (let i = 0; i < groups.length - 1; i += 1) {
    const a = groups[i][groups[i].length - 1];
    const b = groups[i + 1][0];
    edges.push({
      id: `s_${a.id}_${b.id}`,
      kind: 'series',
      from: { cellId: a.id, pole: '-' },
      to: { cellId: b.id, pole: '+' },
    });
  }

  // 手动连线（去重：与自动线端点相同则忽略）
  const sig = (e: TopoEdge): string =>
    [e.from.cellId, e.from.pole, e.to.cellId, e.to.pole].sort().join('|');
  const seen = new Set(edges.map(sig));
  for (const m of pack.manualEdges) {
    if (!alive.has(m.from.cellId) || !alive.has(m.to.cellId)) continue;
    if (m.from.cellId === m.to.cellId) continue;
    const e: TopoEdge = { id: m.id, kind: 'manual', from: m.from, to: m.to };
    if (seen.has(sig(e))) continue;
    seen.add(sig(e));
    edges.push(e);
  }
  return { edges, groups };
}

function decidePath(a: Vec3, b: Vec3, topY: number): { pts: Vec3[]; level: number } {
  const dz = Math.abs(a[2] - b[2]);
  const dx = Math.abs(a[0] - b[0]);
  if (dz <= 1.5 || dx <= 1.5) {
    return { pts: [[a[0], a[1], a[2]], [b[0], a[1], b[2]]], level: 0 };
  }
  // 跨行：抬升到第二层，走 Z 型
  const lift = topY + 26;
  return {
    pts: [
      [a[0], a[1], a[2]],
      [a[0], lift, a[2]],
      [b[0], lift, a[2]],
      [b[0], lift, b[2]],
    ],
    level: 1,
  };
}

/** 手动连线走直角折线，不抬升（用户自己决定的物理接法） */
function manualPath(a: Vec3, b: Vec3): Vec3[] {
  if (Math.abs(a[2] - b[2]) <= 1.5 || Math.abs(a[0] - b[0]) <= 1.5) {
    return [a, b];
  }
  return [a, [b[0], a[1], a[2]], b];
}

/** 把拓扑变成铜排几何描述 */
export function buildBars(pack: Pack, type: CellType): { bars: BarPath[]; topology: Topology } {
  const topology = buildTopology(pack, type);
  const byId = new Map<string, Cell>(pack.cells.map((c) => [c.id, c]));
  const removed = new Set(pack.removedBars);
  const bars: BarPath[] = [];
  const topY = Math.max(type.h, ...pack.cells.map((c) => c.pos[1] + type.h));
  const barW = pack.barW || BAR_W;
  const barT = pack.barT || BAR_T;

  topology.edges.forEach((e) => {
    if (removed.has(e.id)) return;
    const ca = byId.get(e.from.cellId);
    const cb = byId.get(e.to.cellId);
    if (!ca || !cb) return;
    const ta = terminals(type, ca);
    const tb = terminals(type, cb);
    const a = e.from.pole === '+' ? ta.plus : ta.minus;
    const b = e.to.pole === '+' ? tb.plus : tb.minus;
    if (e.kind === 'manual') {
      bars.push({
        id: e.id,
        kind: 'manual',
        level: 0,
        pts: manualPath(a, b),
        width: barW,
        thickness: barT,
        label: '手连',
      });
      return;
    }
    const { pts, level } = decidePath(a, b, topY);
    bars.push({
      id: e.id,
      kind: e.kind,
      level,
      pts,
      width: barW,
      thickness: barT,
      label: e.kind === 'series' ? '串联片' : '并联片',
    });
  });

  // 总正 / 总负引出
  const sorted = [...pack.cells].sort((x, y) => x.no - y.no);
  if (sorted.length > 0) {
    const pick = (no: number | null | undefined, fallback: Cell): Cell =>
      no == null ? fallback : (sorted.find((c) => c.no === no) ?? fallback);
    const first = pick(pack.lead?.plusNo, sorted[0]!);
    const last = pick(pack.lead?.minusNo, sorted[sorted.length - 1]!);
    const p = terminals(type, first).plus;
    const m = terminals(type, last).minus;
    const lift = topY + 34;
    if (!removed.has('lead_plus')) {
      bars.push({
        id: 'lead_plus',
        kind: 'leadPlus',
        level: 1,
        pts: [p, [p[0], lift, p[2]]],
        width: Math.max(20, barW - 2),
        thickness: barT + 0.2,
        label: '总正极',
      });
    }
    if (!removed.has('lead_minus')) {
      bars.push({
        id: 'lead_minus',
        kind: 'leadMinus',
        level: 1,
        pts: [m, [m[0], lift, m[2]]],
        width: Math.max(20, barW - 2),
        thickness: barT + 0.2,
        label: '总负极',
      });
    }
  }
  return { bars, topology };
}

export interface TopoCheck {
  ok: boolean;
  problems: string[];
}

/** 拓扑自检 —— 走线模块的回归护栏 */
export function checkTopology(pack: Pack, type: CellType): TopoCheck {
  const { edges } = buildTopology(pack, type);
  type Deg = { series: number; parallel: number };
  const deg = new Map<string, Deg>();
  const key = (id: string, pole: string): string => `${id}:${pole}`;
  const bump = (k: string, kind: 'series' | 'parallel'): void => {
    const cur = deg.get(k) ?? { series: 0, parallel: 0 };
    cur[kind] += 1;
    deg.set(k, cur);
  };
  const problems: string[] = [];
  edges.forEach((e) => {
    const kind = e.kind === 'parallel' ? 'parallel' : 'series';
    bump(key(e.from.cellId, e.from.pole), kind);
    bump(key(e.to.cellId, e.to.pole), kind);
  });
  const sorted = [...pack.cells].sort((a, b) => a.no - b.no);
  const leadKey = new Set<string>();
  if (sorted.length > 0) {
    leadKey.add(key(sorted[0]!.id, '+'));
    leadKey.add(key(sorted[sorted.length - 1]!.id, '-'));
  }
  const seen = new Set<string>();
  for (const e of edges) {
    const sig = [e.from.cellId, e.from.pole, e.to.cellId, e.to.pole].sort().join('|');
    if (seen.has(sig)) problems.push('存在重复走线');
    seen.add(sig);
  }
  for (const c of pack.cells) {
    for (const pole of ['+', '-'] as const) {
      const k = key(c.id, pole);
      const d = deg.get(k) ?? { series: 0, parallel: 0 };
      const total = d.series + d.parallel;
      if (total === 0 && !leadKey.has(k)) problems.push(`电芯 #${c.no} 的 ${pole} 极未连接`);
      if (d.series > 1) problems.push(`电芯 #${c.no} 的 ${pole} 极连接片超过 1 条（会短路）`);
    }
  }
  if (sorted.length > 0) {
    const pick = (no: number | null | undefined, fallback: Cell): Cell =>
      no == null ? fallback : (sorted.find((c) => c.no === no) ?? fallback);
    const first = pick(pack.lead?.plusNo, sorted[0]!);
    const last = pick(pack.lead?.minusNo, sorted[sorted.length - 1]!);
    if ((deg.get(key(first.id, '+'))?.series ?? 0) > 0) {
      problems.push(`电芯 #${first.no} 的正极参与了串联，总正引出会短路`);
    }
    if ((deg.get(key(last.id, '-'))?.series ?? 0) > 0) {
      problems.push(`电芯 #${last.no} 的负极参与了串联，总负引出会短路`);
    }
  }
  return { ok: problems.length === 0, problems };
}
