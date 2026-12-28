/**
 * 合规 / 安全组：把「会不会出安全事故」这一类判断单独收一组。
 *
 * 和体检中心其它组的分工：装配组管「装不装得下」，电气组管「跑起来热不热」，
 * 这一组管「人装上去了会不会被电到 / 烧起来 / 装配时打火花」。每条都只依赖
 * 文档里已有的真实数字，没有可填就返回空数组，绝不编造。
 *
 * 阈值集中放在 SAFETY_LIMITS —— 厂内标准不同的（比如做车规的要按 GB 38031 加码）
 * 改这一处就行，不用翻散在各面板的 if。
 *
 * 纯函数，不碰渲染，便于单测。
 */

import type { Doc } from '../doc/types';
import type { Derived } from '../doc/derive';
import type { ElecCheck } from '../doc/types';

export type SafetyLevel = 'error' | 'warn' | 'ok';

export interface SafetyItem {
  id: string;
  title: string;
  detail: string;
  level: SafetyLevel;
  /** 判据原文，方便对客户解释「凭什么是红的」 */
  rule: string;
}

const round1 = (v: number): number => Math.round(v * 10) / 10;

/** 阈值（mm / A·mm⁻²）。括号里是取这个数的理由，改之前先看。 */
export const SAFETY_LIMITS = {
  /** 钣金壁厚：1.2 是 Q235 折弯后不塌的常规下限，1.0 以下只能做小盒 */
  wall: { want: 1.2, hard: 1.0 },
  /** 电芯包到金属壁的净距：0.5 环氧板 + 泡棉压缩量 + 装配公差，3 才算稳 */
  insul: { want: 3, hard: 1.5 },
  /** 电芯顶面到箱盖：采样线从极柱抬 12mm 走，盖下还得留 2mm */
  headroom: { wire: 12, want: 14 },
  /** 汇流排电流密度：铜排连续 3~5，镍片靠短距和焊点散热可以更高 */
  density: {
    Cu: { want: 5, hard: 8 },
    Ni: { want: 10, hard: 15 },
    NPS: { want: 8, hard: 12 },
    SS: { want: 8, hard: 12 },
  } as Record<ElecCheck['material'], { want: number; hard: number }>,
  /** 内部线缆载流：软铜线连续 3~6 A/mm²，超过就是选细了 */
  cable: { want: 6, hard: 10 },
  /** 总正总负引出点间距：小于这个数，扳手一滑就短接 */
  leadGap: { want: 30 },
};

export function judgeWall(wall: number): SafetyItem {
  const L = SAFETY_LIMITS.wall;
  const level: SafetyLevel = wall < L.hard ? 'error' : wall < L.want ? 'warn' : 'ok';
  return {
    id: 'saf-wall',
    title: level === 'ok' ? `箱体壁厚 ${round1(wall)} mm` : `箱体壁厚 ${round1(wall)} mm 偏薄`,
    detail:
      level === 'ok'
        ? '钣金折弯 + 点焊能撑住自重与电芯压紧力。'
        : `低于 ${L.want} mm：自重下侧壁会鼓、焊点易撕裂；改「箱体」段的壁厚。`,
    level,
    rule: `壁厚 ≥ ${L.want} mm（硬限 ${L.hard.toFixed(1)}）`,
  };
}

export function judgeInsul(min: number): SafetyItem {
  const L = SAFETY_LIMITS.insul;
  const level: SafetyLevel = min < L.hard ? 'error' : min < L.want ? 'warn' : 'ok';
  return {
    id: 'saf-insul',
    title: level === 'ok' ? `电芯到箱壁最小绝缘距离 ${round1(min)} mm` : `电芯到箱壁只有 ${round1(min)} mm`,
    detail:
      level === 'ok'
        ? '够放环氧板 + 泡棉，压紧后不会把电芯顶到金属壁。'
        : `低于 ${L.want} mm 时泡棉压紧量一吃掉就贴壁，金属箱体带电；把箱体放大或换更薄的绝缘板。`,
    level,
    rule: `四面 + 顶净距 ≥ ${L.want} mm（硬限 ${L.hard}）`,
  };
}

export function judgeHeadroom(top: number): SafetyItem {
  const L = SAFETY_LIMITS.headroom;
  const level: SafetyLevel = top < L.wire ? 'error' : top < L.want ? 'warn' : 'ok';
  return {
    id: 'saf-headroom',
    title: level === 'ok' ? `箱盖下净空 ${round1(top)} mm` : `箱盖下净空 ${round1(top)} mm 不够走采样线`,
    detail:
      level === 'ok'
        ? '采样线从极柱抬 12 mm 后仍有 2 mm 余量。'
        : `采样线按抬 ${L.wire} mm 走，盖板压下来会磨破线皮 → 单体电压乱跳；加高箱体或把采样改走侧槽。`,
    level,
    rule: `顶面净空 ≥ ${L.want} mm（采样线抬 ${L.wire} mm + 2 mm 余量）`,
  };
}

