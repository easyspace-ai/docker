import * as THREE from 'three';
import type { BarPath, Vec3 } from '../doc/types';

const X_AXIS = new THREE.Vector3(1, 0, 0);

/** 把折线合并成一根铜排（每段一个盒子） */
export function barGeometry(bars: BarPath[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const box = new THREE.BoxGeometry(1, 1, 1);
  const bp = box.getAttribute('position') as THREE.BufferAttribute;
  const bn = box.getAttribute('normal') as THREE.BufferAttribute;
  const idx = box.getIndex()!;
  const v = new THREE.Vector3();

  for (const bar of bars) {
    for (let i = 1; i < bar.pts.length; i += 1) {
      const a = bar.pts[i - 1]!;
      const b = bar.pts[i]!;
      const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const len = dir.length();
      if (len < 0.4) continue;
      dir.normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(X_AXIS, dir);
      const mid = new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
      const mat = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(len, bar.thickness, bar.width));
      const nm = new THREE.Matrix3().getNormalMatrix(mat);
      for (let k = 0; k < idx.count; k += 1) {
        const vi = idx.getX(k);
        v.fromBufferAttribute(bp, vi).applyMatrix4(mat);
        pos.push(v.x, v.y, v.z);
        v.fromBufferAttribute(bn, vi).applyMatrix3(nm).normalize();
        nor.push(v.x, v.y, v.z);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  box.dispose();
  return geo;
}

/** 选中电芯高亮框（每个电芯一个盒子轮廓） */
export function cellBoxEdges(t: number, w: number, h: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(t, h, w);
  geo.translate(0, h / 2, 0);
  const edges = new THREE.EdgesGeometry(geo);
  geo.dispose();
  return edges;
}

export function pathLength(pts: Vec3[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    l += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  return l;
}
