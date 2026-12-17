import type { AgentAccessHooks } from '../agent/adapter.js';
import type { AgentRunManager, AgentRunRecord } from '../agent/run-manager.js';
import { SERVER_API_VERSION, VERSION } from '../version.js';
import type { PublishedCatalogsPayload, PublishedContracts } from './published.js';

/**
 * 查询类接口的传输无关实现（S6.5）：health、catalog-contract、published-catalogs、
 * runs、surface-state、agent-onboarding。判定顺序、状态码、响应体与文案只在这里
 * 定义；Koa 路由与不依赖 Koa 的处理器各提供一次连接面（`QueryExchange`）。
 */

/** 连接面：宿主 access 钩子拿到的上下文随传输不同（Koa Context 或 `{ req, res }`）。 */
export interface QueryExchange {
  /** URL 查询参数。 */
  readonly query: URLSearchParams;
  /** 对外 origin，拼 published-catalogs 里指向自身的 URL。 */
  readonly origin: string;
  /**
   * 交给宿主 access 钩子的可信上下文：Koa 为 Context，原生 http 为 `{ req, res }`。
   * SDK 不解释其内容，身份由宿主闭包自行提取（SPEC §6.5）。
   */
  readonly context: unknown;
  /** 写一个 JSON 响应。 */
  sendJson(status: number, body: unknown): void;
}

export interface AgentRunListPayload {
  readonly serverApiVersion: 1;
  readonly kind: 'agent-run-list';
  readonly runs: readonly AgentRunRecord[];
}

/** 查询接口共用的装配：运行记录所有者、宿主 read 准入钩子、已公开的 contract。 */
export interface QueryHandlerOptions {
  runManager: AgentRunManager;
  /** 宿主 read 准入钩子；缺省时运行记录与提交结果的查询一律 403。 */
  access?: Pick<AgentAccessHooks, 'read'>;
  published: PublishedContracts;
  /** `/health` 的展示字段；缺省为 `default` / `adapter`。 */
  health?: { agentMode?: string; actionMode?: string };
}

/**
 * 取必须恰出现一次、且为非空字符串的查询参数；缺失、重复或为空都返回 undefined
 * （调用方回 400）。Koa 的 `ctx.query` 对重复键给数组，结论相同。
 */
function requiredParam(query: URLSearchParams, name: string): string | undefined {
  const values = query.getAll(name);
  return values.length === 1 && values[0] !== '' ? values[0] : undefined;
}

const NOT_PUBLISHED_CATALOG = {
  error: 'CATALOG_CONTRACT_NOT_FOUND',
  message: '该 catalog contract 未公开',
};

const NOT_PUBLISHED_ONBOARDING = {
  error: 'AGENT_ONBOARDING_CONTRACT_NOT_FOUND',
  message: '该 catalog 的 agent onboarding contract 未公开',
};

export async function handleHealth(
  exchange: QueryExchange,
  options: QueryHandlerOptions,
): Promise<void> {
  exchange.sendJson(200, {
    status: 'ok',
    service: '@nexus-ui/server',
    version: VERSION,
    agentMode: options.health?.agentMode ?? 'default',
    actionMode: options.health?.actionMode ?? 'adapter',
  });
}

export async function handleCatalogContract(
  exchange: QueryExchange,
  options: QueryHandlerOptions,
): Promise<void> {
  const catalogId = requiredParam(exchange.query, 'catalogId');
  if (catalogId === undefined) {
    exchange.sendJson(400, { error: 'INVALID_REQUEST', message: 'catalogId 必须是非空字符串' });
    return;
  }
  const contract = options.published.catalogs.get(catalogId);
  if (!contract) {
    exchange.sendJson(404, NOT_PUBLISHED_CATALOG);
    return;
  }
  exchange.sendJson(200, contract);
}

export async function handleAgentOnboarding(
  exchange: QueryExchange,
  options: QueryHandlerOptions,
): Promise<void> {
  const catalogId = requiredParam(exchange.query, 'catalogId');
  if (catalogId === undefined) {
    exchange.sendJson(400, { error: 'INVALID_REQUEST', message: 'catalogId 必须是非空字符串' });
    return;
  }
  const contract = options.published.onboarding.get(catalogId);
  if (!contract) {
    exchange.sendJson(404, NOT_PUBLISHED_ONBOARDING);
    return;
  }
  exchange.sendJson(200, contract);
}

/** 指向自身查询接口的绝对 URL：路径归宿主，catalogId 作为查询参数。 */
function contractUrl(origin: string, path: string, catalogId: string): string {
  const url = new URL(path, origin);
  url.searchParams.set('catalogId', catalogId);
  return url.toString();
}