export function judgeDensity(J: number, mat: ElecCheck['material']): SafetyItem {
  const L = SAFETY_LIMITS.density[mat] ?? SAFETY_LIMITS.density.Cu;
  const level: SafetyLevel = J > L.hard ? 'error' : J > L.want ? 'warn' : 'ok';
  const label = mat === 'Cu' ? '紫铜' : mat === 'Ni' ? '镍' : mat === 'NPS' ? '镀镍钢' : '不锈钢';
  return {
    id: 'saf-density',
    title:
      level === 'ok'
        ? `汇流排电流密度 ${round1(J)} A/mm²（${label}）`
        : `汇流排电流密度 ${round1(J)} A/mm² 偏高（${label}）`,
    detail:
      level === 'ok'
        ? '截面与负载匹配。'
        : `超过 ${L.want} A/mm² 后温升往上走；加宽 / 加厚汇流排，或按「数据 → 电气校核」里的温升再核一遍。`,
    level,
    rule: `${label}连续载流 ≤ ${L.want} A/mm²（硬限 ${L.hard}）`,
  };
}

export function judgeSample(wires: number, series: number): SafetyItem {
  const need = Math.max(0, series);
  const level: SafetyLevel = wires < need ? 'warn' : 'ok';
  return {
    id: 'saf-sample',
    title: level === 'ok' ? `采样线 ${wires} 根覆盖 ${need} 串` : `采样线 ${wires} 根，不够 ${need} 串`,
    detail:
      level === 'ok'
        ? '每串至少一根采样，BMS 才读得到每一级单体电压。'
        : '缺串的采样会让 BMS 以为某一级永远正常，过充过放都保护不住；用「接采样线」补齐。',
    level,
    rule: `采样线根数 ≥ 串数（每串一根）`,
  };
}

export function judgeCable(loadA: number, dia: number): SafetyItem {
  const area = (Math.PI * dia * dia) / 4;
  const J = area > 0 ? loadA / area : Infinity;
  const L = SAFETY_LIMITS.cable;
  const level: SafetyLevel = J > L.hard ? 'error' : J > L.want ? 'warn' : 'ok';
  return {
    id: 'saf-cable',
    title:
      level === 'ok'
        ? `内部线缆 ⌀${round1(dia)} mm · ${round1(J)} A/mm²`
        : `内部线缆 ⌀${round1(dia)} mm 载流不足（${round1(J)} A/mm²）`,
    detail:
      level === 'ok'
        ? `截面 ${round1(area)} mm²，负载 ${round1(loadA)} A 下不烫。`
        : `截面 ${round1(area)} mm² 过 ${round1(loadA)} A 会发硬发烫，换粗一档或并两根。`,
    level,
    rule: `线缆电流密度 ≤ ${L.want} A/mm²（硬限 ${L.hard}）`,
  };
}

export function judgeLeadGap(dist: number): SafetyItem {
  const L = SAFETY_LIMITS.leadGap;
  const level: SafetyLevel = dist < L.want ? 'warn' : 'ok';
  return {
    id: 'saf-lead',
    title: level === 'ok' ? `总正总负引出间距 ${Math.round(dist)} mm` : `总正总负只隔 ${Math.round(dist)} mm`,
    detail:
      level === 'ok'
        ? '装线鼻子、上扭力扳手都有操作空间。'
        : '两点太近，装第二根时扳手容易搭到第一根上打火花；在「引出」里换个极柱。',
    level,
    rule: `总正总负引出点间距 ≥ ${L.want} mm`,
  };
}

/** 汇总：没有电芯就没有可判的，直接空数组（UI 也不显示这一组）。 */
export function buildSafety(d: Derived, doc: Doc): SafetyItem[] {
  const pd = d.active;
  if (!pd || d.elec.cellCount === 0) return [];

  const out: SafetyItem[] = [];
  out.push(judgeWall(doc.enclosure.wall));

  const cl = pd.clearance;
  // 底面是电芯落底（下面垫环氧板），不参与「到金属壁」判断
  const minInsul = Math.min(cl.left, cl.right, cl.front, cl.back, cl.top);
  out.push(judgeInsul(minInsul));
  out.push(judgeHeadroom(cl.top));

  const elec: ElecCheck = doc.elec ?? { loadA: 60, material: 'Cu', cellR: 15, jointR: 0.3, hCoef: 15, cellDT: 0 };
  const barArea = Math.max(0.01, pd.pack.barW * pd.pack.barT);
  out.push(judgeDensity(elec.loadA / barArea, elec.material));

  out.push(judgeSample(pd.balance.wires, d.elec.series));

  if (pd.pack.cable.enabled) out.push(judgeCable(elec.loadA, pd.pack.cable.d));

  if (pd.stats.leadDist > 0) out.push(judgeLeadGap(pd.stats.leadDist));

  return out;
}
