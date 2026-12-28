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
} from 'lucide-react';
import type { FieldRow, ListItem } from './panels';

/**
 * 原型面板注册表：id / 标题 / 图标 / 默认停靠位置 / 占位参数。
 * 真实接入时，把 `params` 换成现有 doc/store 数据，组件替换成真实表单即可。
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
  kind: 'studio' | 'fields' | 'list' | 'view';
  /** 活动条分组（仅用于分组展示，不影响停靠） */
  group: string;
  params?: Record<string, unknown>;
  /** 首面板（根组）留空；其余面板指向已存在的面板 id */
  position?: DockPosition;
  initialWidth?: number;
  initialHeight?: number;
  defaultOpen: boolean;
}

const ENC_ROWS: FieldRow[] = [
  { kind: 'num', label: '内宽 X', value: '580', unit: 'mm' },
  { kind: 'num', label: '内高 Y', value: '380', unit: 'mm' },
  { kind: 'num', label: '内深 Z', value: '240', unit: 'mm' },
  { kind: 'num', label: '板厚', value: '2.0', unit: 'mm' },
  { kind: 'num', label: '最小余量', value: '5.0', unit: 'mm' },
  { kind: 'toggle', label: '外壳透视', on: true },
  { kind: 'toggle', label: '显示仓体', on: true },
];

const CELL_ROWS: FieldRow[] = [
  { kind: 'text', label: '型号', value: 'LF280K · 3.2V' },
  { kind: 'num', label: '间隙', value: '8', unit: 'mm' },
  { kind: 'num', label: '并数 P', value: '1', unit: 'P' },
  { kind: 'select', label: '排布方式', options: ['顺排', '错列'], value: '顺排' },
  { kind: 'num', label: '列 X', value: '6' },
  { kind: 'num', label: '行 Z', value: '4' },
  { kind: 'toggle', label: '编号可见', on: true },
];

const CTRL_ROWS: FieldRow[] = [
  { kind: 'toggle', label: '保护板 BMS', on: true },
  { kind: 'num', label: '板宽', value: '160', unit: 'mm' },
  { kind: 'num', label: '板高', value: '90', unit: 'mm' },
  { kind: 'num', label: '板厚', value: '3.0', unit: 'mm' },
  { kind: 'toggle', label: '云母绝缘垫', on: true },
  { kind: 'toggle', label: '四角铜柱', on: true },
  { kind: 'toggle', label: '采样线', on: true },
  { kind: 'num', label: '总正 #', value: '1' },
  { kind: 'num', label: '总负 #', value: '24' },
];

const WIRE_ROWS: FieldRow[] = [
  { kind: 'num', label: '铜排宽', value: '20', unit: 'mm' },
  { kind: 'num', label: '铜排厚', value: '1.0', unit: 'mm' },
  { kind: 'toggle', label: '接线模式', on: false },
  { kind: 'select', label: '材料', options: ['紫铜 T2', '铝排'], value: '紫铜 T2' },
  { kind: 'num', label: '连接片', value: '23', unit: '条' },
  { kind: 'num', label: '总长', value: '4.6', unit: 'm' },
];

const WRAP_ROWS: FieldRow[] = [
  { kind: 'toggle', label: '环氧板（包底）', on: true },
  { kind: 'num', label: '环氧厚', value: '1.5', unit: 'mm' },
  { kind: 'toggle', label: '缓冲泡棉', on: true },
  { kind: 'num', label: '泡棉厚', value: '2.0', unit: 'mm' },
  { kind: 'toggle', label: '外壳', on: true },
  { kind: 'num', label: '透明度', value: '60', unit: '%' },
];

const OUTLINE_ITEMS: ListItem[] = [
  { label: '电芯 #7 与 #8 间隙 0.0', sub: '干涉 0.4 mm', tone: 'bad' },
  { label: '上盖板 · 泄压阀开孔', sub: '边距告警 3.2 mm', tone: 'warn' },
  { label: '电芯 #12 极性反向', sub: '极柱朝向不一致', tone: 'warn' },
];

const BOM_ITEMS: ListItem[] = [
  { label: 'LF280K 大单体 × 24', sub: '24 · 76.8V · 102Ah', tone: 'ok' },
  { label: '紫铜排 20×1.0', sub: '23 条 · 4.6 m', tone: 'ok' },
  { label: '环氧板 1.5mm', sub: '1 件', tone: 'ok' },
  { label: '泡棉 2.0mm', sub: '1 套', tone: 'ok' },
];

export const PANELS: PanelMeta[] = [
  {
    id: 'studio',
    title: '3D 视图',
    icon: Box,
    kind: 'studio',
    group: '视图',
    defaultOpen: true,
  },
  {
    id: 'enclosure',
    title: '箱体',
    icon: Container,
    kind: 'fields',
    group: '设计',
    params: { rows: ENC_ROWS, note: '内腔三向 + 余量；拖壁面手柄也能直接改。' },
    position: { direction: 'below', referencePanel: 'studio' },
    initialHeight: 230,
    defaultOpen: true,
  },
  {
    id: 'cells',
    title: '电芯',
    icon: LayoutGrid,
    kind: 'fields',
    group: '设计',
    params: { rows: CELL_ROWS, note: '品牌 / 参数 / 关键词 / 手输尺寸 四种选型入口。' },
    position: { direction: 'within', referencePanel: 'enclosure' },
    defaultOpen: true,
  },
  {
    id: 'controller',
    title: '控制器',
    icon: Settings2,
    kind: 'fields',
    group: '设计',
    params: { rows: CTRL_ROWS, note: '保护板自动贴面，拖青色手柄可手动挪。' },
    position: { direction: 'right', referencePanel: 'studio' },
    initialWidth: 280,
    defaultOpen: false,
  },
  {
    id: 'wiring',
    title: '走线',
    icon: Route,
    kind: 'fields',
    group: '设计',
    params: { rows: WIRE_ROWS, note: '组内并联、组间串联；点端子可手连。' },
    position: { direction: 'within', referencePanel: 'enclosure' },
    defaultOpen: true,
  },
  {
    id: 'wrap',
    title: '包覆',
    icon: Layers,
    kind: 'fields',
    group: '设计',
    params: { rows: WRAP_ROWS, note: '环氧 / 泡棉 / 外壳三层厚度各自独立。' },
    position: { direction: 'below', referencePanel: 'controller' },
    initialHeight: 220,
    defaultOpen: false,
  },
  {
    id: 'topview',
    title: '俯视排布',
    icon: Map,
    kind: 'view',
    group: '图纸',
    params: { kind: 'top' },
    position: { direction: 'within', referencePanel: 'enclosure' },
    defaultOpen: true,
  },
  {
    id: 'flatview',
    title: '展开图',
    icon: FileText,
    kind: 'view',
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
    kind: 'list',
    group: '数据',
    params: { items: OUTLINE_ITEMS, empty: '无干涉 · 开孔无冲突' },
    position: { direction: 'left', referencePanel: 'studio' },
    initialWidth: 260,
    defaultOpen: true,
  },
  {
    id: 'bom',
    title: '物料 · 报价',
    icon: ReceiptText,
    kind: 'list',
    group: '数据',
    params: { items: BOM_ITEMS, empty: '暂无物料' },
    position: { direction: 'below', referencePanel: 'outline' },
    initialHeight: 220,
    defaultOpen: false,
  },
];

export const PANEL_MAP: Record<string, PanelMeta> = Object.fromEntries(
  PANELS.map((p) => [p.id, p]),
);
