import type { BarPath, BomRow, CellType, Cutout, Elec, Enclosure, Pack } from '../doc/types';

export interface BomPack {
  pack: Pack;
  type: CellType;
  elec: Elec;
  bars: BarPath[];
  /** 内部线缆（可选，用于统计长度） */
  cables?: { length: number }[];
  /** 电压采样线（可选，用于统计线芯数与长度） */
  balance?: { wires: number; length: number; gauge: number };
}

export interface BomInput {
  packs: BomPack[];
  enc: Enclosure;
  elec: Elec;
  cutouts: Cutout[];
}

/** 汇总 BOM：同类物料按规格合并数量 */
export function buildBom(input: BomInput): BomRow[] {
  const { packs, enc, elec, cutouts } = input;
  const rows: BomRow[] = [];
  const alive = packs.filter((p) => p.elec.cellCount > 0);

  // 电芯按型号合并
  const cellMap = new Map<string, { qty: number; es: number; ep: number; v: number; cap: number }>();
  for (const p of alive) {
    const k = `${p.type.brand} ${p.type.model}`;
    const cur = cellMap.get(k) ?? { qty: 0, es: 0, ep: 0, v: p.elec.voltage, cap: p.elec.capacityAh };
    cur.qty += p.elec.cellCount;
    cur.es = Math.max(cur.es, p.elec.series);
    cur.ep += p.elec.parallel;
    cellMap.set(k, cur);
  }
  for (const [k, v] of cellMap) {
    const t = alive.find((p) => `${p.type.brand} ${p.type.model}` === k)!.type;
    rows.push({
      item: '电芯',
      spec: `${k} ${t.capAh}Ah ${t.volt}V`,
      qty: v.qty,
      unit: '只',
      note: `${v.es}S${v.ep}P`,
    });
  }

  if (enc.shell.enabled) {
    const area = (enc.w * enc.d * 2 + (enc.w + enc.d) * 2 * enc.h) / 1e6;
    rows.push({
      item: '箱体钣金',
      spec: `t=${enc.wall}mm 冷轧钢 / 铝板`,
      qty: 1,
      unit: '套',
      note: `展开面积约 ${area.toFixed(3)} m²`,
    });
  }

  const epoxy = alive.filter((p) => p.pack.epoxy.enabled);
  if (epoxy.length > 0) {
    rows.push({
      item: '环氧板',
      spec: `t=${epoxy[0]!.pack.epoxy.t}mm 3240`,
      qty: epoxy.length,
      unit: '张',
      note: `按包底面积下料`,
    });
  }
  const foam = alive.filter((p) => p.pack.foam.enabled);
  if (foam.length > 0) {
    rows.push({
      item: '阻燃泡棉',
      spec: `t=${foam[0]!.pack.foam.t}mm`,
      qty: foam.length,
      unit: '套',
      note: '四周及顶部缓冲',
    });
  }

  const bars = alive.flatMap((p) => p.bars);
  const barLen = bars.reduce((s, b) => {
    let l = 0;
    for (let i = 1; i < b.pts.length; i += 1) {
      const a = b.pts[i - 1]!;
      const c = b.pts[i]!;
      l += Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    }
    return s + l;
  }, 0);
  if (bars.length > 0) {
    rows.push({
      item: '铜排 / 镍片',
      spec: `宽 ${bars[0]!.width}mm × t${bars[0]!.thickness}mm`,
      qty: bars.length,
      unit: '条',
      note: `总长 ${Math.round(barLen)}mm`,
    });
  }

  const covers = alive.filter((p) => p.pack.cover.enabled);
  if (covers.length > 0) {
    rows.push({
      item: '上盖板',
      spec: `t=${covers[0]!.pack.cover.t}mm 环氧/绝缘板`,
      qty: covers.length,
      unit: '张',
      note: covers[0]!.pack.cover.vent.enabled ? '带泄压阀开孔' : '整板',
    });
  }
  const divs = alive.filter((p) => p.pack.divider.enabled);
  if (divs.length > 0) {
    rows.push({
      item: '层间隔板',
      spec: `t=${divs[0]!.pack.divider.t}mm`,
      qty: divs.length,
      unit: '张',
      note: '仅上层有包时使用',
    });
  }

  const cableLen = packs.reduce((acc, p) => acc + (p.cables?.reduce((a, c) => a + c.length, 0) ?? 0), 0);
  const cablePacks = alive.filter((p) => p.pack.cable.enabled && p.pack.bms.enabled);
  if (cablePacks.length > 0 && cableLen > 0) {
    rows.push({
      item: '保护板线缆',
      spec: `Ø${cablePacks[0]!.pack.cable.d}mm 硅胶线`,
      qty: Math.round(cableLen),
      unit: 'mm',
      note: '总正/总负 → BMS（估算，含弯曲余量需另加 10%）',
    });
  }

  const bal = packs.filter((p) => p.pack.balance?.enabled && p.pack.bms.enabled && p.balance);
  if (bal.length > 0) {
    const wires = bal.reduce((a, p) => a + (p.balance?.wires ?? 0), 0);
    const len = bal.reduce((a, p) => a + (p.balance?.length ?? 0), 0);
    rows.push({
      item: '电压采样线',
      spec: `AWG24 / ${bal[0]!.balance!.gauge}mm 线芯`,
      qty: Math.round(len),
      unit: 'mm',
      note: `${wires} 芯，每颗电芯一根 → 保护板（估算，含弯曲余量需另加 15%）`,
    });
  }

  const micaPacks = alive.filter((p) => p.pack.bms.enabled && (p.pack.bms.insulator?.enabled ?? true));
  if (micaPacks.length > 0) {
    rows.push({
      item: '保护板绝缘垫',
      spec: `云母 ${micaPacks[0]!.pack.bms.insulator?.t ?? 0.5}mm（+8mm 出边）`,
      qty: micaPacks.length,
      unit: '片',
      note: '按保护板开孔 / 螺柱位对齐',
    });
  }
  const standPacks = alive.filter((p) => p.pack.bms.enabled && (p.pack.bms.standoff?.enabled ?? true));
  if (standPacks.length > 0) {
    rows.push({
      item: 'M3 铜柱',
      spec: `Ø${standPacks[0]!.pack.bms.standoff?.d ?? 6}×${standPacks[0]!.pack.bms.standoff?.h ?? 8}mm`,
      qty: standPacks.length * 4,
      unit: '个',
      note: `保护板四角，共 ${standPacks.length} 块板`,
    });
  }
  const bms = alive.filter((p) => p.pack.bms.enabled);
  if (bms.length > 0) {
    rows.push({
      item: 'BMS 保护板',
      spec: `${bms[0]!.pack.bms.size[0]}×${bms[0]!.pack.bms.size[1]}×${bms[0]!.pack.bms.thickness}mm`,
      qty: bms.length,
      unit: '块',
      note: `${elec.series}S ${elec.capacityAh}A 持续`,
    });
  }
  // 元器件（贴面）按「种类 + 尺寸」合并
  const partMap = new Map<string, { qty: number; label: string; w: number; h: number; d: number }>();
  for (const p of enc.parts ?? []) {
    const k = `${p.kind}:${p.size[0]}x${p.size[1]}`;
    const cur = partMap.get(k) ?? { qty: 0, label: p.label, w: p.size[0], h: p.size[1], d: p.depth };
    cur.qty += 1;
    partMap.set(k, cur);
  }
  for (const v of partMap.values()) {
    rows.push({
      item: '元器件',
      spec: `${v.label} ${v.w}×${v.h}×${v.d}mm`,
      qty: v.qty,
      unit: '件',
      note: '贴面板安装',
    });
  }
  if (cutouts.length > 0) {
    rows.push({ item: '开孔加工', spec: '激光切割 / 冲压', qty: cutouts.length, unit: '处', note: '见展开图' });
  }
  rows.push({
    item: '紧固件',
    spec: 'M6 螺栓 + 平垫 + 弹垫',
    qty: Math.max(4, elec.cellCount * 2),
    unit: '套',
  });
  rows.push({
    item: '汇流排绝缘',
    spec: '青稞纸 / PET 绝缘片',
    qty: Math.max(1, Math.ceil(elec.cellCount / 4)),
    unit: '张',
  });
  return rows;
}

export function bomToCsv(rows: BomRow[]): string {
  const esc = (s: string | number): string => {
    const v = String(s);
    return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  const head = ['序号', '物料', '规格', '数量', '单位', '备注'];
  const body = rows.map((r, i) => [i + 1, r.item, r.spec, r.qty, r.unit, r.note ?? ''].map(esc).join(','));
  return [head.join(','), ...body].join('\r\n');
}
