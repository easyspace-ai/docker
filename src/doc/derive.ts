import { useMemo } from 'react';
import type { BarPath, BomRow, CablePath, CellType, CollisionPair, Cutout, Doc, Elec, Enclosure, Flat, Pack, Vec3 } from './types';
import { packOf, typeOf } from './defaults';
import { packBBox, packWorldBBox, unionBBox } from '../domain/layout';
import { buildBars, checkTopology, type Topology, type TopoCheck } from '../domain/routing';
import { cellRefs, fitCheck, unfoldParts, type Fit } from '../domain/enclosure';
import { checkCollisions } from '../domain/collision';
import { aggregateElec, computeElec, elecConsistent } from '../domain/electrical';
import { buildBom } from '../domain/bom';
import { cutoutOverflow, effectiveCutouts, partHitsBox, partOverflow } from '../domain/parts';
import { checkHoles, type HoleCheckResult } from '../domain/holeCheck';
import { buildBalance, type BalanceResult } from '../domain/balance';
import { bmsAutoSpot, faceLabel, type BmsSpot } from '../domain/bmsPlace';
import { useStore } from './store';

/** 接触 / 引出统计（对齐参考工具的右侧结果面板） */
export interface PackStats {
  /** 串间过渡段数 */
  transitions: number;
  /** 每个过渡的接触点（单侧） */
  contacts: number;
  /** 总正 / 总负落点编号 */
  plusNo: number;
  minusNo: number;
  /** B− 与 B+ 的直线距离 mm */
  leadDist: number;
}

export interface PackDerived {
  pack: Pack;
  type: CellType;
  /** 仓坐标系包围盒 */
  bbox: { min: Vec3; max: Vec3 };
  /** 包局部坐标的铜排（渲染时随包一起平移） */
  bars: BarPath[];
  barLength: number;
  topology: Topology;
  check: TopoCheck;
  elec: Elec;
  /** 该包上方还有别的包 → 层间隔板生效 */
  stacked: boolean;
  /** 保护板贴面判定（引出点就近 / 板面偏移） */
  bmsSpot: BmsSpot;
  /** 保护板到总正/总负的线缆（包局部坐标） */
  cables: CablePath[];
  /** 电压采样线（均衡线）：每颗电芯一根 + 主干 */
  balance: BalanceResult;
  /** 包到仓内壁的六向余量（mm，负数=越界） */
  clearance: { left: number; right: number; front: number; back: number; top: number; bottom: number };
  stats: PackStats;
}

/** 总正/总负引出点 → 保护板，按「先抬高、再水平、最后贴板」四点走线 */
function buildCables(pack: Pack, type: CellType, bars: BarPath[], enc: Enclosure): CablePath[] {
  if (!pack.cable.enabled || !pack.bms.enabled) return [];
  const leads = bars.filter((b) => b.kind === 'leadPlus' || b.kind === 'leadMinus');
  if (leads.length === 0) return [];

  const bb = packBBox(pack, type);
  const cx = (bb.min[0] + bb.max[0]) / 2;
  const cz = (bb.min[2] + bb.max[2]) / 2;
  const cy = (bb.min[1] + bb.max[1]) / 2;
  const [sw, sh] = pack.bms.size;
  const th = pack.bms.thickness;
  const spot = bmsAutoSpot(pack, type, enc, bars, pack.bms.size);
  const panel = pack.bms.auto ? spot.panel : pack.bms.panel;
  const uv = pack.bms.auto ? spot.uv : pack.bms.uv;
  // BMS 靠内腔一侧的板面（含板面内偏移）
  let to: Vec3;
  if (panel === 'front') to = [cx + uv[0], cy + uv[1], enc.d / 2 - th];
  else if (panel === 'back') to = [cx + uv[0], cy + uv[1], -enc.d / 2 + th];
  else if (panel === 'right') to = [enc.w / 2 - th, cy + uv[1], cz + uv[0]];
  else if (panel === 'left') to = [-enc.w / 2 + th, cy + uv[1], cz + uv[0]];
  else to = [cx + uv[0], panel === 'top' ? enc.h - th : th, cz + uv[1]];

  const topY = Math.max(to[1], bb.max[1]);
  const out: CablePath[] = [];
  for (const b of leads) {
    const from = b.pts[b.pts.length - 1]!;
    const rise = from[1] + 24;
    // 在 BMS 板上缘收口，再沿板面下到中心，避免从上方直插穿电芯
    const edge: Vec3 = [to[0], Math.min(to[1] + sh / 2 - 4, to[1] + sh / 2 - 4), to[2]];
    const mid: Vec3 = [from[0] * 0.35 + to[0] * 0.65, Math.max(rise, topY) + 10, from[2] * 0.35 + to[2] * 0.65];
    const pts: Vec3[] = [from, [from[0], rise, from[2]], mid, edge, to];
    let len = 0;
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1]!;
      const c = pts[i]!;
      len += Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    }
    out.push({ id: `cable_${b.id}`, plus: b.kind === 'leadPlus', pts, length: Math.round(len) });
  }
  return out;
}

