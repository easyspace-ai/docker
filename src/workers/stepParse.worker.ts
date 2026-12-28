/// <reference lib="webworker" />
/**
 * STEP 解析放到 Worker：11MB 级 AP242 文件在主线程解析会冻结界面 40–80s，
 * 放到这里 UI 仍可交互，并且能显示「解析中」进度。
 */
import wasmUrl from 'occt-import-js/dist/occt-import-js.wasm?url';

interface InMsg {
  buf: ArrayBuffer;
  linearDeflection: number;
  angularDeflection: number;
}

self.onmessage = async (ev: MessageEvent<InMsg>): Promise<void> => {
  const { buf, linearDeflection, angularDeflection } = ev.data;
  const t0 = Date.now();
  try {
    const { default: occtFactory } = await import('occt-import-js');
    const occt = await occtFactory({ locateFile: () => wasmUrl as string });
    self.postMessage({ type: 'stage', stage: 'parsing' });
    const res = occt.ReadStepFile(new Uint8Array(buf), { linearDeflection, angularDeflection });
    if (!res.success || !res.meshes?.length) {
      self.postMessage({ type: 'done', ok: false, error: 'STEP 解析失败或没有实体', ms: Date.now() - t0 });
      return;
    }
    const meshes = res.meshes.map((m) => ({
      position: new Float32Array(m.attributes.position.array as unknown as number[]),
      index: m.index?.array?.length ? new Uint32Array(m.index.array as unknown as number[]) : null,
      name: m.name ?? '',
    }));
    const transfers: ArrayBuffer[] = [];
    for (const m of meshes) {
      transfers.push(m.position.buffer as ArrayBuffer);
      if (m.index) transfers.push(m.index.buffer as ArrayBuffer);
    }
    self.postMessage({ type: 'done', ok: true, ms: Date.now() - t0, meshes }, transfers);
  } catch (err) {
    self.postMessage({ type: 'done', ok: false, error: String(err), ms: Date.now() - t0 });
  }
};
