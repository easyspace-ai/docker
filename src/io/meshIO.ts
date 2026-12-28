import * as THREE from 'three';
import type { ParsedMeshFile, RawMesh } from './meshTypes';
import { loadMeshCache, saveMeshCache } from './refStore';

export type StageFn = (stage: string, extra?: number) => void;

interface WorkerDone {
  type: 'done';
  ok: boolean;
  ms: number;
  error?: string;
  meshes?: Array<{ position: Float32Array; index: Uint32Array | null; name?: string }>;
}

/**
 * 网格精度按文件体积自适应：OCCT 的时间主要花在读 STEP 文本和建 B-rep 上，
 * 但网格粗一档仍能省 15–20% 的三角化 + 之后显存上传的时间。
 * 参考件只需要「看得清轮廓、对得上尺寸」，46MB 的装配体没必要做到 0.35mm。
 */
export function stepDeflection(bytes: number): { linearDeflection: number; angularDeflection: number } {
  const mb = bytes / 1048576;
  if (mb > 40) return { linearDeflection: 2, angularDeflection: 1.1 };
  if (mb > 18) return { linearDeflection: 1.2, angularDeflection: 0.8 };
  if (mb > 6) return { linearDeflection: 0.6, angularDeflection: 0.55 };
  return { linearDeflection: 0.35, angularDeflection: 0.45 };
}

/** 正在跑的解析线程：取消时直接 terminate，WASM 里没有中断点 */
const activeWorkers = new Set<Worker>();
export function cancelStepParse(): void {
  for (const w of activeWorkers) w.terminate();
  activeWorkers.clear();
}

async function hashBuffer(buf: ArrayBuffer): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(digest).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return `len${buf.byteLength}`;
  }
}

/** STEP：放 Worker 里解析（大文件 40–80s，不冻结界面） */
function parseStep(buf: ArrayBuffer, onStage?: StageFn, deflection = stepDeflection(buf.byteLength)): Promise<ParsedMeshFile> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/stepParse.worker.ts', import.meta.url), { type: 'module' });
    activeWorkers.add(worker);
    const t0 = Date.now();
    let stage = 'loading';
    // 只在阶段真的变了才回调：之前每 500ms 无条件回调一次，会连带整棵树每秒重渲染两遍，
    // 和 WASM 抢 CPU，大文件上能白白多花几十秒
    let lastStage = '';
    const timer = window.setInterval(() => {
      if (stage === lastStage) return;
      lastStage = stage;
      onStage?.(stage, Math.round((Date.now() - t0) / 100) / 10);
    }, 400);
    worker.onmessage = (ev: MessageEvent<WorkerDone | { type: 'stage'; stage: string }>) => {
      if (ev.data.type === 'stage') {
        stage = (ev.data as { stage: string }).stage;
        onStage?.(stage);
        return;
      }
      const d = ev.data as WorkerDone;
      window.clearInterval(timer);
      worker.terminate();
      activeWorkers.delete(worker);
      if (!d.ok || !d.meshes) {
        reject(new Error(d.error ?? 'STEP 解析失败'));
        return;
      }
      resolve({
        meshes: d.meshes.map((m) => ({ position: m.position, index: m.index, name: m.name })),
        ms: d.ms,
        note: 'STEP',
      });
    };
    worker.onerror = (e) => {
      window.clearInterval(timer);
      worker.terminate();
      activeWorkers.delete(worker);
      reject(new Error(`解析线程出错：${e.message || 'unknown'}`));
    };
    onStage?.('parsing');
    // 注意：buf 转移给 Worker 后主线程就没了，所以哈希必须在转移之前算好（见 parseMeshFile）
    worker.postMessage({ buf, ...deflection }, [buf]);
  });
}

function collectMeshes(root: THREE.Object3D): RawMesh[] {
  const out: RawMesh[] = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    const pos = g.getAttribute('position');
    if (!pos) return;
    const p = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      p[i * 3] = pos.getX(i);
      p[i * 3 + 1] = pos.getY(i);
      p[i * 3 + 2] = pos.getZ(i);
    }
    const idx = g.getIndex();
    out.push({
      position: p,
      index: idx ? new Uint32Array(idx.array as ArrayLike<number>) : null,
      name: m.name,
    });
  });
  return out;
}

async function parseGltf(file: File): Promise<ParsedMeshFile> {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const buf = await file.arrayBuffer();
  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(buf, '', (g) => resolve(g as unknown as { scene: THREE.Group }), reject);
  });
  return { meshes: collectMeshes(gltf.scene), ms: 0, note: 'GLB' };
}

const parseStl = async (file: File): Promise<ParsedMeshFile> => {
  const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
  const geo = new STLLoader().parse(await file.arrayBuffer());
  const mesh = new THREE.Mesh(geo);
  return { meshes: collectMeshes(mesh), ms: 0, note: 'STL' };
};

const parseObj = async (file: File): Promise<ParsedMeshFile> => {
  const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
  const obj = new OBJLoader().parse(await file.text());
  return { meshes: collectMeshes(obj), ms: 0, note: 'OBJ' };
};

export const MESH_EXT = ['.step', '.stp', '.stl', '.glb', '.gltf', '.obj'];

export function isMeshFile(name: string): boolean {
  const lower = name.toLowerCase();
  return MESH_EXT.some((e) => lower.endsWith(e));
}

export async function parseMeshFile(file: File, onStage?: StageFn): Promise<ParsedMeshFile> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.step') || lower.endsWith('.stp')) {
    const buf = await file.arrayBuffer();
    // 同一份文件第二次导入直接命中缓存；键取内容哈希，改名/改路径也能命中
    const key = await hashBuffer(buf);
    const hit = await loadMeshCache(key).catch(() => null);
    if (hit && hit.meshes?.length) {
      return { meshes: hit.meshes, ms: 0, note: `STEP · 缓存（${Math.round(hit.ms / 1000)}s 的活省了）`, cached: true };
    }
    onStage?.('loading');
    const parsed = await parseStep(buf, onStage);
    const tris = parsed.meshes.reduce((a, m) => a + (m.index ? m.index.length / 3 : m.position.length / 9), 0);
    void saveMeshCache(key, { meshes: parsed.meshes, ms: parsed.ms, tris, savedAt: Date.now() }).catch(() => undefined);
    return parsed;
  }
  if (lower.endsWith('.stl')) return parseStl(file);
  if (lower.endsWith('.glb') || lower.endsWith('.gltf')) return parseGltf(file);
  if (lower.endsWith('.obj')) return parseObj(file);
  throw new Error('只支持 STEP / STP / STL / GLB / GLTF / OBJ');
}

/** 把解析出的网格拼成一个 Object3D（平均颜色，用于参考模型 / 导出） */
export function meshesToObject(meshes: RawMesh[]): THREE.Object3D {
  const group = new THREE.Group();
  for (const m of meshes) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
    if (m.index) g.setIndex(new THREE.BufferAttribute(m.index, 1));
    g.computeVertexNormals();
    group.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x9fb4cc, metalness: 0.1, roughness: 0.85 })));
  }
  return group;
}
