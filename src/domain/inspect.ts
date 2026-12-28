/**
 * 体检中心：把散落在各面板里的检查项收成一张清单。
 *
 * 之前「有没有问题」要靠人自己找：拓扑异常在「走线」段、干涉在 HUD 一格、
 * 元器件越界在「设计」段的红字、电气温升在「数据」页……一个真实工位上有十来个
 * 判断点，全靠记。这里逐条算出来，给出「严重 / 提醒 / 通过」，能自动处理的直接给
 * 一个按钮（贴合箱体、开采样线、接内缆），不能自动的写清是哪一件、差多少。
 *
 * 纯函数，不碰渲染，便于单测。
 */

import type { Doc } from '../doc/types';
import type { Derived, PackDerived } from '../doc/derive';
import { checkLoad } from './eleccheck';
import { buildSafety } from './safety';

export type InspectLevel = 'error' | 'warn' | 'ok';

export interface InspectItem {
  id: string;
  /** 分组：装配 / 结构 / 电气 / 安全 / 走线 / 出图 */
  group: string;
  title: string;
  detail: string;
  level: InspectLevel;
  /** 可一键处理 */
  fix?: 'autofit' | 'balance' | 'cable';
}

export interface InspectSummary {
  errors: number;
  warns: number;
  oks: number;
  items: InspectItem[];
}

const round1 = (v: number): number => Math.round(v * 10) / 10;

function packLabel(pd: PackDerived, multi: boolean): string {
  return multi ? `${pd.pack.name || '电池包'}：` : '';
}

/**
 * 逐项体检。顺序 = 现场关心的顺序：先能不能装、装得对不对，再电气，再出图。
 */
