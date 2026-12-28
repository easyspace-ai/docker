import React from 'react';
import { useStore } from '../doc/store';
import { usePack } from './shared';
import { Kv } from './shared';
import { NumRow, SelectRow, SectionTitle, FieldNote } from '../ui/fields';
import { BUS_MATERIALS, checkLoad, compareThickness } from '../domain/eleccheck';
import type { ElecCheck } from '../doc/types';

const THICKNESSES = [0.1, 0.15, 0.2, 0.3];
const MATERIAL_KEYS = Object.keys(BUS_MATERIALS) as ElecCheck['material'][];

/** 电气校核：载流 / 压降 / 损耗 / 温升，材料 × 厚度对比 */
export function ElectricalPanel(): React.ReactElement {
  const st = useStore();
  const { pd } = usePack();
  const elec: ElecCheck = st.doc.elec ?? {
    loadA: 60,
    material: 'Ni',
    cellR: 15,
    jointR: 0.3,
    hCoef: 15,
    cellDT: 0,
  };

  const load = checkLoad(pd.pack, pd.type, pd.barLength, elec);
  const tb = compareThickness(pd.pack, pd.barLength, elec, THICKNESSES);

  return (
    <div className="dp-panel">
      <SectionTitle>当前包</SectionTitle>
      <Kv
        items={[
          { k: '串并', v: `${pd.elec.series}S${pd.elec.parallel}P · ${load.voltOc.toFixed(1)}V` },
          { k: '过渡 / 接触', v: `${pd.stats.transitions} 段 · 每段 ${pd.stats.contacts} 点（单侧）` },
          { k: 'B− / B+ 距离', v: `#${pd.stats.minusNo} ↔ #${pd.stats.plusNo} · ${pd.stats.leadDist}mm` },
          { k: '汇流排总长', v: `${Math.round(pd.barLength)}mm · ${pd.bars.length} 段` },
        ]}
      />

      <SectionTitle>校核输入</SectionTitle>
      <div className="dp-rows">
        <NumRow label="负载电流" value={elec.loadA} min={0} max={600} step={5} unit="A" onChange={(v) => st.setElec({ loadA: v })} />
        <SelectRow
          label="汇流排材料"
          value={elec.material}
          options={MATERIAL_KEYS.map((k) => ({
            value: k,
            label: `${BUS_MATERIALS[k].label} ρ=${BUS_MATERIALS[k].rho}`,
          }))}
          onChange={(v) => st.setElec({ material: v })}
        />
        <NumRow label="单芯内阻" value={elec.cellR} min={1} max={120} step={0.5} unit="mΩ" onChange={(v) => st.setElec({ cellR: v })} />
        <NumRow label="单焊点电阻" value={elec.jointR} min={0.05} max={5} step={0.05} unit="mΩ" onChange={(v) => st.setElec({ jointR: v })} />
        <NumRow label="散热系数 h" value={elec.hCoef} min={1} max={80} step={1} unit="W/(m²·K)" onChange={(v) => st.setElec({ hCoef: v })} />
      </div>

      <SectionTitle>校核结果</SectionTitle>
      <Kv
        items={[
          { k: '压降 / 端电压', v: `${load.dropV.toFixed(2)}V → ${load.voltLoad.toFixed(1)}V（${load.eff}%）` },
          { k: '损耗 芯/排/焊', v: `${load.lossCell}W / ${load.lossBus}W / ${load.lossJoint}W` },
          { k: '总损耗', v: `${load.lossTotal}W · 排温升 ≈${load.busDT}K` },
          { k: '回路电阻', v: `${load.totalOhm}mΩ（芯 ${load.cellOhm} + 排 ${load.busOhm} + 焊 ${load.jointOhm}）` },
        ]}
      />

      <SectionTitle>材料 × 厚度 损耗（W）</SectionTitle>
      <table className="dp-table">
        <thead>
          <tr>
            <th>材料</th>
            {tb.map((r) => (
              <th key={r.t}>{r.t}mm</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {MATERIAL_KEYS.map((m) => (
            <tr key={m}>
              <td>{BUS_MATERIALS[m].label}</td>
              {tb.map((r) => {
                const cell = r.rows.find((x) => x.material === m)!;
                const best = Math.abs(r.t - pd.pack.barT) < 0.01;
                return (
                  <td key={`${m}-${r.t}`} className={best ? 'best' : ''}>
                    {cell.loss}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <FieldNote>口径：R=ρL/A，损耗 I²R，温升按双面自然对流 P/(h·A)。绿底为当前选用厚度；改宽度在「走线」面板。</FieldNote>
    </div>
  );
}
