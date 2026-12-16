/**
 * 进程内 transport：不经 HTTP，直接把请求交给宿主的 `AgentRuntime`，再把运行事件按
 * Session v1 帧交给会话。用来说明 `@nexus-ui/client` 的 transport 是可替换的——会话
 * 状态机只认 transport 契约（一次 open = 一次运行 + 帧序列），不认具体的 HTTP 实现。
 *
 * 这里只做接线：请求体的校验与入队拒绝都交给 SDK 的公开入口，与原生 http 服务同口径。
 */
import { parseNexusActionRequest } from '@nexus-ui/server';
import type { AgentRuntime } from '@nexus-ui/server';
import type { SessionTransport, TransportRequest } from '@nexus-ui/client';
import type { StreamFaults } from './stream.js';
import { sessionFrames } from './stream.js';

export function createInProcessTransport(
  runtime: AgentRuntime,
  faults: StreamFaults = {},
): SessionTransport {
  return {
    open: async (request: TransportRequest) => {
      const pathname = new URL(request.url).pathname;
      const body = request.body as Record<string, unknown>;
      let outcome;
      if (pathname.endsWith('/generate')) {
        outcome = await runtime.generate({ catalogId: body.catalogId as string });
      } else {
        const parsed = parseNexusActionRequest(body);
        if (!parsed)
          throw new Error(`INVALID_REQUEST: action 请求必须提供合法的 { message, nexus } envelope`);
        outcome = await runtime.action({ ...parsed.message.action, ...parsed.nexus });
      }
      // HTTP 上的入队拒绝是 4xx/5xx 响应：transport 以抛错表达，由会话按“提交状态不可知”收敛。
      if (!outcome.accepted)
        throw new Error(`${outcome.code ?? 'INVALID_REQUEST'}: ${outcome.message}`);
      const run = outcome.run;
      // 与 http 服务一致：调用方取消即取消运行，不替调用方继续消费。
      const abort = (): void => run.cancel();
      request.signal?.addEventListener('abort', abort, { once: true });
      return {
        runIdHeader: run.runId,
        frames: sessionFrames(run, faults),
        close: () => {
          request.signal?.removeEventListener('abort', abort);
          run.dispose();
        },
      };
    },
  };
}
