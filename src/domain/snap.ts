/**
 * 板面内拖动的吸附（对齐视频「元器件 / 开孔靠近面、边会自动吸住」）
 *
 * 坐标约定与 Cutout.uv / Part.uv 一致：以面板中心为原点，u 沿板宽、v 沿板高，单位 mm。
 * 吸附目标只有三类「有物理意义」的位置：
 *   · 中线（u=0 / v=0）—— 元器件居中、开孔对中
 *   · 贴边（u=±(W/2-half)、v=±(H/2-half)）—— 顶到板边、留半宽
 * 不吸附到「任意整数」，避免拖动时被吸成机械的格子感。
 */

export type SnapAxis = 'u' | 'v';
export type SnapHit = 'u-center' | 'u-min' | 'u-max' | 'v-center' | 'v-min' | 'v-max';

export interface SnapResult {
  uv: [number, number];
  hits: SnapHit[];
}

const near = (value: number, target: number, tol: number): boolean => Math.abs(value - target) <= tol;

/**
 * 给一次拖动结果做吸附。
 * @param u 当前 u（mm）
 * @param v 当前 v（mm）
 * @param half 被拖物体在板面内的半尺寸（开孔用包围盒半尺寸，元器件用 size/2）
 * @param w 面板宽（mm）
 * @param h 面板高（mm）
 * @param tol 吸附阈值（mm），默认 4
 */
export function snapPanelUV(
  u: number,
  v: number,
  half: [number, number],
  w: number,
  h: number,
  tol = 4,
): SnapResult {
  const uMax = Math.max(0, w / 2 - half[0]);
  const vMax = Math.max(0, h / 2 - half[1]);
  const hits: SnapHit[] = [];

  let su = u;
  if (near(u, 0, tol)) {
    su = 0;
    hits.push('u-center');
  } else if (near(u, -uMax, tol)) {
    su = -uMax;
    hits.push('u-min');
  } else if (near(u, uMax, tol)) {
    su = uMax;
    hits.push('u-max');
  }

  let sv = v;
  if (near(v, 0, tol)) {
    sv = 0;
    hits.push('v-center');
  } else if (near(v, -vMax, tol)) {
    sv = -vMax;
    hits.push('v-min');
  } else if (near(v, vMax, tol)) {
    sv = vMax;
    hits.push('v-max');
  }

  return { uv: [su, sv], hits };
}

/** 吸附提示文案：告诉用户「吸到了哪条线」 */
export function snapLabel(hits: SnapHit[]): string {
  const map: Record<SnapHit, string> = {
    'u-center': '水平居中',
    'u-min': '贴左侧',
    'u-max': '贴右侧',
    'v-center': '垂直居中',
    'v-min': '贴下边',
    'v-max': '贴上边',
  };
  return hits.map((h) => map[h]).join(' + ');
}
