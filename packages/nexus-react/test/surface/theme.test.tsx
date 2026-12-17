import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { A2UIRuntime } from '@nexus-ui/core';
import type { SurfaceViewSnapshot } from '@nexus-ui/core';
import { A2UIPreview, A2UIProvider, A2UISurface } from '../../src';

/**
 * 主题变量写在根节点上（DESIGN D18）。品牌归宿主：Agent 的主色默认不生效，宿主用
 * `allowAgentTheme` 显式授权后才写。四条声明各有证伪：
 * - 默认不生效：不写变量，也不订阅 surface 状态；授权后生效，收回授权即撤下。
 * - 授权时只读已提交视图的 theme：候选与预览各写各的根节点，删除后根节点消失。
 * - 渲染层对 primaryColor 再做一次门控：宿主没声明 theme schema 时，不合法的值能过准入，
 *   但不会进入样式。
 * - 主题跟得上视图：恢复视图只换主题、组件不变时，变量也要换。
 */

afterEach(cleanup);

function viewOf(surfaceId: string, theme?: Record<string, unknown>): SurfaceViewSnapshot {
  return {
    surfaceId,
    catalogId: 'basic',
    components: [
      {
        id: 'root',
        component: 'Button',
        child: 'label',
        variant: 'primary',
        action: { event: { name: 'submit', context: {} } },
      },
      { id: 'label', component: 'Text', text: surfaceId },
    ],
    dataModel: {},
    ...(theme === undefined ? {} : { theme }),
  };
}

const surfaceRoot = (container: HTMLElement, surfaceId: string) =>
  container.querySelector(`.nexus-surface[data-surface-id="${surfaceId}"]`);

/** 根节点上由主题写出的三个变量；没有写入时是空串，方便与「一个都没写」对照。 */
function themeVarsOf(element: Element | null): string | null {
  if (element === null) return null;
  return ['--nexus-primary-color', '--nexus-on-primary-color', '--nexus-primary-soft-color']
    .map((name) => (element as HTMLElement).style.getPropertyValue(name))
    .join(' | ');
}

const NO_VARIABLES = ' |  | ';
const TEAL = '#0f766e | #ffffff | rgba(15, 118, 110, 0.16)';
const LIGHT_BLUE = '#4a90d9 | #111827 | rgba(74, 144, 217, 0.16)';

/** 宿主已授权 Agent 主题的树：「授权后」的用例都走这里。 */
function tree(runtime: A2UIRuntime, ...surfaceIds: string[]) {
  return grantedTree(runtime, true, ...surfaceIds);
}

function grantedTree(runtime: A2UIRuntime, allowAgentTheme: boolean, ...surfaceIds: string[]) {
  return createElement(
    A2UIProvider,
    { runtime, allowAgentTheme },
    ...surfaceIds.map((surfaceId) => createElement(A2UISurface, { key: surfaceId, surfaceId })),
  );
}

describe('品牌归宿主：Agent 的主色默认不生效', () => {
  it('没有授权时不写变量，也不订阅 surface 状态，根节点没有 style', () => {
    const runtime = new A2UIRuntime();
    runtime.restoreSurfaceView(viewOf('a', { primaryColor: '#0f766e' }));
    const subscribeSurface = vi.spyOn(runtime, 'subscribeSurface');
    const { container } = render(grantedTree(runtime, false, 'a'));
    expect(themeVarsOf(surfaceRoot(container, 'a'))).toBe(NO_VARIABLES);
    expect(surfaceRoot(container, 'a')?.hasAttribute('style')).toBe(false);
    expect(subscribeSurface).not.toHaveBeenCalled();
  });

  it('授权后生效，收回授权即撤下；开关切换不重建 runtime 也不丢视图', () => {
    const runtime = new A2UIRuntime();
    runtime.restoreSurfaceView(viewOf('a', { primaryColor: '#0f766e' }));
    const result = render(grantedTree(runtime, false, 'a'));
    expect(themeVarsOf(surfaceRoot(result.container, 'a'))).toBe(NO_VARIABLES);

    result.rerender(grantedTree(runtime, true, 'a'));
    expect(themeVarsOf(surfaceRoot(result.container, 'a'))).toBe(TEAL);

    result.rerender(grantedTree(runtime, false, 'a'));
    expect(themeVarsOf(surfaceRoot(result.container, 'a'))).toBe(NO_VARIABLES);
    expect(runtime.getSurfaceView('a')).toBeDefined();
  });

  it('授权后 surface 后到也跟得上；另一个没有 theme 的 surface 不受影响', () => {
    const runtime = new A2UIRuntime();
    runtime.restoreSurfaceView(viewOf('b'));
    const { container } = render(grantedTree(runtime, true, 'a', 'b'));
    act(() => {
      runtime.push(
        `${JSON.stringify({
          version: 'v0.9',
          createSurface: {
            surfaceId: 'a',
            catalogId: 'basic',
            theme: { primaryColor: '#0f766e' },
          },
        })}\n${JSON.stringify({
          version: 'v0.9',
          updateComponents: {
            surfaceId: 'a',
            components: [{ id: 'root', component: 'Text', text: 'hi' }],
          },
        })}\n`,
      );
    });
    expect(themeVarsOf(surfaceRoot(container, 'a'))).toBe(TEAL);
    expect(themeVarsOf(surfaceRoot(container, 'b'))).toBe(NO_VARIABLES);
  });
});

