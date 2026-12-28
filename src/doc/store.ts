import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { ALL_PRESET_FIELDS, PRESET_FIELD_LABEL, applyEnclosureGroups, applyPackGroups, onlyShellFields, presetFields } from '../domain/preset';
import { mergeLibrary as mergeLibraryPure } from '../io/libStore';
import { fromProject, toProject } from '../io/project';
import type { CellType, Doc, ElecCheck, Enclosure, ExtBay, Pack, Part, PartKind, PoleRef, Preset, PresetField, Route, ViewState } from './types';
import { activePack, createBlankDoc, createDoc, createPack, normalizePack, packOf, typeOf } from './defaults';
import { autoFitEnclosure, fitCheck } from '../domain/enclosure';
import { derive } from './derive';
import { buildArrayCells, centerPack, newId, packBBox, pitch, renumber, unionBBox } from '../domain/layout';
import { computeElec } from '../domain/electrical';
import { bestGrid } from '../domain/layoutFit';
import { defaultPart, PART_SPECS } from '../domain/parts';
import { bmsAutoSpot } from '../domain/bmsPlace';
import { buildBars } from '../domain/routing';

const clone = <T,>(v: T): T => structuredClone(v);

export type Mode = 'select' | 'wire' | 'measure';

export interface Store {
  doc: Doc;
  past: Doc[];
  future: Doc[];
  rev: number;
  selected: string[];
  hint: string;
  mode: Mode;
  wireFrom: PoleRef | null;
  presets: Preset[];
  /** 拖箱壁开始时的箱体快照（用于一次撤销） */
  wallStart: Enclosure | null;
  /** 连续拖拽（拖标签调数值等）：期间所有 commit 合并成一次撤销 */
  scrub: number;
  scrubBase: Doc | null;

  beginScrub: () => void;
  endScrub: () => void;

  commit: (fn: (d: Doc) => void, hint?: string) => void;
  undo: () => void;
  redo: () => void;
  select: (ids: string[]) => void;
  setHint: (h: string) => void;
  setMode: (m: Mode) => void;
  setWireFrom: (p: PoleRef | null) => void;
  replaceDoc: (doc: Doc) => void;
  loadDemo: () => void;
  /** 新建空白工程（0 芯） */
  loadBlank: () => void;
  rename: (name: string) => void;

  // 箱体
  setEnc: (patch: Partial<Enclosure>) => void;
  setClearance: (patch: Partial<Enclosure['clearance']>) => void;
  setShell: (patch: Partial<Enclosure['shell']>) => void;
  addCutout: (panel: Enclosure['cutouts'][number]['panel']) => void;
  updateCutout: (id: string, patch: Partial<Enclosure['cutouts'][number]>, label?: string) => void;
  removeCutout: (id: string) => void;
  autoFit: () => void;
  setBend: (patch: Partial<Enclosure['bend']>) => void;
  setElec: (patch: Partial<ElecCheck>) => void;
  setExt: (patch: Partial<ExtBay>) => void;
  setPoleSame: (v: boolean) => void;
  setLead: (patch: Partial<{ plusNo: number | null; minusNo: number | null }>) => void;
  /** 视口拖箱壁：开始（存快照）/ 过程（不入历史）/ 结束（一次入历史） */
  beginEncDrag: () => void;
  previewEnc: (patch: Partial<Enclosure>) => void;
  endEncDrag: (patch: Partial<Enclosure>) => void;

  // 元器件
  addPart: (kind: PartKind, panel?: Part['panel']) => void;
  /** 一键把前门操控件（屏/急停/空开/充电座/警示贴）按箱门尺寸摆好 */
  addFrontKit: () => void;
  updatePart: (id: string, patch: Partial<Part>, label?: string) => void;
  removePart: (id: string) => void;

  // 视图
  setView: (patch: Partial<ViewState>) => void;

  // 包
  addPack: () => void;
  addPackLayer: () => void;
  duplicatePack: (id?: string) => void;
  removePack: (id: string) => void;
  setActive: (id: string) => void;
  renamePack: (id: string, name: string) => void;
  setPackVisible: (id: string, v: boolean) => void;
  setPackOrigin: (id: string, origin: [number, number, number]) => void;
  moveLayer: (id: string, dy: number) => void;

  // 包参数
  setTypeId: (id: string) => void;
  setGap: (v: number) => void;
  setParallel: (v: number) => void;
  /** 按目标串并（S×P）自动算最优阵列并重排，装不下会顺手扩箱 */
  arrangeTo: (series: number, parallel: number) => void;
  setBar: (patch: { w?: number; t?: number }) => void;

  // 电芯
  addCellAt: (x: number, z: number) => void;
  duplicateAlong: (dir: 'x' | 'z', n: number, sign?: 1 | -1) => void;
  setBms: (patch: Partial<Pack['bms']>, label?: string) => void;
  /** 电压采样线（均衡线）开关与线径 */
  setBalance: (patch: Partial<Pack['balance']>, label?: string) => void;
  resizeGrid: (cols: number, rows: number) => void;
  /** 排布方式：网格 / 蜂窝（圆柱） */
  setPackLayout: (layout: 'grid' | 'hex') => void;
  /** Y 向阵列：同包内向上叠层 */
  arrayUp: (n: number) => void;
  /** XYZ 三向一次排满：X 列 × Y 层 × Z 行 */
  arrayXYZ: (x: number, y: number, z: number) => void;
  /** 按「复制 / 追加顺序」重新编号（列表顺序，最近复制的排最后） */
  renumberByCreate: () => void;
  /** 清空走线（保留手动连线，可一键恢复） */
  clearBars: () => void;
  /** 保护板贴到离总正 / 总负最近的一面 */
  bmsAutoToLead: () => void;
  /** 按间距把箱体缩/扩到包外扩 gap（六向统一） */
  growToGap: (gap: number) => void;
  /** 上盖板（环氧开孔盖板）加一个矩形开孔 */
  addCoverHole: (w: number, h: number) => void;
  deleteSelected: () => void;
  flipSelected: () => void;
  rotateSelected: () => void;
  renumberPack: () => void;
  setCellNo: (cellId: string, no: number) => void;
  setRoute: (patch: Partial<Route>) => void;

