import type { Flat, Vec2 } from '../doc/types';

/** R12(AC1009) ASCII DXF：POLYLINE + VERTEX + SEQEND（R12 不支持 LWPOLYLINE） */
export function flatToDxf(flat: Flat, title = 'PACKFORGE'): string {
  const out: string[] = [];
  const g = (code: number, val: string | number): void => {
    out.push(String(code));
    out.push(String(val));
  };

  // HEADER
  g(0, 'SECTION');
  g(2, 'HEADER');
  g(9, '$ACADVER');
  g(1, 'AC1009');
  g(9, '$INSUNITS');
  g(70, 4); // 4 = 毫米
  g(9, '$EXTMIN');
  g(10, 0);
  g(20, 0);
  g(30, 0);
  g(9, '$EXTMAX');
  g(10, flat.bbox.w);
  g(20, flat.bbox.h);
  g(30, 0);
  g(9, '$LIMMIN');
  g(10, 0);
  g(20, 0);
  g(9, '$LIMMAX');
  g(10, flat.bbox.w);
  g(20, flat.bbox.h);
  g(0, 'ENDSEC');

  // TABLES
  g(0, 'SECTION');
  g(2, 'TABLES');
  // LTYPE：给 REF 图层用虚线
  g(0, 'TABLE');
  g(2, 'LTYPE');
  g(70, 2);
  g(0, 'LTYPE');
  g(2, 'CONTINUOUS');
  g(70, 64);
  g(3, 'Solid line');
  g(72, 65);
  g(73, 0);
  g(40, 0.0);
  g(0, 'LTYPE');
  g(2, 'DASHED');
  g(70, 64);
  g(3, '__ __ __');
  g(72, 65);
  g(73, 2);
  g(40, 15.0);
  g(49, 8.0);
  g(49, -7.0);
  g(0, 'ENDTAB');

  g(0, 'TABLE');
  g(2, 'LAYER');
  g(70, 5);
  const layers: [string, number, number][] = [
    ['OUTLINE', 7, 50],
    ['CUT', 1, 30],
    ['BEND', 5, 13],
    ['ANNOTATION', 7, 18],
    ['REF', 8, 9],
  ];
  for (const [name, color, lw] of layers) {
    g(0, 'LAYER');
    g(2, name);
    g(70, 0);
    g(62, color);
    g(6, name === 'REF' ? 'DASHED' : 'CONTINUOUS');
    g(370, lw);
  }
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');

  // ENTITIES
  g(0, 'SECTION');
  g(2, 'ENTITIES');

  const poly = (pts: Vec2[], layer: string, closed: boolean): void => {
    if (pts.length < 2) return;
    g(0, 'POLYLINE');
    g(8, layer);
    g(66, 1);
    g(70, closed ? 1 : 0);
    g(10, 0);
    g(20, 0);
    g(30, 0);
    for (const p of pts) {
      g(0, 'VERTEX');
      g(8, layer);
      g(10, round(p[0]));
      g(20, round(p[1]));
      g(30, 0);
    }
    g(0, 'SEQEND');
    g(8, layer);
  };

  for (const loop of flat.outline) poly(loop, 'OUTLINE', true);
  for (const loop of flat.holes) poly(loop, 'CUT', true);
  for (const loop of flat.refs ?? []) poly(loop, 'REF', false);
  for (const b of flat.bends) poly([b.a, b.b], 'BEND', false);

  // 文字标注
  const text = (x: number, y: number, h: number, s: string): void => {
    g(0, 'TEXT');
    g(8, 'ANNOTATION');
    g(10, round(x));
    g(20, round(y));
    g(30, 0);
    g(40, h);
    g(1, s);
  };
  text(6, flat.bbox.h - 18, 12, title);
  text(6, flat.bbox.h - 34, 8, `展开尺寸 ${round(flat.bbox.w)} x ${round(flat.bbox.h)} mm  |  t = 板厚  |  K = 0.44`);
  text(6, 8, 8, 'OUTLINE=外形 CUT=开孔 BEND=折弯线 REF=电芯参考线（不切割）');
  if (flat.notes) {
    flat.notes.forEach((n, i) => text(6, flat.bbox.h + 26 + i * 14, 7, n));
  }

  g(0, 'ENDSEC');
  g(0, 'EOF');
  return out.join('\r\n');
}

/** 多件展开图并排输出到同一张 DXF（主箱在左，扩展仓在右，间隔 60mm） */
export function flatsToDxf(flats: Flat[], title = 'PACKFORGE'): string {
  if (flats.length <= 1) return flatToDxf(flats[0]!, title);
  const gap = 60;
  let ox = 0;
  const merged: Vec2[][] = [];
  const holes: Vec2[][] = [];
  const bends: { a: Vec2; b: Vec2 }[] = [];
  const notes: string[] = [];
  let maxH = 0;
  for (const f of flats) {
    merged.push(...f.outline.map((loop) => loop.map(([x, y]) => [x + ox, y] as Vec2)));
    holes.push(...f.holes.map((loop) => loop.map(([x, y]) => [x + ox, y] as Vec2)));
    bends.push(...f.bends.map((b) => ({ a: [b.a[0] + ox, b.a[1]] as Vec2, b: [b.b[0] + ox, b.b[1]] as Vec2 })));
    notes.push(`${f.title}：${Math.round(f.bbox.w)} × ${Math.round(f.bbox.h)} mm`);
    if (f.notes) notes.push(...f.notes);
    maxH = Math.max(maxH, f.bbox.h);
    ox += f.bbox.w + gap;
  }
  return flatToDxf(
    {
      title: flats.map((f) => f.title).join(' + '),
      panels: [],
      outline: merged,
      holes,
      bends,
      bbox: { w: ox - gap, h: maxH },
      notes,
    },
    title,
  );
}

function round(v: number): string {
  return (Math.round(v * 1000) / 1000).toFixed(3);
}