describe('宿主授权后：A2UISurface 根节点上的主题变量', () => {
  it('theme.primaryColor 换算成三个变量写在根节点上；没有 theme 的 surface 一个都不写', () => {
    const runtime = new A2UIRuntime();
    runtime.restoreSurfaceView(viewOf('a', { primaryColor: '#0f766e' }));
    runtime.restoreSurfaceView(viewOf('b'));
    const { container } = render(tree(runtime, 'a', 'b'));
    expect(themeVarsOf(surfaceRoot(container, 'a'))).toBe(TEAL);
    expect(themeVarsOf(surfaceRoot(container, 'b'))).toBe(NO_VARIABLES);
  });

  it('两个 surface 各用各的主题；变量只在根节点上，子树靠 CSS 继承', () => {
    const runtime = new A2UIRuntime();
    runtime.restoreSurfaceView(viewOf('a', { primaryColor: '#0f766e' }));
    runtime.restoreSurfaceView(viewOf('b', { primaryColor: '#4a90d9' }));
    const { container } = render(tree(runtime, 'a', 'b'));
    expect(themeVarsOf(surfaceRoot(container, 'a'))).toBe(TEAL);
    expect(themeVarsOf(surfaceRoot(container, 'b'))).toBe(LIGHT_BLUE);
    const button = surfaceRoot(container, 'a')?.querySelector('button');
    expect(
      button === null || button === undefined
        ? 'missing'
        : button.style.getPropertyValue('--nexus-primary-color'),
    ).toBe('');
  });

  it('经协议消息创建的 surface 与恢复视图的结果相同；Surface 先挂载、surface 后创建也能跟上', () => {
    const runtime = new A2UIRuntime();
    const { container } = render(tree(runtime, 'a', 'b'));
    expect(surfaceRoot(container, 'a') === null).toBe(true);

    const line = (message: unknown) => `${JSON.stringify(message)}\n`;
    act(() => {
      runtime.push(
        line({
          version: 'v0.9',
          createSurface: { surfaceId: 'a', catalogId: 'basic', theme: { primaryColor: '#0f766e' } },
        }) +
          line({
            version: 'v0.9',
            updateComponents: {
              surfaceId: 'a',
              components: [{ id: 'root', component: 'Text', text: 'hi' }],
            },
          }),
      );
    });
    expect(themeVarsOf(surfaceRoot(container, 'a'))).toBe(TEAL);
    expect(surfaceRoot(container, 'b') === null).toBe(true);

    act(() => runtime.restoreSurfaceView(viewOf('b', { primaryColor: '#4a90d9' })));
    expect(themeVarsOf(surfaceRoot(container, 'b'))).toBe(LIGHT_BLUE);
    expect(themeVarsOf(surfaceRoot(container, 'a'))).toBe(TEAL);
  });

  it('宿主没声明 theme schema 时，不合法的 primaryColor 过了准入但渲染层不写；同一运行里合法的照常生效', () => {
    const runtime = new A2UIRuntime();
    runtime.restoreSurfaceView(viewOf('bad', { primaryColor: 'red' }));
    runtime.restoreSurfaceView(viewOf('good', { primaryColor: '#0f766e' }));
    // 前提：不合法的值确实到了渲染层，不是被准入挡住的。
    expect(runtime.getSurfaceView('bad')?.theme).toEqual({ primaryColor: 'red' });
    const { container } = render(tree(runtime, 'bad', 'good'));
    expect(themeVarsOf(surfaceRoot(container, 'bad'))).toBe(NO_VARIABLES);
    expect(themeVarsOf(surfaceRoot(container, 'good'))).toBe(TEAL);
  });

  it('恢复视图只换主题、组件不变时，根节点的变量跟着换；删除后根节点消失', () => {
    const runtime = new A2UIRuntime();
    runtime.restoreSurfaceView(viewOf('a', { primaryColor: '#0f766e' }));
    const { container } = render(tree(runtime, 'a'));
    expect(themeVarsOf(surfaceRoot(container, 'a'))).toBe(TEAL);

    act(() => runtime.restoreSurfaceView(viewOf('a', { primaryColor: '#4a90d9' })));
    expect(themeVarsOf(surfaceRoot(container, 'a'))).toBe(LIGHT_BLUE);

    act(() => runtime.restoreSurfaceView(viewOf('a')));
    expect(themeVarsOf(surfaceRoot(container, 'a'))).toBe(NO_VARIABLES);

    act(() => runtime.restoreSurfaceView(viewOf('a', { primaryColor: '#0f766e' })));
    expect(themeVarsOf(surfaceRoot(container, 'a'))).toBe(TEAL);
    act(() => runtime.removeSurfaceView('a'));
    expect(surfaceRoot(container, 'a') === null).toBe(true);
  });

  it('VNode 根不变、只有 theme 变了的时候，根节点的变量照样换', () => {
    // 渲染通知只跟 VNode 根走，theme 不在树里。runtime 的公开路径上换主题总伴随新的根，
    // 所以这里经 store 的视图替换原语造出「根没变、主题变了」，让主题订阅不靠那个巧合。
    const runtime = new A2UIRuntime();
    runtime.restoreSurfaceView(viewOf('a', { primaryColor: '#0f766e' }));
    const { container } = render(tree(runtime, 'a'));
    const rootBefore = runtime.getLastRoot('a');
    expect(themeVarsOf(surfaceRoot(container, 'a'))).toBe(TEAL);

    const state = runtime.store.getState();
    act(() => {
      state.replaceSurfaceView({
        surfaceId: 'a',
        catalogId: 'basic',
        components: state.componentsBySurface['a'],
        dataModel: state.dataModelBySurface['a'],
        theme: { primaryColor: '#4a90d9' },
      });
    });
    expect(runtime.getLastRoot('a') === rootBefore).toBe(true);
    expect(themeVarsOf(surfaceRoot(container, 'a'))).toBe(LIGHT_BLUE);
  });
});