export interface Derived {
  packs: PackDerived[];
  active: PackDerived;
  elec: Elec;
  elecWarn: boolean;
  flats: Flat[];
  flat: Flat;
  /** 手绘开孔 + 元器件联动开孔 */
  cutouts: Cutout[];
  /** 开孔冲突（孔-孔 / 孔-元器件 / 孔-折弯边） */
  holes: HoleCheckResult;
  collisions: CollisionPair[];
  bom: BomRow[];
  fit: Fit;
  bbox: { min: Vec3; max: Vec3 };
  size: { x: number; y: number; z: number };
  problems: string[];
}

const cache = new WeakMap<Doc, Derived>();

export function derive(doc: Doc): Derived {
  const hit = cache.get(doc);
  if (hit) return hit;

  const packs: PackDerived[] = doc.packs.map((pack) => {
    const type = typeOf(doc, pack.typeId);
    const { bars, topology } = buildBars(pack, type);
    let barLength = 0;
    for (const b of bars) {
      for (let i = 1; i < b.pts.length; i += 1) {
        const a = b.pts[i - 1]!;
        const c = b.pts[i]!;
        barLength += Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
      }
    }
    const elec = computeElec(pack, type);
    const P = elec.parallel;
    const transitions = Math.max(0, elec.series - 1);
    const plusNo = pack.lead?.plusNo ?? (pack.cells[0]?.no ?? 1);
    const minusNo = pack.lead?.minusNo ?? (pack.cells[pack.cells.length - 1]?.no ?? 1);
    const cPlus = pack.cells.find((c) => c.no === plusNo);
    const cMinus = pack.cells.find((c) => c.no === minusNo);
    const leadDist =
      cPlus && cMinus
        ? Math.hypot(cPlus.pos[0] - cMinus.pos[0], cPlus.pos[2] - cMinus.pos[2])
        : 0;
    return {
      pack,
      type,
      bbox: packWorldBBox(pack, type),
      bars,
      barLength,
      topology,
      check: checkTopology(pack, type),
      elec,
      stacked: false,
      bmsSpot: bmsAutoSpot(pack, type, doc.enclosure, bars, pack.bms.size),
      cables: [],
      balance: { paths: [], length: 0, wires: 0, gauge: 0 },
      clearance: { left: 0, right: 0, front: 0, back: 0, top: 0, bottom: 0 },
      stats: {
        transitions,
        contacts: P,
        plusNo,
        minusNo,
        leadDist: Number(leadDist.toFixed(0)),
      },
    };
  });

  // 线缆依赖包外廓（BMS 贴壁位置）
  for (const p of packs) {
    p.cables = buildCables(p.pack, p.type, p.bars, doc.enclosure);
    p.balance = buildBalance(p.pack, p.type, doc.enclosure);
  }

  // 六向余量：包外廓到仓内壁（负数=越界）
  for (const p of packs) {
    const enc = doc.enclosure;
    p.clearance = {
      left: p.bbox.min[0] + enc.w / 2,
      right: enc.w / 2 - p.bbox.max[0],
      back: p.bbox.min[2] + enc.d / 2,
      front: enc.d / 2 - p.bbox.max[2],
      bottom: p.bbox.min[1],
      top: enc.h - p.bbox.max[1],
    };
  }

  // 是否被压在下面：上方还有别的可见包
  for (const p of packs) {
    const top = p.bbox.max[1];
    p.stacked = packs.some((q) => q !== p && q.pack.visible && q.bbox.min[1] >= top - 1);
  }

  const refs = packs.map((p) => ({ pack: p.pack, type: p.type }));
  const activePackObj = packOf(doc, doc.activeId);
  const active = packs.find((p) => p.pack.id === activePackObj.id) ?? packs[0]!;
  const elec = aggregateElec(packs.map((p) => p.elec));
  const cutouts = effectiveCutouts(doc.enclosure);
  const flats = unfoldParts(doc.enclosure, cutouts);
  const flat = flats[0]!;
  // 展开图参考线：所有可见包的电芯投影到底板，前后面板补一条电芯顶面高度线
  const refCells = packs
    .filter((q) => q.pack.visible)
    .flatMap((q) =>
      q.pack.cells.map((c) => ({
        x: c.pos[0] + q.pack.origin[0],
        z: c.pos[2] + q.pack.origin[2],
        t: q.type.t,
        w: q.type.w,
        h: c.pos[1] + q.type.h,
        rot: c.rot,
      })),
    );
  flat.refs = cellRefs(flat, doc.enclosure, refCells);
  const collisions = checkCollisions(
    refs.filter((r) => r.pack.visible),
    doc.enclosure,
  );
  const fit = fitCheck(doc.enclosure, refs);
  const bom = buildBom({
    packs: packs.map((p) => ({ pack: p.pack, type: p.type, elec: p.elec, bars: p.bars, cables: p.cables, balance: p.balance })),
    enc: doc.enclosure,
    elec,
    cutouts,
  });

  const bbox = unionBBox(refs);
  const size = {
    x: bbox.max[0] - bbox.min[0],
    y: bbox.max[1] - bbox.min[1],
    z: bbox.max[2] - bbox.min[2],
  };

  const problems: string[] = [];
  packs.forEach((p) => {
    p.check.problems.forEach((s) => problems.push(`${packs.length > 1 ? `${p.pack.name}：` : ''}${s}`));
  });
  if (!fit.ok) problems.push('电芯包超出电池仓内腔');
  if (collisions.length > 0) problems.push(`${collisions.length} 处干涉`);
  for (const p of doc.enclosure.parts ?? []) {
    if (partOverflow(doc.enclosure, p) > 0) problems.push(`元器件「${p.label}」超出所在面板`);
    if (bbox.min[0] !== Infinity && partHitsBox(doc.enclosure, p, bbox)) {
      problems.push(`元器件「${p.label}」与电芯包干涉`);
    }
  }
  for (const c of doc.enclosure.cutouts.filter((q) => !q.partId)) {
    if (cutoutOverflow(doc.enclosure, c) > 0) problems.push(`开孔「${c.label}」超出所在面板边框`);
  }
  const holes = checkHoles(doc.enclosure);
  for (const it of holes.issues.filter((i) => i.sev === 'bad')) problems.push(it.text);
  if (holes.warnCount > 0) {
    const first = holes.issues.find((i) => i.sev === 'warn');
    problems.push(`${holes.warnCount} 处开孔边距告警（${first ? first.text : ''}）`);
  }
  if (!elecConsistent(packs.map((p) => p.elec)) && packs.length > 1) {
    problems.push('各包串数不一致，无法直接并联');
  }

  const d: Derived = {
    packs,
    active,
    elec,
    elecWarn: !elecConsistent(packs.map((p) => p.elec)),
    flats,
    flat,
    cutouts,
    holes,
    collisions,
    bom,
    fit,
    bbox,
    size,
    problems,
  };
  cache.set(doc, d);
  return d;
}

export function useDerived(): Derived {
  const doc = useStore((s) => s.doc);
  return useMemo(() => derive(doc), [doc]);
}
