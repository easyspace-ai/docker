import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';

/**
 * 画面后处理链（GTAO 实时遮蔽 + 轻微泛光 + 抗锯齿 + 色调映射）
 *
 * 为什么需要这条链：
 *  - 之前的"缝隙变暗"是烘的（gapShadowPlate + 顶点色），只能处理"电芯压在底板上"这一种
 *    情况；铜排压在端子上、保护板压在支架上、箱壁和上盖板的交界，这些"面与面接触"的
 *    暗部烘不出来，看着就是零件飘着、不落地。
 *  - GTAO（ground truth ambient occlusion）是逐像素算的：屏幕上每个像素往半球方向
 *    采样邻居的深度/法线，估出这一点的遮蔽。它不需要烘焙、不用改模型，任何新加的零件
 *    自动就吃到接触阴影。
 *  - 注意它和"屏幕空间闪烁"不是一回事：GTAO 的采样核是固定噪声图（magic square），
 *    相机静止时结果逐帧完全一致；转动时噪声跟着几何走，不会像早期抖动式 SSAO 那样
 *    "沙沙"地闪。本项目前两轮被投诉的就是抖动式 SSAO，这里已确认不用那种。
 *
 * 单位说明：本项目 1 单位 = 1mm，所以 GTAO 的 radius/thickness 都要按毫米给
 * （three 的默认值 0.25 是"0.25 米"，直接搬过来会得到一张没有遮蔽的图）。
 */

export interface PostChain {
  /** 渲染主场景（含后处理）。叠层（标注、尺寸线）需要在它之后单独渲染 */
  render: () => void;
  setSize: (w: number, h: number) => void;
  /** 远景/低配时关掉遮蔽，只保留抗锯齿与色调映射 */
  setAO: (on: boolean) => void;
  /** 整条后处理链的开关（关掉＝回到"直接渲染到画布"的老路径） */
  setEnabled: (on: boolean) => void;
  isEnabled: () => boolean;
  sizes: () => Record<string, unknown>;
  /** 现场调参（调 GTAO 的半径/厚度/强度），只在调试时用 */
  tuneAO: (p: { radius?: number; thickness?: number; scale?: number; distanceExponent?: number; strength?: number }) => void;
  /** 调试：'ao' 只看遮蔽图，'off' 关遮蔽，'default' 正常合成 */
  debug: (kind: 'ao' | 'denoise' | 'depth' | 'normal' | 'off' | 'default') => void;
  dispose: () => void;
}

export interface PostOptions {
  /** 遮蔽半径（mm）：越大越"整体压暗"，越小越"只咬缝隙" */
  radius?: number;
  /** 遮蔽厚度（mm）：挡住邻域的厚度，太大会在薄壁上糊成一片 */
  thickness?: number;
  /** 遮蔽强度 0..1 */
  strength?: number;
  /** 泛光强度，0 = 关 */
  bloom?: number;
  /** MSAA 采样数，0 = 关 */
  samples?: number;
  /** 初始是否启用整条链 */
  enabled?: boolean;
  /** 是否加 SMAA */
  smaa?: boolean;
}

/** 遮蔽/泛光都在半分辨率上算：这两个效果本身是低频的（大块压暗、柔光晕），
 *  半分辨率再双唇插值放大，肉眼看不出差别，但像素量只有 1/4，帧率能翻一倍多。 */
const AO_SCALE = 0.5;
const BLOOM_SCALE = 0.5;

