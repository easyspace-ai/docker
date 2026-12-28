/**
 * 电压采样线（均衡线）：每颗电芯的正极引一根细线，先竖直抬起，再收到包前缘的走线槽，
 * 沿槽汇成一条线束送到保护板。纯几何计算，3D / BOM / 统计共用同一份。
 */
import type { CablePath, CellType, Enclosure, Pack, Vec3 } from '../doc/types';
import { packBBox, terminals } from './layout';

export interface BalanceResult {
  /** 每颗电芯一根 + 最后的线束主干 */
  paths: CablePath[];
  /** 总长度（mm） */
  length: number;
  /** 真实线芯数（= 电芯数） */
  wires: number;
  /** 线径（mm），仅用于展示与 BOM */
  gauge: number;
}

const segLen = (a: Vec3, b: Vec3): number =>
  Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

const pathLen = (pts: Vec3[]): number => {
  let sum = 0;
  for (let i = 1; i < pts.length; i += 1) sum += segLen(pts[i - 1]!, pts[i]!);
  return sum;
};

/**
 * 采样线走向：
 *   极柱 → 抬起 12mm → 到包前缘的走线槽（z = 包前缘 + 6）同高的点 → 沿槽向中间收
 * 主干：从前缘槽中点 → 保护板中心（贴着板面进线）
 */
export function buildBalance(pack: Pack, type: CellType, enc: Enclosure): BalanceResult {
  const empty: BalanceResult = { paths: [], length: 0, wires: 0, gauge: 0 };
  if (!pack.balance?.enabled) return empty;
  if (!pack.bms.enabled) return empty;
  if (pack.cells.length === 0) return empty;

  const bb = packBBox(pack, type);
  const cx = (bb.min[0] + bb.max[0]) / 2;
  const topY = Math.max(...pack.cells.map((c) => c.pos[1] + type.h));
  const chanZ = bb.max[2] + 6;
  const chanY = topY + 12;
  const gauge = Math.max(0.4, pack.balance.gauge);

  const paths: CablePath[] = [];
  let length = 0;
  const sorted = [...pack.cells].sort((a, b) => a.no - b.no);
  sorted.forEach((c) => {
    const t = terminals(type, c);
    const p0: Vec3 = t.plus;
    const lift: Vec3 = [p0[0], chanY, p0[2]];
    const drop: Vec3 = [p0[0], chanY, chanZ];
    // 越靠边的电芯，进槽后向中间收的段越短；这样中间不会挤成一团
    const collect: Vec3 = [cx + (p0[0] - cx) * 0.25, chanY, chanZ];
    const pts = [p0, lift, drop, collect];
    paths.push({
      id: `bal-${c.id}`,
      plus: true,
      pts,
      length: pathLen(pts),
    });
    length += pathLen(pts);
  });

  // 主干线束：槽中点 → 保护板中心（BMS 关掉时不会有这行）
  const trunkStart: Vec3 = [cx, chanY, chanZ];
  const trunkEnd: Vec3 = [cx, chanY, chanZ];
  // 用 BMS 板在仓内的贴面位置收口：面中心 + 半块板宽，避免穿电芯
  const encHalfW = enc.w / 2;
  const encHalfD = enc.d / 2;
  const panel = pack.bms.panel;
  if (panel === 'front') trunkEnd[2] = encHalfD - pack.bms.thickness;
  else if (panel === 'back') trunkEnd[2] = -encHalfD + pack.bms.thickness;
  else if (panel === 'right') trunkEnd[0] = encHalfW - pack.bms.thickness;
  else if (panel === 'left') trunkEnd[0] = -encHalfW + pack.bms.thickness;
  else if (panel === 'top') trunkEnd[1] = enc.h - pack.bms.thickness;
  else trunkEnd[1] = pack.bms.thickness;
  trunkEnd[1] = Math.max(chanY, trunkEnd[1]);

  const trunk: CablePath = {
    id: 'bal-trunk',
    plus: true,
    pts: [trunkStart, trunkEnd],
    length: segLen(trunkStart, trunkEnd),
  };
  paths.push(trunk);
  length += trunk.length;

  return { paths, length, wires: sorted.length, gauge };
}
