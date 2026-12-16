/**
 * 页面的会话装配：Catalog、契约 hash、transport 与 action 出口都在这里显式给出。
 * 页面入口和测试共用同一个工厂——测试走的就是页面走的那条装配，不另写一份。
 */
import { CatalogRegistry } from '@nexus-ui/core';
import type { ActionEvent, CatalogDefinition } from '@nexus-ui/core';
import { createClientSession } from '@nexus-ui/client';
import type {
  ClientSession,
  ClientSessionEndpoints,
  RunResult,
  SessionTransport,
} from '@nexus-ui/client';

/** 页面上可读的运行结果：未提交的原因直接可见。 */
export type HostStatus = { state: string } | RunResult;

/**
 * 页面状态（宿主自己的，SDK 不参与）：生成与 action 的运行结果都写到这里，
 * 页面按订阅读取。action 的出口在会话创建时就接好，所以它不能放在组件里。
 */
export interface RunLog {
  get(): HostStatus;
  set(next: HostStatus): void;
  subscribe(listener: () => void): () => void;
}

export function createRunLog(): RunLog {
  const listeners = new Set<() => void>();
  let latest: HostStatus = { state: 'idle' };
  return {
    get: () => latest,
    set: (next) => {
      latest = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * 会话的 action 出口：页面上的触发器都经这里交给会话，结果写回页面状态。
 * SDK 不自动接管 action 出口，宿主在创建 runtime 时显式装配。出口在会话创建之前
 * 就要交给 runtime，所以会话经函数延迟读取——直接传值会拿到还没赋值的 undefined。
 */
export function hostActionOutlet(
  runLog: RunLog,
  sessionOf: () => ClientSession,
): (event: ActionEvent) => void {
  return (event) => {
    runLog.set({ state: `提交中：${event.name}` });
    void sessionOf()
      .action(event)
      .then(
        (result) => runLog.set(result),
        (error) =>
          runLog.set({
            state: `提交异常：${error instanceof Error ? error.message : String(error)}`,
          }),
      );
  };
}

export interface HostSessionOptions {
  endpoints: ClientSessionEndpoints;
  /** 可信 Catalog hash 表：与服务端同源，浏览器经 Web Crypto 复算核对。 */
  catalogHashes: ReadonlyMap<string, string>;
  /** 宿主自己的 Catalog：浏览器端的输入写回与契约校验只认它。 */
  catalogs: readonly CatalogDefinition[];
  /** 缺省用 client 自带的 fetch/SSE；测试可注入记录器或替身。 */
  transport?: SessionTransport;
}

export interface HostSession {
  session: ClientSession;
  runLog: RunLog;
}

export function createHostSession(options: HostSessionOptions): HostSession {
  const runLog = createRunLog();
  const session = createClientSession({
    endpoints: options.endpoints,
    catalogHashes: options.catalogHashes,
    ...(options.transport === undefined ? {} : { transport: options.transport }),
    runtimeOptions: {
      // 浏览器端的输入写回只认宿主自己的 Catalog 声明：不注入 registry 时 SDK 一律拒绝写回。
      catalogRegistry: new CatalogRegistry(options.catalogs),
      onAction: hostActionOutlet(runLog, () => session),
    },
  });
  return { session, runLog };
}
