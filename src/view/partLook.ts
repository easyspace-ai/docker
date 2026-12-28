import * as THREE from 'three';
import type { Part } from '../doc/types';

/**
 * 面板件外观（v4.4）：把「一块彩色方块」换成能认出是什么的实体造型。
 * 局部坐标系：面板外表面为 z=0，+z 朝箱外，-z 入腔；x=宽，y=高，单位 mm。
 * 全部用几何体 + 程序化贴图拼，不依赖任何外部模型文件。
 */

export interface PartLookCtx {
  volts: number;
  ah: number;
  sp: string;
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();

function mat(color: string, metal = 0.3, rough = 0.5): THREE.MeshStandardMaterial {
  const key = `${color}|${metal}|${rough}`;
  const hit = matCache.get(key);
  if (hit) return hit;
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), metalness: metal, roughness: rough });
  matCache.set(key, m);
  return m;
}

const texCache = new Map<string, THREE.Texture>();

function canvasTex(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.Texture {
  const hit = texCache.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d');
  if (g) draw(g);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  texCache.set(key, tex);
  return tex;
}

/**
 * 仪表盘整张前脸（v4.8）：银边 + 黑面板 + 数码屏 + 三颗蓝色功能键全画在一张贴图里。
 *
 * 以前这些是叠在一起的几何体，屏平面在 z=4.8、黑面板前表面在 z=4.9，
 * 三颗键的顶面又正好压在同一高度——零点几毫米的共面，屏幕上就会来回闪。
 * 现在前面只有「一块贴图的盒子」，没有任何两层共面，闪的问题从根上没了；
 * 顺带把银边、螺丝、型号字都画进去，比一摞 box 更像真表。
 *
 * glow=true 时只画会发光的部分（屏幕内容），给 emissiveMap 用，
 * 这样银边和面板不会跟着泛白。
 */
function displayFaceTex(ctx: PartLookCtx, glow = false): THREE.Texture {
  const key = `dfc|${glow ? 'g' : 'c'}|${ctx.volts}|${ctx.ah}|${ctx.sp}`;
  // 512×270 ≈ 110:58，和 PART_SPECS.display 的宽高比对齐，贴上去不变形
  return canvasTex(key, 512, 270, (g) => {
    const rr = (x: number, y: number, w2: number, h2: number, rad: number): void => {
      g.beginPath();
      g.moveTo(x + rad, y);
      g.arcTo(x + w2, y, x + w2, y + h2, rad);
      g.arcTo(x + w2, y + h2, x, y + h2, rad);
      g.arcTo(x, y + h2, x, y, rad);
      g.arcTo(x, y, x + w2, y, rad);
      g.closePath();
    };
    g.fillStyle = glow ? '#000000' : '#000000';
    g.fillRect(0, 0, 512, 270);

    if (!glow) {
      // 外圈铝边：上亮下暗，做出一点倒角
      const grd = g.createLinearGradient(0, 0, 0, 270);
      grd.addColorStop(0, '#c4ccd6');
      grd.addColorStop(0.45, '#9aa5b2');
      grd.addColorStop(1, '#7d8794');
      g.fillStyle = grd;
      rr(0, 0, 512, 270, 12);
      g.fill();
      // 内凹的黑面板
      g.fillStyle = '#171c22';
      rr(7, 7, 498, 256, 8);
      g.fill();
      // 四角螺丝
      for (const [sx, sy] of [[16, 16], [496, 16], [16, 254], [496, 254]]) {
        g.fillStyle = '#6e7885';
        g.beginPath();
        g.arc(sx, sy, 4.2, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = '#2b323a';
        g.lineWidth = 1.4;
        g.beginPath();
        g.moveTo(sx - 3, sy);
        g.lineTo(sx + 3, sy);
        g.stroke();
      }
    }

    // ── 屏幕区（两版都画，glow 版只留这块亮） ──
    const SX = 26;
    const SY = 24;
    const SW = 460;
    const SH = 168;
    if (!glow) {
      // 屏四周的深色内阴影，让屏"陷"进去
      g.fillStyle = '#0c1014';
      rr(SX - 3, SY - 3, SW + 6, SH + 6, 7);
      g.fill();
    }
    g.fillStyle = '#0a0e12';
    rr(SX, SY, SW, SH, 5);
    g.fill();
    // 点阵网格
    g.strokeStyle = 'rgba(80,255,170,0.07)';
    g.lineWidth = 1;
    for (let x = SX + 15; x < SX + SW; x += 15) {
      g.beginPath();
      g.moveTo(x, SY);
      g.lineTo(x, SY + SH);
      g.stroke();
    }
    for (let y = SY + 14; y < SY + SH; y += 14) {
      g.beginPath();
      g.moveTo(SX, y);
      g.lineTo(SX + SW, y);
      g.stroke();
    }
    // 版面：左上串并、右上容量、中间大电压、底部分隔线 + 型号
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    g.fillStyle = '#6effc2';
    g.font = 'bold 24px ui-monospace, Menlo, monospace';
    g.fillText(ctx.sp, SX + 16, SY + 30);
    g.textAlign = 'right';
    g.fillText(`${ctx.ah.toFixed(0)}Ah`, SX + SW - 16, SY + 30);
    g.textAlign = 'left';
    // 电压按「整数 + 窄小数点 + 一位小数」分段画：等宽字体里小数点占满一格，
    // 直接 fillText('38.4') 会出现「38 . 4」那样的大缝
    const big = ctx.volts.toFixed(1);
    const dotAt = big.indexOf('.');
    const intPart = dotAt >= 0 ? big.slice(0, dotAt) : big;
    const decPart = dotAt >= 0 ? big.slice(dotAt + 1) : '';
    const bigY = SY + 116;
    g.fillStyle = '#6effc2';
    g.font = 'bold 78px ui-monospace, Menlo, monospace';
    g.fillText(intPart, SX + 16, bigY);
    const intW = g.measureText(intPart).width;
    // 小数点单独画一个圆点：等宽字体的小数点位置偏低又占满一格，直接排版会看成「38 4」
    const dotCx = SX + 16 + intW + 14;
    g.beginPath();
    g.arc(dotCx, bigY - 24, 7.5, 0, Math.PI * 2);
    g.fill();
    const decX = dotCx + 17;
    g.fillText(decPart, decX, bigY);
    const valW = decX + g.measureText(decPart).width - (SX + 16);
    g.font = 'bold 30px ui-monospace, Menlo, monospace';
    g.fillText('V', SX + 16 + valW + 7, bigY - 2);
    g.fillStyle = '#2f8f68';
    g.fillRect(SX + 16, SY + 132, SW - 32, 2.5);
    g.fillStyle = '#4bd39a';
    g.font = 'bold 17px ui-monospace, Menlo, monospace';
    g.fillText('PACKFORGE · BMS', SX + 16, SY + 154);

    if (!glow) {
      // 玻璃反光：一道很淡的斜带压在屏上，越靠上越亮。
      // 不加这层屏是"纯发光贴纸"，加上才有真实屏的玻璃面。
      g.save();
      g.beginPath();
      g.rect(SX, SY, SW, SH);
      g.clip();
      const rg = g.createLinearGradient(SX, SY, SX + SW * 0.55, SY + SH);
      rg.addColorStop(0, 'rgba(210,240,255,0.16)');
      rg.addColorStop(0.42, 'rgba(210,240,255,0.05)');
      rg.addColorStop(1, 'rgba(210,240,255,0)');
      g.fillStyle = rg;
      g.beginPath();
      g.moveTo(SX - 40, SY + 96);
      g.lineTo(SX + SW * 0.62, SY - 20);
      g.lineTo(SX + SW * 0.86, SY - 20);
      g.lineTo(SX - 40, SY + 132);
      g.closePath();
      g.fill();
      g.restore();
      // 屏下三颗蓝色功能键：画，不再用凸出来的圆柱（圆柱顶面和面板共面才闪）
      for (const cx of [150, 256, 362]) {
        g.fillStyle = '#2c6fd6';
        g.beginPath();
        g.arc(cx, 228, 12, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#5b9bf0';
        g.beginPath();
        g.arc(cx, 224, 9, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = 'rgba(10,14,18,0.55)';
        g.font = 'bold 11px ui-monospace, Menlo, monospace';
        g.textAlign = 'center';
        g.fillText(cx === 256 ? 'ESC' : cx === 150 ? '◀' : '▶', cx, 232);
      }
      g.textAlign = 'right';
      g.fillStyle = '#78828f';
      g.font = 'bold 13px ui-monospace, Menlo, monospace';
      g.fillText('LiFePO4 · 12S', 498, 232);
      g.textAlign = 'left';
    }
  });
}


/** 警示贴：黄黑斜条 + 白底黑字 */
function warnTex(): THREE.Texture {
  return canvasTex('warn', 384, 144, (g) => {
    g.fillStyle = '#f0c020';
    g.fillRect(0, 0, 384, 144);
    g.strokeStyle = '#161616';
    g.lineWidth = 18;
    for (let x = -144; x < 420; x += 48) {
      g.beginPath();
      g.moveTo(x, 144);
      g.lineTo(x + 144, 0);
      g.stroke();
    }
    g.fillStyle = 'rgba(22,22,22,0.92)';
    g.fillRect(0, 44, 384, 56);
    g.fillStyle = '#ffd24a';
    g.font = 'bold 40px system-ui, "PingFang SC", sans-serif';
    g.textAlign = 'center';
    g.fillText('高压危险', 192, 89);
  });
}

/** 铭牌/标签底纹：白底黑字 */
function nameTex(text: string): THREE.Texture {
  return canvasTex(`nm|${text}`, 256, 64, (g) => {
    g.fillStyle = '#f2f5f8';
    g.fillRect(0, 0, 256, 64);
    g.strokeStyle = '#9aa5b2';
    g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, 253, 61);
    g.fillStyle = '#1a1f26';
    g.font = 'bold 34px ui-monospace, Menlo, monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 128, 34);
  });
}

function box(w: number, h: number, d: number): THREE.BoxGeometry {
  return new THREE.BoxGeometry(Math.max(0.6, w), Math.max(0.6, h), Math.max(0.6, d));
}

/** 沿 z 轴的圆柱（three 默认沿 y） */
function disc(r: number, h: number, seg = 28): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(Math.max(0.4, r), Math.max(0.4, r), Math.max(0.3, h), seg);
  g.rotateX(Math.PI / 2);
  return g;
}

function add(g: THREE.Group, geo: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  g.add(m);
  return m;
}

export function buildPartLook(p: Part, ctx: PartLookCtx): THREE.Group {
  const g = new THREE.Group();
  // 装配间隙（v4.8）：孔是按元器件尺寸一比一挖的，件又按同尺寸造，
  // 侧壁和孔壁就是零间隙的共面——实心外壳写深度后两者每帧抢同一撮像素，
  // 表现为元器件边缘「一闪一闪」。造件时单边收 0.4mm，肉眼几乎看不出，
  // 但足以把两层深度分开。（加工上本来也要留这个缝，否则件装不进去。）
  const FIT = 0.8;
  const w = Math.max(6, p.size[0] - FIT);
  const h = Math.max(6, p.size[1] - FIT);
  const d = Math.max(1, p.depth);
  const r = Math.min(w, h) / 2;

  switch (p.kind) {
    case 'display': {
      // 机身：从前脸往后收，和后盖之间留一点缝，避免两块面贴合闪
      const bodyMat = mat('#20262e', 0.45, 0.45);
      const dBody = Math.max(4, d - 3);
      add(g, box(w * 0.97, h * 0.93, dBody), bodyMat, 0, 0, -1.2 - dBody / 2);
      const faceTex = displayFaceTex(ctx);
      const faceMat = new THREE.MeshStandardMaterial({
        map: faceTex,
        emissive: 0xffffff,
        emissiveMap: displayFaceTex(ctx, true),
        emissiveIntensity: 0.62,
        metalness: 0.24,
        roughness: 0.44,
      });
      const sideMat = mat('#8e98a4', 0.7, 0.3);
      // 前脸是一块 3.2mm 的压铸面：前面用整张贴图，四边用铝灰，前面之外不贴图
      const faceGeo = box(w, h, 3.2);
      const faceMesh = new THREE.Mesh(faceGeo, [sideMat, sideMat, sideMat, sideMat, faceMat, sideMat]);
      faceMesh.position.set(0, 0, 0.4);
      g.add(faceMesh);
      // 屏前一层 1mm 的"保护膜"省略：多一层就会和贴图面共面，闪起来比不透光更难看
      break;
    }
    case 'switch': {
      const base = mat('#e8b81c', 0.25, 0.55);
      const silver = mat('#c3cbd6', 0.85, 0.28);
      const red = mat('#d8322a', 0.1, 0.45);
      const dark = mat('#8c1c18', 0.1, 0.6);
      add(g, disc(r, 3.2), base, 0, 0, 1.6);
      add(g, disc(r * 0.78, 5.2), silver, 0, 0, 4.5);
      add(g, new THREE.TorusGeometry(r * 0.78, 1.1, 10, 32), dark, 0, 0, 7.1);
      add(g, disc(r * 0.66, Math.max(6, d * 0.42)), red, 0, 0, 8 + Math.max(3, d * 0.21));
      const cap = new THREE.SphereGeometry(r * 0.66, 26, 14, 0, Math.PI * 2, 0, Math.PI / 2);
      cap.scale(1, 1, 0.55);
      add(g, cap, red, 0, 0, 8 + Math.max(6, d * 0.42));
      break;
    }
    case 'breaker': {
      const shell = mat('#d7dce3', 0.2, 0.55);
      const face = mat('#eef2f6', 0.1, 0.5);
      const black = mat('#1c1f23', 0.2, 0.55);
      const plate = mat('#f4f6f8', 0.05, 0.5);
      add(g, box(w * 0.96, h * 0.96, d * 0.82), shell, 0, 0, -d * 0.41);
      add(g, box(w, h, 2.6), face, 0, 0, 1.3);
      // 面板分缝 + 凹槽，远看也能认出是空开
      add(g, box(w * 0.9, 1.2, 0.6), black, 0, h * 0.44, 2.7);
      add(g, box(w * 0.9, 1.2, 0.6), black, 0, -h * 0.44, 2.7);
      add(g, box(w * 0.36, h * 0.5, 1.2), shell, 0, h * 0.06, 2.3);
      const lever = add(g, box(w * 0.3, h * 0.34, Math.max(10, d * 0.34)), black, 0, h * 0.1, Math.max(7, d * 0.17));
      lever.rotation.x = -0.22;
      add(g, box(w * 0.5, h * 0.18, 1), plate, 0, -h * 0.3, 2.8);
      const nm = nameTex('C63');
      add(g, new THREE.PlaneGeometry(w * 0.44, h * 0.14), new THREE.MeshStandardMaterial({
        color: 0xffffff, map: nm, metalness: 0, roughness: 0.55,
      }), 0, -h * 0.3, 3.35);
      for (const dx of [-w * 0.38, w * 0.38]) add(g, disc(2.2, 2, 12), black, dx, h * 0.36, 2.9);
      break;
    }
    case 'charge': {
      const shell = mat('#2a3037', 0.35, 0.55);
      const inner = mat('#3b434d', 0.4, 0.5);
      const hole = mat('#0d1013', 0.1, 0.8);
      const pin = mat('#d9c07a', 0.9, 0.3);
      const ring = mat('#c8d0da', 0.9, 0.25);
      add(g, disc(r, 6), shell, 0, 0, 3);
      add(g, disc(r * 0.8, 4), inner, 0, 0, 6.4);
      add(g, disc(r * 0.56, 2.4), hole, 0, 0, 8.4);
      add(g, new THREE.TorusGeometry(r * 0.86, 1.3, 10, 34), ring, 0, 0, 8.4);
      // 2 大 3 小插针：直流双芯 + 信号
      add(g, disc(r * 0.13, 5, 16), pin, -r * 0.2, r * 0.16, 10.2);
      add(g, disc(r * 0.13, 5, 16), pin, r * 0.2, r * 0.16, 10.2);
      for (const [dx, dy] of [[-r * 0.2, -r * 0.24], [0, -r * 0.34], [r * 0.2, -r * 0.24]]) {
        add(g, disc(r * 0.05, 4, 10), pin, dx, dy, 9.8);
      }
      break;
    }
    case 'connector': {
      const shell = mat('#b9c3cf', 0.8, 0.32);
      const rubber = mat('#16191d', 0.15, 0.75);
      const bolt = mat('#e2e8ef', 0.95, 0.2);
      add(g, box(w * 0.98, h * 0.94, d * 0.55), shell, 0, 0, -d * 0.27 + 1);
      for (const dx of [-w * 0.23, w * 0.23]) {
        add(g, disc(h * 0.2, Math.max(8, d * 0.62)), shell, dx, -h * 0.04, Math.max(5, d * 0.3));
        add(g, disc(h * 0.13, Math.max(9, d * 0.66)), rubber, dx, -h * 0.04, Math.max(5.5, d * 0.32));
      }
      for (const [dx, dy] of [[-w * 0.42, h * 0.38], [w * 0.42, h * 0.38], [-w * 0.42, -h * 0.38], [w * 0.42, -h * 0.38]]) {
        add(g, disc(2.2, 2.6, 12), bolt, dx, dy, 3.2);
      }
      break;
    }
    case 'valve': {
      const silver = mat('#c9d2dd', 0.9, 0.28);
      const cap = mat('#9aa5b2', 0.85, 0.35);
      const dark = mat('#12161a', 0.1, 0.8);
      add(g, disc(r, 3), silver, 0, 0, 1.5);
      add(g, new THREE.TorusGeometry(r * 0.9, 1.1, 10, 30), cap, 0, 0, 3.2);
      add(g, disc(r * 0.62, Math.max(5, d * 0.5)), cap, 0, 0, Math.max(4, d * 0.25) + 2);
      for (const [dx, dy] of [[-r * 0.3, 0], [r * 0.3, 0], [0, -r * 0.3], [0, r * 0.3]]) {
        add(g, disc(r * 0.11, 1.6, 12), dark, dx, dy, Math.max(7, d * 0.5) + 2.2);
      }
      break;
    }
    case 'fuse': {
      const yellow = mat('#e0a41c', 0.35, 0.5);
      const metal = mat('#cfd6df', 0.9, 0.25);
      const dark = mat('#20242a', 0.2, 0.6);
      add(g, box(w * 0.62, h * 0.86, Math.max(8, d * 0.55)), yellow, 0, 0, -d * 0.27);
      add(g, box(w * 0.62, h * 0.86, 1.6), dark, 0, 0, 1.2);
      for (const dx of [-w * 0.42, w * 0.42]) {
        const cyl = new THREE.CylinderGeometry(Math.max(2, h * 0.2), Math.max(2, h * 0.2), Math.max(4, w * 0.16), 18);
        cyl.rotateZ(Math.PI / 2);
        add(g, cyl, metal, dx, 0, -d * 0.2);
        add(g, disc(Math.max(2.4, h * 0.22), 2.6, 16), metal, dx + Math.sign(dx) * w * 0.09, 0, -d * 0.2);
      }
      break;
    }
    case 'label':
    default: {
      const tex = warnTex();
      const m = new THREE.MeshStandardMaterial({
        color: 0xffffff, map: tex, metalness: 0, roughness: 0.6, transparent: true,
      });
      const pw = w;
      const ph = Math.max(4, Math.min(h, (pw * 144) / 384));
      add(g, new THREE.PlaneGeometry(pw, ph), m, 0, 0, 0.8);
      break;
    }
  }
  return g;
}
