/**
 * STEP 写出（AP214 / faceted 曲面壳）。
 *
 * 思路：本项目的几何都是三角网格，硬写 MANIFOLD_SOLID_BREP（B-rep 实体）既不真实也不稳，
 * 所以写"面片曲面壳"：每个零件一个 PRODUCT + SHAPE_REPRESENTATION，
 * 内含 SHELL_BASED_SURFACE_MODEL → OPEN_SHELL → FACE_SURFACE(PLANE) → FACE_OUTER_BOUND → POLY_LOOP。
 * 这在 SolidWorks / Fusion / FreeCAD / Rhino 里打开是「曲面实体 / 网格实体」，能量尺寸、能装配、能当参考件——
 * 正是发给客户和钣金厂要的用途；文件头声明 mm 单位，与图纸口径一致。
 *
 * 只用纯字符串拼接，不引第三方依赖；顶点按 tol 量化去重，体积随三角形数线性增长。
 */

export interface StepPart {
  /** 零件名（支持中文，自动转 \X2\ 编码） */
  name: string;
  /** xyz 连续排列的世界坐标 */
  position: Float32Array | number[];
  /** 三角形索引，可空（空则按顺序每 3 点一个三角） */
  index?: Uint32Array | ArrayLike<number> | null;
}

export interface StepOptions {
  /** 文件头里的名字 */
  title?: string;
  author?: string;
  /** 顶点合并容差，mm（默认 0.001） */
  tol?: number;
  /** 生成时间，默认 now */
  at?: Date;
}

/** 非 ASCII 字符按 STEP 的 \X2\ UTF-16 十六进制转义 */
export function stepString(s: string): string {
  let out = '';
  let escape = false;
  for (const ch of s) {
    const code = ch.codePointAt(0)!;
    if (code >= 0x20 && code <= 0x7e) {
      if (escape) {
        out += '\\X0\\';
        escape = false;
      }
      out += ch === "'" ? "''" : ch;
      continue;
    }
    if (!escape) {
      out += '\\X2\\';
      escape = true;
    }
    // UTF-16 码元（BMP 外拆代理对）
    if (code > 0xffff) {
      const v = code - 0x10000;
      out += (0xd800 + (v >> 10)).toString(16).toUpperCase().padStart(4, '0');
      out += (0xdc00 + (v & 0x3ff)).toString(16).toUpperCase().padStart(4, '0');
    } else {
      out += code.toString(16).toUpperCase().padStart(4, '0');
    }
  }
  if (escape) out += '\\X0\\';
  return `'${out}'`;
}

const f4 = (v: number): string => {
  const r = Math.round(v * 10000) / 10000;
  if (!Number.isFinite(r)) return '0.';
  return Number.isInteger(r) ? `${r}.` : String(r);
};

