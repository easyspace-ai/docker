/**
 * 空间反推：客户给你一个仓（宽×高×深），能装几颗、怎么串并、多少度电；
 * 或者反过来，说"我要 100 度、51.2V"，倒推要多大箱、排几层。
 *
 * 全是算术，不偷偷改文档：结果只给出方案，用户点「套用」才落到当前包上。
 */

import type { CellType } from '../doc/types';
import { pitch } from './layout';

export interface Space3 {
  /** X 向（宽） */
  w: number;
  /** Y 向（高） */
  h: number;
  /** Z 向（深） */
  d: number;
}

export interface FitPlan {
  /** 层数 */
  layers: number;
  cols: number;
  rows: number;
  /** 每层颗数 */
  perLayer: number;
  /** 空间最多能塞的颗数 */
  total: number;
  series: number;
  parallel: number;
  /** 实际用的颗数 = series × parallel */
  count: number;
  voltage: number;
  capacityAh: number;
  energyKwh: number;
  /** 阵列实际占用尺寸 */
  usedW: number;
  usedH: number;
  usedD: number;
  /** 电芯体积 / 内腔体积（0-1） */
  fill: number;
  /** 没给电压目标时按"每层一串"推的，只能当参考 */
  guessed: boolean;
  note: string;
}

const r1 = (v: number): number => Math.round(v * 10) / 10;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** 一个方向能塞几颗：n 颗占 (n·pitch − gap) ≤ 可用 */
function fitCount(avail: number, p: number, gap: number): number {
  if (!(avail > 0) || !(p > 0)) return 0;
  // +1e-6：尺寸都是 0.1mm 四舍五入过的，7×176.9 会算成 6.9999 颗
  return Math.max(0, Math.floor((avail + gap) / p + 1e-6));
}

const usedOf = (n: number, p: number, gap: number): number => (n <= 0 ? 0 : n * p - gap);

/**
 * 给定内腔，按"层数"给出方案（1 层到塞得下的最多层）。
 * voltTarget 有值 → 按目标电压定串数，多余颗数用来加并；没值 → 每层一串 × 层数并联。
 */
export function plansInSpace(space: Space3, type: CellType, gap: number, voltTarget = 0): FitPlan[] {
  const { px, pz } = pitch(type, gap);
  const py = type.h + gap;
  const cols = fitCount(space.w, px, gap);
  const rows = fitCount(space.d, pz, gap);
  const maxLayers = Math.max(1, fitCount(space.h, py, gap));
  if (cols <= 0 || rows <= 0) return [];

  const perLayer = cols * rows;
  const cellVol = type.t * type.w * type.h;
  const spaceVol = Math.max(1, space.w * space.h * space.d);
  const out: FitPlan[] = [];

  for (let layers = 1; layers <= maxLayers; layers += 1) {
    const total = perLayer * layers;
    const guessed = !(voltTarget > 0);
    let series = guessed ? perLayer : clamp(Math.round(voltTarget / (type.volt || 3.2)), 1, total);
    // 串数不能超过总颗数；并数至少 1
    if (series > total) series = total;
    let parallel = Math.floor(total / series);
    if (parallel < 1) parallel = 1;
    const count = series * parallel;

    const usedW = usedOf(cols, px, gap);
    const usedD = usedOf(rows, pz, gap);
    const usedH = usedOf(layers, py, gap);

    out.push({
      layers,
      cols,
      rows,
      perLayer,
      total,
      series,
      parallel,
      count,
      voltage: r1(series * type.volt),
      capacityAh: r1(parallel * type.capAh),
      energyKwh: Math.round(((series * parallel * type.capAh * type.volt) / 1000) * 100) / 100,
      usedW: r1(usedW),
      usedH: r1(usedH),
      usedD: r1(usedD),
      fill: Math.round(((count * cellVol) / spaceVol) * 1000) / 1000,
      guessed,
      note: guessed
        ? '没填目标电压，按“每层一串 × 层数并联”推的，仅作参考'
        : parallel * series === total
          ? '正好装满'
          : `空间还能多塞 ${total - count} 颗（${total % series} 颗凑不成一串）`,
    });
  }
  return out;
}

/**
 * 给定能量与电压，倒推箱体：返回几种层数的方案（内腔尺寸 + 串并）。
 * 目标是"刚好装下"，所以列数按 1.4 : 1 的长宽比分配。
 */
export function plansForEnergy(
  energyKwh: number,
  voltTarget: number,
  type: CellType,
  gap: number,
  maxLayers = 3,
): { plan: FitPlan; space: Space3 }[] {
  const { px, pz } = pitch(type, gap);
  const py = type.h + gap;
  const perCell = (type.capAh * type.volt) / 1000;
  const series = Math.max(1, Math.round(voltTarget / (type.volt || 3.2)));
  const need = Math.max(series, Math.ceil((energyKwh || 1) / Math.max(1e-6, perCell * series)) * series);
  const out: { plan: FitPlan; space: Space3 }[] = [];

  for (let layers = 1; layers <= Math.max(1, maxLayers); layers += 1) {
    const perLayer = Math.max(1, Math.ceil(need / layers));
    // 长宽比 1.4:1 找最贴合的 cols×rows
    const target = 1.4;
    let best = { cols: perLayer, rows: 1, score: Number.POSITIVE_INFINITY };
    for (let cols = 1; cols <= perLayer; cols += 1) {
      const rows = Math.ceil(perLayer / cols);
      const ratio = Math.abs(Math.log((cols * px) / (rows * pz) / target));
      const holes = cols * rows - perLayer;
      const score = holes * 1.5 + ratio;
      if (score < best.score - 1e-9) best = { cols, rows, score };
    }
    const cols = best.cols;
    const rows = best.rows;
    const space: Space3 = {
      w: r1(usedOf(cols, px, gap)),
      h: r1(usedOf(layers, py, gap)),
      d: r1(usedOf(rows, pz, gap)),
    };
    const parallel = Math.max(1, Math.ceil(perLayer / series) * layers);
    const count = series * parallel;
    out.push({
      space,
      plan: {
        layers,
        cols,
        rows,
        perLayer: cols * rows,
        total: cols * rows * layers,
        series,
        parallel,
        count,
        voltage: r1(series * type.volt),
        capacityAh: r1(parallel * type.capAh),
        energyKwh: Math.round(((count * type.capAh * type.volt) / 1000) * 100) / 100,
        usedW: space.w,
        usedH: space.h,
        usedD: space.d,
        fill: Math.round(
          ((count * type.t * type.w * type.h) / Math.max(1, space.w * space.h * space.d)) * 1000,
        ) / 1000,
        guessed: false,
        note: `${count} 芯 · 每层 ${cols}×${rows}`,
      },
    });
  }
  return out;
}
