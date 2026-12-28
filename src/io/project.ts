import type { Doc, Pack } from '../doc/types';
import { createDoc, createEnclosure, createPack, normalizeType } from '../doc/defaults';

export interface ProjectFile {
  app: 'packforge';
  version: 2;
  savedAt: string;
  doc: Doc;
}

export function toProject(doc: Doc): string {
  const file: ProjectFile = {
    app: 'packforge',
    version: 2,
    savedAt: new Date().toISOString(),
    doc,
  };
  return JSON.stringify(file, null, 2);
}

/** 把 v1（单包 pack）升级成 v2（packs[]） */
function migrate(raw: Record<string, unknown>): Doc {
  const base = createDoc();
  const enc0 = createEnclosure();
  const rawEnc = raw.enclosure as Record<string, unknown> | undefined;
  const enclosure = { ...enc0, ...(rawEnc ?? {}) } as Doc['enclosure'];
  if (!enclosure.shell) enclosure.shell = enc0.shell;
  if (!Array.isArray(enclosure.cutouts)) enclosure.cutouts = [];
  if (!Array.isArray(enclosure.parts)) enclosure.parts = [];
  if (!enclosure.bend) enclosure.bend = { ...enc0.bend };

  const oldPack = raw.pack as (Partial<Pack> & Record<string, unknown>) | undefined;
  if (oldPack) {
    const pack: Pack = {
      id: (oldPack.id as string) ?? base.packs[0]!.id,
      name: (oldPack.name as string) ?? '电池包 A',
      visible: true,
      origin: [0, 0, 0],
      typeId: (oldPack.typeId as string) ?? base.library[0]!.id,
      gap: (oldPack.gap as number) ?? 3,
      parallel: (oldPack.parallel as number) ?? 1,
      cells: (oldPack.cells as Pack['cells']) ?? [],
      epoxy: (oldPack.epoxy as Pack['epoxy']) ?? enc0.shell ? { enabled: true, t: 2 } : { enabled: false, t: 2 },
      foam: (oldPack.foam as Pack['foam']) ?? { enabled: true, t: 1 },
      bms: (oldPack.bms as Pack['bms']) ?? base.packs[0]!.bms,
      balance: (oldPack.balance as Pack['balance']) ?? { enabled: true, gauge: 1.5 },
      cover: { enabled: true, t: 2, vent: { enabled: true, kind: 'circle', d: 40, w: 60, h: 40 } },
      divider: { enabled: true, t: 2 },
      cable: { enabled: true, d: 12 },
    barW: 26,
      barT: 1.4,
      removedBars: (oldPack.removedBars as string[]) ?? [],
      manualEdges: [],
      route: { start: 'back-left', axis: 'row' },
    };
    if (oldPack.shell && enclosure.shell) {
      Object.assign(enclosure.shell, oldPack.shell as object);
    }
    if (Array.isArray(oldPack.cutouts) && (enclosure.cutouts as unknown[]).length === 0) {
      enclosure.cutouts = oldPack.cutouts as Doc['enclosure']['cutouts'];
    }
    return {
      version: 2,
      name: (raw.name as string) ?? '未命名项目',
      enclosure,
      library: (raw.library as Doc['library']) ?? base.library,
      packs: [pack],
      activeId: pack.id,
      view: { clip: 1, explode: 0, showNumbers: (oldPack.showNumbers as boolean) ?? true, showBars: true },
    };
  }
  return { ...base, name: (raw.name as string) ?? '未命名项目', enclosure };
}

/**
 * 深补包字段但**不动任何 id**：旧存档（早期 v2）缺 balance / cover.vent / route 这些后加的字段，
 * 直接 `as Doc` 会在渲染时读到 undefined.enabled 白屏；normalizePack 会重发 id，会打断
 * manualEdges 的引用，所以这里只用默认值兜底、id 与电芯 id 原样保留。
 */
