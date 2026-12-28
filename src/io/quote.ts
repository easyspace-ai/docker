/**
 * 报价单：把 BOM 变成一张能发给客户的 A4。
 *
 * 只做算术，不编数字：所有金额都来自本机价格本（`priceStore`）里用户自己填的单价，
 * 没填的行一律按 0 计并在单子上标「待询价」，同时顶部提示"合计不含 N 行未填价"——
 * 宁可让报价看起来不完整，也不能凭空给一个看起来专业的假总价。
 */

import type { BomRow } from '../doc/types';

export interface QuoteLine {
  item: string;
  spec: string;
  qty: number;
  unit: string;
  unitPrice: number;
  amount: number;
  /** 单价没填 */
  pending: boolean;
  vendor?: string;
  lead?: string;
}

export interface QuoteInput {
  project: string;
  packName: string;
  at: string;
  quoteNo: string;
  company: string;
  customer: string;
  /** 报价有效期（天） */
  validDays: number;
  /** 套数 */
  qty: number;
  /** 工时费（元/套） */
  labor: number;
  /** 损耗率 % */
  scrapRate: number;
  /** 毛利率 % */
  marginRate: number;
  /** 税率 %（0 = 未含税） */
  taxRate: number;
  lines: QuoteLine[];
  meta: {
    series: number;
    parallel: number;
    cellCount: number;
    voltage: number;
    capacityAh: number;
    energyKwh: number;
    size: [number, number, number];
    weightKg: number;
  };
  note: string;
}

export interface QuoteTotals {
  /** 材料合计（单套） */
  material: number;
  /** 损耗（单套） */
  scrap: number;
  /** 工时（单套） */
  labor: number;
  /** 单套成本 */
  cost: number;
  /** 毛利（单套） */
  margin: number;
  /** 单套报价 */
  unitPrice: number;
  /** 未税总价 */
  total: number;
  /** 含税总价（税率 0 时等于未税总价） */
  totalWithTax: number;
  /** 未填单价的行数 */
  pending: number;
}

const r2 = (v: number): number => Math.round(v * 100) / 100;
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** 报价算术：材料 + 损耗 + 工时 = 成本；成本 × (1+毛利) = 单价；再乘套数与税率 */
export function quoteTotals(q: QuoteInput): QuoteTotals {
  const lines = q.lines ?? [];
  const material = r2(lines.reduce((s, l) => s + num(l.amount), 0));
  const scrapRate = Math.max(0, num(q.scrapRate));
  const scrap = r2((material * scrapRate) / 100);
  const labor = r2(Math.max(0, num(q.labor)));
  const cost = r2(material + scrap + labor);
  const marginRate = Math.max(-100, num(q.marginRate));
  const margin = r2((cost * marginRate) / 100);
  const unitPrice = r2(cost + margin);
  const qty = Math.max(0, num(q.qty));
  const total = r2(unitPrice * qty);
  const taxRate = Math.max(0, num(q.taxRate));
  return {
    material,
    scrap,
    labor,
    cost,
    margin,
    unitPrice,
    total,
    totalWithTax: r2((total * (100 + taxRate)) / 100),
    pending: lines.filter((l) => l.pending).length,
  };
}

