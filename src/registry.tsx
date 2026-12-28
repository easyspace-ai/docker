import type { LucideIcon } from 'lucide-react';
import {
  Box,
  Container,
  LayoutGrid,
  Settings2,
  Route,
 Layers,
  Map,
  FileText,
  List,
  ReceiptText,
  Eye,
  Gauge,
  Bookmark,
  FolderOpen,
  BatteryCharging,
  Calculator,
} from 'lucide-react';

/**
 * 面板注册表：id / 标题 / 图标 / 默认停靠位置 / 初始尺寸。
 * 组件在 panels.tsx 的 DOCK_COMPONENTS 里按 id 映射；真实数据由各面板内部接 useStore/useDerived。
 */

export type DockPosition = {
  direction: 'left' | 'right' | 'above' | 'below' | 'within';
  /** 引用目标面板 id；dockview 会自动定位到该面板所在组 */
  referencePanel: string;
};

export interface PanelMeta {
  id: string;
  title: string;
  icon: LucideIcon;
  /** 活动条分组（仅用于分组展示，不影响停靠） */
  group: string;
  params?: Record<string, unknown>;
  /** 首面板（根组）留空；其余面板指向已存在的面板 id */
  position?: DockPosition;
  initialWidth?: number;
  initialHeight?: number;
  defaultOpen: boolean;
}

export const PANELS: PanelMeta[] = [
  {
    id: 'studio',
    title: '3D 视图',
    icon: Box,
    group: '视图',
    defaultOpen: true,
  },
  {
    id: 'viewport',
    title: '显示 · 视角',
    icon: Eye,
    group: '视图',
    position: { direction: 'right', referencePanel: 'studio' },
    initialWidth: 260,
    defaultOpen: false,
  },
  {
    id: 'reference',
    title: '参考件',
    icon: FolderOpen,
    group: '视图',
    position: { direction: 'below', referencePanel: 'viewport' },
    initialHeight: 200,
    defaultOpen: false,
  },
  {
    id: 'enclosure',
    title: '箱体',
    icon: Container,
    group: '设计',
    position: { direction: 'below', referencePanel: 'studio' },
    initialHeight: 230,
    defaultOpen: true,
  },
  {
    id: 'cells',
    title: '电芯',
    icon: LayoutGrid,
    group: '设计',
    position: { direction: 'within', referencePanel: 'enclosure' },
    defaultOpen: true,
  },
  {
    id: 'typelib',
    title: '型号库',
    icon: BatteryCharging,
    group: '设计',
    position: { direction: 'below', referencePanel: 'cells' },
    initialHeight: 220,
    defaultOpen: false,
  },
  {
    id: 'controller',
    title: '控制器',
    icon: Settings2,
    group: '设计',
    position: { direction: 'right', referencePanel: 'studio' },
    initialWidth: 280,
    defaultOpen: false,
  },
  {
    id: 'wiring',
    title: '走线',
    icon: Route,
    group: '设计',
    position: { direction: 'within', referencePanel: 'enclosure' },
    defaultOpen: true,
  },
  {
    id: 'wrap',
    title: '包覆',
    icon: Layers,
    group: '设计',
    position: { direction: 'below', referencePanel: 'controller' },
    initialHeight: 220,
    defaultOpen: false,
  },
  {
    id: 'preset',
    title: '预设',
    icon: Bookmark,
    group: '设计',
    position: { direction: 'within', referencePanel: 'wrap' },
    defaultOpen: false,
  },
  {
    id: 'topview',
    title: '俯视排布',
    icon: Map,
    group: '图纸',
    params: { kind: 'top' },
    position: { direction: 'within', referencePanel: 'enclosure' },
    defaultOpen: true,
  },
  {
    id: 'flatview',
    title: '展开图',
    icon: FileText,
    group: '图纸',
    params: { kind: 'flat' },
    position: { direction: 'below', referencePanel: 'topview' },
    initialHeight: 220,
    defaultOpen: false,
  },
  {
    id: 'outline',
    title: '清单 · 干涉',
    icon: List,
    group: '数据',
    position: { direction: 'left', referencePanel: 'studio' },
    initialWidth: 260,
    defaultOpen: true,
  },
  {
    id: 'bom',
    title: '物料清单',
    icon: ReceiptText,
    group: '数据',
    position: { direction: 'below', referencePanel: 'outline' },
    initialHeight: 220,
    defaultOpen: false,
  },
  {
    id: 'quote',
    title: '报价单',
    icon: Calculator,
    group: '数据',
    position: { direction: 'below', referencePanel: 'bom' },
    initialHeight: 260,
    defaultOpen: false,
  },
  {
    id: 'electrical',
    title: '电气校核',
    icon: Gauge,
    group: '数据',
    position: { direction: 'below', referencePanel: 'quote' },
    initialHeight: 240,
    defaultOpen: false,
  },
];

export const PANEL_MAP: Record<string, PanelMeta> = Object.fromEntries(
  PANELS.map((p) => [p.id, p]),
);
