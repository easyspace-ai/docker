/**
 * 1:1 打印纸样：把汇流排 SVG 切成若干张 A4，逐页 1:1 出图。
 *
 * 为什么不是 PDF：浏览器打印就是最省事的 PDF 生成器——「另存为 PDF」一步到位。
 * 关键是保证 **1:1**：
 *  - `@page { size: A4; margin: 0 }`，每页固定 210×297mm，绘图区 = 去掉白边的 200×279mm；
 *  - 图纸大于一页时**切块而不是缩放**：每页把同一个 SVG 用负偏移摆在分块位置，尺寸始终按 mm 原值；
 *  - 每页四角画对位十字 + 行列号，拼起来能对上；
 *  - 首页贴一把 100mm 校验尺，打印缩放不是 100% 会立刻量出来。
 */

export interface PrintMeta {
  project: string;
  packName: string;
  barWidth: number;
  bars: { index: number; kind: string; length: number }[];
}

const A4_W = 210;
const A4_H = 297;
const PAD = 5;
const HEAD = 26; // 首页表头（标题 + 副标题 + 校验尺）高度

/** 把 `<svg …>…</svg>` 里的内容抽出来，并拿到 mm 宽高 */
function innerOf(svg: string): { inner: string; w: number; h: number } {
  const m = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  const w = m ? Number(m[1]) : A4_W;
  const h = m ? Number(m[2]) : A4_H;
  const start = svg.indexOf('>', svg.indexOf('<svg')) + 1;
  const end = svg.lastIndexOf('</svg>');
  return { inner: svg.slice(start, end), w, h };
}

const KIND_LABEL = (k: string): string =>
  k === 'leadPlus' ? '总正引出' : k === 'leadMinus' ? '总负引出' : k === 'manual' ? '手工单条' : '串并联段';

/** 100mm 校验尺：打印缩放不是 100% 时，一量就露 */
function ruler(): string {
  return `<div class="ruler">
  ${Array.from({ length: 21 }, (_, i) => `<i class="${i % 5 === 0 ? 'big' : ''}" style="left:${i * 5}mm"></i>`).join('')}
  ${Array.from({ length: 5 }, (_, i) => `<b style="left:${i * 25}mm">${i * 25}</b>`).join('')}
</div>`;
}

export function barsPrintSheet(svg: string, meta: PrintMeta): string {
  const { inner, w, h } = innerOf(svg);
  const usableW = A4_W - PAD * 2;
  const usableH = A4_H - PAD * 2 - HEAD;
  const cols = Math.max(1, Math.ceil(w / usableW));
  const rowsTotal = Math.max(1, Math.ceil(h / usableH));
  const tiles = cols * rowsTotal;
  const total = Math.round(meta.bars.reduce((a, b) => a + b.length, 0));

  const rows = meta.bars
    .map((b) => `<tr><td>#${b.index}</td><td>${KIND_LABEL(b.kind)}</td><td>${Math.round(b.length)} mm</td></tr>`)
    .join('');

  const pages = Array.from({ length: tiles }, (_, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const first = i === 0;
    const corners = ['tl', 'tr', 'bl', 'br'].map((k) => `<span class="x ${k}"></span>`).join('');
    const head = first
      ? `<header>
    <h1>${meta.project} · ${meta.packName} · 汇流排 1:1 纸样</h1>
    <p class="sub">铜排宽 ${meta.barWidth} mm · 共 ${meta.bars.length} 条 · 合计 ${total} mm${
      tiles > 1 ? ` · <b>${tiles} 页（${rowsTotal} 行 × ${cols} 列），按四角十字对齐拼贴</b>` : ' · 单页 1:1'
    }</p>
    ${ruler()}
    <p class="note">校验尺 = 100 mm；量对不上就是打印缩放不对，重选「实际大小 / 100%」。</p>
  </header>`
      : '<div class="head-gap"></div>';
    return `<section class="page">
  ${head}
  <div class="dwg">
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}mm" height="${h}mm"
         style="left:${(-c * usableW).toFixed(2)}mm;top:${(-r * usableH).toFixed(2)}mm">${inner}</svg>
    ${corners}
  </div>
  <footer>
    <span>第 ${i + 1} / ${tiles} 页 · 行 ${r + 1}/${rowsTotal} 列 ${c + 1}/${cols}</span>
    <span>${first ? '打印选「实际大小 100%」' : '沿四角十字与上一页对齐'}</span>
  </footer>
</section>`;
  }).join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${meta.project} · ${meta.packName} · 汇流排 1:1 纸样</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #eef0f3; color: #16181d;
         font: 12px/1.5 -apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif; }
  .page { position: relative; width: ${A4_W}mm; height: ${A4_H}mm; padding: ${PAD}mm;
          background: #fff; margin: 8mm auto; box-shadow: 0 2px 14px rgba(0,0,0,.16);
          page-break-after: always; break-after: page; overflow: hidden; }
  header h1 { margin: 0; font-size: 13px; letter-spacing: .02em; }
  .head-gap { height: ${HEAD}mm; }
  .sub { margin: 1mm 0 0; font-size: 9.5px; color: #5b6472; }
  .dwg { position: relative; width: ${usableW}mm; height: ${usableH}mm; overflow: hidden;
         border: .2mm dashed #cfd5dd; }
  .dwg svg { position: absolute; display: block; }
  .x { position: absolute; width: 4mm; height: 4mm; pointer-events: none; }
  .x::before, .x::after { content: ""; position: absolute; background: #333; }
  .x::before { left: 0; top: 50%; width: 4mm; height: .2mm; }
  .x::after { left: 50%; top: 0; width: .2mm; height: 4mm; }
  .x.tl { left: 0; top: 0; } .x.tr { right: 0; top: 0; }
  .x.bl { left: 0; bottom: 0; } .x.br { right: 0; bottom: 0; }
  footer { position: absolute; left: ${PAD}mm; right: ${PAD}mm; bottom: 1.5mm;
           display: flex; justify-content: space-between; font-size: 8px; color: #8a93a0; }
  .ruler { position: relative; width: 100mm; height: 8mm; margin: 1.5mm 0 0; border: .2mm solid #333; }
  .ruler i { position: absolute; bottom: 0; width: .2mm; height: 2.5mm; background: #333; }
  .ruler i.big { height: 5mm; }
  .ruler b { position: absolute; top: .3mm; font-size: 6.5px; transform: translateX(-50%); }
  .note { margin: 1mm 0 0; font-size: 8.5px; color: #5b6472; }
  .note b { color: #16181d; }
  table { border-collapse: collapse; margin: 3mm 0 0; font-size: 9px; }
  th, td { border: .2mm solid #c9cfd8; padding: .8mm 1.8mm; text-align: left; }
  th { background: #f4f6f9; font-weight: 600; }
  @media print { body { background: #fff; } .page { margin: 0; box-shadow: none; }
    body > table, body > .note { display: none; } }
</style>
</head>
<body>
${pages}
<table>
  <thead><tr><th>件号</th><th>类型</th><th>长度</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
<p class="note">红 = 总正引出 · 蓝 = 总负引出 · 金 = 串并联段（上面这张表只用于屏幕核对，打印时自动隐藏）。</p>
</body>
</html>`;
}
