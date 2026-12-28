import * as THREE from 'three';

/**
 * 电芯 PBR 材质的「网页侧精调」
 *
 * 分工：Blender 负责几何、UV 和贴图；材质的最终观感由引擎这边定义。
 * 原因很实际——Blender 里的 Principled 只能导出 glTF PBR 的几个基础通道，
 * 而 three 的 MeshPhysicalMaterial 比 glTF 规范多出几项对本项目很有用的能力
 * （各向异性 = 拉丝、更强清漆、单独的反射强度）。这些参数放在浏览器里调，
 * 改一次刷新就能看结果，比每次回 Blender 重新导出快得多。
 *
 * 按材质名匹配（名字来自 tools/blender/build_cell.py 里的 material() 表），
 * 匹配不到的材质原样保留，所以 Blender 新增零件不会因为这里没登记而变黑。
 */

interface Spec {
  metalness?: number;
  roughness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  anisotropy?: number;        // 0~1，模拟铝件的单向拉丝高光
  anisotropyRotation?: number;
  envMapIntensity?: number;   // 单独放大/缩小该件的环境反射
}

const SPEC: Record<string, Spec> = {
  // 铝壳：拉丝方向沿壳体的长边，反射会把柔光箱拉成一条线，不再是均匀的一片灰
  alu_case:     { metalness: 0.97, roughness: 0.25, anisotropy: 0.6, anisotropyRotation: Math.PI / 2 },
  alu_cap_side: { metalness: 0.94, roughness: 0.32, anisotropy: 0.5, anisotropyRotation: Math.PI / 2 },
  // 顶盖是拉丝铝再打标，清漆压低一点，激光打标的白字才不会发腻
  alu_cap:      { metalness: 0.96, roughness: 0.28, anisotropy: 0.55, anisotropyRotation: Math.PI / 2 },
  weld:         { metalness: 0.92, roughness: 0.33, anisotropy: 0.4 },
  // 极柱是镀镍：最亮、最镜面，环境里那条亮带会直接印在柱面上
  nickel:       { metalness: 1.0, roughness: 0.13, envMapIntensity: 1.25 },
  // 外皮是 PVC 蓝膜：清漆加厚一点，斜光下才有那层塑料膜的油亮
  film_label:   { roughness: 0.3, clearcoat: 0.72, clearcoatRoughness: 0.14 },
  film_plain:   { roughness: 0.32, clearcoat: 0.68, clearcoatRoughness: 0.16 },
  insul_red:    { roughness: 0.46, clearcoat: 0.25, clearcoatRoughness: 0.3 },
  insul_neg:    { roughness: 0.46, clearcoat: 0.25, clearcoatRoughness: 0.3 },
  hole_dark:    { metalness: 0.5, roughness: 0.55 },
};

function toPhysical(src: THREE.MeshStandardMaterial): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({
    color: src.color.clone(),
    map: src.map,
    metalness: src.metalness,
    roughness: src.roughness,
    side: src.side,
    transparent: src.transparent,
    opacity: src.opacity,
    alphaTest: src.alphaTest,
  });
  m.name = src.name;
  const cc = src as THREE.MeshPhysicalMaterial;
  if (typeof cc.clearcoat === 'number') {
    m.clearcoat = cc.clearcoat;
    m.clearcoatRoughness = cc.clearcoatRoughness ?? 0;
  }
  return m;
}

function enhanceOne(mat: THREE.Material, maxAniso: number): THREE.Material {
  const spec = SPEC[mat.name];
  const std = mat as THREE.MeshStandardMaterial;
  const out: THREE.MeshPhysicalMaterial =
    (std as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial ? (std as THREE.MeshPhysicalMaterial) : toPhysical(std);

  // 贴图各向异性过滤：斜视角下印刷字样和条形码靠它才不糊成一团
  if (out.map) {
    out.map.anisotropy = maxAniso;
    out.map.needsUpdate = true;
  }
  if (!spec) return out;

  if (spec.metalness !== undefined) out.metalness = spec.metalness;
  if (spec.roughness !== undefined) out.roughness = spec.roughness;
  if (spec.clearcoat !== undefined) out.clearcoat = spec.clearcoat;
  if (spec.clearcoatRoughness !== undefined) out.clearcoatRoughness = spec.clearcoatRoughness;
  if (spec.anisotropy !== undefined) {
    out.anisotropy = spec.anisotropy;
    out.anisotropyRotation = spec.anisotropyRotation ?? 0;
  }
  if (spec.envMapIntensity !== undefined) out.envMapIntensity = spec.envMapIntensity;
  out.needsUpdate = true;
  return out;
}

/**
 * 把一组 glTF 材质换成精调版。maxAniso 取 renderer.capabilities.getMaxAnisotropy()，
 * 超出硬件上限会被驱动自己截断，这里只做一次上限保护。
 */
export function enhanceMaterials(
  mats: THREE.Material | THREE.Material[],
  maxAniso = 4,
): THREE.Material | THREE.Material[] {
  const aniso = Math.max(1, Math.min(8, maxAniso));
  if (Array.isArray(mats)) return mats.map((m) => enhanceOne(m, aniso));
  return enhanceOne(mats, aniso);
}
