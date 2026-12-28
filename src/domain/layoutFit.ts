/** 阵列自动排布：给定电芯数与可用内腔，选一个「装得下、浪费少、形状贴合」的 cols×rows */

export interface FitGrid {
  cols: number;
  rows: number;
  /** 阵列是否恰好装满（cols×rows === count） */
  exact: boolean;
  /** 阵列占用的 X / Z 尺寸（mm） */
  usedW: number;
  usedD: number;
  /** 是否能整体塞进可用空间 */
  fits: boolean;
}

/**
 * @param count  电芯总数
 * @param pitchX 列方向节距（电芯宽 + 间隙）
 * @param pitchZ 行方向节距（电芯深 + 间隙）
 * @param availX 可用内腔宽 / availZ 可用内腔深
 */
export function bestGrid(count: number, pitchX: number, pitchZ: number, availX: number, availZ: number): FitGrid {
  const n = Math.max(1, Math.round(count));
  const px = Math.max(0.1, pitchX);
  const pz = Math.max(0.1, pitchZ);
  const ax = Math.max(px, availX);
  const az = Math.max(pz, availZ);
  const targetRatio = ax / az;

  let best: FitGrid | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let cols = 1; cols <= n; cols += 1) {
    const rows = Math.ceil(n / cols);
    const usedW = cols * px;
    const usedD = rows * pz;
    const fits = usedW <= ax + 0.01 && usedD <= az + 0.01;
    // 越界按超出比例重罚，其次罚空格数，再罚形状偏离可用空间长宽比
    const over = Math.max(0, usedW - ax) / ax + Math.max(0, usedD - az) / az;
    const holes = cols * rows - n;
    const ratio = Math.abs(Math.log((usedW / usedD) / targetRatio));
    const score = over * 100 + holes * 1.5 + ratio;
    if (score < bestScore - 1e-9) {
      bestScore = score;
      best = { cols, rows, exact: holes === 0, usedW, usedD, fits };
    }
  }

  return best ?? { cols: n, rows: 1, exact: true, usedW: n * px, usedD: pz, fits: n * px <= ax && pz <= az };
}
