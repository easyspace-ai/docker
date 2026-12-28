/**
 * 参考件持久化：把导入的模型（已烘成 GLB）存进 IndexedDB，
 * 这样刷新 / 关页面再回来，参考件还在，不用重新等 80 秒解析 STEP。
 */

const DB_NAME = 'packforge';
const DB_VER = 3; // v3：新增 meshCache（STEP 解析结果缓存，46MB 的文件解析 2 分钟后不必再来一次）
const STORE = 'ref';
const MESH_STORE = 'meshCache';
const KEY = 'current';

export type RefMeta = { name: string; scale: number };

type RefRecord = { glb: ArrayBuffer; meta: RefMeta };

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains(MESH_STORE)) db.createObjectStore(MESH_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRef(glb: ArrayBuffer, meta: RefMeta): Promise<void> {
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ glb, meta } satisfies RefRecord, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function loadRef(): Promise<RefRecord | null> {
  const db = await openDB();
  try {
    const rec = await new Promise<RefRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(req.result as RefRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    return rec ?? null;
  } finally {
    db.close();
  }
}

export async function clearRef(): Promise<void> {
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/* ── STEP 解析缓存 ───────────────────────────────────────────────
 * OCCT 解析 46MB 的 STEP 要 2 分半，纯文本/B-rep 解析，跟网格精度关系不大。
 * 所以把「文件内容哈希 → 三角网格」缓存在 IndexedDB：同一份文件再导入直接进内存。
 */
export type CachedMesh = { position: Float32Array; index: Uint32Array | null; name?: string };
export type MeshCacheRecord = { meshes: CachedMesh[]; ms: number; tris: number; savedAt: number };

export async function loadMeshCache(key: string): Promise<MeshCacheRecord | null> {
  const db = await openDB();
  try {
    const rec = await new Promise<MeshCacheRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(MESH_STORE, 'readonly');
      const req = tx.objectStore(MESH_STORE).get(key);
      req.onsuccess = () => resolve(req.result as MeshCacheRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    return rec ?? null;
  } finally {
    db.close();
  }
}

export async function saveMeshCache(key: string, rec: MeshCacheRecord): Promise<void> {
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MESH_STORE, 'readwrite');
      tx.objectStore(MESH_STORE).put(rec, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    await pruneMeshCache(db);
  } finally {
    db.close();
  }
}

/** 只留最近 4 份解析结果：46MB 的 STEP 烘成三角网也有 10MB 级，不做上限会一直长 */
const MESH_KEEP = 4;

async function pruneMeshCache(db: IDBDatabase): Promise<void> {
  const entries = await new Promise<Array<{ key: string; savedAt: number }>>((resolve, reject) => {
    const tx = db.transaction(MESH_STORE, 'readonly');
    const store = tx.objectStore(MESH_STORE);
    const keysReq = store.getAllKeys();
    const valsReq = store.getAll();
    tx.oncomplete = () => {
      const keys = keysReq.result as string[];
      const vals = valsReq.result as MeshCacheRecord[];
      resolve(keys.map((k, i) => ({ key: String(k), savedAt: vals[i]?.savedAt ?? 0 })));
    };
    tx.onerror = () => reject(tx.error);
  });
  if (entries.length <= MESH_KEEP) return;
  const drop = entries.sort((a, b) => b.savedAt - a.savedAt).slice(MESH_KEEP);
  await new Promise<void>((resolve) => {
    const tx = db.transaction(MESH_STORE, 'readwrite');
    for (const e of drop) tx.objectStore(MESH_STORE).delete(e.key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve(); // 清缓存失败不影响导入
  });
}
