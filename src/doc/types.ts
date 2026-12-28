// ============================================================
// 数据模型 v2 —— 只存输入，派生物一概不入库
// 坐标：X = 厚度（堆叠方向），Y = 高度（极柱在上），Z = 宽度
// 电池仓中心在原点、底面 y = 0；包（Pack）用 origin 平移进仓内
// ============================================================

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];
export type PanelKey = 'top' | 'bottom' | 'left' | 'right' | 'front' | 'back';

/** 仓内可放置的元器件种类 */
export type PartKind = 'connector' | 'display' | 'fuse' | 'valve' | 'breaker' | 'switch' | 'charge' | 'label';

/** 元器件：贴在箱内某一面上，可自动在面板上开孔 */
export interface Part {
  id: string;
  kind: PartKind;
  label: string;
  panel: PanelKey;
  /** 面板局部坐标（相对面板中心；u 沿面板宽、v 沿面板高） */
  uv: Vec2;
  /** 宽 × 高（mm，面板平面内） */
  size: [number, number];
  /** 向腔内凸出的厚度 */
  depth: number;
  /** 是否在面板上联动开孔 */
  cut: boolean;
}

/** 电芯型号。尺寸单位统一 mm */
export interface CellType {
  id: string;
  form: 'prism' | 'cylinder' | 'pouch' | 'blade';
  brand: string;
  model: string;
  t: number; // 厚度 X（视频里叫"宽"）
  w: number; // 宽度 Z（视频里叫"长"）
  h: number; // 高度 Y
  capAh: number;
  volt: number;
  weight: number; // kg
  termShape: 'square' | 'round';
  /** 极柱尺寸：方形 = 长×宽；圆形 = 直径×直径（mm） */
  termSize: [number, number];
  /** 极柱间距（两极柱中心距，mm）；一顶一底时忽略 */
  termGap: number;
  /** 极柱布置：same-end 同端并列（默认）/ both-ends 一顶一底（圆柱、软包常见） */
  termLayout?: 'same-end' | 'both-ends';
  color: string;
  builtin?: boolean;
  note?: string;
}

/** 电芯实例。pos 为包局部坐标（电芯中心，底面在 y = 0） */
export interface Cell {
  id: string;
  no: number;
  pos: Vec3;
  flipped: boolean;
  rot: 0 | 90 | 180 | 270;
  /** 编号被用户改过：重排时保留，不再自动覆盖 */
  lockNo?: boolean;
}

export interface Cutout {
  id: string;
  panel: PanelKey;
  /** 由元器件联动生成时，记录来源（只读，随元器件删除） */
  partId?: string;
  /** 由导入工件投影生成（v4.3）：改工件后可一键重开，不会被当成手画孔 */
  src?: 'ref';
  /** rect 矩形 / rrect 圆角矩形 / circle 圆孔 / poly 自定义多边形 */
  kind: 'rect' | 'rrect' | 'circle' | 'poly';
  w: number;
  h: number;
  r: number;
  /** 圆角矩形的圆角半径 */
  cr?: number;
  /** 多边形顶点（相对孔心的局部坐标，按顺序自动闭合） */
  poly?: Vec2[];
  /** 面板局部坐标（相对面板中心；u 沿面板宽、v 沿面板高） */
  uv: Vec2;
  label: string;
}

/** 走线起始角：决定蛇形从哪个角落开始 */
export type RouteCorner = 'back-left' | 'back-right' | 'front-left' | 'front-right';

export interface Route {
  start: RouteCorner;
  /** row = 先按行（沿 Z）排；col = 先按列（沿 X）排 */
  axis: 'row' | 'col';
}

export interface PoleRef {
  cellId: string;
  pole: '+' | '-';
}

/** 手动连线：用户在端子上点两下建立的物理连接 */
export interface ManualEdge {
  id: string;
  from: PoleRef;
  to: PoleRef;
}

