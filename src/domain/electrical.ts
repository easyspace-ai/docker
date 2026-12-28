import type { CellType, Elec, Pack } from '../doc/types';

export function computeElec(pack: Pack, type: CellType): Elec {
  const n = pack.cells.length;
  const P = Math.max(1, Math.min(pack.parallel, Math.max(1, n)));
  const S = n === 0 ? 0 : Math.ceil(n / P);
  const voltage = Number((S * type.volt).toFixed(2));
  const capacityAh = Number((P * type.capAh).toFixed(2));
  const energyKwh = Number(((voltage * capacityAh) / 1000).toFixed(2));
  const weightKg = Number((n * type.weight).toFixed(2));
  return { series: S, parallel: P, voltage, capacityAh, energyKwh, weightKg, cellCount: n };
}

/**
 * 多包汇总：默认各包并联接入（同电压、容量相加）。
 * 若各包串数不同则取最大串数，并标出不一致（由 UI 提示）。
 */
export function aggregateElec(list: Elec[]): Elec {
  const alive = list.filter((e) => e.cellCount > 0);
  if (alive.length === 0) {
    return { series: 0, parallel: 0, voltage: 0, capacityAh: 0, energyKwh: 0, weightKg: 0, cellCount: 0 };
  }
  const series = Math.max(...alive.map((e) => e.series));
  const voltage = Number(Math.max(...alive.map((e) => e.voltage)).toFixed(2));
  const capacityAh = Number(alive.reduce((s, e) => s + e.capacityAh, 0).toFixed(2));
  const energyKwh = Number(alive.reduce((s, e) => s + e.energyKwh, 0).toFixed(2));
  const weightKg = Number(alive.reduce((s, e) => s + e.weightKg, 0).toFixed(2));
  const cellCount = alive.reduce((s, e) => s + e.cellCount, 0);
  const parallel = alive.reduce((s, e) => s + e.parallel, 0);
  return { series, parallel, voltage, capacityAh, energyKwh, weightKg, cellCount };
}

export function elecConsistent(list: Elec[]): boolean {
  const alive = list.filter((e) => e.cellCount > 0);
  if (alive.length <= 1) return true;
  const s0 = alive[0]!.series;
  const v0 = alive[0]!.voltage;
  return alive.every((e) => e.series === s0 && Math.abs(e.voltage - v0) < 0.01);
}