export async function handlePublishedCatalogs(
  exchange: QueryExchange,
  options: QueryHandlerOptions,
): Promise<void> {
  const catalogs = [...options.published.catalogs.values()].map((contract) => ({
    catalogId: contract.catalog.catalogId,
    contractVersion: contract.contractVersion,
    contractHash: contract.contractHash,
    components: Object.keys(contract.catalog.components),
    actions: contract.catalog.actions.map((action) => action.name),
    catalogContractUrl: contractUrl(
      exchange.origin,
      '/api/a2ui/catalog-contract',
      contract.catalog.catalogId,
    ),
    agentOnboardingUrl: contractUrl(
      exchange.origin,
      '/api/a2ui/agent-onboarding',
      contract.catalog.catalogId,
    ),
  }));
  exchange.sendJson(200, {
    serverApiVersion: SERVER_API_VERSION,
    kind: 'published-catalog-list',
    catalogs,
  } satisfies PublishedCatalogsPayload);
}

/**
 * 运行记录与提交结果的查询准入：deny-by-default，未配置一律 403。surfaceId 不是
 * 凭据；宿主从自己信任的请求上下文判断。先鉴权后查记录——存在性不泄露给无权限的调用方。
 */
async function readAllowed(
  exchange: QueryExchange,
  options: QueryHandlerOptions,
  surfaceId: string,
  subject: 'runs' | 'state',
): Promise<boolean> {
  const readAccess = options.access?.read;
  if (!readAccess) {
    exchange.sendJson(403, {
      error: 'RUNS_ACCESS_NOT_CONFIGURED',
      message:
        subject === 'runs'
          ? '宿主必须配置 access.read 准入回调后，/api/a2ui/runs 才会返回运行记录'
          : '宿主必须配置 access.read 准入回调后，才能查询运行提交结果',
    });
    return false;
  }
  if ((await readAccess(surfaceId, exchange.context)) !== true) {
    exchange.sendJson(403, {
      error: 'RUNS_ACCESS_DENIED',
      message:
        subject === 'runs'
          ? '该 surface 的运行记录查询被宿主准入策略拒绝'
          : '该 surface 的运行提交结果查询被宿主准入策略拒绝',
    });
    return false;
  }
  return true;
}

export async function handleRuns(
  exchange: QueryExchange,
  options: QueryHandlerOptions,
): Promise<void> {
  const surfaceId = requiredParam(exchange.query, 'surfaceId');
  if (surfaceId === undefined) {
    exchange.sendJson(400, { error: 'INVALID_REQUEST', message: 'surfaceId 必须是非空字符串' });
    return;
  }
  // Runs expose failure messages and surface activity: access is deny-by-default.
  if (!(await readAllowed(exchange, options, surfaceId, 'runs'))) return;
  exchange.sendJson(200, {
    serverApiVersion: SERVER_API_VERSION,
    kind: 'agent-run-list',
    runs: options.runManager.listBySurface(surfaceId),
  } satisfies AgentRunListPayload);
}

/**
 * S2.5.3 按运行查询的固定提交基线（SPEC §5.1）：
 * 1. 缺失/空 surfaceId 或 runId → 400；
 * 2. 合法参数先执行宿主 `access.read`，未配置/拒绝均为 403；
 * 3. 记录不存在、surface 不匹配或已淘汰 → 404（同一响应体，不区分原因）；
 * 4. 记录存在但没有可确认提交（含排队/执行中与失败/取消终态）→ 409；
 * 5. 200 只读该记录在提交边界留存的固定 `NexusSurfaceCommit`。查询路径只访问
 *    runManager，不读当前 surface 快照，结构上不存在回退最新基准的可能。
 */
export async function handleSurfaceState(
  exchange: QueryExchange,
  options: QueryHandlerOptions,
): Promise<void> {
  const surfaceId = requiredParam(exchange.query, 'surfaceId');
  const runId = requiredParam(exchange.query, 'runId');
  if (surfaceId === undefined || runId === undefined) {
    exchange.sendJson(400, {
      error: 'INVALID_REQUEST',
      message: 'surfaceId 与 runId 都必须是非空字符串',
    });
    return;
  }
  if (!(await readAllowed(exchange, options, surfaceId, 'state'))) return;
  const record = options.runManager.get(runId);
  if (!record || record.surfaceId !== surfaceId) {
    exchange.sendJson(404, {
      error: 'SURFACE_STATE_NOT_FOUND',
      message: '指定运行的提交结果不存在、surface 不匹配或已淘汰',
    });
    return;
  }
  // commit 只在提交边界由 recordCommit 写入一次：排队/执行中与失败/取消终态都
  // 没有可确认的 UI 提交结果，一律 409，不得以最新快照补位。
  if (record.commit === undefined) {
    exchange.sendJson(409, {
      error: 'SURFACE_STATE_COMMIT_UNAVAILABLE',
      message: '运行存在但尚无可确认的 UI 提交结果',
    });
    return;
  }
  exchange.sendJson(200, record.commit);
}
