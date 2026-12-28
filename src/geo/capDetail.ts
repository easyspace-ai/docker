import * as THREE from 'three';
import type { CellType } from '../doc/types';
import { termHalf, termLayoutOf, termSizeOf } from '../domain/layout';

/**
 * 电芯顶盖细节：端子焊环 + 防爆阀刻线 + 板缝 + 角标。
 *
 * 为什么用贴图而不是加几何：一颗电芯顶盖要表达的东西（1mm 级的缝、刻线、焊环）
 * 在这个尺度（包体 300×200×500mm、视距 600~1200mm）里全是"看得见轮廓、看不出厚度"的细节，
 * 建几何会让实例三角形翻十倍、还容易在转动时出现薄几何的锯齿闪。用一张和顶盖面
 * 等比（不是拉伸）的贴图 + 同一张图做 bump，既有刻线的光影凹陷，也保持零闪烁。
 */
const cache = new Map<string, THREE.Texture>();

function sig(type: CellType): string {
  const s = termSizeOf(type);
  return [type.form, type.t, type.w, type.h, termLayoutOf(type), s.a, s.b].join('|');
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawSquareFace(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  t: number,
  w: number,
  type: CellType,
): void {
  const sx = W / t;
  const sz = H / w;
  const px = (x: number): number => W / 2 + x * sx;
  // BoxGeometry 顶面 UV：uv.y=1 对应 z=+w/2（texture flipY 后即画布顶行），所以 z 要反过来
  const py = (z: number): number => H / 2 - z * sz;
  const size = termSizeOf(type);
  const half = termHalf(type);
  const both = termLayoutOf(type) === 'both-ends';
  const pw = Math.max(1, size.a);
  const pd = Math.max(1, size.b);
  const pz = both ? 0 : Math.min(half, Math.max(0, w / 2 - pd / 2 - 1));

  // 底板：薄金属的柔和渐变（低频，不会在转动时闪）
  const base = ctx.createLinearGradient(0, 0, W * 0.9, H);
  base.addColorStop(0, '#c6ceda');
  base.addColorStop(0.38, '#b0bccc');
  base.addColorStop(0.72, '#a6b3c4');
  base.addColorStop(1, '#9cabbd');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  // 板缝：外框两道细线（下压线 + 上挑光边）
  const ins = 1.8;
  const rx = px(-t / 2 + ins);
  const ry = py(w / 2 - ins);
  const rw = (t - ins * 2) * sx;
  const rh = (w - ins * 2) * sz;
  const rr = Math.min(sx, sz) * 1.6;
  ctx.lineWidth = Math.max(1, sx * 0.6);
  roundRect(ctx, rx, ry, rw, rh, rr);
  ctx.strokeStyle = 'rgba(62,74,90,0.8)';
  ctx.stroke();
  ctx.lineWidth = Math.max(1, sx * 0.34);
  roundRect(ctx, rx + 1.1 * sx, ry + 1.1 * sz, rw - 2.2 * sx, rh - 2.2 * sz, rr * 0.85);
  ctx.strokeStyle = 'rgba(255,255,255,0.62)';
  ctx.stroke();

  // 端子区：焊环 + 内圈压痕（顶面极柱几何盖在中心，这里做周边反光）
  const ring = (cz: number): void => {
    const rx0 = (pw / 2 + 3.8) * sx;
    const rz0 = (pd / 2 + 3.8) * sz;
    ctx.save();
    ctx.translate(px(0), py(cz));
    ctx.beginPath();
    ctx.ellipse(0, 0, rx0 * 1.1, rz0 * 1.1, 0, 0, Math.PI * 2);
    const g = ctx.createRadialGradient(0, 0, Math.min(rx0, rz0) * 0.5, 0, 0, Math.max(rx0, rz0) * 1.1);
    g.addColorStop(0, 'rgba(104,116,134,0.42)');
    g.addColorStop(0.66, 'rgba(132,144,162,0.2)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, 0, rx0 * 0.8, rz0 * 0.8, 0, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1, sx * 0.55);
    ctx.strokeStyle = 'rgba(255,255,255,0.62)';
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, rx0 * 0.86, rz0 * 0.86, 0, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1, sx * 0.4);
    ctx.strokeStyle = 'rgba(70,82,98,0.55)';
    ctx.stroke();
    ctx.restore();
  };
  if (both) ring(0);
  else {
    ring(pz);
    ring(-pz);
  }

  // 防爆阀：real 方壳电芯的刻线阀在端子之外的一端，避开极柱和编号圆牌
  const vh = Math.min(w * 0.11, 12);
  const vw = Math.min(t * 0.24, 17);
  const vLimit = w / 2 - vh / 2 - 3.2;
  const vz = both ? Math.min(w * 0.3, vLimit) : Math.min(pz + pd / 2 + 6 + vh / 2, vLimit);
  const ventAt = (vxc: number, vzc: number): void => {
    ctx.save();
    ctx.translate(px(vxc), py(vzc));
    ctx.beginPath();
    ctx.ellipse(0, 0, vw * 0.5 * sx + 2.2 * sx, vh * 0.5 * sz + 2.2 * sz, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(80,92,110,0.42)';
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, 0, vw * 0.5 * sx, vh * 0.5 * sz, 0, 0, Math.PI * 2);
    const vg = ctx.createLinearGradient(0, -vh * 0.5 * sz, 0, vh * 0.5 * sz);
    vg.addColorStop(0, '#7c889b');
    vg.addColorStop(0.4, '#a2adbf');
    vg.addColorStop(1, '#74808f');
    ctx.fillStyle = vg;
    ctx.fill();
    ctx.lineWidth = Math.max(1, sx * 0.8);
    ctx.strokeStyle = 'rgba(52,64,80,0.9)';
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, -1.2 * sz, vw * 0.4 * sx, vh * 0.3 * sz, 0, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1, sx * 0.5);
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.stroke();
    // 十字刻线
    ctx.lineWidth = Math.max(1, sx * 0.62);
    ctx.strokeStyle = 'rgba(50,62,78,0.9)';
    ctx.beginPath();
    ctx.moveTo(-vw * 0.3 * sx, -vh * 0.3 * sz);
    ctx.lineTo(vw * 0.3 * sx, vh * 0.3 * sz);
    ctx.moveTo(vw * 0.3 * sx, -vh * 0.3 * sz);
    ctx.lineTo(-vw * 0.3 * sx, vh * 0.3 * sz);
    ctx.stroke();
    ctx.restore();
  };
  ventAt(0, vz);

  // 另一端：条码感短线 + 两颗螺钉沉孔（信息区，不做文字，避免翻转后镜像）
  const ly = -(w / 2 - 9);
  const lx0 = -Math.min(t * 0.3, 22);
  const lx1 = -lx0;
  ctx.beginPath();
  let x = lx0;
  let i = 0;
  while (x < lx1) {
    const step = 1.1 + ((i * 7) % 5) * 0.5;
    ctx.moveTo(px(x), py(ly) - 1.7 * sz);
    ctx.lineTo(px(x), py(ly) + 1.7 * sz);
    x += step;
    i += 1;
  }
  ctx.lineWidth = Math.max(1, sx * 0.34);
  ctx.strokeStyle = 'rgba(84,96,112,0.6)';
  ctx.stroke();
  const bz = -(w / 2 - 22);
  for (const bxs of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(px(bxs * Math.min(t * 0.32, 20)), py(bz), 2.2 * sx, 2.2 * sz, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(130,142,160,0.6)';
    ctx.fill();
    ctx.lineWidth = Math.max(1, sx * 0.4);
    ctx.strokeStyle = 'rgba(70,82,98,0.7)';
    ctx.stroke();
  }
}

function drawRoundFace(ctx: CanvasRenderingContext2D, S: number, r: number): void {
  const cx = S / 2;
  const cy = S / 2;
  const k = S / (2 * r);
  const base = ctx.createLinearGradient(0, 0, S, S);
  base.addColorStop(0, '#c6cfdb');
  base.addColorStop(0.5, '#b3becd');
  base.addColorStop(1, '#a6b3c4');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);

  // 外圈滚压槽
  const ringAt = (rad: number, color: string, lw: number): void => {
    ctx.beginPath();
    ctx.arc(cx, cy, rad * k, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1, lw);
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  ringAt(r - 1.4, 'rgba(96,108,124,0.5)', 1.6);
  ringAt(r - 2.3, 'rgba(255,255,255,0.45)', 1.1);
  ringAt(r * 0.62, 'rgba(120,132,150,0.4)', 1.4);
  ringAt(r * 0.58, 'rgba(255,255,255,0.35)', 1.0);

  // 中心防爆刻线（三角星形压痕）
  ctx.beginPath();
  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(a) * r * 0.42 * k;
    const y = cy + Math.sin(a) * r * 0.42 * k;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.lineWidth = Math.max(1, 1.6);
  ctx.strokeStyle = 'rgba(74,86,102,0.7)';
  ctx.stroke();
  ctx.fillStyle = 'rgba(150,162,178,0.35)';
  ctx.fill();

  // 一圈点焊痕迹
  for (let i = 0; i < 18; i += 1) {
    const a = (i / 18) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * (r - 3.9) * k, cy + Math.sin(a) * (r - 3.9) * k, Math.max(1, 0.7 * k), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.fill();
  }
}

/** 顶盖细节贴图（按型号缓存，等比不拉伸） */
export function capTexture(type: CellType): THREE.Texture {
  const key = sig(type);
  const hit = cache.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  if (type.form === 'cylinder') {
    const S = 512;
    cv.width = S;
    cv.height = S;
    const ctx = cv.getContext('2d')!;
    drawRoundFace(ctx, S, type.w / 2);
  } else {
    const W = 512;
    const H = Math.max(256, Math.min(1024, Math.round((512 * type.w) / type.t)));
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d')!;
    drawSquareFace(ctx, W, H, type.t, type.w, type);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  cache.set(key, tex);
  return tex;
}

export function clearCapCache(): void {
  for (const t of cache.values()) t.dispose();
  cache.clear();
}
