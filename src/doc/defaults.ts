import type { Cell, CellType, Doc, Enclosure, Pack } from './types';
import { CELL_LIBRARY } from '../data/cells';
import { centerPack, newId, pitch, renumber } from '../domain/layout';

export function typeOf(doc: Doc, id: string): CellType {
  return doc.library.find((c) => c.id === id) ?? doc.library[0]!;
}

export function packOf(doc: Doc, id?: string): Pack {
  return doc.packs.find((p) => p.id === (id ?? doc.activeId)) ?? doc.packs[0]!;
}

export function activePack(doc: Doc): Pack {
  return packOf(doc, doc.activeId);
}

/** 型号向后兼容：补齐极柱尺寸 / 间距 / 布置方式，避免老存档极柱重合 */
export function normalizeType(input: CellType): CellType {
  const t = { ...input };
  const form = t.form ?? 'prism';
  const termShape = t.termShape ?? 'square';
  const raw = Array.isArray(t.termSize) ? t.termSize : [];
  const a = Number.isFinite(raw[0]) ? Number(raw[0]) : termShape === 'round' ? Math.max(6, t.w * 0.28) : 30;
  const b = Number.isFinite(raw[1]) ? Number(raw[1]) : a;
  const gapRaw = Number.isFinite(t.termGap) ? Number(t.termGap) : 0;
  const gap = gapRaw > 0 ? gapRaw : form === 'cylinder' ? t.w * 0.6 : Math.max(30, t.w * 0.5);
  return { ...t, form, termShape, termSize: [a, b], termGap: gap, termLayout: t.termLayout ?? 'same-end' };
}

export function defaultType(doc: Doc): CellType {
  return typeOf(doc, activePack(doc)?.typeId ?? '');
}

function grid(type: CellType, gap: number, cols: number, rows: number): Cell[] {
  const { px, pz } = pitch(type, gap);
  const cells: Cell[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      cells.push({
        id: newId('c'),
        no: 0,
        pos: [c * px, 0, r * pz],
        flipped: false,
        rot: 0,
      });
    }
  }
  return cells;
}

export function createPack(
  type: CellType,
  opts?: { name?: string; cols?: number; rows?: number; parallel?: number; gap?: number },
): Pack {
  const gap = opts?.gap ?? 3;
  const pack: Pack = {
    id: newId('pk'),
    name: opts?.name ?? '电池包 A',
    visible: true,
    origin: [0, 0, 0],
    typeId: type.id,
    gap,
    parallel: opts?.parallel ?? 1,
    cells: grid(type, gap, opts?.cols ?? 4, opts?.rows ?? 3),
    epoxy: { enabled: true, t: 2 },
    foam: { enabled: true, t: 1 },
    bms: {
      enabled: true,
      auto: true,
      size: [180, 110],
      thickness: 12,
      panel: 'right',
      uv: [0, 0],
      rotate: 0,
      insulator: { enabled: true, t: 0.5 },
      standoff: { enabled: true, d: 6, h: 8 },
    },
    balance: { enabled: true, gauge: 1.5 },
    cover: { enabled: true, t: 2, vent: { enabled: true, kind: 'circle', d: 40, w: 60, h: 40 } },
    divider: { enabled: true, t: 2 },
    cable: { enabled: true, d: 12 },
    barW: 26,
    barT: 1.4,
    removedBars: [],
    manualEdges: [],
    route: { start: 'back-left', axis: 'row' },
  };
  centerPack(pack, type);
  renumber(pack, type);
  return pack;
}

