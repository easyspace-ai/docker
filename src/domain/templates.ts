/**
 * 产品族：同一个箱体平台，按并数切几档容量（1P / 2P / 3P …）。
 *
 * 客户最常问的就是"你们这个平台有哪几档、分别多少度"。
 * 这里只做规格计算与命名，生成工程交给调用方（走 store 的既有动作，能 Ctrl+Z）。
 */

import type { CellType } from '../doc/types';
import { plansForEnergy, type Space3 } from './fitPlan';

export interface FamilySpec {
  /** 规格名，如 SET-51.2V-1P */
  name: string;
  series: number;
  parallel: number;
  count: number;
  voltage: number;
  capacityAh: number;
  energyKwh: number;
  /** 推荐内腔（单层铺满） */
  space: Space3;
  cols: number;
  rows: number;
}

const r1 = (v: number): number => Math.round(v * 10) / 10;

/**
 * @param platform 平台名前缀（如 "ESS"），生成 `ESS-51.2V-2P`
 * @param series   串数（同一平台固定）
 * @param parallels 并数档位，如 [1, 2, 3]
 */
export function familySpecs(
  type: CellType,
  platform: string,
  series: number,
  parallels: number[],
  gap: number,
): FamilySpec[] {
  const S = Math.max(1, Math.round(series));
  const pre = (platform || '').trim() || 'PACK';
  const out: FamilySpec[] = [];
  for (const raw of parallels) {
    const P = Math.max(1, Math.round(raw));
    const count = S * P;
    const voltage = r1(S * type.volt);
    const capacityAh = r1(P * type.capAh);
    const energyKwh = Math.round(((count * type.capAh * type.volt) / 1000) * 100) / 100;
    // 单层铺满的推荐内腔：交给反推算，保证"按这个尺寸一定能装下"
    const one = plansForEnergy(energyKwh, voltage, type, gap, 1)[0];
    out.push({
      name: `${pre}-${voltage}V-${P}P`,
      series: S,
      parallel: P,
      count,
      voltage,
      capacityAh,
      energyKwh,
      space: one?.space ?? { w: 0, h: 0, d: 0 },
      cols: one?.plan.cols ?? 0,
      rows: one?.plan.rows ?? 0,
    });
  }
  return out;
}
