import { useStore } from '../doc/store';
import { derive } from '../doc/derive';
import { getViewport } from '../view/viewportBridge';
import { flatsToDxf } from '../io/dxf';
import { bomToCsv } from '../domain/bom';
import { buildReport, type ReportMeta } from '../io/report';
import { geomToStl } from '../domain/holder';
import { makeZip } from '../io/zip';
import { toProject, download, downloadBlob } from '../io/project';
import { barsToSvg } from '../io/svg';
import { pathLength } from '../geo/bar';
import { wiringSvg } from '../io/wiringSheet';
import { barsPrintSheet } from '../io/printSheet';
import { buildDeliveryKit } from '../io/deliveryKit';
import { buildQuote, toQuoteLines } from '../io/quote';
import { loadPrices, priceKey } from '../io/priceStore';
import { partsFromGeom } from '../io/stepWrite';
import { packShare, shareHref, copyText, shareTooLong } from '../io/shareLink';

/** 取当前工程快照（doc + 派生结果），不订阅渲染 */
function snapshot(): { doc: ReturnType<typeof useStore.getState>['doc']; der: ReturnType<typeof derive>; pd: ReturnType<typeof derive>['active'] } {
  const st = useStore.getState();
  const der = derive(st.doc);
  return { doc: st.doc, der, pd: der.active };
}

const fileName = (doc: { name?: string }, ext: string): string => `${doc.name || 'pack'}-${ext}`;

function reportChecks(der: ReturnType<typeof derive>, pd: ReturnType<typeof derive>['active']) {
  return [
    { label: '拓扑自检', value: pd.check.ok ? '通过' : `${pd.check.problems.length} 项异常`, ok: pd.check.ok },
    { label: '电芯干涉', value: der.collisions.length === 0 ? '无' : `${der.collisions.length} 对`, ok: der.collisions.length === 0 },
    {
      label: '容纳检查',
      value: Math.min(pd.clearance.left, pd.clearance.right, pd.clearance.front, pd.clearance.back, pd.clearance.top, pd.clearance.bottom) >= 0 ? '在仓内' : '越界',
      ok: Math.min(pd.clearance.left, pd.clearance.right, pd.clearance.front, pd.clearance.back, pd.clearance.top, pd.clearance.bottom) >= 0,
    },
    { label: '串并一致性', value: der.elecWarn ? '与各包不一致' : '一致', ok: !der.elecWarn },
    { label: '电芯极柱号', value: `+${pd.stats.plusNo} / −${pd.stats.minusNo}`, ok: true },
    { label: '焊点数', value: `${pd.stats.contacts} 处`, ok: true },
    { label: '跨接数', value: `${pd.stats.transitions} 处`, ok: true },
    { label: '自检问题', value: der.problems.length === 0 ? '无' : `${der.problems.length} 项`, ok: der.problems.length === 0 },
  ];
}

/** 展开图 DXF（R12 / mm） */
export function exportDxf(): string {
  const { doc, der } = snapshot();
  download(fileName(doc, '展开图.dxf'), flatsToDxf(der.flats, doc.name || 'PACKFORGE'), 'application/dxf');
  return 'DXF 已导出（R12 / mm）';
}

/** BOM 清单 CSV（UTF-8 带 BOM） */
export function exportBom(): string {
  const { doc, der } = snapshot();
  download(fileName(doc, 'BOM.csv'), `﻿${bomToCsv(der.bom)}`, 'text/csv');
  return 'BOM 已导出';
}

/** 工程存档（可再导入继续改） */
export function saveProject(): string {
  const { doc } = snapshot();
  download(fileName(doc, '工程.packproj.json'), toProject(doc), 'application/json');
  return '工程存档已保存';
}

/** 当前视口截图 PNG */
export function exportShot(): string {
  const { doc } = snapshot();
  const url = getViewport()?.capture();
  if (!url) return '视口未就绪';
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName(doc, '视图.png');
  a.click();
  return '截图已保存';
}

