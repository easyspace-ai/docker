import React from 'react';
import type { IDockviewPanelProps } from 'dockview-react';
import { Input } from './ui/input';
import { Switch } from './ui/switch';
import { Badge } from './ui/badge';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from './ui/select';
import { cn } from './ui/cn';

/**
 * Dock 骨架原型 · 占位面板组件
 * 这里只放静态占位表单 / 清单 / 视图，不接现有业务数据；
 * 骨架验证通过后，再把 Workstation / RightPanel 里的真实表单逐组迁进来。
 */

type FieldRow =
  | { kind: 'num'; label: string; value: string; unit?: string }
  | { kind: 'toggle'; label: string; on: boolean }
  | { kind: 'select'; label: string; options: string[]; value: string }
  | { kind: 'text'; label: string; value: string };

interface FieldsParams {
  rows: FieldRow[];
  note?: string;
}

/** 开关行：本地受控，点击可切换（原型占位，状态不回写业务） */
function ToggleRow({ row }: { row: Extract<FieldRow, { kind: 'toggle' }> }): React.ReactElement {
  const [on, setOn] = React.useState(row.on);
  return (
    <label className="dp-row">
      <span className="dp-lbl">{row.label}</span>
      <Switch checked={on} onCheckedChange={setOn} />
    </label>
  );
}

/** 下拉行：本地受控（原型占位，状态不回写业务） */
function SelectRow({ row }: { row: Extract<FieldRow, { kind: 'select' }> }): React.ReactElement {
  const [v, setV] = React.useState(row.value);
  return (
    <div className="dp-row">
      <span className="dp-lbl">{row.label}</span>
      <Select value={v} onValueChange={setV}>
        <SelectTrigger className="dp-field">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {row.options.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function FieldRowView({ row }: { row: FieldRow }): React.ReactElement {
  if (row.kind === 'toggle') {
    return <ToggleRow row={row} />;
  }
  if (row.kind === 'select') {
    return <SelectRow row={row} />;
  }
  if (row.kind === 'text') {
    return (
      <label className="dp-row">
        <span className="dp-lbl">{row.label}</span>
        <Input className="dp-field" disabled value={row.value} />
      </label>
    );
  }
  return (
    <label className="dp-row">
      <span className="dp-lbl">{row.label}</span>
      <span className="dp-num-box">
        <Input className="dp-field" disabled value={row.value} />
        {row.unit ? <em className="dp-unit">{row.unit}</em> : null}
      </span>
    </label>
  );
}

/** 通用参数面板：箱体 / 电芯 / 控制器 / 走线 / 包覆 共用 */
function FieldsPanel(props: IDockviewPanelProps<FieldsParams>): React.ReactElement {
  const rows = props.params?.rows ?? [];
  return (
    <div className="dp-panel">
      <div className="dp-rows">
        {rows.map((r, i) => (
          <FieldRowView key={i} row={r} />
        ))}
      </div>
      {props.params?.note ? <p className="dp-note">{props.params.note}</p> : null}
    </div>
  );
}

interface ListItem {
  label: string;
  sub?: string;
  tone?: 'ok' | 'bad' | 'warn';
}

/** 清单面板：干涉 / 开孔 / 零件列表共用 */
function ListPanel(props: IDockviewPanelProps<{ items: ListItem[]; empty?: string }>): React.ReactElement {
  const items = props.params?.items ?? [];
  return (
    <div className="dp-panel">
      {items.length === 0 ? (
        <div className="dp-empty">{props.params?.empty ?? '暂无条目'}</div>
      ) : (
        <div className="dp-list">
          {items.map((it, i) => (
            <div key={i} className="dp-list-item">
              <Badge variant={it.tone ?? 'default'} className="dp-list-dot" />
              <div className="dp-list-main">
                <b>{it.label}</b>
                {it.sub ? <em>{it.sub}</em> : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface StudioParams {
  onOpen?: (id: string) => void;
  quickOpen?: { id: string; title: string }[];
}

/** 主 3D Studio 占位：唯一 WebGL 画布，固定在主编辑器组，不可复制成第二个 */
function StudioPanel(props: IDockviewPanelProps<StudioParams>): React.ReactElement {
  const quickOpen = props.params?.quickOpen ?? [];
  return (
    <div className="dp-studio">
      <div className="dp-studio-grid" />
      <div className="dp-studio-center">
        <span className="dp-studio-badge">3D STUDIO</span>
        <h2>主视口占位</h2>
        <p>这里挂载现有 Three.js 视口（唯一 WebGL 上下文）</p>
        <p className="dp-studio-hint">拖动旋转 · 右键平移 · 滚轮缩放 · 选中高亮</p>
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
      <div className="dp-studio-nav">
        <button type="button" title="指北针">N</button>
      </div>
    </div>
  );
}

/** 并行视图面板：俯视 / 展开图（SVG 2D，非 WebGL，可与 3D 联动） */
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
  fields: FieldsPanel,
  list: ListPanel,
  view: ViewPanel,
};

export type { FieldRow, ListItem, FieldsParams };
