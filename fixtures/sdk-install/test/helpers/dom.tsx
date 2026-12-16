/**
 * React 驱动工具：在 jsdom 里渲染宿主页面、模拟用户输入与点击。所有交互都包在 act 里，
 * React 的状态更新由真实的事件与会话回调触发——测试不直接改组件状态。
 *
 * 断言只比较字符串、数字等值，不要把页面上的 DOM 元素直接交给 assert：已挂载的元素上
 * 带着 React 的 fiber 属性，严格断言失败时 Node 为它生成错误信息会把堆撑爆，进程直接被
 * 杀掉——表现为“测试挂起几十秒后什么都没报”（2026-12-15 实测）。要判断“元素不在”，
 * 比较数量或布尔值。
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { ClientSession } from '@nexus-ui/client';
import { HostPage } from '../../src/browser/host.js';
import type { RunLog } from '../../src/browser/session.js';
import { createSession, delay } from './harness.js';
import type { SessionOptions } from './harness.js';

export interface MountedPage {
  container: HTMLElement;
  session: ClientSession;
  runLog: RunLog;
  unmount(): Promise<void>;
}

export async function mountHostPage(options: SessionOptions): Promise<MountedPage> {
  const container = document.createElement('div');
  document.body.append(container);
  const { session, runLog } = createSession(options);
  let root!: Root;
  await act(async () => {
    root = createRoot(container);
    root.render(<HostPage session={session} runLog={runLog} />);
  });
  return {
    container,
    session,
    runLog,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
      session.dispose();
    },
  };
}

/**
 * 等到条件成立。不能把整个等待包进一个 act：React 要等 act 回调返回才刷新期间排队的更新，
 * 基于页面的条件会永远等不到。等待期间由真实的异步 I/O 推动更新，所以暂时关掉“更新必须
 * 包在 act 里”的检查（否则每个网络回调都报一条警告），结束后恢复并用一次 act 收尾。
 * 条件在元素出现前抛错按“还没成立”处理，超时时把最后一次的错误一并报出。
 */
export async function waitFor(
  condition: () => boolean,
  what: string,
  timeoutMs = 5000,
): Promise<void> {
  const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  let lastError: unknown;
  try {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        if (condition()) break;
        lastError = undefined;
      } catch (error) {
        lastError = error;
      }
      if (Date.now() > deadline) {
        const detail =
          lastError === undefined
            ? ''
            : `（最后一次检查抛出：${lastError instanceof Error ? lastError.message : String(lastError)}）`;
        throw new Error(`等待超时：${what}${detail}`);
      }
      await delay(5);
    }
  } finally {
    environment.IS_REACT_ACT_ENVIRONMENT = previous;
  }
  await act(async () => {});
}

export function byTestId(container: ParentNode, testId: string): HTMLElement {
  const element = container.querySelector(`[data-testid="${testId}"]`);
  if (element === null) throw new Error(`页面上没有 data-testid="${testId}"`);
  return element as HTMLElement;
}

/** 页面上当前挂载的 surface（宿主布局里 `<section data-surface>` 的顺序）。 */
export function mountedSurfaceIds(container: ParentNode): string[] {
  return [...container.querySelectorAll<HTMLElement>('[data-surface]')].map(
    (item) => item.dataset.surface ?? '',
  );
}

export const textOf = (element: Element | null): string => (element?.textContent ?? '').trim();

function findButton(container: ParentNode, label: string): HTMLElement {
  const button = [...container.querySelectorAll('button')].find(
    (item) => (item.textContent ?? '').trim() === label,
  );
  if (button === undefined) throw new Error(`页面上没有按钮「${label}」`);
  return button as HTMLElement;
}

export async function click(element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

export async function clickButton(container: ParentNode, label: string): Promise<void> {
  await click(findButton(container, label));
}

/** 像用户输入一样改写受控输入框：先走原生 setter，再派发 input 事件。 */
export async function type(input: Element, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (setter === undefined) throw new Error('HTMLInputElement.prototype 没有 value setter');
    setter.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}

export async function toggle(checkbox: Element): Promise<void> {
  await click(checkbox);
}
