import * as THREE from 'three';
import type { CellType } from '../doc/types';
import { termHalf, termLayoutOf, termSizeOf } from '../domain/layout';

export interface CellGeo {
  body: THREE.BufferGeometry;
  cap: THREE.BufferGeometry;
  poles: THREE.BufferGeometry;
  top: number; // 顶面 y
  numberAtlas: THREE.Texture;
}

const ATLAS_COLS = 32;
const ATLAS_ROWS = 32;
const TILE = 64;

let atlasCache: THREE.Texture | null = null;

/** 0..1023 数字图集，32×32 格，每格 64px */
export function numberAtlas(): THREE.Texture {
  if (atlasCache) return atlasCache;
  const size = ATLAS_COLS * TILE;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // 编号做成"贴纸"：深色圆底 + 细白圈 + 白字。
  // 之前只有一行深色数字浮在浅色顶盖上，远看像脏点；给个底色对比才立得住。
  for (let i = 0; i < ATLAS_COLS * ATLAS_ROWS; i += 1) {
    const col = i % ATLAS_COLS;
    const row = Math.floor(i / ATLAS_COLS);
    const cx = col * TILE + TILE / 2;
    const cy = row * TILE + TILE / 2;
    const r = TILE * 0.42;
    const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.15, cx, cy, r);
    g.addColorStop(0, '#16324f');
    g.addColorStop(1, '#08131f');
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(210,232,255,0.55)';
    ctx.stroke();
    ctx.fillStyle = '#f2f8ff';
    const n = String(i + 1);
    ctx.font = `bold ${n.length > 2 ? 26 : 32}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillText(n, cx, cy + 1);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  atlasCache = tex;
  return tex;
}

function colored(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo;
  const count = (g.getAttribute('position') as THREE.BufferAttribute).count;
  const c = new THREE.Color(hex);
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function mergeColored(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  for (const raw of list) {
    // 展开索引：合并时只搬 position，索引化几何会丢掉三角形顺序（顶盖会破洞）
    const g = raw.index ? raw.toNonIndexed() : raw;
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const c = g.getAttribute('color') as THREE.BufferAttribute;
    const pa = p.array as ArrayLike<number>;
    const ca = c.array as ArrayLike<number>;
    for (let i = 0; i < pa.length; i += 1) pos.push(pa[i]!);
    for (let i = 0; i < ca.length; i += 1) col.push(ca[i]!);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

export function buildCellGeometry(type: CellType): CellGeo {
  const { t, w, h } = type;
  const atlas = numberAtlas();
  const size = termSizeOf(type);
  const layout = termLayoutOf(type);
  const half = termHalf(type);
  if (type.form === 'cylinder') {
    const r = w / 2;
    const bodyH = Math.max(2, h - 3);
    const body = new THREE.CylinderGeometry(r * 0.985, r * 0.985, bodyH, 24, 1);
    body.translate(0, bodyH / 2, 0);
    const cap = new THREE.CylinderGeometry(r, r, 3, 24, 1);
    cap.translate(0, h - 1.5, 0);
    const pr = Math.max(1.5, size.a / 2);
    const ph = 3;
    let p1: THREE.BufferGeometry;
    let p2: THREE.BufferGeometry;
    if (layout === 'both-ends') {
      // 正极：顶面中心凸台；负极：底面内侧圆片（不探出本体）
      p1 = new THREE.CylinderGeometry(pr, pr, ph, 20);
      p1.translate(0, h + ph / 2 - 0.6, 0);
      // 负极贴在底面外表面（略凸 0.3mm），从下方才看得见
      p2 = new THREE.CylinderGeometry(pr * 0.92, pr * 0.92, 1.2, 20);
      p2.translate(0, 0.3, 0);
    } else {
      const pz = Math.min(half, Math.max(0, r - pr - 0.8));
      p1 = new THREE.CylinderGeometry(pr, pr, ph, 20);
      p1.translate(0, h + ph / 2 - 0.6, pz);
      p2 = new THREE.CylinderGeometry(pr, pr, ph, 20);
      p2.translate(0, h + ph / 2 - 0.6, -pz);
    }
    const poles = mergeColored([colored(p1, 0xd85a3c), colored(p2, 0x3f7ee0)]);
    return { body, cap, poles, top: h, numberAtlas: atlas };
  }
  const bodyH = Math.max(2, h - 3);
  const body = new THREE.BoxGeometry(t * 0.985, bodyH, w * 0.985);
  body.translate(0, bodyH / 2, 0);
  const cap = new THREE.BoxGeometry(t * 0.94, 3, w * 0.94);
  cap.translate(0, h - 1.5, 0);
  const pw = Math.max(1, size.a);
  const pd = Math.max(1, size.b);
  let p1: THREE.BufferGeometry;
  let p2: THREE.BufferGeometry;
  if (layout === 'both-ends') {
    p1 = new THREE.BoxGeometry(pw, 4, pd);
    p1.translate(0, h + 1.4, 0);
    p2 = new THREE.BoxGeometry(pw * 0.86, 1.2, pd * 0.86);
    p2.translate(0, 0.3, 0);
  } else {
    const pz = Math.min(half, Math.max(0, w / 2 - pd / 2 - 1));
    p1 = new THREE.BoxGeometry(pw, 4, pd);
    p1.translate(0, h + 1.4, pz);
    p2 = new THREE.BoxGeometry(pw, 4, pd);
    p2.translate(0, h + 1.4, -pz);
  }
  const poles = mergeColored([colored(p1, 0xd85a3c), colored(p2, 0x3f7ee0)]);
  return { body, cap, poles, top: h, numberAtlas: atlas };
}

/** 型号几何签名：任一影响外观的参数变化都要重建网格 */
export function cellSig(type: CellType): string {
  const s = termSizeOf(type);
  return [
    type.form, type.t, type.w, type.h, type.color,
    type.termShape, type.termGap, termLayoutOf(type),
    s.a.toFixed(2), s.b.toFixed(2),
  ].join('|');
}

const NUM_VERT = /* glsl */ `
  attribute vec2 aTile;
  varying vec2 vUv;
  varying float vLit;
  void main() {
    vUv = vec2(uv.x, 1.0 - uv.y) * (1.0 / ${ATLAS_COLS}.0) + aTile;
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vLit = clamp(1.0 - (-mv.z) / 4000.0, 0.35, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const NUM_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uAtlas;
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vLit;
  void main() {
    vec4 c = texture2D(uAtlas, vUv);
    if (c.a < 0.05) discard;
    // 直接用图集里的颜色：编号贴纸是深底白字，只取 alpha 会把白字也画成深色
    gl_FragColor = vec4(c.rgb * mix(0.86, 1.04, vLit), c.a * uOpacity);
  }
`;

export interface NumberMesh {
  mesh: THREE.InstancedMesh | null;
  update: (offsets: THREE.Vector2[], matrices: THREE.Matrix4[], opacity: number) => void;
  dispose: () => void;
}

/** 电芯编号实例网格：每颗电芯一个朝上的数字贴片 */
export function createNumberMesh(max: number): NumberMesh {
  const atlas = numberAtlas();
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uAtlas: { value: atlas },
      uOpacity: { value: 1 },
    },
    vertexShader: NUM_VERT,
    fragmentShader: NUM_FRAG,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, max));
  mesh.frustumCulled = false;
  mesh.count = 0;
  const attr = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, max) * 2), 2);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aTile', attr);

  const update = (offsets: THREE.Vector2[], matrices: THREE.Matrix4[], opacity: number): void => {
    const n = Math.min(offsets.length, mesh.instanceMatrix.count);
    for (let i = 0; i < n; i += 1) {
      mesh.setMatrixAt(i, matrices[i]!);
      attr.setXY(i, offsets[i]!.x, offsets[i]!.y);
    }
    attr.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = n;
    mat.uniforms.uOpacity!.value = opacity;
    mesh.visible = n > 0 && opacity > 0.01;
  };

  return { mesh, update, dispose: () => { geo.dispose(); mat.dispose(); } };
}

export function tileOf(no: number): THREE.Vector2 {
  const i = Math.min(Math.max(0, no - 1), ATLAS_COLS * ATLAS_ROWS - 1);
  const col = i % ATLAS_COLS;
  const row = Math.floor(i / ATLAS_COLS);
  // flipY = false：v=0 对应画布首行
  return new THREE.Vector2(col / ATLAS_COLS, row / ATLAS_ROWS);
}
