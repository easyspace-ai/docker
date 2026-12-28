import type { CellType, CollisionPair, Enclosure, Pack } from '../doc/types';
import { cellFootprint } from './layout';

interface Box {
  id: string;
  label: string;
  min: [number, number, number];
  max: [number, number, number];
  /** 圆柱电芯：按圆轮廓判干涉（AABB 会把蜂窝错列误判成重叠） */
  circ?: { x: number; z: number; r: number };
}

function cellBoxes(pack: Pack, type: CellType): Box[] {
  const [ox, oy, oz] = pack.origin;
  return pack.cells.map((c) => {
    const { dx, dz } = cellFootprint(type, c.rot);
    const box: Box = {
      id: `${pack.id}:${c.id}`,
      label: `${pack.name} #${c.no}`,
      min: [c.pos[0] - dx / 2 + ox, c.pos[1] + oy, c.pos[2] - dz / 2 + oz] as [number, number, number],
      max: [c.pos[0] + dx / 2 + ox, c.pos[1] + type.h + oy, c.pos[2] + dz / 2 + oz] as [number, number, number],
    };
    if (type.form === 'cylinder' && Math.abs(type.t - type.w) < 0.8) {
      box.circ = { x: c.pos[0] + ox, z: c.pos[2] + oz, r: Math.max(dx, dz) / 2 };
    }
    return box;
  });
}

function overlapVolume(a: Box, b: Box): { v: number; minOverlap: number } {
  const dy = Math.min(a.max[1], b.max[1]) - Math.max(a.min[1], b.min[1]);
  if (dy <= 0.05) return { v: 0, minOverlap: 0 };
  // 两颗都是圆柱：按圆的间距算（错列排布 AABB 必然相交，但实际不碰）
  if (a.circ && b.circ) {
    const d = Math.hypot(a.circ.x - b.circ.x, a.circ.z - b.circ.z);
    const pen = a.circ.r + b.circ.r - d;
    if (pen <= 0.05) return { v: 0, minOverlap: 0 };
    return { v: pen * pen * dy, minOverlap: Math.min(pen, dy) };
  }
  const dx = Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0]);
  const dz = Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]);
  if (dx <= 0.05 || dz <= 0.05) return { v: 0, minOverlap: 0 };
  return { v: dx * dy * dz, minOverlap: Math.min(dx, dy, dz) };
}

/** 电芯-电芯（含跨包）、电芯包-箱体壁 干涉检查 */
export function checkCollisions(packs: { pack: Pack; type: CellType }[], enc: Enclosure): CollisionPair[] {
  const out: CollisionPair[] = [];
  const boxes = packs.flatMap(({ pack, type }) => cellBoxes(pack, type));
  if (boxes.length === 0) return out;
  // 空间哈希（按 Z 分桶）减少 O(n²)
  const bucket = new Map<number, number[]>();
  const size = 220;
  boxes.forEach((b, i) => {
    const k0 = Math.floor(b.min[2] / size);
    const k1 = Math.floor(b.max[2] / size);
    for (let k = k0; k <= k1; k += 1) {
      const arr = bucket.get(k) ?? [];
      arr.push(i);
      bucket.set(k, arr);
    }
  });
  const seen = new Set<string>();
  for (const arr of bucket.values()) {
    for (let i = 0; i < arr.length; i += 1) {
      for (let j = i + 1; j < arr.length; j += 1) {
        const a = arr[i]!;
        const b = arr[j]!;
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const { v, minOverlap } = overlapVolume(boxes[a]!, boxes[b]!);
        if (v > 0) {
          out.push({
            aId: boxes[a]!.id,
            aLabel: boxes[a]!.label,
            bId: boxes[b]!.id,
            bLabel: boxes[b]!.label,
            overlap: Number(minOverlap.toFixed(2)),
            ids: [boxes[a]!.id.split(':')[1]!, boxes[b]!.id.split(':')[1]!],
          });
        }
      }
    }
  }

  const hw = enc.w / 2;
  const hd = enc.d / 2;
  const walls: { key: string; label: string; over: (b: { min: number[]; max: number[] }) => number }[] = [
    { key: 'left', label: '箱体左壁', over: (b) => -hw - b.min[0]! },
    { key: 'right', label: '箱体右壁', over: (b) => b.max[0]! - hw },
    { key: 'front', label: '箱体前壁', over: (b) => -hd - b.min[2]! },
    { key: 'back', label: '箱体后壁', over: (b) => b.max[2]! - hd },
    { key: 'top', label: '箱体顶面', over: (b) => b.max[1]! - enc.h },
    { key: 'bottom', label: '箱体底面', over: (b) => -b.min[1]! },
  ];
  for (const { pack, type } of packs) {
    const [ox, oy, oz] = pack.origin;
    for (const w of walls) {
      const hit: string[] = [];
      let worst = 0;
      for (const c of pack.cells) {
        const { dx, dz } = cellFootprint(type, c.rot);
        const min = [c.pos[0] - dx / 2 + ox, c.pos[1] + oy, c.pos[2] - dz / 2 + oz];
        const max = [c.pos[0] + dx / 2 + ox, c.pos[1] + type.h + oy, c.pos[2] + dz / 2 + oz];
        const o = w.over(boxesLike(min, max));
        if (o > 0.05) {
          hit.push(c.id);
          if (o > worst) worst = o;
        }
      }
      if (hit.length > 0) {
        out.push({
          aId: `${pack.id}:${hit[0]}`,
          aLabel: `#${pack.cells.find((c) => c.id === hit[0])?.no ?? '?'}`,
          bId: 'enclosure',
          bLabel: w.label,
          overlap: Number(worst.toFixed(2)),
          ids: hit,
        });
      }
    }
  }
  return out;
}

/** 交给壁面判定的最小盒（只用到 min/max 两项） */
function boxesLike(min: number[], max: number[]): { min: number[]; max: number[] } {
  return { min, max };
}
