import React from 'react';
import { useStore } from '../doc/store';
import { newId } from '../domain/layout';
import { rememberType, forgetType } from '../io/libStore';
import { NumRow, SelectRow, SectionTitle, FieldNote } from '../ui/fields';
import { Input } from '../ui/input';
import { Button } from '../ui/button';
import type { CellType } from '../doc/types';

const EMPTY: CellType = {
  id: '',
  form: 'prism',
  brand: '自定义',
  model: '新电芯',
  t: 72,
  w: 174,
  h: 207,
  capAh: 280,
  volt: 3.2,
  weight: 5.4,
  termShape: 'square',
  termSize: [30, 20],
  termGap: 80,
  termLayout: 'same-end',
  color: '#2f6fd0',
};

const FORM_OPTIONS = [
  { value: 'prism' as const, label: '方壳 / 大单体' },
  { value: 'cylinder' as const, label: '圆柱' },
  { value: 'pouch' as const, label: '软包' },
  { value: 'blade' as const, label: '刀片' },
];

/** 电芯型号库：选择 / 编辑 / 新增 / 删除型号参数 */
export function TypeLibraryPanel(): React.ReactElement {
  const st = useStore();
  const library = st.doc.library;
  const activeId = st.doc.activeId;
  const activePack = st.doc.packs.find((p) => p.id === activeId);
  const activeTypeId = activePack?.typeId;

  const [draft, setDraft] = React.useState<CellType>(() => {
    const cur = library.find((c) => c.id === activeTypeId);
    return cur ? JSON.parse(JSON.stringify(cur)) : { ...EMPTY };
  });

  const patch = (p: Partial<CellType>): void => setDraft((cur) => ({ ...cur, ...p }));

  // 库被外部改动（新增 / 删除）后， drafts 对齐到当前可用型号
  React.useEffect(() => {
    setDraft((draft0) => {
      const cur = library.find((c) => c.id === draft0.id);
      if (cur) return JSON.parse(JSON.stringify(cur));
      const first = library[0];
      return first ? JSON.parse(JSON.stringify(first)) : { ...EMPTY };
    });
  }, [library]);

  const isCyl = draft.form === 'cylinder';
  const used = library.filter((c) => st.doc.packs.some((p) => p.typeId === c.id));
  const inUse = draft.id ? used.some((u) => u.id === draft.id) : false;

  const onPick = (id: string): void => {
    const t = library.find((c) => c.id === id);
    if (t) setDraft(JSON.parse(JSON.stringify(t)));
  };

  const onForm = (v: CellType['form']): void => {
    if (v === 'cylinder') {
      patch({ form: v, t: draft.w, termShape: 'round', termGap: Math.min(draft.termGap || draft.w * 0.6, draft.w * 0.9) });
    } else {
      patch({ form: v });
    }
  };

  const save = (): void => {
    if (draft.id) {
      st.updateType({ ...draft, builtin: draft.builtin });
      rememberType({ ...draft, builtin: draft.builtin });
      st.setHint('型号已更新');
    } else {
      const created: CellType = { ...draft, id: newId('ct'), builtin: false };
      st.addType(created);
 rememberType(created);
      st.setTypeId(created.id);
      setDraft(JSON.parse(JSON.stringify(created)));
      st.setHint(`已新增型号 ${created.model}`);
    }
  };

  const addNew = (): void => {
    setDraft({ ...EMPTY, id: '' });
  };

  const remove = (): void => {
 if (!draft.id || inUse || library.length <= 1) return;
    const id = draft.id;
    st.removeType(id);
    forgetType(id);
    st.setHint('型号已删除');
  };

  return (
    <div className="dp-panel">
      <SectionTitle>型号选择</SectionTitle>
      <div className="dp-rows">
        <SelectRow
          label="现有型号"
          value={draft.id || library[0]?.id || ''}
          options={library.map((c) => ({ value: c.id, label: `${c.brand} ${c.model} · ${c.capAh}Ah` }))}
          onChange={onPick}
        />
      </div>

      <SectionTitle>参数</SectionTitle>
      <div className="dp-rows">
        <Input placeholder="品牌" value={draft.brand} onChange={(e) => patch({ brand: e.target.value })} />
        <Input placeholder="型号" value={draft.model} onChange={(e) => patch({ model: e.target.value })} />
        <SelectRow label="形态" value={draft.form} options={FORM_OPTIONS} onChange={onForm} />
        {isCyl ? (
          <NumRow label="直径" value={draft.w} min={10} max={100} unit="mm" onChange={(v) => patch({ w: v, t: v })} />
        ) : (
          <>
            <NumRow label="厚度 X" value={draft.t} min={10} max={200} unit="mm" onChange={(v) => patch({ t: v })} />
            <NumRow label="宽度 Z" value={draft.w} min={10} max={300} unit="mm" onChange={(v) => patch({ w: v })} />
          </>
        )}
        <NumRow label="高度 Y" value={draft.h} min={20} max={400} unit="mm" onChange={(v) => patch({ h: v })} />
        <NumRow label="容量" value={draft.capAh} min={1} max={600} unit="Ah" onChange={(v) => patch({ capAh: v })} />
        <NumRow label="电压" value={draft.volt} min={2} max={4} step={0.1} unit="V" onChange={(v) => patch({ volt: v })} />
        <NumRow label="重量" value={draft.weight} min={0.01} max={20} step={0.1} unit="kg" onChange={(v) => patch({ weight: v })} />
      </div>

      <SectionTitle>极柱</SectionTitle>
      <div className="dp-rows">
        <SelectRow
          label="形状"
          value={draft.termShape}
          options={[
            { value: 'square' as const, label: '方形' },
            { value: 'round' as const, label: '圆形' },
          ]}
          onChange={(v) => patch({ termShape: v })}
        />
        {draft.termShape === 'square' ? (
          <>
            <NumRow label="极柱长 X" value={draft.termSize[0]} min={2} max={60} unit="mm" onChange={(v) => patch({ termSize: [v, draft.termSize[1]] })} />
            <NumRow label="极柱宽 Z" value={draft.termSize[1]} min={2} max={60} unit="mm" onChange={(v) => patch({ termSize: [draft.termSize[0], v] })} />
          </>
        ) : (
          <NumRow label="极柱直径" value={draft.termSize[0]} min={2} max={60} unit="mm" onChange={(v) => patch({ termSize: [v, v] })} />
        )}
        <NumRow label="极柱间距" value={draft.termGap} min={0} max={200} unit="mm" onChange={(v) => patch({ termGap: v })} />
        <SelectRow
          label="布置"
          value={draft.termLayout ?? 'same-end'}
          options={[
            { value: 'same-end' as const, label: '同端并列' },
            { value: 'both-ends' as const, label: '一顶一底' },
          ]}
          onChange={(v) => patch({ termLayout: v })}
        />
      </div>

      <div className="dp-row-actions">
        <Button variant="primary" size="sm" onClick={save}>
          {draft.id ? '保存修改' : '新增型号'}
        </Button>
        <Button variant="secondary" size="sm" onClick={addNew}>
          清空新建
        </Button>
        <Button variant="danger" size="sm" disabled={!draft.id || inUse || library.length <= 1} onClick={remove}>
          删除
        </Button>
      </div>
      <FieldNote tone={inUse ? 'warn' : undefined}>
        {inUse ? '该型号正被电池包使用，不能删除' : '内置型号不可删除；新增型号会同时存入本机库。'}
      </FieldNote>
    </div>
  );
}
