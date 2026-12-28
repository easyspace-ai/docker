/**
 * 接线示意图（装配工位用）：俯视一张图，看清「哪颗、几号、哪头是 +、铜排怎么走」。
 *
 * 与「汇流排 1:1 纸样」的分工：
 *  - 纸样是**剪刀用的**：按毫米 1:1，切块分页，量铜排长度。
 *  - 这张图是**眼睛用的**：不进 1:1，整包缩到一页，编号大、极性清楚、铜排走向清楚，
 *    贴在工位上照着插电芯、点焊、查极性。所以它刻意不标 1:1，只给总尺寸与比例。
 */

import type { BarPath, CellType, Pack } from '../doc/types';
import { terminals, termSizeOf } from '../domain/layout';

export interface WiringInput {
  project: string;
  packName: string;
  pack: Pack;
  type: CellType;
  bars: BarPath[];
  barWidth: number;
  /** 总正 / 总负落点编号（0 = 未知） */
  plusNo: number;
  minusNo: number;
  /** 电气摘要，写在标题栏 */
  elecText: string;
  /** 生成时间 */
  at: string;
}

const KIND_COLOR = (kind: BarPath['kind']): string =>
  kind === 'leadPlus' ? '#d9483b' : kind === 'leadMinus' ? '#2f5bc4' : '#b8892a';

/** 数字保留 1 位，去掉多余的 .0 */
const n1 = (v: number): string => String(Math.round(v * 10) / 10);

