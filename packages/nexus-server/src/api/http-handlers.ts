import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AgentAccessHooks } from '../agent/adapter.js';
import type { AgentRuntime } from '../runtime/runtime-facade.js';
import type { RunRequestExchange, RunRequestOptions } from './run-request.js';
import { handleActionRequest, handleGenerateRequest } from './run-request.js';
import {
  handleAgentOnboarding,
  handleCatalogContract,
  handleHealth,
  handlePublishedCatalogs,
  handleRuns,
  handleSurfaceState,
  type QueryExchange,
  type QueryHandlerOptions,
} from './query-handlers.js';
import { publishContracts, type PublicationOptions } from './published.js';
import { claimSseResponseHttp, sseOptionsFromBudgets } from './send-messages.js';

/**
 * 不依赖 Koa 的 HTTP 处理器：接 Node 原生的 `IncomingMessage` / `ServerResponse`
 * （Express 的 `req` / `res`、Fastify 的 `request.raw` / `reply.raw` 同样是这两个
 * 对象；读体中间件的注意事项见 README）。
 *
 * - generate / action（S6.1）：与 `createAgentRouter` 的两个路由共用同一份请求语义
 *   （`run-request.ts`）：请求体上限与超时、请求形状与拒绝文案、入队拒绝的状态码、
 *   SSE 背压与慢消费期限、断连即取消。
 * - 查询类接口（S6.5）：health、catalog-contract、published-catalogs、runs、
 *   surface-state、agent-onboarding，与 Koa 路由共用同一份判定（`query-handlers.ts`）。
 *
 * 路径与方法判定、鉴权中间件仍由宿主自己承担。
 *
 * 宿主用 `createAgentRuntime` 之外的方式装配运行时（例如直接持有 adapter）时，
 * 用 `sendAgentRunHttp(req, res, run, options)` 只借用发送层。
 */
export interface AgentHttpHandlerOptions extends PublicationOptions {
  /** 运行入口；处理器只用它的 generate / action 与运行记录。SSE 预算取自 runtime 装配的 budgets。 */
  runtime: AgentRuntime;
  /** 请求体字节上限（默认 1 MiB）。 */
  maxRequestBodyBytes?: number;
  /** 请求体读取超时 ms（默认 10,000）。 */
  requestBodyTimeoutMs?: number;
  /** 演示用逐条间隔 ms；生产装配应省略。 */
  streamDelayMs?: number;
  /** `/health` 的展示字段，与 router options 同名同义。 */
  healthAgentMode?: string;
  healthActionMode?: string;
  /**
   * 查询类接口的 read 准入钩子（SPEC §6.5）：与 Koa 路由一致，路由级 `access.read`
   * 优先，缺省回落 adapter 装配的 read 钩子；都没有时查询一律 403。
   */
  access?: AgentAccessHooks;
  /**
   * 对外 origin（如 `https://ui.example.com`），只用于 published-catalogs 里指向自身的
   * URL。省略时按本次请求的 socket 与 Host 头拼出（`http://<Host>`，TLS 连接为 https）。
   * TLS 终止在反向代理之后的部署应显式配置（或给函数自行解析可信的转发头）：
   * SDK 默认不信任 `X-Forwarded-*`。
   */
  publicOrigin?: string | ((req: IncomingMessage) => string);
}

/** 接原生 `req` / `res` 的处理器；查询类接口不会 reject（拒绝都以状态码回应）。 */
export interface AgentHttpHandlers {
  /**
   * 处理一次 generate 请求。响应被拒绝（JSON）或被占用（SSE，运行标识头已到达
   * 连接）后落定；之后的流式发送在后台继续，断连、慢消费与清理由 SDK 收尾。
   * 只在占用之前 reject（入队或占用本身抛错），由宿主按自己的错误处理回应。
   */
  generate(req: IncomingMessage, res: ServerResponse): Promise<void>;
  /** 处理一次 action 请求；落定与 reject 的语义同 `generate`。 */
  action(req: IncomingMessage, res: ServerResponse): Promise<void>;
  /** `GET /health`。 */
  health(req: IncomingMessage, res: ServerResponse): Promise<void>;
  /** `GET /api/a2ui/catalog-contract?catalogId=`：已公开的 Catalog contract。 */
  catalogContract(req: IncomingMessage, res: ServerResponse): Promise<void>;
  /** `GET /api/a2ui/published-catalogs`：已公开 Catalog 的摘要与指向自身的 URL。 */
  publishedCatalogs(req: IncomingMessage, res: ServerResponse): Promise<void>;
  /** `GET /api/a2ui/runs?surfaceId=`：某个 surface 的运行记录；准入沿用宿主 `access.read`。 */
  runs(req: IncomingMessage, res: ServerResponse): Promise<void>;
  /** `GET /api/a2ui/surface-state?surfaceId=&runId=`：某次运行的固定提交基线。 */
  surfaceState(req: IncomingMessage, res: ServerResponse): Promise<void>;
  /** `GET /api/a2ui/agent-onboarding?catalogId=`：Agent 接入验收契约。 */
  agentOnboarding(req: IncomingMessage, res: ServerResponse): Promise<void>;
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;

function sendJsonHttp(res: ServerResponse) {
  return (status: number, body: unknown): void => {
    res.writeHead(status, JSON_HEADERS);
    res.end(JSON.stringify(body));
  };
}

/** 按本次请求拼出的 origin：TLS 连接为 https，其余 http；Host 头缺失时为空串。 */
function requestOrigin(req: IncomingMessage): string {
  const host = req.headers.host;
  const encrypted = (req.socket as { encrypted?: boolean }).encrypted === true;
  return `${encrypted ? 'https' : 'http'}://${Array.isArray(host) ? host[0] : (host ?? '')}`;
}

/** 配置非法在装配时显式报错：必须是不含路径的 http(s) origin。 */
function normalizePublicOrigin(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`publicOrigin 必须是绝对 URL: ${value}`);
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.pathname !== '/' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    throw new Error(`publicOrigin 必须是不含路径的 http(s) origin: ${value}`);
  }
  return parsed.origin;
}

