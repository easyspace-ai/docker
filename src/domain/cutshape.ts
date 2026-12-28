import type { Cutout, Vec2 } from '../doc/types';

/**
 * 开孔形状的唯一来源：3D 打孔、展开图、DXF、2D 预览、拖动包围盒都从这里取轮廓。
 * 所有轮廓均为「以面板局部原点为 0 的局部坐标」，调用方再加上 uv 偏移。
 *
 * 支持 4 种：
 * - rect   矩形（w/h）
 * - rrect  圆角矩形（w/h + 圆角半径 cr）
 * - circle 圆孔（r）
 * - poly   自定义多边形（poly 顶点，顺序排列，自动闭合）
 */

const MIN_HALF = 0.5;

export function cutHalf(c: Cutout): Vec2 {
  if (c.kind === 'circle') {
    const r = Math.max(MIN_HALF, c.r);
    return [r, r];
  }
  if (c.kind === 'poly') {
    const pts = c.poly ?? [];
    if (pts.length < 3) return [Math.max(MIN_HALF, c.w / 2), Math.max(MIN_HALF, c.h / 2)];
    let mu = 0;
    let mv = 0;
    for (const p of pts) {
      mu = Math.max(mu, Math.abs(p[0]));
      mv = Math.max(mv, Math.abs(p[1]));
    }
    return [Math.max(MIN_HALF, mu), Math.max(MIN_HALF, mv)];
  }
  return [Math.max(MIN_HALF, c.w / 2), Math.max(MIN_HALF, c.h / 2)];
}

function rectLoop(hw: number, hh: number): Vec2[] {
  return [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ];
}

function roundRectLoop(hw: number, hh: number, cr: number): Vec2[] {
  const r = Math.max(0, Math.min(cr, Math.min(hw, hh)));
  if (r < 0.05) return rectLoop(hw, hh);
  const seg = 6;
  const out: Vec2[] = [];
  const corners: Array<[number, number, number]> = [
    [hw - r, hh - r, 0],
    [-hw + r, hh - r, Math.PI / 2],
    [-hw + r, -hh + r, Math.PI],
    [hw - r, -hh + r, Math.PI * 1.5],
  ];
  for (const [cu, cv, a0] of corners) {
    for (let i = 0; i <= seg; i += 1) {
      const a = a0 + (i / seg) * (Math.PI / 2);
      out.push([cu + Math.cos(a) * r, cv + Math.sin(a) * r]);
    }
  }
  return out;
}