export function wiringSvg(inp: WiringInput): string {
  const { pack, type, bars } = inp;
  const cells = pack.cells;
  if (cells.length === 0) throw new Error('没有电芯可出接线示意图');

  // XZ 平面：X 向尺寸 = t（厚度），Z 向 = w（宽度）；圆柱 t≈w
  const hx = type.t / 2;
  const hz = type.w / 2;
  const term = termSizeOf(type);
  const dotR = Math.max(1.2, Math.min(term.a, term.b) * 0.2);

  // 包络：电芯轮廓 + 铜排端点
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const grow = (x: number, z: number, r: number): void => {
    minX = Math.min(minX, x - r);
    maxX = Math.max(maxX, x + r);
    minZ = Math.min(minZ, z - r);
    maxZ = Math.max(maxZ, z + r);
  };
  for (const c of cells) {
    minX = Math.min(minX, c.pos[0] - hx);
    maxX = Math.max(maxX, c.pos[0] + hx);
    minZ = Math.min(minZ, c.pos[2] - hz);
    maxZ = Math.max(maxZ, c.pos[2] + hz);
  }
  for (const b of bars) for (const p of b.pts) grow(p[0], p[2], inp.barWidth / 2);

  const padX = 26;
  const padTop = 26;
  const padBot = 22;
  const w = maxX - minX + padX * 2;
  const h = maxZ - minZ + padTop + padBot;
  const X = (x: number): number => Number((x - minX + padX).toFixed(2));
  const Y = (z: number): number => Number((z - minZ + padTop).toFixed(2));

  // 字号跟着电芯尺寸走，保证缩到 A4 后仍读得清
  const fsNo = Math.max(5, Math.min(type.w, type.t) * 0.42);
  const fsPole = Math.max(3.6, fsNo * 0.5);

  const cellBodies = cells
    .map((c) => {
      const cx = X(c.pos[0]);
      const cy = Y(c.pos[2]);
      const rot = ((c.rot ?? 0) * Math.PI) / 180;
      const t = terminals(type, c);
      const px = X(t.plus[0]);
      const py = Y(t.plus[2]);
      const mx = X(t.minus[0]);
      const my = Y(t.minus[2]);
      const body =
        type.form === 'cylinder'
          ? `<circle cx="${cx}" cy="${cy}" r="${n1(hz)}" fill="#f6f7f9" stroke="#98a0aa" stroke-width="0.6"/>`
          : (() => {
              // 棱柱：宽 w（X）× 厚 t（Z），按 rot 旋转
              const cw = hx;
              const ch = hz;
              const pts = [
                [-cw, -ch],
                [cw, -ch],
                [cw, ch],
                [-cw, ch],
              ]
                .map(([dx, dz]) => {
                  const rx = dx! * Math.cos(rot) - dz! * Math.sin(rot);
                  const rz = dx! * Math.sin(rot) + dz! * Math.cos(rot);
                  return `${n1(cx + rx)},${n1(cy + rz)}`;
                })
                .join(' ');
              return `<polygon points="${pts}" fill="#f6f7f9" stroke="#98a0aa" stroke-width="0.6"/>`;
            })();
      return body;
    })
    .join('\n  ');

  const cellMarks = cells
    .map((c) => {
      const cx = X(c.pos[0]);
      const cy = Y(c.pos[2]);
      const t = terminals(type, c);
      const px = X(t.plus[0]);
      const py = Y(t.plus[2]);
      const mx = X(t.minus[0]);
      const my = Y(t.minus[2]);
      return [
        // 极性：+ 红 / − 蓝，画在真实极柱位置
        `<circle cx="${n1(px)}" cy="${n1(py)}" r="${n1(dotR)}" fill="#d9483b" stroke="#ffffff" stroke-width="0.4"/>`,
        `<text x="${n1(px)}" y="${n1(py - dotR - fsPole * 0.35)}" font-size="${n1(fsPole)}" text-anchor="middle" fill="#a32b20" font-weight="700" paint-order="stroke" stroke="#ffffff" stroke-width="0.8">+</text>`,
        `<circle cx="${n1(mx)}" cy="${n1(my)}" r="${n1(dotR)}" fill="#2f5bc4" stroke="#ffffff" stroke-width="0.4"/>`,
        `<text x="${n1(mx)}" y="${n1(my - dotR - fsPole * 0.35)}" font-size="${n1(fsPole)}" text-anchor="middle" fill="#20337a" font-weight="700" paint-order="stroke" stroke="#ffffff" stroke-width="0.8">−</text>`,
        // 大号编号（白描边，压在铜排上也读得出）
        `<text x="${cx}" y="${n1(cy + fsNo * 0.36)}" font-size="${n1(fsNo)}" text-anchor="middle" fill="#1b2431" font-weight="700" paint-order="stroke" stroke="#ffffff" stroke-width="${n1(Math.max(0.6, fsNo * 0.08))}">${c.no}</text>`,
      ].join('');
    })
    .join('\n  ');

  const barPaths = bars
    .map((b) => {
      const d = b.pts.map((p, j) => `${j === 0 ? 'M' : 'L'}${X(p[0])},${Y(p[2])}`).join(' ');
      return `<path d="${d}" fill="none" stroke="${KIND_COLOR(b.kind)}" stroke-width="${n1(inp.barWidth)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.55"/>`;
    })
    .join('\n  ');

  const totalW = n1(maxX - minX);
  const totalD = n1(maxZ - minZ);
  const xs = new Set<number>();
  const zs = new Set<number>();
  for (const c of cells) {
    xs.add(Math.round(c.pos[0] * 10));
    zs.add(Math.round(c.pos[2] * 10));
  }
  const cols = pack.size?.[0] ?? xs.size;
  const rows = pack.size?.[1] ?? zs.size;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 ${n1(w)} ${n1(h)}" preserveAspectRatio="xMidYMid meet" style="background:#fff">
  <title>${esc(inp.project)} 接线示意图</title>
  <rect x="0" y="0" width="${n1(w)}" height="${n1(h)}" fill="#ffffff"/>
  <rect x="1" y="1" width="${n1(w - 2)}" height="${n1(h - 2)}" fill="none" stroke="#c8cdd4" stroke-width="0.5"/>
  <text x="4" y="${n1(10)}" font-size="7" fill="#111" font-weight="700">${esc(inp.project)} · ${esc(inp.packName)} · 接线示意图</text>
  <text x="4" y="${n1(17)}" font-size="4.6" fill="#5b6472">${esc(inp.elecText)} · 阵列 ${cols}×${rows} · 外廓 ${totalW}×${totalD} mm · 铜排宽 ${n1(inp.barWidth)} mm</text>
  <text x="${n1(w - 4)}" y="${n1(10)}" font-size="4.6" text-anchor="end" fill="#5b6472">${esc(inp.at)}</text>
  <g>
  ${cellBodies}
  </g>
  <g>
  ${barPaths}
  </g>
  <g>
  ${cellMarks}
  </g>
  <g font-size="4.6" fill="#4a5563">
    <text x="4" y="${n1(h - 8)}">红粗线 = 总正引出 · 蓝粗线 = 总负引出 · 黄粗线 = 串并联铜排</text>
    <text x="4" y="${n1(h - 3)}">每颗圆点 = 极柱：+ 红 / − 蓝；数字 = 电芯编号。总正 #${inp.plusNo || '—'} · 总负 #${inp.minusNo || '—'}</text>
    <text x="${n1(w - 4)}" y="${n1(h - 3)}" text-anchor="end">PackForge · 示意图，非 1:1（1:1 请用汇流排纸样）</text>
  </g>
  <!-- 总正 / 总负 角标 -->
  ${poleTag(bars, 'leadPlus', 'B+', '#d9483b', X, Y, inp.barWidth)}
  ${poleTag(bars, 'leadMinus', 'B−', '#2f5bc4', X, Y, inp.barWidth)}
</svg>`;
}

function poleTag(
  bars: BarPath[],
  kind: BarPath['kind'],
  label: string,
  color: string,
  X: (x: number) => number,
  Y: (z: number) => number,
  barWidth: number,
): string {
  const bar = bars.find((b) => b.kind === kind);
  if (!bar) return '';
  const end = bar.pts[bar.pts.length - 1]!;
  const x = X(end[0]);
  const y = Y(end[2]);
  const r = Math.max(5, barWidth * 0.42);
  return `<g><circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(r)}" fill="none" stroke="${color}" stroke-width="1.2"/>
  <text x="${n1(x)}" y="${n1(y + r * 0.32)}" font-size="${n1(r * 0.78)}" text-anchor="middle" fill="${color}" font-weight="700">${label}</text></g>`;
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[m] ?? m);
}