function deepFillPack(p: Pack, type: Doc['library'][number]): Pack {
  const base = createPack(type);
  const o = p as Partial<Pack>;
  return {
    ...base,
    ...o,
    id: p.id ?? base.id,
    epoxy: { ...base.epoxy, ...(o.epoxy ?? {}) },
    foam: { ...base.foam, ...(o.foam ?? {}) },
    bms: {
      ...base.bms,
      ...(o.bms ?? {}),
      insulator: { ...base.bms.insulator, ...(o.bms?.insulator ?? {}) },
      standoff: { ...base.bms.standoff, ...(o.bms?.standoff ?? {}) },
    },
    balance: { ...base.balance, ...(o.balance ?? {}) },
    cover: { ...base.cover, ...(o.cover ?? {}), vent: { ...base.cover.vent, ...(o.cover?.vent ?? {}) } },
    divider: { ...base.divider, ...(o.divider ?? {}) },
    cable: { ...base.cable, ...(o.cable ?? {}) },
    route: { ...base.route, ...(o.route ?? {}) },
    cells: Array.isArray(o.cells) ? o.cells : base.cells,
    removedBars: o.removedBars ?? [],
    manualEdges: o.manualEdges ?? [],
  };
}

export function fromProject(text: string): Doc {
  const parsed = JSON.parse(text) as { doc?: Record<string, unknown> };
  const raw = parsed.doc;
  if (!raw || !Array.isArray(raw.library)) {
    throw new Error('不是有效的 PackForge 项目文件');
  }
  const doc = raw.version === 2 && Array.isArray(raw.packs) ? (raw as unknown as Doc) : migrate(raw);
  doc.library = doc.library.map(normalizeType);
  // 每个包按库里的电芯型号补齐缺失字段（旧存档升级不再白屏）
  doc.packs = doc.packs.map((pk) => {
    const type = doc.library.find((t) => t.id === pk.typeId) ?? doc.library[0]!;
    return deepFillPack(pk, type);
  });
  if (!doc.packs || doc.packs.length === 0) throw new Error('项目文件里没有电池包');
  if (!doc.view) doc.view = { clip: 1, explode: 0, showNumbers: true, showBars: true, numScale: 1, numLift: 0 };
  if (doc.view.showDims == null) doc.view.showDims = true;
  if (doc.view.wallBox == null) doc.view.wallBox = false;
  if (doc.view.numScale == null) doc.view.numScale = 1;
  if (doc.view.numLift == null) doc.view.numLift = 0;
  if (!Array.isArray(doc.enclosure.parts)) doc.enclosure.parts = [];
  if (!doc.enclosure.bend) doc.enclosure.bend = { r: 1, k: 0.42 };
  if (!doc.enclosure.ext) doc.enclosure.ext = { enabled: false, side: 'pz', w: 120, d: 150, align: 'corner' };
  // 实体外观是后加的字段：老工程的 shell 里没有 solid，界面会当成「既不是实体也不是透视」
  if (doc.enclosure.shell.solid == null) doc.enclosure.shell.solid = false;
  for (const p of doc.packs) {
    if (!p.route) p.route = { start: 'back-left', axis: 'row' };
    if (!p.cover) p.cover = { enabled: true, t: 2, vent: { enabled: true, kind: 'circle', d: 40, w: 60, h: 40 } };
    if (!p.divider) p.divider = { enabled: true, t: 2 };
    if (!p.cable) p.cable = { enabled: true, d: 12 };
    if (!p.bms) {
      p.bms = {
        enabled: true,
        auto: true,
        size: [180, 110],
        thickness: 12,
        panel: 'right',
        uv: [0, 0],
        rotate: 0,
        insulator: { enabled: true, t: 0.5 },
        standoff: { enabled: true, d: 6, h: 8 },
      };
    } else {
      if (p.bms.rotate == null) p.bms.rotate = 0;
      if (!p.bms.insulator) p.bms.insulator = { enabled: true, t: 0.5 };
      if (!p.bms.standoff) p.bms.standoff = { enabled: true, d: 6, h: 8 };
    }
    if (!p.epoxy) p.epoxy = { enabled: true, t: 2 };
    if (!p.foam) p.foam = { enabled: true, t: 1 };
    if (!Array.isArray(p.removedBars)) p.removedBars = [];
    if (!Array.isArray(p.manualEdges)) p.manualEdges = [];
  }
  if (!doc.activeId || !doc.packs.some((p) => p.id === doc.activeId)) doc.activeId = doc.packs[0]!.id;
  return doc;
}

/** 触发浏览器下载：文本 / 二进制 Blob 都走这里 */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1200);
}

export function download(filename: string, text: string, mime = 'text/plain;charset=utf-8'): void {
  downloadBlob(filename, new Blob([text], { type: mime }));
}
