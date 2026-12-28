import React from 'react';
import { useStore } from '../doc/store';
import { usePack } from './shared';
import { NumRow, ToggleRow, SelectRow, SectionTitle, FieldNote } from '../ui/fields';
import type { Doc } from '../doc/types';
import { activePack } from '../doc/defaults';

/** 包覆 / 绝缘面板：环氧板、缓冲泡棉、上盖板与泄压阀孔 */
export function WrapPanel(): React.ReactElement {
  const { pack } = usePack();
  const st = useStore();

  const commit = (fn: (d: Doc) => void, hint?: string): void => st.commit(fn, hint);

  return (
    <div className="dp-panel">
      <SectionTitle>环氧板（包底）</SectionTitle>
      <div className="dp-rows">
        <ToggleRow label="启用环氧板" on={pack.epoxy.enabled} onChange={(v) => commit((d) => { activePack(d).epoxy.enabled = v; })} />
        <NumRow label="环氧厚" value={pack.epoxy.t} min={0.5} max={10} step={0.5} unit="mm" onChange={(v) => commit((d) => { activePack(d).epoxy.t = v; })} />
      </div>

      <SectionTitle>缓冲泡棉（四周）</SectionTitle>
      <div className="dp-rows">
        <ToggleRow label="启用泡棉" on={pack.foam.enabled} onChange={(v) => commit((d) => { activePack(d).foam.enabled = v; })} />
        <NumRow label="泡棉厚" value={pack.foam.t} min={0.5} max={10} step={0.5} unit="mm" onChange={(v) => commit((d) => { activePack(d).foam.t = v; })} />
      </div>

      <SectionTitle>上盖板</SectionTitle>
      <div className="dp-rows">
        <ToggleRow label="启用上盖板" on={pack.cover.enabled} onChange={(v) => commit((d) => { activePack(d).cover.enabled = v; })} />
        {pack.cover.enabled ? (
          <>
            <NumRow label="盖厚" value={pack.cover.t} min={0.5} max={10} step={0.5} unit="mm" onChange={(v) => commit((d) => { activePack(d).cover.t = v; })} />
            <ToggleRow label="泄压阀开孔" on={pack.cover.vent.enabled} onChange={(v) => commit((d) => { activePack(d).cover.vent.enabled = v; })} />
            {pack.cover.vent.enabled ? (
              <>
                <SelectRow
                  label="阀孔形状"
                  value={pack.cover.vent.kind}
                  options={[
                    { value: 'circle' as const, label: '圆孔' },
                    { value: 'rect' as const, label: '矩形' },
                  ]}
                  onChange={(v) => commit((d) => { activePack(d).cover.vent.kind = v; })}
                />
                {pack.cover.vent.kind === 'circle' ? (
                  <NumRow label="阀孔直径" value={pack.cover.vent.d} min={2} max={60} unit="mm" onChange={(v) => commit((d) => { activePack(d).cover.vent.d = v; })} />
                ) : (
                  <>
                    <NumRow label="阀孔宽" value={pack.cover.vent.w} min={2} max={60} unit="mm" onChange={(v) => commit((d) => { activePack(d).cover.vent.w = v; })} />
                    <NumRow label="阀孔高" value={pack.cover.vent.h} min={2} max={60} unit="mm" onChange={(v) => commit((d) => { activePack(d).cover.vent.h = v; })} />
                  </>
                )}
              </>
            ) : null}
          </>
        ) : null}
      </div>
      <FieldNote>层间隔板在该包上方还有别的包时自动生成；盖板孔位跟随电芯阵列。</FieldNote>
    </div>
  );
}
