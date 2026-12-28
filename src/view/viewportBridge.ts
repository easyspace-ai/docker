import type { Viewport } from './Viewport';

/**
 * 视口实例桥接：StudioViewport 挂载时注册、卸载时注销；
 * 顶栏导出 / 截图 / 动画等需要视口句柄的动作从这里取，避免跨组件 prop 透传。
 */
let current: Viewport | null = null;

export function registerViewport(v: Viewport | null): void {
  current = v;
}

export function getViewport(): Viewport | null {
  return current;
}
