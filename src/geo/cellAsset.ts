import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { enhanceMaterials } from './cellPbr';

/**
 * Blender 导出的电芯资产（可选，走 URL 开关）
 *
 * 用法：地址栏加 ?cell=glb，方壳电芯就改用 tools/blender 建的实体资产
 * （真倒角、防爆阀、极柱法兰、铝壳肩带、膜边），不加则完全走原来的程序化几何。
 *
 * 为什么做成"开关"而不是直接替换：
 *  - 资产是外部产物（glb + 贴图），改了要重新导出，不该和几何代码绑死；
 *  - 单颗 2710 面对低配机不友好（上千颗就是几百万面），要留一条退回老路径的口子。
 *
 * 单位的约定跟 src/geo/cellMesh.ts 一致：1 单位 = 1mm、Y 向上、原点在底面中心，
 * 所以这里不做任何缩放或位移补偿，直接当 InstancedMesh 的几何用。
 */

export interface CellPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}

export interface CellAsset {
  body: CellPart;
  cap: CellPart;
  poles: CellPart;
}

const assets = new Map<string, CellAsset>();

/** ?cell=glb 才启用；默认关 */
export function cellAssetsEnabled(): boolean {
  return new URLSearchParams(window.location.search).get('cell') === 'glb';
}

/**
 * 把 glTF 的一个节点摊平成一个"几何 + 材质数组"。
 *
 * 为什么需要摊平：Blender 导出的 body/cap/poles 各自带多个材质，glTF 里就是多个
 * primitive，three 的 GLTFLoader 会把它变成一个 Group 里挂多个 Mesh。
 * 实例化只能吃"一份几何 + 一组材质"，所以这里把子网格按顺序合并，
 * 用 mergeGeometries(..., useGroups=true) 保留分组，材质数组按同样顺序排列。
 */
function flatten(node: THREE.Object3D): CellPart | null {
  const meshes: THREE.Mesh[] = [];
  node.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  if (meshes.length === 0) return null;
  if (meshes.length === 1) {
    const only = meshes[0]!;
    return { geometry: only.geometry as THREE.BufferGeometry, material: only.material };
  }
  // 只保留三个渲染必需的属性，属性集合不一致会让 merge 直接失败
  const keep = ['position', 'normal', 'uv'];
  const geos = meshes.map((m) => {
    const g = (m.geometry as THREE.BufferGeometry).clone();
    for (const name of Object.keys(g.attributes)) {
      if (!keep.includes(name)) g.deleteAttribute(name);
    }
    return g;
  });
  const materials = meshes.map((m) => m.material as THREE.Material);
  const merged = mergeGeometries(geos, true);
  geos.forEach((g) => g.dispose());
  if (!merged) return null;
  return { geometry: merged, material: materials };
}

export interface CellAssetSource {
  /** 型号 id（与 src/data/cells.ts 的 id 一致），也是 GLB 文件名 */
  id: string;
  url: string;
}

/** 正在加载/已加载过的 id，避免重复请求 */
const pending = new Map<string, Promise<boolean>>();

/**
 * 按需加载一个型号的资产。key 用型号 id（大小写不敏感）。
 * 失败只告警并留空——调用方拿不到资产会自动退回程序化几何，不影响可用性。
 */
let maxAnisoUsed = 4;

export function setAssetAniso(a: number): void {
  maxAnisoUsed = Math.max(1, Math.min(8, a));
}

async function loadOne(id: string, url: string): Promise<boolean> {
  const key = id.toUpperCase();
  if (assets.has(key)) return true;
  const loader = new GLTFLoader();
  try {
    const gltf = await loader.loadAsync(url);
    const body = flatten(gltf.scene.getObjectByName('body') ?? gltf.scene);
    const cap = flatten(gltf.scene.getObjectByName('cap') ?? new THREE.Object3D());
    const poles = flatten(gltf.scene.getObjectByName('poles') ?? new THREE.Object3D());
    if (!body || !cap || !poles) {
      console.warn('[cellAsset] 资产缺少 body/cap/poles 节点：', id);
      return false;
    }
    // 材质交给 cellPbr 按名精调（拉丝各向异性、清漆、贴图过滤），几何保持 Blender 出的原样
    assets.set(key, {
      body: { geometry: body.geometry, material: enhanceMaterials(body.material, maxAnisoUsed) },
      cap: { geometry: cap.geometry, material: enhanceMaterials(cap.material, maxAnisoUsed) },
      poles: { geometry: poles.geometry, material: enhanceMaterials(poles.material, maxAnisoUsed) },
    });
    return true;
  } catch (e) {
    console.warn('[cellAsset] 加载失败', url, e);
    return false;
  }
}

/**
 * 用一个型号的资产（没加载过就顺手发起加载，完成后回调 onReady）。
 * 26 种电芯全量是 5.5MB，不能开屏全下，所以按"当前工程里出现的型号"懒加载。
 */
export function ensureCellAsset(id: string, onReady?: () => void): CellAsset | null {
  if (!cellAssetsEnabled()) return null;
  const key = (id || '').toUpperCase();
  const hit = assets.get(key);
  if (hit) return hit;
  if (!pending.has(key)) {
    const url = `${import.meta.env.BASE_URL}models/cells/${id}.glb`;
    const job = loadOne(id, url).finally(() => {
      pending.delete(key);
      if (assets.has(key)) onReady?.();
    });
    pending.set(key, job);
  }
  return null;
}

/** 兼容旧签名：按 id 列表预加载（启动时只预加载首屏要用的那几个） */
export async function preloadCellAssets(list: CellAssetSource[] | Record<string, string>, maxAniso = 4): Promise<void> {
  setAssetAniso(maxAniso);
  const pairs: [string, string][] = Array.isArray(list)
    ? list.map((s) => [s.id, s.url])
    : Object.entries(list).map(([id, url]) => [id, url]);
  await Promise.all(pairs.map(([id, url]) => loadOne(id, url)));
}

export function cellAssetFor(id: string): CellAsset | null {
  if (!cellAssetsEnabled()) return null;
  return assets.get((id || '').toUpperCase()) ?? null;
}