/** 一个包（一层电芯 + 自己的包覆件）。一个仓可以放多个包（阶梯仓） */
export interface Pack {
  id: string;
  name: string;
  visible: boolean;
  /** 包在仓内的平移（只用于分层/靠边摆放） */
  origin: Vec3;
  typeId: string;
  gap: number;
  parallel: number;
  cells: Cell[];
  epoxy: { enabled: boolean; t: number };
  foam: { enabled: boolean; t: number };
  bms: {
    enabled: boolean;
    /** 自动贴最近仓壁；手动拖过之后置 false */
    auto: boolean;
    size: [number, number];
    thickness: number;
    panel: PanelKey;
    /** 贴面内的中心偏移（mm，相对仓中心）：front/back → [X, Y]，left/right → [Z, Y]，top/bottom → [X, Z] */
    uv: Vec2;
    /** 板面内旋转（度，0/90/180/270）：90° 与 270° 时宽高互换 */
    rotate: 0 | 90 | 180 | 270;
    /** 板下绝缘垫（云母片） */
    insulator: { enabled: boolean; t: number };
    /** 四角支撑柱（M3 铜柱） */
    standoff: { enabled: boolean; d: number; h: number };
  };
  /** 电压采样线（均衡线）：每颗电芯一根细线汇到保护板 */
  balance: { enabled: boolean; gauge: number };
  /** 上盖板（可开泄压阀孔） */
  cover: {
    enabled: boolean;
    t: number;
    vent: { enabled: boolean; kind: 'circle' | 'rect'; d: number; w: number; h: number };
  };
  /** 层间隔板：该包上方还有包时自动生成 */
  divider: { enabled: boolean; t: number };
  barW: number;
  barT: number;
  /** 极柱同侧：所有电芯极性朝向一致 */
  poleSame?: boolean;
  /** 总正/总负落点（按编号）；null = 首/末 */
  lead?: { plusNo: number | null; minusNo: number | null };
  /** 保护板到总正/总负的线缆 */
  cable: { enabled: boolean; d: number };
  removedBars: string[];
  manualEdges: ManualEdge[];
  /** 走线方向（编号顺序与之一致） */
  route: Route;
  /** 排布方式：grid = 正交网格（默认）；hex = 蜂窝错排（圆柱电芯） */
  layout?: 'grid' | 'hex';
  /** 最近一次生成的阵列尺寸（列 × 行），切换排布方式时沿用 */
  size?: [number, number];
}

export interface Enclosure {
  w: number;
  h: number;
  d: number;
  wall: number;
  clearance: { left: number; right: number; bottom: number; top: number; front: number; back: number };
  visible: boolean;
  shell: { enabled: boolean; t: number; opacity: number; /** 实体钣金外观：不透明、写深度，用来从任意角度（尤其底部）看真实外形 */ solid?: boolean };
  cutouts: Cutout[];
  parts: Part[];
  /** 折弯参数：内半径 r、K 因子（0.33~0.5，碳钢常用 0.42） */
  bend: { r: number; k: number };
  /** 异形仓：在主箱某一面再拼一个扩展仓（L 型贴角 / T 型居中） */
  ext: ExtBay;
}

/** 总正/总负到保护板的内部线缆 */
export interface CablePath {
  id: string;
  plus: boolean;
  pts: Vec3[];
  length: number;
}

export type ExtSide = 'px' | 'nx' | 'pz' | 'nz';

export interface ExtBay {
  enabled: boolean;
  /** 扩展仓贴哪一面 */
  side: ExtSide;
  /** 沿该面宽度方向的尺寸 */
  w: number;
  /** 伸出深度 */
  d: number;
  /** corner = 贴角（L 型），center = 居中（T 型） */
  align: 'corner' | 'center';
}

