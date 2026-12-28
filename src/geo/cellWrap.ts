import * as THREE from 'three';
import type { CellType } from '../doc/types';
import type { Mats } from './materials';

/**
 * 电芯外皮印刷（自研）
 *
 * 光秃秃一个蓝盒子看起来像积木；真电芯外面是热缩膜，膜上印着型号、容量、电压和条码。
 * 这里用 Canvas 现画一张贴图，按电芯型号缓存，同一型号共用一张。
 */

const cache = new Map<string, THREE.Texture>();

function hex(n: number): string {
  return `#${n.toString(16).padStart(6, '0')}`;
}

function shade(hexStr: string, k: number): string {
  const c = new THREE.Color(hexStr);
  const t = k >= 0 ? 1 : 0;
  const v = Math.abs(k);
  c.lerp(new THREE.Color(t ? 0xffffff : 0x000000), v);
  return `#${c.getHexString()}`;
}

function drawWrap(ctx: CanvasRenderingContext2D, w: number, h: number, type: CellType, along: boolean): void {
  const body = hex(0x2263b8);
  // 底色：中间略亮，上下渐变，模拟膜卷在电芯上的柔和明暗
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, shade(body, 0.24));
  g.addColorStop(0.45, body);
  g.addColorStop(1, shade(body, -0.18));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // 一条细亮的腰线，远看像膜的折光
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(0, h * 0.12, w, h * 0.012);

  const model = (type.model || 'CELL').toUpperCase();
  const spec = `${Math.round(type.capAh * 1000)}mAh · ${type.volt.toFixed(1)}V`;
  const brand = (type.brand || 'PackForge').toUpperCase();

  if (along) {
    // 圆柱：文字沿轴向排（竖着写在贴图上，绕一圈后就读成顺着电芯的横排）
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(-Math.PI / 2);
    const L = h;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    ctx.font = `700 ${Math.round(w * 0.13)}px "Helvetica Neue", Arial, sans-serif`;
    ctx.fillText(model, -L * 0.5 + w * 0.1, -w * 0.1);
    ctx.font = `500 ${Math.round(w * 0.062)}px "Helvetica Neue", Arial, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fillText(spec, -L * 0.5 + w * 0.1, w * 0.045);
    ctx.font = `600 ${Math.round(w * 0.05)}px "Helvetica Neue", Arial, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillText(brand, -L * 0.5 + w * 0.1, w * 0.175);
    // 条码
    const bx = -L * 0.5 + w * 0.1 + w * 0.62;
    ctx.fillStyle = 'rgba(255,255,255,0.62)';
    let x = bx;
    for (let i = 0; i < 26; i += 1) {
      const bw = w * (i % 3 === 0 ? 0.022 : 0.011);
      if (i % 4 !== 3) ctx.fillRect(x, -w * 0.16, bw, w * 0.32);
      x += bw + w * 0.008;
    }
    ctx.restore();
  } else {
    // 方壳：横排，左上型号、下面规格、右下条码
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(0, 0, w, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.font = `700 ${Math.round(w * 0.105)}px "Helvetica Neue", Arial, sans-serif`;
    ctx.fillText(model, w * 0.1, h * 0.3);
    ctx.font = `500 ${Math.round(w * 0.055)}px "Helvetica Neue", Arial, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.fillText(spec, w * 0.1, h * 0.39);
    ctx.font = `600 ${Math.round(w * 0.042)}px "Helvetica Neue", Arial, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillText(brand, w * 0.1, h * 0.455);
    // 条码
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    let x = w * 0.1;
    for (let i = 0; i < 22; i += 1) {
      const bw = w * (i % 3 === 0 ? 0.014 : 0.007);
      if (i % 4 !== 3) ctx.fillRect(x, h * 0.62, bw, h * 0.13);
      x += bw + w * 0.007;
    }
    // 边框
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = Math.max(2, w * 0.006);
    ctx.strokeRect(w * 0.055, h * 0.08, w * 0.89, h * 0.84);
  }
}

export function wrapTexture(type: CellType): THREE.Texture {
  const key = `${type.form}|${type.model}|${Math.round(type.capAh * 10)}|${type.volt}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = 1024;
  cv.height = 512;
  const ctx = cv.getContext('2d')!;
  drawWrap(ctx, cv.width, cv.height, type, type.form === 'cylinder');
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.wrapS = type.form === 'cylinder' ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  cache.set(key, tex);
  return tex;
}

const matCache = new Map<string, THREE.MeshPhysicalMaterial>();

/** 带印刷的电芯本体材质（按型号缓存） */
export function cellBodyWithWrap(type: CellType, mats: Mats): THREE.MeshPhysicalMaterial {
  const key = `${type.form}|${type.model}|${Math.round(type.capAh * 10)}|${type.volt}`;
  const hit = matCache.get(key);
  if (hit) return hit;
  const m = mats.cellBody.clone();
  m.map = wrapTexture(type);
  // 贴图本身带了底色，颜色会乘上去，这里回到白色避免二次压暗
  m.color = new THREE.Color(0xffffff);
  m.needsUpdate = true;
  matCache.set(key, m);
  return m;
}

/**
 * 本体网格该用哪几个材质：
 * 圆柱几何的分组是 [侧面, 顶面, 底面]；方盒是 [px, nx, py, ny, pz, nz]。
 * 只给"看得到的大面"贴印刷，其余保持素色。
 */
export function cellBodyMaterials(type: CellType, mats: Mats): THREE.Material | THREE.Material[] {
  const wrap = cellBodyWithWrap(type, mats);
  if (type.form === 'cylinder') return [wrap, mats.cellBodyMatte, mats.cellBodyMatte];
  // 大面是较宽的那一对面：x 向厚度 t，z 向宽度 w
  const bigIsX = type.t <= type.w;
  return bigIsX
    ? [wrap, wrap, mats.cellBodyMatte, mats.cellBodyMatte, mats.cellBodyMatte, mats.cellBodyMatte]
    : [mats.cellBodyMatte, mats.cellBodyMatte, mats.cellBodyMatte, mats.cellBodyMatte, wrap, wrap];
}

/** 测试/热更新用：清空缓存 */
export function clearWrapCache(): void {
  cache.forEach((t) => t.dispose());
  cache.clear();
  matCache.forEach((m) => m.dispose());
  matCache.clear();
}
