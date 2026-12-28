/**
 * 方案分享链接：把 .packproj.json 压进 URL 片段（#p=…），复制一条链接发给同事/车间，
 * 对方打开就直接还原方案——不用传文件、不用登录、不经过任何服务器。
 *
 * 编码：JSON → deflate-raw（CompressionStream）→ base64url，前缀 `L1.`。
 * 浏览器不支持 CompressionStream 时退化成原文 base64url，前缀 `R1.`，解端两种都认。
 */

const P_LZ = 'L1.';
const P_RAW = 'R1.';

export function toB64Url(bytes: Uint8Array): string {
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + CH)));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64Url(s: string): Uint8Array {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b.length % 4 === 0 ? '' : '='.repeat(4 - (b.length % 4));
  const bin = atob(b + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hasCompression(): boolean {
  return typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';
}

async function squeeze(text: string, format: 'deflate-raw'): Promise<Uint8Array> {
  const cs = new CompressionStream(format);
  const stream = new Blob([text]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function expand(bytes: Uint8Array, format: 'deflate-raw'): Promise<string> {
  const ds = new DecompressionStream(format);
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(ds);
  return await new Response(stream).text();
}

/** 工程 JSON → 可塞进 URL 的片段 */
export async function packShare(json: string): Promise<string> {
  const raw = new TextEncoder().encode(json);
  if (hasCompression()) {
    try {
      const z = await squeeze(json, 'deflate-raw');
      if (z.length < raw.length) return P_LZ + toB64Url(z);
    } catch {
      /* 落到原文 */
    }
  }
  return P_RAW + toB64Url(raw);
}

/** URL 片段 → 工程 JSON */
export async function unpackShare(payload: string): Promise<string> {
  const s = payload.trim();
  if (s.startsWith(P_LZ)) {
    if (!hasCompression()) throw new Error('当前浏览器不支持解压，请让对方发 .packproj.json');
    return await expand(fromB64Url(s.slice(P_LZ.length)), 'deflate-raw');
  }
  if (s.startsWith(P_RAW)) {
    return new TextDecoder().decode(fromB64Url(s.slice(P_RAW.length)));
  }
  throw new Error('链接里的方案数据不完整');
}

/** 拼完整分享链接（去掉原有 hash 与末尾 ?）。view=true → 对方打开就是只读查看 */
export function shareHref(current: string, payload: string, opts: { view?: boolean } = {}): string {
  const base = current.split('#')[0];
  return `${base}#p=${payload}${opts.view ? '&v=1' : ''}`;
}

/** hash 解析结果：方案片段 + 是否只读查看 */
export interface ShareRef {
  payload: string;
  view: boolean;
}

/** 解析 location.hash：`#p=<片段>[&v=1]` */
export function readShare(hash: string): ShareRef | null {
  const h = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!h.startsWith('p=')) return null;
  const [head, ...flags] = h.slice(2).split('&');
  const payload = (head ?? '').trim();
  if (!payload) return null;
  return { payload, view: flags.some((f) => f.trim() === 'v=1') };
}

/** 从 location.hash 里取方案片段（兼容旧调用） */
export function readShareHash(hash: string): string | null {
  return readShare(hash)?.payload ?? null;
}

/** 复制到剪贴板（新版 API 不可用时退回 textarea + execCommand） */
export async function copyText(text: string): Promise<boolean> {
  let clipboardOk = false;
  try {
    if (navigator.clipboard?.writeText) {
      // 超时兜底：部分非可信上下文下 writeText 的 Promise 既不 resolve 也不 reject，挂住不返回
      await Promise.race([
        navigator.clipboard.writeText(text).then(() => {
          clipboardOk = true;
        }),
        new Promise((resolve) => window.setTimeout(resolve, 1200)),
      ]);
    }
  } catch {
    /* 落到兜底 */
  }
  if (clipboardOk) return true;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** 太长就别发链接了，直接劝用文件 */
export function shareTooLong(payload: string): boolean {
  return payload.length > 24000;
}
