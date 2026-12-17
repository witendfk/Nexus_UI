import type Koa from 'koa';
import type Router from '@koa/router';
import type { NexusSurfaceCommit } from '@nexus-ui/core';

import type { AgentAccessHooks } from '../agent/adapter.js';
import type { AgentRunManager } from '../agent/run-manager.js';
import { koaQueryExchange } from './koa-exchange.js';
import { handleSurfaceState, type QueryHandlerOptions } from './query-handlers.js';

/**
 * S2.5.3 按运行查询的固定提交基线（SPEC §5.1）。
 * GET /api/a2ui/surface-state 必须同时指定 surfaceId/runId，查询该运行
 * 保存的提交结果；记录不可用时拒绝，不能回退为最新 surface 快照。
 * 浏览器只可把它关联到同一 run 的已校验成功流；单独查询不能恢复旧视图。
 */
export type SurfaceStateBaseline = NexusSurfaceCommit;

/** 查询准入沿用宿主 `access.read`（SPEC §6.5）：未配置一律 403，不新造权限模型。 */
export interface SurfaceStateQueryOptions {
  runManager: AgentRunManager;
  /** 宿主 read 准入钩子（S3.5 起 runsAccess 迁移为 access.read）。 */
  access?: Pick<AgentAccessHooks, 'read'>;
}

/**
 * Koa 路由版；判定顺序（400 → 403 → 404 → 409 → 200）在 `handleSurfaceState`，
 * 与不依赖 Koa 的处理器共用同一份实现。
 */
export function registerSurfaceStateQueryRoute(
  router: Router,
  options: SurfaceStateQueryOptions,
): void {
  router.get('/api/a2ui/surface-state', (ctx: Koa.Context) =>
    handleSurfaceState(koaQueryExchange(ctx), {
      runManager: options.runManager,
      ...(options.access === undefined ? {} : { access: options.access }),
      published: { catalogs: new Map(), onboarding: new Map() },
    } satisfies QueryHandlerOptions),
  );
}
