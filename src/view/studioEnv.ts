import * as THREE from 'three';

/**
 * 摄影棚环境贴图（自研）
 *
 * 一件金属或塑料看起来"有质感"，九成靠环境反射：面上得有一条亮带、边上有高光，
 * 暗部还得有冷调的轮廓光。默认的 RoomEnvironment 是四面均匀的白房间，反射出来一片
 * 平，东西全像糊了层塑料膜。
 *
 * 这里自己搭一个黑屋子 + 三块灯板：
 *  - 主光：右上前方的大柔光箱（冷白，最亮）
 *  - 补光：左后方的暖板（暖白，稍暗）
 *  - 轮廓：后方一条细长冷蓝灯管（让边缘有一条亮边）
 * 用 PMREM 烘成环境贴图，物体会自动"吃到"这些反射。
 */
export function buildStudioEnv(renderer: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene();

  // 黑屋子：底色偏蓝灰，避免纯黑把暗部吃得死黑
  const room = new THREE.Mesh(
    new THREE.BoxGeometry(40, 40, 40),
    new THREE.MeshBasicMaterial({ color: 0x121821, side: THREE.BackSide }),
  );
  scene.add(room);

  // 灯板：MeshBasic 不吃光，颜色可以大于 1，PMREM 的浮点目标能保住这份亮度
  const panel = (w: number, h: number, rgb: [number, number, number], pos: [number, number, number], look: [number, number, number]) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(rgb[0], rgb[1], rgb[2]), side: THREE.DoubleSide }),
    );
    m.position.set(pos[0], pos[1], pos[2]);
    m.lookAt(new THREE.Vector3(look[0], look[1], look[2]));
    scene.add(m);
  };

  // 主柔光箱（右上前方）
  panel(9, 12, [2.35, 2.45, 2.7], [9, 7, 7], [0, 0, 0]);
  // 暖补光（左后方，略低）
  panel(8, 9, [1.15, 0.95, 0.78], [-9, 2.5, -6], [0, 0, 0]);
  // 顶部窄条：给顶面压一条干净的高光带
  panel(14, 2.2, [2.6, 2.7, 2.9], [0, 12, 0.5], [0, 0, 0]);
  // 后方冷蓝轮廓灯
  panel(2.2, 9, [0.35, 0.62, 1.2], [0, 4, -12], [0, 0, 0]);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(scene, 0.02).texture;
  pmrem.dispose();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
  return env;
}
