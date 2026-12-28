/**
 * 本机电芯库：自定义型号不只活在当前工程里。
 *
 * 之前 `doc.library` 跟着工程走，换一个工程（或从分享链接打开别人的方案）自己建过的型号就没了。
 * 这里把「我建过的型号」另存一份到 localStorage，打开任意工程时自动并回去，按
 * `型号名 + 外形尺寸` 去重，不覆盖工程里已有的同 id 型号。
 */

import type { CellType } from '../doc/types';

export const LIB_KEY = 'packforge.lib.v1';
/** 本机最多留这么多条自定义型号，超了丢最旧的 */
export const LIB_MAX = 40;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** 同一款型号的判定签名：外形 + 名字 + 尺寸 */
export function typeSig(t: CellType): string {
  return [t.form ?? 'prism', (t.model ?? '').trim(), t.t, t.w, t.h].join('|');
}

/** 并库：同 id 或同签名视为同一款，已存在的不覆盖（工程里的优先） */
export function mergeLibrary(cur: CellType[], extra: CellType[]): CellType[] {
  const out = [...cur];
  const ids = new Set(cur.map((c) => c.id));
  const sigs = new Set(cur.map((c) => typeSig(c)));
  for (const t of extra) {
    if (!t || !t.id) continue;
    if (ids.has(t.id) || sigs.has(typeSig(t))) continue;
    out.push(t);
    ids.add(t.id);
    sigs.add(typeSig(t));
  }
  return out;
}

/** 加一条到本机库（同 id / 同签名则替换），按时间新的在前，超出上限截断 */
export function upsertType(list: CellType[], t: CellType): CellType[] {
  const sig = typeSig(t);
  const rest = list.filter((x) => x.id !== t.id && typeSig(x) !== sig);
  return [t, ...rest].slice(0, LIB_MAX);
}

/** 删掉一条（按 id） */
export function dropType(list: CellType[], id: string): CellType[] {
  return list.filter((x) => x.id !== id);
}

/** 从可能脏的数据里挑出像样的型号 */
export function sanitize(list: unknown): CellType[] {
  if (!Array.isArray(list)) return [];
  const out: CellType[] = [];
  for (const it of list) {
    const t = it as Partial<CellType> | null;
    if (!t || typeof t !== 'object') continue;
    if (typeof t.id !== 'string' || !t.id) continue;
    if (typeof t.model !== 'string' || !t.model) continue;
    if (![t.t, t.w, t.h].every((v) => typeof v === 'number' && Number.isFinite(v) && (v as number) > 0)) continue;
    out.push(t as CellType);
  }
  return out.slice(0, LIB_MAX);
}

function store(): Store | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function loadLibrary(s: Store | null = store()): CellType[] {
  if (!s) return [];
  try {
    const raw = s.getItem(LIB_KEY);
    if (!raw) return [];
    return sanitize(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveLibrary(list: CellType[], s: Store | null = store()): void {
  if (!s) return;
  try {
    s.setItem(LIB_KEY, JSON.stringify(list.slice(0, LIB_MAX)));
  } catch {
    /* 配额满了就算了，不能影响主流程 */
  }
}

/** 记住一款型号（新建 / 编辑保存时调用） */
export function rememberType(t: CellType, s: Store | null = store()): CellType[] {
  const next = upsertType(loadLibrary(s), t);
  saveLibrary(next, s);
  return next;
}

/** 忘掉一款型号（删除时调用） */
export function forgetType(id: string, s: Store | null = store()): CellType[] {
  const next = dropType(loadLibrary(s), id);
  saveLibrary(next, s);
  return next;
}
