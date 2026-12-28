import React from 'react';
import { DockviewReact } from 'dockview-react';
import type { DockviewApi, DockviewReadyEvent } from 'dockview-react';
import { Command, Search, X, PanelLeftOpen, Sun, Moon, Undo, Redo } from 'lucide-react';
import { DOCK_COMPONENTS } from './panels';
import { PANELS, PANEL_MAP } from './registry';
import type { PanelMeta } from './registry';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Badge } from './ui/badge';
import { Tooltip, TooltipProvider, TooltipTrigger, TooltipContent } from './ui/tooltip';
import { Menu, MenuTrigger, MenuContent,MenuLabel, MenuItem, MenuCheckItem, MenuSeparator } from './ui/menu';
import { cn } from './ui/cn';
import { useStore, DOC_STORAGE_KEY } from './doc/store';
import { useDerived } from './doc/derive';
import { toProject, fromProject } from './io/project';
import { readShare, unpackShare } from './io/shareLink';
import * as actions from './panels/exportActions';

/**
 * VSCode 式可停靠布局骨架原型。
 *  - 中间 DockviewReact 承载全部面板：可拖拽停靠、左右/上下分栏、标签并列、关闭、再打开；
 *  - studio 为主 3D 占位（唯一 WebGL），其余为占位表单 / 清单 / 2D 视图；
 *  - 布局状态序列化到 localStorage，刷新后恢复；
 *  - 面板关闭后可从活动条 / 顶栏「视图」菜单 / ⌘K 命令面板 / 主视口快捷 chip 四条路径找回。
 */

const STORAGE_KEY = 'dock.prototype.layout.v1';
const THEME_KEY = 'dock.prototype.theme.v1';

type Theme = 'dark' | 'light';

function initTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    /* 忽略 */
  }
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function addDefaultPanels(api: DockviewApi, studioParams: Record<string, unknown>): void {
  for (const meta of PANELS) {
    if (!meta.defaultOpen) continue;
    api.addPanel({
      id: meta.id,
      title: meta.title,
      component: meta.id,
      params: meta.id === 'studio' ? { ...meta.params, ...studioParams } : meta.params,
      position: meta.position,
      initialWidth: meta.initialWidth,
      initialHeight: meta.initialHeight,
      inactive: meta.id !== 'studio',
    });
  }
}

function openPanelIds(api: DockviewApi): string[] {
  return api.groups.flatMap((g) => g.panels.map((p) => p.id));
}

