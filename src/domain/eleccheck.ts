import type { CellType, ElecCheck, Pack } from '../doc/types';

/** 汇流排材料：电阻率 ρ（Ω·mm²/m）与密度（g/cm³） */
export const BUS_MATERIALS: Record<ElecCheck['material'], { label: string; rho: number; density: number }> = {
  Cu: { label: '紫铜', rho: 0.01724, density: 8.96 },
  Ni: { label: '镍', rho: 0.0693, density: 8.9 },
  NPS: { label: '镀镍钢', rho: 0.13, density: 7.85 },
  SS: { label: '不锈钢', rho: 0.72, density: 7.9 },
};

export interface LoadCheck {
  /** 串数 / 并数 */
  series: number;
  parallel: number;
  /** 空载电压 V */
  voltOc: number;
  /** 负载电流 A */
  current: number;
  /** 电芯通路电阻 mΩ */
  cellOhm: number;
  /** 汇流排电阻 mΩ */
  busOhm: number;
  /** 焊点电阻 mΩ */
  jointOhm: number;
  /** 合计 mΩ */
  totalOhm: number;
  /** 压降 V */
  dropV: number;
  /** 负载端电压 V */
  voltLoad: number;
  /** 电芯损耗 W */
  lossCell: number;
  /** 汇流排损耗 W */
  lossBus: number;
  /** 焊点损耗 W */
  lossJoint: number;
  /** 总损耗 W */
  lossTotal: number;
  /** 回路效率 % */
  eff: number;
  /** 汇流排温升 K（自然对流估算） */
  busDT: number;
  /** 焊点数（单侧 × 过渡） */
  joints: number;
  /** 汇流排表面积 m² */
  busArea: number;
}

/**
 * 按电流估算汇流排 / 焊点损耗、压降与温升。
 * 口径：R = ρ·L/A；损耗 = I²R；温升 = P /(h·A_surf)（双面散热）。
 */
export function checkLoad(pack: Pack, type: CellType, barLength: number, elec: ElecCheck): LoadCheck {
  const n = pack.cells.length;
  const P = Math.max(1, Math.min(pack.parallel, Math.max(1, n)));
  const S = n === 0 ? 0 : Math.ceil(n / P);
  const I = Math.max(0, elec.loadA);
  const voltOc = Number((S * type.volt).toFixed(2));
  const mat = BUS_MATERIALS[elec.material];

  // 电芯通路：每组 P 并联 → R/P，共 S 组
  const cellOhm = (S * elec.cellR) / P;
  // 汇流排：总长 m × ρ / 截面积 mm²
  const area = Math.max(0.01, pack.barW * pack.barT);
  // ρ(Ω·mm²/m) × L(m) / A(mm²) = Ω → 换算成 mΩ
  const busOhm = ((mat.rho * (barLength / 1000)) / area) * 1000;
  // 焊点：每个串间过渡有 P 个焊点（单侧），共 (S-1) 个过渡，并联分流后 R/P·(S-1)
  const transitions = Math.max(0, S - 1);
  const joints = transitions * P;
  const jointOhm = transitions === 0 ? 0 : (elec.jointR / P) * transitions;

  const totalOhm = cellOhm + busOhm + jointOhm;
  const amp = I;
  const dropV = (totalOhm / 1000) * amp;
  const voltLoad = Math.max(0, voltOc - dropV);
  const rCell = cellOhm / 1000;
  const rBus = busOhm / 1000;
  const rJoint = jointOhm / 1000;
  const lossCell = amp * amp * rCell;
  const lossBus = amp * amp * rBus;
  const lossJoint = amp * amp * rJoint;
  const lossTotal = lossCell + lossBus + lossJoint;
  const eff = voltOc > 0 && amp > 0 ? Number(((voltLoad / voltOc) * 100).toFixed(1)) : 100;
  // 双面散热面积（m²）
  const busArea = (2 * (barLength / 1000) * (pack.barW / 1000)) * 1;
  const busDT = elec.hCoef > 0 && busArea > 0 ? lossBus / (elec.hCoef * busArea) : 0;

  return {
    series: S,
    parallel: P,
    voltOc,
    current: amp,
    cellOhm: Number(cellOhm.toFixed(2)),
    busOhm: Number(busOhm.toFixed(2)),
    jointOhm: Number(jointOhm.toFixed(2)),
    totalOhm: Number(totalOhm.toFixed(2)),
    dropV: Number(dropV.toFixed(2)),
    voltLoad: Number(voltLoad.toFixed(2)),
    lossCell: Number(lossCell.toFixed(1)),
    lossBus: Number(lossBus.toFixed(2)),
    lossJoint: Number(lossJoint.toFixed(1)),
    lossTotal: Number(lossTotal.toFixed(1)),
    eff,
    busDT: Number(busDT.toFixed(1)),
    joints,
    busArea: Number(busArea.toFixed(4)),
  };
}

/** 材料 × 厚度对比（同宽度、同长度、同电流），返回汇流排损耗 W */
export function compareThickness(
  pack: Pack,
  barLength: number,
  elec: ElecCheck,
  thickness: number[],
): { t: number; rows: { material: ElecCheck['material']; label: string; ohm: number; loss: number; massKg: number }[] }[] {
  const I = Math.max(0, elec.loadA);
  return thickness.map((t) => ({
    t,
    rows: (Object.keys(BUS_MATERIALS) as ElecCheck['material'][]).map((m) => {
      const mat = BUS_MATERIALS[m];
      const area = Math.max(0.01, pack.barW * t);
      const ohm = (mat.rho * (barLength / 1000)) / area; // mΩ? ρ Ω·mm²/m → 结果是 Ω
      const r = ohm; // Ω
      return {
        material: m,
        label: mat.label,
        ohm: Number((r * 1000).toFixed(2)),
        loss: Number((I * I * r).toFixed(2)),
        massKg: Number(((barLength / 1000) * (pack.barW / 1000) * (t / 1000) * mat.density * 1000).toFixed(2)),
      };
    }),
  }));
}
