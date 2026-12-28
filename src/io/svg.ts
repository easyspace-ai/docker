import type { BarPath } from '../doc/types';

/**
 * 汇流排 1:1 图纸 → SVG（单位 mm，打印时按 100% 比例即为实物大小）。
 * 口径：把每根铜排按宽度描成粗折线，投影到 XZ 平面（俯视），
 * 并标出 B+ / B− 引出端与段号，便于对照实物裁剪、折弯。
 */
export function barsToSvg(
  bars: BarPath[],
  barWidth: number,
  title = '汇流排展开 1:1',
  opts: { labels?: boolean } = {},
): string {
  const labels = opts.labels ?? true;
  if (bars.length === 0) throw new Error('没有汇流排可导出');
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const b of bars) {
    for (const p of b.pts) {
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minZ = Math.min(minZ, p[2]);
      maxZ = Math.max(maxZ, p[2]);
    }
  }
  const pad = barWidth / 2 + 12;
  const w = maxX - minX + pad * 2;
  const h = maxZ - minZ + pad * 2;
  const X = (x: number): number => Number((x - minX + pad).toFixed(2));
  const Y = (z: number): number => Number((z - minZ + pad).toFixed(2));

  const color = (kind: BarPath['kind']): string =>
    kind === 'leadPlus' ? '#c0392b' : kind === 'leadMinus' ? '#1f3a93' : '#c9a227';

  const paths = bars
    .map((b, i) => {
      const d = b.pts
        .map((p, j) => `${j === 0 ? 'M' : 'L'}${X(p[0])},${Y(p[2])}`)
        .join(' ');
      const end = b.pts[b.pts.length - 1]!;
      return [
        `  <path d="${d}" fill="none" stroke="${color(b.kind)}" stroke-width="${barWidth}" stroke-linecap="round" stroke-linejoin="round"/>`,
        `  <circle cx="${X(end[0])}" cy="${Y(end[2])}" r="${(barWidth / 2).toFixed(1)}" fill="none" stroke="#5b6472" stroke-width="0.3"/>`,
        `  <text x="${X(end[0])}" y="${Y(end[2]) - barWidth / 2 - 2}" font-size="6" fill="#5b6472">#${i + 1}</text>`,
      ].join('\n');
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w.toFixed(2)}mm" height="${h.toFixed(2)}mm" viewBox="0 0 ${w.toFixed(2)} ${h.toFixed(2)}">
  <title>${title}</title>
  <rect x="0" y="0" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="#ffffff"/>
  ${labels ? `<text x="6" y="12" font-size="7" fill="#111">${title}（1:1，单位 mm，铜排宽 ${barWidth}）</text>` : ''}
  <g>
${paths}
  </g>
  ${labels ? `<text x="6" y="${(h - 6).toFixed(2)}" font-size="5" fill="#8a93a0">红 = 总正引出 · 蓝 = 总负引出 · 金 = 串并联段；打印请用 100% 缩放</text>` : ''}
</svg>`;
}
