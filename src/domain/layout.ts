import type { Cell, CellType, Pack, Vec3 } from '../doc/types';

/** 电芯在水平面的占位尺寸（只考虑 0/90 旋转，绕 Y 轴） */
export function cellFootprint(type: CellType, rot: number): { dx: number; dz: number } {
  const swap = rot === 90 || rot === 270;
  return swap ? { dx: type.w, dz: type.t } : { dx: type.t, dz: type.w };
}

export function pitch(type: CellType, gap: number): { px: number; pz: number } {
  return { px: type.t + gap, pz: type.w + gap };
}

export function cellCenterBottom(c: Cell): Vec3 {
  return [c.pos[0], c.pos[1], c.pos[2]];
}

/** 极柱布置方式（缺省同端并列） */
export function termLayoutOf(type: CellType): 'same-end' | 'both-ends' {
  return type.termLayout ?? 'same-end';
}

/** 极柱沿 Z 的偏心量（mm，取正）：同端并列 = 间距的一半；一顶一底 = 0（居中） */
export function termHalf(type: CellType): number {
  if (termLayoutOf(type) === 'both-ends') return 0;
  const gap = Number.isFinite(type.termGap) ? Math.max(0, type.termGap) : 0;
  const limit = type.form === 'cylinder' ? type.w * 0.45 : type.w * 0.5 - 4;
  return Math.min(gap / 2, Math.max(0, limit));
}

/** 编号贴片的抬升量：一顶一底时正极在中心，编号要让到极柱之上 */
export function numberLift(type: CellType): number {
  return termLayoutOf(type) === 'both-ends' ? 5.2 : 5.0;
}

/**
 * 编号贴片沿宽向的偏移：一顶一底时让开正中间的极柱。
 * 单端两极保持居中，两边各有极柱，挡的是顶盖对角——防爆阀改放到对角空白处。
 */
export function numberShiftZ(type: CellType): number {
  return termLayoutOf(type) === 'both-ends' ? -type.w * 0.24 : 0;
}

/** 极柱有效尺寸：圆柱取直径，方壳取 长 × 宽（按布置方式夹到电芯本体可用范围内） */
export function termSizeOf(type: CellType): { a: number; b: number } {
  const raw = Array.isArray(type.termSize) ? type.termSize : [16, 16];
  const a0 = Number.isFinite(raw[0]) ? Math.max(1, raw[0]!) : 16;
  const b0 = Number.isFinite(raw[1]) ? Math.max(1, raw[1]!) : 16;
  const both = termLayoutOf(type) === 'both-ends';
  if (type.form === 'cylinder') {
    // 同端并列时两极柱要并排塞进直径内，各自不能超过一半
    const lim = both ? type.w * 0.85 : type.w * 0.48;
    const d = Math.min(a0, lim);
    return { a: d, b: d };
  }
  const limA = both ? type.t * 0.85 : type.t * 0.45;
  const limB = both ? type.w * 0.85 : type.w * 0.42;
  return { a: Math.min(a0, limA), b: Math.min(b0, limB) };
}

/** 极柱在世界坐标（pack 局部）中的位置（走线示意：一顶一底时负极仍取顶面引出点） */
export function terminals(type: CellType, c: Cell): { plus: Vec3; minus: Vec3 } {
  const half = termHalf(type);
  const y = c.pos[1] + type.h + 0.4;
  const rot = ((c.rot ?? 0) * Math.PI) / 180;
  const dir = c.flipped ? -1 : 1;
  const rz = (dz: number): number => dz * Math.cos(rot);
  const rx = (dz: number): number => -dz * Math.sin(rot);
  const zPlus = rz(half * dir);
  const xPlus = rx(half * dir);
  return {
    plus: [c.pos[0] + xPlus, y, c.pos[2] + zPlus],
    minus: [c.pos[0] - xPlus, y, c.pos[2] - zPlus],
  };
}

/** 按走线方向（起始角 + 行/列优先）排出编号顺序，行内蛇形 */
export function orderCells(pack: Pack, type: CellType): Cell[] {
  if (pack.cells.length === 0) return [];
  const route = pack.route ?? { start: 'back-left' as const, axis: 'row' as const };
  const { px, pz } = pitch(type, pack.gap);
  const axisRow = route.axis === 'row';
  // 沿 Z 推进的叫「行」；沿 X 推进的叫「列」
  const alongKey = axisRow ? 2 : 0;
  const crossKey = axisRow ? 0 : 2;
  const alongStep = axisRow ? pz : px;
  const crossStep = axisRow ? px : pz;
  const alongBase = Math.min(...pack.cells.map((c) => c.pos[alongKey] ?? 0));
  const crossBase = Math.min(...pack.cells.map((c) => c.pos[crossKey] ?? 0));

  const fromBack = route.start === 'back-left' || route.start === 'back-right';
  const fromLeft = route.start === 'back-left' || route.start === 'front-left';
  const alongAsc = axisRow ? fromBack : fromLeft;
  const crossAsc = axisRow ? fromLeft : fromBack;

  const lines = new Map<number, Cell[]>();
  for (const c of pack.cells) {
    const k = Math.round(((c.pos[alongKey] ?? 0) - alongBase) / Math.max(1, alongStep));
    const arr = lines.get(k) ?? [];
    arr.push(c);
    lines.set(k, arr);
  }
  const keys = [...lines.keys()].sort((a, b) => (alongAsc ? a - b : b - a));
  const ordered: Cell[] = [];
  keys.forEach((k, i) => {
    const arr = (lines.get(k) ?? []).sort((a, b) => (a.pos[crossKey] ?? 0) - (b.pos[crossKey] ?? 0));
    const natural = i % 2 === 0 ? crossAsc : !crossAsc;
    if (!natural) arr.reverse();
    ordered.push(...arr);
  });
  void crossStep;
  return ordered;
}

