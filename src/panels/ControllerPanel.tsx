import React from 'react';
import { useStore } from '../doc/store';
import { usePack } from './shared';
import { NumRow, ToggleRow, SelectRow, SectionTitle, FieldNote } from '../ui/fields';
import { Kv } from './shared';
import { PANEL_LABEL } from '../domain/enclosure';
import type { Doc, PanelKey } from '../doc/types';
import { activePack } from '../doc/defaults';

const PANELS: PanelKey[] = ['top', 'bottom', 'left', 'right', 'front', 'back'];

/** 控制器 / 保护板（BMS）面板：贴面、板体尺寸、绝缘垫、铜柱、采样线与内部线缆 */
export function ControllerPanel(): React.ReactElement {
  const { pack, pd } = usePack();
  const st = useStore();

  const commit = (fn: (d: Doc) => void, hint?: string): void => st.commit(fn, hint);

  return (
    <div className="dp-panel">
      <SectionTitle>保护板 BMS</SectionTitle>
      <div className="dp-rows">
        <ToggleRow label="启用保护板" on={pack.bms.enabled} onChange={(v) => commit((d) => { activePack(d).bms.enabled = v; })} />
        <ToggleRow label="自动贴最近仓壁" on={pack.bms.auto} onChange={(v) => commit((d) => { activePack(d).bms.auto = v; })} />
        {!pack.bms.auto ? (
          <SelectRow
            label="贴面"
            value={pack.bms.panel}
            options={PANELS.map((p) => ({ value: p, label: PANEL_LABEL[p] }))}
            onChange={(v) => commit((d) => { activePack(d).bms.panel = v; })}
          />
        ) : null}
        <NumRow label="BMS 宽" value={pack.bms.size[0]} min={20} unit="mm" onChange={(v) => commit((d) => { activePack(d).bms.size[0] = v; })} />
        <NumRow label="BMS 高" value={pack.bms.size[1]} min={20} unit="mm" onChange={(v) => commit((d) => { activePack(d).bms.size[1] = v; })} />
        <NumRow label="BMS 厚" value={pack.bms.thickness} min={2} max={60} unit="mm" onChange={(v) => commit((d) => { activePack(d).bms.thickness = v; })} />
        <SelectRow
          label="板面旋转"
          value={String(pack.bms.rotate)}
          options={[
            { value: '0', label: '0°' },
            { value: '90', label: '90°' },
            { value: '180', label: '180°' },
            { value: '270', label: '270°' },
          ]}
          onChange={(v) => commit((d) => { activePack(d).bms.rotate = Number(v) as 0 | 90 | 180 | 270; })}
        />
      </div>

      <SectionTitle>绝缘与支撑</SectionTitle>
      <div className="dp-rows">
        <ToggleRow label="板下绝缘垫（云母）" on={pack.bms.insulator.enabled} onChange={(v) => commit((d) => { activePack(d).bms.insulator.enabled = v; })} />
        <NumRow label="绝缘垫厚" value={pack.bms.insulator.t} min={0.2} max={5} step={0.1} unit="mm" onChange={(v) => commit((d) => { activePack(d).bms.insulator.t = v; })} />
        <ToggleRow label="四角支撑柱（M3 铜柱）" on={pack.bms.standoff.enabled} onChange={(v) => commit((d) => { activePack(d).bms.standoff.enabled = v; })} />
        {pack.bms.standoff.enabled ? (
          <>
            <NumRow label="柱径" value={pack.bms.standoff.d} min={2} max={20} unit="mm" onChange={(v) => commit((d) => { activePack(d).bms.standoff.d = v; })} />
            <NumRow label="柱高" value={pack.bms.standoff.h} min={2} max={60} unit="mm" onChange={(v) => commit((d) => { activePack(d).bms.standoff.h = v; })} />
          </>
        ) : null}
      </div>

      <SectionTitle>电压采样线（均衡线）</SectionTitle>
      <div className="dp-rows">
        <ToggleRow label="采样线（每颗一根）" on={pack.balance.enabled} onChange={(v) => st.setBalance({ enabled: v })} />
        {pack.balance.enabled ? (
          <NumRow label="线径" value={pack.balance.gauge} min={0.3} max={6} step={0.1} unit="mm" onChange={(v) => st.setBalance({ gauge: v })} />
        ) : null}
      </div>
      <FieldNote>
        {pd.balance.wires > 0 ? `${pd.balance.wires} 芯，合计 ${Math.round(pd.balance.length)} mm（极柱抬起 → 前缘走线槽 → 保护板）` : '需要先开保护板 BMS 才会生成采样线'}
      </FieldNote>

      <SectionTitle>内部线缆（总正/总负 → 保护板）</SectionTitle>
      <div className="dp-rows">
        <ToggleRow label="BMS 线缆" on={pack.cable.enabled} onChange={(v) => commit((d) => { activePack(d).cable.enabled = v; })} />
        {pack.cable.enabled ? (
          <NumRow label="线径" value={pack.cable.d} min={4} max={60} unit="mm" onChange={(v) => commit((d) => { activePack(d).cable.d = v; })} />
        ) : null}
      </div>
      <Kv
        items={[
          { k: '线缆', v: pd.cables.length > 0 ? `${pd.cables.length} 条 · 合计 ${Math.round(pd.cables.reduce((a, c) => a + c.length, 0))} mm` : '待引出' },
        ]}
      />
    </div>
  );
}
