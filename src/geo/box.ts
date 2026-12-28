import * as THREE from 'three';
import earcut from 'earcut';
import type { Vec2 } from '../doc/types';

/** 带孔平板：XY 平面，中心在原点，沿 Z 挤出 [-t/2, t/2] */
export function plateWithHoles(w: number, h: number, holes: Vec2[][], t: number): THREE.BufferGeometry {
  const hw = w / 2;
  const hh = h / 2;
  const outer: Vec2[] = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ];
  const loops: Vec2[][] = [outer, ...holes.filter((l) => l.length >= 3)];
  const flat: number[] = [];
  const holeIdx: number[] = [];
  for (let i = 0; i < loops.length; i += 1) {
    if (i > 0) holeIdx.push(flat.length / 2);
    for (const p of loops[i]!) flat.push(p[0], p[1]);
  }
  const tris = earcut(flat, holeIdx, 2);
  const pos: number[] = [];
  const zf = t / 2;
  const zb = -t / 2;
  const push = (x: number, y: number, z: number): void => {
    pos.push(x, y, z);
  };
  // 正反两面的三角化
  for (let i = 0; i < tris.length; i += 3) {
    const ia = tris[i]! * 2;
    const ib = tris[i + 1]! * 2;
    const ic = tris[i + 2]! * 2;
    const ax = flat[ia]!;
    const ay = flat[ia + 1]!;
    const bx = flat[ib]!;
    const by = flat[ib + 1]!;
    const cx = flat[ic]!;
    const cy = flat[ic + 1]!;
    push(ax, ay, zf); push(bx, by, zf); push(cx, cy, zf);
    push(cx, cy, zb); push(bx, by, zb); push(ax, ay, zb);
  }
  // 侧壁
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i += 1) {
      const p = loop[i]!;
      const q = loop[(i + 1) % loop.length]!;
      push(p[0], p[1], zf); push(q[0], q[1], zf); push(q[0], q[1], zb);
      push(p[0], p[1], zf); push(q[0], q[1], zb); push(p[0], p[1], zb);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

export function rectPlate(w: number, h: number, t: number): THREE.BufferGeometry {
  return plateWithHoles(w, h, [], t);
}

/** 中空盒体（只有侧壁，没有顶底），用于箱体外壳 */
export function openBox(w: number, h: number, d: number, t: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (geo: THREE.BufferGeometry, m: THREE.Matrix4): void => {
    geo.applyMatrix4(m);
    parts.push(geo);
  };
  // 左右 (YZ 平面)
  add(plateWithHoles(d, h, [], t), new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(-w / 2, h / 2, 0));
  add(plateWithHoles(d, h, [], t), new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(w / 2, h / 2, 0));
  // 前后 (XY 平面)
  add(plateWithHoles(w, h, [], t), new THREE.Matrix4().setPosition(0, h / 2, -d / 2));
  add(plateWithHoles(w, h, [], t), new THREE.Matrix4().setPosition(0, h / 2, d / 2));
  // 底 / 顶
  add(plateWithHoles(w, d, [], t), new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 0, 0));
  add(plateWithHoles(w, d, [], t), new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, h, 0));
  return mergeAll(parts);
}

export function mergeAll(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const g of list) {
    const p = g.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!p) continue;
    const arr = p.array as ArrayLike<number>;
    for (let i = 0; i < arr.length; i += 1) pos.push(arr[i]!);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}