/** 按走线方向重新编号；用户锁定的编号保留，自动号顺延跳过已被占用的号 */
export function renumber(pack: Pack, type: CellType): void {
  if (pack.cells.length === 0) return;
  const ordered = orderCells(pack, type);
  const P = Math.max(1, Math.min(pack.parallel, ordered.length));
  const used = new Set<number>();
  for (const c of ordered) if (c.lockNo) used.add(c.no);
  let next = 1;
  ordered.forEach((c, i) => {
    if (!c.lockNo) {
      while (used.has(next)) next += 1;
      c.no = next;
      used.add(next);
      next += 1;
    }
    c.flipped = pack.poleSame ? false : Math.floor(i / P) % 2 === 1;
  });
}

let seq = 0;
export function newId(prefix: string): string {
  seq += 1;
  return `${prefix}_${Date.now().toString(36)}_${seq.toString(36)}`;
}

/** 沿 X 复制：返回应新增的电芯（不含原件） */
export function buildArray(
  base: Cell,
  count: number,
  stepX: number,
): Cell[] {
  const out: Cell[] = [];
  for (let i = 1; i <= count; i += 1) {
    out.push({
      id: newId('c'),
      no: 0,
      pos: [base.pos[0] + stepX * i, base.pos[1], base.pos[2]],
      flipped: false,
      rot: base.rot,
    });
  }
  return out;
}

/** 阵列复制：axis 0=X 列 / 1=Y 层 / 2=Z 行；sign=-1 表示往负方向长。返回新增电芯（不含原包） */
export function buildArrayCells(
  pack: Pack,
  type: CellType,
  axis: 0 | 1 | 2,
  n: number,
  sign: 1 | -1 = 1,
): Cell[] {
  if (n <= 0 || pack.cells.length === 0) return [];
  const { px, pz } = pitch(type, pack.gap);
  const step = axis === 0 ? px : axis === 1 ? type.h + pack.gap : pz;
  const dir = axis === 1 ? 1 : sign;
  const edgeV = axis === 1
    ? 0
    : dir > 0
      ? Math.max(...pack.cells.map((c) => c.pos[axis] ?? 0))
      : Math.min(...pack.cells.map((c) => c.pos[axis] ?? 0));
  const slice = axis === 1
    ? pack.cells
    : pack.cells.filter((c) => Math.abs((c.pos[axis] ?? 0) - edgeV) < 1);
  const out: Cell[] = [];
  for (let i = 1; i <= n; i += 1) {
    for (const c of slice) {
      const pos: Vec3 = [c.pos[0], c.pos[1], c.pos[2]];
      pos[axis] = (pos[axis] ?? 0) + step * dir * i;
      out.push({ id: newId('c'), no: 0, pos, flipped: false, rot: c.rot });
    }
  }
  return out;
}

export function packBBox(pack: Pack, type: CellType): { min: Vec3; max: Vec3 } {
  if (pack.cells.length === 0) {
    return { min: [0, 0, 0], max: [0, type.h, type.w] };
  }
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const c of pack.cells) {
    const { dx, dz } = cellFootprint(type, c.rot);
    min[0] = Math.min(min[0], c.pos[0] - dx / 2);
    min[2] = Math.min(min[2], c.pos[2] - dz / 2);
    min[1] = Math.min(min[1], c.pos[1]);
    max[0] = Math.max(max[0], c.pos[0] + dx / 2);
    max[2] = Math.max(max[2], c.pos[2] + dz / 2);
    max[1] = Math.max(max[1], c.pos[1] + type.h);
  }
  return { min, max };
}

/** 把整包居中到约束域原点（约束域为 w×h×d，中心在原点、底面 y=0） */
export function centerPack(pack: Pack, type: CellType): void {
  if (pack.cells.length === 0) return;
  const { min, max } = packBBox(pack, type);
  const cx = (min[0] + max[0]) / 2;
  const cz = (min[2] + max[2]) / 2;
  for (const c of pack.cells) {
    c.pos[0] -= cx;
    c.pos[2] -= cz;
    c.pos[1] -= min[1];
  }
}

/** 包在仓坐标系下的包围盒 */
export function packWorldBBox(pack: Pack, type: CellType): { min: Vec3; max: Vec3 } {
  const { min, max } = packBBox(pack, type);
  return {
    min: [min[0] + pack.origin[0], min[1] + pack.origin[1], min[2] + pack.origin[2]],
    max: [max[0] + pack.origin[0], max[1] + pack.origin[1], max[2] + pack.origin[2]],
  };
}

/** 多个包的并集包围盒（仓坐标系） */
export function unionBBox(
  packs: { pack: Pack; type: CellType }[],
): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const { pack, type } of packs) {
    if (pack.cells.length === 0) continue;
    const b = packWorldBBox(pack, type);
    for (let i = 0; i < 3; i += 1) {
      min[i] = Math.min(min[i]!, b.min[i]!);
      max[i] = Math.max(max[i]!, b.max[i]!);
    }
  }
  if (min[0] === Infinity) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}

/** 把整包移到仓中心（保留 Y 分层） */
export function centerPackInEnclosure(pack: Pack, type: CellType): void {
  pack.origin = [0, 0, 0];
  centerPack(pack, type);
}