/** 生成 STEP 文本；没有三角面时返回空串 */
export function partsToStep(parts: StepPart[], opt: StepOptions = {}): string {
  const tol = opt.tol ?? 0.001;
  const q = 1 / tol;
  const at = (opt.at ?? new Date()).toISOString().replace(/\.\d+Z$/, '');
  const lines: string[] = [];
  let id = 0;
  const E = (body: string): number => {
    id += 1;
    lines.push(`#${id}=${body};`);
    return id;
  };

  // 全局共用：点、方向
  const pointIds = new Map<string, number>();
  const dirIds = new Map<string, number>();
  const pt = (x: number, y: number, z: number): number => {
    const k = `${Math.round(x * q)},${Math.round(y * q)},${Math.round(z * q)}`;
    const hit = pointIds.get(k);
    if (hit) return hit;
    const n = E(`CARTESIAN_POINT('',(${f4(x)},${f4(y)},${f4(z)}))`);
    pointIds.set(k, n);
    return n;
  };
  const dir = (x: number, y: number, z: number): number => {
    const len = Math.hypot(x, y, z) || 1;
    const nx = x / len;
    const ny = y / len;
    const nz = z / len;
    const k = `${nx.toFixed(5)},${ny.toFixed(5)},${nz.toFixed(5)}`;
    const hit = dirIds.get(k);
    if (hit) return hit;
    const n = E(`DIRECTION('',(${nx.toFixed(5)},${ny.toFixed(5)},${nz.toFixed(5)}))`);
    dirIds.set(k, n);
    return n;
  };

  const alive = parts.filter((p) => {
    const tris = p.index ? p.index.length / 3 : p.position.length / 9;
    return tris >= 1;
  });
  if (alive.length === 0) return '';

  // 每个零件：面 → 开壳 → 曲面模型 → 表示
  const reps: { name: string; repId: number; modelId: number }[] = [];
  for (const part of alive) {
    const pos = part.position;
    const idx = part.index ?? null;
    const triCount = idx ? Math.floor(idx.length / 3) : Math.floor(pos.length / 9);
    const faces: number[] = [];
    const g = (i: number): [number, number, number] => [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!];
    for (let t = 0; t < triCount; t += 1) {
      const i0 = idx ? idx[t * 3]! : t * 3;
      const i1 = idx ? idx[t * 3 + 1]! : t * 3 + 1;
      const i2 = idx ? idx[t * 3 + 2]! : t * 3 + 2;
      const a = g(i0);
      const b = g(i1);
      const c = g(i2);
      const ux = b[0] - a[0];
      const uy = b[1] - a[1];
      const uz = b[2] - a[2];
      const vx = c[0] - a[0];
      const vy = c[1] - a[1];
      const vz = c[2] - a[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-12) continue; // 退化三角，跳过
      nx /= nl;
      ny /= nl;
      nz /= nl;
      const ax = pt(a[0], a[1], a[2]);
      const refX = dir(ux, uy, uz);
      const axis = E(`AXIS2_PLACEMENT_3D('',#${ax},#${dir(nx, ny, nz)},#${refX})`);
      const plane = E(`PLANE('',#${axis})`);
      const p0 = pt(a[0], a[1], a[2]);
      const p1 = pt(b[0], b[1], b[2]);
      const p2 = pt(c[0], c[1], c[2]);
      const loop = E(`POLY_LOOP('',(#${p0},#${p1},#${p2}))`);
      const bound = E(`FACE_OUTER_BOUND('',#${loop},.T.)`);
      faces.push(E(`FACE_SURFACE('',(#${bound}),#${plane},.T.)`));
    }
    if (faces.length === 0) continue;
    const shell = E(`OPEN_SHELL('',(${faces.map((f) => `#${f}`).join(',')}))`);
    const model = E(`SHELL_BASED_SURFACE_MODEL(${stepString(part.name)},(#${shell}))`);
    reps.push({ name: part.name, repId: -1, modelId: model });
  }
  if (reps.length === 0) return '';

  // 单位与几何上下文
  const ctx = id + 1;
  const lenUnit = ctx + 1;
  const angUnit = ctx + 2;
  const solUnit = ctx + 3;
  const unc = ctx + 4;
  lines.push(
    `#${ctx}=( GEOMETRIC_REPRESENTATION_CONTEXT(3) ` +
      `GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${unc})) ` +
      `GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lenUnit},#${angUnit},#${solUnit})) ` +
      `REPRESENTATION_CONTEXT('','') );`,
  );
  lines.push(`#${lenUnit}=( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );`);
  lines.push(`#${angUnit}=( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) );`);
  lines.push(`#${solUnit}=( NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT() );`);
  lines.push(`#${unc}=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-6),#${lenUnit},'distance_accuracy_value','');`);
  id += 5; // ctx / len / ang / sol / unc 五个编号已占用，游标必须跳过，否则后面 #id 会撞号

  const ac = E(`APPLICATION_CONTEXT('configuration controlled 3d designs of mechanical parts and assemblies')`);
  E(`APPLICATION_PROTOCOL_DEFINITION('international standard','config_control_design',1994,#${ac})`);
  const pc = E(`PRODUCT_CONTEXT('',#${ac},'mechanical')`);
  const pdc = E(`PRODUCT_DEFINITION_CONTEXT('part definition',#${ac},'design')`);

  // 每个零件一套 PRODUCT 链
  const children: { pdId: number; pdsId: number; repId: number; name: string }[] = [];
  for (const r of reps) {
    const rep = E(`SHAPE_REPRESENTATION(${stepString(r.name)},(#${r.modelId}),#${ctx})`);
    const prod = E(`PRODUCT(${stepString(r.name)},${stepString(r.name)},'',(#${pc}))`);
    const pdf = E(`PRODUCT_DEFINITION_FORMATION('','',#${prod})`);
    const pd = E(`PRODUCT_DEFINITION('design','',#${pdf},#${pdc})`);
    const pds = E(`PRODUCT_DEFINITION_SHAPE('','',#${pd})`);
    E(`SHAPE_DEFINITION_REPRESENTATION(#${pds},#${rep})`);
    children.push({ pdId: pd, pdsId: pds, repId: rep, name: r.name });
  }

  const title = opt.title ?? 'PackForge';
  const rootName = `${title} · ASSY`;
  const rootRep = E(`SHAPE_REPRESENTATION(${stepString(rootName)},(),#${ctx})`);
  const rootProd = E(`PRODUCT(${stepString(rootName)},${stepString(rootName)},'',(#${pc}))`);
  const rootPdf = E(`PRODUCT_DEFINITION_FORMATION('','',#${rootProd})`);
  const rootPd = E(`PRODUCT_DEFINITION('assembly','',#${rootPdf},#${pdc})`);
  const rootPds = E(`PRODUCT_DEFINITION_SHAPE('','',#${rootPd})`);
  E(`SHAPE_DEFINITION_REPRESENTATION(#${rootPds},#${rootRep})`);

  const origin = pt(0, 0, 0);
  const zAxis = dir(0, 0, 1);
  const xAxis = dir(1, 0, 0);
  const baseAxis = E(`AXIS2_PLACEMENT_3D('',#${origin},#${zAxis},#${xAxis})`);

  children.forEach((c, i) => {
    const nauo = E(
      `NEXT_ASSEMBLY_USAGE_OCCURRENCE(${stepString(String(i + 1))},${stepString(c.name)},'',#${rootPd},#${c.pdId},$,'')`,
    );
    void nauo;
    const idt = E(`ITEM_DEFINED_TRANSFORMATION('','',#${baseAxis},#${baseAxis})`);
    const rel = E(
      `( REPRESENTATION_RELATIONSHIP('','',#${c.repId},#${rootRep}) ` +
        `REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#${idt}) SHAPE_REPRESENTATION_RELATIONSHIP() )`,
    );
    E(`CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#${c.pdsId},#${rel})`);
  });

  const head = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((${stepString(title)}),'2;1');
FILE_NAME(${stepString(`${title}.step`)},'${at}',(${stepString(opt.author ?? 'PackForge')}),(''),
  'PackForge', 'PackForge STEP writer', '');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
ENDSEC;
DATA;
`;
  return `${head}${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
}

/** 由 3D 视图收集出来的零件（name + BufferGeometry 的 position/index）直接转 STEP */
export function partsFromGeom(
  parts: { name: string; position: Float32Array | number[]; index?: Uint32Array | ArrayLike<number> | null }[],
  opt?: StepOptions,
): string {
  return partsToStep(
    parts.map((p) => ({ name: p.name, position: p.position, index: p.index ?? null })),
    opt,
  );
}
