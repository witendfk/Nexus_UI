/**
 * @nexus-ui/react/surface —— A2UISurface（S4.2，DESIGN D7）。
 *
 * 按 surfaceId 独立订阅渲染输出，把 VNode 树渲染到宿主选择的位置；两个 Surface
 * 的状态、删除与生命周期互不影响（runtime 按 surfaceId 全维度隔离）。订阅在
 * 卸载时解除；挂载晚于渲染时补拉最近一次 VNode 根。
 *
 * 动作出口门控：`actionsEnabled` 为 false 时，Surface 在 renderer 的 action 回调统一门控，
 * 自定义事件同样不能进入 runtime；上下文同时提供可见禁用态。默认 true。
 */
import { createElement, useCallback, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { ReactRenderer } from '../renderer/index.js';
import { useA2UIContext } from '../provider/index.js';
import { themeVariables } from '../theme/index.js';
import type { RenderContext, RenderMap } from '../types/index.js';

export interface A2UISurfaceProps {
  surfaceId: string;
  /** 覆盖 Provider 的 renderMap（按 surface 定制渲染）。引用变更即时生效。 */
  renderMap?: RenderMap;
  /** 动作出口门控（S4.2）：false 时拦截该 surface 内全部 action 触发。默认 true。 */
  actionsEnabled?: boolean;
  /** 根元素 class（默认 `nexus-surface`，可叠加宿主样式）。 */
  className?: string;
  /** 单次渲染元素预算（与 renderer 预算同口径；默认 10000）。 */
  maxElements?: number;
}

export function A2UISurface({
  surfaceId,
  renderMap: surfaceRenderMap,
  actionsEnabled = true,
  className = 'nexus-surface',
  maxElements,
}: A2UISurfaceProps): ReactNode {
  const ctx = useA2UIContext();
  const subscribe = useCallback(
    (notify: () => void) => ctx.subscribeRender(surfaceId, notify),
    [ctx, surfaceId],
  );
  const getSnapshot = useCallback(() => ctx.getLastRoot(surfaceId), [ctx, surfaceId]);
  const root = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  // 主题（DESIGN D18）：品牌归宿主。Agent 在 `createSurface.theme` 里带的 `primaryColor`
  // 只在宿主以 `allowAgentTheme` 显式授权时读取，写在根节点上供子树继承；否则不订阅、
  // 不写。授权时单独订阅 surface 状态而不借渲染通知——渲染通知只跟 VNode 根走，theme
  // 不在树里，根不变而主题变了的视图替换不会触发它。候选与预览各写各的根节点，互不串色。
  const allowAgentTheme = ctx.allowAgentTheme;
  const subscribeTheme = useCallback(
    (notify: () => void) =>
      allowAgentTheme ? ctx.runtime.subscribeSurface(surfaceId, notify) : () => {},
    [ctx, surfaceId, allowAgentTheme],
  );
  const getThemeVariables = useCallback(
    () =>
      allowAgentTheme
        ? themeVariables(ctx.runtime.store.getState().surfaces[surfaceId]?.theme)
        : themeVariables(undefined),
    [ctx, surfaceId, allowAgentTheme],
  );
  const themeStyle = useSyncExternalStore(subscribeTheme, getThemeVariables, getThemeVariables);
  const renderContext = useMemo<RenderContext>(
    () => ({
      actionsEnabled,
      triggerAction: (id, sid) => {
        if (actionsEnabled && sid === surfaceId) ctx.triggerAction(id, sid);
      },
      setInputValue: (id, sid, property, value) =>
        sid === surfaceId && ctx.setInputValue(id, sid, property, value),
    }),
    [ctx, actionsEnabled, surfaceId],
  );

  // surface 级 renderMap 覆盖：按引用复用 ReactRenderer；未提供时走 Provider
  // 的 catalog 分派渲染。
  const surfaceRenderer = useMemo(
    () => (surfaceRenderMap ? new ReactRenderer(surfaceRenderMap) : null),
    [surfaceRenderMap],
  );

  if (root === null) return null;
  const elements =
    surfaceRenderer !== null
      ? surfaceRenderer.renderTree(root, renderContext, { maxElements })
      : ctx.renderTree(root, surfaceId, maxElements, renderContext);
  return createElement(
    'div',
    {
      className,
      'data-surface-id': surfaceId,
      'data-actions-disabled': !actionsEnabled,
      // 没有变量可写时不输出 style，根节点保持干净。
      style: Object.keys(themeStyle).length === 0 ? undefined : themeStyle,
    },
    elements,
  );
}