/** 整机网格导出：STL 或 GLB（mm） */
export async function exportMesh(kind: 'stl' | 'glb'): Promise<string> {
  const vp = getViewport();
  if (!vp) return '视口未就绪';
  const blob = await vp.exportMesh(kind);
  if (!blob) return '当前没有可导出的模型';
  const { doc } = snapshot();
  downloadBlob(fileName(doc, kind === 'stl' ? '模型.stl' : '模型.glb'), blob);
  return kind === 'stl' ? 'STL 已导出' : 'GLB 已导出';
}

/** 整机 STEP */
export async function exportStep(): Promise<string> {
  const vp = getViewport();
  if (!vp) return '视口未就绪';
  const res = await vp.exportStep(snapshot().doc.name || 'PackForge');
  if (!res) return '当前没有可导出的模型';
  downloadBlob(fileName(snapshot().doc, '模型.step'), res.blob);
  return `STEP 已导出（${res.parts} 件 / ${res.tris} 三角面）`;
}

/** 分件 ZIP：每件 STL + 展开图 DXF + BOM + 工程存档 + 说明 */
export function exportPartsZip(): string {
  const vp = getViewport();
  if (!vp) return '视口未就绪';
  const parts = vp.collectParts();
  if (parts.length === 0) return '当前没有可导出的模型';
  const { doc, der } = snapshot();
  const enc = new TextEncoder();
  const entries = parts.map((p) => ({ name: `stl/${p.name}.stl`, data: geomToStl(p.geom) }));
  entries.push({ name: '展开图.dxf', data: enc.encode(flatsToDxf(der.flats, doc.name || 'PACKFORGE')) });
  entries.push({ name: 'BOM.csv', data: enc.encode(`﻿${bomToCsv(der.bom)}`) });
  entries.push({ name: '工程.packproj.json', data: enc.encode(toProject(doc)) });
  const lines = [
    'PackForge 分件导出包',
    `工程：${doc.name || '未命名'}`,
    `件数：${parts.length}`,
    '',
    'stl/ 下每件一个二进制 STL，单位 mm，已按世界坐标摆好：',
    ...parts.map((p) => `  · ${p.name}.stl`),
    '',
    '展开图.dxf：箱体折弯展开（R12 / mm），给钣金 / 激光。',
    'BOM.csv：物料清单（UTF-8 带 BOM，Excel 直接开）。',
    '工程.packproj.json：可再导入继续改。',
  ];
  entries.push({ name: '说明.txt', data: enc.encode(lines.join('\n')) });
  downloadBlob(fileName(doc, '分件.zip'), makeZip(entries));
  return `已导出分件 ZIP：${parts.length} 件`;
}

/** A4 单页工程报告（HTML，浏览器打印即 PDF） */
function reportMeta(): ReportMeta {
  const { doc, der, pd } = snapshot();
  return {
    project: doc.name || '未命名项目',
    packName: pd.pack.name || '电池包 A',
    savedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
    elec: {
      cellCount: pd.elec.cellCount,
      series: pd.elec.series,
      parallel: pd.elec.parallel,
      voltage: pd.elec.voltage,
      capacityAh: pd.elec.capacityAh,
      energyKwh: pd.elec.energyKwh,
      weightKg: pd.elec.weightKg,
    },
    size: [der.size.x, der.size.y, der.size.z],
    enc: {
      w: doc.enclosure.w,
      h: doc.enclosure.h,
      d: doc.enclosure.d,
      wall: doc.enclosure.wall,
      shell: doc.enclosure.shell.enabled,
      bendR: doc.enclosure.bend.r,
      k: doc.enclosure.bend.k,
    },
    bms: {
      enabled: pd.pack.bms.enabled,
      thickness: pd.pack.bms.thickness,
      rotate: pd.pack.bms.rotate,
      insulator: pd.pack.bms.insulator.enabled,
      standoff: pd.pack.bms.standoff.enabled,
    },
    clearance: pd.clearance,
    collisions: der.collisions.length,
    bars: { count: pd.bars.length, totalLength: pd.barLength, width: pd.pack.barW },
    cables: { count: pd.cables.length, length: Math.round(pd.cables.reduce((s, c) => s + c.length, 0)) },
    balance: { wires: pd.balance.wires, length: Math.round(pd.balance.length) },
    checks: reportChecks(der, pd),
    bom: der.bom,
    shot: getViewport()?.capture(),
  };
}

