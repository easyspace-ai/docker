import type { BomRow } from '../doc/types';

/** 工程报告数据（全部来自当前工程的实际计算结果，不填任何虚构值） */
export interface ReportMeta {
  project: string;
  packName: string;
  savedAt: string;
  elec: {
    cellCount: number;
    series: number;
    parallel: number;
    voltage: number;
    capacityAh: number;
    energyKwh: number;
    weightKg: number;
  };
  /** 包体外廓 X 宽 / Y 高 / Z 深 */
  size: [number, number, number];
  enc: { w: number; h: number; d: number; wall: number; shell: boolean; bendR: number; k: number };
  bms: { enabled: boolean; thickness: number; rotate: number; insulator: boolean; standoff: boolean };
  clearance: { left: number; right: number; front: number; back: number; top: number; bottom: number };
  /** 干涉对数 */
  collisions: number;
  bars: { count: number; totalLength: number; width: number };
  cables: { count: number; length: number };
  balance: { wires: number; length: number };
  /** 拓扑/电气校验摘要 */
  checks: { label: string; value: string; ok: boolean }[];
  bom: BomRow[];
  /** 装配视角截图 dataURL（可选） */
  shot?: string;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const mm = (v: number): string => (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '');
const num = (v: number, d = 2): string => (Math.round(v * 10 ** d) / 10 ** d).toFixed(d);

/** 生成 A4 单页工程报告（打印即 PDF） */
export function buildReport(m: ReportMeta): string {
  const { elec, size, enc, bms, clearance, bars, cables, balance } = m;
  const worst = Math.min(clearance.left, clearance.right, clearance.front, clearance.back, clearance.top, clearance.bottom);
  const clrCell = (v: number): string => (v < 0 ? '#c0392b' : v < 1 ? '#b8860b' : '#1f7a46');

  const bomRows = m.bom
    .map(
      (r) => `<tr><td>${esc(r.item)}</td><td class="l">${esc(r.spec)}</td><td class="n">${r.qty}</td><td>${esc(r.unit)}</td><td class="l dim">${esc(r.note ?? '')}</td></tr>`,
    )
    .join('\n      ');

  const checkRows = m.checks
    .map((c) => `<li class="${c.ok ? 'ok' : 'bad'}"><span>${esc(c.label)}</span><b>${esc(c.value)}</b></li>`)
    .join('\n      ');

  const kv = (k: string, v: string, cls = ''): string => `<div class="kv ${cls}"><span>${k}</span><b>${v}</b></div>`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${esc(m.project)} · 工程报告</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 10mm; background: #fff; color: #1a1f26;
    font: 12px/1.5 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  h1 { margin: 0; font-size: 19px; letter-spacing: 0.02em; }
  h2 { margin: 14px 0 6px; font-size: 12.5px; color: #2d6cdf;
    border-left: 3px solid #2d6cdf; padding-left: 7px; letter-spacing: 0.04em; }
  .head { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px;
    border-bottom: 2px solid #1a1f26; padding-bottom: 7px; }
  .head .sub { font-size: 11px; color: #5b6673; }
  .head .meta { text-align: right; font-size: 10.5px; color: #5b6673; }
  .top { display: flex; gap: 12px; margin-top: 10px; }
  .shot { flex: 0 0 46%; border: 1px solid #d6dbe2; border-radius: 4px; overflow: hidden; background: #f4f6f9; }
  .shot img { display: block; width: 100%; height: auto; }
  .shot .ph { padding: 26px 8px; text-align: center; color: #98a2ae; font-size: 10.5px; }
  .kvs { flex: 1 1 auto; display: grid; grid-template-columns: 1fr 1fr; gap: 4px 10px; align-content: start; }
  .kv { display: flex; justify-content: space-between; gap: 6px; padding: 3px 6px;
    border: 1px solid #e6eaef; border-radius: 3px; background: #fafbfc; }
  .kv span { color: #65707c; font-size: 11px; }
  .kv b { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .kv.hl { border-color: #2d6cdf55; background: #f1f6ff; }
  .kv.warn b { color: #b8860b; }
  .kv.bad b { color: #c0392b; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; }
  th, td { border: 1px solid #e2e7ed; padding: 3px 6px; text-align: center; }
  th { background: #f2f5f9; color: #3d4854; font-weight: 600; }
  td.l { text-align: left; }
  td.n { text-align: right; font-variant-numeric: tabular-nums; }
  td.dim { color: #7e8894; }
  .checks { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 14px; margin: 0; padding: 0; list-style: none; }
  .checks li { display: flex; justify-content: space-between; gap: 8px; border-bottom: 1px dashed #e6eaef; padding: 2px 0; }
  .checks b { font-variant-numeric: tabular-nums; }
  .checks .ok b { color: #1f7a46; }
  .checks .bad b { color: #c0392b; }
  .foot { margin-top: 12px; padding-top: 6px; border-top: 1px solid #dfe4ea;
    display: flex; justify-content: space-between; font-size: 9.5px; color: #8b95a1; }
  @media print { body { padding: 0; } .hint { display: none; } }
  .hint { position: fixed; right: 12px; top: 10px; padding: 5px 9px; border-radius: 5px;
    background: #1a1f26; color: #fff; font-size: 11px; opacity: 0.86; }
</style>
</head>
<body>
  <div class="hint">Ctrl/⌘ + P → 目标「另存为 PDF」</div>
  <div class="head">
    <div>
      <h1>${esc(m.project)}</h1>
      <div class="sub">${esc(m.packName)} · 电池包结构工程报告</div>
    </div>
    <div class="meta">PackForge<br>${esc(m.savedAt)}</div>
  </div>

  <div class="top">
    <div class="shot">${m.shot ? `<img src="${m.shot}" alt="装配视角">` : '<div class="ph">（未附装配截图）</div>'}</div>
    <div class="kvs">
      ${kv('电芯数量', `${elec.cellCount} 只`)}
      ${kv('串并配置', `${elec.series}S${elec.parallel}P`, 'hl')}
      ${kv('标称电压', `${num(elec.voltage, 1)} V`)}
      ${kv('容量', `${num(elec.capacityAh, 1)} Ah`)}
      ${kv('能量', `${num(elec.energyKwh, 2)} kWh`, 'hl')}
      ${kv('电芯重量', `${num(elec.weightKg, 2)} kg`)}
      ${kv('外廓', `${mm(size[0])}×${mm(size[1])}×${mm(size[2])}`)}
      ${kv('内腔', `${mm(enc.w)}×${mm(enc.h)}×${mm(enc.d)} mm`)}
      ${kv('钣金', enc.shell ? `t=${mm(enc.wall)} mm 已启用` : '未启用')}
      ${kv('折弯', `R${mm(enc.bendR)} · K=${num(enc.k, 2)}`)}
      ${kv('保护板', bms.enabled ? `${mm(bms.thickness)} mm · ${bms.rotate}°` : '未启用', bms.enabled ? '' : 'warn')}
      ${kv('干涉', m.collisions === 0 ? '无' : `${m.collisions} 对`, m.collisions === 0 ? '' : 'bad')}
    </div>
  </div>

  <h2>余量与走线</h2>
  <div class="kvs">
    ${kv('左 / 右', `${mm(clearance.left)} / ${mm(clearance.right)} mm`, worst < 0 ? 'bad' : worst < 1 ? 'warn' : '')}
    ${kv('前 / 后', `${mm(clearance.front)} / ${mm(clearance.back)} mm`, worst < 0 ? 'bad' : worst < 1 ? 'warn' : '')}
    ${kv('上 / 下', `${mm(clearance.top)} / ${mm(clearance.bottom)} mm`, worst < 0 ? 'bad' : worst < 1 ? 'warn' : '')}
    ${kv('汇流排', `${bars.count} 条 · ${mm(bars.totalLength)} mm · 宽 ${mm(bars.width)}`)}
    ${kv('内部线缆', cables.count > 0 ? `${cables.count} 根 · ${mm(cables.length)} mm` : '未走线', cables.count > 0 ? '' : 'warn')}
    ${kv('电压采样线', balance.wires > 0 ? `${balance.wires} 芯 · ${mm(balance.length)} mm` : '未启用', balance.wires > 0 ? '' : 'warn')}
  </div>

  <h2>物料清单</h2>
  <table>
    <thead><tr><th style="width:16%">物料</th><th style="width:34%">规格</th><th style="width:8%">数量</th><th style="width:7%">单位</th><th>备注</th></tr></thead>
    <tbody>
      ${bomRows || '<tr><td colspan="5" class="dim">暂无物料</td></tr>'}
    </tbody>
  </table>

  <h2>校验</h2>
  <ul class="checks">
      ${checkRows || '<li class="ok"><span>暂无校验项</span><b>-</b></li>'}
  </ul>

  <div class="foot">
    <span>本报告由 PackForge 依据当前工程参数自动生成，尺寸单位 mm；BOM 数量为单套用量。</span>
    <span>${esc(m.packName)} · ${esc(m.savedAt)}</span>
  </div>
</body>
</html>`;
}

/** 余量取最差值（供 UI 显示颜色与摘要复用） */
export function worstClearance(c: ReportMeta['clearance']): number {
  return Math.min(c.left, c.right, c.front, c.back, c.top, c.bottom);
}
