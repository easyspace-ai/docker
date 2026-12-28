import * as THREE from 'three';
import { alignScale, rotatedSize } from '../domain/refAlign';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildStudioEnv } from './studioEnv';
import { createPost, type PostChain } from './post';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Doc, Pack, PanelKey, PoleRef, Vec3 } from '../doc/types';
import type { Derived, PackDerived } from '../doc/derive';
import { cellBodyMaterials } from '../geo/cellWrap';
import { cellAssetFor, ensureCellAsset } from '../geo/cellAsset';
import { capMaterials } from '../geo/materials';
import { bakeFloorAO, gapShadowPlate } from '../geo/ao';
import { createMaterials, C, type Mats } from '../geo/materials';
import { buildCellGeometry, cellSig, createNumberMesh, tileOf, type CellGeo, type NumberMesh } from '../geo/cellMesh';
import { barGeometry, cellBoxEdges } from '../geo/bar';
import { buildShell, panelPlate, panelDefs } from '../geo/shell';
import { bays } from '../domain/enclosure';
import { cutHalf, cutLoop } from '../domain/cutshape';
import { checkHoles } from '../domain/holeCheck';
import { snapPanelUV, snapLabel } from '../domain/snap';
import { mergeAll, plateWithHoles } from '../geo/box';
import { PART_SPECS } from '../domain/parts';
import { buildPartLook } from './partLook';
import { cellFootprint, numberLift, numberShiftZ, pitch, termHalf } from '../domain/layout';

export type GizmoDir = 'x+' | 'x-' | 'z+' | 'z-' | 'y+';

export interface ViewportHooks {
  onSelect: (ids: string[]) => void;
  onMove: (ids: string[], delta: [number, number, number]) => void;
  onArray: (dir: GizmoDir, n: number) => void;
  /** 拖角点拉伸阵列：直接给目标行列 */
  onArrayGrid: (cols: number, rows: number) => void;
  /** 拖保护板：commit 时给最终贴面与贴面内偏移 */
  onBmsDrag: (phase: 'begin' | 'preview' | 'commit', patch?: { panel?: PanelKey; uv?: [number, number] }) => void;
  onHint: (s: string) => void;
  onPickPole: (ref: PoleRef) => void;
  /** 测量尺：两点之间的距离（mm） */
  onMeasure?: (mm: number) => void;
  onDeleteBar: (barId: string) => void;
  /** 拖箱壁：begin 存快照 / preview 实时改 / commit 收尾 */
  onWallDrag: (phase: 'begin' | 'preview' | 'commit', patch?: { w?: number; h?: number; d?: number }) => void;
  /** 板面内拖动开孔 / 元器件：commit 给最终 uv（相对面板中心，mm） */
  onPanelDrag?: (
    phase: 'begin' | 'pending' | 'commit' | 'cancel',
    patch?: { kind: 'cut' | 'part'; id: string; uv: [number, number]; snap?: string },
  ) => void;
}

type Mode = 'idle' | 'orbit' | 'move' | 'array' | 'box' | 'wall' | 'corner' | 'bms' | 'panel';

interface CellSet {
  typeId: string;
  sig: string;
  geo: CellGeo;
  body: THREE.InstancedMesh;
  cap: THREE.InstancedMesh;
  poles: THREE.InstancedMesh;
  nums: NumberMesh;
  hitP: THREE.InstancedMesh;
  hitN: THREE.InstancedMesh;
  capacity: number;
  used: number;
  entries: { cellId: string; packId: string; origin: Vec3; no: number; rot: number; flipped: boolean; pos: Vec3 }[];
  numberSize: number;
}

const CELL_EXTRA = 260;

const clamp = (v: number, lo: number, hi: number): number => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));

export class Viewport {
  readonly scene = new THREE.Scene();

  private renderer: THREE.WebGLRenderer;
  /** 后处理链（GTAO 实时遮蔽 + 泛光 + SMAA + 输出） */
  private post: PostChain | null = null;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private mats: Mats;
  private shellSolid = false;
  private shellOpacity = -1;
  private container: HTMLElement;
  private hooks: ViewportHooks;

  private shellGroup = new THREE.Group();
  private wallHandles = new THREE.Group();
  private dimGroup = new THREE.Group();
  private showDims = true;
  /** 近景（相机贴着部件看）时自动收起内腔标注，避免标签压在仪表盘上 */
  private dimNearHidden = false;
  private wallAxis: 0 | 1 | 2 = 0;
  private showWalls = false;
  private ro = false;
  private wallSign = 1;
  private wallStartSize = 0;
  private wallStartMouse = { x: 0, y: 0 };
  private wallPx = new THREE.Vector2(1, 0);
  private packRoot = new THREE.Group();
  private selGroup = new THREE.Group();
  private overlay = new THREE.Scene();
  private refGroup = new THREE.Group();
  private refBase = new THREE.Group();
  /** 参考件对位状态（显示模式 / Y 轴旋转 / 等比缩放 / 原始尺寸） */
  private refViz = { mode: 'shade' as 'shade' | 'wire' | 'hidden', rot: 0, scale: 1, pos: [0, 0, 0] as [number, number, number] };
  private refSize: [number, number, number] | null = null;
  private refMatShade: THREE.Material | null = null;
  /** 线框模式做成"X 光"：穿透显示，用来核对内部排布是否对得上参考件 */
  private refMatWire = new THREE.MeshBasicMaterial({
    color: 0x6fb0ff,
    wireframe: true,
    transparent: true,
    opacity: 0.11,
    depthTest: false,
    depthWrite: false,
  });
  private gizmo = new THREE.Group();
  private wireMark = new THREE.Group();
  private sets = new Map<string, CellSet>();
  private packGroups = new Map<string, THREE.Group>();
  private barMeshes: THREE.Mesh[] = [];
  private bmsMeshes: THREE.Mesh[] = [];
  private issueGroup = new THREE.Group();
  private issueIds = new Set<string>();
  private partsGroup = new THREE.Group();

  private cubeScene = new THREE.Scene();
  private cubeCam = new THREE.OrthographicCamera(-1.7, 1.7, 1.7, -1.7, 0.1, 20);
  private cube!: THREE.Mesh;

