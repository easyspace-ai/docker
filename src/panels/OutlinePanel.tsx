import React from 'react';
import { useStore } from '../doc/store';
import { usePack } from './shared';
import { SectionTitle, FieldNote } from '../ui/fields';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { cn } from '../ui/cn';

/** 清单 · 干涉面板：自检问题、开孔冲突、包到仓壁六向余量、电芯干涉对 */
export function OutlinePanel(): React.ReactElement {
  const { der, pd } = usePack();
  const st = useStore();

  const clearances: { k: string; v: number }[] = [
    { k: '左', v: pd.clearance.left },
    { k: '右', v: pd.clearance.right },
    { k: '前', v: pd.clearance.front },
    { k: '后', v: pd.clearance.back },
    { k: '上', v: pd.clearance.top },
    { k: '下', v: pd.clearance.bottom },
  ];

  const pickCollision = (c: { ids?: string[]; aId: string; bId: string }): void => {
    const ids = c.ids ?? [c.aId, c.bId].filter((x) => x.includes(':')).map((x) => x.split(':')[1] as string);
    if (ids.length > 0) st.select(ids);
  };

  return (
    <div className="dp-panel">
      <SectionTitle>自检结果</SectionTitle>
      {der.problems.length === 0 ? (
        <FieldNote tone="ok">✓ 干涉 / 容纳 / 拓扑自检均通过</FieldNote>
      ) : (
        <ul className="dp-issues">
          {der.problems.slice(0, 12).map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}

      <SectionTitle>包到仓壁余量</SectionTitle>
      <div className="dp-clr-row">
        {clearances.map((c) => (
          <span key={c.k} className={cn('dp-clr', c.v < 0 && 'bad', c.v >= 0 && c.v < 1 && 'warn')}>
            <i>{c.k}</i>
            {Math.round(c.v * 10) / 10}
          </span>
        ))}
      </div>

      {der.holes.issues.length > 0 ? (
        <>
          <SectionTitle>开孔冲突</SectionTitle>
          <div className="dp-list">
            {der.holes.issues.slice(0, 10).map((h) => (
              <div key={h.key} className="dp-list-item">
                <Badge variant={h.sev === 'bad' ? 'bad' : 'warn'} className="dp-list-dot" />
                <div className="dp-list-main">
                  <b>{h.text}</b>
                  {h.area ? <em>重叠 {Math.round(h.area * 10) / 10} mm²</em> : null}
                </div>
              </div>
            ))}
          </div>
        </>
      ) : null}

      {der.collisions.length > 0 ? (
        <>
          <SectionTitle>电芯干涉（{der.collisions.length}）</SectionTitle>
          <div className="dp-row-actions">
            <Button variant="ghost" size="sm" onClick={() => st.fixCollisions()}>
              一键消除干涉
            </Button>
          </div>
          <div className="dp-list">
            {der.collisions.slice(0, 10).map((c, i) => (
              <button key={`${c.aId}-${c.bId}-${i}`} type="button" className="dp-colli-row" onClick={() => pickCollision(c)}>
                <span>
                  {c.aLabel} ↔ {c.bLabel}
                  {c.ids && c.ids.length > 1 ? `（${c.ids.length} 颗）` : ''}
                </span>
                <b>{c.overlap}mm</b>
              </button>
            ))}
            {der.collisions.length > 10 ? <div className="dp-note">… 另有 {der.collisions.length - 10} 处</div> : null}
          </div>
          <FieldNote>点任意一条 → 视口里把这两颗电芯描红并把镜头推过去；「一键消除」按最大穿透量加间隙重排，超出部分自动扩箱。</FieldNote>
        </>
      ) : null}
    </div>
  );
}