export function PrototypeShell(): React.ReactElement {
  const apiRef = React.useRef<DockviewApi | null>(null);
  const [openIds, setOpenIds] = React.useState<string[]>([]);
  const [activeId, setActiveId] = React.useState<string | undefined>(undefined);
  const [commandOpen, setCommandOpen] = React.useState(false);
  const [theme, setTheme] = React.useState<Theme>(initTheme);
  const [query, setQuery] = React.useState('');
  const commandInputRef = React.useRef<HTMLInputElement>(null);

  const docName = useStore((s) => s.doc.name) ?? '';
  const rename = useStore((s) => s.rename);
  const doc = useStore((s) => s.doc);
  const hint = useStore((s) => s.hint);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const der = useDerived();
  const elec = der.elec;
  const hasIssue = der.collisions.length > 0 || der.problems.length > 0;

  // 自动保存：工程变化后防抖 600ms 写回本地草稿
  React.useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        localStorage.setItem(DOC_STORAGE_KEY, toProject(doc));
      } catch {
        /* 配额溢出忽略 */
      }
    }, 600);
    return () => window.clearTimeout(id);
  }, [doc]);

  // 打开分享链接：解包片段并替换当前工程（合并型号库），随后清掉地址栏 hash
  React.useEffect(() => {
    const ref = readShare(window.location.hash);
    if (!ref) return;
    void (async () => {
      try {
        const json = await unpackShare(ref.payload);
        const d = fromProject(json);
        useStore.getState().replaceDoc(d);
        useStore.getState().mergeLibrary(d.library);
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch {
        /* 片段损坏则沿用本地草稿 */
      }
    })();
  }, []);

  // 主题同步到 <html> 的 .dark 类（craft 约定），保证 portal 到 body 的菜单 / 浮层也能拿到主题变量
  React.useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* 忽略 */
    }
  }, [theme]);

  const toggleTheme = React.useCallback((): void => {
    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  }, []);

  const persist = React.useCallback((api: DockviewApi): void => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(api.toJSON()));
    } catch {
      /* 配额不足等忽略 */
    }
  }, []);

  const refresh = React.useCallback((api: DockviewApi): void => {
    setOpenIds(openPanelIds(api));
    setActiveId(api.activePanel?.id);
  }, []);

  const togglePanel = React.useCallback((id: string): void => {
    const api = apiRef.current;
    if (!api) return;
    const existing = api.getPanel(id);
    if (existing) {
      existing.api.setActive();
      return;
    }
    const meta = PANEL_MAP[id];
    if (!meta) return;
    api.addPanel({
      id: meta.id,
      title: meta.title,
      component: meta.id,
      params: meta.params,
      position: meta.position,
      initialWidth: meta.initialWidth,
      initialHeight: meta.initialHeight,
    });
  }, []);

  /** 执行导出动作，结果提示落到状态栏 hint */
  const runAction = React.useCallback((fn: () => string | Promise<string>): void => {
    const push = (msg: string) => useStore.getState().setHint(msg);
    try {
      const r = fn();
      void Promise.resolve(r)
        .then(push)
        .catch((e: unknown) => push(e instanceof Error ? e.message : String(e)));
    } catch (e) {
      push(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const quickOpen = React.useCallback((): { id: string; title: string }[] => {
    const api = apiRef.current;
    if (!api) return [];
    return PANELS.filter((p) => p.id !== 'studio' && !api.getPanel(p.id)).map((p) => ({ id: p.id, title: p.title }));
  }, []);

  const attachStudioParams = React.useCallback(
    (api: DockviewApi): void => {
      const studio = api.getPanel('studio');
      studio?.api.updateParameters({ onOpen: togglePanel, quickOpen: quickOpen() });
    },
    [togglePanel, quickOpen],
  );

  const onReady = React.useCallback(
    (event: DockviewReadyEvent): void => {
      const api = event.api;
      apiRef.current = api;

      let restored = false;
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
          api.fromJSON(JSON.parse(saved) as never);
          restored = true;
        }
      } catch {
        restored = false;
      }
      if (!restored) addDefaultPanels(api, { onOpen: togglePanel, quickOpen: quickOpen() });
      attachStudioParams(api);
      refresh(api);

      api.onDidAddPanel(() => {
        refresh(api);
        attachStudioParams(api);
        persist(api);
      });
      api.onDidRemovePanel(() => {
        refresh(api);
        attachStudioParams(api);
        persist(api);
      });
      api.onDidActivePanelChange((event) => {
        setActiveId(event.panel?.id);
      });
    },
    [attachStudioParams, persist, quickOpen, refresh, togglePanel],
  );

  // ⌘K / Ctrl+K 唤起命令面板
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((v) => !v);
      }
      if (e.key === 'Escape') setCommandOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  React.useEffect(() => {
    if (commandOpen) {
      setQuery('');
      requestAnimationFrame(() => commandInputRef.current?.focus());
    }
  }, [commandOpen]);

  const groups = Array.from(new Set(PANELS.map((p) => p.group)));
  const filtered = PANELS.filter(
    (p) => !query.trim() || p.title.includes(query.trim()) || p.group.includes(query.trim()),
  );

  const openCount = openIds.length;

  const renderActivityButton = (p: PanelMeta): React.ReactElement => {
    const open = openIds.includes(p.id);
    const active = activeId === p.id;
    const Icon = p.icon;
    return (
      <Tooltip key={p.id}>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => togglePanel(p.id)}
            className={cn('dp-activity-btn', open && 'on', active && 'active')}
          >
            <Icon size={16} strokeWidth={1.75} />
            <em>{p.title}</em>
            <i className={cn('dp-state-dot', open && 'on')} />
          </button>
        </TooltipTrigger>
        <TooltipContent>
          {p.title} · {open ? '已打开' : '已关闭，点击打开'}
        </TooltipContent>
      </Tooltip>
    );
  };

  return (
    <TooltipProvider delayDuration={200}>
      <div className="dp-shell">
        <header className="dp-top">
          <div className="dp-brand">
            <span className="dp-logo" />
            <b>PACKFORGE</b>
            <em>Dock 布局原型</em>
          </div>
          <Input className="dp-title" value={docName} spellCheck={false} onChange={(e) => rename(e.target.value)} />
          <div className="dp-spacer" />

          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" onClick={undo} disabled={!canUndo} aria-label="撤销">
                <Undo size={15} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>撤销</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" onClick={redo} disabled={!canRedo} aria-label="重做">
                <Redo size={15} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>重做</TooltipContent>
          </Tooltip>

          <Menu>
            <MenuTrigger asChild>
              <Button variant="secondary" size="md">
                <PanelLeftOpen size={15} />
                视图
              </Button>
            </MenuTrigger>
            <MenuContent>
              {groups.map((g, gi) => (
                <React.Fragment key={g}>
                  {gi > 0 ? <MenuSeparator /> : null}
                  <MenuLabel>{g}</MenuLabel>
                  {PANELS.filter((p) => p.group === g).map((p) => (
                    <MenuCheckItem
                      key={p.id}
                      checked={openIds.includes(p.id)}
                      onCheckedChange={() => togglePanel(p.id)}
                    >
                      <p.icon size={14} />
                      <span>{p.title}</span>
                    </MenuCheckItem>
                  ))}
                </React.Fragment>
              ))}
            </MenuContent>
          </Menu>

          <Button variant="secondary" onClick={() => setCommandOpen(true)}>
            <Command size={14} />
            命令
            <kbd className="dp-kbd">⌘K</kbd>
          </Button>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label="切换深浅主题">
                {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}</TooltipContent>
          </Tooltip>
          <Button variant="ghost" onClick={() => runAction(actions.saveProject)}>保存</Button>
          <Menu>
            <MenuTrigger asChild>
              <Button variant="primary">导出</Button>
            </MenuTrigger>
            <MenuContent>
              <MenuLabel>图纸</MenuLabel>
              <MenuItem onSelect={() => runAction(actions.exportDxf)}>箱体展开图 DXF</MenuItem>
              <MenuItem onSelect={() => runAction(actions.exportBom)}>物料清单 BOM（CSV）</MenuItem>
              <MenuItem onSelect={() => runAction(actions.exportWiring)}>接线示意图 SVG</MenuItem>
              <MenuItem onSelect={() => runAction(actions.exportPrint)}>铜排下料纸样 HTML</MenuItem>
              <MenuItem onSelect={() => runAction(actions.exportReport)}>工程报告（HTML / PDF）</MenuItem>
              <MenuSeparator />
              <MenuLabel>模型</MenuLabel>
              <MenuItem onSelect={() => runAction(() => actions.exportMesh('stl'))}>整机 STL</MenuItem>
              <MenuItem onSelect={() => runAction(() => actions.exportMesh('glb'))}>整机 GLB</MenuItem>
              <MenuItem onSelect={() => runAction(actions.exportStep)}>整机 STEP</MenuItem>
              <MenuItem onSelect={() => runAction(actions.exportPartsZip)}>分件打包 ZIP（STL + DXF + BOM）</MenuItem>
              <MenuItem onSelect={() => runAction(actions.exportKit)}>出车间包 ZIP（全套交付件）</MenuItem>
              <MenuSeparator />
              <MenuLabel>影像</MenuLabel>
              <MenuItem onSelect={() => runAction(actions.exportShot)}>当前视角截图 PNG</MenuItem>
              <MenuItem onSelect={() => runAction(actions.exportVideo)}>装配动画视频</MenuItem>
              <MenuItem onSelect={() => runAction(actions.exportGif)}>装配动画 GIF</MenuItem>
              <MenuSeparator />
              <MenuLabel>分享</MenuLabel>
              <MenuItem onSelect={() => runAction(() => actions.shareProject(false))}>生成可编辑分享链接</MenuItem>
              <MenuItem onSelect={() => runAction(() => actions.shareProject(true))}>生成只读链接（给客户看）</MenuItem>
            </MenuContent>
          </Menu>
        </header>

        <div className="dp-body">
          <nav className="dp-activity" aria-label="面板入口">
            {groups.map((group) => (
              <div key={group} className="dp-activity-group">
                <span className="dp-activity-label">{group}</span>
                {PANELS.filter((p) => p.group === group).map(renderActivityButton)}
              </div>
            ))}
          </nav>

          <section className="dp-main">
            <DockviewReact
              className="dp-dockview"
              components={DOCK_COMPONENTS}
              onReady={onReady}
              singleTabMode="default"
            />
          </section>
        </div>

        <footer className="dp-status">
          <span className="dp-status-left">
            <i className={cn('dp-status-dot', hasIssue ? 'bad' : 'ok')} />
            {hint || `就绪 · 已打开 ${openCount} 个面板`}
          </span>
          <div className="dp-spacer" />
          <span>{elec.cellCount} 芯</span>
          <i className="dp-sep" />
          <span>{elec.series}S{elec.parallel}P</span>
          <i className="dp-sep" />
          <span>{elec.voltage.toFixed(1)}V</span>
          <i className="dp-sep" />
          <span>{elec.capacityAh}Ah</span>
          <i className="dp-sep" />
          <span>{elec.energyKwh.toFixed(2)} kWh</span>
          <i className="dp-sep" />
          <Badge variant={hasIssue ? 'bad' : 'ok'}>{hasIssue ? '有干涉 / 问题' : '无干涉'}</Badge>
        </footer>
      </div>

      {/* ⌘K 命令面板：第二/第三找回入口 */}
      {commandOpen ? (
        <div className="dp-cmd-mask" onClick={() => setCommandOpen(false)}>
          <div className="dp-cmd" onClick={(e) => e.stopPropagation()}>
            <div className="dp-cmd-head">
              <Search size={15} className="dp-cmd-search" />
              <Input
                ref={commandInputRef}
                className="dp-cmd-input"
                placeholder="搜索面板…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button type="button" className="dp-cmd-close" onClick={() => setCommandOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="dp-cmd-list">
              {filtered.length === 0 ? (
                <div className="dp-empty">没有匹配「{query}」的面板</div>
              ) : (
                filtered.map((p) => {
                  const open = openIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className="dp-cmd-item"
                      onClick={() => {
                        togglePanel(p.id);
                        setCommandOpen(false);
                      }}
                    >
                      <p.icon size={15} />
                      <span className="dp-cmd-title">{p.title}</span>
                      <span className="dp-cmd-group">{p.group}</span>
                      {open ? <Badge variant="accent">已开</Badge> : <Badge>关闭</Badge>}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : null}
    </TooltipProvider>
  );
}
