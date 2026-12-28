/**
 * 出车间包：一次把「能直接发出去」的全部文件打成 ZIP。
 *
 * 车间实际流程里，一个包要同时发给钣金（展开图 DXF）、激光/切片（分件 STL）、
 * 装配（工程报告 + BOM）、打样（汇流排 1:1 纸样）、以及后续改图的人（工程 JSON）。
 * 之前这五样要分别点五次、在下载目录里自己凑，容易漏；这里按固定目录结构一次出齐，
 * 并在说明.txt 里写清「这批件是什么、校验过没过」——收件人不用问就知道拿到了什么。
 */

import { makeZip, type ZipEntry } from './zip';

export interface KitChecks {
  label: string;
  value: string;
  ok: boolean;
}

export interface KitInput {
  /** 工程名 */
  project: string;
  /** 出包时间（已格式化） */
  at: string;
  /** 工程报告 HTML（A4 单页） */
  reportHtml: string;
  /** 箱体展开图 DXF */
  dxf: string;
  /** 汇流排 1:1 纸样 HTML；没有汇流排时为 null */
  printHtml: string | null;
  /** 接线示意图 SVG；没有电芯时为 null */
  wiringSvg: string | null;
  /** 分件 STL（已按世界坐标摆好） */
  parts: { name: string; data: Uint8Array<ArrayBuffer> }[];
  /** 装配 STEP 文本；体积过大会为 null（说明里注明） */
  step?: string | null;
  /** 报价单 HTML；没填价格时为 null */
  quoteHtml?: string | null;
  /** BOM CSV（不含 BOM 头，函数内补） */
  bomCsv: string;
  /** 工程 JSON */
  projectJson: string;
  /** 校验摘要，写进说明.txt */
  checks: KitChecks[];
  /** 概要数字，写进说明.txt */
  stat: {
    cells: number;
    series: number;
    parallel: number;
    packCount: number;
    bars: number;
    barLen: number;
    cables: number;
    size: [number, number, number];
  };
}

/** 文件名里不能出现的字符换成下划线，避免解压后名字带斜杠/冒号 */
export function safeName(s: string): string {
  return (s || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim() || '未命名';
}

const enc = new TextEncoder();

/** 说明.txt：这份包里有什么、校验过没过、怎么用 */
export function kitReadme(inp: KitInput): string {
  const s = inp.stat;
  const okCount = inp.checks.filter((c) => c.ok).length;
  const bad = inp.checks.filter((c) => !c.ok);
  const lines = [
    'PackForge 出车间包',
    '========================================',
    `工程：${inp.project || '未命名项目'}`,
    `出包：${inp.at}`,
    `配置：${s.packCount} 个包 · ${s.cells} 颗电芯 · ${s.series}S${s.parallel}P`,
    `外形：${Math.round(s.size[0])} × ${Math.round(s.size[1])} × ${Math.round(s.size[2])} mm`,
    `汇流排：${s.bars} 条 / 总长 ${Math.round(s.barLen)} mm · 内部线缆 ${s.cables} 根`,
    '',
    `校验：${okCount}/${inp.checks.length} 项通过${bad.length ? '，未通过 —' : ''}`,
    ...bad.map((c) => `  × ${c.label}：${c.value}`),
    ...inp.checks.filter((c) => c.ok).map((c) => `  √ ${c.label}：${c.value}`),
    '',
    '文件说明',
    '----------------------------------------',
    '报告/工程报告.html      A4 单页：配置、尺寸、余量、BOM、校验 + 装配图。',
    '                        浏览器打开 → Ctrl+P → 「另存为 PDF」即为成品。',
    '图纸/展开图.dxf         箱体折弯展开（R12 / mm，AutoCAD / CAXA 直接开），给钣金/激光。',
    inp.wiringSvg
      ? '图纸/接线示意图.svg    俯视一张：电芯编号 + 极性 + 铜排走向 + B+/B−，打印贴工位。'
      : '',
    inp.printHtml
      ? '图纸/汇流排纸样.html   A4 分页 1:1 纸样，首页带 100mm 校验尺；'
      : '图纸/（无汇流排）      当前方案没有汇流排接线，未出纸样。',
    inp.printHtml ? '                        打印必须选「实际大小 / 100%」，否则不是 1:1。' : '',
    `模型/stl/*.stl          ${inp.parts.length} 个零件，二进制 STL，单位 mm，已按装配位置摆好；`,
    '                        可整体导入切片软件打印，也可单独取件。',
    inp.step
      ? '模型/装配.step        装配体 STEP（每件一个实体，带中文零件名），给客户的 CAD 里量尺寸 / 做装配。'
      : '模型/（无 STEP）      本次未附 STEP（方案模型过大会撑爆 ZIP，可在导出面板单独出 .step）。',
    inp.quoteHtml ? '报价/报价单.html       A4 单页报价：参数 + 物料金额 + 工时损耗 + 毛利，打印即 PDF。' : '',
    'BOM.csv               物料清单（UTF-8 带 BOM，Excel 双击不乱码）。',
    '工程.packproj.json    完整工程参数，可重新导入 PackForge 继续改。',
    '',
    '注意',
    '----------------------------------------',
    '· 图纸与纸样都按毫米 1:1，打印前先在首页量那根 100mm 尺。',
    '· STL 是三角网格：改尺寸请回工程 JSON 里改，不要直接编辑 STL。',
    '· 本包由 PackForge（纯前端）生成，数据未上传任何服务器。',
  ];
  return lines.filter((l) => l !== '').join('\n');
}

/** 目录结构化的 ZIP 条目（导出成独立函数，便于单测文件名） */
export function kitEntries(inp: KitInput): ZipEntry[] {
  const list: ZipEntry[] = [];
  list.push({ name: '报告/工程报告.html', data: enc.encode(inp.reportHtml) });
  list.push({ name: '图纸/展开图.dxf', data: enc.encode(inp.dxf) });
  if (inp.printHtml) list.push({ name: '图纸/汇流排纸样.html', data: enc.encode(inp.printHtml) });
  if (inp.wiringSvg) list.push({ name: '图纸/接线示意图.svg', data: enc.encode(inp.wiringSvg) });
  const used = new Set<string>();
  for (const p of inp.parts) {
    const base = safeName(p.name);
    let nm = base;
    let i = 2;
    while (used.has(nm)) {
      nm = `${base} (${i})`;
      i += 1;
    }
    used.add(nm);
    list.push({ name: `模型/stl/${nm}.stl`, data: p.data });
  }
  list.push({ name: 'BOM.csv', data: enc.encode(`\ufeff${inp.bomCsv}`) });
  if (inp.step) list.push({ name: '模型/装配.step', data: enc.encode(inp.step) });
  if (inp.quoteHtml) list.push({ name: '报价/报价单.html', data: enc.encode(inp.quoteHtml) });
  list.push({ name: '工程.packproj.json', data: enc.encode(inp.projectJson) });
  list.push({ name: '说明.txt', data: enc.encode(kitReadme(inp)) });
  return list;
}

export function buildDeliveryKit(inp: KitInput): { blob: Blob; files: number } {
  const entries = kitEntries(inp);
  return { blob: makeZip(entries), files: entries.length };
}
