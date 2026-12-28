import * as THREE from 'three';
import type { CellType } from '../doc/types';
import { capTexture } from './capDetail';

export const C = {
  bg: 0x0d131b,
  accent: 0x2f9cff,
  // 电芯本体：以前是偏近黑的藏青，反射环境光后整体发闷；抬亮到能看见蓝
  cellBody: 0x2263b8,
  cellTop: 0xa4b1c1,
  pole: 0xc9d3e0,
  bar: 0xc9762a,
  epoxy: 0xe8dc8a,
  cover: 0xcfd8c0,
  cablePlus: 0xd8453c,
  cableMinus: 0x22262d,
  foam: 0xc9d2dc,
  shell: 0x5c6775,
  constraint: 0x2fd08a,
  bms: 0x2b3442,
  mica: 0xf2ede1,
  brass: 0xc9a56a,
  gridThin: 0x1b2a3d,
  gridBold: 0x24384f,
};

export interface Mats {
  clip: THREE.Plane[];
  cellBody: THREE.MeshPhysicalMaterial;
  cellBodyMatte: THREE.MeshStandardMaterial;
  cellTop: THREE.MeshPhysicalMaterial;
  pole: THREE.MeshPhysicalMaterial;
  bar: THREE.MeshPhysicalMaterial;
  epoxy: THREE.MeshStandardMaterial;
  cover: THREE.MeshStandardMaterial;
  cablePlus: THREE.MeshPhysicalMaterial;
  cableMinus: THREE.MeshPhysicalMaterial;
  foam: THREE.MeshStandardMaterial;
  shell: THREE.MeshPhysicalMaterial;
  constraint: THREE.MeshBasicMaterial;
  bms: THREE.MeshStandardMaterial;
  mica: THREE.MeshStandardMaterial;
  brass: THREE.MeshPhysicalMaterial;
  edge: THREE.LineBasicMaterial;
  select: THREE.MeshBasicMaterial;
}

export function createMaterials(): Mats {
  const clip: THREE.Plane[] = [];
  const base = { metalness: 0.35, roughness: 0.4, clippingPlanes: clip, clipShadows: true } as const;
  return {
    clip,
    // 电芯外皮：PET 热缩膜。真实膜是"塑料 + 一层清漆"，靠清漆把高光收紧，
    // 所以用 physical 的 clearcoat，而不是把 metalness 调高（那会让蓝色发灰）。
    cellBody: new THREE.MeshPhysicalMaterial({
      color: C.cellBody,
      ...base,
      metalness: 0.08,
      roughness: 0.38,
      clearcoat: 0.62,
      clearcoatRoughness: 0.22,
    }),
    cellBodyMatte: new THREE.MeshStandardMaterial({ color: C.cellBody, ...base, metalness: 0.08, roughness: 0.5 }),
    // 顶盖：拉丝铝
    cellTop: new THREE.MeshPhysicalMaterial({
      color: C.cellTop,
      ...base,
      metalness: 0.72,
      roughness: 0.4,
      clearcoat: 0.1,
      clearcoatRoughness: 0.35,
    }),
    // 极柱：镀镍，越"镜"越像金属
    pole: new THREE.MeshPhysicalMaterial({ vertexColors: true, ...base, metalness: 1, roughness: 0.17 }),
    // 铜排：铜的高光要软一点，太亮会像塑料镀铬
    bar: new THREE.MeshPhysicalMaterial({ color: C.bar, ...base, metalness: 0.92, roughness: 0.26 }),
    epoxy: new THREE.MeshStandardMaterial({
      color: C.epoxy,
      ...base,
      metalness: 0.05,
      roughness: 0.85,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      // 环氧板底面和电芯底面共面（电芯就落在板上）。不写深度 + 深度偏移，
      // 让板稳定地压在共面处前面：否则看底部时谁赢谁输每帧都在变，整片板狂闪。
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    cover: new THREE.MeshStandardMaterial({
      color: C.cover,
      ...base,
      metalness: 0.05,
      roughness: 0.8,
      transparent: true,
      opacity: 0.05,
      depthWrite: false,
      // 单面：双面半透明箱板在转动时会前后两层混色，盖板看起来"发虚/忽明忽暗"
      side: THREE.FrontSide,
    }),
    // 线缆：硅胶线，柔光上有一层薄高光
    cablePlus: new THREE.MeshPhysicalMaterial({
      color: C.cablePlus,
      ...base,
      metalness: 0.05,
      roughness: 0.38,
      clearcoat: 0.45,
      clearcoatRoughness: 0.3,
    }),
    cableMinus: new THREE.MeshPhysicalMaterial({
      color: C.cableMinus,
      ...base,
      metalness: 0.05,
      roughness: 0.34,
      clearcoat: 0.55,
      clearcoatRoughness: 0.24,
    }),
    foam: new THREE.MeshStandardMaterial({ color: C.foam, ...base, metalness: 0.02, roughness: 0.98, vertexColors: true }),
    shell: new THREE.MeshPhysicalMaterial({
      color: C.shell,
      ...base,
      metalness: 0.6,
      roughness: 0.3,
      transparent: true,
      opacity: 0.07,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    constraint: new THREE.MeshBasicMaterial({
      color: C.constraint,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    bms: new THREE.MeshStandardMaterial({ color: C.bms, ...base, metalness: 0.4, roughness: 0.62 }),
    mica: new THREE.MeshStandardMaterial({ color: C.mica, ...base, metalness: 0.02, roughness: 0.95 }),
    brass: new THREE.MeshPhysicalMaterial({ color: C.brass, ...base, metalness: 0.9, roughness: 0.3 }),
    edge: new THREE.LineBasicMaterial({ color: 0x3a4a5e, transparent: true, opacity: 0.55 }),
    select: new THREE.MeshBasicMaterial({ color: C.accent, transparent: true, opacity: 0.22, depthWrite: false }),
  };
}

/**
 * 顶盖材质：只有"朝上的那个面"贴细节图（板缝/焊环/防爆阀刻线），其余五面用素板。
 * BoxGeometry 分组顺序 px,nx,py,ny,pz,nz；CylinderGeometry 是 侧面,顶,底。
 */
const capCache = new Map<string, THREE.Material | THREE.Material[]>();

export function capMaterials(type: CellType, mats: Mats): THREE.Material | THREE.Material[] {
  const key = [type.form, type.t, type.w, type.model, type.capAh].join('|');
  const hit = capCache.get(key);
  if (hit) return hit;
  const tex = capTexture(type);
  const face = mats.cellTop.clone();
  face.map = tex;
  face.bumpMap = tex;
  face.bumpScale = 2.4;
  face.needsUpdate = true;
  const plain = mats.cellTop;
  const out: THREE.Material | THREE.Material[] =
    type.form === 'cylinder' ? [plain, face, plain] : [plain, plain, face, plain, plain, plain];
  capCache.set(key, out);
  return out;
}

export function clearCapMaterials(): void {
  for (const m of capCache.values()) {
    for (const one of Array.isArray(m) ? m : [m]) if (one !== undefined) one.dispose();
  }
  capCache.clear();
}
