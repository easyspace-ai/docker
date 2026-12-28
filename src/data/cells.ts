import type { CellType } from '../doc/types';

/** 内置电芯库。尺寸单位 mm，数据取自公开规格书，使用前请与实物核对。 */
const P = (
  id: string,
  brand: string,
  model: string,
  t: number,
  w: number,
  h: number,
  capAh: number,
  volt: number,
  weight: number,
  color: string,
  term: 'square' | 'round' = 'square',
): CellType => ({
  id,
  form: 'prism',
  brand,
  model,
  t,
  w,
  h,
  capAh,
  volt,
  weight,
  termShape: term,
  termSize: term === 'square' ? [30, 20] : [16, 16],
  termGap: Math.max(30, w * 0.5),
  color,
});

const C = (
  id: string,
  brand: string,
  model: string,
  d: number,
  h: number,
  capAh: number,
  volt: number,
  weight: number,
): CellType => ({
  id,
  form: 'cylinder',
  brand,
  model,
  t: d,
  w: d,
  h,
  capAh,
  volt,
  weight,
  termShape: 'round',
  termSize: [Math.max(6, d * 0.28), Math.max(6, d * 0.28)],
  termGap: Math.max(10, d * 0.6),
  termLayout: 'same-end',
  color: '#2452b8',
});

export const CELL_LIBRARY: CellType[] = [
  // ── 大单体（方形铝壳） ──
  P('eve-280', '亿纬锂能', 'LF280K', 71.5, 173.9, 207.2, 280, 3.2, 5.4, '#1c4bb0'),
  P('eve-314', '亿纬锂能', 'LF314', 72, 173.9, 207.2, 314, 3.2, 5.6, '#1c4bb0'),
  P('eve-230', '亿纬锂能', 'LF230', 53.5, 173.9, 207.2, 230, 3.2, 4.3, '#1e50b8'),
  P('eve-105', '亿纬锂能', 'LF105', 36.3, 200.5, 130, 105, 3.2, 2.0, '#1e50b8'),
  P('catl-302', '宁德时代', 'CB302', 72, 173.9, 207.2, 302, 3.2, 5.5, '#1a429e'),
  P('catl-100', '宁德时代', 'CB100', 36.5, 200, 130, 100, 3.2, 1.95, '#1a429e'),
  P('lishen-202', '力神', 'LS202', 54, 174, 207, 202, 3.2, 4.2, '#23509f'),
  P('lishen-100', '力神', 'LS100', 36.5, 200, 130, 100, 3.2, 1.9, '#23509f'),
  P('calb-180', '中创新航', 'L173F180', 54, 173, 207, 180, 3.2, 3.9, '#1d4ba6'),
  P('ganfeng-100', '赣锋', 'GF100', 36.5, 200, 130, 100, 3.2, 1.95, '#22508f'),
  P('hik-280', '海辰', 'HiGee 280', 71.5, 173.9, 207.2, 280, 3.2, 5.4, '#1b46a2'),
  P('rep-280', '瑞浦兰钧', 'CB280', 71.5, 173.9, 207.2, 280, 3.2, 5.4, '#21498f'),
  // ── 圆柱 ──
  C('cyl-18650', '通用', '18650', 18.4, 65, 2.6, 3.6, 0.047),
  C('cyl-21700', '通用', '21700', 21.2, 70, 4.8, 3.6, 0.07),
  C('cyl-26650', '通用', '26650', 26.5, 65, 5.0, 3.2, 0.09),
  C('cyl-32700', '通用', '32700', 32.2, 70, 6.0, 3.2, 0.15),
  C('cyl-32140', '通用', '32140', 32.2, 140, 15, 3.2, 0.28),
  C('cyl-4680', '通用', '4680', 46, 80, 26, 3.6, 0.35),
  C('cyl-18650-lfp', '通用', '18650 LiFePO4', 18.4, 65, 1.5, 3.2, 0.04),
  // ── 软包 ──
  P('pouch-50', '通用', '软包 50Ah', 10, 200, 130, 50, 3.7, 0.95, '#2a5aa8', 'square'),
  P('pouch-100', '通用', '软包 100Ah', 12, 220, 140, 100, 3.2, 1.9, '#2a5aa8', 'square'),
  P('pouch-30', '通用', '软包 30Ah', 7, 180, 120, 30, 3.7, 0.6, '#2a5aa8', 'square'),
  // ── 刀片 ──
  P('blade-960', '比亚迪', '刀片 960', 13.5, 960, 90, 202, 3.2, 4.0, '#1f4c9c', 'square'),
  P('blade-600', '通用', '刀片 600', 13.5, 600, 90, 120, 3.2, 2.5, '#1f4c9c', 'square'),
  // ── 两轮/三轮常用 ──
  P('pris-50-lfp', '通用', '方壳 50Ah', 27, 148, 98, 50, 3.2, 1.35, '#25539e', 'square'),
  P('pris-100-lfp', '通用', '方壳 100Ah', 48, 174, 132, 100, 3.2, 2.6, '#25539e', 'square'),
];

export const BRANDS = Array.from(new Set(CELL_LIBRARY.map((c) => c.brand)));
export const FORMS: { key: CellType['form']; label: string }[] = [
  { key: 'prism', label: '方壳 / 大单体' },
  { key: 'cylinder', label: '圆柱' },
];
