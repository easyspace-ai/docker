import type { CellType, Cutout, Enclosure, ExtSide, Flat, FlatPanel, Pack, PanelKey, Vec2 } from '../doc/types';
import { unionBBox } from './layout';
import { cutLoop } from './cutshape';

export interface PackRef {
  pack: Pack;
  type: CellType;
}

export interface Rect2 { x0: number; x1: number; z0: number; z1: number }

export interface Bays {
  main: Rect2;
  ext: Rect2 | null;
  /** 扩展仓中心（世界坐标） */
  extCenter: [number, number] | null;
}

const SIDE_PANEL: Record<ExtSide, PanelKey> = { px: 'right', nx: 'left', pz: 'front', nz: 'back' };
export const EXT_SIDE_LABEL: Record<ExtSide, string> = {
  pz: '前面（+Z）',
  nz: '后面（−Z）',
  px: '右侧（+X）',
  nx: '左侧（−X）',
};

/** 主箱 + 扩展仓的顶视矩形（世界坐标，与电芯包同一坐标系） */
export function bays(enc: Enclosure): Bays {
  const W = enc.w;
  const D = enc.d;
  const main: Rect2 = { x0: -W / 2, x1: W / 2, z0: -D / 2, z1: D / 2 };
  const e = enc.ext;
  if (!e || !e.enabled || e.w <= 0 || e.d <= 0) return { main, ext: null, extCenter: null };
  const w = Math.min(e.w, e.side === 'px' || e.side === 'nx' ? D : W);
  const d = Math.min(e.d, 4000);
  if (e.side === 'pz' || e.side === 'nz') {
    const x1 = e.align === 'center' ? w / 2 : W / 2;
    const x0 = x1 - w;
    if (e.side === 'pz') {
      return { main, ext: { x0, x1, z0: D / 2, z1: D / 2 + d }, extCenter: [(x0 + x1) / 2, D / 2 + d / 2] };
    }
    return { main, ext: { x0, x1, z0: -D / 2 - d, z1: -D / 2 }, extCenter: [(x0 + x1) / 2, -D / 2 - d / 2] };
  }
  const z1 = e.align === 'center' ? w / 2 : D / 2;
  const z0 = z1 - w;
  if (e.side === 'px') {
    return { main, ext: { x0: W / 2, x1: W / 2 + d, z0, z1 }, extCenter: [W / 2 + d / 2, (z0 + z1) / 2] };
  }
  return { main, ext: { x0: -W / 2 - d, x1: -W / 2, z0, z1 }, extCenter: [-W / 2 - d / 2, (z0 + z1) / 2] };
}

/** 扩展仓对应被打开的主箱面板 */
export function extPanelKey(enc: Enclosure): PanelKey | null {
  return enc.ext?.enabled ? SIDE_PANEL[enc.ext.side] : null;
}

export interface Fit {
  left: number;
  right: number;
  bottom: number;
  top: number;
  front: number;
  back: number;
  ok: boolean;
  /** 干涉量（>0 表示超出），单位 mm */
  overflow: { left: number; right: number; top: number; front: number; back: number; bottom: number };
}

/** 包的 XZ 外接矩形（世界坐标） */
function packBBoxInWorld(pack: Pack, type: CellType): Rect2 {
  const [ox, , oz] = pack.origin;
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const c of pack.cells) {
    const swap = c.rot === 90 || c.rot === 270;
    const dx = swap ? type.w : type.t;
    const dz = swap ? type.t : type.w;
    x0 = Math.min(x0, c.pos[0] - dx / 2 + ox);
    x1 = Math.max(x1, c.pos[0] + dx / 2 + ox);
    z0 = Math.min(z0, c.pos[2] - dz / 2 + oz);
    z1 = Math.max(z1, c.pos[2] + dz / 2 + oz);
  }
  if (!Number.isFinite(x0)) return { x0: pack.origin[0], x1: pack.origin[0], z0: pack.origin[2], z1: pack.origin[2] };
  return { x0, x1, z0, z1 };
}

