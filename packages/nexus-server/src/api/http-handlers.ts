import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AgentRuntime } from '../runtime/runtime-facade.js';
import type { RunRequestExchange, RunRequestOptions } from './run-request.js';
import { handleActionRequest, handleGenerateRequest } from './run-request.js';
import { claimSseResponseHttp, sseOptionsFromBudgets } from './send-messages.js';

/**
 * 不依赖 Koa 的 generate / action HTTP 处理器：接 Node 原生的 `IncomingMessage` /
 * `ServerResponse`（Express 的 `req` / `res`、Fastify 的 `request.raw` / `reply.raw`
 * 同样是这两个对象；读体中间件的注意事项见 README）。
 * 与 `createAgentRouter` 的两个路由共用同一份请求语义（`run-request.ts`）：请求体
 * 上限与超时、请求形状与拒绝文案、入队拒绝的状态码、SSE 背压与慢消费期限、断连即
 * 取消。路径与方法判定、鉴权中间件仍由宿主自己承担。
 *
 * 宿主用 `createAgentRuntime` 之外的方式装配运行时（例如直接持有 adapter）时，
 * 用 `sendAgentRunHttp(req, res, run, options)` 只借用发送层。
 */
export interface AgentHttpHandlerOptions {
  /** 运行入口；处理器只用它的 generate / action。SSE 预算取自 runtime 装配的 budgets。 */
  runtime: AgentRuntime;
  /** 请求体字节上限（默认 1 MiB）。 */
  maxRequestBodyBytes?: number;
  /** 请求体读取超时 ms（默认 10,000）。 */
  requestBodyTimeoutMs?: number;
  /** 演示用逐条间隔 ms；生产装配应省略。 */
  streamDelayMs?: number;
}

export interface AgentHttpHandlers {
  /**
   * 处理一次 generate 请求。响应被拒绝（JSON）或被占用（SSE，运行标识头已到达
   * 连接）后落定；之后的流式发送在后台继续，断连、慢消费与清理由 SDK 收尾。
   * 只在占用之前 reject（入队或占用本身抛错），由宿主按自己的错误处理回应。
   */
  generate(req: IncomingMessage, res: ServerResponse): Promise<void>;
  /** 处理一次 action 请求；落定与 reject 的语义同 `generate`。 */
  action(req: IncomingMessage, res: ServerResponse): Promise<void>;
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
    sendJson: (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    },
    claim: (claimOptions, report) => claimSseResponseHttp(res, claimOptions, report),
  });
  return {
    generate: (req, res) => handleGenerateRequest(exchangeFor(req, res), runRequestOptions),
    action: (req, res) => handleActionRequest(exchangeFor(req, res), runRequestOptions),
  };
}
