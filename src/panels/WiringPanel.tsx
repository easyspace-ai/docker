import React from 'react';
import { useStore } from '../doc/store';
import { usePack } from './shared';
import { NumRow, ToggleRow, SectionTitle, FieldNote } from '../ui/fields';
import { Kv } from './shared';
import { Button } from '../ui/button';

/** 走线 / 汇流排面板：铜排规格、接线模式、走线显隐与恢复 */
export function WiringPanel(): React.ReactElement {
  const { doc, pack, pd } = usePack();
  const st = useStore();
  const mode = useStore((s) => s.mode);

  const series = pd.topology.edges.filter((e) => e.kind === 'series').length;
  const parallel = pd.topology.edges.filter((e) => e.kind === 'parallel').length;

  return (
    <div className="dp-panel">
      <SectionTitle>汇流排规格</SectionTitle>
      <div className="dp-rows">
        <NumRow label="铜排宽" value={pack.barW} min={6} max={60} unit="mm" onChange={(v) => st.setBar({ w: v })} />
        <NumRow label="铜排厚" value={pack.barT} min={0.4} max={6} step={0.1} unit="mm" onChange={(v) => st.setBar({ t: v })} />
      </div>

      <Kv
        items={[
          { k: '串联片', v: series },
          { k: '并联片', v: parallel },
          { k: '手动连线', v: pack.manualEdges.length },
          { k: '已删除', v: pack.removedBars.length },
          { k: '铜排总长', v: `${Math.round(pd.barLength)} mm` },
        ]}
      />

      <SectionTitle>接线</SectionTitle>
      <div className="dp-rows">
        <ToggleRow label="接线模式（点端子手连）" on={mode === 'wire'} onChange={(v) => st.setMode(v ? 'wire' : 'select')} />
        <ToggleRow label="显示铜排" on={doc.view.showBars} onChange={(v) => st.setView({ showBars: v })} />
      </div>
      <div className="dp-row-actions">
        <Button variant="ghost" size="sm" onClick={() => st.restoreBars()}>
          恢复全部走线
        </Button>
      </div>
      <FieldNote>接线模式下：点第一颗的端子 → 点第二颗的端子即建成一条；点已有铜排则删除。Esc 退出。</FieldNote>
    </div>
  );
}