/** 多个包一起判断是否能放进仓内 */
export function fitCheck(enc: Enclosure, packs: PackRef[]): Fit {
  const { min, max } = unionBBox(packs);
  const hw = enc.w / 2;
  const hd = enc.d / 2;
  const bs = bays(enc);
  if (bs.ext) {
    // 异形仓：每个包必须整体落在主箱或扩展仓的矩形里
    let ok = max[1] <= enc.h + 1e-6 && min[1] >= -1e-6;
    let over = 0;
    for (const { pack, type } of packs) {
      const b = packBBoxInWorld(pack, type);
      const inMain = b.x0 >= bs.main.x0 - 1e-6 && b.x1 <= bs.main.x1 + 1e-6 && b.z0 >= bs.main.z0 - 1e-6 && b.z1 <= bs.main.z1 + 1e-6;
      const ext = bs.ext;
      const inExt = b.x0 >= ext.x0 - 1e-6 && b.x1 <= ext.x1 + 1e-6 && b.z0 >= ext.z0 - 1e-6 && b.z1 <= ext.z1 + 1e-6;
      if (!inMain && !inExt) {
        ok = false;
        over = Math.max(over, 1);
      }
    }
    const overflow = {
      left: min[0] < bs.main.x0 ? -min[0] + bs.main.x0 : 0,
      right: max[0] > bs.main.x1 ? max[0] - bs.main.x1 : 0,
      front: min[2] < bs.main.z0 ? -min[2] + bs.main.z0 : 0,
      back: max[2] > bs.main.z1 ? max[2] - bs.main.z1 : 0,
      bottom: Math.max(0, -min[1]),
      top: Math.max(0, max[1] - enc.h),
    };
    return {
      left: min[0] + hw,
      right: hw - max[0],
      front: min[2] + hd,
      back: hd - max[2],
      bottom: min[1],
      top: enc.h - max[1],
      ok,
      overflow,
    };
  }
  // 六向剩余间隙，>0 表示在仓内有这么多空，<0 表示已经穿墙
  const left = min[0] + hw;
  const right = hw - max[0];
  const front = min[2] + hd;
  const back = hd - max[2];
  const bottom = min[1];
  const top = enc.h - max[1];
  const overflow = {
    left: Math.max(0, -left),
    right: Math.max(0, -right),
    front: Math.max(0, -front),
    back: Math.max(0, -back),
    bottom: Math.max(0, -bottom),
    top: Math.max(0, -top),
  };
  const ok =
    overflow.left === 0 && overflow.right === 0 && overflow.front === 0 && overflow.back === 0 &&
    overflow.top === 0 && overflow.bottom === 0;
  return { left, right, bottom, top, front, back, ok, overflow };
}

/** 自动收紧箱体到「电芯包外廓 + 间隙」 */
export function autoFitEnclosure(enc: Enclosure, packs: PackRef[]): Enclosure {
  const { min, max } = unionBBox(packs);
  const c = enc.clearance;
  return {
    ...enc,
    w: Math.max(40, Math.round(max[0] - min[0] + c.left + c.right)),
    d: Math.max(40, Math.round(max[2] - min[2] + c.front + c.back)),
    h: Math.max(40, Math.round(max[1] - min[1] + c.top + c.bottom)),
  };
}

const PANEL_ORDER: PanelKey[] = ['back', 'bottom', 'front', 'left', 'right', 'top'];

/** 折弯补偿量 ba = (π/2)(r + K·t)：每道 90° 折弯在展开图上多出的料长 */
export function bendAllowance(enc: Enclosure): number {
  const b = enc.bend ?? { r: 0, k: 0 };
  const r = Math.max(0, b.r);
  const k = Math.min(0.5, Math.max(0, b.k));
  const t = Math.max(0.1, enc.wall);
  return (Math.PI / 2) * (r + k * t);
}

/**
 * 生成展开图（十字形排布）
 * 相邻面板之间留出折弯补偿带 A = (π/2)(r + K·t)，因此展开尺寸比「净内腔」大 2A（宽）/ 3A（高）。
 * A = 0 时与不考虑补偿的净展开完全一致。
 */
export function unfold(enc: Enclosure, cutouts: Cutout[]): Flat {
  const W = enc.w;
  const H = enc.h;
  const D = enc.d;
  const A = bendAllowance(enc);

  const x0 = H + A; // 中间竖条左边
  const yBack0 = 0;
  const yBack1 = H;
  const yBot0 = yBack1 + A;
  const yBot1 = yBot0 + D;
  const yFront0 = yBot1 + A;
  const yFront1 = yFront0 + H;
  const yTop0 = yFront1 + A;
  const yTop1 = yTop0 + D;
  const xRight0 = x0 + W + A;

  const panels: FlatPanel[] = [
    { key: 'back', x: x0, y: yBack0, w: W, h: H },
    { key: 'bottom', x: x0, y: yBot0, w: W, h: D },
    { key: 'front', x: x0, y: yFront0, w: W, h: H },
    { key: 'top', x: x0, y: yTop0, w: W, h: D },
    { key: 'left', x: 0, y: yBot0, w: H, h: D },
    { key: 'right', x: xRight0, y: yBot0, w: H, h: D },
  ];
  const byKey = new Map<PanelKey, FlatPanel>(panels.map((p) => [p.key, p]));

  const outline: Vec2[] = [
    [x0, yBack0],
    [x0 + W, yBack0],
    [x0 + W, yBot0],
    [xRight0 + H, yBot0],
    [xRight0 + H, yBot1],
    [x0 + W, yBot1],
    [x0 + W, yTop1],
    [x0, yTop1],
    [x0, yBot1],
    [0, yBot1],
    [0, yBot0],
    [x0, yBot0],
  ];

  const bends: { a: Vec2; b: Vec2 }[] = [
    { a: [x0, yBack1 + A / 2], b: [x0 + W, yBack1 + A / 2] },
    { a: [x0, yBot1 + A / 2], b: [x0 + W, yBot1 + A / 2] },
    { a: [x0, yFront1 + A / 2], b: [x0 + W, yFront1 + A / 2] },
    { a: [H + A / 2, yBot0], b: [H + A / 2, yBot1] },
    { a: [x0 + W + A / 2, yBot0], b: [x0 + W + A / 2, yBot1] },
  ];

  const holes: Vec2[][] = [];
  for (const c of cutouts) {
    const p = byKey.get(c.panel);
    if (!p) continue;
    const cx = p.x + p.w / 2 + c.uv[0];
    const cy = p.y + p.h / 2 + c.uv[1];
    holes.push(cutLoop(c).map((q) => [cx + q[0], cy + q[1]] as Vec2));
  }

  return {
    title: '主箱',
    panels,
    outline: [outline],
    bends,
    holes,
    bbox: { w: 2 * H + W + 2 * A, h: 2 * H + 2 * D + 3 * A },
  };
}