  // 走线
  removeBar: (id: string) => void;
  restoreBars: () => void;
  addManualEdge: (from: PoleRef, to: PoleRef) => void;
  removeManualEdge: (id: string) => void;

  // 电芯库
  addType: (t: CellType) => void;
  updateType: (t: CellType) => void;
  /** 把本机存过的型号并进当前工程（打开任意工程时用） */
  mergeLibrary: (types: CellType[]) => void;
  removeType: (id: string) => void;

  /** 一键消除干涉：电芯互相重叠 → 加间隙重排；超出箱壁 → 自动扩箱 */
  fixCollisions: () => void;

  // 预设
  savePreset: (name: string, scope?: 'pack' | 'project', group?: string, fields?: PresetField[]) => void;
  applyPreset: (id: string) => void;
  removePreset: (id: string) => void;
  /** 批量删除 */
  removePresets: (ids: string[]) => void;
  /** 批量应用：项目级覆盖项目、包级追加为新包 */
  applyPresets: (ids: string[]) => void;
}

const PRESET_KEY = 'packforge.presets.v2';
const DOC_KEY = 'packforge.doc.v3';
export const DOC_STORAGE_KEY = DOC_KEY;

/** 启动时从本地草稿恢复；损坏或无草稿时回退默认 demo 工程 */
function loadInitialDoc(): Doc {
  try {
    const saved = localStorage.getItem(DOC_KEY);
    if (saved) return fromProject(saved);
  } catch {
    /* 忽略损坏缓存 */
  }
  return createDoc();
}

function loadPresets(): Preset[] {
  try {
    const raw = localStorage.getItem(PRESET_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as Preset[];
    if (!Array.isArray(arr)) return [];
    // 兼容 v2 早期数据（无 scope）
    return arr.map((p) => ({ ...p, scope: p.scope ?? 'pack' }));
  } catch {
    return [];
  }
}

function savePresets(list: Preset[]): void {
  try {
    localStorage.setItem(PRESET_KEY, JSON.stringify(list));
  } catch {
    /* 忽略配额错误 */
  }
}

/** 找到某颗电芯所属的包 */
export function packOfCell(doc: Doc, cellId: string): Pack | undefined {
  return doc.packs.find((p) => p.cells.some((c) => c.id === cellId));
}

function selPack(doc: Doc, ids: string[]): Pack {
  for (const id of ids) {
    const p = packOfCell(doc, id);
    if (p) return p;
  }
  return activePack(doc);
}

function refit(d: Doc, fallback?: Pack): void {
  void fallback;
  const refs = d.packs.map((p) => ({ pack: p, type: typeOf(d, p.typeId) }));
  const fit = fitCheck(d.enclosure, refs);
  if (!fit.ok) d.enclosure = autoFitEnclosure(d.enclosure, refs);
}

/** 把新包摆在已有包并集的右侧（阶梯仓排布），落地 y=0 */
function placeBeside(d: Doc, pack: Pack, type: CellType): [number, number, number] {
  const others = d.packs.filter((p) => p.visible).map((p) => ({ pack: p, type: typeOf(d, p.typeId) }));
  if (others.length === 0) return [0, 0, 0];
  const { max } = unionBBox(others);
  const half = (packBBox(pack, type).max[0] - packBBox(pack, type).min[0]) / 2;
  return [max[0] + half + 6, 0, 0];
}

/** 把多包并集重新居中到箱体中心 */
function centerAll(d: Doc): void {
  const refs = d.packs.filter((p) => p.visible).map((p) => ({ pack: p, type: typeOf(d, p.typeId) }));
  if (refs.length < 2) return;
  const { min, max } = unionBBox(refs);
  const dx = -((min[0] + max[0]) / 2);
  const dz = -((min[2] + max[2]) / 2);
  for (const p of d.packs) {
    p.origin[0] += dx;
    p.origin[2] += dz;
  }
}

/** 只涨不缩：多包叠层超过仓高/仓宽时自动把箱体放大 */
function growToFit(d: Doc): void {
  const refs = d.packs.filter((p) => p.visible).map((p) => ({ pack: p, type: typeOf(d, p.typeId) }));
  if (refs.length === 0) return;
  const { min, max } = unionBBox(refs);
  const c = d.enclosure.clearance;
  d.enclosure.h = Math.max(d.enclosure.h, Math.ceil(max[1] + c.top));
  d.enclosure.w = Math.max(d.enclosure.w, Math.ceil(max[0] - min[0] + c.left + c.right));
  d.enclosure.d = Math.max(d.enclosure.d, Math.ceil(max[2] - min[2] + c.front + c.back));
}

function gridShape(pack: Pack, type: CellType): { cols: number; rows: number } {
  const { px, pz } = pitch(type, pack.gap);
  const xs = new Set<number>();
  const zs = new Set<number>();
  for (const c of pack.cells) {
    xs.add(Math.round(c.pos[0] / Math.max(1, px)));
    zs.add(Math.round(c.pos[2] / Math.max(1, pz)));
  }
  return { cols: Math.max(1, xs.size), rows: Math.max(1, zs.size) };
}

/** 圆柱 + 蜂窝：行距压到 √3/2，奇偶行错开半个节距 */
function isHex(pack: Pack, type: CellType): boolean {
  return pack.layout === 'hex' && type.form === 'cylinder' && Math.abs(type.t - type.w) < 0.8;
}

function relayout(pack: Pack, type: CellType, cols: number, rows: number, gap: number): void {
  const { px, pz } = pitch(type, gap);
  const hex = isHex(pack, type);
  const rowPitch = hex ? px * (Math.sqrt(3) / 2) : pz;
  const cells: Pack['cells'] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x = c * px + (hex && r % 2 === 1 ? px / 2 : 0);
      cells.push({ id: newId('c'), no: 0, pos: [x, 0, r * rowPitch], flipped: false, rot: 0 });
    }
  }
  pack.cells = cells;
  pack.size = [cols, rows];
  centerPack(pack, type);
  renumber(pack, type);
}

