import { createElement, useMemo, type ReactNode } from 'react';
import { buildTree, type SurfaceViewSnapshot } from '@nexus-ui/core';
import { ReactRenderer } from '../renderer/index.js';
import { themeVariables } from '../theme/index.js';
import type { RenderContext, RenderMap } from '../types/index.js';

const readOnlyContext: RenderContext = Object.freeze({
  actionsEnabled: false,
  triggerAction: () => {},
  setInputValue: () => false,
});

export interface A2UIPreviewProps {
  /** 已经 runtime 准入的只读候选；允许组件尚未全部到达。 */
  view: SurfaceViewSnapshot;
  renderMap?: RenderMap;
  maxElements?: number;
  /**
   * 候选 `theme` 里的 `primaryColor` 是否生效（宿主显式授权，默认 false，同 Provider 的
   * `allowAgentTheme`）。预览不依赖 Provider，所以单独给。
   */
  allowAgentTheme?: boolean;
}

/** 纯展示，不订阅或写入 Provider/runtime，不授予输入或 action 资格。 */
export function A2UIPreview({
  view,
  renderMap,
  maxElements,
  allowAgentTheme = false,
}: A2UIPreviewProps): ReactNode {
  const renderer = useMemo(() => new ReactRenderer(renderMap), [renderMap]);
  const root = useMemo(
    () =>
      buildTree(
        Object.fromEntries(view.components.map((c) => [c.id, c])),
        view.surfaceId,
        view.dataModel,
      ),
    [view],
  );
  // 候选自己的主题写在预览根节点上（DESIGN D18）：预览看到的就是提交后的样子，且不影响
  // 已提交的 surface；宿主没有授权时不写。
  const themeStyle = allowAgentTheme ? themeVariables(view.theme) : themeVariables(undefined);
  return createElement(
    'fieldset',
    {
      className: 'nexus-preview',
      disabled: true,
      'aria-disabled': true,
      'aria-label': '界面预览',
      style: Object.keys(themeStyle).length === 0 ? undefined : themeStyle,
    },
    renderer.renderTree(root, readOnlyContext, { maxElements }),
  );
}
