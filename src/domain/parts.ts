import type { Cutout, Enclosure, PanelKey, Part, PartKind } from '../doc/types';
import { cutHalf } from './cutshape';

export interface PartSpec {
  label: string;
  size: [number, number];
  depth: number;
  /** 开孔形状：接插件/显示屏/熔断器多为矩形，泄压阀为圆 */
  hole: 'rect' | 'circle';
  color: string;
}

export const PART_SPECS: Record<PartKind, PartSpec> = {
  connector: { label: '高压接插件', size: [76, 56], depth: 26, hole: 'rect', color: '#cfd8e4' },
  display: { label: '显示屏', size: [110, 58], depth: 8, hole: 'rect', color: '#37d0ff' },
  fuse: { label: '熔断器', size: [64, 44], depth: 34, hole: 'rect', color: '#f0b040' },
  valve: { label: '泄压阀', size: [38, 38], depth: 14, hole: 'circle', color: '#c9d3e0' },
  breaker: { label: '断路器', size: [88, 62], depth: 40, hole: 'rect', color: '#9aa7b8' },
  switch: { label: '急停开关', size: [40, 40], depth: 20, hole: 'circle', color: '#e8683f' },
  charge: { label: '充电插座', size: [72, 72], depth: 22, hole: 'circle', color: '#2f3640' },
  label: { label: '警示贴', size: [96, 36], depth: 1, hole: 'rect', color: '#f0c020' },
};

export const PART_KINDS: PartKind[] = ['display', 'switch', 'breaker', 'charge', 'connector', 'valve', 'fuse', 'label'];

export function defaultPart(kind: PartKind, id: string, label?: string): Part {
  const spec = PART_SPECS[kind];
  return {
    id,
    kind,
    label: label ?? spec.label,
    panel: 'front',
    uv: [0, 0],
    size: [...spec.size] as [number, number],
    depth: spec.depth,
    // 警示贴是贴纸，不切钣金
    cut: kind !== 'label',
  };
}

/** 元器件在面板上的开孔（矩形略放大 0.5mm 留装配间隙） */
export function partCutout(p: Part): Cutout {
  const spec = PART_SPECS[p.kind];
  const clearance = 0.5;
  if (spec.hole === 'circle') {
    return {
      id: `cut_${p.id}`,
      partId: p.id,
      panel: p.panel,
      kind: 'circle',
      w: 0,
      h: 0,
      r: Math.max(1, Math.min(p.size[0], p.size[1]) / 2 + clearance),
      uv: [p.uv[0], p.uv[1]],
      label: p.label,
    };
  }
  return {
    id: `cut_${p.id}`,
    partId: p.id,
    panel: p.panel,
    kind: 'rect',
    w: Math.max(1, p.size[0] + clearance * 2),
    h: Math.max(1, p.size[1] + clearance * 2),
    r: 0,
    uv: [p.uv[0], p.uv[1]],
    label: p.label,
  };
}

/** 手绘开孔 + 元器件联动开孔（派生物，不入库） */
export function effectiveCutouts(enc: Enclosure): Cutout[] {
  const manual = enc.cutouts.filter((c) => !c.partId);
  const auto = (enc.parts ?? []).filter((p) => p.cut).map(partCutout);
  return [...manual, ...auto];
}

/** 元器件是否越出所在面板（返回越界量，0 表示没问题） */
export function partOverflow(enc: Enclosure, p: Part): number {
  const half: Record<Part['panel'], [number, number]> = {
    front: [enc.w / 2, enc.h / 2],
    back: [enc.w / 2, enc.h / 2],
    left: [enc.d / 2, enc.h / 2],
    right: [enc.d / 2, enc.h / 2],
    top: [enc.w / 2, enc.d / 2],
    bottom: [enc.w / 2, enc.d / 2],
  };
  const [hw, hh] = half[p.panel];
  const dx = Math.abs(p.uv[0]) + p.size[0] / 2 - hw;
  const dy = Math.abs(p.uv[1]) + p.size[1] / 2 - hh;
  return Math.max(0, dx, dy);
}

/** 开孔是否越出所在面板（返回越界量，0 表示没问题） */
export function cutoutOverflow(enc: Enclosure, c: Cutout): number {
  const half: Record<PanelKey, [number, number]> = {
    front: [enc.w / 2, enc.h / 2],
    back: [enc.w / 2, enc.h / 2],
    left: [enc.d / 2, enc.h / 2],
    right: [enc.d / 2, enc.h / 2],
    top: [enc.w / 2, enc.d / 2],
    bottom: [enc.w / 2, enc.d / 2],
  };
  const [hw, hh] = half[c.panel];
  const [hu, hv] = cutHalf(c);
  const dx = Math.abs(c.uv[0]) + hu - hw;
  const dy = Math.abs(c.uv[1]) + hv - hh;
  return Math.max(0, dx, dy);
}

/** 元器件与电芯包是否干涉（凸出部分吃掉腔体空间） */
export function partHitsBox(enc: Enclosure, p: Part, box: { min: [number, number, number]; max: [number, number, number] }): boolean {
  const hw = p.size[0] / 2;
  const hh = p.size[1] / 2;
  let a: [number, number, number];
  let b: [number, number, number];
  const W = enc.w / 2;
  const D = enc.d / 2;
  const H = enc.h;
  switch (p.panel) {
    case 'front':
      a = [p.uv[0] - hw, p.uv[1] + H / 2 - hh, D - p.depth];
      b = [p.uv[0] + hw, p.uv[1] + H / 2 + hh, D];
      break;
    case 'back':
      a = [-p.uv[0] - hw, p.uv[1] + H / 2 - hh, -D];
      b = [-p.uv[0] + hw, p.uv[1] + H / 2 + hh, -D + p.depth];
      break;
    case 'left':
      a = [-W, p.uv[1] + H / 2 - hh, -p.uv[0] - hw];
      b = [-W + p.depth, p.uv[1] + H / 2 + hh, -p.uv[0] + hw];
      break;
    case 'right':
      a = [W - p.depth, p.uv[1] + H / 2 - hh, p.uv[0] - hw];
      b = [W, p.uv[1] + H / 2 + hh, p.uv[0] + hw];
      break;
    case 'top':
      a = [p.uv[0] - hw, H - p.depth, p.uv[1] - hh];
      b = [p.uv[0] + hw, H, p.uv[1] + hh];
      break;
    default:
      a = [p.uv[0] - hw, 0, p.uv[1] - hh];
      b = [p.uv[0] + hw, p.depth, p.uv[1] + hh];
  }
  return (
    a[0] < box.max[0] && b[0] > box.min[0] &&
    a[1] < box.max[1] && b[1] > box.min[1] &&
    a[2] < box.max[2] && b[2] > box.min[2]
  );
}
