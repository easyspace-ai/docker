import React from 'react';
import { useStore } from '../doc/store';
import { usePack } from './shared';
import { NumRow, ToggleRow, SelectRow, SectionTitle, FieldNote } from '../ui/fields';
import { Kv } from './shared';
import { Button } from '../ui/button';
import { pitch, termSizeOf } from '../domain/layout';
import type { Derived } from '../doc/derive';
import type { RouteCorner } from '../doc/types';

function gridCount(der: Derived): { cols: number; rows: number } {
  const pd = der.active;
  const saved = pd.pack.size;
  if (saved && pd.pack.cells.length === saved[0] * saved[1]) return { cols: saved[0], rows: saved[1] };
  const { px, pz } = pitch(pd.type, pd.pack.gap);
  const xs = new Set<number>();
  const zs = new Set<number>();
  for (const c of pd.pack.cells) {
    xs.add(Math.round(c.pos[0] / Math.max(1, px)));
    zs.add(Math.round(c.pos[2] / Math.max(1, pz)));
  }
  return { cols: Math.max(1, xs.size), rows: Math.max(1, zs.size) };
}

/** 电芯 / 排布面板：型号选型、串并排布、间隙并数、阵列行列、编号与走线方向 */
export function CellsPanel(): React.ReactElement {
  const { doc, der, pack, pd } = usePack();
  const st = useStore();
  const selected = useStore((s) => s.selected);
  const type = pd.type;
  const eff = termSizeOf(type);
  const { cols, rows } = gridCount(der);

  const [tS, setTS] = React.useState(0);
  const [tP, setTP] = React.useState(0);

  const hexEligible = type.form === 'cylinder' && Math.abs(type.t - type.w) < 0.8;
  const activeS = tS || der.elec.series || 1;
  const activeP = tP || pack.parallel || 1;

  const selectedCell = selected.length === 1 ? pack.cells.find((c) => c.id === selected[0]) : undefined;

  return (
    <div className="dp-panel">
      <SectionTitle>型号选型</SectionTitle>
      <div className="dp-rows">
        <SelectRow
          label="电芯型号"
          value={pack.typeId}
          options={doc.library.map((c) => ({ value: c.id, label: `${c.model} · ${c.capAh}Ah` }))}
          onChange={(v) => st.setTypeId(v)}
        />
      </div>
      <Kv
        items={[
          { k: '尺寸', v: `${type.t}×${type.w}×${type.h}` },
          {
            k: '极柱',
            v: `${type.termShape === 'square' ? `${eff.a}×${eff.b}` : `φ${eff.a}`} · ${type.termLayout === 'both-ends' ? '双端' : '同端'}`,
          },
        ]}
      />

      <SectionTitle>排布参数</SectionTitle>
      <div className="dp-rows">
        <NumRow label="电芯间隙" value={pack.gap} min={0} max={40} unit="mm" onChange={(v) => st.setGap(v)} />
        <NumRow label="并数 P" value={pack.parallel} min={1} max={8} unit="P" onChange={(v) => st.setParallel(v)} />
        <ToggleRow label="极柱同侧" on={!!pack.poleSame} onChange={(v) => st.setPoleSame(v)} />
        <NumRow label="总正落点 #" value={pack.lead?.plusNo ?? 0} min={0} max={Math.max(1, pack.cells.length)} onChange={(v) => st.setLead({ plusNo: v > 0 ? v : null })} />
        <NumRow label="总负落点 #" value={pack.lead?.minusNo ?? 0} min={0} max={Math.max(1, pack.cells.length)} onChange={(v) => st.setLead({ minusNo: v > 0 ? v : null })} />
      </div>
      <FieldNote>落点填 0 = 自动取首/末编号电芯。极性按 P 自动翻转：1P 一颗一翻，2P 两颗一翻（双并后串）。</FieldNote>

      <SectionTitle>按串并排布</SectionTitle>
      <div className="dp-row-actions">
        <InputNum label="S" value={activeS} min={1} max={200} onChange={setTS} />
        <InputNum label="P" value={activeP} min={1} max={8} onChange={setTP} />
        <Button variant="primary" size="sm" onClick={() => st.arrangeTo(activeS, activeP)}>
          重排 {activeS}S{activeP}P
        </Button>
      </div>
      <FieldNote>按电芯数在仓内选最省空间的阵列（装不下会顺手扩箱），再按 P 重排极性编号。</FieldNote>

      {hexEligible ? (
        <SelectRow
          label="排布方式"
          value={pack.layout ?? 'grid'}
          options={[
            { value: 'grid' as const, label: '正交网格' },
            { value: 'hex' as const, label: '蜂窝错列（更密）' },
          ]}
          onChange={(v) => st.setPackLayout(v)}
        />
      ) : null}

      <SectionTitle>阵列行列</SectionTitle>
      <div className="dp-rows">
        <NumRow label="列数 X" value={cols} min={1} max={60} unit="列" onChange={(v) => st.resizeGrid(v, rows)} />
        <NumRow label="行数 Z" value={rows} min={1} max={40} unit="行" onChange={(v) => st.resizeGrid(cols, v)} />
      </div>
      <div className="dp-row-actions">
        <Button size="sm" onClick={() => st.resizeGrid(cols, rows)}>
          生成布局 {cols} × {rows}
        </Button>
        <Button variant="ghost" size="sm" disabled={pack.layout === 'hex'} onClick={() => st.duplicateAlong('x', cols)}>
          沿 X 复制 {cols} 列
        </Button>
        <Button variant="ghost" size="sm" disabled={pack.layout === 'hex'} onClick={() => st.duplicateAlong('z', 1)}>
          沿 Z 复制 1 行
        </Button>
      </div>

      {selectedCell ? (
        <NumRow
          label="选中编号"
          value={selectedCell.no}
          min={1}
          max={Math.max(1, pack.cells.length)}
          onChange={(v) => st.setCellNo(selectedCell.id, v)}
        />
      ) : null}

      <SectionTitle>编号与走向</SectionTitle>
      <div className="dp-rows">
        <SelectRow
          label="起始角"
          value={pack.route.start}
          options={[
            { value: 'back-left' as RouteCorner, label: '后左' },
            { value: 'back-right' as RouteCorner, label: '后右' },
            { value: 'front-left' as RouteCorner, label: '前左' },
            { value: 'front-right' as RouteCorner, label: '前右' },
          ]}
          onChange={(v) => st.setRoute({ start: v })}
        />
        <SelectRow
          label="走向"
          value={pack.route.axis}
          options={[
            { value: 'row' as const, label: '行优先' },
            { value: 'col' as const, label: '列优先' },
          ]}
          onChange={(v) => st.setRoute({ axis: v })}
        />
      </div>
      <div className="dp-row-actions">
        <Button variant="ghost" size="sm" onClick={() => st.renumberPack()}>
          按走向重排编号
        </Button>
        <Button variant="ghost" size="sm" onClick={() => st.flipSelected()}>
          翻转选中
        </Button>
        <Button variant="ghost" size="sm" onClick={() => st.rotateSelected()}>
          旋转 90°
        </Button>
        <Button variant="danger" size="sm" disabled={selected.length === 0} onClick={() => st.deleteSelected()}>
          删除选中{selected.length ? `（${selected.length}）` : ''}
        </Button>
      </div>
      <FieldNote>编号按「起始角 + 走向」蛇形生成，改编号即锁定；走线跟编号走。</FieldNote>
    </div>
  );
}

function InputNum({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }): React.ReactElement {
  const [txt, setTxt] = React.useState(String(value));
  React.useEffect(() => setTxt(String(value)), [value]);
  return (
    <span className="dp-num-box">
      <input
        className="field-surface dp-field"
        inputMode="numeric"
        value={txt}
        min={min}
        max={max}
        onChange={(e) => setTxt(e.target.value)}
        onBlur={() => onChange(clamp(Number(txt), min, max))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onChange(clamp(Number(txt), min, max));
        }}
      />
      <em className="dp-unit">{label}</em>
    </span>
  );
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, Math.round(v)));
}