/** BOM 行 + 价格本 → 报价行 */
export function toQuoteLines(
  rows: BomRow[],
  prices: { key: string; unit: number; vendor?: string; lead?: string }[],
  keyOf: (row: BomRow) => string,
): QuoteLine[] {
  return rows.map((row) => {
    const hit = prices.find((p) => p.key === keyOf(row));
    const unitPrice = hit ? Math.max(0, num(hit.unit)) : 0;
    return {
      item: row.item,
      spec: row.spec,
      qty: row.qty,
      unit: row.unit,
      unitPrice,
      amount: r2(unitPrice * row.qty),
      pending: unitPrice <= 0,
      vendor: hit?.vendor,
      lead: hit?.lead,
    };
  });
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const money = (v: number): string =>
  v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const mm = (v: number): string => (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '');

/** 生成 A4 报价单 HTML（打印即 PDF） */
export function buildQuote(q: QuoteInput): string {
  const t = quoteTotals(q);
  const m = q.meta;
  const body = q.lines
    .map(
      (l, i) => `<tr class="${l.pending ? 'pend' : ''}">
        <td>${i + 1}</td>
        <td>${esc(l.item)}</td>
        <td class="l">${esc(l.spec)}</td>
        <td class="n">${l.qty}</td>
        <td>${esc(l.unit)}</td>
        <td class="n">${l.pending ? '待询价' : money(l.unitPrice)}</td>
        <td class="n">${l.pending ? '—' : money(l.amount)}</td>
      </tr>`,
    )
    .join('\n');

  const kv = (k: string, v: string, hl = false): string =>
    `<div class="kv${hl ? ' hl' : ''}"><span>${k}</span><b>${v}</b></div>`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${esc(q.project)} · 报价单</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 10mm; background: #fff; color: #1a1f26;
    font: 12px/1.55 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  h1 { margin: 0; font-size: 20px; letter-spacing: 0.06em; }
  h2 { margin: 14px 0 6px; font-size: 12.5px; color: #2d6cdf;
    border-left: 3px solid #2d6cdf; padding-left: 7px; letter-spacing: 0.04em; }
  .head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;
    border-bottom: 2px solid #1a1f26; padding-bottom: 8px; }
  .head .co { font-size: 11px; color: #5b6673; margin-top: 4px; }
  .head .rt { text-align: right; font-size: 10.5px; color: #5b6673; line-height: 1.7; }
  .head .rt b { color: #1a1f26; font-size: 11.5px; font-variant-numeric: tabular-nums; }
  .party { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 18px; margin-top: 10px;
    border: 1px solid #e2e7ed; border-radius: 4px; padding: 8px 10px; background: #fafbfc; }
  .party div { display: flex; gap: 8px; font-size: 11.5px; }
  .party span { color: #65707c; min-width: 52px; }
  .kvs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px 10px; margin-top: 6px; }
  .kv { display: flex; justify-content: space-between; gap: 6px; padding: 3px 7px;
    border: 1px solid #e6eaef; border-radius: 3px; background: #fafbfc; }
  .kv span { color: #65707c; font-size: 10.5px; }
  .kv b { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .kv.hl { border-color: #2d6cdf55; background: #f1f6ff; }
  table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
  th, td { border: 1px solid #e2e7ed; padding: 3px 6px; text-align: center; }
  th { background: #f2f5f9; color: #3d4854; font-weight: 600; }
  td.l { text-align: left; }
  td.n { text-align: right; font-variant-numeric: tabular-nums; }
  tr.pend td { color: #b8860b; background: #fffdf5; }
  .sum { display: grid; grid-template-columns: 1fr 300px; gap: 12px; margin-top: 10px; }
  .sum .note { font-size: 10.5px; color: #65707c; line-height: 1.7; }
  .sum table td { border: 0; padding: 3px 0; }
  .sum table td.k { text-align: right; color: #65707c; padding-right: 10px; }
  .sum table td.v { text-align: right; font-variant-numeric: tabular-nums; width: 120px; }
  .sum tr.big td { border-top: 1.5px solid #1a1f26; padding-top: 6px; font-size: 13px; font-weight: 700; }
  .sum tr.big td.v { color: #c0392b; }
  .foot { margin-top: 14px; padding-top: 6px; border-top: 1px solid #dfe4ea;
    display: flex; justify-content: space-between; font-size: 9.5px; color: #8b95a1; }
  .warn { margin-top: 8px; padding: 6px 9px; border-radius: 4px; font-size: 10.5px;
    background: #fff8e6; border: 1px solid #f0dca8; color: #8a6d1f; }
  @media print { body { padding: 0; } .hint { display: none; } }
  .hint { position: fixed; right: 12px; top: 10px; padding: 5px 9px; border-radius: 5px;
    background: #1a1f26; color: #fff; font-size: 11px; opacity: 0.86; }
</style>
</head>
<body>
  <div class="hint">Ctrl/⌘ + P → 目标「另存为 PDF」</div>
  <div class="head">
    <div>
      <h1>报 价 单</h1>
      <div class="co">${esc(q.company || '（未填公司名）')}</div>
    </div>
    <div class="rt">
      报价单号 <b>${esc(q.quoteNo)}</b><br>
      日期 <b>${esc(q.at)}</b><br>
      有效期 <b>${q.validDays} 天</b>
    </div>
  </div>

  <div class="party">
    <div><span>客户</span><b>${esc(q.customer || '（未填）')}</b></div>
    <div><span>项目</span><b>${esc(q.project || '未命名项目')}</b></div>
    <div><span>产品</span><b>${esc(q.packName || '电池包')}</b></div>
    <div><span>数量</span><b>${q.qty} 套</b></div>
  </div>

  <h2>方案参数</h2>
  <div class="kvs">
    ${kv('配置', `${m.series}S${m.parallel}P`)}
    ${kv('电芯数量', `${m.cellCount} 只`)}
    ${kv('标称电压', `${mm(m.voltage)} V`)}
    ${kv('容量', `${mm(m.capacityAh)} Ah`)}
    ${kv('能量', `${mm(m.energyKwh)} kWh`, true)}
    ${kv('外廓尺寸', `${mm(m.size[0])}×${mm(m.size[1])}×${mm(m.size[2])} mm`)}
  </div>

  <h2>物料与价格</h2>
  <table>
    <thead><tr>
      <th style="width:5%">#</th><th style="width:16%">物料</th><th>规格</th>
      <th style="width:7%">数量</th><th style="width:6%">单位</th>
      <th style="width:12%">单价(元)</th><th style="width:13%">小计(元)</th>
    </tr></thead>
    <tbody>
      ${body || '<tr><td colspan="7" style="color:#98a2ae">暂无物料</td></tr>'}
    </tbody>
  </table>

  <div class="sum">
    <div class="note">
      <div><b>计价说明</b></div>
      <div>· 材料合计按上表单价 × 数量，单套口径。</div>
      <div>· 损耗 ${q.scrapRate}% 计在材料上；工时 ${money(t.labor)} 元/套；毛利 ${q.marginRate}%。</div>
      <div>· ${q.taxRate > 0 ? `含税 ${q.taxRate}%。` : '本报价未含税、未含运费。'}</div>
      ${q.note ? `<div>· ${esc(q.note)}</div>` : ''}
    </div>
    <table>
      <tr><td class="k">材料合计（单套）</td><td class="v">${money(t.material)}</td></tr>
      <tr><td class="k">损耗 ${q.scrapRate}%</td><td class="v">${money(t.scrap)}</td></tr>
      <tr><td class="k">工时</td><td class="v">${money(t.labor)}</td></tr>
      <tr><td class="k">单套成本</td><td class="v">${money(t.cost)}</td></tr>
      <tr><td class="k">毛利 ${q.marginRate}%</td><td class="v">${money(t.margin)}</td></tr>
      <tr><td class="k">单套报价</td><td class="v">${money(t.unitPrice)}</td></tr>
      <tr class="big"><td class="k">${q.qty} 套总价${q.taxRate > 0 ? '（含税）' : '（未税）'}</td><td class="v">${money(t.totalWithTax)}</td></tr>
    </table>
  </div>

  ${t.pending > 0 ? `<div class="warn">有 ${t.pending} 行未填单价（标「待询价」），合计里按 0 计 —— 补齐后再发客户。</div>` : ''}

  <div class="foot">
    <span>报价依据当前方案参数与物料清单自动生成，单位 mm；数量为单套用量。</span>
    <span>${esc(q.packName)} · ${esc(q.at)}</span>
  </div>
</body>
</html>`;
}
