/**
 * 物料价格本机库：BOM 的单价 / 供应商 / 交期只存在本机，不写进工程文件。
 *
 * 为什么存在本机而不是工程里：同一款电芯、同一种箱体的价格是全公司通用的，
 * 跟着工程走的话，每开一个新工程所有价格都得重填一遍；而价格又属于"我自己的经营数据"，
 * 塞进 .packproj.json 发给客户会连带把成本漏出去。
 *
 * 键用「物料类别（电芯再带型号）|单位」，改一次价，下次同类行自动带出来；
 * BOM 行的 spec 会随尺寸变化（钣金面积、铜排长度），所以不能拿整行当键。
 */

import type { BomRow } from '../doc/types';

export const PRICE_KEY = 'packforge.price.v1';
export const PRICE_MAX = 200;

export interface PriceItem {
  key: string;
  /** 单价（元） */
  unit: number;
  /** 供应商 */
  vendor?: string;
  /** 交期，如 "7 天" */
  lead?: string;
  /** 最近一次使用时间（排序用） */
  at: number;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** BOM 行 → 价格键：电芯按型号分开，其它按物料名 + 单位 */
export function priceKey(row: Pick<BomRow, 'item' | 'spec' | 'unit'>): string {
  if (row.item === '电芯') {
    // spec 形如 "CATL LF280K 280Ah 3.2V"，取前两段（品牌 + 型号）
    const model = row.spec.split(' ').slice(0, 2).join(' ');
    return `电芯|${model}`;
  }
  return `${row.item}|${row.unit}`;
}

export function sanitizePrices(list: unknown): PriceItem[] {
  if (!Array.isArray(list)) return [];
  const out: PriceItem[] = [];
  for (const it of list) {
    const p = it as Partial<PriceItem> | null;
    if (!p || typeof p !== 'object') continue;
    if (typeof p.key !== 'string' || !p.key) continue;
    const unit = num(p.unit);
    out.push({
      key: p.key,
      unit,
      vendor: typeof p.vendor === 'string' ? p.vendor.slice(0, 40) : undefined,
      lead: typeof p.lead === 'string' ? p.lead.slice(0, 20) : undefined,
      at: typeof p.at === 'number' && Number.isFinite(p.at) ? p.at : 0,
    });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, PRICE_MAX);
}

function store(): Store | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function loadPrices(s: Store | null = store()): PriceItem[] {
  if (!s) return [];
  try {
    const raw = s.getItem(PRICE_KEY);
    if (!raw) return [];
    return sanitizePrices(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function savePrices(list: PriceItem[], s: Store | null = store()): void {
  if (!s) return;
  try {
    s.setItem(PRICE_KEY, JSON.stringify(sanitizePrices(list)));
  } catch {
    /* 配额满不影响主流程 */
  }
}

/** 记住一条价格（同键替换，新的在前） */
export function rememberPrice(p: PriceItem, s: Store | null = store()): PriceItem[] {
  const next = [p, ...loadPrices(s).filter((x) => x.key !== p.key)];
  savePrices(next, s);
  return sanitizePrices(next);
}

/** 查价：键不存在返回 undefined */
export function findPrice(list: PriceItem[], key: string): PriceItem | undefined {
  return list.find((p) => p.key === key);
}

/** 把当前 BOM 的价格整理成一张表（缺价的给 0，便于 UI 高亮"待填"） */
export function priceSheet(
  rows: BomRow[],
  list: PriceItem[],
): { key: string; row: BomRow; unit: number; vendor: string; lead: string; filled: boolean; amount: number }[] {
  return rows.map((row) => {
    const k = priceKey(row);
    const hit = findPrice(list, k);
    const unit = hit?.unit ?? 0;
    return {
      key: k,
      row,
      unit,
      vendor: hit?.vendor ?? '',
      lead: hit?.lead ?? '',
      filled: !!hit && hit.unit > 0,
      amount: round2(unit * row.qty),
    };
  });
}

export const round2 = (v: number): number => Math.round(v * 100) / 100;
