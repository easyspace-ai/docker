declare module 'occt-import-js' {
  interface OcctMesh {
    name?: string;
    attributes: { position: { array: number[] }; normal?: { array: number[] } };
    index: { array: number[] };
    color?: [number, number, number];
  }
  interface OcctResult {
    success: boolean;
    root?: { name?: string; meshes?: number[]; children?: unknown[] };
    meshes: OcctMesh[];
  }
  interface OcctModule {
    ReadStepFile(buffer: Uint8Array, params: unknown): OcctResult;
    ReadIgesFile?(buffer: Uint8Array, params: unknown): OcctResult;
    ReadBrepFile?(buffer: Uint8Array, params: unknown): OcctResult;
  }
  const factory: (opts?: { locateFile?: (f: string) => string }) => Promise<OcctModule>;
  export default factory;
}
declare module '*?url' {
  const src: string;
  export default src;
}
