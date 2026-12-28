# Dock 布局原型（PackForge）

VSCode 式可停靠布局骨架原型：基于 Dockview + React 18 + Tailwind v4，验证面板可停靠、分栏、标签并列、关闭与找回的交互与视觉体系。

## 技术栈

- React 18.3 + TypeScript
- Vite 6
- Dockview 8.11（dockview-react）
- Tailwind CSS v4（theme + utilities，不引 preflight）
- Radix UI：Dropdown Menu / Select / Switch / Tooltip
- lucide-react 图标
- class-variance-authority + clsx + tailwind-merge

## 开发

```bash
npm install
npm run dev      # http://127.0.0.1:5178/
npm run build    # tsc --noEmit && vite build，产物在 dist/
npm run preview  # 预览构建产物
```

## 目录结构

```
src/
  main.tsx        # 入口，挂载 PrototypeShell
  prototype.tsx   # 主壳：顶栏 / 活动条 / DockviewReact / 状态栏 / ⌘K 命令面板 / 主题
  panels.tsx      # 各占位面板组件（表单 / 清单 / 视图）
  registry.tsx    # 面板注册表（元信息、图标、占位行数据）
  dock.css        # 聚合样式：Tailwind theme/utilities + tokens + base
  styles/
    tokens.css    # 设计 token（色板 / 表面 / 文字 / 圆角 / 阴影 / 动效）
    base.css      # 基础件材质与状态叠加
  ui/             # 基础控件：Button / Input / Select / Switch / Badge / Menu / Tooltip / cn
```

## 布局要点

- 中间 Dockview 承载全部面板：拖拽停靠、左右/上下分栏、标签并列、关闭、再打开；
- 布局状态序列化到 localStorage（`dock.prototype.layout.v1`），刷新后恢复；
- 面板关闭后可从四条路径找回：左侧活动条、顶栏「视图」菜单、⌘K 命令面板、主视口快捷 chip；
- 深/浅双主题，主题偏好存 localStorage（`dock.prototype.theme.v1`）。

> 当前为视觉与交互骨架，表单/清单/2D 视图均为占位数据，未接真实业务。
