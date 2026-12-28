import React from 'react';
import { useStore } from '../doc/store';
import { getViewport } from '../view/viewportBridge';
import { saveRef, clearRef } from '../io/refStore';
import { SectionTitle, FieldNote } from '../ui/fields';
import { Button } from '../ui/button';
import { Kv } from './shared';

/** 参考件对位面板：导入 STEP/STL/OBJ/GLB 作外形参照，IndexedDB 持久化 */
export function ReferencePanel(): React.ReactElement {
  const st = useStore();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [info, setInfo] = React.useState<{ name: string; size: [number, number, number] } | null>(null);
  const [busy, setBusy] = React.useState('');

  React.useEffect(() => {
    const vp = getViewport();
    const size = vp?.getReferenceSize();
    if (size) setInfo({ name: '参考件', size });
  }, []);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const vp = getViewport();
    if (!vp) return;
    setBusy('正在解析参考件…');
    st.setHint('正在解析参考件…');
    try {
      const res = await vp.loadReference(file);
      if (!res) {
        setBusy('');
        st.setHint('参考件解析失败（支持 glb/gltf/stl/obj/step）');
        return;
      }
      const glb = await vp.exportReferenceGLB();
      if (glb) await saveRef(glb, { name: res.name, scale: 1 });
      setInfo({ name: res.name, size: res.size });
      setBusy('');
      st.setHint(`参考件已载入：${res.name} ${Math.round(res.size[0])}×${Math.round(res.size[1])}×${Math.round(res.size[2])} mm`);
    } catch (err) {
      setBusy('');
      st.setHint(`参考件解析失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const onClear = async (): Promise<void> => {
    getViewport()?.clearReference();
    await clearRef();
    setInfo(null);
    st.setHint('已移除参考件');
  };

  return (
    <div className="dp-panel">
      <SectionTitle>对位参考件</SectionTitle>
      <FieldNote>导入 STEP / STL / OBJ / GLB 作为外形对位参照，不参与电气与清单计算。</FieldNote>
      <div className="dp-row-actions">
        <Button variant="secondary" size="sm" disabled={!!busy} onClick={() => fileRef.current?.click()}>
          选择参考件文件
        </Button>
        {info ? (
          <Button variant="danger" size="sm" onClick={() => void onClear()}>
            移除
          </Button>
        ) : null}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".step,.stp,.stl,.obj,.glb,.gltf"
        style={{ display: 'none' }}
        onChange={(e) => void onFile(e)}
      />
      {busy ? <FieldNote tone="warn">{busy}</FieldNote> : null}
      {info ? (
        <Kv
          items={[
            { k: '名称', v: info.name },
            { k: '尺寸', v: `${Math.round(info.size[0])} × ${Math.round(info.size[1])} × ${Math.round(info.size[2])} mm` },
          ]}
        />
      ) : (
        <div className="dp-empty">尚未导入参考件</div>
      )}
    </div>
  );
}
