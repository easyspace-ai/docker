import type { BarPath, CellType, Enclosure, PanelKey, Pack, Vec3 } from '../doc/types';
import { packBBox } from './layout';

/**
 * 保护板「贴哪一面」的判定（对齐参考视频：自动落在离总正 / 总负最近的那一面）。
 *
 * 旧逻辑看的是「包中心离哪面仓壁近」，箱子偏置或引出线偏到一侧时，板会贴到
 * 跟引出线相反的一面，线缆得横穿整个包。这里改成看总正 / 总负引出点的中点：
 * 先按到四个立面的距离排序，再惩罚「投影落在板面外」的量，最后给出板面内的
 * 居中偏移 uv（相对包中心，和手动拖动用的是同一套坐标）。
 */
export interface BmsSpot {
  panel: PanelKey;
  uv: [number, number];
  /** 引出点中点到该面的垂直距离（mm） */
  gap: number;
  /** 板面内偏移量（mm），越小说明越正对引出线 */
  drift: number;
  plusNo: number;
  minusNo: number;
}

const FACE_LABEL: Record<PanelKey, string> = {
  left: '左侧', right: '右侧', front: '前侧', back: '后侧', top: '顶面', bottom: '底面',
};

export function faceLabel(panel: PanelKey): string {
  return FACE_LABEL[panel] ?? panel;
}

function clamp(v: number, lim: number): number {
  return Math.max(-lim, Math.min(lim, v));
}

/** 总正 / 总负引出点：优先读铜排末端，没生成走线时退回首 / 末电芯顶面 */
export function leadPoints(pack: Pack, bars: BarPath[], fallbackY = 20): {
  plus: Vec3; minus: Vec3; plusNo: number; minusNo: number;
} {
  const plusBar = bars.find((b) => b.kind === 'leadPlus');
  const minusBar = bars.find((b) => b.kind === 'leadMinus');
  const sorted = [...pack.cells].sort((a, b) => a.no - b.no);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const at = (c: typeof first): Vec3 => (c ? [c.pos[0], c.pos[1] + fallbackY, c.pos[2]] : [0, fallbackY, 0]);
  const noOf = (bar: BarPath | undefined, c: typeof first): number => {
    const hit = bar?.label?.match(/#(\d+)/);
    return hit ? Number(hit[1]) : (c?.no ?? 1);
  };
  return {
    plus: plusBar ? plusBar.pts[plusBar.pts.length - 1]! : at(first),
    minus: minusBar ? minusBar.pts[minusBar.pts.length - 1]! : at(last),
    plusNo: noOf(plusBar, first),
    minusNo: noOf(minusBar, last),
  };
}

/**
 * @param size 保护板外形 [宽, 高]（mm，未旋转）
 */
export function bmsAutoSpot(pack: Pack, type: CellType, enc: Enclosure, bars: BarPath[], size: [number, number]): BmsSpot {
  const bb = packBBox(pack, type);
  const cx = (bb.min[0] + bb.max[0]) / 2;
  const cz = (bb.min[2] + bb.max[2]) / 2;
  const cy = (bb.min[1] + bb.max[1]) / 2;
  const { plus, minus, plusNo, minusNo } = leadPoints(pack, bars, Math.max(12, type.h * 0.4));
  const mid: Vec3 = [(plus[0] + minus[0]) / 2, (plus[1] + minus[1]) / 2, (plus[2] + minus[2]) / 2];
  const [sw, sh] = size;

  const faces: { panel: PanelKey; gap: number; u: number; v: number; uLim: number; vLim: number }[] = [
    // 前 / 后：u 沿 X，v 沿 Y
    { panel: 'front', gap: enc.d / 2 - mid[2], u: mid[0] - cx, v: mid[1] - cy, uLim: enc.w / 2 - sw / 2 - 4, vLim: enc.h / 2 - sh / 2 - 4 },
    { panel: 'back', gap: mid[2] + enc.d / 2, u: mid[0] - cx, v: mid[1] - cy, uLim: enc.w / 2 - sw / 2 - 4, vLim: enc.h / 2 - sh / 2 - 4 },
    // 左 / 右：u 沿 Z，v 沿 Y
    { panel: 'right', gap: enc.w / 2 - mid[0], u: mid[2] - cz, v: mid[1] - cy, uLim: enc.d / 2 - sw / 2 - 4, vLim: enc.h / 2 - sh / 2 - 4 },
    { panel: 'left', gap: mid[0] + enc.w / 2, u: mid[2] - cz, v: mid[1] - cy, uLim: enc.d / 2 - sw / 2 - 4, vLim: enc.h / 2 - sh / 2 - 4 },
  ];

  let best = faces[0]!;
  let bestScore = Infinity;
  for (const f of faces) {
    const u = clamp(f.u, Math.max(0, f.uLim));
    const v = clamp(f.v, Math.max(0, f.vLim));
    const drift = Math.hypot(f.u - u, f.v - v);
    const score = Math.max(0, f.gap) + 0.55 * Math.hypot(u, v) + 2.2 * drift;
    if (score < bestScore) {
      bestScore = score;
      best = f;
    }
  }

  const uLim = Math.max(0, best.uLim);
  const vLim = Math.max(0, best.vLim);
  const uv: [number, number] = [clamp(best.u, uLim), clamp(best.v, vLim)];
  return {
    panel: best.panel,
    uv,
    gap: Math.max(0, best.gap),
    drift: Math.hypot(best.u - uv[0], best.v - uv[1]),
    plusNo,
    minusNo,
  };
}
