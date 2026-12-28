import React from 'react';
import { Viewport, type GizmoDir } from './Viewport';
import { registerViewport } from './viewportBridge';
import { useStore } from '../doc/store';
import { derive } from '../doc/derive';
import { loadRef } from '../io/refStore';

/**
 * 主 3D 视口：封装 Three.js Viewport 实例生命周期，
 * hooks 回调桥接到全局 store，store 变化再同步回视口。
 * 这是唯一 WebGL 上下文，不可在第二个面板里再实例化。
 */
export function StudioViewport(): React.ReactElement {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const vpRef = React.useRef<Viewport | null>(null);
  const fittedRef = React.useRef(false);

  React.useEffect(() => {
    if (!hostRef.current) return;

    const vp = new Viewport(hostRef.current, {
      onSelect: (ids) => useStore.getState().select(ids),

      onMove: (ids, delta) => {
        useStore.getState().commit((d) => {
          const set2 = new Set(ids);
 for (const p of d.packs) {
            for (const c of p.cells) {
              if (!set2.has(c.id)) continue;
              c.pos[0] += delta[0];
              c.pos[1] += delta[1];
              c.pos[2] += delta[2];
            }
          }
        }, '移动电芯');
      },

      onArray: (dir: GizmoDir, n) => {
        const st = useStore.getState();
 if (dir === 'y+') {
          st.arrayUp(n);
          setTimeout(() => vpRef.current?.fitView(), 80);
        } else {
          st.duplicateAlong(dir[0] === 'x' ? 'x' : 'z', n, dir[1] === '-' ? -1 : 1);
        }
      },

      onArrayGrid: (cols, rows) => {
        useStore.getState().resizeGrid(cols, rows);
      },

      onBmsDrag: (phase, patch) => {
        if (phase !== 'commit' || !patch) return;
        useStore.getState().setBms(
          { auto: false, panel: patch.panel, uv: patch.uv },
          '拖动保护板',
        );
      },

      onHint: (s) => useStore.getState().setHint(s),

      onPickPole: (ref) => {
        const st = useStore.getState();
        if (!st.wireFrom) {
          st.setWireFrom(ref);
          st.setHint('已选一个端子，再点另一颗电芯的端子完成连接');
          return;
        }
        if (st.wireFrom.cellId === ref.cellId) {
          st.setWireFrom(null);
          st.setHint('已取消接线');
          return;
        }
        st.addManualEdge(st.wireFrom, ref);
        st.setWireFrom(null);
        st.setHint('已手动建立一条连接');
      },

      onWallDrag: (phase, patch) => {
        const st = useStore.getState();
        if (phase === 'begin') st.beginEncDrag();
        else if (phase === 'preview') st.previewEnc(patch ?? {});
        else st.endEncDrag(patch ?? {});
      },

      onMeasure: (mm) => useStore.getState().setHint(`测量距离 ${mm} mm`),

      onDeleteBar: (barId) => {
        useStore.getState().removeBar(barId);
        useStore.getState().setHint('已删除该连接片（可在面板恢复全部走线）');
      },

      onPanelDrag: (phase, patch) => {
        if (!patch) return;
        if (phase !== 'commit') return;
        const st = useStore.getState();
        if (patch.kind === 'cut') st.updateCutout(patch.id, { uv: patch.uv }, '移动开孔');
        else st.updatePart(patch.id, { uv: patch.uv }, '移动元器件');
      },
    });

    vpRef.current = vp;
    registerViewport(vp);
    const st = useStore.getState();
    vp.setDoc(st.doc, derive(st.doc));
    vp.setSelection(st.selected);
    vp.setWireMode(st.mode === 'wire');
    vp.setMeasureMode(st.mode === 'measure');
    vp.setWireFrom(st.wireFrom);
    vp.setShowCutFrames(st.doc.view.showCuts !== false);
    vp.setShowAids(st.doc.view.showAids !== false);
    vp.setExplode(st.doc.view.explode);
    fittedRef.current = true;
    setTimeout(() => vp.fitView(), 60);

    // 参考件从 IndexedDB 恢复（刷新后自动挂回，不必重新解析 STEP）
    void loadRef()
      .then(async (rec) => {
        if (!rec) return;
        const v = vpRef.current;
        if (!v) return;
        const r = await v.importReferenceGLB(rec.glb, rec.meta.name);
        if (r) v.setReferenceScale(rec.meta.scale || 1);
      })
      .catch(() => undefined);

    const unsub = useStore.subscribe((s, prev) => {
      const v = vpRef.current;
      if (!v) return;
      if (s.doc !== prev.doc) {
        v.setDoc(s.doc, derive(s.doc));
        v.setExplode(s.doc.view.explode);
        v.setShowCutFrames(s.doc.view.showCuts !== false);
        v.setShowAids(s.doc.view.showAids !== false);
        if (s.doc.packs.length !== prev.doc.packs.length) v.fitView();
      }
      if (s.selected !== prev.selected) v.setSelection(s.selected);
      if (s.mode !== prev.mode) {
        v.setWireMode(s.mode === 'wire');
        v.setMeasureMode(s.mode === 'measure');
      }
      if (s.wireFrom !== prev.wireFrom) v.setWireFrom(s.wireFrom);
    });

    const ro = new ResizeObserver(() => {
      vp.resize();
      if (!fittedRef.current) {
        vp.fitView();
        fittedRef.current = true;
      }
    });
    ro.observe(hostRef.current);

    return () => {
      ro.disconnect();
      unsub();
      vp.dispose();
      registerViewport(null);
      vpRef.current = null;
    };
  }, []);

  return <div className="vp-host" ref={hostRef} />;
}
