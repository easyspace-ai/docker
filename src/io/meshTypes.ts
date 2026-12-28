/** 导入网格的通用结构：position 为 xyz 连续排列，index 可空 */
export interface RawMesh {
  position: Float32Array;
  index: Uint32Array | null;
  name?: string;
}

export interface ParsedMeshFile {
  meshes: RawMesh[];
  ms: number;
  /** STEP 才有的统计；STL/GLB 为 null */
  note?: string;
  /** 命中本地解析缓存（同一份 STEP 第二次导入） */
  cached?: boolean;
}
