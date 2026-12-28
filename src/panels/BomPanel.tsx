import React from 'react';
import { usePack } from './shared';
import { Kv } from './shared';
import { SectionTitle, FieldNote } from '../ui/fields';
import { Badge } from '../ui/badge';

/** 物料清单面板：电气汇总 + BOM 明细（单价与报价在「报价单」面板） */
export function BomPanel(): React.ReactElement {
  const { der, pd } = usePack();
  const elec = der.elec;

  return (
    <div className="dp-panel">
      <SectionTitle>电气汇总</SectionTitle>
      <Kv
        items={[
          { k: '串并', v: `${elec.series}S${elec.parallel}P` },
          { k: '标称电压', v: `${elec.voltage.toFixed(1)} V` },
          { k: '容量', v: `${elec.capacityAh} Ah` },
          { k: '能量', v: `${elec.energyKwh.toFixed(2)} kWh` },
          { k: '重量', v: `${elec.weightKg.toFixed(2)} kg` },
          { k: '芯数', v: elec.cellCount },
        ]}
      />

      <SectionTitle>物料清单（{der.bom.length}）</SectionTitle>
      {der.bom.length === 0 ? (
        <div className="dp-empty">暂无物料</div>
      ) : (
        <div className="dp-list">
          {der.bom.map((r, i) => (
            <div key={i} className="dp-list-item">
              <Badge variant="default" className="dp-list-dot" />
              <div className="dp-list-main">
                <b>{r.item}</b>
                <em>{r.spec}</em>
                {r.note ? <em>{r.note}</em> : null}
              </div>
              <div className="dp-list-qty">
                <b>{r.qty}</b>
                <span>{r.unit}</span>
              </div>
            </div>
          ))}
        </div>
      )}
      <FieldNote>BOM 随电芯阵列、包覆件与走线实时计算；单价与报价在「报价单」面板填写，图纸 / 模型从顶栏「导出」下载。</FieldNote>
    </div>
  );
}
