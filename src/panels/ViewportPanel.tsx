import React from 'react';
import { useStore } from '../doc/store';
import { derive } from '../doc/derive';
import { getViewport } from '../view/viewportBridge';
import { NumRow, ToggleRow, SectionTitle, FieldNote } from '../ui/fields';
import { Button } from '../ui/button';
import type { ViewState } from '../doc/types';

type ViewAxis = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'iso';

const VIEW_ANGLES: { axis: ViewAxis; label: string }[] = [
  { axis: 'iso', label: '等轴测' },
  { axis: 'front', label: '前' },
  { axis: 'back', label: '后' },
  { axis: 'left', label: '左' },
  { axis: 'right', label: '右' },
  { axis: 'top', label: '上' },
  { axis: 'bottom', label: '下' },
];

/** 视口显示与视角面板：显隐开关、剖切 / 爆炸、标准视角 */
export function ViewportPanel(): React.ReactElement {
  const st = useStore();
  const view = st.doc.view;

  /** 持久化到 store，并立即同步视口（避免等下一次 doc 引用变化才刷新） */
  const apply = (patch: Partial<ViewState>): void => {
    st.setView(patch);
    const v = getViewport();
    if (!v) return;
    const doc = useStore.getState().doc;
    if ('showCuts' in patch) v.setShowCutFrames(doc.view.showCuts !== false);
    if ('showAids' in patch) v.setShowAids(doc.view.showAids !== false);
    if ('showDims' in patch) v.setDims(doc.view.showDims !== false);
    if ('explode' in patch) v.setExplode(doc.view.explode);
    if ('showNumbers' in patch || 'showBars' in patch || 'clip' in patch) {
      v.setDoc(doc, derive(doc));
    }
  };

  const gotoView = (axis: ViewAxis): void => {
    getViewport()?.setView(axis);
  };

  return (
    <div className="dp-panel">
      <SectionTitle>视角</SectionTitle>
      <div className="dp-view-grid">
        {VIEW_ANGLES.map((a) => (
          <Button key={a.axis} variant="secondary" size="sm" onClick={() => gotoView(a.axis)}>
            {a.label}
          </Button>
        ))}
      </div>

      <SectionTitle>显示</SectionTitle>
      <div className="dp-rows">
        <ToggleRow
          label="电芯编号"
          on={view.showNumbers}
          onChange={(v) => apply({ showNumbers: v })}
        />
        <ToggleRow label="汇流排" on={view.showBars} onChange={(v) => apply({ showBars: v })} />
        <ToggleRow
          label="开孔定位框"
          on={view.showCuts !== false}
          onChange={(v) => apply({ showCuts: v })}
        />
        <ToggleRow
          label="编辑辅助（箭头 / 手柄）"
          on={view.showAids !== false}
          onChange={(v) => apply({ showAids: v })}
        />
        <ToggleRow
          label="尺寸标注"
          on={view.showDims !== false}
          onChange={(v) => apply({ showDims: v })}
        />
      </div>

      <SectionTitle>装配状态</SectionTitle>
      <div className="dp-rows">
        <NumRow
          label="爆炸展开"
          value={Math.round(view.explode * 10) / 10}
          min={0}
          max={1}
          step={0.1}
          onChange={(v) => apply({ explode: v })}
        />
        <NumRow
          label="剖切程度"
          value={Math.round(view.clip * 10) / 10}
          min={0}
          max={1}
          step={0.1}
          onChange={(v) => apply({ clip: v })}
        />
      </div>
      <FieldNote tone="warn">剖切 0 = 整体可见，1 = 完全剖开；爆炸 0 = 合箱，1 = 分层展开。</FieldNote>
    </div>
  );
}