export function cutLoop(c: Cutout): Vec2[] {
  if (c.kind === 'circle') {
    const r = Math.max(MIN_HALF, c.r);
    const seg = c.r > 60 ? 64 : 48;
    const out: Vec2[] = [];
    for (let i = 0; i < seg; i += 1) {
      const a = (i / seg) * Math.PI * 2;
      out.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    return out;
  }
  if (c.kind === 'poly') {
    const pts = (c.poly ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (pts.length >= 3) return pts.map((p) => [p[0], p[1]] as Vec2);
    return rectLoop(Math.max(MIN_HALF, c.w / 2), Math.max(MIN_HALF, c.h / 2));
  }
  const hw = Math.max(MIN_HALF, c.w / 2);
  const hh = Math.max(MIN_HALF, c.h / 2);
  if (c.kind === 'rrect') return roundRectLoop(hw, hh, c.cr ?? 0);
  return rectLoop(hw, hh);
}

/** 轮廓平移到面板局部坐标（相对面板中心） */
export function cutLoopAt(c: Cutout): Vec2[] {
  return cutLoop(c).map((p) => [p[0] + c.uv[0], p[1] + c.uv[1]] as Vec2);
}

/** 开孔形状的中文名，面板与提示条共用 */
export const CUT_KIND_LABEL: Record<Cutout['kind'], string> = {
  rect: '矩形',
  rrect: '圆角矩形',
  circle: '圆孔',
  poly: '多边形',
};

/** 切换形状时把尺寸/顶点搬过去，避免切出 0 尺寸的孔 */
export function retargetCut(c: Cutout, kind: Cutout['kind']): Partial<Cutout> {
  if (kind === c.kind) return {};
  const half = cutHalf(c);
  if (kind === 'circle') return { kind, r: Math.max(1, Math.round(Math.max(half[0], half[1]) * 10) / 10) };
  if (kind === 'poly') {
    // 转多边形时不要照抄几十个离散点：圆孔取 12 边形近似，其余先给一个四点矩形，再用「L 形 / 梯形」重排
    const r = (v: number) => Math.round(v * 10) / 10;
    if (c.kind === 'circle') {
      const rr = Math.max(MIN_HALF, c.r);
      const n = 12;
      const pts: Vec2[] = [];
      for (let i = 0; i < n; i += 1) {
        const a = (i / n) * Math.PI * 2;
        pts.push([r(Math.cos(a) * rr), r(Math.sin(a) * rr)]);
      }
      return { kind, poly: pts };
    }
    const [hu, hv] = half;
    return { kind, poly: [[-r(hu), -r(hv)], [r(hu), -r(hv)], [r(hu), r(hv)], [-r(hu), r(hv)]] };
  }
  const w = Math.max(1, Math.round(half[0] * 20) / 10);
  const h = Math.max(1, Math.round(half[1] * 20) / 10);
  if (kind === 'rrect') return { kind, w, h, cr: Math.max(1, Math.round(Math.min(w, h) * 0.15)) };
  return { kind, w, h };
}

/* ---------- 多边形开孔的顶点编辑（纯函数，UI 直接调用） ---------- */

function currentPts(c: Cutout): Vec2[] {
  const pts = c.poly ?? [];
  if (pts.length >= 3) return pts.map((p) => [p[0], p[1]] as Vec2);
  return cutLoop(c);
}

export function setPolyPoint(c: Cutout, i: number, axis: 0 | 1, val: number): Vec2[] {
  const pts = currentPts(c);
  if (i < 0 || i >= pts.length) return pts;
  const out = pts.map((p) => [p[0], p[1]] as Vec2);
  out[i][axis] = val;
  return out;
}

export function removePolyPoint(c: Cutout, i: number): Vec2[] {
  const pts = currentPts(c);
  if (pts.length <= 3) return pts;
  return pts.filter((_, k) => k !== i);
}

/** 在最远的那条边的中点插入一个顶点，方便把方形扩成 L / 异形 */
export function appendPolyPoint(c: Cutout): Vec2[] {
  const pts = currentPts(c);
  let best = 0;
  let bestLen = -1;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > bestLen) {
      bestLen = len;
      best = i;
    }
  }
  const a = pts[best];
  const b = pts[(best + 1) % pts.length];
  const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const out = pts.slice();
  out.splice(best + 1, 0, mid);
  return out;
}

export type PolyPreset = 'box' | 'L' | 'trap';

/** 用当前宽高重排成常见异形轮廓（相对孔心的局部坐标） */
export function polyPreset(kind: PolyPreset, c: Cutout): Vec2[] {
  const [hu, hv] = [Math.max(1, c.w / 2 || cutHalf(c)[0]), Math.max(1, c.h / 2 || cutHalf(c)[1])];
  const r = (v: number) => Math.round(v * 10) / 10;
  if (kind === 'L') {
    const cutU = r(hu * 0.35);
    const cutV = r(hv * 0.4);
    return [
      [-hu, -hv],
      [hu, -hv],
      [hu, hv - cutV],
      [-hu + cutU, hv - cutV],
      [-hu + cutU, hv],
      [-hu, hv],
    ];
  }
  if (kind === 'trap') {
    const t = r(hu * 0.4);
    return [
      [-hu + t, -hv],
      [hu - t, -hv],
      [hu, hv],
      [-hu, hv],
    ];
  }
  return [
    [-hu, -hv],
    [hu, -hv],
    [hu, hv],
    [-hu, hv],
  ];
}