export interface ViewState {
  clip: number; // 0..1，1 = 不剖切
  explode: number; // 0..1，0 = 合箱
  showNumbers: boolean;
  showBars: boolean;
  /** 壳体上的开孔定位框（蓝框 / 红框）。默认显示；关掉只影响叠加层，不影响真实孔 */
  showCuts?: boolean;
  /** 编辑辅助（阵列箭头 / 角点 / 拖壁与保护板手柄 / 走线标记 / 孔框）总开关，出图看外观时一键清爽 */
  showAids?: boolean;
  showDims?: boolean;
  wallBox?: boolean;
  /** 编号字号倍率（默认 1） */
  numScale?: number;
  /** 编号额外抬升（mm，默认 0；多层堆叠时看得更清） */
  numLift?: number;
}

/** 电气校核输入（载流 / 发热估算） */
export interface ElecCheck {
  /** 负载电流 A */
  loadA: number;
  /** 汇流排材料 */
  material: 'Cu' | 'Ni' | 'NPS' | 'SS';
  /** 单芯内阻 mΩ */
  cellR: number;
  /** 单侧焊点电阻 mΩ */
  jointR: number;
  /** 散热系数 W/(m²·K) */
  hCoef: number;
  /** 电芯高出环境温度 °C */
  cellDT: number;
}

export interface Doc {
  version: 2;
  name: string;
  enclosure: Enclosure;
  library: CellType[];
  packs: Pack[];
  activeId: string;
  view: ViewState;
  elec?: ElecCheck;
}

// ============================================================
// 派生物（内存态，永不序列化）
// ============================================================

export interface BarPath {
  id: string;
  kind: 'series' | 'parallel' | 'leadPlus' | 'leadMinus' | 'manual';
  level: number;
  pts: Vec3[];
  width: number;
  thickness: number;
  label: string;
}

export interface TopoEdge {
  id: string;
  kind: 'series' | 'parallel' | 'manual';
  from: PoleRef;
  to: PoleRef;
}

export interface FlatPanel {
  /** 覆盖默认面板名（如扩展仓的「外侧板」） */
  label?: string;
  key: PanelKey;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Flat {
  title: string;
  panels: FlatPanel[];
  outline: Vec2[][];
  bends: { a: Vec2; b: Vec2 }[];
  holes: Vec2[][];
  /** 参考线（电芯俯视轮廓等），DXF 走 REF 虚线图层，不参与切割 */
  refs?: Vec2[][];
  bbox: { w: number; h: number };
  /** 工艺备注（拼焊、开窗等），仅出现在图纸文字里 */
  notes?: string[];
}

export interface CollisionPair {
  aId: string;
  aLabel: string;
  bId: string;
  bLabel: string;
  overlap: number;
  /** 涉及的电芯 id（跨包电芯对 2 个；壁面越界时是该壁外的那批），用于视口高亮 */
  ids?: string[];
}

export interface Elec {
  series: number;
  parallel: number;
  voltage: number;
  capacityAh: number;
  energyKwh: number;
  weightKg: number;
  cellCount: number;
}

export interface BomRow {
  item: string;
  spec: string;
  qty: number;
  unit: string;
  note?: string;
}

/** 预设里可勾选复用的参数组（对齐视频里「预设 - 全部参数」的分组勾选） */
export type PresetField = 'enc' | 'cell' | 'group' | 'layout' | 'route' | 'parts' | 'cover';

/** 预设：只存可复用的配置，不含具体工程名 */
export interface Preset {
  id: string;
  name: string;
  /** 分组名（可选），列表按它归类 */
  group?: string;
  savedAt: number;
  /** pack=只存当前包；project=存整个项目（多包） */
  scope: 'pack' | 'project';
  /** scope='pack' 时有值 */
  pack?: Pack;
  /** scope='project' 时存所有包 */
  packs?: Pack[];
  /** 勾选了哪些参数组；缺省（旧预设）= 全部 */
  fields?: PresetField[];
  enclosure: Enclosure;
}