export function createPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  opts: PostOptions = {},
): PostChain {
  const pr = renderer.getPixelRatio();
  // 半浮点目标 + 4×MSAA：先把锯齿压住，GTAO/泛光都在这个 HDR 缓冲上做
  const target = new THREE.WebGLRenderTarget(Math.max(1, width * pr), Math.max(1, height * pr), {
    type: THREE.HalfFloatType,
    samples: opts.samples ?? 4,
  });
  const composer = new EffectComposer(renderer, target);
  composer.setSize(width, height);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const aoW = Math.max(1, Math.round(width * pr * AO_SCALE));
  const aoH = Math.max(1, Math.round(height * pr * AO_SCALE));
  const gtao = new GTAOPass(scene, camera, aoW, aoH);

  // GTAOPass 的"法线/深度缓冲"那一趟默认只跳过点与线，Sprite（标注牌）、箭头、拖拽手柄
  // 这些辅助件会被当成实体写进遮蔽缓冲，结果在遮蔽图上留一块硬邦邦的黑（画面上表现为
  // 标注牌旁边多出一块黑色平行四边形）。这里给辅助件打了个标记，让它们不进遮蔽缓冲——
  // 遮蔽只要算"真实的零件"，辅助件本来也不该产生接触阴影。
  const gtaoAny = gtao as unknown as { overrideVisibility: () => void; _visibilityCache: Map<THREE.Object3D, boolean> };
  const origOverride = gtaoAny.overrideVisibility.bind(gtao);
  gtaoAny.overrideVisibility = (): void => {
    origOverride();
    scene.traverse((o) => {
      if ((o.userData as { noAO?: boolean }).noAO) {
        gtaoAny._visibilityCache.set(o, o.visible);
        o.visible = false;
      }
    });
  };
  gtao.output = GTAOPass.OUTPUT.Default;
  gtao.blendIntensity = opts.strength ?? 0.85;
  gtao.updateGtaoMaterial({
    radius: opts.radius ?? 26,
    distanceExponent: 1.6,
    thickness: opts.thickness ?? 14,
    scale: 1.15,
    samples: 8,
  });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
  // 远景（整箱缩在屏幕中间）时半径按像素折算太小，遮蔽会消失；靠 scale 补一点
  composer.addPass(gtao);

  const bloomStrength = opts.bloom ?? 0.22;
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(Math.max(1, Math.round(width * BLOOM_SCALE)), Math.max(1, Math.round(height * BLOOM_SCALE))),
    bloomStrength, 0.55, 0.92,
  );
  bloom.enabled = bloomStrength > 0.001;
  composer.addPass(bloom);

  const smaa = new SMAAPass(width * pr, height * pr);
  smaa.enabled = opts.smaa !== false;
  composer.addPass(smaa);

  const output = new OutputPass();
  composer.addPass(output);

  let bypass = opts.enabled === false;

  return {
    render: () => {
      if (bypass) {
        renderer.setRenderTarget(null);
        renderer.clear();
        renderer.render(scene, camera);
        return;
      }
      composer.render();
    },
    setEnabled: (on: boolean) => {
      bypass = !on;
    },
    isEnabled: () => !bypass,
    setSize: (w: number, h: number) => {
      const pw = Math.max(1, Math.round(w * pr));
      const ph = Math.max(1, Math.round(h * pr));
      composer.setSize(w, h);
      gtao.setSize(Math.max(1, Math.round(pw * AO_SCALE)), Math.max(1, Math.round(ph * AO_SCALE)));
      bloom.setSize(Math.max(1, Math.round(pw * BLOOM_SCALE)), Math.max(1, Math.round(ph * BLOOM_SCALE)));
      smaa.setSize(pw, ph);
    },
    setAO: (on: boolean) => {
      gtao.enabled = on;
    },
    sizes: () => {
      const v = new THREE.Vector2();
      renderer.getSize(v);
      return { pr: renderer.getPixelRatio(), canvas: v.toArray(), gtao: [gtao.width, gtao.height], composer: [composer.renderTarget1.width, composer.renderTarget1.height] };
    },
    tuneAO: (p) => {
      gtao.updateGtaoMaterial({
        radius: p.radius,
        thickness: p.thickness,
        scale: p.scale,
        distanceExponent: p.distanceExponent,
      });
      if (p.strength !== undefined) gtao.blendIntensity = p.strength;
    },
    debug: (kind) => {
      if (kind === 'off') { gtao.enabled = false; return; }
      gtao.enabled = true;
      if (kind === 'ao') gtao.output = GTAOPass.OUTPUT.AO;
      else if (kind === 'denoise') gtao.output = GTAOPass.OUTPUT.Denoise;
      else if (kind === 'depth') gtao.output = GTAOPass.OUTPUT.Depth;
      else if (kind === 'normal') gtao.output = GTAOPass.OUTPUT.Normal;
      else gtao.output = GTAOPass.OUTPUT.Default;
    },
    dispose: () => {
      composer.dispose();
      gtao.dispose();
      bloom.dispose();
      smaa.dispose();
      output.dispose();
      target.dispose();
    },
  };
}
