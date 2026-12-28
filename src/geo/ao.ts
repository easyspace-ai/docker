import * as THREE from 'three';

/**
 * 烘焙式环境遮蔽（不是屏幕空间 SSAO）。
 *
 * 为什么不用 SSAO：SSAO 靠一张抖动的采样噪声图逐像素估遮蔽，画面一转，噪声图案跟着画面一起动，
 * 缝里会"沙沙"地闪——这正是用户前两轮反复反馈的问题。这里改成两种完全确定的做法：
 * 1) 逐顶点烘焙：把"靠近底面/靠近包角"的顶点压暗，颜色烘进顶点色，任何视角都稳定；
 * 2) 缝隙遮光板：在电芯阵列底下垫一张深色板，电芯之间的缝从上方看下去就是暗的（真实阴影感）。
 */
export function bakeFloorAO(geo: THREE.BufferGeometry, ramp = 30, strength = 0.55): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const count = pos.count;
  const col = new Float32Array(count * 3);
  const smooth = (x: number): number => {
    const t = Math.max(0, Math.min(1, x));
    return t * t * (3 - 2 * t);
  };
  for (let i = 0; i < count; i += 1) {
    const y = pos.getY(i);
    // 越贴近底面越暗：地面来回反射的光进不去，这是真实箱体里最明显的一层遮蔽
    const k = 1 - strength * (1 - smooth(y / ramp));
    col[i * 3] = k;
    col[i * 3 + 1] = k;
    col[i * 3 + 2] = k;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** 电芯阵列底下的缝隙遮光板：一张径向渐隐的深色面，让缝看起来是"深进去"的 */
export function gapShadowPlate(w: number, d: number): THREE.Mesh {
  const cv = document.createElement('canvas');
  cv.width = 64;
  cv.height = 64;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 46);
  g.addColorStop(0, 'rgba(4,7,11,1)');
  g.addColorStop(0.72, 'rgba(4,7,11,0.95)');
  g.addColorStop(1, 'rgba(4,7,11,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    opacity: 0.92,
    toneMapped: false,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = -1;
  m.userData.partName = '缝隙遮蔽';
  return m;
}