export const useStore = create<Store>()(
  immer((set, get) => ({
    doc: loadInitialDoc(),
    past: [],
    future: [],
    rev: 0,
    selected: [],
    hint: '',
    mode: 'select',
    wireFrom: null,
    presets: loadPresets(),
    wallStart: null,
    scrub: 0,
    scrubBase: null,

    beginScrub: () => {
      set((s) => {
        if (s.scrub === 0) s.scrubBase = clone(get().doc);
        s.scrub += 1;
      });
    },
    endScrub: () => {
      set((s) => {
        s.scrub = Math.max(0, s.scrub - 1);
        if (s.scrub === 0 && s.scrubBase) {
          const changed = JSON.stringify(s.scrubBase) !== JSON.stringify(s.doc);
          if (changed) {
            s.past.push(s.scrubBase);
            if (s.past.length > 60) s.past.shift();
            s.future = [];
          }
          s.scrubBase = null;
        }
      });
    },

    commit: (fn, hint) => {
      // 拖拽过程中不逐帧推进历史，一次拖完只留一个撤销点
      if (get().scrub > 0) {
        set((s) => {
          fn(s.doc as Doc);
          s.rev += 1;
          if (hint) s.hint = hint;
        });
        return;
      }
      const before = clone(get().doc);
      set((s) => {
        fn(s.doc as Doc);
        s.past.push(before);
        if (s.past.length > 60) s.past.shift();
        s.future = [];
        s.rev += 1;
        if (hint) s.hint = hint;
      });
    },
    undo: () => {
      const { past, doc } = get();
      const prev = past[past.length - 1];
      if (!prev) return;
      const snap = clone(doc);
      set((s) => {
        s.past.pop();
        s.future.push(snap);
        s.doc = clone(prev);
        s.rev += 1;
        s.selected = [];
        s.wireFrom = null;
      });
    },
    redo: () => {
      const { future, doc } = get();
      const next = future[future.length - 1];
      if (!next) return;
      const snap = clone(doc);
      set((s) => {
        s.future.pop();
        s.past.push(snap);
        s.doc = clone(next);
        s.rev += 1;
        s.selected = [];
        s.wireFrom = null;
      });
    },
    select: (ids) => set((s) => {
      s.selected = ids;
      const p = ids.length > 0 ? packOfCell(s.doc as Doc, ids[0]!) : undefined;
      if (p) s.doc.activeId = p.id;
    }),
    setHint: (h) => set((s) => { s.hint = h; }),
    setMode: (m) => set((s) => { s.mode = m; s.wireFrom = null; }),
    setWireFrom: (p) => set((s) => { s.wireFrom = p; }),
    replaceDoc: (doc) => {
      const snap = clone(get().doc);
      set((s) => {
        s.past.push(snap);
        s.doc = doc;
        s.selected = [];
        s.wireFrom = null;
        s.rev += 1;
      });
    },
    loadBlank: () => {
      const snap = clone(get().doc);
      set((s) => {
        s.past.push(snap);
        s.doc = createBlankDoc();
        s.selected = [];
        s.wireFrom = null;
        s.rev += 1;
      });
    },
    loadDemo: () => {
      const snap = clone(get().doc);
      set((s) => {
        s.past.push(snap);
        s.doc = createDoc();
        s.selected = [];
        s.wireFrom = null;
        s.rev += 1;
      });
    },
    rename: (name) => get().commit((d) => { d.name = name; }),

    // ── 箱体 ──────────────────────────────────
    setEnc: (patch) => get().commit((d) => {
      Object.assign(d.enclosure, patch);
      refit(d);
    }, '箱体尺寸更新'),
    setClearance: (patch) => get().commit((d) => {
      Object.assign(d.enclosure.clearance, patch);
    }),
    setShell: (patch) => get().commit((d) => {
      Object.assign(d.enclosure.shell, patch);
    }),
    addCutout: (panel) => get().commit((d) => {
      const n = d.enclosure.cutouts.length + 1;
      d.enclosure.cutouts.push({
        id: newId('cut'),
        panel,
        kind: 'rect',
        w: 60,
        h: 40,
        r: 0,
        uv: [0, 0],
        label: `开孔 ${n}`,
      });
    }, '新增开孔'),
    updateCutout: (id, patch, label) => get().commit((d) => {
      const c = d.enclosure.cutouts.find((x) => x.id === id);
      if (c) Object.assign(c, patch);
    }, label ?? '修改开孔'),
    removeCutout: (id) => get().commit((d) => {
      d.enclosure.cutouts = d.enclosure.cutouts.filter((c) => c.id !== id);
    }, '删除开孔'),
    autoFit: () => get().commit((d) => {
      const refs = d.packs.map((p) => ({ pack: p, type: typeOf(d, p.typeId) }));
      d.enclosure = autoFitEnclosure(d.enclosure, refs);
    }, '箱体贴合电芯包'),
    beginEncDrag: () => {
      // 注意：immer draft 不能 structuredClone（会 DataCloneError），先取快照再 set
      const snap = clone(get().doc.enclosure);
      set((s) => { s.wallStart = snap; });
    },
    previewEnc: (patch) => set((s) => {
      Object.assign(s.doc.enclosure, patch);
      s.rev += 1;
    }),
    endEncDrag: (patch) => {
      const st = get();
      const start = st.wallStart;
      if (!start) {
        get().setEnc(patch);
        return;
      }
      const before = clone(st.doc);
      before.enclosure = start;
      set((s) => {
        Object.assign(s.doc.enclosure, patch);
        s.past.push(before);
        if (s.past.length > 60) s.past.shift();
        s.future = [];
        s.rev += 1;
        s.wallStart = null;
      });
    },
    setPoleSame: (v) => get().commit((d) => {
      const p = activePack(d);
      p.poleSame = v;
      renumber(p, d.library.find((t) => t.id === p.typeId)!);
    }),
    setLead: (patch) => get().commit((d) => {
      const p = activePack(d);
      p.lead = { plusNo: null, minusNo: null, ...(p.lead ?? {}), ...patch };
    }),
    setExt: (patch: Partial<ExtBay>) => get().commit((d) => {
      const e = d.enclosure.ext;
      const next = { ...e, ...patch };
      next.w = Math.max(20, Math.min(next.w, Math.max(40, d.enclosure.w)));
      next.d = Math.max(20, Math.min(next.d, 3000));
      d.enclosure.ext = next;
    }, '调整异形仓'),
    setBend: (patch) => get().commit((d) => {
      Object.assign(d.enclosure.bend, patch);
    }, '折弯参数更新'),

    setElec: (patch) => get().commit((d) => {
      d.elec = { ...(d.elec ?? { loadA: 60, material: 'Ni', cellR: 15, jointR: 0.3, hCoef: 15, cellDT: 0 }), ...patch };
    }, '电气校核参数更新'),

    // ── 元器件 ────────────────────────────────
    addPart: (kind, panel) => get().commit((d) => {
      const n = d.enclosure.parts.length + 1;
      const p = defaultPart(kind, newId('pt'), undefined);
      p.panel = panel ?? 'front';
      p.label = `${p.label} ${n}`;
      // 同一面板上按 u 依次排开，不叠件；排满换到第二行
      const same = d.enclosure.parts.filter((x) => x.panel === p.panel);
      const gap = 10;
      let u = 0;
      let row = 0;
      for (const q of same) {
        u = Math.max(u, q.uv[0] + q.size[0] / 2 + gap);
        row = Math.max(row, q.uv[1] + q.size[1] / 2 + 6);
      }
      const halfW = (p.panel === 'front' || p.panel === 'back' ? d.enclosure.w : p.panel === 'top' || p.panel === 'bottom' ? d.enclosure.w : d.enclosure.d) / 2;
      if (u + p.size[0] / 2 > halfW) {
        u = 0;
        row += p.size[1] + gap;
      }
      p.uv = [Math.round(u + p.size[0] / 2), Math.round(row)];
      d.enclosure.parts.push(p);
    }, '新增元器件（贴面 + 联动开孔）'),
    addFrontKit: () => {
      const now = get().doc.enclosure;
      const hw = now.w / 2;
      const hh = now.h / 2;
      // 上排：急停 / 显示屏 / 空开（互不压字），下排：警示贴 / 充电座
      const layout: Array<[PartKind, [number, number]]> = [
        ['switch', [-hw * 0.7, hh * 0.55]],
        ['display', [0, hh * 0.55]],
        ['breaker', [hw * 0.65, hh * 0.55]],
        ['label', [-hw * 0.62, -hh * 0.45]],
        ['charge', [0, -hh * 0.45]],
      ];
      const missing = layout.filter(([k]) => !now.parts.some((p) => p.panel === 'front' && p.kind === k));
      const hint = missing.length === 0
        ? '前门套件已齐，没有重复加'
        : `前门套件：新增 ${missing.length} 件（${missing.map(([k]) => PART_SPECS[k].label).join(' / ')}）`;
      get().commit((d) => {
        const enc = d.enclosure;
        for (const [kind, uv] of layout) {
          if (enc.parts.some((p) => p.panel === 'front' && p.kind === kind)) continue;
          const p = defaultPart(kind, newId('pt'));
          p.panel = 'front';
          p.uv = [Math.round(uv[0]), Math.round(uv[1])];
          enc.parts.push(p);
        }
      }, hint);
    },
    updatePart: (id, patch, label) => get().commit((d) => {
      const p = d.enclosure.parts.find((x) => x.id === id);
      if (p) Object.assign(p, patch);
    }, label ?? '修改元器件'),
    removePart: (id) => get().commit((d) => {
      d.enclosure.parts = d.enclosure.parts.filter((p) => p.id !== id);
      d.enclosure.cutouts = d.enclosure.cutouts.filter((c) => c.partId !== id);
    }, '删除元器件'),

    // ── 视图 ──────────────────────────────────
    setView: (patch) => set((s) => {
      Object.assign(s.doc.view, patch);
      s.rev += 1;
    }),

    // ── 包 ────────────────────────────────────
    addPack: () => get().commit((d) => {
      const src = activePack(d);
      const type = typeOf(d, src.typeId);
      const pack = createPack(type, { name: `电池包 ${String.fromCharCode(65 + d.packs.length)}` });
      pack.origin = placeBeside(d, pack, type);
      d.packs.push(pack);
      d.activeId = pack.id;
      centerAll(d);
      growToFit(d);
    }, '新增电池包（并排）'),
    addPackLayer: () => get().commit((d) => {
      const src = activePack(d);
      const srcType = typeOf(d, src.typeId);
      const pack = createPack(srcType, { name: `电池包 ${String.fromCharCode(65 + d.packs.length)}` });
      const above = d.packs.filter((p) => p.visible).map((p) => ({ pack: p, type: typeOf(d, p.typeId) }));
      const u = unionBBox(above.length ? above : [{ pack: src, type: srcType }]);
      // 叠在现有包的正上方，居中同 XZ
      pack.origin = [
        -((u.min[0] + u.max[0]) / 2),
        u.max[1] + 6,
        -((u.min[2] + u.max[2]) / 2),
      ];
      d.packs.push(pack);
      d.activeId = pack.id;
      growToFit(d);
    }, '向上叠一层（自动加层间隔板）'),
    duplicatePack: (id) => get().commit((d) => {
      const src = packOf(d, id);
      const copy = clone(src);
      copy.id = newId('pk');
      copy.name = `${src.name} 副本`;
      copy.cells = copy.cells.map((c) => ({ ...c, id: newId('c') }));
      copy.manualEdges = [];
      copy.removedBars = [];
      const type = typeOf(d, copy.typeId);
      copy.origin = placeBeside(d, copy, type);
      d.packs.push(copy);
      d.activeId = copy.id;
      centerAll(d);
      growToFit(d);
    }, '复制电池包'),
    removePack: (id) => get().commit((d) => {
      if (d.packs.length <= 1) return;
      d.packs = d.packs.filter((p) => p.id !== id);
      if (d.activeId === id) d.activeId = d.packs[0]!.id;
    }, '删除电池包'),
    setActive: (id) => set((s) => { s.doc.activeId = id; s.selected = []; s.wireFrom = null; }),
    renamePack: (id, name) => get().commit((d) => {
      const p = d.packs.find((x) => x.id === id);
      if (p) p.name = name;
    }),
    setPackVisible: (id, v) => get().commit((d) => {
      const p = d.packs.find((x) => x.id === id);
      if (p) p.visible = v;
    }),
    setPackOrigin: (id, origin) => get().commit((d) => {
      const p = d.packs.find((x) => x.id === id);
      if (p) p.origin = origin;
      refit(d);
    }, '移动电池包'),
    moveLayer: (id, dy) => get().commit((d) => {
      const p = d.packs.find((x) => x.id === id);
      if (!p) return;
      const type = typeOf(d, p.typeId);
      const { min, max } = packBBox(p, type);
      p.origin[1] = Math.max(0, p.origin[1] + dy * (max[1] - min[1] + 6));
      refit(d);
    }, '调整分层'),

    // ── 包参数 ────────────────────────────────
    setTypeId: (id) => {
      const { doc } = get();
      const pack = activePack(doc);
      const { cols, rows } = gridShape(pack, typeOf(doc, pack.typeId));
      get().commit((d) => {
        const p = activePack(d);
        p.typeId = id;
        const type = typeOf(d, id);
        relayout(p, type, cols, rows, p.gap);
        refit(d);
      }, '已切换型号并重排');
    },
    setGap: (g) => {
      const { doc } = get();
      const pack = activePack(doc);
      const { cols, rows } = gridShape(pack, typeOf(doc, pack.typeId));
      get().commit((d) => {
        const p = activePack(d);
        p.gap = g;
        const type = typeOf(d, p.typeId);
        relayout(p, type, cols, rows, g);
        refit(d);
      }, '电芯间隙更新');
    },
    setParallel: (v) => get().commit((d) => {
      const p = activePack(d);
      p.parallel = v;
      renumber(p, typeOf(d, p.typeId));
    }, `并数 P=${v}`),
    arrangeTo: (series, parallel) => {
      const S = Math.max(1, Math.round(series));
      const P = Math.max(1, Math.round(parallel));
      let extra = '';
      get().commit((d) => {
        const p = activePack(d);
        const type = typeOf(d, p.typeId);
        const count = S * P;
        const { px, pz } = pitch(type, p.gap);
        const wall = d.enclosure.shell.enabled ? d.enclosure.wall : 0;
        const g = bestGrid(count, px, pz, d.enclosure.w - wall * 2, d.enclosure.d - wall * 2);
        extra = ` · 阵列 ${g.cols}×${g.rows}${g.fits ? '' : '（按需扩箱）'}`;
        relayout(p, type, g.cols, g.rows, p.gap);
        // 多余格子裁掉，只留 count 颗（编号重排后按序号截断）
        if (p.cells.length > count) {
          p.cells = p.cells.slice(0, count);
          p.size = [g.cols, g.rows];
          centerPack(p, type);
          renumber(p, type);
        }
        p.parallel = P;
        refit(d);
      }, `自动排布 ${S}S${P}P（${S * P} 芯）${extra}`);
    },
    setBar: (patch) => get().commit((d) => {
      const p = activePack(d);
      if (patch.w !== undefined) p.barW = patch.w;
      if (patch.t !== undefined) p.barT = patch.t;
    }),

    // ── 电芯 ──────────────────────────────────
    addCellAt: (x, z) => get().commit((d) => {
      const p = activePack(d);
      const type = typeOf(d, p.typeId);
      const { px, pz } = pitch(type, p.gap);
      const lx = x - p.origin[0];
      const lz = z - p.origin[2];
      const sx = Math.round(lx / Math.max(1, px)) * px;
      const sz = Math.round(lz / Math.max(1, pz)) * pz;
      p.cells.push({ id: newId('c'), no: 0, pos: [sx, 0, sz], flipped: false, rot: 0 });
      centerPack(p, type);
      renumber(p, type);
      refit(d);
    }, '从电芯库放入 1 颗电芯'),
    setBms: (patch, label) => get().commit((d) => {
      Object.assign(activePack(d).bms, patch);
    }, label ?? '更新保护板'),
    setBalance: (patch, label) => get().commit((d) => {
      const p = activePack(d);
      p.balance = { ...(p.balance ?? { enabled: true, gauge: 1.5 }), ...patch };
    }, label ?? '更新采样线'),
    resizeGrid: (cols, rows) => get().commit((d) => {
      const p = activePack(d);
      const type = typeOf(d, p.typeId);
      relayout(p, type, Math.max(1, Math.round(cols)), Math.max(1, Math.round(rows)), p.gap);
      refit(d);
    }, `阵列改为 ${cols}×${rows}`),
    setPackLayout: (layout) => get().commit((d) => {
      const p = activePack(d);
      const type = typeOf(d, p.typeId);
      p.layout = layout;
      const [cols, rows] = p.size ?? [gridShape(p, type).cols, gridShape(p, type).rows];
      relayout(p, type, cols, rows, p.gap);
      refit(d);
    }, layout === 'hex' ? '排布改为蜂窝错列' : '排布改为正交网格'),
    duplicateAlong: (dir, n, sign = 1) => {
      if (n <= 0) return;
      get().commit((d) => {
        const p = activePack(d);
        const type = typeOf(d, p.typeId);
        const axis = dir === 'x' ? 0 : 2;
        const added = buildArrayCells(p, type, axis, n, sign);
        if (added.length === 0) return;
        p.cells.push(...added);
        centerPack(p, type);
        renumber(p, type);
        refit(d);
      }, `沿 ${sign > 0 ? '+' : '−'}${dir.toUpperCase()} 复制 ${n} ${dir === 'x' ? '列' : '行'}`);
    },
    arrayUp: (n) => {
      if (n <= 0) return;
      get().commit((d) => {
        const p = activePack(d);
        const type = typeOf(d, p.typeId);
        const added = buildArrayCells(p, type, 1, n, 1);
        if (added.length === 0) return;
        p.cells.push(...added);
        centerPack(p, type);
        renumber(p, type);
        refit(d);
      }, `向上叠 ${n} 层`);
    },
    arrayXYZ: (x, y, z) => {
      const X = Math.max(1, Math.round(x));
      const Y = Math.max(1, Math.round(y));
      const Z = Math.max(1, Math.round(z));
      get().commit((d) => {
        const p = activePack(d);
        const type = typeOf(d, p.typeId);
        relayout(p, type, X, Z, p.gap);
        if (Y > 1) {
          const base = p.cells.map((c) => ({ x: c.pos[0], z: c.pos[2], rot: c.rot }));
          const step = type.h + Math.max(0, p.gap);
          for (let k = 1; k < Y; k += 1) {
            for (const b of base) {
              p.cells.push({
                id: newId('c'),
                no: 0,
                pos: [b.x, k * step, b.z],
                flipped: false,
                rot: b.rot,
              });
            }
          }
        }
        p.size = [X, Z];
        renumber(p, type);
        refit(d);
      }, `XYZ 阵列 ${X}×${Y}×${Z}（${X * Y * Z} 芯）`);
    },
    renumberByCreate: () => get().commit((d) => {
      const p = activePack(d);
      const P = Math.max(1, Math.min(p.parallel, Math.max(1, p.cells.length)));
      const sorted = [...p.cells];
      const used = new Set<number>();
      for (const c of sorted) if (c.lockNo) used.add(c.no);
      let next = 1;
      sorted.forEach((c, i) => {
        if (!c.lockNo) {
          while (used.has(next)) next += 1;
          c.no = next;
          used.add(next);
          next += 1;
        }
        c.flipped = p.poleSame ? false : Math.floor(i / P) % 2 === 1;
      });
    }, '按复制 / 追加顺序重排编号'),
    clearBars: () => get().commit((d) => {
      const p = activePack(d);
      const { bars } = buildBars(p, typeOf(d, p.typeId));
      for (const b of bars) if (!p.removedBars.includes(b.id)) p.removedBars.push(b.id);
    }, '已清空走线（可一键恢复）'),
    bmsAutoToLead: () => get().commit((d) => {
      const p = activePack(d);
      const type = typeOf(d, p.typeId);
      const { bars } = buildBars(p, type);
      const spot = bmsAutoSpot(p, type, d.enclosure, bars, p.bms.size);
      p.bms.panel = spot.panel;
      p.bms.uv = spot.uv;
      p.bms.auto = true;
    }, '保护板贴到离总正 / 总负最近的面'),
    growToGap: (gap) => get().commit((d) => {
      const g = Math.max(0, gap);
      const refs = d.packs.filter((p) => p.visible).map((p) => ({ pack: p, type: typeOf(d, p.typeId) }));
      if (refs.length === 0) return;
      const { min, max } = unionBBox(refs);
      const dx = -((min[0] + max[0]) / 2);
      const dz = -((min[2] + max[2]) / 2);
      for (const p of d.packs) {
        p.origin[0] += dx;
        p.origin[2] += dz;
      }
      d.enclosure.clearance = { left: g, right: g, bottom: g, top: g, front: g, back: g };
      d.enclosure.w = Math.ceil(max[0] - min[0] + g * 2);
      d.enclosure.d = Math.ceil(max[2] - min[2] + g * 2);
      d.enclosure.h = Math.ceil(max[1] - Math.min(0, min[1]) + g * 2);
    }, `箱体按 ${gap}mm 间距外扩`),
    addCoverHole: (w, h) => get().commit((d) => {
      const p = activePack(d);
      p.cover.enabled = true;
      d.enclosure.cutouts.push({
        id: newId('cut'),
        panel: 'top',
        kind: 'rect',
        w: Math.max(1, w),
        h: Math.max(1, h),
        r: 0,
        uv: [0, 0],
        label: '环氧盖板开孔',
      });
    }, '上盖板加开孔（可导出 DXF）'),
    deleteSelected: () => {
      const { selected } = get();
      if (selected.length === 0) return;
      get().commit((d) => {
        const set2 = new Set(selected);
        for (const p of d.packs) {
          p.cells = p.cells.filter((c) => !set2.has(c.id));
          p.manualEdges = p.manualEdges.filter((m) => !set2.has(m.from.cellId) && !set2.has(m.to.cellId));
        }
        for (const p of d.packs) renumber(p, typeOf(d, p.typeId));
      }, `删除 ${selected.length} 颗电芯`);
      set((s) => { s.selected = []; });
    },
    flipSelected: () => {
      const { selected } = get();
      if (selected.length === 0) return;
      get().commit((d) => {
        const set2 = new Set(selected);
        for (const p of d.packs) {
          for (const c of p.cells) if (set2.has(c.id)) c.flipped = !c.flipped;
        }
      }, '手动翻转极性');
    },
    rotateSelected: () => {
      const { selected } = get();
      if (selected.length === 0) return;
      get().commit((d) => {
        const set2 = new Set(selected);
        for (const p of d.packs) {
          for (const c of p.cells) {
            if (!set2.has(c.id)) continue;
            c.rot = ((c.rot + 90) % 360) as 0 | 90 | 180 | 270;
          }
        }
      }, '旋转 90°');
    },
    renumberPack: () => get().commit((d) => {
      const p = activePack(d);
      renumber(p, typeOf(d, p.typeId));
    }, '按走线方向重排编号'),
    setCellNo: (cellId, no) => get().commit((d) => {
      const p = packOfCell(d, cellId);
      if (!p) return;
      const c = p.cells.find((x) => x.id === cellId);
      if (!c) return;
      const n = Math.max(1, Math.round(no));
      // 撞号时把对方放回自动号
      for (const other of p.cells) {
        if (other.id !== cellId && other.no === n) other.lockNo = false;
      }
      c.no = n;
      c.lockNo = true;
      renumber(p, typeOf(d, p.typeId));
    }, `编号改为 ${Math.round(no)}（锁定）`),
    setRoute: (patch) => get().commit((d) => {
      const p = activePack(d);
      Object.assign(p.route, patch);
      renumber(p, typeOf(d, p.typeId));
    }, '走线方向更新'),

    // ── 走线 ──────────────────────────────────
    removeBar: (id) => get().commit((d) => {
      const p = activePack(d);
      if (!p.removedBars.includes(id)) p.removedBars.push(id);
      p.manualEdges = p.manualEdges.filter((m) => m.id !== id);
    }, '删除该连接片'),
    restoreBars: () => get().commit((d) => {
      const p = activePack(d);
      p.removedBars = [];
    }, '恢复全部走线'),
    addManualEdge: (from, to) => get().commit((d) => {
      const p = activePack(d);
      const id = newId('m');
      p.manualEdges.push({ id, from, to });
    }, '手动建立连接'),
    removeManualEdge: (id) => get().commit((d) => {
      const p = activePack(d);
      p.manualEdges = p.manualEdges.filter((m) => m.id !== id);
    }, '删除手动连接'),

    // ── 电芯库 ────────────────────────────────
    addType: (t) => get().commit((d) => {
      d.library.push(t);
    }, `新增型号 ${t.model}`),
    // 并库是自动维护动作：不进撤销栈、不改底部提示
    mergeLibrary: (types) => set((s) => {
      const next = mergeLibraryPure(s.doc.library, types);
      if (next.length === s.doc.library.length) return;
      s.doc.library = next;
      s.rev += 1;
    }),
    updateType: (t) => get().commit((d) => {
      const i = d.library.findIndex((x) => x.id === t.id);
      if (i >= 0) d.library[i] = t;
    }, '更新型号参数'),
    removeType: (id) => get().commit((d) => {
      const used = d.packs.some((p) => p.typeId === id);
      if (used || d.library.length <= 1) return;
      d.library = d.library.filter((x) => x.id !== id);
    }, '删除型号'),

    fixCollisions: () => {
      const der = derive(get().doc);
      const cellPairs = der.collisions.filter((c) => c.aId.includes(':'));
      const wallPairs = der.collisions.filter((c) => !c.aId.includes(':'));
      if (cellPairs.length === 0 && wallPairs.length === 0) {
        set((s) => { s.hint = '当前没有干涉'; });
        return;
      }
      const maxOv = cellPairs.reduce((m, c) => Math.max(m, c.overlap), 0);
      get().commit((d) => {
        if (maxOv > 0) {
          for (const p of d.packs) {
            const t = typeOf(d, p.typeId);
            const { cols, rows } = gridShape(p, t);
            p.gap = Math.min(30, Math.round((p.gap + Math.ceil(maxOv) + 0.5) * 10) / 10);
            relayout(p, t, cols, rows, p.gap);
          }
        }
        refit(d);
      }, '一键消除干涉');
      const left = derive(get().doc).collisions.length;
      set((s) => {
        s.hint = left === 0 ? '干涉已消除（间隙 / 箱体已自动调整）' : `已调整，仍有 ${left} 处干涉，建议手动挪包`;
        s.selected = [];
      });
    },

    // ── 预设 ──────────────────────────────────
    savePreset: (name, scope = 'pack', group, fields) => {
      const { doc, presets } = get();
      const p = activePack(doc);
      const picked = fields && fields.length ? fields : ALL_PRESET_FIELDS;
      const preset: Preset = {
        id: newId('ps'),
        name: name || (scope === 'project' ? `${doc.name} 整包预设` : `${p.name} 预设`),
        group: group?.trim() || undefined,
        savedAt: Date.now(),
        scope,
        fields: picked,
        enclosure: clone(doc.enclosure),
        ...(scope === 'project' ? { packs: clone(doc.packs) } : { pack: clone(p) }),
      };
      const next = [preset, ...presets].slice(0, 60);
      savePresets(next);
      set((s) => {
        s.presets = next;
        s.hint = `已存${scope === 'project' ? '整个项目' : '当前包'}「${preset.name}」（${picked.length === ALL_PRESET_FIELDS.length ? '全部参数' : picked.map((f) => PRESET_FIELD_LABEL[f]).join(' / ')}）`;
      });
    },
    applyPreset: (id) => {
      const preset = get().presets.find((p) => p.id === id);
      if (!preset) return;
      get().commit((d) => {
        const fields = presetFields(preset);
        // 注意：d 是 immer draft，不能 structuredClone（会 DataCloneError），只能就地改
        applyEnclosureGroups(d.enclosure, preset.enclosure, fields);
        if (preset.scope === 'project' && preset.packs?.length && !onlyShellFields(fields)) {
          const packs = preset.packs.map((pk) => normalizePack(clone(pk), typeOf(d, pk.typeId)));
          d.packs = packs;
          d.activeId = packs[0]!.id;
          return;
        }
        if (preset.pack && !onlyShellFields(fields)) {
          const src = normalizePack(clone(preset.pack), typeOf(d, preset.pack.typeId));
          const i = d.packs.findIndex((p) => p.id === d.activeId);
          if (i >= 0) applyPackGroups(d.packs[i]!, src, fields);
          else {
            d.packs.push(src);
            d.activeId = src.id;
          }
        }
      }, `应用预设「${preset.name}」`);
    },
    removePreset: (id) => {
      const next = get().presets.filter((p) => p.id !== id);
      savePresets(next);
      set((s) => { s.presets = next; });
    },
    removePresets: (ids) => {
      const set0 = new Set(ids);
      const next = get().presets.filter((p) => !set0.has(p.id));
      savePresets(next);
      set((s) => { s.presets = next; s.hint = `已删除 ${ids.length} 条预设`; });
    },
    applyPresets: (ids) => {
      const all = get().presets;
      const picked = ids.map((id) => all.find((p) => p.id === id)).filter((p): p is Preset => !!p);
      if (picked.length === 0) return;
      get().commit((d) => {
        let last: string | null = null;
        for (const preset of picked) {
          const fields = presetFields(preset);
          if (preset.scope === 'project' && preset.packs?.length && !onlyShellFields(fields)) {
            const packs = preset.packs.map((pk) => normalizePack(clone(pk), typeOf(d, pk.typeId)));
            d.packs = packs;
            d.enclosure = { ...clone(preset.enclosure) };
            last = packs[packs.length - 1]!.id;
            continue;
          }
          if (!preset.pack || onlyShellFields(fields)) {
            // 只含箱体/开孔的预设：批量应用时把它们叠到当前箱体上
            applyEnclosureGroups(d.enclosure, preset.enclosure, fields);
            continue;
          }
          const pack = normalizePack(clone(preset.pack), typeOf(d, preset.pack.typeId));
          d.packs.push(pack);
          last = pack.id;
        }
        if (last) d.activeId = last;
      }, `批量应用 ${picked.length} 条预设`);
    },
  })),
);

/** 当前选中集合对应的包 */
export function selectedPack(state: Store): Pack {
  return selPack(state.doc, state.selected);
}

/** 给 UI 用的电气快照 */
export function packElec(doc: Doc, pack: Pack) {
  return computeElec(pack, typeOf(doc, pack.typeId));
}

// 开发环境调试入口：控制台 `__store.getState()` 可看 past/hint（生产构建会被 tree-shake）
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __store?: typeof useStore }).__store = useStore;
}
