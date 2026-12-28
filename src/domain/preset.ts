import type { Doc, Enclosure, Pack, Preset, PresetField } from '../doc/types';

/**
 * 预设的参数分组（对齐视频里「预设 - 全部参数」那种按组勾选）。
 * 存的时候记下勾了哪几组，应用的时候也只覆盖这几组，其它参数保持当前工程不动。
 */
export const PRESET_FIELDS: { key: PresetField; label: string; hint: string }[] = [
  { key: 'enc', label: '箱体', hint: '内宽/内高/内深、板厚、六向余量、外壳、异形仓、折弯 K' },
  { key: 'cell', label: '电芯', hint: '电芯型号（其余电芯参数在「排布」里）' },
  { key: 'group', label: '电池组', hint: '并数 P、极柱同侧、总正/总负落点、BMS 线缆' },
  { key: 'layout', label: '排布', hint: '电芯间隙、整份电芯阵列与编号、排布方式、起始角/走向' },
  { key: 'route', label: '走线', hint: '铜排宽/厚、已删除的铜排、手动连线' },
  { key: 'parts', label: '开孔/元器件', hint: '手绘开孔、元器件（含联动开孔）' },
  { key: 'cover', label: '包覆', hint: '环氧板、泡棉、保护板 BMS、上盖板 + 泄压阀、层间隔板' },
];

export const ALL_PRESET_FIELDS: PresetField[] = PRESET_FIELDS.map((f) => f.key);

export const PRESET_FIELD_LABEL: Record<PresetField, string> = PRESET_FIELDS.reduce(
  (acc, f) => { acc[f.key] = f.label; return acc; },
  {} as Record<PresetField, string>,
);

/** 老预设没有 fields 字段，按「全部」处理 */
export function presetFields(p: Preset): PresetField[] {
  if (!p.fields || p.fields.length === 0) return ALL_PRESET_FIELDS;
  const known = p.fields.filter((f) => ALL_PRESET_FIELDS.includes(f));
  return known.length ? known : ALL_PRESET_FIELDS;
}

/** 单包：按勾选组覆盖到当前包（未勾的组保持现状） */
export function applyPackGroups(dst: Pack, src: Pack, fields: PresetField[]): void {
  const has = (f: PresetField): boolean => fields.includes(f);
  if (has('cell')) dst.typeId = src.typeId;
  if (has('group')) {
    dst.parallel = src.parallel;
    dst.poleSame = src.poleSame;
    dst.lead = src.lead ? { ...src.lead } : undefined;
    dst.cable = { ...src.cable };
  }
  if (has('layout')) {
    dst.gap = src.gap;
    dst.cells = src.cells.map((c) => ({ ...c }));
    dst.route = { ...src.route };
    dst.layout = src.layout;
    dst.size = src.size ? ([src.size[0], src.size[1]] as [number, number]) : undefined;
  }
  if (has('route')) {
    dst.barW = src.barW;
    dst.barT = src.barT;
    dst.removedBars = [...src.removedBars];
    dst.manualEdges = src.manualEdges.map((e) => ({ ...e, from: { ...e.from }, to: { ...e.to } }));
  }
  if (has('cover')) {
    dst.epoxy = { ...src.epoxy };
    dst.foam = { ...src.foam };
    dst.bms = {
      ...src.bms,
      size: [src.bms.size[0], src.bms.size[1]],
      uv: [src.bms.uv[0], src.bms.uv[1]],
      rotate: src.bms.rotate,
      insulator: { ...src.bms.insulator },
      standoff: { ...src.bms.standoff },
    };
    dst.cover = { ...src.cover, vent: { ...src.cover.vent } };
    dst.divider = { ...src.divider };
  }
}

/** 箱体本体：只搬几何与外壳，开孔/元器件属于「开孔/元器件」组 */
export function applyEnclosureGroups(dst: Enclosure, src: Enclosure, fields: PresetField[]): void {
  const has = (f: PresetField): boolean => fields.includes(f);
  if (has('enc')) {
    dst.w = src.w;
    dst.h = src.h;
    dst.d = src.d;
    dst.wall = src.wall;
    dst.clearance = { ...src.clearance };
    dst.shell = { ...src.shell };
    dst.bend = { ...src.bend };
    dst.ext = {
      ...src.ext,
      // 扩展仓里的方位对象浅拷贝即可（都是数值/字符串）
    };
  }
  if (has('parts')) {
    dst.cutouts = src.cutouts.map((c) => ({
      ...c,
      uv: [c.uv[0], c.uv[1]] as [number, number],
      poly: c.poly ? c.poly.map((p) => [p[0], p[1]] as [number, number]) : undefined,
    }));
    dst.parts = src.parts.map((p) => ({
      ...p,
      uv: [p.uv[0], p.uv[1]] as [number, number],
      size: [p.size[0], p.size[1]] as [number, number],
    }));
  }
}

/** 该预设是否只含箱体/开孔（这种预设不动包本身） */
export function onlyShellFields(fields: PresetField[]): boolean {
  return fields.every((f) => f === 'enc' || f === 'parts');
}

/** 批量应用里"只含箱体/开孔"的预设：直接叠到当前箱体，不新增包 */
export function applyEnclosureGroupsOnly<T extends Enclosure>(
  dst: T, src: Enclosure, fields: PresetField[], cloneFn: <V>(v: V) => V,
): T {
  const out = cloneFn(dst);
  applyEnclosureGroups(out, src, fields);
  return out;
}

/** 一次应用：项目预设 = 整套包；单包预设 = 覆盖当前包 */
export interface PresetApplyResult {
  packs: Pack[];
  activeId: string;
  enclosure: Enclosure;
}

export function applyPresetToDoc(doc: Doc, preset: Preset, normalize: (p: Pack) => Pack, cloneFn: <T>(v: T) => T): PresetApplyResult {
  const fields = presetFields(preset);
  const enclosure = cloneFn(doc.enclosure);
  const packs = doc.packs.map((p) => cloneFn(p));
  let activeId = doc.activeId;

  applyEnclosureGroups(enclosure, preset.enclosure, fields);

  if (preset.scope === 'project' && preset.packs?.length && !onlyShellFields(fields)) {
    const next = preset.packs.map((pk) => normalize(cloneFn(pk)));
    return { packs: next, activeId: next[0]!.id, enclosure };
  }

  if (preset.pack && !onlyShellFields(fields)) {
    const src = normalize(cloneFn(preset.pack));
    const i = packs.findIndex((p) => p.id === doc.activeId);
    if (i >= 0) applyPackGroups(packs[i]!, src, fields);
    else {
      packs.push(src);
      activeId = src.id;
    }
  }
  return { packs, activeId, enclosure };
}
