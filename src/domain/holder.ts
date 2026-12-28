import * as THREE from 'three';
import type { CellType, Pack } from '../doc/types';

export interface HolderOpts {
  /** 支架厚 mm */
  thickness: number;
  /** 孔径单边公差 mm */
  clearance: number;
  /** 板边余量 mm */
  margin: number;
}

export const HOLDER_DEFAULT: HolderOpts = { thickness: 8, clearance: 0.15, margin: 3 };

export interface HolderPlate {
  /** 板尺寸 mm */
  w: number;
  d: number;
  /** 孔（圆心，板左下为原点） */
  holes: { x: number; y: number; r: number }[];
  /** 板在包局部坐标系里的左下角 */
  origin: [number, number];
}

/** 按电芯阵列算出支架板尺寸与孔位（俯视 XZ，原点取板左下角） */
export function holderPlate(pack: Pack, type: CellType, opts: HolderOpts): HolderPlate | null {
  if (pack.cells.length === 0) return null;
  const r = Math.max(0.5, type.w / 2) + Math.max(0, opts.clearance);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const c of pack.cells) {
    minX = Math.min(minX, c.pos[0]);
    maxX = Math.max(maxX, c.pos[0]);
    minZ = Math.min(minZ, c.pos[2]);
    maxZ = Math.max(maxZ, c.pos[2]);
  }
  const x0 = minX - r - opts.margin;
  const z0 = minZ - r - opts.margin;
  const w = maxX + r + opts.margin - x0;
  const d = maxZ + r + opts.margin - z0;
  return {
    w: Number(w.toFixed(2)),
    d: Number(d.toFixed(2)),
    holes: pack.cells.map((c) => ({ x: Number((c.pos[0] - x0).toFixed(3)), y: Number((c.pos[2] - z0).toFixed(3)), r: Number(r.toFixed(3)) })),
    origin: [Number(x0.toFixed(2)), Number(z0.toFixed(2))],
  };
}

/**
 * 支架实体：一块带孔板（可选加一圈 3mm 立边，防止电芯窜位）。
 * 板落在 XZ 平面，厚度沿 +Y；返回的几何体已居中到板中心。
 */
export function holderMesh(
  plate: HolderPlate,
  opts: HolderOpts,
  variant: 'bottom' | 'top' = 'bottom',
  lipH = 0,
  lipT = 3,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(plate.w, 0);
  shape.lineTo(plate.w, plate.d);
  shape.lineTo(0, plate.d);
  shape.closePath();
  for (const h of plate.holes) {
    const hole = new THREE.Path();
    hole.absarc(h.x, h.y, h.r, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  const body = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(1, opts.thickness),
    bevelEnabled: false,
    curveSegments: 20,
  });
  // shape 在 XY、挤出沿 +Z → 转成 XZ 平面、厚度沿 +Y
  body.rotateX(-Math.PI / 2);
  const parts: THREE.BufferGeometry[] = [body];

  if (lipH > 0) {
    // 立边：四条带，围在板四周
    const add = (w: number, d: number, x: number, z: number): void => {
      const g = new THREE.BoxGeometry(w, lipH, d);
      g.translate(x + w / 2, lipH / 2, z + d / 2);
      parts.push(g);
    };
    add(plate.w, lipT, 0, 0);
    add(plate.w, lipT, 0, plate.d - lipT);
    add(lipT, plate.d - lipT * 2, 0, lipT);
    add(lipT, plate.d - lipT * 2, plate.w - lipT, lipT);
  }

  const merged = mergeGeoms(parts);
  // 居中到板中心，便于视口 / 打印摆放
  merged.translate(-plate.w / 2, 0, -plate.d / 2);
  // 上支架与下支架孔位一致，区别只是装配方向（打印时翻面即可），故几何相同
  void variant;
  return merged;
}

function mergeGeoms(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const geoms = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let total = 0;
  for (const g of geoms) total += g.getAttribute('position').count;
  const pos = new Float32Array(total * 3);
  let at = 0;
  for (const g of geoms) {
    const arr = g.getAttribute('position').array as ArrayLike<number>;
    pos.set(Array.from(arr as ArrayLike<number>), at);
    at += arr.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.computeVertexNormals();
  return out;
}

/** 几何体 → 标准二进制 STL 字节（不经过 ASCII 中转） */
export function geomToStl(geom: THREE.BufferGeometry): Uint8Array<ArrayBuffer> {
  const g = geom.index ? geom.toNonIndexed() : geom;
  const pos = g.getAttribute('position');
  const tris = Math.floor(pos.count / 3);
  const buf = new ArrayBuffer(84 + tris * 50);
  const dv = new DataView(buf);
  dv.setUint32(80, tris, true);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < tris; i += 1) {
    a.fromBufferAttribute(pos, i * 3);
    b.fromBufferAttribute(pos, i * 3 + 1);
    c.fromBufferAttribute(pos, i * 3 + 2);
    n.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a)).normalize();
    const base = 84 + i * 50;
    dv.setFloat32(base, n.x, true);
    dv.setFloat32(base + 4, n.y, true);
    dv.setFloat32(base + 8, n.z, true);
    const verts = [a, b, c];
    verts.forEach((v, k) => {
      const o = base + 12 + k * 12;
      dv.setFloat32(o, v.x, true);
      dv.setFloat32(o + 4, v.y, true);
      dv.setFloat32(o + 8, v.z, true);
    });
  }
  return new Uint8Array(buf);
}

/** 按平台尺寸把一块板切成多块（每块都带自己的孔） */
export function splitPlate(plate: HolderPlate, bed: number, gap = 2): HolderPlate[] {
  const cols = Math.max(1, Math.ceil(plate.w / bed));
  const rows = Math.max(1, Math.ceil(plate.d / bed));
  if (cols === 1 && rows === 1) return [plate];
  const out: HolderPlate[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x0 = (c * plate.w) / cols;
      const y0 = (r * plate.d) / rows;
      const x1 = ((c + 1) * plate.w) / cols;
      const y1 = ((r + 1) * plate.d) / rows;
      // 每块向内缩 gap/2，避免相邻件粘连；孔位按裁剪后重算
      const ins = gap / 2;
      const cx0 = x0 + ins;
      const cy0 = y0 + ins;
      const w = x1 - x0 - gap;
      const d = y1 - y0 - gap;
      if (w <= 1 || d <= 1) continue;
      out.push({
        w: Number(w.toFixed(2)),
        d: Number(d.toFixed(2)),
        origin: [Number((plate.origin[0] + cx0).toFixed(2)), Number((plate.origin[1] + cy0).toFixed(2))],
        holes: plate.holes
          .filter((h) => h.x >= cx0 && h.x <= cx0 + w && h.y >= cy0 && h.y <= cy0 + d)
          .map((h) => ({ x: Number((h.x - cx0).toFixed(3)), y: Number((h.y - cy0).toFixed(3)), r: h.r })),
      });
    }
  }
  return out.length ? out : [plate];
}
