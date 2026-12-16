/**
 * 页面级用例的公共步骤：起宿主、挂页面、从页面上生成 surface、读运行结果。
 * 每条用例结束时核对页面控制台没有报错——事件处理器里抛出的异常不会让用例失败，
 * 只会表现为“页面没反应”。
 */
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { HostServerOptions } from '../../src/server/http.js';
import {
  byTestId,
  click,
  clickButton,
  mountHostPage,
  mountedSurfaceIds,
  textOf,
  waitFor,
} from './dom.js';
import type { MountedPage } from './dom.js';
import { pageErrors, resetPageConsole } from './dom-setup.js';
import { startHost } from './harness.js';
import type { RunningHost } from './harness.js';
import type { SessionTransport } from '@nexus-ui/client';

export { mountedSurfaceIds } from './dom.js';

export interface PageSetup {
  host: RunningHost;
  page: MountedPage;
}

/** 起宿主并挂上页面；用例结束时卸载页面、关服务，并核对页面控制台没有报错。 */
export async function setupPage(
  context: TestContext,
  options: HostServerOptions = {},
  session: { transport?: SessionTransport } = {},
): Promise<PageSetup> {
  resetPageConsole();
  const host = await startHost(options);
  const page = await mountHostPage({ host, ...session });
  context.after(async () => {
    await page.unmount();
    await host.close();
    assert.deepEqual(pageErrors(), [], '页面控制台不应有报错');
  });
  return { host, page };
}

export const statusOf = (page: MountedPage): string => textOf(byTestId(page.container, 'status'));

/** 页面报告了本次运行的结果（生成与 action 都写同一条状态）。 */
export const settled = (page: MountedPage): boolean =>
  /^(committed|failed|canceled|desync|ignored)/.test(statusOf(page));

export async function waitForRun(page: MountedPage, what: string): Promise<void> {
  await waitFor(() => settled(page), `运行结束（${what}）`);
}

export function section(container: ParentNode, surfaceId: string): HTMLElement {
  const element = container.querySelector(`[data-surface="${surfaceId}"]`);
  if (element === null) throw new Error(`页面上没有 surface ${surfaceId}`);
  return element as HTMLElement;
}

/** 经页面生成一个 surface：点按钮，等它渲染出来并提交；返回新挂载的 surfaceId。 */
export async function generateFromPage(
  page: MountedPage,
  buttonLabel: string,
  testId: string,
  what: string,
): Promise<string> {
  await clickButton(page.container, buttonLabel);
  await waitFor(
    () => page.container.querySelector(`[data-testid="${testId}"]`) !== null,
    `${what}渲染出来`,
  );
  await waitForRun(page, what);
  assert.equal(statusOf(page), 'committed');
  const surfaceId = mountedSurfaceIds(page.container).at(-1) ?? '';
  assert.ok(surfaceId !== '', `${what}应挂在布局里`);
  return surfaceId;
}

/** 页面上的自定义触发器（真实按钮）。 */
export const trigger = (page: MountedPage, testId: string): HTMLElement =>
  byTestId(page.container, testId);

/** 点页面上的输入框或按钮。 */
export const clickOn = (element: Element): Promise<void> => click(element);
