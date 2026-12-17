import type Koa from 'koa';
import Router from '@koa/router';

import type { AgentAdapter, AgentAccessHooks } from '../agent/adapter.js';
import type { AgentRunManager } from '../agent/run-manager.js';
import { handleActionRequest, handleGenerateRequest } from './run-request.js';
import type { RunRequestExchange, RunRequestOptions } from './run-request.js';
import { claimSseResponse, sseOptionsFromBudgets } from './send-messages.js';
import { registerSurfaceStateQueryRoute } from './surface-state.js';
import { koaQueryExchange } from './koa-exchange.js';
import {
  handleAgentOnboarding,
  handleCatalogContract,
  handleHealth,
  handlePublishedCatalogs,
  handleRuns,
  type QueryHandlerOptions,
} from './query-handlers.js';
import type { AgentOnboardingContractPayload } from './agent-onboarding.js';
import type {
  CatalogContractPayload,
  PublicationOptions,
  PublishedCatalogSummary,
  PublishedCatalogsPayload,
} from './published.js';
import { publishContracts } from './published.js';

export type {
  AgentOnboardingContractPayload,
  CatalogContractPayload,
  PublishedCatalogSummary,
  PublishedCatalogsPayload,
};
export type { AgentRunListPayload } from './query-handlers.js';

/**
 * Koa 路由的连接面：JSON 响应经 `ctx.body` 写出，SSE 响应由 Koa 版占用（同步
 * `ctx.respond = false` + pipe），宿主 access 钩子拿到的上下文是 Koa Context。
 */
function koaExchange(ctx: Koa.Context): RunRequestExchange {
  return {
    req: ctx.req,
    res: ctx.res,
    context: ctx,
    sendJson: (status, body) => {
      ctx.status = status;
      ctx.body = body;
    },
    claim: (claimOptions) => claimSseResponse(ctx, claimOptions),
  };
}

export interface AgentRouterOptions extends PublicationOptions {
  adapter: AgentAdapter;
  /** Optional health-report override for assemblies that replace the default Agent mode. */
  healthAgentMode?: string;
  /** Optional health-report override for assemblies that replace the default action dispatch policy. */
  healthActionMode?: string;
  maxRequestBodyBytes?: number;
  requestBodyTimeoutMs?: number;
  /** Demo-only pacing; production assemblies should omit this delay. */
  streamDelayMs?: number;
  /** Optional assertion of the adapter owner; inject custom storage at AgentAdapter.runManager. */
  runManager?: AgentRunManager;
  /**
   * Host access hooks for the query routes (`access.read`, SPEC §6.5). When
   * omitted here, the routes fall back to the adapter's `access.read`; when
   * neither exists, every query is denied with 403 RUNS_ACCESS_NOT_CONFIGURED —
   * the SDK never allows surfaceId enumeration by default. generate/action
   * access is enforced by the adapter itself before enqueue; the routes only
   * hand the trusted Koa context to it and map rejections to status codes.
   */
  access?: AgentAccessHooks;
}

/**
 * Koa 版的 Agent 接口。generate / action 的请求语义在 `run-request.ts`，查询类
 * 接口（health、catalog-contract、published-catalogs、runs、surface-state、
 * agent-onboarding）的判定在 `query-handlers.ts`；两者都与不依赖 Koa 的处理器
 * （`createAgentHttpHandlers`）共用同一份实现，路由只提供 Koa 的连接面。
 */
export function createAgentRouter(options: AgentRouterOptions): Router {
  const router = new Router();
  const runManager = options.adapter.runManager;
  if (options.runManager !== undefined && options.runManager !== runManager) {
    throw new Error('router runManager 必须与 adapter 的 runManager 所有者一致');
  }
  // 查询准入单一来源（SPEC §6.5/§6.7）：路由级 access.read 优先，缺省回落
  // adapter 装配的 read 钩子；两者都缺省时查询一律 403。
  const readAccess = options.access?.read ?? options.adapter.access?.read;
  // generate / action 的请求语义与不依赖 Koa 的 HTTP 处理器共用同一份实现
  //（run-request.ts）：读体、形状校验、入队拒绝映射、SSE 发送只在这里装配一次。
  const runRequestOptions: RunRequestOptions = {
    generate: (request, prepare) => options.adapter.enqueueGeneration(request, prepare),
    action: (request, prepare) => options.adapter.enqueueAction(request, prepare),
    maxRequestBodyBytes: options.maxRequestBodyBytes,
    requestBodyTimeoutMs: options.requestBodyTimeoutMs,
    ...(options.streamDelayMs === undefined ? {} : { streamDelayMs: options.streamDelayMs }),
    manager: runManager,
    // SSE 背压预算取自 runtime 装配（S3.6.3）；未配置用契约默认。
    sse: sseOptionsFromBudgets(options.adapter.budgets),
  };
  // 查询类接口的判定与不依赖 Koa 的处理器共用同一份实现（query-handlers.ts）：
  // 公开表、准入、状态码与响应体只装配一次，路由只提供 Koa 的连接面。
  const queryOptions: QueryHandlerOptions = {
    runManager,
    ...(readAccess === undefined ? {} : { access: { read: readAccess } }),
    published: publishContracts(options.adapter, options),
    health: {
      ...(options.healthAgentMode === undefined ? {} : { agentMode: options.healthAgentMode }),
      ...(options.healthActionMode === undefined ? {} : { actionMode: options.healthActionMode }),
    },
  };

  router.get('/health', (ctx) => handleHealth(koaQueryExchange(ctx), queryOptions));

  router.post('/api/a2ui/generate', (ctx) =>
    handleGenerateRequest(koaExchange(ctx), runRequestOptions),
  );

  router.get('/api/a2ui/catalog-contract', (ctx) =>
    handleCatalogContract(koaQueryExchange(ctx), queryOptions),
  );

  router.get('/api/a2ui/published-catalogs', (ctx) =>
    handlePublishedCatalogs(koaQueryExchange(ctx), queryOptions),
  );

  router.get('/api/a2ui/runs', (ctx) => handleRuns(koaQueryExchange(ctx), queryOptions));

  // S2.5.3 按运行查询固定提交基线；准入沿用宿主 access.read（缺省 403）。
  registerSurfaceStateQueryRoute(router, {
    runManager,
    ...(readAccess === undefined ? {} : { access: { read: readAccess } }),
  });

  router.get('/api/a2ui/agent-onboarding', (ctx) =>
    handleAgentOnboarding(koaQueryExchange(ctx), queryOptions),
  );

  router.post('/api/a2ui/event', (ctx) => handleActionRequest(koaExchange(ctx), runRequestOptions));

  return router;
}
