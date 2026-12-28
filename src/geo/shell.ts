import * as THREE from 'three';
import type { Cutout, Enclosure, PanelKey, Vec2 } from '../doc/types';
import { plateWithHoles, mergeAll } from './box';
import { bays, extPanelKey } from '../domain/enclosure';
import { cutLoop } from '../domain/cutshape';

interface PanelDef {
  key: PanelKey;
  w: number;
  h: number;
  m: THREE.Matrix4;
}

/** 六个面板的几何定义：局部 (u,v) 平面 → 世界变换 */
export function panelDefs(enc: Enclosure, thickness = 0): PanelDef[] {
  const W = enc.w;
  const H = enc.h;
  const D = enc.d;
  const o = thickness / 2; // 板厚外偏，保证内腔尺寸 = W×H×D
  const t = (x: number, y: number, z: number): THREE.Matrix4 => new THREE.Matrix4().makeTranslation(x, y, z);
  const ry = (a: number): THREE.Matrix4 => new THREE.Matrix4().makeRotationY(a);
  const rx = (a: number): THREE.Matrix4 => new THREE.Matrix4().makeRotationX(a);
  return [
    { key: 'front', w: W, h: H, m: t(0, H / 2, D / 2 + o) },
    { key: 'back', w: W, h: H, m: t(0, H / 2, -D / 2 - o).multiply(ry(Math.PI)) },
    { key: 'left', w: D, h: H, m: t(-W / 2 - o, H / 2, 0).multiply(ry(-Math.PI / 2)) },
    { key: 'right', w: D, h: H, m: t(W / 2 + o, H / 2, 0).multiply(ry(Math.PI / 2)) },
    { key: 'top', w: W, h: D, m: t(0, H + o, 0).multiply(rx(-Math.PI / 2)) },
    { key: 'bottom', w: W, h: D, m: t(0, -o, 0).multiply(rx(Math.PI / 2)) },
  ];
}

function holesFor(cutouts: Cutout[], key: PanelKey): Vec2[][] {
  const out: Vec2[][] = [];
  for (const c of cutouts) {
    if (c.panel !== key) continue;
    const loop = cutLoop(c);
    out.push(loop.map((p) => [p[0] + c.uv[0], p[1] + c.uv[1]] as Vec2));
  }
  return out;
}

interface Strip {
  /** 面板局部 u 区间的起点（相对面板中心） */
  u0: number;
  u1: number;
}

/** 被扩展仓打开的那块面板拆成左右两条（中间整段掏空当通道） */
function openingStrips(enc: Enclosure): Strip[] {
  const bs = bays(enc);
  if (!bs.ext || !bs.extCenter) return [];
  const key = extPanelKey(enc);
  if (!key) return [];
  const e = enc.ext;
  // 面板局部 u 与世界坐标的映射
  let center = 0;
  let half = enc.w / 2;
  if (key === 'front') center = bs.extCenter[0];
  else if (key === 'back') center = -bs.extCenter[0];
  else if (key === 'right') {
    center = -bs.extCenter[1];
    half = enc.d / 2;
  } else {
    center = bs.extCenter[1];
    half = enc.d / 2;
  }
  const w = e.side === 'px' || e.side === 'nx' ? bs.ext.z1 - bs.ext.z0 : bs.ext.x1 - bs.ext.x0;
  const a = center - w / 2;
  const b = center + w / 2;
  const out: Strip[] = [];
  if (a > -half + 0.01) out.push({ u0: -half, u1: a });
  if (b < half - 0.01) out.push({ u0: b, u1: half });
  return out;
}

/** 箱体外壳（六面板 + 可选扩展仓五面板，带开孔） */
export function buildShell(enc: Enclosure, cutouts: Cutout[], thickness: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const openKey = extPanelKey(enc);
  const strips = openKey ? openingStrips(enc) : [];
  for (const p of panelDefs(enc, thickness)) {
    if (p.key === openKey) {
      // 把开口两侧各做一条板，中间留空给扩展仓
      for (const st of strips) {
        const w = st.u1 - st.u0;
        if (w <= 0.2) continue;
        const g = plateWithHoles(w, p.h, [], thickness);
        const shift = new THREE.Matrix4().makeTranslation((st.u0 + st.u1) / 2, 0, 0);
        g.applyMatrix4(shift);
        g.applyMatrix4(p.m);
        parts.push(g);
      }
      continue;
    }
    const g = plateWithHoles(p.w, p.h, holesFor(cutouts, p.key), thickness);
    g.applyMatrix4(p.m);
    parts.push(g);
  }

  // 扩展仓：五面板（靠主箱那一面不封）
  const bs = bays(enc);
  if (bs.ext && bs.extCenter) {
    const [cx, cz] = bs.extCenter;
    const bw = bs.ext.x1 - bs.ext.x0;
    const bd = bs.ext.z1 - bs.ext.z0;
    const H = enc.h;
    const o = thickness / 2;
    const skip: PanelKey = enc.ext.side === 'pz' ? 'back' : enc.ext.side === 'nz' ? 'front' : enc.ext.side === 'px' ? 'left' : 'right';
    const t = (x: number, y: number, z: number): THREE.Matrix4 => new THREE.Matrix4().makeTranslation(x, y, z);
    const ry = (a: number): THREE.Matrix4 => new THREE.Matrix4().makeRotationY(a);
    const rx = (a: number): THREE.Matrix4 => new THREE.Matrix4().makeRotationX(a);
    const defs: { key: PanelKey; w: number; h: number; m: THREE.Matrix4 }[] = [
      { key: 'front', w: bw, h: H, m: t(cx, H / 2, cz + bd / 2 + o) },
      { key: 'back', w: bw, h: H, m: t(cx, H / 2, cz - bd / 2 - o).multiply(ry(Math.PI)) },
      { key: 'left', w: bd, h: H, m: t(cx - bw / 2 - o, H / 2, cz).multiply(ry(-Math.PI / 2)) },
      { key: 'right', w: bd, h: H, m: t(cx + bw / 2 + o, H / 2, cz).multiply(ry(Math.PI / 2)) },
      { key: 'top', w: bw, h: bd, m: t(cx, H + o, cz).multiply(rx(-Math.PI / 2)) },
      { key: 'bottom', w: bw, h: bd, m: t(cx, -o, cz).multiply(rx(Math.PI / 2)) },
    ];
    for (const d of defs) {
      if (d.key === skip) continue;
      const g = plateWithHoles(d.w, d.h, [], thickness);
      g.applyMatrix4(d.m);
      parts.push(g);
    }
  }

  return mergeAll(parts);
}

/** 单面板（用于环氧板、泡棉等无孔件） */
export function panelPlate(enc: Enclosure, key: PanelKey, t: number): THREE.BufferGeometry {
  const p = panelDefs(enc, t).find((x) => x.key === key)!;
  const g = plateWithHoles(p.w, p.h, [], t);
  g.applyMatrix4(p.m);
  return g;
}