/** 工程报告 HTML（供单页导出与出车间包内嵌复用） */
function reportHtml(): string {
  return buildReport(reportMeta());
}

/** A4 单页工程报告（HTML，浏览器打印即 PDF） */
export function exportReport(): string {
  download(fileName(snapshot().doc, '工程报告.html'), reportHtml(), 'text/html;charset=utf-8');
  return '工程报告已导出（打印选 PDF 即可）';
}

/** 报价单输入（默认参数 + 本机价格本；缺价行标待询价，供出车间包内嵌） */
function quoteInputOf(): Parameters<typeof buildQuote>[0] {
  const { doc, der, pd } = snapshot();
  return {
    project: doc.name || '未命名项目',
    packName: pd.pack.name || '电池包 A',
    at: new Date().toLocaleString('zh-CN', { hour12: false }),
    quoteNo: `PQ-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`,
    company: '',
    customer: '',
    qty: 1,
    labor: 0,
    scrapRate: 3,
    marginRate: 25,
    taxRate: 0,
    validDays: 15,
    note: '',
    lines: toQuoteLines(der.bom, loadPrices(), priceKey),
    meta: {
      series: pd.elec.series,
      parallel: pd.elec.parallel,
      cellCount: pd.elec.cellCount,
      voltage: pd.elec.voltage,
      capacityAh: pd.elec.capacityAh,
      energyKwh: pd.elec.energyKwh,
      size: [der.size.x, der.size.y, der.size.z] as [number, number, number],
      weightKg: pd.elec.weightKg,
    },
  };
}

/** 接线示意图 SVG（无电芯返回 null） */
function wiringSvgOf(): string | null {
  const { der, pd } = snapshot();
  if (pd.pack.cells.length === 0) return null;
  return wiringSvg({
    project: docName(),
    packName: pd.pack.name || '电池包',
    pack: pd.pack,
    type: pd.type,
    bars: pd.bars,
    barWidth: pd.pack.barW,
    plusNo: pd.stats.plusNo,
    minusNo: pd.stats.minusNo,
    elecText: `${pd.elec.series}S${pd.elec.parallel}P · ${Math.round(pd.elec.voltage * 10) / 10} V · ${Math.round(pd.elec.capacityAh * 10) / 10} Ah · ${pd.elec.cellCount} 颗`,
    at: new Date().toLocaleString('zh-CN', { hour12: false }),
  });
}

/** 汇流排 1:1 纸样 HTML（无铜排返回 null） */
function printHtmlOf(): string | null {
  const { doc, pd } = snapshot();
  if (pd.bars.length === 0) return null;
  const svg = barsToSvg(pd.bars, pd.pack.barW, `${doc.name || 'Pack'} 汇流排 1:1`, { labels: false });
  return barsPrintSheet(svg, {
    project: doc.name || '未命名项目',
    packName: pd.pack.name || '电池包',
    barWidth: pd.pack.barW,
    bars: pd.bars.map((b, i) => ({ index: i + 1, kind: b.kind, length: pathLength(b.pts) })),
  });
}

function docName(): string {
  return snapshot().doc.name || '未命名项目';
}

/** 接线示意图 SVG（俯视：编号 + 极性 + 铜排走向，贴工位用） */
export function exportWiring(): string {
  const svg = wiringSvgOf();
  if (!svg) return '还没有电芯';
  download(fileName(snapshot().doc, '接线示意图.svg'), svg, 'image/svg+xml');
  return '接线示意图已导出（浏览器打开即可打印贴工位）';
}

/** 汇流排 1:1 纸样 HTML（打印即下料图） */
export function exportPrint(): string {
  const html = printHtmlOf();
  if (!html) return '当前没有汇流排';
  download(fileName(snapshot().doc, '铜排纸样.html'), html, 'text/html;charset=utf-8');
  return '铜排纸样已导出（浏览器打开 → 打印即下料）';
}

