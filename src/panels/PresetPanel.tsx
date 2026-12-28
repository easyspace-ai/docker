import React from 'react';
import { useStore } from '../doc/store';
import {
  PRESET_FIELDS,
  ALL_PRESET_FIELDS,
  PRESET_FIELD_LABEL,
  presetFields,
} from '../domain/preset';
import type { PresetField } from '../doc/types';
import { SectionTitle, FieldNote } from '../ui/fields';
import { Input } from '../ui/input';
import { Button } from '../ui/button';
import { cn } from '../ui/cn';

/** 预设面板：保存当前包 / 整项目配置，一键套用、批量应用与删除 */
export function PresetPanel(): React.ReactElement {
  const st = useStore();
  const presets = st.presets;

  const [name, setName] = React.useState('');
  const [group, setGroup] = React.useState('');
  const [picked, setPicked] = React.useState<PresetField[]>([...ALL_PRESET_FIELDS]);
  const [checked, setChecked] = React.useState<string[]>([]);

  const toggleField = (f: PresetField): void => {
    setPicked((cur) => (cur.includes(f) ? cur.filter((x) => x !== f) : [...cur, f]));
  };

  const save = (scope: 'pack' | 'project'): void => {
    if (picked.length === 0) return;
 st.savePreset(name.trim(), scope, group.trim(), picked);
    setName('');
  };

  const toggleAll = (): void => {
    setChecked((cur) => (cur.length === presets.length ? [] : presets.map((p) => p.id)));
  };

  const grouped = React.useMemo(() => {
    const map = new Map<string, typeof presets>();
    for (const p of presets) {
      const g = p.group || '默认';
      const list = map.get(g);
      if (list) list.push(p);
      else map.set(g, [p]);
    }
    return [...map.entries()];
  }, [presets]);

  return (
    <div className="dp-panel">
      <SectionTitle>保存预设</SectionTitle>
      <div className="dp-rows">
        <Input placeholder="预设名称" value={name} onChange={(e) => setName(e.target.value)} />
        <Input placeholder="分组（可选，如 12S1P / 小包）" value={group} onChange={(e) => setGroup(e.target.value)} />
      </div>

      <div className="dp-chip-head">
        <span>存 / 应用的参数</span>
        <button
          type="button"
 className="dp-chip-mini"
          onClick={() => setPicked(picked.length === ALL_PRESET_FIELDS.length ? [] : [...ALL_PRESET_FIELDS])}
        >
          {picked.length === ALL_PRESET_FIELDS.length ? '全不选' : '全选'}
        </button>
      </div>
      <div className="dp-chip-row">
        {PRESET_FIELDS.map((f) => (
          <button
            key={f.key}
            type="button"
            title={f.hint}
            className={cn('dp-chip', picked.includes(f.key) && 'on')}
            onClick={() => toggleField(f.key)}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="dp-row-actions">
        <Button variant="secondary" size="sm" disabled={picked.length === 0} onClick={() => save('pack')}>
          存当前包
        </Button>
        <Button variant="primary" size="sm" disabled={picked.length === 0} onClick={() => save('project')}>
          存整个项目
        </Button>
      </div>
      <FieldNote>勾选的组既决定「存哪些参数」，也决定「应用时只覆盖哪些」；只勾「排布」就是换排布方案，箱体与开孔不动。</FieldNote>

      {presets.length > 0 ? (
        <div className="dp-row-actions">
          <span className="dp-muted">已选 {checked.length}</span>
          <button type="button" className="dp-chip-mini" onClick={toggleAll}>
            {checked.length === presets.length ? '全不选' : '全选'}
          </button>
          <Button size="sm" variant="secondary" disabled={checked.length === 0} onClick={() => st.applyPresets(checked)}>
            批量应用
          </Button>
          <Button size="sm" variant="danger" disabled={checked.length === 0} onClick={() => { st.removePresets(checked); setChecked([]); }}>
            批量删除
          </Button>
        </div>
      ) : null}

      <SectionTitle>已存预设（{presets.length}）</SectionTitle>
      {grouped.length === 0 ? (
        <div className="dp-empty">存一套配置，下次一键套用</div>
      ) : (
        <div className="dp-preset-list">
          {grouped.map(([g, list]) => (
            <div key={g}>
              <div className="dp-preset-group">{g}</div>
              {list.map((p) => (
                <div key={p.id} className="dp-preset-row">
                  <input
                    type="checkbox"
                    checked={checked.includes(p.id)}
                    onChange={(e) => setChecked(e.target.checked ? [...checked, p.id] : checked.filter((x) => x !== p.id))}
                  />
                  <span className="dp-preset-name" title={p.name}>
                    {p.name}
                    <em className="dp-preset-scope">{p.scope === 'project' ? '整项目' : '单包'}</em>
                    <em className="dp-preset-tags">
                      {presetFields(p).length === ALL_PRESET_FIELDS.length
                        ? '全部参数'
                        : presetFields(p).map((f) => PRESET_FIELD_LABEL[f]).join('·')}
                    </em>
                  </span>
                  <Button size="sm" variant="secondary" onClick={() => st.applyPreset(p.id)}>
                    应用
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => st.removePreset(p.id)}>
                    ×
                  </Button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