/** 把旧版/外部来的包补齐缺失字段（bms/cable 等），并重新分配 id */
export function normalizePack(input: Pack, type: CellType): Pack {
  const base = createPack(type);
  const p = input as Partial<Pack>;
  const merged: Pack = {
    ...base,
    ...p,
    id: newId('pk'),
    epoxy: { ...base.epoxy, ...(p.epoxy ?? {}) },
    foam: { ...base.foam, ...(p.foam ?? {}) },
    bms: {
      ...base.bms,
      ...(p.bms ?? {}),
      insulator: { ...base.bms.insulator, ...(p.bms?.insulator ?? {}) },
      standoff: { ...base.bms.standoff, ...(p.bms?.standoff ?? {}) },
    },
    balance: { ...base.balance, ...(p.balance ?? {}) },
    cover: { ...base.cover, ...(p.cover ?? {}), vent: { ...base.cover.vent, ...(p.cover?.vent ?? {}) } },
    divider: { ...base.divider, ...(p.divider ?? {}) },
    cable: { ...base.cable, ...(p.cable ?? {}) },
    route: { ...base.route, ...(p.route ?? {}) },
    cells: (Array.isArray(p.cells) && p.cells.length > 0 ? p.cells : base.cells).map((c) => ({ ...c, id: newId('c') })),
    removedBars: p.removedBars ?? [],
    manualEdges: p.manualEdges ?? [],
    barW: p.barW ?? base.barW,
    barT: p.barT ?? base.barT,
    gap: p.gap ?? base.gap,
    parallel: p.parallel ?? base.parallel,
    typeId: p.typeId ?? base.typeId,
    name: p.name ?? base.name,
    origin: p.origin ?? base.origin,
    visible: p.visible ?? true,
  };
  return merged;
}

export function createEnclosure(): Enclosure {
  return {
    w: 340,
    h: 232,
    d: 580,
    wall: 2,
    // top 14：采样线从极柱抬 12 mm 走，盖下再留 2 mm —— 默认工程不该自己就不过体检
    clearance: { left: 3, right: 3, bottom: 2, top: 14, front: 3, back: 3 },
    visible: true,
    shell: { enabled: true, t: 2, opacity: 0.09, solid: false },
    cutouts: [
      { id: newId('cut'), panel: 'left', kind: 'circle', w: 0, h: 0, r: 25, uv: [0, 30], label: '航插孔' },
    ],
    parts: [
      {
        id: newId('pt'),
        kind: 'display',
        label: '显示屏',
        panel: 'front',
        uv: [0, 24],
        size: [110, 58],
        depth: 8,
        cut: true,
      },
    ],
    bend: { r: 1, k: 0.42 },
    ext: { enabled: false, side: 'pz', w: 120, d: 150, align: 'corner' },
  };
}

/** 空白工程：一个 0 芯的电池包 + 默认箱体，从零开始排 */
export function createBlankDoc(): Doc {
  const library = CELL_LIBRARY.map((c) => ({ ...c, builtin: true }));
  const type = library[0]!;
  const pack = createPack(type, { name: '电池包 A', cols: 1, rows: 1 });
  pack.cells = [];
  pack.origin = [0, 0, 0];
  pack.bms.enabled = false;
  pack.balance.enabled = false;
  pack.cover.enabled = false;
  return {
    version: 2,
    name: '未命名项目',
    enclosure: createEnclosure(),
    library,
    packs: [pack],
    activeId: pack.id,
    view: { clip: 1, explode: 0, showNumbers: true, showBars: true, showCuts: true, showAids: true,
    showDims: true,
    wallBox: false,
    numScale: 1,
    numLift: 0,
  },
    elec: { loadA: 60, material: 'Ni', cellR: 15, jointR: 0.3, hCoef: 15, cellDT: 0 },
  };
}

export function createDoc(): Doc {
  const library = CELL_LIBRARY.map((c) => ({ ...c, builtin: true }));
  const type = library[0]!;
  const pack = createPack(type, { name: '电池包 A', cols: 4, rows: 3 });
  return {
    version: 2,
    name: '未命名项目',
    enclosure: createEnclosure(),
    library,
    packs: [pack],
    activeId: pack.id,
    view: { clip: 1, explode: 0, showNumbers: true, showBars: true, showCuts: true, showAids: true,
    showDims: true,
    wallBox: false,
    numScale: 1,
    numLift: 0,
  },
    elec: { loadA: 60, material: 'Ni', cellR: 15, jointR: 0.3, hCoef: 15, cellDT: 0 },
  };
}
