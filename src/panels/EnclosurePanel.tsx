import React from 'react';
import { useStore } from '../doc/store';
import { useDoc, usePack } from './shared';
import { NumRow, ToggleRow, SelectRow, SectionTitle, FieldNote } from '../ui/fields';
import { Kv } from './shared';
import { Button } from '../ui/button';
import { EXT_SIDE_LABEL } from '../domain/enclosure';
import type { ExtSide } from '../doc/types';

/** 箱体 / 电池仓参数面板：内腔三向、板厚、六向余量、外壳、异形仓、折弯参数 */
export function EnclosurePanel(): React.ReactElement {
  const doc = useDoc();
  const { der } = usePack();
  const st = useStore();
  const enc = doc.enclosure;

  return (
    <div className="dp-panel">
      <SectionTitle>内腔尺寸</SectionTitle>
      <div className="dp-rows">
        <NumRow label="内宽 W(X)" value={enc.w} min={40} unit="mm" onChange={(v) => st.setEnc({ w: v })} />
        <NumRow label="内高 H(Y)" value={enc.h} min={40} unit="mm" onChange={(v) => st.setEnc({ h: v })} />
        <NumRow label="内深 D(Z)" value={enc.d} min={40} unit="mm" onChange={(v) => st.setEnc({ d: v })} />
        <NumRow label="板厚" value={enc.wall} min={0.5} max={10} step={0.5} unit="mm" onChange={(v) => st.setEnc({ wall: v })} />
      </div>

      <SectionTitle>六向余量（自动收紧用）</SectionTitle>
      <div className="dp-rows">
        <NumRow label="左" value={enc.clearance.left} min={0} unit="mm" onChange={(v) => st.setClearance({ left: v })} />
        <NumRow label="右" value={enc.clearance.right} min={0} unit="mm" onChange={(v) => st.setClearance({ right: v })} />
        <NumRow label="前" value={enc.clearance.front} min={0} unit="mm" onChange={(v) => st.setClearance({ front: v })} />
        <NumRow label="后" value={enc.clearance.back} min={0} unit="mm" onChange={(v) => st.setClearance({ back: v })} />
        <NumRow label="上" value={enc.clearance.top} min={0} unit="mm" onChange={(v) => st.setClearance({ top: v })} />
        <NumRow label="下" value={enc.clearance.bottom} min={0} unit="mm" onChange={(v) => st.setClearance({ bottom: v })} />
      </div>
      <div className="dp-row-actions">
        <Button variant="primary" size="sm" onClick={() => st.autoFit()}>
          箱体贴合电芯包
        </Button>
      </div>

      <SectionTitle>外壳</SectionTitle>
      <div className="dp-rows">
        <ToggleRow label="箱体外壳" on={enc.shell.enabled} onChange={(v) => st.setShell({ enabled: v })} />
        <NumRow label="壳厚" value={enc.shell.t} min={0.5} max={10} step={0.5} unit="mm" onChange={(v) => st.setShell({ t: v })} />
        <NumRow
          label="壳体透明度"
          value={Math.round(enc.shell.opacity * 100)}
          min={3}
          max={85}
          unit="%"
          onChange={(v) => st.setShell({ opacity: v / 100 })}
        />
      </div>

      <SectionTitle>异形仓（主箱 + 扩展仓拼焊）</SectionTitle>
      <div className="dp-rows">
        <SelectRow
          label="仓型"
          value={enc.ext.enabled ? enc.ext.align : 'box'}
          options={[
            { value: 'box' as const, label: '矩形（单箱）' },
            { value: 'corner' as const, label: 'L 型（贴角）' },
            { value: 'center' as const, label: 'T 型（居中）' },
          ]}
          onChange={(v) => st.setExt(v === 'box' ? { enabled: false } : { enabled: true, align: v })}
        />
        {enc.ext.enabled ? (
          <>
            <SelectRow
              label="扩展仓位置"
              value={enc.ext.side}
              options={(Object.keys(EXT_SIDE_LABEL) as ExtSide[]).map((k) => ({ value: k, label: EXT_SIDE_LABEL[k] }))}
              onChange={(v) => st.setExt({ side: v })}
            />
            <NumRow label="扩展宽" value={enc.ext.w} min={20} max={2000} unit="mm" onChange={(v) => st.setExt({ w: v })} />
            <NumRow label="伸出深" value={enc.ext.d} min={20} max={2000} unit="mm" onChange={(v) => st.setExt({ d: v })} />
          </>
        ) : null}
      </div>
      <FieldNote>扩展仓与主箱拼焊：3D 里主箱对应面自动开通过孔，展开图出「主箱 + 扩展仓」两份，DXF 并排导出。</FieldNote>

      <SectionTitle>折弯参数</SectionTitle>
      <div className="dp-rows">
        <NumRow label="内半径 r" value={enc.bend.r} min={0} max={20} step={0.5} unit="mm" onChange={(v) => st.setBend({ r: v })} />
        <NumRow label="K 因子" value={enc.bend.k} min={0} max={0.5} step={0.01} onChange={(v) => st.setBend({ k: v })} />
      </div>

      <Kv
        items={[
          { k: '内腔', v: `${enc.w}×${enc.h}×${enc.d} mm` },
          { k: '派生包容', v: der.fit.ok ? '容纳通过' : '存在越界（见清单·干涉）' },
        ]}
      />
    </div>
  );
}
