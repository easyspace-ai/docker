/** 参考件（导入的 STEP/STL/GLB）对位计算：纯函数，便于测试 */

export type Size3 = [number, number, number];

/** 绕 Y 轴按 90° 步进旋转后，X/Z 尺寸互换 */
export function rotatedSize(size: Size3, rot: number, scale = 1): Size3 {
  const r = ((Math.round(rot / 90) * 90) % 360 + 360) % 360;
  const crossed = r === 90 || r === 270;
  const k = (v: number): number => Math.round(v * scale * 10) / 10;
  return crossed ? [k(size[2]), k(size[1]), k(size[0])] : [k(size[0]), k(size[1]), k(size[2])];
}

/** 把当前尺寸的某轴对齐到 target，返回新的整体缩放系数 */
export function alignScale(cur: Size3, axis: 0 | 1 | 2, target: number): number {
  const c = cur[axis];
  if (!(c > 0.01) || !(target > 0)) return 1;
  return target / c;
}
