import React from 'react';
import type { IDockviewPanelProps } from 'dockview-react';
import { StudioViewport } from './view/StudioViewport';
import { EnclosurePanel } from './panels/EnclosurePanel';
import { CellsPanel } from './panels/CellsPanel';
import { ControllerPanel } from './panels/ControllerPanel';
import { WiringPanel } from './panels/WiringPanel';
import { WrapPanel } from './panels/WrapPanel';
import { OutlinePanel } from './panels/OutlinePanel';
import { BomPanel } from './panels/BomPanel';
import { ViewportPanel } from './panels/ViewportPanel';
import { ElectricalPanel } from './panels/ElectricalPanel';
import { PresetPanel } from './panels/PresetPanel';
import { ReferencePanel } from './panels/ReferencePanel';
import { TypeLibraryPanel } from './panels/TypeLibraryPanel';
import { QuotePanel } from './panels/QuotePanel';

interface StudioParams {
  onOpen?: (id: string) => void;
  quickOpen?: { id: string; title: string }[];
}

/** 主 3D Studio：挂载真实 Three.js 视口（唯一 WebGL 上下文） */
function StudioPanel(props: IDockviewPanelProps<StudioParams>): React.ReactElement {
  const quickOpen = props.params?.quickOpen ?? [];
  return (
    <div className="dp-studio">
      <StudioViewport />
      {quickOpen.length > 0 ? (
        <div className="dp-studio-quick">
          <span className="dp-studio-quick-label">打开面板</span>
          {quickOpen.map((q) => (
            <button key={q.id} type="button" className="dp-quick-chip" onClick={() => props.params?.onOpen?.(q.id)}>
              {q.title}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** 并行 2D 视图面板：俯视排布 / 展开图（占位，待接真实 SVG 视图） */
function ViewPanel(props: IDockviewPanelProps<{ kind: 'top' | 'flat' }>): React.ReactElement {
  const kind = props.params?.kind ?? 'top';
  return (
    <div className="dp-panel dp-view">
      <svg viewBox="0 0 320 200" className="dp-view-svg" preserveAspectRatio="xMidYMid meet">
        <rect x="16" y="16" width="288" height="168" rx="6" fill="none" className="v-line" strokeDasharray="6 5" />
        {kind === 'top' ? (
          Array.from({ length: 24 }).map((_, i) => {
            const x = 36 + (i % 6) * 44;
            const y = 40 + Math.floor(i / 6) * 38;
            return <circle key={i} cx={x} cy={y} r={11} className="v-cell" />;
          })
        ) : (
          <>
            <rect x="40" y="40" width="120" height="60" fill="none" className="v-ok" />
            <rect x="170" y="40" width="110" height="60" fill="none" className="v-warn" />
            <line x1="40" y1="130" x2="280" y2="130" className="v-line" strokeDasharray="4 4" />
          </>
        )}
      </svg>
      <p className="dp-note">{kind === 'top' ? '俯视排布：与 3D 选中联动高亮' : '箱体展开图：开孔 + 折弯线，1:1 出图'}</p>
    </div>
  );
}

export const DOCK_COMPONENTS: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  studio: StudioPanel,
  viewport: ViewportPanel,
  enclosure: EnclosurePanel,
  cells: CellsPanel,
  controller: ControllerPanel,
  wiring: WiringPanel,
  wrap: WrapPanel,
  topview: ViewPanel,
  flatview: ViewPanel,
  outline: OutlinePanel,
  bom: BomPanel,
  quote: QuotePanel,
  electrical: ElectricalPanel,
  preset: PresetPanel,
  reference: ReferencePanel,
  typelib: TypeLibraryPanel,
};