export function buildInspection(d: Derived, doc: Doc): InspectItem[] {
  const out: InspectItem[] = [];
  const multi = d.packs.length > 1;
  const pd = d.active;
  const cells = d.elec.cellCount;

  // —— 装配 ——
  if (cells === 0) {
    out.push({
      id: 'noCells',
      group: '装配',
      title: '还没有电芯',
      detail: '右面板「电池组」里用「生成 N × M」或「按串并排布」建阵列。',
      level: 'error',
    });
  } else {
    out.push({
      id: 'cells',
      group: '装配',
      title: `${cells} 颗电芯 · ${d.elec.series}S${d.elec.parallel}P`,
      detail: `${round1(d.elec.voltage)} V · ${round1(d.elec.capacityAh)} Ah · ${d.elec.energyKwh.toFixed(2)} kWh · ${round1(d.elec.weightKg)} kg`,
      level: 'ok',
    });
  }

  for (const q of d.packs) {
    if (q.check.problems.length === 0) continue;
    out.push({
      id: `topo-${q.pack.id}`,
      group: '装配',
      title: `${packLabel(q, multi)}接线自检 ${q.check.problems.length} 项异常`,
      detail: q.check.problems.slice(0, 3).join('；'),
      level: 'error',
    });
  }

  if (d.collisions.length > 0) {
    const pairs = d.collisions.slice(0, 3).map((c) => `${c.aLabel} ↔ ${c.bLabel}（${round1(c.overlap)} mm）`).join('、');
    out.push({
      id: 'collision',
      group: '装配',
      title: `${d.collisions.length} 对电芯干涉`,
      detail: `${pairs}${d.collisions.length > 3 ? ' …' : ''}；把「电芯间隙」调大或减少每行颗数。`,
      level: 'error',
    });
  } else if (cells > 0) {
    out.push({ id: 'collision', group: '装配', title: '电芯之间无干涉', detail: `间隙 ${pd.pack.gap} mm`, level: 'ok' });
  }

  if (d.fit.ok) {
    const cl = pd.clearance;
    // 底面是电芯落底（下面是环氧板），不参与「贴壁」判断，只算四面 + 顶
    const min = Math.min(cl.left, cl.right, cl.front, cl.back, cl.top);
    out.push({
      id: 'fit',
      group: '装配',
      title: '电芯包在仓内',
      detail: `四面+顶最小 ${round1(min)} mm（左 ${round1(cl.left)} / 右 ${round1(cl.right)} / 前 ${round1(cl.front)} / 后 ${round1(cl.back)} / 上 ${round1(cl.top)} / 下 ${round1(cl.bottom)}）`,
      level: min < 1 ? 'warn' : 'ok',
    });
    if (min < 1) {
      out[out.length - 1]!.title = `电芯包贴到仓壁（余量 ${round1(min)} mm）`;
      out[out.length - 1]!.detail += '；至少留 1 mm 给泡棉/公差。';
    }
  } else {
    out.push({
      id: 'fit',
      group: '装配',
      title: '电芯包超出电池仓内腔',
      detail: '「箱体贴合电芯包」会按当前阵列把箱体放大到刚好装下。',
      level: 'error',
      fix: 'autofit',
    });
  }

  if (multi && d.elecWarn) {
    out.push({
      id: 'series',
      group: '装配',
      title: '各包串数不一致',
      detail: '并联要求每包串数相同，否则环流；用「按串并排布」统一各包。',
      level: 'error',
    });
  }

  // 箱体偏大（只扩不缩的遗留）：差值 > 20mm 才提醒，避免噪音
  const slackW = doc.enclosure.w - (d.size.x + doc.enclosure.clearance.left + doc.enclosure.clearance.right);
  const slackD = doc.enclosure.d - (d.size.z + doc.enclosure.clearance.front + doc.enclosure.clearance.back);
  if (cells > 0 && (slackW > 20 || slackD > 20)) {
    out.push({
      id: 'slack',
      group: '结构',
      title: '箱体比电芯包大不少',
      detail: `宽多 ${round1(slackW)} mm、深多 ${round1(slackD)} mm；点「贴合」按当前阵列收紧（会改箱体尺寸，可撤销）。`,
      level: 'warn',
      fix: 'autofit',
    });
  }

  // 元器件 / 开孔越界由 derive 汇总在 problems 里，这里点名列出
  const partBad = d.problems.filter((s) => s.startsWith('元器件'));
  for (const s of partBad) {
    out.push({ id: `part-${s}`, group: '结构', title: s, detail: '在「组件开孔」里把 u/v 往板内挪，或缩小宽高。', level: 'error' });
  }
  const cutBad = d.problems.filter((s) => s.startsWith('开孔'));
  for (const s of cutBad) {
    out.push({ id: `cut-${s}`, group: '结构', title: s, detail: '在「组件开孔」里把 u/v 往板内挪，或缩小宽高。', level: 'error' });
  }

  // —— 电气 ——
  const elec = doc.elec ?? { loadA: 60, material: 'Ni' as const, cellR: 15, jointR: 0.3, hCoef: 15, cellDT: 0 };
  if (cells > 0) {
    const load = checkLoad(pd.pack, pd.type, pd.barLength, elec);
    const hot = load.busDT > 30;
    const dropPct = load.voltOc > 0 ? (load.dropV / load.voltOc) * 100 : 0;
    const bigDrop = dropPct > 5;
    out.push({
      id: 'load',
      group: '电气',
      title: bigDrop
        ? `压降偏大：${round1(load.dropV)} V（占空载 ${round1(dropPct)}%）`
        : `负载 ${round1(load.current)} A：端电压 ${round1(load.voltLoad)} V（压降 ${round1(load.dropV)} V）`,
      detail:
        `总内阻 ${round1(load.totalOhm)} mΩ · 总损耗 ${round1(load.lossTotal)} W · 回路效率 ${round1(load.eff)}% · 汇流排温升 ${round1(load.busDT)} K` +
        (bigDrop
          ? '；先按真实电芯改「数据 → 电气校核」里的单芯内阻 / 焊点电阻，再看压降'
          : hot
            ? '；温升偏高，加厚汇流排或换材质'
            : ''),
      level: bigDrop || hot ? 'warn' : 'ok',
    });
    out.push({
      id: 'poles',
      group: '电气',
      title: `总正 #${pd.stats.plusNo} · 总负 #${pd.stats.minusNo}`,
      detail: `串间过渡 ${pd.stats.transitions} 处 · 焊点 ${pd.stats.contacts * pd.stats.transitions} 个 · 引出距离 ${round1(pd.stats.leadDist)} mm`,
      level: pd.stats.plusNo === 0 || pd.stats.minusNo === 0 ? 'warn' : 'ok',
    });
  }

  // —— 安全（合规组：只报真实算得出来的，规则原文跟着走）——
  for (const s of buildSafety(d, doc)) {
    out.push({ id: s.id, group: '安全', title: s.title, detail: `${s.detail}（判据：${s.rule}）`, level: s.level });
  }

  // —— 走线 ——
  if (cells > 0 && pd.bars.length === 0) {
    out.push({
      id: 'bars',
      group: '走线',
      title: '还没有汇流排',
      detail: '「走线 / 汇流排」段点「按串并生成」，或进接线模式手画。',
      level: 'error',
    });
  } else if (pd.bars.length > 0) {
    out.push({
      id: 'bars',
      group: '走线',
      title: `${pd.bars.length} 条汇流排 · 总长 ${round1(pd.barLength)} mm`,
      detail: `宽 ${pd.pack.barW} × 厚 ${pd.pack.barT} mm`,
      level: 'ok',
    });
  }

  if (cells > 0 && pd.balance.wires < cells) {
    out.push({
      id: 'balance',
      group: '走线',
      title: `采样线只覆盖 ${pd.balance.wires}/${cells} 颗`,
      detail: '均衡线每颗电芯一根，缺线会让 BMS 读不到单体电压。',
      level: 'warn',
      fix: 'balance',
    });
  } else if (cells > 0) {
    out.push({
      id: 'balance',
      group: '走线',
      title: `电压采样线 ${pd.balance.wires} 根 · ${Math.round(pd.balance.length)} mm`,
      detail: '从极柱抬起 12mm 绕汇流排汇入前缘走线槽。',
      level: 'ok',
    });
  }

  if (pd.pack.bms.enabled && !pd.pack.cable.enabled) {
    out.push({
      id: 'cable',
      group: '走线',
      title: '开了保护板但没有总正/总负引线',
      detail: '引线不接，B+ / B− 无处落板。',
      level: 'warn',
      fix: 'cable',
    });
  } else if (pd.pack.cable.enabled && pd.cables.length > 0) {
    out.push({
      id: 'cable',
      group: '走线',
      title: `内部线缆 ${pd.cables.length} 根 · ${Math.round(pd.cables.reduce((s, c) => s + c.length, 0))} mm`,
      detail: '先抬高、再水平、最后贴板四点走线。',
      level: 'ok',
    });
  }

  // —— 出图 ——
  out.push({
    id: 'dxf',
    group: '出图',
    title: d.flats.length > 0 ? `展开图可出（${d.flats.length} 件）` : '展开图暂不可出',
    detail:
      d.flats.length > 0
        ? '盒体 5 面 + 上下盖板，含折弯补偿（K 因子）与开孔，R12 DXF。'
        : '开「箱体外壳」后才有钣金展开。',
    level: d.flats.length > 0 ? 'ok' : 'warn',
  });
  out.push({
    id: 'kit',
    group: '出图',
    title: '出车间包可出',
    detail: '报告 + 展开图 + 纸样 + 分件 STL + BOM + 工程，一键 ZIP。',
    level: 'ok',
  });

  return out;
}

export function inspectSummary(items: InspectItem[]): InspectSummary {
  return {
    errors: items.filter((i) => i.level === 'error').length,
    warns: items.filter((i) => i.level === 'warn').length,
    oks: items.filter((i) => i.level === 'ok').length,
    items,
  };
}