/** 出车间包：报告 + 图纸 + 纸样 + 接线图 + 分件 STL/STEP + BOM + 工程 + 报价单，一次打包 */
export async function exportKit(): Promise<string> {
  const vp = getViewport();
  if (!vp) return '视口还没准备好';
  const parts = vp.collectParts();
  if (parts.length === 0) return '当前没有可导出的模型';
  const { doc, der, pd } = snapshot();

  let quoteHtml: string | null = null;
  try {
    quoteHtml = der.bom.length > 0 ? buildQuote(quoteInputOf()) : null;
  } catch {
    quoteHtml = null;
  }

  let stepText: string | null = null;
  try {
    const stepInput = parts.map((p) => {
      const pos = p.geom.getAttribute('position');
      const idx = p.geom.getIndex();
      return {
        name: p.name,
        position: pos.array as unknown as Float32Array,
        index: idx ? (idx.array as unknown as Uint32Array) : null,
      };
    });
    const t = partsFromGeom(stepInput, { title: doc.name || 'PACKFORGE' });
    stepText = t.length > 0 && t.length <= 24 * 1024 * 1024 ? t : null;
  } catch {
    stepText = null;
  }

  const { blob, files } = buildDeliveryKit({
    project: doc.name || '未命名项目',
    at: new Date().toLocaleString('zh-CN', { hour12: false }),
    reportHtml: reportHtml(),
    dxf: flatsToDxf(der.flats, doc.name || 'PACKFORGE'),
    printHtml: printHtmlOf(),
    wiringSvg: wiringSvgOf(),
    parts: parts.map((p) => ({ name: p.name, data: geomToStl(p.geom) })),
    step: stepText,
    quoteHtml,
    bomCsv: bomToCsv(der.bom),
    projectJson: toProject(doc),
    checks: reportChecks(der, pd),
    stat: {
      cells: pd.elec.cellCount,
      series: pd.elec.series,
      parallel: pd.elec.parallel,
      packCount: der.packs.length,
      bars: pd.bars.length,
      barLen: pd.barLength,
      cables: pd.cables.length,
      size: [der.size.x, der.size.y, der.size.z] as [number, number, number],
    },
  });
  downloadBlob(fileName(doc, '出车间包.zip'), blob);
  return `出车间包已导出：${files} 个文件（报告 / 图纸 / 纸样 / ${parts.length} 件 STL / BOM / 工程）`;
}

/** 生成分享链接并复制到剪贴板；readOnly = 给客户看的只读视图链接 */
export async function shareProject(readOnly = false): Promise<string> {
  const { doc } = snapshot();
  try {
    const payload = await packShare(toProject(doc));
    if (shareTooLong(payload)) return `方案太大（${Math.round(payload.length / 1024)} KB），建议发 .packproj.json 或出车间包`;
    const href = shareHref(window.location.href, payload, { view: readOnly });
    const ok = await copyText(href);
    if (ok) return readOnly ? '只读链接已复制 · 对方打开就是查看模式，改不动' : `分享链接已复制（${Math.round(href.length / 1000)} KB 级）`;
    return `复制被浏览器拦了，链接长度 ${Math.round(href.length / 1000)} KB，可手动从地址栏复制`;
  } catch (e) {
    return `生成分享链接失败：${e instanceof Error ? e.message : String(e)}`;
  }
}

/** 录制装配动画（优先 mp4，不支持退回 webm） */
export async function exportVideo(): Promise<string> {
  const vp = getViewport();
  if (!vp) return '视口未就绪';
  const blob = await vp.recordAssembly(2800);
  if (!blob) return '当前浏览器不支持录制，可直接录屏';
  const { doc } = snapshot();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
  a.download = fileName(doc, `装配动画.${ext}`);
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
  return `装配动画已导出（${(blob.size / 1024).toFixed(0)} KB）`;
}

/** 装配动画 GIF（约 2.4s / 20fps） */
export async function exportGif(): Promise<string> {
  const vp = getViewport();
  if (!vp) return '视口未就绪';
  const blob = await vp.recordGif(2400, 20);
  if (!blob) return 'GIF 生成失败';
  const { doc } = snapshot();
  downloadBlob(fileName(doc, '装配动画.gif'), blob);
  return 'GIF 已导出';
}