export function createAgentHttpHandlers(options: AgentHttpHandlerOptions): AgentHttpHandlers {
  const { runtime } = options;
  const runRequestOptions: RunRequestOptions = {
    generate: (request, prepare) => runtime.generate(request, prepare),
    action: (request, prepare) => runtime.action(request, prepare),
    maxRequestBodyBytes: options.maxRequestBodyBytes,
    requestBodyTimeoutMs: options.requestBodyTimeoutMs,
    ...(options.streamDelayMs === undefined ? {} : { streamDelayMs: options.streamDelayMs }),
    // SSE 背压预算取自 runtime 装配（S3.6.3）；未配置项用契约默认。
    sse: sseOptionsFromBudgets(runtime.adapter.budgets),
  };
  const exchangeFor = (req: IncomingMessage, res: ServerResponse): RunRequestExchange => ({
    req,
    res,
    // 原生 http 没有 Koa Context：把请求与响应对象交给宿主的 access 钩子，身份由
    // 宿主自己从头里取。
    context: { req, res },
    sendJson: sendJsonHttp(res),
    claim: (claimOptions, report) => claimSseResponseHttp(res, claimOptions, report),
  });

  // 查询类接口与 Koa 路由共用同一份判定（query-handlers.ts）：公开表、准入回落
  // 规则与 health 字段都只在这里装配一次。
  const readAccess = options.access?.read ?? runtime.adapter.access?.read;
  const configuredOrigin = options.publicOrigin;
  const publicOrigin: (req: IncomingMessage) => string =
    configuredOrigin === undefined
      ? requestOrigin
      : typeof configuredOrigin === 'function'
        ? configuredOrigin
        : (() => {
            // 字符串形式在装配时校验一次，配置非法立即报错。
            const origin = normalizePublicOrigin(configuredOrigin);
            return () => origin;
          })();
  const queryOptions: QueryHandlerOptions = {
    runManager: runtime.runManager,
    ...(readAccess === undefined ? {} : { access: { read: readAccess } }),
    published: publishContracts(runtime.adapter, options),
    health: {
      ...(options.healthAgentMode === undefined ? {} : { agentMode: options.healthAgentMode }),
      ...(options.healthActionMode === undefined ? {} : { actionMode: options.healthActionMode }),
    },
  };
  const queryExchangeFor = (req: IncomingMessage, res: ServerResponse): QueryExchange => ({
    query: new URL(req.url ?? '/', 'http://localhost').searchParams,
    origin: publicOrigin(req),
    context: { req, res },
    sendJson: sendJsonHttp(res),
  });

  return {
    generate: (req, res) => handleGenerateRequest(exchangeFor(req, res), runRequestOptions),
    action: (req, res) => handleActionRequest(exchangeFor(req, res), runRequestOptions),
    health: (req, res) => handleHealth(queryExchangeFor(req, res), queryOptions),
    catalogContract: (req, res) => handleCatalogContract(queryExchangeFor(req, res), queryOptions),
    publishedCatalogs: (req, res) =>
      handlePublishedCatalogs(queryExchangeFor(req, res), queryOptions),
    runs: (req, res) => handleRuns(queryExchangeFor(req, res), queryOptions),
    surfaceState: (req, res) => handleSurfaceState(queryExchangeFor(req, res), queryOptions),
    agentOnboarding: (req, res) => handleAgentOnboarding(queryExchangeFor(req, res), queryOptions),
  };
}
