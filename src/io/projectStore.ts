/**
 * 本地工程库：浏览器 IndexedDB 里存多个方案（不是导出文件），
 * 顶栏点项目名即可存档 / 切换 / 复制 / 重命名 / 删除，全部在本机，不上传。
 */

const DB_NAME = 'packforge';
const DB_VER = 2;
const STORE = 'projects';

export interface ProjectMeta {
  id: string;
  name: string;
  /** 更新时间（ms） */
  updatedAt: number;
  /** 摘要：包数 / 电芯数 / 串并 */
  packs: number;
  cells: number;
  series: number;
  parallel: number;
}

export interface ProjectRecord extends ProjectMeta {
  /** 工程 JSON（与 .packproj.json 同一份格式） */
  json: string;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('ref')) db.createObjectStore('ref');
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = run(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        t.oncomplete = () => db.close();
        t.onerror = () => {
          db.close();
          reject(t.error);
        };
      }),
  );
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const all = await tx<ProjectRecord[]>('readonly', (s) => s.getAll() as IDBRequest<ProjectRecord[]>);
  return (all ?? [])
    .map(({ json: _json, ...meta }) => meta)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getProject(id: string): Promise<ProjectRecord | null> {
  const rec = await tx<ProjectRecord | undefined>('readonly', (s) => s.get(id) as IDBRequest<ProjectRecord | undefined>);
  return rec ?? null;
}

export async function putProject(rec: ProjectRecord): Promise<void> {
  await tx('readwrite', (s) => s.put(rec));
}

export async function deleteProject(id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id));
}

/** 同名自动加序号：「未命名项目」→「未命名项目 2」→ … */
export function uniqueName(base: string, used: Iterable<string>): string {
  const set = new Set(used);
  const nm = base.trim() || '未命名项目';
  if (!set.has(nm)) return nm;
  let i = 2;
  while (set.has(`${nm} ${i}`)) i += 1;
  return `${nm} ${i}`;
}

export function newProjectId(): string {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
