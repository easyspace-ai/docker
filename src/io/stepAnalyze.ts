import type { RawMesh } from './meshTypes';

export interface PartStat {
  size: [number, number, number];
  center: [number, number, number];
  tris: number;
}

export interface SizeCluster {
  size: [number, number, number];
  count: number;
  centers: [number, number, number][];
}

/** 从 STEP / STL 里猜出来的电芯阵列（坐标沿用导入文件的坐标系） */
export interface CellGuess {
  shape: 'cyl' | 'box';
  /** 我们的约定：X=厚度(堆叠) Y=高 Z=宽 */
  t: number;
  w: number;
  h: number;
  /** 圆柱时的直径 */
  d?: number;
  count: number;
  cols: number;
  rows: number;
  layers: number;
  pitch: [number, number, number];
}

export interface StepReport {
  bbox: { min: [number, number, number]; max: [number, number, number]; size: [number, number, number] };
  meshCount: number;
  triCount: number;
  parts: PartStat[];
  clusters: SizeCluster[];
  cells: CellGuess | null;
  /** 建议的箱体内腔（按外廓 + 余量） */
  box: { w: number; h: number; d: number };
}

const r1 = (v: number): number => Math.round(v * 10) / 10;

function meshStat(m: RawMesh): PartStat {
  const p = m.position;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = p[i + a]!;
      if (v < min[a]!) min[a] = v;
      if (v > max[a]!) max[a] = v;
    }
  }
  const tris = (m.index ? m.index.length : p.length / 3) / 3;
  return {
    size: [r1(max[0]! - min[0]!), r1(max[1]! - min[1]!), r1(max[2]! - min[2]!)],
    center: [r1((min[0]! + max[0]!) / 2), r1((min[1]! + max[1]!) / 2), r1((min[2]! + max[2]!) / 2)],
    tris,
  };
}

const sameSize = (a: readonly number[], b: readonly number[], tol = 1.5): boolean =>
  Math.abs(a[0]! - b[0]!) <= tol && Math.abs(a[1]! - b[1]!) <= tol && Math.abs(a[2]! - b[2]!) <= tol;

function clusterParts(parts: PartStat[]): SizeCluster[] {
  const out: SizeCluster[] = [];
  for (const p of parts) {
    const hit = out.find((c) => sameSize(c.size, p.size));
    if (hit) {
      hit.count += 1;
      hit.centers.push(p.center);
    } else {
      out.push({ size: [...p.size] as [number, number, number], count: 1, centers: [p.center] });
    }
  }
  return out.sort((a, b) => b.count - a.count);
}

const uniq = (vals: number[], tol = 1.2): number[] => {
  const s = [...vals].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of s) {
    if (out.length === 0 || v - out[out.length - 1]! > tol) out.push(v);
  }
  return out;
};

const medianPitch = (vals: Array<[number, number, number]>, axis: number): number => {
  const s = [...new Set(vals.map((c) => c[axis]))].sort((a, b) => a - b);
  const ds: number[] = [];
  for (let i = 1; i < s.length; i++) ds.push(s[i]! - s[i - 1]!);
  if (ds.length === 0) return 0;
  ds.sort((a, b) => a - b);
  return r1(ds[Math.floor(ds.length / 2)]!);
};

/** 把一组同尺寸零件判成「阵列单体」——尺寸合理 + 中心点成规则网格 */
function guessArray(cl: SizeCluster): CellGuess | null {
  const [sx, sy, sz] = cl.size;
  const dims = [sx, sy, sz];
  const lo = Math.min(...dims);
  const hi = Math.max(...dims);
  if (cl.count < 4) return null;
  if (lo < 6 || hi > 260) return null;
  if (hi / Math.max(1e-6, lo) < 1.15) return null;
  const nx = uniq(cl.centers.map((c) => c[0])).length;
  const ny = uniq(cl.centers.map((c) => c[1])).length;
  const nz = uniq(cl.centers.map((c) => c[2])).length;
  const grid = nx * ny * nz;
  // 允许多出 10% 的空位（阵列中间缺件）
  if (grid < cl.count || grid > cl.count * 1.4) return null;
  if (Math.max(nx, ny, nz) < 2) return null;
  // 截面两向要接近（圆柱 / 方形壳），轴向明显更长
  const pairs: Array<[number, number]> = [
    [sx, sy],
    [sy, sz],
    [sx, sz],
  ];
  let best: [number, number] | null = null;
  for (const [a, b] of pairs) {
    if (Math.abs(a - b) / Math.max(a, b) < 0.16) best = [a, b];
  }
  if (!best) return null;
  const section = (best[0] + best[1]) / 2;
  if (hi < section * 1.2) return null;
  // 轴向 = 最长那一向
  return {
    shape: Math.abs(best[0] - best[1]) / Math.max(best[0], best[1]) < 0.06 ? 'cyl' : 'box',
    t: r1(sx),
    w: r1(sz),
    h: r1(sy),
    d: r1(section),
    count: cl.count,
    cols: nx,
    rows: nz,
    layers: ny,
    pitch: [medianPitch(cl.centers, 0), medianPitch(cl.centers, 1), medianPitch(cl.centers, 2)] as [number, number, number],
  };
}

export function analyzeMeshes(meshes: RawMesh[]): StepReport {
  const parts = meshes.map(meshStat);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let triCount = 0;
  for (const p of parts) {
    triCount += p.tris;
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a]!, p.center[a]! - p.size[a]! / 2);
      max[a] = Math.max(max[a]!, p.center[a]! + p.size[a]! / 2);
    }
  }
  const size: [number, number, number] = [r1(max[0]! - min[0]!), r1(max[1]! - min[1]!), r1(max[2]! - min[2]!)];
  const clusters = clusterParts(parts);
  let cells: CellGuess | null = null;
  for (const c of clusters) {
    const g = guessArray(c);
    if (g && (!cells || g.count > cells.count)) cells = g;
  }
  return {
    bbox: {
      min: [r1(min[0]!), r1(min[1]!), r1(min[2]!)],
      max: [r1(max[0]!), r1(max[1]!), r1(max[2]!)],
      size,
    },
    meshCount: meshes.length,
    triCount,
    parts,
    clusters,
    cells,
    // 箱体内腔：X/Z 各留 3mm，Y 上 10 下 2（与默认余量一致）
    box: { w: r1(size[0] + 6), h: r1(size[1] + 12), d: r1(size[2] + 6) },
  };
}