/** 扩展仓展开图（T 形四面板：底 + 两侧 + 外面） */
/**
 * 展开图上叠电芯参考线：底板上画每颗电芯的俯视轮廓（t × w），折弯后能直接核对电芯落位。
 * 只做参考，不进 outline / holes，不影响切割。
 */
export function cellRefs(
  flat: Flat,
  enc: Enclosure,
  cells: { x: number; z: number; t: number; w: number; h: number; rot: number }[],
): Vec2[][] {
  const out: Vec2[][] = [];
  const panel = (key: PanelKey) => flat.panels.find((p) => p.key === key);
  const bot = panel('bottom');
  if (bot && cells.length > 0) {
    // 底板局部坐标：u = X + W/2（left 在 u=0 侧），v = Z + D/2（back 在 v=0 侧）
    for (const c of cells) {
      const t = c.rot % 180 === 0 ? c.t : c.w;
      const w = c.rot % 180 === 0 ? c.w : c.t;
      const u0 = bot.x + (c.x - t / 2) + enc.w / 2;
      const u1 = bot.x + (c.x + t / 2) + enc.w / 2;
      const v0 = bot.y + (c.z - w / 2) + enc.d / 2;
      const v1 = bot.y + (c.z + w / 2) + enc.d / 2;
      out.push([[u0, v0], [u1, v0], [u1, v1], [u0, v1], [u0, v0]]);
    }
  }
  return out;
}

export function unfoldExt(enc: Enclosure): Flat | null {
  const e = enc.ext;
  const bs = bays(enc);
  if (!e || !bs.ext) return null;
  const Wb = bs.ext.x1 - bs.ext.x0;
  const Db = bs.ext.z1 - bs.ext.z0;
  const H = enc.h;
  const A = bendAllowance(enc);

  const x0 = H + A;
  const xRight = H + 2 * A + Wb;
  const yA = A;
  const yB = A + Db;
  const yTop0 = yB + A;
  const yTop1 = yTop0 + H;

  const panels: FlatPanel[] = [
    { key: 'bottom', x: x0, y: yA, w: Wb, h: Db },
    { key: 'top', label: '外侧板', x: x0, y: yTop0, w: Wb, h: H },
    { key: 'left', x: 0, y: yA, w: H, h: Db },
    { key: 'right', x: xRight, y: yA, w: H, h: Db },
  ];

  const outline: Vec2[] = [
    [0, yA],
    [xRight + H, yA],
    [xRight + H, yB],
    [x0 + Wb, yB],
    [x0 + Wb, yTop1],
    [x0, yTop1],
    [x0, yB],
    [0, yB],
  ];

  const bends = [
    { a: [H + A / 2, yA] as Vec2, b: [H + A / 2, yB] as Vec2 },
    { a: [x0 + Wb + A / 2, yA] as Vec2, b: [x0 + Wb + A / 2, yB] as Vec2 },
    { a: [x0, yB + A / 2] as Vec2, b: [x0 + Wb, yB + A / 2] as Vec2 },
  ];

  return {
    title: '扩展仓',
    panels,
    outline: [outline],
    bends,
    holes: [],
    bbox: { w: xRight + H, h: yTop1 },
    notes: [
      `扩展仓 ${Math.round(Wb)} × ${Math.round(Db)} × ${Math.round(H)} mm（内腔）`,
      '与主箱拼焊：主箱对应面需开通过孔，焊后打磨',
    ],
  };
}

/** 全部展开件（主箱 + 可选扩展仓） */
export function unfoldParts(enc: Enclosure, cutouts: Cutout[]): Flat[] {
  const main = unfold(enc, cutouts);
  const openKey = extPanelKey(enc);
  const bs = bays(enc);
  if (openKey && bs.ext) {
    const e = enc.ext;
    const w = Math.round(bs.ext.x1 - bs.ext.x0);
    main.notes = [
      ...(main.notes ?? []),
      `与扩展仓拼焊：${PANEL_LABEL[openKey]}开 ${w} × ${Math.round(enc.h)} mm 通过孔`,
      e.align === 'center' ? '扩展仓居中（T 型仓）' : '扩展仓贴角（L 型仓）',
    ];
  }
  const ext = unfoldExt(enc);
  return ext ? [main, ext] : [main];
}

export const PANEL_LABEL: Record<PanelKey, string> = {
  top: '顶面（盖板）',
  bottom: '底面',
  left: '左侧',
  right: '右侧',
  front: '前面',
  back: '后面',
};

export { PANEL_ORDER };