describe('宿主授权后：A2UIPreview 根节点上的主题变量', () => {
  it('预览写候选自己的主题，与已提交的 surface 互不影响', () => {
    const runtime = new A2UIRuntime();
    runtime.restoreSurfaceView(viewOf('live', { primaryColor: '#0f766e' }));
    const { container } = render(
      createElement(
        A2UIProvider,
        { runtime, allowAgentTheme: true },
        createElement(A2UISurface, { surfaceId: 'live' }),
        createElement(A2UIPreview, {
          view: viewOf('candidate', { primaryColor: '#4a90d9' }),
          allowAgentTheme: true,
        }),
      ),
    );
    expect(themeVarsOf(container.querySelector('.nexus-preview'))).toBe(LIGHT_BLUE);
    expect(themeVarsOf(surfaceRoot(container, 'live'))).toBe(TEAL);
  });

  it('候选没有主题时不继承已提交 surface 的主题，反过来也一样', () => {
    const runtime = new A2UIRuntime();
    runtime.restoreSurfaceView(viewOf('live', { primaryColor: '#0f766e' }));
    const themed = render(
      createElement(
        A2UIProvider,
        { runtime, allowAgentTheme: true },
        createElement(A2UISurface, { surfaceId: 'live' }),
        createElement(A2UIPreview, { view: viewOf('candidate') }),
      ),
    );
    expect(themeVarsOf(themed.container.querySelector('.nexus-preview'))).toBe(NO_VARIABLES);
    expect(themeVarsOf(surfaceRoot(themed.container, 'live'))).toBe(TEAL);
    cleanup();

    const plain = new A2UIRuntime();
    plain.restoreSurfaceView(viewOf('live'));
    const other = render(
      createElement(
        A2UIProvider,
        { runtime: plain, allowAgentTheme: true },
        createElement(A2UISurface, { surfaceId: 'live' }),
        createElement(A2UIPreview, {
          view: viewOf('candidate', { primaryColor: '#4a90d9' }),
          allowAgentTheme: true,
        }),
      ),
    );
    expect(themeVarsOf(other.container.querySelector('.nexus-preview'))).toBe(LIGHT_BLUE);
    expect(themeVarsOf(surfaceRoot(other.container, 'live'))).toBe(NO_VARIABLES);
  });

  it('授权后候选里的不合法 primaryColor 不写', () => {
    const { container } = render(
      createElement(A2UIPreview, {
        view: viewOf('candidate', { primaryColor: '#fff' }),
        allowAgentTheme: true,
      }),
    );
    expect(themeVarsOf(container.querySelector('.nexus-preview'))).toBe(NO_VARIABLES);
  });

  it('没有授权时候选的主色不写；授权写在预览自己身上，不看 Provider', () => {
    const runtime = new A2UIRuntime();
    const granted = render(
      createElement(
        A2UIProvider,
        { runtime, allowAgentTheme: true },
        createElement(A2UIPreview, { view: viewOf('candidate', { primaryColor: '#0f766e' }) }),
      ),
    );
    expect(themeVarsOf(granted.container.querySelector('.nexus-preview'))).toBe(NO_VARIABLES);
    cleanup();

    const previewOnly = render(
      createElement(A2UIPreview, {
        view: viewOf('candidate', { primaryColor: '#0f766e' }),
        allowAgentTheme: true,
      }),
    );
    expect(themeVarsOf(previewOnly.container.querySelector('.nexus-preview'))).toBe(TEAL);
  });
});