  private doc: Doc | null = null;
  private der: Derived | null = null;
  private selection = new Set<string>();

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private dragPlane = new THREE.Plane();
  private mode: Mode = 'idle';
  private dragStart = new THREE.Vector3();
  private dragIds: string[] = [];
  private dragBase = new Map<string, [number, number, number]>();
  private arraySteps = 0;
  private arrayDir: GizmoDir = 'x+';
  private cornerHandles = new THREE.Group();
  private cornerBox = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0xf5c04a, transparent: true, opacity: 0.95, depthTest: false }),
  );
  private cornerGrid: { cols: number; rows: number } | null = null;
  private bmsDrag: { packId: string; panel: PanelKey; uv: [number, number] } | null = null;
  private bmsHandles = new THREE.Group();
  /** 开孔 / 元器件的板面拖动手柄 */
  private cutHandles = new THREE.Group();
  /** 开孔定位框是否显示（「显示」页可关；关掉不影响真实孔） */
  private showCutFrames = true;
  /** 编辑辅助总开关（箭头 / 手柄 / 孔框 / 走线标记） */
  private showAids = true;
  private panelDrag: {
    kind: 'cut' | 'part';
    id: string;
    def: THREE.Matrix4;
    inv: THREE.Matrix4;
    w: number;
    h: number;
    half: [number, number];
    zLocal: number;
    uv: [number, number];
    uv0: [number, number];
    pos0: THREE.Vector3;
    obj: THREE.Object3D;
    grab: [number, number];
  } | null = null;
  /** 松手后进入「待确认」：位置先在屏幕上停住，等用户点「确定」或按 Enter 才落库 */
  private panelPending = false;
  /** 吸附辅助线（拖动中命中中线 / 贴边时亮起） */
  private guideGroup = new THREE.Group();
  /** 落地软阴影：把模型「压」在地面上，不然深色背景里像是飘着 */
  private groundShadow!: THREE.Mesh;
  /** 按下时先挂起：真正拖动超过 4px 才开始拖，避免「点一下就把元器件挪走」 */
  private pendingPanel: { kind: 'cut' | 'part'; id: string; key: PanelKey; cx: number; cy: number } | null = null;
  private arrayStepPx = 1;
  private arrayDownY = 0;
  private downPos = { x: 0, y: 0 };
  private moved = false;

  private clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 10000);
  private raf = 0;
  private tween: { from: THREE.Vector3; to: THREE.Vector3; t: number } | null = null;
  private explode = 0;
  private asm: { t: number } | null = null;
  private disposed = false;

  private axisCv: HTMLCanvasElement;
  private axisCtx: CanvasRenderingContext2D;
  private floatEl: HTMLDivElement;
  private boxEl!: HTMLDivElement;
  private boxFrom = { x: 0, y: 0 };

  wireMode = false;
  measureMode = false;
  private measureFrom: THREE.Vector3 | null = null;
  private measureGroup = new THREE.Group();
  private measureFirst: THREE.Mesh | null = null;
  wireFrom: PoleRef | null = null;

  constructor(container: HTMLElement, hooks: ViewportHooks) {
    this.container = container;
    this.hooks = hooks;
    this.mats = createMaterials();
    this.mats.clip.push(this.clipPlane);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.88;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.localClippingEnabled = true;
    this.renderer.autoClear = false;
    this.renderer.setClearColor(C.bg, 1);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.axisCv = document.createElement('canvas');
    this.axisCv.width = 132;
    this.axisCv.height = 132;
    this.axisCv.className = 'axis-ind';
    container.appendChild(this.axisCv);
    this.axisCtx = this.axisCv.getContext('2d')!;

    this.floatEl = document.createElement('div');
    this.floatEl.className = 'float-tag';
    container.appendChild(this.floatEl);

    this.boxEl = document.createElement('div');
    this.boxEl.className = 'box-sel';
    this.boxEl.style.display = 'none';
    container.appendChild(this.boxEl);

    this.scene.background = new THREE.Color(C.bg);
    this.scene.fog = new THREE.Fog(C.bg, 2600, 6200);

    this.camera = new THREE.PerspectiveCamera(38, container.clientWidth / Math.max(1, container.clientHeight), 2, 20000);
    this.camera.position.set(520, 460, 700);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 80;
    this.controls.maxDistance = 6000;
    // 允许转到箱体下方看底面（0.99π ≈ 178°，接近正下方但不翻面）
    this.controls.minPolarAngle = 0;
    this.controls.maxPolarAngle = Math.PI * 0.99;
    this.controls.target.set(0, 100, 0);

    // 画质链必须在建环境之前就位：背景色 / 点阵配色都要按"是否走后处理"来定
    // 画质档位可以从 URL 调：?ao=0 关掉实时遮蔽（低配机/排查用），?bloom=0 关泛光，
    // ?post=0 整条关掉回到老路径，?smaa=0 关后置抗锯齿，?msaa=4 开 4×MSAA
    const qs = new URLSearchParams(window.location.search);
    this.post = createPost(this.renderer, this.scene, this.camera, this.container.clientWidth, this.container.clientHeight, {
      radius: 30,
      thickness: 16,
      strength: 0.9,
      bloom: qs.get('bloom') === '0' ? 0 : 0.2,
      // MSAA 默认关：4×MSAA 在 2 倍屏上是纯显存/带宽开销（实测掉 10fps），抗锯齿交给更便宜的 SMAA。
      // 想要更硬的边缘就加 ?msaa=4
      samples: qs.get('msaa') === '4' ? 4 : 0,
      smaa: qs.get('smaa') !== '0',
    });
    if (qs.get('ao') === '0') this.post.setAO(false);
    // ?ao=1 强制常开（截图/对比用，跳过下面的低配自动降级）
    if (qs.get('ao') === '1') { this.post.setAO(true); this.perfChecked = true; }
    if (qs.get('post') === '0') this.post.setEnabled(false);
    // 后处理是"先画到线性缓冲、最后统一调色"，背景/雾色会明显压暗，这里补回来
    if (this.post.isEnabled()) this.applyPostGain();

    this.setupEnvironment();
    this.scene.add(this.shellGroup, this.packRoot, this.selGroup, this.partsGroup, this.issueGroup);
    this.overlay.add(this.gizmo, this.wireMark, this.cornerHandles, this.cornerBox, this.bmsHandles, this.cutHandles);
    // 辅助件（标注牌、尺寸线、箭头、拖拽手柄、问题红标）不进遮蔽缓冲，见 post.ts 里的说明
    for (const g of [this.dimGroup, this.guideGroup, this.wallHandles, this.measureGroup, this.issueGroup, this.selGroup]) {
      g.userData.noAO = true;
    }

    this.setupCube();
    this.bindEvents();
    this.loop();
    (window as unknown as { __pf?: Viewport }).__pf = this;
  }

  /** 低配机自保：开机 2 秒内实测帧率顶不住，就先把实时遮蔽关掉（画面略降，交互不卡） */
  private perfFrames = 0;
  private perfStart = 0;
  private perfChecked = false;
  private watchPerf(): void {
    if (this.perfChecked) return;
    const now = performance.now();
    if (this.perfStart === 0) this.perfStart = now;
    this.perfFrames += 1;
    const span = now - this.perfStart;
    if (span < 2000) return;
    this.perfChecked = true;
    const fps = (this.perfFrames / span) * 1000;
    if (fps < 26 && this.post?.isEnabled()) this.post.setAO(false);
  }

  /** 后处理开启时把背景/雾色补亮、曝光校准，细节见调用处注释 */
  private applyPostGain(): void {
    // 按实测反推的"分通道"倍率：ACES 对暗部压缩不是线性的，等倍放大蓝色会偏蓝，
    // 三个通道分别补（4.25 / 3.42 / 3.04）才能把背景色拉回和老路径一致的 (13,19,27)
    const bg = new THREE.Color(C.bg);
    bg.setRGB(bg.r * 4.25, bg.g * 3.42, bg.b * 3.04);
    this.scene.background = bg;
    if (this.scene.fog) this.scene.fog.color.copy(bg);
    this.renderer.toneMappingExposure = 0.82;
  }

  // ───────────────────────── 环境 ─────────────────────────
  private setupEnvironment(): void {
    this.scene.environment = buildStudioEnv(this.renderer);
    // 自研棚灯已经分好主/补/轮廓三块，全强度吃进去才有金属感（RoomEnvironment 时代是 0.55）
    this.scene.environmentIntensity = 0.82;

    this.refGroup.add(this.refBase);
    this.scene.add(this.refGroup);
    this.wallHandles.visible = false;
    this.scene.add(this.wallHandles);
    this.scene.add(this.measureGroup);
    this.scene.add(this.dimGroup);
    this.scene.add(this.guideGroup);

    this.scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x0d1520, 0.18));

    const key = new THREE.DirectionalLight(0xffffff, 1.32);
    key.position.set(620, 1250, 300);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -900;
    key.shadow.camera.right = 900;
    key.shadow.camera.top = 900;
    key.shadow.camera.bottom = -900;
    key.shadow.camera.near = 100;
    key.shadow.camera.far = 3000;
    // 平顶面上方浮着铜排/极柱这种薄件，只用 bias 会在顶面留下一片随视角抖动的暗斑（阴影痤疮）。
    // normalBias 沿法线把采样点顶开 2mm，顶面才干净。
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 2;
    key.shadow.radius = 2;
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0x9fc6ff, 0.28);
    fill.position.set(-600, 420, -700);
    this.scene.add(fill);

    // 底部补光：转到箱体下方看底面时，只有顶光会让钣金底面糊成一片黑
    const under = new THREE.DirectionalLight(0x8fb8ff, 0.5);
    under.position.set(160, -900, 420);
    this.scene.add(under);

    // 背景：点阵（不是线网格）
    // 之前用过逐像素算的圆点 shader，问题是平面在掠射角上被拉得很长，fwidth 跟着暴涨，
    // 点会变成一片拖长的灰斑。改成贴图点阵 + mipmap：远处自动融进背景，近处清晰，零摩尔纹。
    const dotLayer = (spacing: number, radiusMm: number, color: number, opacity: number, order: number): THREE.Mesh => {
      const S = 128;
      const cv = document.createElement('canvas');
      cv.width = S;
      cv.height = S;
      const ctx = cv.getContext('2d')!;
      const rpx = Math.max(1.6, (radiusMm / spacing) * S);
      // 硬边圆点（只留 1px 羽化）：软渐变糊出来的点在缩小时会整体消失，硬边+mipmap 才是清晰点阵
      const g = ctx.createRadialGradient(S / 2, S / 2, Math.max(0.2, rpx - 0.9), S / 2, S / 2, rpx + 0.6);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.72, 'rgba(255,255,255,1)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(S / 2, S / 2, rpx + 0.6, 0, Math.PI * 2);
      ctx.fill();
      const tex = new THREE.CanvasTexture(cv);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      const span = 12000;
      tex.repeat.set(span / spacing, span / spacing);
      tex.anisotropy = 8;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      const dotColor = new THREE.Color(color).multiplyScalar(this.post?.isEnabled() ? 2.6 : 1);
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(span, span),
        new THREE.MeshBasicMaterial({
          color: dotColor,
          map: tex,
          transparent: true,
          opacity,
          depthWrite: false,
          fog: true,
          toneMapped: false,
        }),
      );
      m.rotation.x = -Math.PI / 2;
      m.position.y = -0.35;
      m.renderOrder = order;
      m.userData.partName = '背景点阵';
      this.scene.add(m);
      return m;
    };
    dotLayer(40, 1.5, C.gridThin, 0.72, 0);
    dotLayer(400, 3.2, C.gridBold, 0.62, 1);

    // 落地软阴影：一张径向渐变贴图，压在模型脚下
    const shCv = document.createElement('canvas');
    shCv.width = 256;
    shCv.height = 256;
    const shCtx = shCv.getContext('2d')!;
    const sg = shCtx.createRadialGradient(128, 128, 10, 128, 128, 126);
    sg.addColorStop(0, 'rgba(0,0,0,0.72)');
    sg.addColorStop(0.42, 'rgba(0,0,0,0.55)');
    sg.addColorStop(0.72, 'rgba(0,0,0,0.20)');
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    shCtx.fillStyle = sg;
    shCtx.fillRect(0, 0, 256, 256);
    const shTex = new THREE.CanvasTexture(shCv);
    this.groundShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false, opacity: 0.85 }),
    );
    this.groundShadow.renderOrder = 1;
    this.groundShadow.position.y = -0.45;
    this.groundShadow.scale.set(1, 1, 1);
    this.scene.add(this.groundShadow);
  }

  private setupCube(): void {
    const labels: [string, number][] = [
      ['前', 0x1b2a41],
      ['后', 0x16233a],
      ['右', 0x1b2a41],
      ['左', 0x16233a],
      ['顶', 0x233650],
      ['底', 0x121c2e],
    ];
    const mats = labels.map(([text, color]) => {
      const cv = document.createElement('canvas');
      cv.width = 128;
      cv.height = 128;
      const ctx = cv.getContext('2d')!;
      ctx.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
      ctx.fillRect(0, 0, 128, 128);
      ctx.strokeStyle = 'rgba(120,170,230,0.55)';
      ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, 122, 122);
      ctx.fillStyle = '#cfe4ff';
      ctx.font = 'bold 62px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 64, 70);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshBasicMaterial({ map: tex });
    });
    const order = [mats[2]!, mats[3]!, mats[4]!, mats[5]!, mats[0]!, mats[1]!];
    this.cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), order);
    this.cubeScene.add(this.cube);
    this.cubeCam.position.set(0, 0, 4);
    this.cubeCam.lookAt(0, 0, 0);
  }

  // ───────────────────────── 数据同步 ─────────────────────────
  /**
   * 只读模式（别人发来的分享方案）：拖壁手柄和排布箭头全部收掉，
   * 让"能不能改"一眼看得出来，而不是拖了没反应。
   */
  setReadOnly(v: boolean): void {
    this.ro = v;
    this.wallHandles.visible = v ? false : this.showWalls;
    this.rebuildSelection();
  }

  /** 显示/隐藏拖箱壁手柄 */
  setWallHandles(v: boolean): void {
    this.showWalls = v;
    this.wallHandles.visible = v && !this.shellSolid;
  }

  /** 显示/隐藏尺寸标注 */
  setDims(v: boolean): void {
    this.showDims = v;
    this.applyDims();
  }

  /** 尺寸标注唯一出口：开关 / 实心外观 / 近景 三个条件任一不满足就不显示 */
  private applyDims(): void {
    this.dimGroup.visible = this.showDims && !this.shellSolid && !this.dimNearHidden;
  }

  /**
   * 相机离观察目标进入 340mm 以内就算「贴近看细节」，此时内腔标注会直接压在
   * 仪表盘 / 元器件上（正交近景尤其明显），先收起来；拉远自动恢复。
   */
  private updateDimFade(): void {
    const near = this.camera.position.distanceTo(this.controls.target) < 340;
    if (near !== this.dimNearHidden) {
      this.dimNearHidden = near;
      this.applyDims();
    }
    this.applyEditAids();
  }

  /**
   * 编辑辅助层（阵列箭头 / 角点 / 走线标记 / 保护板与拖壁手柄）全部 depthTest:false，
   * 一律画在所有东西最上层。贴近看仪表盘这类细节时，它们会直接盖在屏上——
   * 实测就是屏上的黄块和青点。近景一律让开，拉远自动回来；
   * 开孔框（cutHandles）不动，因为贴近看多半就是在调孔位。
   */
  /** 编辑辅助总开关：关掉后画布只剩模型本身（箭头、手柄、孔框全部收起） */
  setShowAids(on: boolean): void {
    this.showAids = on;
    this.overlay.visible = on && !this.shellSolid;
    this.wallHandles.visible = on && this.showWalls && !this.shellSolid && !this.ro;
  }

  /** 开孔框开关：只影响叠加层里的蓝/红定位框 */
  setShowCutFrames(on: boolean): void {
    this.showCutFrames = on;
    this.cutHandles.visible = on;
    if (on) this.rebuildCutHandles();
    else this.clearCutHandles();
  }

  private clearCutHandles(): void {
    for (const child of [...this.cutHandles.children]) {
      child.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
      this.cutHandles.remove(child);
    }
  }

  private applyEditAids(): void {
    const on = !this.dimNearHidden && !this.ro;
    this.gizmo.visible = on;
    this.wireMark.visible = on;
    this.cornerHandles.visible = on;
    this.cornerBox.visible = on;
    this.bmsHandles.visible = on;
    this.wallHandles.visible = on && this.showAids && this.showWalls && !this.shellSolid;
  }

  /**
   * 外壳样式：透视（默认，看得到里面）/ 实体（不透明钣金外观，转到底下能看到真实底面）/ 隐藏。
   * 实体模式必须打开 depthWrite 并把面改成单面，否则半透明外壳不写深度，
   * 内部电芯会穿过壳面画到前面来。
   */
  private applyShellStyle(): void {
    const sh = this.doc?.enclosure.shell;
    if (!sh) return;
    const solid = !!sh.solid;
    if (this.shellSolid === solid && this.shellOpacity === sh.opacity) return;
    this.shellSolid = solid;
    this.shellOpacity = sh.opacity;
    const m = this.mats.shell;
    m.transparent = !solid;
    m.opacity = solid ? 1 : sh.opacity;
    m.depthWrite = solid;
    m.side = solid ? THREE.FrontSide : THREE.DoubleSide;
    m.color.setHex(solid ? 0x93a0ae : C.shell);
    m.metalness = solid ? 0.72 : 0.55;
    m.roughness = solid ? 0.3 : 0.36;
    m.needsUpdate = true;
    // 实体外观下，亮钣金上的深色描边比浅灰描边清楚得多
    this.mats.edge.color.setHex(solid ? 0x26323f : 0x3a4a5e);
    this.mats.edge.opacity = solid ? 0.95 : 0.55;
    // 实体模式是「看外观」：编辑把手（阵列箭头、拖壁手柄、保护板手柄、开孔框、走线标记）
    // 全部收起。它们 depthTest 关着，会浮在钣金外面把外观挡成一团。
    this.overlay.visible = !solid && this.showAids;
    this.selGroup.visible = !solid;
    this.issueGroup.visible = !solid;
    this.guideGroup.visible = !solid;
    this.measureGroup.visible = !solid;
    this.wallHandles.visible = solid ? false : this.showWalls && !this.ro;
    // 内腔尺寸标注在外观模式下会压住钣金，一并收掉
    this.applyDims();
  }

  /** 资产异步加载完成时调用：把已有的实例集重建一遍换成实体几何 */
  refreshCellAssets(): void {
    if (!this.der) return;
    this.rebuildSets(this.der, true);
    this.rebuildInstances();
  }

  setDoc(doc: Doc, der: Derived): void {
    this.doc = doc;
    this.der = der;
    this.applyShellStyle();
    this.rebuildSets(der);
    this.rebuildInstances();
    this.rebuildSite();
    this.rebuildSelection();
    this.rebuildWireMark();
    this.rebuildIssues();
    this.updateClip();
  }

  private disposeSets(): void {
    for (const s of this.sets.values()) {
      s.geo.body.dispose();
      s.geo.cap.dispose();
      s.geo.poles.dispose();
      s.nums.dispose();
      s.hitP.geometry.dispose();
      s.hitN.geometry.dispose();
      this.packRoot.remove(s.body, s.cap, s.poles);
      if (s.nums.mesh) this.packRoot.remove(s.nums.mesh);
      this.packRoot.remove(s.hitP, s.hitN);
    }
    this.sets.clear();
  }

  /** 每种电芯型号一套实例化网格（支持不同包用不同型号） */
  private rebuildSets(der: Derived, force = false): void {
    const need = new Map<string, PackDerived>();
    der.packs.forEach((p) => { if (!need.has(p.type.id)) need.set(p.type.id, p); });
    for (const id of [...this.sets.keys()]) {
      if (!need.has(id)) {
        const s = this.sets.get(id)!;
        s.geo.body.dispose();
        s.geo.cap.dispose();
        s.geo.poles.dispose();
        s.nums.dispose();
        s.hitP.geometry.dispose();
        s.hitN.geometry.dispose();
        this.packRoot.remove(s.body, s.cap, s.poles, s.hitP, s.hitN);
        if (s.nums.mesh) this.packRoot.remove(s.nums.mesh);
        this.sets.delete(id);
      }
    }
    for (const [id, p] of need) {
      const type = p.type;
      const sig = cellSig(type);
      const old = this.sets.get(id);
      if (!force && old && old.typeId === id && old.sig === sig) continue;
      if (old) {
        old.geo.body.dispose();
        old.geo.cap.dispose();
        old.geo.poles.dispose();
        old.nums.dispose();
        this.packRoot.remove(old.body, old.cap, old.poles, old.hitP, old.hitN);
        if (old.nums.mesh) this.packRoot.remove(old.nums.mesh);
      }
      const capacity = Math.max(32, der.packs.filter((x) => x.type.id === id).reduce((s, x) => s + x.pack.cells.length, 0) + CELL_EXTRA);
      const geo = buildCellGeometry(type);
      // 可选：?cell=glb 时用 Blender 建好的实体资产（几何+材质都来自 glb），
      // 拿不到就退回上面的程序化几何，不影响默认行为。
      // ?cell=glb：按型号 id 懒加载 Blender 资产；第一次还没到位时先画程序化几何，
      // 资产到了回调这里强制重建一次，画面无缝换成实体模型。
      const asset = cellAssetFor(type.id) ?? ensureCellAsset(type.id, () => this.refreshCellAssets());
      const body = new THREE.InstancedMesh(
        asset ? asset.body.geometry : geo.body,
        asset ? asset.body.material : cellBodyMaterials(type, this.mats),
        capacity,
      );
      body.castShadow = true;
      body.receiveShadow = true;
      const cap = new THREE.InstancedMesh(
        asset ? asset.cap.geometry : geo.cap,
        asset ? asset.cap.material : capMaterials(type, this.mats),
        capacity,
      );
      cap.castShadow = true;
      cap.receiveShadow = true;
      const poles = new THREE.InstancedMesh(
        asset ? asset.poles.geometry : geo.poles,
        asset ? asset.poles.material : this.mats.pole,
        capacity,
      );
      poles.castShadow = true;
      const nums = createNumberMesh(capacity);
      // 端子拾取体（不可见）
      const half = termHalf(type);
      const box = new THREE.BoxGeometry(Math.max(18, type.t * 0.6), 12, Math.max(18, type.w * 0.4));
      const hitP = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ visible: false }), capacity);
      const hitN = new THREE.InstancedMesh(box.clone(), new THREE.MeshBasicMaterial({ visible: false }), capacity);
      hitP.userData.pole = '+';
      hitN.userData.pole = '-';
      hitP.userData.skipExport = true;
      hitN.userData.skipExport = true;
      for (const m of [body, cap, poles]) m.userData.partName = `电芯-${type.model}`;
      if (nums.mesh) nums.mesh.userData.skipExport = true;
      void half;
      for (const m of [body, cap, poles]) {
        m.frustumCulled = false;
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      }
      for (const m of [hitP, hitN]) {
        m.frustumCulled = false;
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      }
      this.packRoot.add(body, cap, poles, hitP, hitN);
      if (nums.mesh) this.packRoot.add(nums.mesh);
      this.sets.set(id, {
        typeId: id,
        sig,
        geo,
        body,
        cap,
        poles,
        nums,
        hitP,
        hitN,
        capacity,
        used: 0,
        entries: [],
        numberSize: type.form === 'cylinder' ? type.w * 0.62 : Math.min(type.t, type.w) * 0.6,
      });
    }
  }

  /** 包的爆炸/分层抬升量 */
  private packLift(index: number, pack: Pack): number {
    return pack.origin[1] + this.explode * (index * 210);
  }

  private cellMatrix(
    set: CellSet,
    e: { pos: Vec3; origin: Vec3; rot: number; flipped: boolean },
    lift: number,
    extraY = 0,
  ): THREE.Matrix4 {
    const q = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      (((e.rot ?? 0) + (e.flipped ? 180 : 0)) * Math.PI) / 180,
    );
    const px = e.pos[0] + e.origin[0];
    const py = e.pos[1] + lift + extraY;
    const pz = e.pos[2] + e.origin[2];
    void set;
    return new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(1, 1, 1));
  }

  private rebuildInstances(): void {
    const doc = this.doc!;
    const der = this.der!;
    for (const s of this.sets.values()) {
      s.used = 0;
      s.entries = [];
    }
    const numMats = new Map<string, THREE.Matrix4[]>();
    const numOff = new Map<string, THREE.Vector2[]>();

    der.packs.forEach((pd, idx) => {
      if (!pd.pack.visible) return;
      const set = this.sets.get(pd.type.id);
      if (!set) return;
      const lift = this.packLift(idx, pd.pack);
      for (const c of pd.pack.cells) {
        const i = set.used;
        if (i >= set.capacity) break;
        const m = this.cellMatrix(set, { pos: c.pos, origin: pd.pack.origin, rot: c.rot, flipped: c.flipped }, lift * 0 + lift);
        set.body.setMatrixAt(i, m);
        set.cap.setMatrixAt(i, m);
        set.poles.setMatrixAt(i, m);
        // 端子拾取体位置（随电芯旋转/翻转）
        const th = termHalf(pd.type);
        // 一顶一底时两极柱在顶面投影重合，拾取点按型号码宽微微分开，便于点选
        const half = th > 1 ? th : Math.max(4, pd.type.w * 0.16);
        const dir = c.flipped ? -1 : 1;
        const rot = ((c.rot ?? 0) * Math.PI) / 180;
        const dz = half * dir;
        const xOff = -dz * Math.sin(rot);
        const zOff = dz * Math.cos(rot);
        const yPole = c.pos[1] + pd.type.h + 4 + lift;
        const pm = new THREE.Matrix4().compose(
          new THREE.Vector3(c.pos[0] + pd.pack.origin[0] + xOff, yPole, c.pos[2] + pd.pack.origin[2] + zOff),
          new THREE.Quaternion(),
          new THREE.Vector3(1, 1, 1),
        );
        const nm = new THREE.Matrix4().compose(
          new THREE.Vector3(c.pos[0] + pd.pack.origin[0] - xOff, yPole, c.pos[2] + pd.pack.origin[2] - zOff),
          new THREE.Quaternion(),
          new THREE.Vector3(1, 1, 1),
        );
        set.hitP.setMatrixAt(i, pm);
        set.hitN.setMatrixAt(i, nm);
        // 编号
        const arr = numMats.get(pd.type.id) ?? [];
        const off = numOff.get(pd.type.id) ?? [];
        arr.push(
          new THREE.Matrix4().compose(
            new THREE.Vector3(
              // 偏移量要跟着电芯自身的转角一起转，否则 90° 摆放的电芯编号会跑到邻位上去
              c.pos[0] + pd.pack.origin[0] + numberShiftZ(pd.type) * Math.sin(((c.rot ?? 0) * Math.PI) / 180),
              c.pos[1] + pd.type.h + numberLift(pd.type) + (this.doc?.view.numLift ?? 0) + lift,
              c.pos[2] + pd.pack.origin[2] + numberShiftZ(pd.type) * Math.cos(((c.rot ?? 0) * Math.PI) / 180),
            ),
            new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ((c.rot ?? 0) * Math.PI) / 180),
            new THREE.Vector3(
              set.numberSize * (this.doc?.view.numScale ?? 1),
              1,
              set.numberSize * (this.doc?.view.numScale ?? 1),
            ),
          ),
        );
        off.push(tileOf(c.no));
        numMats.set(pd.type.id, arr);
        numOff.set(pd.type.id, off);
        set.entries.push({
          cellId: c.id,
          packId: pd.pack.id,
          origin: pd.pack.origin,
          no: c.no,
          rot: c.rot,
          flipped: c.flipped,
          pos: c.pos,
        });
        set.used += 1;
      }
    });

    for (const s of this.sets.values()) {
      s.body.count = s.used;
      s.cap.count = s.used;
      s.poles.count = s.used;
      s.hitP.count = s.used;
      s.hitN.count = s.used;
      for (const m of [s.body, s.cap, s.poles, s.hitP, s.hitN]) m.instanceMatrix.needsUpdate = true;
      s.nums.update(numOff.get(s.typeId) ?? [], numMats.get(s.typeId) ?? [], doc.view.showNumbers ? 1 : 0);
    }
    this.updateGizmo();
  }

  /** 元器件：贴在箱内面板上，随上盖一起抬升 */
  private rebuildParts(): void {
    const doc = this.doc;
    if (!doc) return;
    const enc = doc.enclosure;
    for (const child of [...this.partsGroup.children]) {
      child.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.geometry) m.geometry.dispose();
      });
      this.partsGroup.remove(child);
    }
    const defs = panelDefs(enc, 0);
    const lift = this.explode * (enc.h * 0.9 + 140);
    const elec = this.der?.elec;
    const lookCtx = {
      volts: elec?.voltage ?? 0,
      ah: elec?.capacityAh ?? 0,
      sp: elec && elec.series > 0 ? `${elec.series}S${elec.parallel}P` : '—',
    };
    for (const p of enc.parts ?? []) {
      const def = defs.find((d) => d.key === p.panel);
      if (!def) continue;
      // 按类型拼实体造型（屏幕/急停/空开/充电座…），比一块彩色方块好认
      const group = buildPartLook(p, lookCtx);
      group.traverse((o) => {
        o.userData.partId = p.id;
      });
      group.userData.partId = p.id;
      group.position.set(p.uv[0], p.uv[1], 0);
      group.applyMatrix4(def.m);
      group.traverse((o) => {
        o.castShadow = false;
      });
      if (p.panel === 'top') group.position.y += lift;
      this.partsGroup.add(group);
    }
  }

  /** Esc / 「取消」：放弃这次板面拖动，位置回到拖动前（不改文档） */
  cancelPanelDrag(): boolean {
    const d = this.panelDrag;
    if (!d || this.mode !== 'panel') return false;
    this.panelDrag = null;
    this.panelPending = false;
    this.mode = 'idle';
    this.controls.enabled = true;
    d.obj.position.copy(d.pos0);
    this.clearGuides();
    this.hideFloat();
    this.hooks.onPanelDrag?.('cancel', { kind: d.kind, id: d.id, uv: d.uv0 });
    this.hooks.onHint('已取消，位置回到原处');
    return true;
  }

  /** Enter / 「确定」：把待确认的位置真正写进文档 */
  confirmPanelDrag(): boolean {
    const d = this.panelDrag;
    if (!d || this.mode !== 'panel' || !this.panelPending) return false;
    this.panelDrag = null;
    this.panelPending = false;
    this.mode = 'idle';
    this.controls.enabled = true;
    this.clearGuides();
    this.hideFloat();
    this.hooks.onPanelDrag?.('commit', { kind: d.kind, id: d.id, uv: d.uv });
    this.hooks.onHint(
      `${d.kind === 'cut' ? '开孔' : '元器件'}已移到 u=${d.uv[0].toFixed(1)} v=${d.uv[1].toFixed(1)} mm`,
    );
    return true;
  }

  /** 当前是否处于「松手待确认」状态 */
  hasPendingPanelDrag(): boolean {
    return this.panelPending;
  }

  /** 吸附辅助线：命中中线/贴边时，穿过物体中心画一条十字线 */
  private paintGuides(d: { def: THREE.Matrix4; w: number; h: number; zLocal: number; uv: [number, number]; half: [number, number] }, hits: string[]): void {
    this.clearGuides();
    if (!hits.length) return;
    const z = d.zLocal || Math.max(1.2, d.zLocal + 1.2);
    const pts: number[] = [];
    if (hits.some((h) => h.startsWith('u'))) pts.push(d.uv[0], -d.h / 2, z, d.uv[0], d.h / 2, z);
    if (hits.some((h) => h.startsWith('v'))) pts.push(-d.w / 2, d.uv[1], z, d.w / 2, d.uv[1], z);
    if (!pts.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const line = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({ color: 0x7fd0ff, transparent: true, opacity: 0.95, depthTest: false }),
    );
    line.renderOrder = 997;
    line.applyMatrix4(d.def);
    this.guideGroup.add(line);
  }

  private clearGuides(): void {
    for (const child of [...this.guideGroup.children]) {
      const l = child as THREE.LineSegments;
      l.geometry?.dispose();
      (l.material as THREE.Material | undefined)?.dispose();
      this.guideGroup.remove(child);
    }
  }

  /** 开孔手柄：壳体上每个手绘开孔一枚（蓝框 + 轻填充 + 中心点），拖它就在板面内移动孔位 */
  private rebuildCutHandles(): void {
    this.clearCutHandles();
    if (!this.showCutFrames) return;
    const doc = this.doc;
    if (!doc) return;
    const enc = doc.enclosure;
    if (!enc.visible || !enc.shell.enabled) return;
    const t = Math.max(0.8, enc.shell.t);
    const defs = panelDefs(enc, t);
    // 有冲突的孔（孔-孔 / 孔-元器件）用红框标出来，拖开就恢复蓝色
    const holeIssues = checkHoles(enc);
    const badCuts = new Set(
      Object.entries(holeIssues.byCut)
        .filter(([, list]) => list.some((i) => i.sev === 'bad'))
        .map(([id]) => id),
    );
    for (const c of enc.cutouts) {
      if (c.partId) continue;
      const def = defs.find((d) => d.key === c.panel);
      if (!def) continue;
      const [hu, hv] = cutHalf(c);
      const g = new THREE.Group();
      const bad = badCuts.has(c.id);
      // 拾取面：比孔略大 6mm，好点中
      const hitGeo = new THREE.PlaneGeometry(Math.max(10, hu * 2 + 6), Math.max(10, hv * 2 + 6));
      const hitMat = new THREE.MeshBasicMaterial({
        color: bad ? 0xff5a52 : 0x6fa8ff, transparent: true, opacity: bad ? 0.16 : 0.1,
        depthWrite: false, side: THREE.DoubleSide, depthTest: false,
      });
      const hit = new THREE.Mesh(hitGeo, hitMat);
      hit.renderOrder = 993;
      hit.userData.cut = { id: c.id, key: c.panel };
      g.add(hit);
      // 蓝色描边：与真实孔边重合，看得见孔在哪
      // 轮廓统一取 cutLoop：矩形 / 圆角矩形 / 圆孔 / 多边形一套画法
      const loop = cutLoop(c);
      const pts = loop.map((q) => new THREE.Vector3(q[0], q[1], 0));
      const outline = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: bad ? 0xff5a52 : 0x5aa6ff, transparent: true, opacity: 0.95, depthTest: false }),
      );
      outline.renderOrder = 995;
      g.add(outline);
      const z = t / 2 + 2;
      g.position.copy(new THREE.Vector3(c.uv[0], c.uv[1], z).applyMatrix4(def.m));
      g.quaternion.setFromRotationMatrix(def.m);
      this.cutHandles.add(g);
    }
  }

  private ndcAt(clientX: number, clientY: number): THREE.Vector2 {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  }

  private pickCutHandle(clientX: number, clientY: number): { id: string; key: PanelKey } | null {
    if (this.cutHandles.children.length === 0) return null;
    // 手柄可能在上一帧之后才重建，拾取前先刷新世界矩阵，避免点到旧位置
    this.overlay.updateMatrixWorld(true);
    this.raycaster.setFromCamera(this.ndcAt(clientX, clientY), this.camera);
    const hits = this.raycaster.intersectObjects(this.cutHandles.children, true);
    for (const h of hits) {
      const ud = (h.object as THREE.Mesh).userData.cut;
      if (ud) return ud as { id: string; key: PanelKey };
    }
    return null;
  }

  private pickPart(clientX: number, clientY: number): string | null {
    if (this.partsGroup.children.length === 0) return null;
    this.partsGroup.updateMatrixWorld(true);
    this.raycaster.setFromCamera(this.ndcAt(clientX, clientY), this.camera);
    const hits = this.raycaster.intersectObjects(this.partsGroup.children, true);
    for (const h of hits) {
      const id = (h.object as THREE.Mesh).userData.partId;
      if (id) return id as string;
    }
    return null;
  }

  /** 开始拖板面内的开孔 / 元器件 */
  private beginPanelDrag(kind: 'cut' | 'part', id: string, key: PanelKey, clientX: number, clientY: number): void {
    const doc = this.doc;
    if (!doc) return;
    const enc = doc.enclosure;
    const t = kind === 'cut' ? Math.max(0.8, enc.shell.t) : 0;
    const def = panelDefs(enc, t).find((d) => d.key === key);
    if (!def) return;
    let uv: [number, number];
    let half: [number, number];
    let zLocal = 0;
    if (kind === 'cut') {
      const c = enc.cutouts.find((x) => x.id === id);
      if (!c) return;
      uv = [c.uv[0], c.uv[1]];
      half = cutHalf(c);
      zLocal = t / 2 + 2;
    } else {
      const p = enc.parts.find((x) => x.id === id);
      if (!p) return;
      uv = [p.uv[0], p.uv[1]];
      half = [p.size[0] / 2, p.size[1] / 2];
    }
    const obj = kind === 'cut'
      ? (this.cutHandles.children.find((g) => g.children.some((o) => (o as THREE.Mesh).userData.cut?.id === id)) as THREE.Object3D | undefined)
      : (this.partsGroup.children.find((o) => (o as THREE.Mesh).userData.partId === id) as THREE.Object3D | undefined);
    if (!obj) return;
    const m = def.m.clone();
    const n = new THREE.Vector3(0, 0, 1).transformDirection(m).normalize();
    const p0 = new THREE.Vector3(0, 0, 0).applyMatrix4(m);
    this.dragPlane.setFromNormalAndCoplanarPoint(n, p0);
    this.raycaster.setFromCamera(this.ndcAt(clientX, clientY), this.camera);
    this.raycaster.ray.intersectPlane(this.dragPlane, this.dragStart);
    const inv = new THREE.Matrix4().copy(m).invert();
    const l0 = this.dragStart.clone().applyMatrix4(inv);
    this.panelDrag = {
      kind, id, def: m, inv,
      w: def.w, h: def.h, half, zLocal, uv, uv0: [uv[0], uv[1]], obj,
      pos0: obj.position.clone(),
      grab: [uv[0] - l0.x, uv[1] - l0.y],
    };
    this.mode = 'panel';
    this.panelPending = false;
    this.controls.enabled = false;
    this.clearGuides();
    this.hooks.onPanelDrag?.('begin');
    this.hooks.onHint(kind === 'cut'
      ? '拖动开孔：靠近中线 / 板边会自动吸附，松手后点「确定」落库（Enter），「取消」复位（Esc）'
      : '拖动元器件：靠近中线 / 板边会自动吸附，松手后点「确定」落库（Enter），「取消」复位（Esc）');
  }

  /** 箱体三向尺寸标注：外扩标注线 + 文字牌 */
  private rebuildDims(): void {
    this.dimGroup.clear();
    const doc = this.doc;
    const der = this.der;
    if (!doc || !der) return;
    const enc = doc.enclosure;
    if (!enc.visible) {
      this.dimGroup.visible = false;
      return;
    }
    const W = enc.w;
    const H = enc.h;
    const D = enc.d;
    const off = Math.max(40, Math.max(W, H, D) * 0.12);
    const yBase = 0;
    const segs: number[] = [];
    const color = 0x7fd0ff;

    const push = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): void => {
      segs.push(ax, ay, az, bx, by, bz);
    };
    // 标注线 + 两端小勾
    const tick = Math.max(12, off * 0.22);
    // W（X 向）：沿 -Z 侧、贴底
    const wz = -D / 2 - off;
    push(-W / 2, yBase, wz, W / 2, yBase, wz);
    push(-W / 2, yBase - tick, wz, -W / 2, yBase + tick, wz);
    push(W / 2, yBase - tick, wz, W / 2, yBase + tick, wz);
    // D（Z 向）：沿 +X 侧、贴底
    const dx = W / 2 + off;
    push(dx, yBase, -D / 2, dx, yBase, D / 2);
    push(dx, yBase - tick, -D / 2, dx, yBase + tick, -D / 2);
    push(dx, yBase - tick, D / 2, dx, yBase + tick, D / 2);
    // H（Y 向）：沿 +X/-Z 角落竖直
    const hx = W / 2 + off;
    const hz = -D / 2 - off;
    push(hx, 0, hz, hx, H, hz);
    push(hx - tick, 0, hz, hx + tick, 0, hz);
    push(hx - tick, H, hz, hx + tick, H, hz);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
    const line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 }));
    this.dimGroup.add(line);

    const label = (text: string, pos: THREE.Vector3): void => {
      const cv = document.createElement('canvas');
      const pad = 14;
      const fs = 44;
      const ctx0 = cv.getContext('2d')!;
      ctx0.font = `bold ${fs}px system-ui, sans-serif`;
      const tw = Math.ceil(ctx0.measureText(text).width);
      cv.width = tw + pad * 2;
      cv.height = fs + pad * 1.4;
      const ctx = cv.getContext('2d')!;
      ctx.font = `bold ${fs}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // 金色圆角牌（对标视频里的尺寸标注）
      const rrad = 12;
      ctx.beginPath();
      ctx.moveTo(rrad, 0);
      ctx.lineTo(cv.width - rrad, 0);
      ctx.quadraticCurveTo(cv.width, 0, cv.width, rrad);
      ctx.lineTo(cv.width, cv.height - rrad);
      ctx.quadraticCurveTo(cv.width, cv.height, cv.width - rrad, cv.height);
      ctx.lineTo(rrad, cv.height);
      ctx.quadraticCurveTo(0, cv.height, 0, cv.height - rrad);
      ctx.lineTo(0, rrad);
      ctx.quadraticCurveTo(0, 0, rrad, 0);
      ctx.closePath();
      ctx.fillStyle = 'rgba(28, 24, 12, 0.92)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(232, 190, 96, 0.75)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#ffd88a';
      ctx.fillText(text, cv.width / 2, cv.height / 2 + 2);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
      const scale = off * 0.5;
      sp.scale.set((cv.width / cv.height) * scale, scale, 1);
      sp.position.copy(pos);
      sp.renderOrder = 998;
      this.dimGroup.add(sp);
    };
    const round = (v: number): string => `${Math.round(v * 10) / 10}`;
    label(`内宽 W ${round(W)}`, new THREE.Vector3(0, yBase, wz - off * 0.35));
    label(`内深 D ${round(D)}`, new THREE.Vector3(dx + off * 0.5, yBase, 0));
    label(`内高 H ${round(H)}`, new THREE.Vector3(hx, H / 2, hz));
    this.applyDims();
  }

  private rebuildSite(): void {
    const doc = this.doc!;
    const der = this.der!;
    const enc = doc.enclosure;
    {
      const ow = (enc.w + enc.wall * 2) * 2.0;
      const od = (enc.d + enc.wall * 2) * 2.0;
      this.groundShadow.scale.set(ow, 1, od);
      this.groundShadow.visible = true;
    }
    this.shellGroup.clear();
    this.packRoot.children.forEach(() => undefined);

    // 每个包一个组（铜排/环氧/泡棉/保护板）
    const seen = new Set<string>();
    this.bmsHandles.clear();
    der.packs.forEach((pd, idx) => {
      seen.add(pd.pack.id);
      let g = this.packGroups.get(pd.pack.id);
      if (!g) {
        g = new THREE.Group();
        this.packGroups.set(pd.pack.id, g);
        this.packRoot.add(g);
      }
      g.clear();
      g.userData.packName = pd.pack.name || `电池包${idx + 1}`;
      g.visible = pd.pack.visible;
      g.position.set(pd.pack.origin[0], this.packLift(idx, pd.pack), pd.pack.origin[2]);

      // 铜排：一条一个 mesh，便于单条拾取
      if (doc.view.showBars) {
        for (const b of pd.bars) {
          const geo = barGeometry([b]);
          const mesh = new THREE.Mesh(geo, this.mats.bar);
          mesh.castShadow = true;
          mesh.userData.barId = b.id;
          mesh.userData.partName = '铜排';
          mesh.userData.packId = pd.pack.id;
          this.barMeshes.push(mesh);
          g.add(mesh);
        }
      }

      // 环氧板（包底）
      if (pd.pack.epoxy.enabled) {
        const bb = pd.bbox;
        const w = bb.max[0] - bb.min[0] + 8;
        const d = bb.max[2] - bb.min[2] + 8;
        const geo = new THREE.BoxGeometry(w, pd.pack.epoxy.t, d);
        // 板底面与电芯底面同在 y=0（电芯就落在板上），共面本身没法靠挪位置解决；
        // 靠材质里的 polygonOffset 把板稳定「压」在前面，见 geo/materials.ts
        geo.translate(
          (bb.min[0] + bb.max[0]) / 2 - pd.pack.origin[0],
          pd.pack.epoxy.t / 2,
          (bb.min[2] + bb.max[2]) / 2 - pd.pack.origin[2],
        );
        const m = new THREE.Mesh(geo, this.mats.epoxy);
        m.renderOrder = 2;
        m.userData.partName = '环氧板';
        g.add(m);
      }

      // 泡棉（该包四周）
      if (pd.pack.foam.enabled && pd.pack.cells.length > 0) {
        const bb = pd.bbox;
        const t = pd.pack.foam.t;
        const w = bb.max[0] - bb.min[0] + t * 2;
        const d = bb.max[2] - bb.min[2] + t * 2;
        const h = pd.type.h + 4;
        const cx = (bb.min[0] + bb.max[0]) / 2 - pd.pack.origin[0];
        const cz = (bb.min[2] + bb.max[2]) / 2 - pd.pack.origin[2];
        const box = (bw: number, bh: number, bd: number, x: number, y: number, z: number): THREE.BufferGeometry => {
          const gg = new THREE.BoxGeometry(bw, bh, bd);
          gg.translate(x, y, z);
          return gg;
        };
        const geo = mergeAll([
          box(w, h, t, cx, h / 2, cz + d / 2 - t / 2),
          box(w, h, t, cx, h / 2, cz - d / 2 + t / 2),
          box(t, h, d, cx + w / 2 - t / 2, h / 2, cz),
          box(t, h, d, cx - w / 2 + t / 2, h / 2, cz),
        ]);
        bakeFloorAO(geo, 34, 0.58);
        const fm = new THREE.Mesh(geo, this.mats.foam);
        fm.userData.partName = '泡棉包覆';
        g.add(fm);
        // 电芯缝的暗：在阵列底下垫一张渐隐深色板，缝隙看下去是"深"的
        const plate = gapShadowPlate(bb.max[0] - bb.min[0] + 10, bb.max[2] - bb.min[2] + 10);
        plate.position.set(
          (bb.min[0] + bb.max[0]) / 2 - pd.pack.origin[0],
          bb.min[1] - pd.pack.origin[1] + 0.4,
          (bb.min[2] + bb.max[2]) / 2 - pd.pack.origin[2],
        );
        g.add(plate);
      }

      // 内部线缆：总正/总负 → 保护板
      for (const cb of pd.cables) {
        const curve = new THREE.CatmullRomCurve3(cb.pts.map((q) => new THREE.Vector3(q[0], q[1], q[2])), false, 'catmullrom', 0.35);
        const geo = new THREE.TubeGeometry(curve, 28, Math.max(3, pd.pack.cable.d / 2), 8, false);
        const mesh = new THREE.Mesh(geo, cb.plus ? this.mats.cablePlus : this.mats.cableMinus);
        mesh.castShadow = true;
        mesh.userData.partName = '线缆';
        g.add(mesh);
      }

      // 电压采样线（均衡线）：每颗电芯一根细线，收进包前缘的槽再送保护板
      if (pd.balance.paths.length > 0) {
        const segs: number[] = [];
        for (const w of pd.balance.paths) {
          for (let i = 1; i < w.pts.length; i += 1) {
            const a = w.pts[i - 1]!;
            const b = w.pts[i]!;
            segs.push(a[0], a[1], a[2], b[0], b[1], b[2]);
          }
        }
        if (segs.length > 0) {
          const bgeo = new THREE.BufferGeometry();
          bgeo.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
          const bline = new THREE.LineSegments(
            bgeo,
            new THREE.LineBasicMaterial({ color: 0xf5c451, transparent: true, opacity: 0.92 }),
          );
          bline.renderOrder = 996;
          g.add(bline);
        }
      }

      // 上盖板（可开泄压阀孔）
      const cov = pd.pack.cover;
      if (cov && cov.enabled && pd.pack.cells.length > 0) {
        const bb = pd.bbox;
        const pad = 6;
        const cw = bb.max[0] - bb.min[0] + pad;
        const cd = bb.max[2] - bb.min[2] + pad;
        const ccx = (bb.min[0] + bb.max[0]) / 2 - pd.pack.origin[0];
        const ccz = (bb.min[2] + bb.max[2]) / 2 - pd.pack.origin[2];
        const holes: [number, number][][] = [];
        if (cov.vent.enabled) {
          if (cov.vent.kind === 'circle') {
            const r = Math.max(3, cov.vent.d / 2);
            const loop: [number, number][] = [];
            for (let i = 0; i < 40; i += 1) {
              const a = (i / 40) * Math.PI * 2;
              loop.push([Math.cos(a) * r, Math.sin(a) * r]);
            }
            holes.push(loop);
          } else {
            const hw = Math.max(2, cov.vent.w / 2);
            const hh = Math.max(2, cov.vent.h / 2);
            holes.push([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]);
          }
        }
        const geo = plateWithHoles(cw, cd, holes, cov.t);
        geo.rotateX(-Math.PI / 2);
        geo.translate(ccx, bb.max[1] - pd.pack.origin[1] + cov.t / 2, ccz);
        const cm = new THREE.Mesh(geo, this.mats.cover);
        cm.castShadow = true;
        cm.userData.partName = '上盖板';
        g.add(cm);
      }

      // 层间隔板（该包上方还有包时）
      const dv = pd.pack.divider;
      if (dv && dv.enabled && pd.stacked && pd.pack.cells.length > 0) {
        const bb = pd.bbox;
        const dw = bb.max[0] - bb.min[0] + 10;
        const dd = bb.max[2] - bb.min[2] + 10;
        const dcx = (bb.min[0] + bb.max[0]) / 2 - pd.pack.origin[0];
        const dcz = (bb.min[2] + bb.max[2]) / 2 - pd.pack.origin[2];
        const geo = new THREE.BoxGeometry(dw, dv.t, dd);
        geo.translate(dcx, bb.max[1] - pd.pack.origin[1] + dv.t / 2, dcz);
        const dm = new THREE.Mesh(geo, this.mats.cover);
        dm.userData.partName = '层间隔板';
        g.add(dm);
      }

      // 保护板：自动贴该包最近的仓壁
      const bms = pd.pack.bms;
      if (bms.enabled) {
        // 板面内旋转 90/270 时宽高互换
        const rot = bms.rotate ?? 0;
        const swapped = rot === 90 || rot === 270;
        const sw = swapped ? bms.size[1] : bms.size[0];
        const sh = swapped ? bms.size[0] : bms.size[1];
        const th = bms.thickness;
        const bb = pd.bbox;
        const cx = (bb.min[0] + bb.max[0]) / 2;
        const cz = (bb.min[2] + bb.max[2]) / 2;
        const cy = (bb.min[1] + bb.max[1]) / 2;
        // 自动贴面：离总正 / 总负引出点最近的一面（domain/bmsPlace）
        const panel = bms.auto ? pd.bmsSpot.panel : bms.panel;
        // 贴面内偏移（手拖保护板得到的位移 / 自动就近时的板面居中）
        const [u, v] = bms.auto ? pd.bmsSpot.uv : bms.uv;
        const isFB = panel === 'front' || panel === 'back';
        const isLR = panel === 'left' || panel === 'right';
        const px2 = isFB ? cx + u : isLR ? cx : cx + u;
        const py2 = isFB || isLR ? cy + v : cy;
        const pz2 = isFB ? cz : isLR ? cz + u : cz + v;
        let geo: THREE.BufferGeometry;
        if (isFB) {
          geo = new THREE.BoxGeometry(sw, sh, th);
          geo.translate(px2, py2, (panel === 'front' ? 1 : -1) * (enc.d / 2 - th / 2));
        } else if (isLR) {
          geo = new THREE.BoxGeometry(th, sh, sw);
          geo.translate((panel === 'right' ? 1 : -1) * (enc.w / 2 - th / 2), py2, pz2);
        } else {
          geo = new THREE.BoxGeometry(sw, th, sh);
          geo.translate(px2, panel === 'top' ? enc.h - th / 2 : th / 2, pz2);
        }
        const mesh = new THREE.Mesh(geo, this.mats.bms);
        mesh.castShadow = true;
        mesh.userData.bmsPack = pd.pack.id;
        mesh.userData.partName = '保护板';
        mesh.userData.bmsAuto = bms.auto;
        mesh.position.set(-pd.pack.origin[0], -pd.pack.origin[1], -pd.pack.origin[2]);
        // 浅青描边：深色箱内否则看不出保护板在哪，也就不好拖
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(geo, 25),
          new THREE.LineBasicMaterial({ color: 0x8fd8ff, transparent: true, opacity: 0.9 }),
        );
        edges.position.copy(mesh.position);
        edges.renderOrder = 6;
        g.add(mesh, edges);

        // 板下绝缘垫（云母片）+ 四角支撑柱：都在板靠里那一侧
        const nOut: [number, number, number] = isFB
          ? [0, 0, panel === 'front' ? 1 : -1]
          : isLR
            ? [panel === 'right' ? 1 : -1, 0, 0]
            : [0, panel === 'top' ? 1 : -1, 0];
        const plateC: [number, number, number] = isFB
          ? [px2, py2, (panel === 'front' ? 1 : -1) * (enc.d / 2 - th / 2)]
          : isLR
            ? [(panel === 'right' ? 1 : -1) * (enc.w / 2 - th / 2), py2, pz2]
            : [px2, panel === 'top' ? enc.h - th / 2 : th / 2, pz2];
        const off2 = new THREE.Vector3(pd.pack.origin[0], pd.pack.origin[1], pd.pack.origin[2]);
        const innerC = new THREE.Vector3(
          plateC[0] - nOut[0] * (th / 2),
          plateC[1] - nOut[1] * (th / 2),
          plateC[2] - nOut[2] * (th / 2),
        );

        if (bms.insulator?.enabled) {
          const it = Math.max(0.2, bms.insulator.t);
          const iw = sw + 8;
          const ih = sh + 8;
          let igeo: THREE.BufferGeometry;
          if (isFB) igeo = new THREE.BoxGeometry(iw, ih, it);
          else if (isLR) igeo = new THREE.BoxGeometry(it, ih, iw);
          else igeo = new THREE.BoxGeometry(iw, it, ih);
          const imesh = new THREE.Mesh(igeo, this.mats.mica);
          imesh.castShadow = true;
          imesh.userData.partName = '云母垫';
          imesh.position.set(
            innerC.x - nOut[0] * (it / 2),
            innerC.y - nOut[1] * (it / 2),
            innerC.z - nOut[2] * (it / 2),
          );
          imesh.position.sub(off2);
          g.add(imesh);
        }

        if (bms.standoff?.enabled) {
          const sd = Math.max(2, bms.standoff.d);
          const maxH = Math.max(2, innerC.y - pd.bbox.min[1] - 2);
          const shh = Math.min(Math.max(2, bms.standoff.h), maxH);
          const uu = Math.max(6, sw / 2 - 10);
          const vv = Math.max(6, sh / 2 - 10);
          const corners: [number, number][] = [
            [-uu, -vv],
            [uu, -vv],
            [-uu, vv],
            [uu, vv],
          ];
          const sgeo = new THREE.CylinderGeometry(sd / 2, sd / 2, shh, 12);
          if (Math.abs(nOut[2]) > 0.5) sgeo.rotateX(Math.PI / 2);
          else if (Math.abs(nOut[0]) > 0.5) sgeo.rotateZ(Math.PI / 2);
          for (const [du, dv] of corners) {
            const sm = new THREE.Mesh(sgeo, this.mats.brass);
            sm.castShadow = true;
            sm.userData.partName = '支撑铜柱';
            const base = new THREE.Vector3(innerC.x, innerC.y, innerC.z);
            if (isFB) {
              base.x += du;
              base.y += dv;
            } else if (isLR) {
              base.z += du;
              base.y += dv;
            } else {
              base.x += du;
              base.z += dv;
            }
            sm.position.set(
              base.x - nOut[0] * (shh / 2),
              base.y - nOut[1] * (shh / 2),
              base.z - nOut[2] * (shh / 2),
            );
            sm.position.sub(off2);
            g.add(sm);
          }
        }

        // 可拖手柄：贴在保护板外侧的小青块，depthTest 关掉，始终看得见点得着
        const hs2 = Math.max(16, Math.min(sw, sh) * 0.16);
        const hgeo = new THREE.BoxGeometry(hs2, hs2, hs2);
        const hmesh = new THREE.Mesh(
          hgeo,
          new THREE.MeshBasicMaterial({ color: 0x8fd8ff, transparent: true, opacity: 0.95, depthTest: false }),
        );
        hmesh.renderOrder = 953;
        const off = th / 2 + hs2 / 2 + 2;
        // 手柄放在板的上缘（沿 v 抬 8 成板高），避免和箱壁中心手柄挤在同一点
        const vTop = sh * 0.42;
        if (isFB) {
          hmesh.position.set(px2, py2 + vTop, (panel === 'front' ? 1 : -1) * (enc.d / 2 + off - th));
        } else if (isLR) {
          hmesh.position.set((panel === 'right' ? 1 : -1) * (enc.w / 2 + off - th), py2 + vTop, pz2);
        } else {
          hmesh.position.set(px2, (panel === 'top' ? 1 : -1) * (panel === 'top' ? enc.h + off - th : -off + th), pz2 + vTop);
        }
        hmesh.position.sub(new THREE.Vector3(pd.pack.origin[0], pd.pack.origin[1], pd.pack.origin[2]));
        hmesh.userData.bmsHandle = pd.pack.id;
        this.bmsHandles.add(hmesh);
      }
    });
    for (const [id, g] of this.packGroups) {
      if (!seen.has(id)) {
        this.packRoot.remove(g);
        this.packGroups.delete(id);
      }
    }
    this.barMeshes = [];
    this.bmsMeshes = [];
    this.packRoot.traverse((o) => {
      const ud = (o as THREE.Mesh).userData;
      if (ud?.barId) this.barMeshes.push(o as THREE.Mesh);
      if (ud?.bmsPack) this.bmsMeshes.push(o as THREE.Mesh);
    });

    if (!enc.visible) return;
    this.rebuildParts();
    this.rebuildCutHandles();

    // 约束域：绿色棱线
    const innerGeo = new THREE.BoxGeometry(enc.w, enc.h, enc.d);
    const innerEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(innerGeo),
      new THREE.LineBasicMaterial({ color: C.constraint, transparent: true, opacity: 0.5 }),
    );
    innerEdges.position.set(0, enc.h / 2, 0);
    innerGeo.dispose();
    this.shellGroup.add(innerEdges);

    // 扩展仓的约束棱线
    const bs = bays(enc);
    if (bs.ext && bs.extCenter) {
      const ew = bs.ext.x1 - bs.ext.x0;
      const ed = bs.ext.z1 - bs.ext.z0;
      const eg = new THREE.BoxGeometry(ew, enc.h, ed);
      const ee = new THREE.LineSegments(
        new THREE.EdgesGeometry(eg),
        new THREE.LineBasicMaterial({ color: C.constraint, transparent: true, opacity: 0.5 }),
      );
      eg.dispose();
      ee.position.set(bs.extCenter[0], enc.h / 2, bs.extCenter[1]);
      this.shellGroup.add(ee);
    }

    // 外壳（合箱后抬升）
    const liftY = this.explode * (enc.h * 0.9 + 140);
    if (enc.shell.enabled) {
      const shellGeo = buildShell(enc, this.der?.cutouts ?? enc.cutouts, Math.max(0.8, enc.shell.t));
      const shell = new THREE.Mesh(shellGeo, this.mats.shell);
      shell.castShadow = false;
      shell.renderOrder = 3;
      shell.userData.partName = '箱体外壳';
      shell.position.y = liftY;
      this.shellGroup.add(shell);
      const wire = new THREE.LineSegments(new THREE.EdgesGeometry(shellGeo, 35), this.mats.edge);
      wire.position.y = liftY;
      this.shellGroup.add(wire);
    }

    this.rebuildDims();

    // 拖箱壁手柄：六个面中心的小立方
    this.wallHandles.clear();
    const hs = Math.max(24, Math.min(enc.w, enc.h, enc.d) * 0.09);
    const mkHandle = (axis: 0 | 1 | 2, sign: number, pos: THREE.Vector3): void => {
      const geo = new THREE.BoxGeometry(axis === 0 ? hs * 0.6 : hs, axis === 1 ? hs * 0.6 : hs, axis === 2 ? hs * 0.6 : hs);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x2ff0b5, transparent: true, opacity: 0.95, depthTest: false }));
      mesh.renderOrder = 999;
      mesh.position.copy(pos);
      mesh.userData.wall = { axis, sign };
      this.wallHandles.add(mesh);
    };
    mkHandle(0, 1, new THREE.Vector3(enc.w / 2 + 6, enc.h / 2, 0));
    mkHandle(0, -1, new THREE.Vector3(-enc.w / 2 - 6, enc.h / 2, 0));
    mkHandle(2, 1, new THREE.Vector3(0, enc.h / 2, enc.d / 2 + 6));
    mkHandle(2, -1, new THREE.Vector3(0, enc.h / 2, -enc.d / 2 - 6));
    mkHandle(1, 1, new THREE.Vector3(0, enc.h + 6, 0));
    this.wallHandles.visible = this.showWalls && !this.shellSolid;
  }

  private updateGizmo(): void {
    const der = this.der;
    if (!der) return;
    this.gizmo.clear();
    if (this.ro) {
      this.gizmo.visible = false;
      return;
    }
    const pd = der.active;
    if (!pd || pd.pack.cells.length === 0 || !pd.pack.visible) {
      this.gizmo.visible = false;
      return;
    }
    this.gizmo.visible = true;
    const idx = der.packs.findIndex((p) => p.pack.id === pd.pack.id);
    const lift = this.packLift(idx, pd.pack);
    const bb = pd.bbox;
    const { px, pz } = pitch(pd.type, pd.pack.gap);
    const enc = this.doc?.enclosure;
    if (!enc) return;
    const hw = enc.visible ? enc.w / 2 : 0;
    const hd = enc.visible ? enc.d / 2 : 0;
    const cx = (bb.min[0] + bb.max[0]) / 2;
    const cz = (bb.min[2] + bb.max[2]) / 2;
    // 箭头全部浮到「箱体外廓之上、之外」，避免被半透明箱壁盖住
    const y = Math.max(bb.max[1] + lift, enc.visible ? enc.h : 0) + 14;
    const xR = Math.max(bb.max[0], hw);
    const xL = Math.min(bb.min[0], -hw);
    const zR = Math.max(bb.max[2], hd);
    const zL = Math.min(bb.min[2], -hd);

    // 五向阵列箭头：±X（绿）、±Z（蓝）、+Y（红）。基础模型一律指向 +X，用旋转摆到目标方向。
    const arrow = (dir: GizmoDir, color: number, pos: THREE.Vector3, rot: [number, number, number]): void => {
      const g = new THREE.Group();
      g.position.copy(pos);
      g.rotation.set(rot[0], rot[1], rot[2]);
      g.userData.dir = dir;
      // depthTest 关闭 + 高 renderOrder：箭头永远压在箱壁之上，不会半透明遮挡
      const mat = new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 1 });
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 56, 12).rotateZ(-Math.PI / 2).translate(28, 0, 0), mat);
      const head = new THREE.Mesh(new THREE.ConeGeometry(8.5, 19, 16).rotateZ(-Math.PI / 2).translate(65, 0, 0), mat);
      shaft.renderOrder = 950;
      head.renderOrder = 950;
      g.add(shaft, head);
      this.gizmo.add(g);
    };
    const OUT = 26;
    // 各箭头沿各自正交方向错开，避免压住尺寸标注牌
    arrow('x+', 0x37e08a, new THREE.Vector3(xR + OUT, y, cz + pz * 0.9), [0, 0, 0]);
    arrow('x-', 0x37e08a, new THREE.Vector3(xL - OUT, y, cz - pz * 0.9), [0, Math.PI, 0]);
    arrow('z+', 0x35c8e8, new THREE.Vector3(cx - px * 0.9, y, zR + OUT), [0, -Math.PI / 2, 0]);
    arrow('z-', 0x35c8e8, new THREE.Vector3(cx + px * 0.9, y, zL - OUT), [0, Math.PI / 2, 0]);
    // Y 向放在后右侧角上方，避开顶面铜排与线缆
    arrow('y+', 0xe0574d, new THREE.Vector3(xR + OUT, y + 40, zL - OUT), [0, 0, Math.PI / 2]);

    // 角点手柄：拖着拉伸行列（等比扩阵列）
    this.cornerHandles.clear();
    const hsz = Math.max(14, Math.min(px, pz) * 0.2);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const m = new THREE.Mesh(
          new THREE.BoxGeometry(hsz, hsz * 0.5, hsz),
          new THREE.MeshBasicMaterial({ color: 0xf5c04a, transparent: true, opacity: 0.95, depthTest: false }),
        );
        m.renderOrder = 952;
        m.position.set(sx > 0 ? bb.max[0] : bb.min[0], bb.max[1] + lift + 16, sz > 0 ? bb.max[2] : bb.min[2]);
        m.userData.corner = { sx, sz };
        this.cornerHandles.add(m);
      }
    }
  }

  private rebuildSelection(): void {
    this.selGroup.clear();
    const der = this.der;
    if (!der) return;
    const mat = new THREE.LineBasicMaterial({ color: 0x7fd0ff });
    const cache = new Map<string, { edges: THREE.BufferGeometry; fill: THREE.BufferGeometry }>();
    der.packs.forEach((pd, idx) => {
      if (!pd.pack.visible) return;
      let geo = cache.get(pd.type.id);
      if (!geo) {
        const edges = cellBoxEdges(pd.type.t * 1.02, pd.type.w * 1.02, pd.type.h * 1.01);
        const fill = new THREE.BoxGeometry(pd.type.t * 1.03, pd.type.h * 1.02, pd.type.w * 1.03);
        fill.translate(0, (pd.type.h * 1.02) / 2, 0);
        geo = { edges, fill };
        cache.set(pd.type.id, geo);
      }
      const lift = this.packLift(idx, pd.pack);
      for (const c of pd.pack.cells) {
        if (!this.selection.has(c.id)) continue;
        const rotY = (((c.rot ?? 0) + (c.flipped ? 180 : 0)) * Math.PI) / 180;
        const pos = new THREE.Vector3(c.pos[0] + pd.pack.origin[0], c.pos[1] + lift, c.pos[2] + pd.pack.origin[2]);
        const line = new THREE.LineSegments(geo.edges, mat);
        line.position.copy(pos);
        line.rotation.y = rotY;
        this.selGroup.add(line);
        const box = new THREE.Mesh(geo.fill, this.mats.select);
        box.position.copy(pos);
        box.rotation.y = rotY;
        box.renderOrder = 4;
        this.selGroup.add(box);
      }
    });
  }

  setSelection(ids: string[]): void {
    this.selection = new Set(ids);
    this.rebuildSelection();
  }

  /** 测量尺模式：点两颗电芯 → 报直线距离；再点一次重新开始 */
  setMeasureMode(on: boolean): void {
    this.measureMode = on;
    if (!on) this.clearMeasure();
  }

  private clearMeasure(): void {
    this.measureFrom = null;
    this.measureFirst = null;
    for (const ch of [...this.measureGroup.children]) {
      this.measureGroup.remove(ch);
      const m = ch as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    }
  }

  /** 屏幕点 → 最近那颗电芯的中心（世界坐标） */
  private pickCellCenter(): THREE.Vector3 | null {
    const hit = this.pickCell();
    if (!hit) return null;
    const e = hit.set.entries[hit.index];
    if (!e) return null;
    return new THREE.Vector3(e.pos[0] + e.origin[0], e.pos[1], e.pos[2] + e.origin[2]);
  }

  private drawMeasure(b: THREE.Vector3): void {
    if (!this.measureFrom) return;
    const a = this.measureFrom;
    const len = a.distanceTo(b);
    const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const line = new THREE.Line(
      geo,
      new THREE.LineDashedMaterial({ color: 0x37e08a, dashSize: 6, gapSize: 4, depthTest: false }),
    );
    line.computeLineDistances();
    line.renderOrder = 20;
    const dot = new THREE.SphereGeometry(2.4, 12, 8);
    const mat = new THREE.MeshBasicMaterial({ color: 0x37e08a, depthTest: false });
    const d2 = new THREE.Mesh(dot, mat);
    d2.position.copy(b);
    d2.renderOrder = 20;
    this.measureGroup.add(line, d2);
    this.hooks.onMeasure?.(Math.round(len * 10) / 10);
  }

  setWireMode(on: boolean): void {
    this.wireMode = on;
    if (!on) {
      this.wireFrom = null;
      this.wireMark.clear();
    }
  }

  setWireFrom(ref: PoleRef | null): void {
    this.wireFrom = ref;
    this.rebuildWireMark();
  }

  private rebuildWireMark(): void {
    this.wireMark.clear();
    if (!this.wireFrom || !this.der) return;
    const pd = this.der.packs.find((p) => p.pack.cells.some((c) => c.id === this.wireFrom!.cellId));
    if (!pd) return;
    const idx = this.der.packs.findIndex((p) => p.pack.id === pd.pack.id);
    const lift = this.packLift(idx, pd.pack);
    const c = pd.pack.cells.find((x) => x.id === this.wireFrom!.cellId);
    if (!c) return;
    const th0 = termHalf(pd.type);
    const half = th0 > 1 ? th0 : Math.max(4, pd.type.w * 0.16);
    const dir = c.flipped ? -1 : 1;
    const rot = ((c.rot ?? 0) * Math.PI) / 180;
    const sgn = this.wireFrom.pole === '+' ? 1 : -1;
    const dz = half * dir * sgn;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(14, 2.4, 10, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: this.wireFrom.pole === '+' ? 0xff8a5c : 0x7fb0ff }),
    );
    ring.position.set(
      c.pos[0] + pd.pack.origin[0] - dz * Math.sin(rot),
      c.pos[1] + pd.type.h + 8 + lift,
      c.pos[2] + pd.pack.origin[2] + dz * Math.cos(rot),
    );
    this.wireMark.add(ring);
  }

  updateClip(): void {
    const doc = this.doc;
    const der = this.der;
    if (!doc || !der) return;
    const clip = doc.view.clip;
    if (clip >= 0.999) {
      this.clipPlane.constant = 1e6;
      return;
    }
    const x0 = der.bbox.min[0] - 20;
    const x1 = der.bbox.max[0] + 20;
    this.clipPlane.constant = -(x0 + (x1 - x0) * clip);
  }

  /** 爆炸视图（0 = 合箱，1 = 全拆） */
  setExplode(v: number): void {
    this.explode = Math.max(0, Math.min(1, v));
    if (this.doc && this.der) {
      this.rebuildInstances();
      this.rebuildSite();
      this.rebuildWireMark();
    }
  }

  /** 装配动画：拆开 → 合箱（正弦来回，约 2.4s） */
  playAssembly(): void {
    this.asm = { t: 0 };
  }

  /** 录一段装配动画（webm），返回 Blob；浏览器不支持时返回 null */
  /** 导入参考模型（glb/gltf/stl/obj），落地到原点，便于与设计对比 */
  async loadReference(file: File): Promise<{ name: string; size: [number, number, number] } | null> {
    const lower = file.name.toLowerCase();
    let obj: THREE.Object3D | null = null;
    try {
      if (lower.endsWith('.glb') || lower.endsWith('.gltf')) {
        const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
        const loader = new GLTFLoader();
        const buf = await file.arrayBuffer();
        obj = await new Promise<THREE.Object3D>((resolve, reject) => {
          loader.parse(buf, '', (g) => resolve(g.scene), reject);
        });
      } else if (lower.endsWith('.stl')) {
        const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
        const geo = new STLLoader().parse(await file.arrayBuffer());
        geo.computeVertexNormals();
        obj = new THREE.Mesh(
          geo,
          new THREE.MeshStandardMaterial({ color: 0x8aa0b8, metalness: 0.2, roughness: 0.75, flatShading: true }),
        );
      } else if (lower.endsWith('.step') || lower.endsWith('.stp')) {
        // STEP 走 Web Worker（主线程解析 11MB 级文件会冻结界面十几秒）
        const { parseMeshFile, meshesToObject } = await import('../io/meshIO');
        const parsed = await parseMeshFile(file, (stage) => this.hooks.onHint?.(stage === 'parsing' ? 'OCCT 正在生成三角网格…' : '正在加载 OCCT 内核…'));
        obj = meshesToObject(parsed.meshes);
      } else if (lower.endsWith('.obj')) {
        const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
        obj = new OBJLoader().parse(await file.text());
      } else {
        return null;
      }
    } catch {
      return null;
    }
    if (!obj) return null;
    return this.loadReferenceObject(obj, file.name);
  }

  /** 外部已解析好的模型直接挂成参考件（导入向导用） */
  loadReferenceObject(obj: THREE.Object3D, name: string): { name: string; size: [number, number, number] } {
    // 统一换成半透明灰，便于与设计体对比（保留原有网格细节）
    const ghost = new THREE.MeshStandardMaterial({
      color: 0xa8c4dd,
      metalness: 0.1,
      roughness: 0.85,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const edge = new THREE.LineBasicMaterial({ color: 0x8ad8ff, transparent: true, opacity: 0.9 });
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.material = ghost;
      // 给工件描边：半透明灰面前后叠在箱壁上，光靠面几乎看不出轮廓
      if (m.geometry) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 24), edge));
    });
    this.clearReference();
    const box = new THREE.Box3().setFromObject(obj);
    const size = new THREE.Vector3();
    box.getSize(size);
    const center = new THREE.Vector3();
    box.getCenter(center);
    obj.position.set(-center.x, -box.min.y, -center.z);
    this.refBase.add(obj);
    this.refMatShade = ghost;
    this.refSize = [size.x, size.y, size.z];
    this.refViz = { mode: 'shade', rot: 0, scale: 1, pos: [0, 0, 0] };
    this.refBase.scale.setScalar(1);
    this.refBase.rotation.set(0, 0, 0);
    this.refBase.position.set(0, 0, 0);
    this.refBase.visible = true;
    return { name, size: [Math.round(size.x * 10) / 10, Math.round(size.y * 10) / 10, Math.round(size.z * 10) / 10] };
  }

  /** 参考件对位：显示模式 / 90° 步进旋转 / 等比缩放 */
  setReferenceViz(p: Partial<{ mode: 'shade' | 'wire' | 'hidden'; rot: number; scale: number; pos: [number, number, number] }>): void {
    if (p.mode) this.refViz.mode = p.mode;
    if (p.pos) this.refViz.pos = [p.pos[0], p.pos[1], p.pos[2]];
    if (typeof p.rot === 'number') this.refViz.rot = ((Math.round(p.rot / 90) * 90) % 360 + 360) % 360;
    if (typeof p.scale === 'number') this.refViz.scale = Math.max(0.001, p.scale);
    const mat = this.refViz.mode === 'wire' ? this.refMatWire : this.refMatShade;
    if (mat) {
      this.refBase.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.material = mat;
      });
    }
    this.refBase.rotation.y = (this.refViz.rot * Math.PI) / 180;
    this.refBase.scale.setScalar(this.refViz.scale);
    this.refBase.position.set(this.refViz.pos[0], this.refViz.pos[1], this.refViz.pos[2]);
    this.refBase.visible = this.refViz.mode !== 'hidden';
  }

  /** 参考件当前平移量（mm） */
  getReferencePos(): [number, number, number] {
    return [this.refViz.pos[0], this.refViz.pos[1], this.refViz.pos[2]];
  }

  /** 把参考件整体平移到 (x,y,z)，单位 mm，原点 = 箱体底面中心 */
  setReferencePos(p: [number, number, number]): void {
    this.setReferenceViz({ pos: p });
  }

  /**
   * 参考件的世界坐标三角面（已含旋转 / 缩放 / 平移），供投影开孔用。
   * 用面而不是点：只投顶点会把大平面投成空心轮廓。
   */
  sampleReferenceTriangles(max = 120000): [[number, number, number], [number, number, number], [number, number, number]][] {
    type Tri = [[number, number, number], [number, number, number], [number, number, number]];
    const out: Tri[] = [];
    if (!this.refSize) return out;
    const meshes: THREE.Mesh[] = [];
    let total = 0;
    this.refBase.updateMatrixWorld(true);
    this.refBase.traverse((o) => {
      const m = o as THREE.Mesh;
      const pos = m.isMesh ? (m.geometry?.attributes.position as THREE.BufferAttribute | undefined) : undefined;
      if (m.isMesh && pos) {
        meshes.push(m);
        total += (m.geometry.index ? m.geometry.index.count : pos.count) / 3;
      }
    });
    if (total === 0) return out;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (const m of meshes) {
      const pos = m.geometry.attributes.position as THREE.BufferAttribute;
      const idx = m.geometry.index;
      const count = idx ? idx.count : pos.count;
      // 三角太多时抽稀（轮廓不需要每一片）
      const stride = Math.max(1, Math.ceil(count / 3 / Math.max(1000, max)));
      for (let t = 0; t < Math.floor(count / 3); t += stride) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        a.fromBufferAttribute(pos, i0).applyMatrix4(m.matrixWorld);
        b.fromBufferAttribute(pos, i1).applyMatrix4(m.matrixWorld);
        c.fromBufferAttribute(pos, i2).applyMatrix4(m.matrixWorld);
        out.push([[a.x, a.y, a.z], [b.x, b.y, b.z], [c.x, c.y, c.z]]);
      }
    }
    return out;
  }

  /** 参考件旋转后的当前尺寸（mm），无参考件返回 null */
  getReferenceSize(): [number, number, number] | null {
    if (!this.refSize) return null;
    return rotatedSize(this.refSize, this.refViz.rot, this.refViz.scale);
  }

  /** 按目标外廓尺寸把参考件等比对齐（轴：0=X 宽 1=Y 高 2=Z 深） */
  alignReference(axis: 0 | 1 | 2, target: number): number {
    const cur = this.getReferenceSize();
    if (!cur) return this.refViz.scale;
    this.setReferenceViz({ scale: this.refViz.scale * alignScale(cur, axis, target) });
    return this.refViz.scale;
  }

  /** 把参考件烘成 GLB（世界矩阵烘进几何、位置归零），供 IndexedDB 持久化 */
  async exportReferenceGLB(): Promise<ArrayBuffer | null> {
    const src = this.refBase.children[0];
    if (!src) return null;
    const holder = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x9fb4cc, metalness: 0.1, roughness: 0.85 });
    this.refBase.updateMatrixWorld(true);
    src.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry) {
        holder.add(new THREE.Mesh(m.geometry.clone().applyMatrix4(m.matrixWorld), mat));
      }
    });
    if (holder.children.length === 0) return null;
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    return (await new GLTFExporter().parseAsync(holder, { binary: true })) as ArrayBuffer;
  }

  /** 从 GLB 记录恢复参考件（刷新后自动挂回） */
  async importReferenceGLB(buf: ArrayBuffer, name: string): Promise<{ name: string; size: [number, number, number] } | null> {
    try {
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      const gltf = await new Promise<THREE.Object3D>((resolve, reject) => {
        new GLTFLoader().parse(buf, '', (g) => resolve(g.scene), reject);
      });
      return this.loadReferenceObject(gltf, name);
    } catch {
      return null;
    }
  }

  /** 把电芯包 + 箱体合并成一个几何，导出 STL / GLB 给外部 CAD 用 */
  /**
   * 分件导出：按零件名收集世界坐标几何，供 ZIP 打包成单件 STL。
   * 命名规则：包内件 → `电池包 A-铜排`，电芯 → `电芯-LF280K`，外壳 → `箱体外壳`；
   * 没命名的归到 `其他`（泡棉、包覆件、支架等）。
   */
  collectParts(): { name: string; geom: THREE.BufferGeometry }[] {
    this.packRoot.updateMatrixWorld(true);
    this.shellGroup.updateMatrixWorld(true);
    const buckets = new Map<string, THREE.BufferGeometry[]>();
    const add = (name: string, geo: THREE.BufferGeometry, m: THREE.Matrix4): void => {
      const c = geo.clone().applyMatrix4(m);
      const nn = c.index ? c.toNonIndexed() : c;
      if (!nn.getAttribute('normal')) nn.computeVertexNormals();
      // 只留 position/normal：不同零件的 uv / color 属性不一致，mergeGeometries 会直接失败
      const flat = new THREE.BufferGeometry();
      flat.setAttribute('position', nn.getAttribute('position')!);
      flat.setAttribute('normal', nn.getAttribute('normal')!);
      const arr = buckets.get(name) ?? [];
      arr.push(flat);
      buckets.set(name, arr);
    };
    const walk = (o: THREE.Object3D, prefix: string): void => {
      const ud = (o.userData ?? {}) as { partName?: string; skipExport?: boolean };
      if (ud.skipExport) return;
      const im = o as unknown as {
        isInstancedMesh?: boolean;
        count?: number;
        getMatrixAt?: (i: number, m: THREE.Matrix4) => void;
      };
      if (im.isInstancedMesh && im.count != null && im.getMatrixAt) {
        const local = new THREE.Matrix4();
        for (let i = 0; i < im.count; i += 1) {
          im.getMatrixAt(i, local);
          add(
            `${prefix}${ud.partName ?? '其他'}`,
            (o as unknown as THREE.Mesh).geometry,
            new THREE.Matrix4().multiplyMatrices(o.matrixWorld, local),
          );
        }
      } else if ((o as THREE.Mesh).isMesh) {
        add(`${prefix}${ud.partName ?? '其他'}`, (o as THREE.Mesh).geometry, o.matrixWorld);
      }
      for (const c of o.children) walk(c, prefix);
    };
    const groupIds = new Set<THREE.Object3D>([...this.packGroups.values()]);
    for (const [, g] of this.packGroups) {
      const nm = (g.userData?.packName as string | undefined) ?? '包';
      walk(g, `${nm}-`);
    }
    // packRoot 下只处理不属任何包的东西（电芯实例、参考件），否则包内件会重复一份
    for (const c of this.packRoot.children) {
      if (groupIds.has(c)) continue;
      walk(c, '');
    }
    walk(this.shellGroup, '');
    const out: { name: string; geom: THREE.BufferGeometry }[] = [];
    for (const [name, list] of buckets) {
      const merged = mergeGeometries(list, false);
      if (merged) out.push({ name, geom: merged });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  }

  private flattenForExport(): THREE.BufferGeometry | null {
    const parts: THREE.BufferGeometry[] = [];
    const push = (g: THREE.BufferGeometry, m: THREE.Matrix4): void => {
      const c = g.clone().applyMatrix4(m);
      if (!c.getAttribute('normal')) c.computeVertexNormals();
      parts.push(c.index ? c.toNonIndexed() : c);
    };
    const walk = (o: THREE.Object3D): void => {
      if (!o.visible) return;
      const im = o as unknown as { isInstancedMesh?: boolean; count?: number; getMatrixAt?: (i: number, m: THREE.Matrix4) => void };
      if (im.isInstancedMesh && im.count != null && im.getMatrixAt) {
        const local = new THREE.Matrix4();
        for (let i = 0; i < im.count; i++) {
          im.getMatrixAt(i, local);
          push((o as unknown as THREE.Mesh).geometry, new THREE.Matrix4().multiplyMatrices(o.matrixWorld, local));
        }
      } else if ((o as THREE.Mesh).isMesh) {
        push((o as THREE.Mesh).geometry, o.matrixWorld);
      }
      for (const c of o.children) walk(c);
    };
    this.packRoot.updateMatrixWorld(true);
    this.shellGroup.updateMatrixWorld(true);
    walk(this.packRoot);
    walk(this.shellGroup);
    if (parts.length === 0) return null;
    const cleaned = parts.map((g) => {
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', g.getAttribute('position')!);
      const n = g.getAttribute('normal');
      if (n) out.setAttribute('normal', n);
      return out;
    });
    return mergeGeometries(cleaned, false);
  }

  /**
   * 装配 STEP（面片曲面壳）：每个零件一个 PRODUCT，文件名/零件名带中文。
   * 给客户或钣金厂丢进 SolidWorks / Fusion / FreeCAD 当参考件、量尺寸、做装配。
   */
  async exportStep(title: string): Promise<{ blob: Blob; parts: number; tris: number } | null> {
    const list = this.collectParts();
    if (list.length === 0) return null;
    const { partsToStep } = await import('../io/stepWrite');
    let tris = 0;
    const input = list.map((p) => {
      const pos = p.geom.getAttribute('position');
      const idx = p.geom.getIndex();
      tris += (idx ? idx.count : pos.count) / 3;
      return {
        name: p.name,
        position: pos.array as unknown as Float32Array,
        index: idx ? (idx.array as unknown as Uint32Array) : null,
      };
    });
    const text = partsToStep(input, { title: title || 'PackForge' });
    return { blob: new Blob([text], { type: 'model/step' }), parts: list.length, tris };
  }

  async exportMesh(kind: 'stl' | 'glb'): Promise<Blob | null> {    const geo = this.flattenForExport();
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x9fb4cc, metalness: 0.2, roughness: 0.75 }));
    if (kind === 'stl') {
      const { STLExporter } = await import('three/examples/jsm/exporters/STLExporter.js');
      const data = new STLExporter().parse(mesh, { binary: true }) as unknown as ArrayBuffer;
      return new Blob([data], { type: 'model/stl' });
    }
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    const glb = (await new GLTFExporter().parseAsync(mesh, { binary: true })) as ArrayBuffer;
    return new Blob([glb], { type: 'model/gltf-binary' });
  }

  setReferenceScale(k: number): void {
    this.setReferenceViz({ scale: Math.max(0.001, k) });
  }

  clearReference(): void {
    this.refBase.scale.setScalar(1);
    this.refBase.rotation.set(0, 0, 0);
    this.refSize = null;
    for (const c of [...this.refBase.children]) {
      this.refBase.remove(c);
      c.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
    }
  }

  async recordAssembly(ms = 2800): Promise<Blob | null> {
    const canvas = this.renderer.domElement as HTMLCanvasElement;
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') return null;
    const stream = canvas.captureStream(30);
    // 优先 mp4（剪辑软件更通用），不支持则退回 webm
    const mp4 = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4'].find((m) =>
      MediaRecorder.isTypeSupported(m),
    );
    const mime = mp4 ?? (MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm');
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    const stopped = new Promise<Blob>((resolve) => {
      rec.onstop = () => resolve(new Blob(chunks, { type: mp4 ? 'video/mp4' : 'video/webm' }));
    });
    rec.start();
    this.playAssembly();
    await new Promise((r) => window.setTimeout(r, ms));
    rec.stop();
    const blob = await stopped;
    stream.getTracks().forEach((t) => t.stop());
    return blob;
  }

  /** 录制装配动画并编码为 GIF（约 2.4s、20fps） */
  async recordGif(ms = 2400, fps = 20): Promise<Blob | null> {
    const canvas = this.renderer.domElement as HTMLCanvasElement;
    const frames: ImageData[] = [];
    const w = Math.min(720, canvas.width);
    const h = Math.round((w / canvas.width) * canvas.height);
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d');
    if (!ctx) return null;
    this.playAssembly();
    const step = 1000 / fps;
    const total = Math.round(ms / step);
    for (let i = 0; i < total; i += 1) {
      await new Promise((r) => window.setTimeout(r, step));
      ctx.drawImage(canvas, 0, 0, w, h);
      frames.push(ctx.getImageData(0, 0, w, h));
    }
    const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
    const gif = GIFEncoder();
    frames.forEach((img, i) => {
      const palette = quantize(img.data, 128);
      const index = applyPalette(img.data, palette);
      gif.writeFrame(index, w, h, { palette, delay: step, repeat: i === 0 ? 0 : undefined });
    });
    gif.finish();
    const bytes = gif.bytes();
    return new Blob([bytes as unknown as BlobPart], { type: 'image/gif' });
  }

  capture(): string {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
    if (this.post) {
      this.post.render();
      // composer 的最后一趟把结果写进画布，之后叠层要按"画布已有内容"继续画
      this.renderer.autoClear = false;
    } else {
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
    }
    this.renderer.clearDepth();
    this.renderer.render(this.overlay, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  // ───────────────────────── 交互 ─────────────────────────
  private ndc(ev: PointerEvent): THREE.Vector2 {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  }

  private pickCell(): { set: CellSet; index: number } | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets: THREE.Object3D[] = [];
    for (const s of this.sets.values()) targets.push(s.poles, s.cap, s.body);
    const hits = this.raycaster.intersectObjects(targets, false);
    for (const h of hits) {
      if (h.instanceId === undefined) continue;
      const obj = h.object as THREE.InstancedMesh;
      for (const s of this.sets.values()) {
        if (s.poles === obj || s.cap === obj || s.body === obj) return { set: s, index: h.instanceId };
      }
    }
    return null;
  }

  private pickPole(): PoleRef | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets: THREE.Object3D[] = [];
    for (const s of this.sets.values()) targets.push(s.hitP, s.hitN);
    const hits = this.raycaster.intersectObjects(targets, false);
    for (const h of hits) {
      if (h.instanceId === undefined) continue;
      const obj = h.object as THREE.InstancedMesh;
      const pole = obj.userData.pole as '+' | '-';
      for (const s of this.sets.values()) {
        if (s.hitP === obj || s.hitN === obj) {
          const e = s.entries[h.instanceId];
          if (e) return { cellId: e.cellId, pole };
        }
      }
    }
    return null;
  }

  private pickBar(): string | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.barMeshes, false);
    for (const h of hits) {
      const id = h.object.userData.barId as string | undefined;
      if (id) return id;
    }
    return null;
  }

  /** 屏幕空间判定：命中某个阵列箭头 */
  private pickWallHandle(clientX: number, clientY: number): { axis: 0 | 1 | 2; sign: number } | null {
    if (!this.doc?.enclosure.visible) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.wallHandles.children, false);
    if (hits.length === 0) return null;
    const d = hits[0]!.object.userData.wall as { axis: 0 | 1 | 2; sign: number };
    return d;
  }

  /** 点中保护板：先看外挂拖拽手柄（屏幕 18px），再看板本体 */
  private pickBms(clientX: number, clientY: number): string | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const px = clientX - r.left;
    const py = clientY - r.top;
    if (this.bmsHandles.children.length > 0) {
      let best: { id: string; d: number } | null = null;
      for (const child of this.bmsHandles.children) {
        const id = child.userData.bmsHandle as string | undefined;
        if (!id) continue;
        const p = new THREE.Vector3().setFromMatrixPosition(child.matrixWorld).project(this.camera);
        const sx = (p.x * 0.5 + 0.5) * r.width;
        const sy = (-p.y * 0.5 + 0.5) * r.height;
        const d = Math.hypot(px - sx, py - sy);
        if (d < 18 && (!best || d < best.d)) best = { id, d };
      }
      if (best) return best.id;
    }
    if (this.bmsMeshes.length === 0) return null;
    const ndc = new THREE.Vector2((px / r.width) * 2 - 1, -(py / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.bmsMeshes, false);
    return hits.length > 0 ? ((hits[0]!.object.userData.bmsPack as string) ?? null) : null;
  }

  private pickCorner(clientX: number, clientY: number): { sx: number; sz: number } | null {
    if (!this.gizmo.visible || this.cornerHandles.children.length === 0) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    const px = clientX - r.left;
    const py = clientY - r.top;
    // 屏幕空间判定：手柄只有十几像素，精确 raycast 太难点中
    let best: { sx: number; sz: number; d: number } | null = null;
    for (const child of this.cornerHandles.children) {
      const c = child.userData.corner as { sx: number; sz: number } | undefined;
      if (!c) continue;
      const p = new THREE.Vector3().setFromMatrixPosition(child.matrixWorld).project(this.camera);
      const sx = (p.x * 0.5 + 0.5) * r.width;
      const sy = (-p.y * 0.5 + 0.5) * r.height;
      const d = Math.hypot(px - sx, py - sy);
      if (d < 20 && (!best || d < best.d)) best = { sx: c.sx, sz: c.sz, d };
    }
    return best ? { sx: best.sx, sz: best.sz } : null;
  }

  private pickGizmo(clientX: number, clientY: number): GizmoDir | null {
    if (!this.gizmo.visible) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    const px = clientX - r.left;
    const py = clientY - r.top;
    let best: { dir: GizmoDir; d: number } | null = null;
    for (const child of this.gizmo.children) {
      const dir = child.userData.dir as GizmoDir | undefined;
      if (!dir) continue;
      const base = new THREE.Vector3().setFromMatrixPosition(child.matrixWorld);
      // 所有箭头模型都朝 +X，用世界四元数取真实指向
      const world = new THREE.Vector3(1, 0, 0)
        .applyQuaternion(child.getWorldQuaternion(new THREE.Quaternion()))
        .multiplyScalar(100);
      const pb = base.clone().project(this.camera);
      const pt = base.clone().add(world).project(this.camera);
      const ax = (pb.x * 0.5 + 0.5) * r.width;
      const ay = (-pb.y * 0.5 + 0.5) * r.height;
      const bx = (pt.x * 0.5 + 0.5) * r.width;
      const by = (-pt.y * 0.5 + 0.5) * r.height;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy || 1;
      let t = ((px - ax) * dx + (py - ay) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
      if (d < 26 && (!best || d < best.d)) best = { dir, d };
    }
    return best?.dir ?? null;
  }

  private bindEvents(): void {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMoveEv);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointerleave', () => { this.floatEl.style.opacity = '0'; });
    window.addEventListener('resize', this.resize);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private showFloat(text: string, clientX: number, clientY: number): void {
    const r = this.container.getBoundingClientRect();
    this.floatEl.textContent = text;
    this.floatEl.style.opacity = '1';
    this.floatEl.style.left = `${clientX - r.left + 16}px`;
    this.floatEl.style.top = `${clientY - r.top - 30}px`;
  }

  private hideFloat(): void {
    this.floatEl.style.opacity = '0';
  }

  private onDown = (ev: PointerEvent): void => {
    if (ev.button !== 0) return;
    // 上一次拖动还在「待确认」时又按下了：默认按「确定」收尾，不让用户卡住
    if (this.panelPending) this.confirmPanelDrag();
    this.pointer.copy(this.ndc(ev));
    this.downPos = { x: ev.clientX, y: ev.clientY };
    this.moved = false;
    try { this.renderer.domElement.setPointerCapture(ev.pointerId); } catch { /* noop */ }
    if (!this.doc || !this.der) return;

    const r = this.renderer.domElement.getBoundingClientRect();
    const vx = ev.clientX - r.left;
    const vy = ev.clientY - r.top;
    const size = 104;
    if (vx > r.width - size - 8 && vy < size + 8) {
      this.pickCube(vx - (r.width - size - 8), vy - 8, size);
      return;
    }

    const cutHit = this.pickCutHandle(ev.clientX, ev.clientY);
    if (cutHit) {
      this.pendingPanel = { kind: 'cut', id: cutHit.id, key: cutHit.key, cx: ev.clientX, cy: ev.clientY };
      return;
    }
    const partId = this.pickPart(ev.clientX, ev.clientY);
    if (partId) {
      const part = this.doc.enclosure.parts.find((q) => q.id === partId);
      if (part) {
        this.pendingPanel = { kind: 'part', id: partId, key: part.panel, cx: ev.clientX, cy: ev.clientY };
        return;
      }
    }

    const bmsHit = this.pickBms(ev.clientX, ev.clientY);
    if (bmsHit) {
      const packId = bmsHit;
      const pd = this.der?.packs.find((p) => p.pack.id === packId);
      if (pd) {
        this.mode = 'bms';
        this.controls.enabled = false;
        this.bmsDrag = { packId, panel: pd.pack.bms.panel, uv: [...pd.pack.bms.uv] as [number, number] };
        // 拖动平面：竖直壁用「法向朝相机」的竖直平面，顶/底板用水平面
        const pnl = pd.pack.bms.panel;
        if (pnl === 'top' || pnl === 'bottom' || pnl === 'left' || pnl === 'right') {
          if (pnl === 'top' || pnl === 'bottom') {
            this.dragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, pd.type.h, 0));
          } else {
            const n = new THREE.Vector3(this.camera.position.x, 0, this.camera.position.z);
            if (n.lengthSq() < 1e-6) n.set(1, 0, 0);
            this.dragPlane.setFromNormalAndCoplanarPoint(n.normalize(), new THREE.Vector3());
          }
        } else {
          // 前/后壁：用与 X 轴垂直的平面（法向 X），这样能在壁面内滑动
          this.dragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 0, 1), new THREE.Vector3());
          const n = new THREE.Vector3(0, 0, 1);
          const camSide = this.camera.position.z > 0 ? 1 : -1;
          this.dragPlane.setFromNormalAndCoplanarPoint(n.multiplyScalar(camSide), new THREE.Vector3());
        }
        this.raycaster.setFromCamera(this.pointer, this.camera);
        this.raycaster.ray.intersectPlane(this.dragPlane, this.dragStart);
        this.hooks.onHint('拖动保护板：贴到最近的箱壁（松手生效）');
        this.hooks.onBmsDrag('begin');
        return;
      }
    }

    const wh = this.pickWallHandle(ev.clientX, ev.clientY);
    if (wh) {
      this.mode = 'wall';
      this.wallAxis = wh.axis;
      this.wallSign = wh.sign;
      this.controls.enabled = false;
      this.hooks.onWallDrag('begin');
      const enc = this.doc?.enclosure;
    if (!enc) return;
      this.wallStartSize = wh.axis === 0 ? enc.w : wh.axis === 2 ? enc.d : enc.h;
      this.wallStartMouse = { x: ev.clientX, y: ev.clientY };
      // 该轴「向外」方向在屏幕上的单位向量：用 60mm 的段做投影，长度足够稳定
      const r2 = this.renderer.domElement.getBoundingClientRect();
      const seg = 60 * wh.sign;
      const p0 = new THREE.Vector3(0, 0, 0).project(this.camera);
      const p1 = new THREE.Vector3(
        wh.axis === 0 ? seg : 0,
        wh.axis === 1 ? seg : 0,
        wh.axis === 2 ? seg : 0,
      ).project(this.camera);
      const dxp = ((p1.x - p0.x) * r2.width) / 2;
      const dyp = (-(p1.y - p0.y) * r2.height) / 2;
      const len = Math.hypot(dxp, dyp);
      this.wallPx.set(len < 1e-3 ? 1 : dxp / len, len < 1e-3 ? 0 : dyp / len);
      return;
    }

    const cn = this.pickCorner(ev.clientX, ev.clientY);
    if (cn) {
      this.mode = 'corner';
      this.controls.enabled = false;
      this.cornerGrid = null;
      const pd = this.der?.active;
      if (pd) {
        const topY = pd.bbox.max[1] + this.packLift(this.der!.packs.findIndex((q) => q.pack.id === pd.pack.id), pd.pack) + 16;
        this.dragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, topY, 0));
        this.raycaster.setFromCamera(this.pointer, this.camera);
        this.raycaster.ray.intersectPlane(this.dragPlane, this.dragStart);
      }
      return;
    }

    const gz = this.pickGizmo(ev.clientX, ev.clientY);
    if (gz) {
      this.mode = 'array';
      this.arrayDir = gz;
      this.controls.enabled = false;
      this.arraySteps = 0;
      this.arrayDownY = ev.clientY;
      const g = this.gizmo.children.find((c) => c.userData.dir === gz)!;
      if (gz === 'y+') {
        // 层高的屏幕像素：把「1 层」的世界高度投影到屏幕，拖动与缩放/视角无关
        const stepWorld = (this.der?.active.type.h ?? 100) + (this.der?.active.pack.gap ?? 0);
        const a = g.position.clone().project(this.camera);
        const b = g.position.clone().add(new THREE.Vector3(0, stepWorld, 0)).project(this.camera);
        const hPix = Math.abs(b.y - a.y) * 0.5 * this.renderer.domElement.getBoundingClientRect().height;
        this.arrayStepPx = Math.max(24, hPix || 60);
      }
      if (gz === 'y+') {
        // 竖直拖动：用过箭头位置、法向朝相机的竖直平面求交，交点 Y 即层高
        const n = new THREE.Vector3(
          this.camera.position.x - g.position.x,
          0,
          this.camera.position.z - g.position.z,
        );
        if (n.lengthSq() < 1e-6) n.set(1, 0, 0);
        this.dragPlane.setFromNormalAndCoplanarPoint(n.normalize(), g.position.clone());
      } else {
        this.dragPlane.setFromNormalAndCoplanarPoint(
          new THREE.Vector3(0, 1, 0),
          new THREE.Vector3(0, g.position.y, 0),
        );
      }
      this.raycaster.setFromCamera(this.pointer, this.camera);
      this.raycaster.ray.intersectPlane(this.dragPlane, this.dragStart);
      return;
    }

    // 测量模式：点两颗电芯，报表面直线距离
    if (this.measureMode) {
      const p0 = this.pickCellCenter();
      if (p0) {
        if (!this.measureFrom) {
          this.clearMeasure();
          this.measureFrom = p0;
          const mat = new THREE.MeshBasicMaterial({ color: 0x37e08a, depthTest: false });
          const dot = new THREE.Mesh(new THREE.SphereGeometry(2.4, 12, 8), mat);
          dot.position.copy(p0);
          dot.renderOrder = 20;
          this.measureFirst = dot;
          this.measureGroup.add(dot);
          this.hooks.onHint?.('测量：起点已定，再点一颗电芯看距离');
        } else {
          this.drawMeasure(p0);
          this.measureFrom = null;
        }
      }
      this.mode = 'orbit';
      return;
    }

    // 接线模式：端子 → 端子，点铜排 → 删除
    if (this.wireMode) {
      // 端子优先：铜排压在端子上时仍能点中极柱，点空白/纯铜排区域才删片
      const pole = this.pickPole();
      if (pole) {
        this.hooks.onPickPole(pole);
        this.mode = 'idle';
        return;
      }
      const barId = this.pickBar();
      if (barId) {
        this.hooks.onDeleteBar(barId);
        this.mode = 'idle';
        return;
      }
      this.mode = 'orbit';
      return;
    }

    const hit = this.pickCell();
    if (!hit && ev.shiftKey) {
      // Shift + 空白拖动 = 框选
      this.mode = 'box';
      this.controls.enabled = false;
      this.boxFrom = { x: vx, y: vy };
      this.boxEl.style.display = 'block';
      this.boxEl.style.left = `${vx}px`;
      this.boxEl.style.top = `${vy}px`;
      this.boxEl.style.width = '0px';
      this.boxEl.style.height = '0px';
      return;
    }
    if (hit) {
      const e = hit.set.entries[hit.index];
      if (!e) return;
      let ids: string[];
      if (ev.shiftKey || ev.metaKey || ev.ctrlKey) {
        this.selection.add(e.cellId);
        ids = [...this.selection];
      } else if (this.selection.has(e.cellId)) {
        ids = [...this.selection];
      } else {
        this.selection = new Set([e.cellId]);
        ids = [e.cellId];
      }
      this.hooks.onSelect(ids);
      this.mode = 'move';
      this.controls.enabled = false;
      this.dragIds = ids;
      this.dragBase.clear();
      const pd = this.der.packs.find((p) => p.pack.id === e.packId);
      const topY = (pd?.type.h ?? 100) + 4;
      for (const p of this.der.packs) {
        for (const c of p.pack.cells) {
          if (ids.includes(c.id)) this.dragBase.set(c.id, [c.pos[0], c.pos[1], c.pos[2]]);
        }
      }
      this.dragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, topY, 0));
      this.raycaster.setFromCamera(this.pointer, this.camera);
      this.raycaster.ray.intersectPlane(this.dragPlane, this.dragStart);
      return;
    }
    // 点空白：清掉干涉高亮，同时取消选中
    if (this.issueIds.size > 0) {
      this.showIssues([]);
      this.hooks.onSelect([]);
    }
    this.mode = 'orbit';
  };

  private onMoveEv = (ev: PointerEvent): void => {
    const dxPix = Math.abs(ev.clientX - this.downPos.x) + Math.abs(ev.clientY - this.downPos.y);
    if (dxPix > 3) this.moved = true;
    if (this.pendingPanel && dxPix > 4) {
      const p = this.pendingPanel;
      this.pendingPanel = null;
      this.beginPanelDrag(p.kind, p.id, p.key, p.cx, p.cy);
    }
    if (this.mode === 'idle') {
      // 悬停在开孔 / 元器件上时给「可拖」手型，避免用户不知道能拖
      const hot = this.pickCutHandle(ev.clientX, ev.clientY) || this.pickPart(ev.clientX, ev.clientY);
      this.renderer.domElement.style.cursor = hot ? 'move' : '';
    }
    if (this.mode === 'wall') {
      const dx = ev.clientX - this.wallStartMouse.x;
      const dy = ev.clientY - this.wallStartMouse.y;
      // 鼠标位移在「该面外法向」屏幕方向上的投影（px），每 px 记 0.5mm
      const signed = dx * this.wallPx.x + dy * this.wallPx.y;
      const raw = this.wallStartSize + signed * 1.0;
      const snap = 5;
      const val = Math.max(40, Math.round(raw / snap) * snap);
      if (this.wallAxis === 0) {
        this.hooks.onWallDrag('preview', { w: val });
        this.hooks.onHint(`内宽 W = ${val} mm（${val > this.wallStartSize ? '+' : ''}${val - this.wallStartSize}）`);
      } else if (this.wallAxis === 2) {
        this.hooks.onWallDrag('preview', { d: val });
        this.hooks.onHint(`内深 D = ${val} mm（${val > this.wallStartSize ? '+' : ''}${val - this.wallStartSize}）`);
      } else {
        this.hooks.onWallDrag('preview', { h: val });
        this.hooks.onHint(`内高 H = ${val} mm（${val > this.wallStartSize ? '+' : ''}${val - this.wallStartSize}）`);
      }
      return;
    }
    if (this.mode === 'box') {
      const r = this.renderer.domElement.getBoundingClientRect();
      const x = ev.clientX - r.left;
      const y = ev.clientY - r.top;
      const x0 = Math.min(this.boxFrom.x, x);
      const y0 = Math.min(this.boxFrom.y, y);
      this.boxEl.style.left = `${x0}px`;
      this.boxEl.style.top = `${y0}px`;
      this.boxEl.style.width = `${Math.abs(x - this.boxFrom.x)}px`;
      this.boxEl.style.height = `${Math.abs(y - this.boxFrom.y)}px`;
      return;
    }
    if (this.mode === 'idle' || this.mode === 'orbit') {
      if (!this.moved && this.doc) {
        this.pointer.copy(this.ndc(ev));
        if (this.wireMode) {
          const pole = this.pickPole();
          if (pole) this.hooks.onHint(`${pole.pole === '+' ? '正极' : '负极'}端子　单击选中接线点`);
          return;
        }
        const hit = this.pickCell();
        if (hit) {
          const e = hit.set.entries[hit.index];
          if (e) this.hooks.onHint(`电芯 #${e.no}　单击选中 / 拖动移动 / Shift 多选`);
        }
      }
      return;
    }
    if (!this.doc || !this.der) return;
    this.pointer.copy(this.ndc(ev));
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.dragPlane, hit)) return;
    const pd = this.der.active;
    const { px, pz } = pitch(pd.type, pd.pack.gap);

    if (this.mode === 'panel') {
      const d = this.panelDrag;
      if (!d) return;
      // 松手后进入待确认：这时移动鼠标不再拖动，等「确定 / 取消」
      if (this.panelPending) return;
      const local = hit.clone().applyMatrix4(d.inv);
      const rawU = clamp(local.x + d.grab[0], -d.w / 2 + d.half[0], d.w / 2 - d.half[0]);
      const rawV = clamp(local.y + d.grab[1], -d.h / 2 + d.half[1], d.h / 2 - d.half[1]);
      // 吸附阈值跟着面板尺寸走：382mm 宽 ≈ 7.6mm，小店面板也至少 4mm，避免用户「差几像素吸不上」
      const snapTol = Math.max(4, Math.min(8, d.w * 0.02));
      const snap = snapPanelUV(rawU, rawV, d.half, d.w, d.h, snapTol);
      const ux = snap.uv[0];
      const uy = snap.uv[1];
      this.paintGuides(d, snap.hits);
      const p0 = new THREE.Vector3(d.uv[0], d.uv[1], 0).applyMatrix4(d.def);
      const p1 = new THREE.Vector3(ux, uy, 0).applyMatrix4(d.def);
      if (d.kind === 'cut') {
        (d.obj as THREE.Mesh).position.copy(new THREE.Vector3(ux, uy, d.zLocal).applyMatrix4(d.def));
      } else {
        (d.obj as THREE.Mesh).position.add(p1.clone().sub(p0));
      }
      d.uv = [ux, uy];
      const snapped = snap.hits.length > 0;
      this.showFloat(
        `${ux.toFixed(0)}, ${uy.toFixed(0)} mm${snapped ? ' · ' + snapLabel(snap.hits) : ''}`,
        ev.clientX,
        ev.clientY,
      );
      this.hooks.onHint(
        `${d.kind === 'cut' ? '开孔' : '元器件'}位置 u=${ux.toFixed(1)} v=${uy.toFixed(1)} mm（板面中心为 0）` +
          (snapped ? `　已吸附：${snapLabel(snap.hits)}` : ''),
      );
      return;
    }
    if (this.mode === 'bms') {
      const drag = this.bmsDrag;
      if (!drag) return;
      const pd = this.der.packs.find((p) => p.pack.id === drag.packId);
      if (!pd) return;
      const enc = this.doc.enclosure;
      const origin = pd.pack.origin;
      // 世界 → 仓坐标（渲染时 mesh 位置减了 origin）
      const lx = hit.x + origin[0];
      const ly = hit.y + origin[1];
      const lz = hit.z + origin[2];
      const bb = pd.bbox;
      const cx = (bb.min[0] + bb.max[0]) / 2;
      const cz = (bb.min[2] + bb.max[2]) / 2;
      const cy = (bb.min[1] + bb.max[1]) / 2;
      const b = pd.pack.bms;
      const [sw, sh] = b.size;
      const th = b.thickness;
      // 到六面壁的距离，取最近的那面
      const dist: [PanelKey, number][] = [
        ['left', Math.abs(lx + enc.w / 2)],
        ['right', Math.abs(enc.w / 2 - lx)],
        ['back', Math.abs(lz + enc.d / 2)],
        ['front', Math.abs(enc.d / 2 - lz)],
        ['bottom', Math.abs(ly)],
        ['top', Math.abs(enc.h - ly)],
      ];
      dist.sort((a, b2) => a[1] - b2[1]);
      const panel = dist[0]![0];
      // 贴面内中心（clamp 到壁面内，留半个板宽/高）
      let uv: [number, number];
      if (panel === 'front' || panel === 'back') {
        const uMain = Math.min(sw / 2, enc.w / 2);
        uv = [clamp(lx, -enc.w / 2 + uMain, enc.w / 2 - uMain) - cx, clamp(ly, sh / 2, enc.h - sh / 2) - cy];
      } else if (panel === 'left' || panel === 'right') {
        const uMain = Math.min(sw / 2, enc.d / 2);
        uv = [clamp(lz, -enc.d / 2 + uMain, enc.d / 2 - uMain) - cz, clamp(ly, sh / 2, enc.h - sh / 2) - cy];
      } else {
        const wHalf = Math.min(sw / 2, enc.w / 2);
        const dHalf = Math.min(sh / 2, enc.d / 2);
        uv = [clamp(lx, -enc.w / 2 + wHalf, enc.w / 2 - wHalf) - cx, clamp(lz, -enc.d / 2 + dHalf, enc.d / 2 - dHalf) - cz];
      }
      drag.panel = panel;
      drag.uv = uv;
      const name: Record<PanelKey, string> = { left: '左壁', right: '右壁', front: '前壁', back: '后壁', top: '顶面', bottom: '底面' };
      this.hooks.onHint(`保护板 → ${name[panel]}（偏移 ${uv[0].toFixed(0)}, ${uv[1].toFixed(0)} mm）`);
      this.hooks.onBmsDrag('preview', { panel, uv });
      this.showFloat(name[panel], ev.clientX, ev.clientY);
      return;
    }
    if (this.mode === 'corner') {
      const pd = this.der?.active;
      if (!pd) return;
      const cols = Math.max(1, Math.min(60, Math.round((2 * Math.abs(hit.x) + pd.pack.gap) / px)));
      const rows = Math.max(1, Math.min(40, Math.round((2 * Math.abs(hit.z) + pd.pack.gap) / pz)));
      this.cornerGrid = { cols, rows };
      // 预览框：按节距画一个居中矩形，直观看到松手后的占位
      const wx = cols * px - pd.pack.gap;
      const wz = rows * pz - pd.pack.gap;
      const yTop = pd.bbox.max[1] + this.packLift(this.der!.packs.findIndex((q) => q.pack.id === pd.pack.id), pd.pack) + 4;
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-wx / 2, yTop, -wz / 2),
        new THREE.Vector3(wx / 2, yTop, -wz / 2),
        new THREE.Vector3(wx / 2, yTop, wz / 2),
        new THREE.Vector3(-wx / 2, yTop, wz / 2),
        new THREE.Vector3(-wx / 2, yTop, -wz / 2),
      ]);
      this.cornerBox.geometry.dispose();
      this.cornerBox.geometry = g;
      this.cornerBox.visible = true;
      this.hooks.onHint(`拉伸到 ${cols} 列 × ${rows} 行（${Math.round(wx)} × ${Math.round(wz)} mm）`);
      this.showFloat(`${cols} × ${rows}`, ev.clientX, ev.clientY);
      return;
    }
    if (this.mode === 'array') {
      const dir = this.arrayDir;
      const sign = dir === 'x-' || dir === 'z-' ? -1 : 1;
      const isY = dir === 'y+';
      const step = isY ? (this.der?.active ? this.der.active.type.h + this.der.active.pack.gap : 100)
        : dir[0] === 'x' ? px : pz;
      const base = isY ? this.dragStart.y : dir[0] === 'x' ? this.dragStart.x : this.dragStart.z;
      const cur = isY ? hit.y : dir[0] === 'x' ? hit.x : hit.z;
      // Y 向改用像素位移：1 层 = 层高在屏幕上的投影高度
      const raw = isY
        ? (this.arrayDownY - ev.clientY) / this.arrayStepPx
        : ((cur - base) * sign) / step;
      const steps = Math.round(raw);
      this.arraySteps = Math.max(0, steps);
      this.drawGhost(this.arraySteps);
      const label = isY ? '层' : dir[0] === 'x' ? '列' : '行';
      this.hooks.onHint(
        this.arraySteps > 0
          ? `沿 ${isY ? '+Y 向上' : `${sign > 0 ? '+' : '−'}${dir[0].toUpperCase()}`} 复制 ${this.arraySteps} ${label}（${Math.round(this.arraySteps * step)} mm）`
          : isY ? '向上拖动以叠层' : `沿 ${sign > 0 ? '+' : '−'}${dir[0].toUpperCase()} 方向拖动以复制`,
      );
      if (this.arraySteps > 0) this.showFloat(`×${this.arraySteps}　${Math.round(this.arraySteps * step)} mm`, ev.clientX, ev.clientY);
      else this.hideFloat();
      return;
    }

    if (this.mode === 'move') {
      const snap = Math.max(1, Math.min(px, pz) * 0.5);
      const ddx = Math.round((hit.x - this.dragStart.x) / snap) * snap;
      const ddz = Math.round((hit.z - this.dragStart.z) / snap) * snap;
      this.applyDrag(ddx, ddz);
      this.hooks.onHint(`ΔX ${ddx.toFixed(0)} mm　ΔZ ${ddz.toFixed(0)} mm`);
      this.showFloat(`ΔX ${ddx.toFixed(0)} / ΔZ ${ddz.toFixed(0)} mm`, ev.clientX, ev.clientY);
    }
  };

  private applyDrag(ddx: number, ddz: number): void {
    if (!this.der) return;
    for (const s of this.sets.values()) {
      let dirty = false;
      s.entries.forEach((e, i) => {
        const base = this.dragBase.get(e.cellId);
        if (!base) return;
        const pd = this.der!.packs.find((p) => p.pack.id === e.packId);
        const idx = this.der!.packs.findIndex((p) => p.pack.id === e.packId);
        const lift = this.packLift(idx, pd!.pack);
        const m = this.cellMatrix(s, { pos: [base[0] + ddx, base[1], base[2] + ddz], origin: e.origin, rot: e.rot, flipped: e.flipped }, lift);
        s.body.setMatrixAt(i, m);
        s.cap.setMatrixAt(i, m);
        s.poles.setMatrixAt(i, m);
        dirty = true;
      });
      if (dirty) {
        s.body.instanceMatrix.needsUpdate = true;
        s.cap.instanceMatrix.needsUpdate = true;
        s.poles.instanceMatrix.needsUpdate = true;
      }
    }
  }

  private onUp = (ev: PointerEvent): void => {
    this.pendingPanel = null;
    this.hideFloat();
    if (this.mode === 'wall') {
      this.controls.enabled = true;
      this.mode = 'idle';
      const enc = this.doc!.enclosure;
      const patch = this.wallAxis === 0 ? { w: enc.w } : this.wallAxis === 2 ? { d: enc.d } : { h: enc.h };
      this.hooks.onWallDrag('commit', patch);
      this.hooks.onHint('箱体尺寸已更新');
      return;
    }
    if (this.mode === 'panel') {
      const d = this.panelDrag;
      if (!d) return;
      // 松手不直接落库：位置在现代拖影上停住，同时弹出「取消 / 确定」操作条（对齐视频里的模态按钮）
      if (!this.panelPending) {
        if (Math.abs(d.uv[0] - d.uv0[0]) < 0.05 && Math.abs(d.uv[1] - d.uv0[1]) < 0.05) {
          // 没真正挪动：直接收尾，不打扰
          this.panelDrag = null;
          this.mode = 'idle';
          this.controls.enabled = true;
          this.clearGuides();
          this.hideFloat();
          return;
        }
        this.panelPending = true;
        this.hooks.onPanelDrag?.('pending', { kind: d.kind, id: d.id, uv: d.uv });
        this.hooks.onHint(
          `${d.kind === 'cut' ? '开孔' : '元器件'}移到 u=${d.uv[0].toFixed(1)} v=${d.uv[1].toFixed(1)} mm　点「确定」落库（Enter），或「取消」复位（Esc）`,
        );
      }
      return;
    }
    if (this.mode === 'bms') {
      this.controls.enabled = true;
      this.mode = 'idle';
      const drag = this.bmsDrag;
      this.bmsDrag = null;
      if (drag) this.hooks.onBmsDrag('commit', { panel: drag.panel, uv: drag.uv });
      return;
    }
    if (this.mode === 'corner') {
      this.controls.enabled = true;
      this.mode = 'idle';
      this.cornerBox.visible = false;
      const g = this.cornerGrid;
      this.cornerGrid = null;
      if (g) this.hooks.onArrayGrid(g.cols, g.rows);
      return;
    }
    if (this.mode === 'box') {
      this.controls.enabled = true;
      this.mode = 'idle';
      this.boxEl.style.display = 'none';
      const r = this.renderer.domElement.getBoundingClientRect();
      const x1 = Math.min(this.boxFrom.x, ev.clientX - r.left);
      const x2 = Math.max(this.boxFrom.x, ev.clientX - r.left);
      const y1 = Math.min(this.boxFrom.y, ev.clientY - r.top);
      const y2 = Math.max(this.boxFrom.y, ev.clientY - r.top);
      if (x2 - x1 < 4 && y2 - y1 < 4) {
        this.hooks.onSelect([]);
        return;
      }
      const ids: string[] = [];
      const v = new THREE.Vector3();
      for (const s of this.sets.values()) {
        for (const e of s.entries) {
          v.set(
            e.pos[0] + e.origin[0],
            e.pos[1] + e.origin[1] + (this.der?.packs.find((q) => q.pack.id === e.packId)?.type.h ?? 100) * 0.5,
            e.pos[2] + e.origin[2],
          );
          const idx = this.der?.packs.findIndex((p) => p.pack.id === e.packId) ?? 0;
          const pd = this.der?.packs[idx];
          v.y += pd ? this.packLift(idx, pd.pack) : 0;
          v.project(this.camera);
          const sx = (v.x * 0.5 + 0.5) * r.width;
          const sy = (-v.y * 0.5 + 0.5) * r.height;
          if (sx >= x1 && sx <= x2 && sy >= y1 && sy <= y2) ids.push(e.cellId);
        }
      }
      const base = ev.shiftKey ? [...this.selection] : [];
      const merged = [...new Set([...base, ...ids])];
      this.selection = new Set(merged);
      this.hooks.onSelect(merged);
      this.hooks.onHint(merged.length ? `框选 ${merged.length} 颗电芯` : '框选未命中电芯');
      return;
    }
    if (this.mode === 'array') {
      this.controls.enabled = true;
      const dir = this.arrayDir;
      const n = this.arraySteps;
      this.arraySteps = 0;
      this.mode = 'idle';
      if (n > 0) this.hooks.onArray(dir, n);
      return;
    }
    if (this.mode === 'move') {
      this.controls.enabled = true;
      this.mode = 'idle';
      if (!this.moved) return;
      this.pointer.copy(this.ndc(ev));
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hit = new THREE.Vector3();
      if (!this.raycaster.ray.intersectPlane(this.dragPlane, hit)) return;
      const pd = this.der!.active;
      const { px, pz } = pitch(pd.type, pd.pack.gap);
      const snap = Math.max(1, Math.min(px, pz) * 0.5);
      const ddx = Math.round((hit.x - this.dragStart.x) / snap) * snap;
      const ddz = Math.round((hit.z - this.dragStart.z) / snap) * snap;
      if (Math.abs(ddx) < 0.01 && Math.abs(ddz) < 0.01) return;
      this.hooks.onMove(this.dragIds, [ddx, 0, ddz]);
      return;
    }
    this.mode = 'idle';
  };

  private drawGhost(steps: number): void {
    if (!this.doc || !this.der) return;
    const pd = this.der.active;
    const set = this.sets.get(pd.type.id);
    if (!set) return;
    const base = set.used;
    const idx = this.der.packs.findIndex((p) => p.pack.id === pd.pack.id);
    const lift = this.packLift(idx, pd.pack);
    const { px, pz } = pitch(pd.type, pd.pack.gap);
    const dir = this.arrayDir;
    const isY = dir === 'y+';
    const sign = dir === 'x-' || dir === 'z-' ? -1 : 1;
    const axis = isY ? 1 : dir[0] === 'x' ? 0 : 2;
    const step = isY ? pd.type.h + pd.pack.gap : dir[0] === 'x' ? px : pz;
    // Y 向是整包复制一层；水平向只复制边界那一层
    const edgeV = isY
      ? 0
      : sign > 0
        ? Math.max(...pd.pack.cells.map((c) => c.pos[axis] ?? 0))
        : Math.min(...pd.pack.cells.map((c) => c.pos[axis] ?? 0));
    const slice = isY
      ? pd.pack.cells
      : pd.pack.cells.filter((c) => Math.abs((c.pos[axis] ?? 0) - edgeV) < 1);
    let k = 0;
    outer: for (let s = 1; s <= steps; s += 1) {
      for (const c of slice) {
        const i = base + k;
        if (i >= set.capacity) break outer;
        const pos: Vec3 = [c.pos[0], c.pos[1], c.pos[2]];
        pos[axis] = (pos[axis] ?? 0) + step * sign * s;
        const m = this.cellMatrix(set, { pos, origin: pd.pack.origin, rot: c.rot, flipped: c.flipped }, lift);
        set.body.setMatrixAt(i, m);
        set.cap.setMatrixAt(i, m);
        set.poles.setMatrixAt(i, m);
        k += 1;
      }
    }
    set.body.count = base + k;
    set.cap.count = base + k;
    set.poles.count = base + k;
    set.body.instanceMatrix.needsUpdate = true;
    set.cap.instanceMatrix.needsUpdate = true;
    set.poles.instanceMatrix.needsUpdate = true;
  }

  // ───────────────────────── 视角 ─────────────────────────
  private frameSize(): { cx: number; cy: number; cz: number; sx: number; sy: number; sz: number } {
    const der = this.der!;
    const { min, max } = der.bbox;
    const enc = this.doc!.enclosure;
    const bs = bays(enc);
    const x0 = bs.ext ? Math.min(min[0], bs.ext.x0) : min[0];
    const x1 = bs.ext ? Math.max(max[0], bs.ext.x1) : max[0];
    const z0 = bs.ext ? Math.min(min[2], bs.ext.z0) : min[2];
    const z1 = bs.ext ? Math.max(max[2], bs.ext.z1) : max[2];
    return {
      cx: (x0 + x1) / 2,
      cy: (min[1] + max[1]) / 2 + (enc.visible ? enc.h * 0.5 : 0) * 0.35,
      cz: (z0 + z1) / 2,
      // 箱体内腔也算进构图范围：电芯包比箱体小时（例如新建空工程），
      // 只按包算会把箱体边裁在画布外
      sx: enc.visible ? Math.max(x1 - x0, der.size.x, enc.w + enc.wall * 2) : der.size.x,
      sy: enc.visible ? Math.max(enc.h, der.size.y) : der.size.y,
      sz: enc.visible ? Math.max(z1 - z0, der.size.z, enc.d + enc.wall * 2) : der.size.z,
    };
  }

  /** 高亮一批「有问题」的电芯（红色描边 + 半透明红块），传空数组即清除 */
  showIssues(cellIds: string[]): void {
    this.issueIds = new Set(cellIds);
    this.rebuildIssues();
  }

  /** 把相机对准这几颗电芯（用于「点问题 → 跳过去」） */
  focusCells(cellIds: string[]): void {
    const der = this.der;
    if (!der) return;
    const ids = new Set(cellIds);
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const pd of der.packs) {
      const [ox, oy, oz] = pd.pack.origin;
      for (const c of pd.pack.cells) {
        if (ids.size > 0 && !ids.has(c.id)) continue;
        const { dx, dz } = cellFootprint(pd.type, c.rot);
        const x0 = c.pos[0] + ox - dx / 2;
        const x1 = c.pos[0] + ox + dx / 2;
        const y0 = c.pos[1] + oy;
        const y1 = y0 + pd.type.h;
        const z0 = c.pos[2] + oz - dz / 2;
        const z1 = c.pos[2] + oz + dz / 2;
        min.min(new THREE.Vector3(x0, y0, z0));
        max.max(new THREE.Vector3(x1, y1, z1));
      }
    }
    if (!Number.isFinite(min.x)) return;
    const c = min.clone().add(max).multiplyScalar(0.5);
    const sx = Math.max(max.x - min.x, 160);
    const sy = Math.max(max.y - min.y, 160);
    const sz = Math.max(max.z - min.z, 160);
    this.controls.target.copy(c);
    this.animateTo(c.clone().add(this.fitOffset(sx, sy, sz, new THREE.Vector3(0.62, 0.55, 0.72))));
  }

  private rebuildIssues(): void {
    this.issueGroup.clear();
    const der = this.der;
    if (!der || this.issueIds.size === 0) return;
    const lineMat = new THREE.LineBasicMaterial({ color: 0xff5a5a, transparent: true, opacity: 0.95, depthTest: false });
    const fillMat = new THREE.MeshBasicMaterial({
      color: 0xff4d4d,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      depthTest: false,
    });
    for (const pd of der.packs) {
      const [ox, oy, oz] = pd.pack.origin;
      for (const c of pd.pack.cells) {
        if (!this.issueIds.has(c.id)) continue;
        const { dx, dz } = cellFootprint(pd.type, c.rot);
        const geo = new THREE.BoxGeometry(dx + 2.5, pd.type.h + 2.5, dz + 2.5);
        const mesh = new THREE.Mesh(geo, fillMat);
        mesh.position.set(c.pos[0] + ox, c.pos[1] + oy + pd.type.h / 2, c.pos[2] + oz);
        mesh.renderOrder = 940;
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), lineMat);
        edges.position.copy(mesh.position);
        edges.renderOrder = 941;
        this.issueGroup.add(mesh, edges);
      }
    }
  }

  fitView(): void {
    const der = this.der;
    if (!der) return;
    const f = this.frameSize();
    this.controls.target.set(f.cx, f.cy, f.cz);
    this.animateTo(new THREE.Vector3(f.cx, f.cy, f.cz).add(this.fitOffset(f.sx, f.sy, f.sz, new THREE.Vector3(0.62, 0.55, 0.72))));
  }

  private fitOffset(sx: number, sy: number, sz: number, dir: THREE.Vector3): THREE.Vector3 {
    const vFov = (this.camera.fov * Math.PI) / 180;
    const aspect = Math.max(0.2, this.camera.aspect);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
    const needV = sy / (2 * Math.tan(vFov / 2));
    const needH = Math.max(sx, sz) / (2 * Math.tan(hFov / 2));
    const dist = Math.max(needV, needH) * 1.66 + 96;
    return dir.clone().normalize().multiplyScalar(dist);
  }

  setView(axis: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'iso'): void {
    const der = this.der;
    if (!der) return;
    const f = this.frameSize();
    const c = new THREE.Vector3(f.cx, f.cy, f.cz);
    const map: Record<string, THREE.Vector3> = {
      front: new THREE.Vector3(0, 0.12, 1),
      back: new THREE.Vector3(0, 0.12, -1),
      left: new THREE.Vector3(-1, 0.12, 0),
      right: new THREE.Vector3(1, 0.12, 0),
      top: new THREE.Vector3(0, 1, 0.001),
      bottom: new THREE.Vector3(0, -1, 0.001),
      iso: new THREE.Vector3(0.62, 0.55, 0.72),
    };
    this.controls.target.copy(c);
    this.animateTo(c.clone().add(this.fitOffset(f.sx, f.sy, f.sz, map[axis] ?? map.iso!)));
  }

  private pickCube(lx: number, ly: number, size: number): void {
    const x = (lx / size) * 2 - 1;
    const y = -((ly / size) * 2 - 1);
    this.raycaster.setFromCamera(new THREE.Vector2(x, y), this.cubeCam);
    const hits = this.raycaster.intersectObject(this.cube, false);
    if (hits.length === 0) return;
    const n = hits[0]!.face?.normal.clone();
    if (!n) return;
    n.applyQuaternion(this.cube.quaternion);
    const axes = [
      { v: new THREE.Vector3(1, 0, 0), k: 'right' },
      { v: new THREE.Vector3(-1, 0, 0), k: 'left' },
      { v: new THREE.Vector3(0, 1, 0), k: 'top' },
      { v: new THREE.Vector3(0, -1, 0), k: 'bottom' },
      { v: new THREE.Vector3(0, 0, 1), k: 'front' },
      { v: new THREE.Vector3(0, 0, -1), k: 'back' },
    ] as const;
    let best: { k: string; d: number } = { k: 'iso', d: -2 };
    for (const a of axes) {
      const d = a.v.dot(n);
      if (d > best.d) best = { k: a.k, d };
    }
    this.setView(best.k as 'front');
  }

  private animateTo(pos: THREE.Vector3): void {
    this.tween = { from: this.camera.position.clone(), to: pos, t: 0 };
  }

  // ───────────────────────── 循环 ─────────────────────────
  resize = (): void => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.post?.setSize(w, h);
  };

  private drawAxis(): void {
    const ctx = this.axisCtx;
    const S = 132;
    ctx.clearRect(0, 0, S, S);
    const q = this.camera.quaternion.clone().invert();
    const axes: [THREE.Vector3, string, string][] = [
      [new THREE.Vector3(1, 0, 0), '#ff6b6b', 'X'],
      [new THREE.Vector3(0, 1, 0), '#5be08a', 'Y'],
      [new THREE.Vector3(0, 0, 1), '#5aa8ff', 'Z'],
    ];
    ctx.lineWidth = 2.4;
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [v, color, label] of axes) {
      const p = v.clone().applyQuaternion(q);
      const x = S / 2 + p.x * 40;
      const y = S / 2 - p.y * 40;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(S / 2, S / 2);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillText(label, S / 2 + p.x * 54, S / 2 - p.y * 54);
    }
  }

  private loop = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    this.watchPerf();
    if (this.tween) {
      this.tween.t = Math.min(1, this.tween.t + 0.06);
      const e = 1 - Math.pow(1 - this.tween.t, 3);
      this.camera.position.lerpVectors(this.tween.from, this.tween.to, e);
      if (this.tween.t >= 1) this.tween = null;
    }
    if (this.asm) {
      this.asm.t = Math.min(1, this.asm.t + 0.0075);
      // 分步时序：0–0.3 上盖先抬 → 0.3–0.7 整包分层 → 0.7–1 合箱
      const t = this.asm.t;
      const ease = (x: number): number => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 2);
      let v: number;
      if (t < 0.5) {
        const a = t / 0.5;
        // 前半段：盖板先走（explode 前 40% 主要抬盖），再分层
        v = a < 0.45 ? ease(a / 0.45) * 0.42 : 0.42 + ease((a - 0.45) / 0.55) * 0.58;
      } else {
        v = 1 - ease((t - 0.5) / 0.5);
      }
      this.setExplode(v);
      if (t >= 1) {
        this.asm = null;
        this.setExplode(0);
      }
    }
    this.controls.update();
    this.updateDimFade();
    this.drawAxis();
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
    if (this.post) {
      // 主场景走后处理链（GTAO/泛光/色调映射都在链里）
      this.post.render();
    } else {
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
    }
    this.renderer.clearDepth();
    this.renderer.render(this.overlay, this.camera);
    const size = 104;
    this.cube.quaternion.copy(this.camera.quaternion).invert();
    this.renderer.setScissorTest(true);
    this.renderer.setViewport(w - size - 8, h - size - 8, size, size);
    this.renderer.setScissor(w - size - 8, h - size - 8, size, size);
    this.renderer.clearDepth();
    this.renderer.render(this.cubeScene, this.cubeCam);
    this.renderer.setScissorTest(false);
  };

  screenToGround(clientX: number, clientY: number): [number, number] | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(p, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, hit)) return null;
    return [hit.x, hit.z];
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('pointermove', this.onMoveEv);
    el.removeEventListener('pointerup', this.onUp);
    this.controls.dispose();
    this.disposeSets();
    this.post?.dispose();
    this.post = null;
    this.renderer.dispose();
    if (el.parentElement) el.parentElement.removeChild(el);
    this.axisCv.remove();
    this.floatEl.remove();
  }
}
