import React from 'react';
import { useStore } from '../doc/store';
import { useDerived } from '../doc/derive';
import { activePack } from '../doc/defaults';
import type { Derived } from '../doc/derive';
import type { Doc, Pack } from '../doc/types';

/** 取当前文档实体 */
export function useDoc(): Doc {
  return useStore((s) => s.doc);
}

/** 当前激活包 + 派生结果（der.active 对应当前包） */
export function usePack(): { doc: Doc; der: Derived; pack: Pack; pd: Derived['active'] } {
  const doc = useDoc();
  const der = useDerived();
  const pack = activePack(doc);
  return { doc, der, pack, pd: der.active };
}

interface KvItem {
  k: string;
  v: React.ReactNode;
}

/** 只读键值汇总：两列，左标签次级色、右值强调 */
export function Kv({ items }: { items: KvItem[] }): React.ReactElement {
  return (
    <div className="dp-kv">
      {items.map((it, i) => (
        <div key={i} className="dp-kv-row">
          <span>{it.k}</span>
          <b>{it.v}</b>
        </div>
      ))}
    </div>
  );
}
