import type { IncomingMessage } from 'node:http';
import type { AgentAction, AgentGenerateRequest, AgentPrepareOptions } from '../agent/adapter.js';
import type { AgentRunManager } from '../agent/run-manager.js';
import type { EnqueueOutcome } from '../runtime/agent-runtime.js';
import type { SseAdapterBudgets } from '../runtime/budgets.js';
import { parseNexusActionRequest } from './nexus-request.js';
import { isRecord, readJsonBody } from './request.js';
import type { SendConnection, SendExchange } from './send-messages.js';
import { sendAgentRunVia } from './send-messages.js';

/**
 * generate / action 请求语义的单一来源（SPEC §5.4）：读请求体、校验形状、入队、
 * 映射入队拒绝、占用响应并发送运行。Koa 路由与不依赖 Koa 的 HTTP 处理器都只是
 * 这里的两种 `RunRequestExchange` 实现——宿主不论选哪种框架，拿到的状态码、拒绝
 * 文案与 SSE 治理都相同。
 */

/** 入队阶段的断连监听：客户端在 SSE 占用之前断开，入队即失去意义，取消运行。 */
function createRequestAbortSignal(connection: SendConnection): {
  signal: AbortSignal;
  dispose: () => void;
} {
  const controller = new AbortController();
  const abort = (): void => {
    if (!connection.res.writableEnded) controller.abort();
  };
  connection.req?.once('aborted', abort);
  connection.res.once('close', abort);
  return {
    signal: controller.signal,
    dispose: () => {
      connection.req?.off('aborted', abort);
      connection.res.off('close', abort);
    },
  };
}

/** 一次请求可用的连接面；响应怎么占用由各传输决定（见 `SendExchange`）。 */
export interface RunRequestExchange extends SendExchange {
  req: IncomingMessage;
  /**
   * 交给宿主 access 钩子的可信上下文：Koa 为 Context，原生 http 为 `{ req, res }`。
   * SDK 不解释其内容，身份由宿主闭包自行提取（SPEC §6.5）。
   */
  readonly context: unknown;
  /** 写一个 JSON 响应。只在 SSE 占用之前调用（请求不合法、入队拒绝）。 */
  sendJson(status: number, body: unknown): void;
}

export interface RunRequestOptions {
  /** 入队入口：Koa 路由给 adapter 的方法，原生 http 处理器给 runtime 的方法。 */
  generate(request: AgentGenerateRequest, prepare: AgentPrepareOptions): Promise<EnqueueOutcome>;
  action(request: AgentAction, prepare: AgentPrepareOptions): Promise<EnqueueOutcome>;
  maxRequestBodyBytes?: number;
  requestBodyTimeoutMs?: number;
  /** 演示用逐条间隔；缺省不人为限速。 */
  streamDelayMs?: number;
  /** 发送层校验运行所有者用的 runManager（Koa 路由传入；runtime 句柄缺省即其所有者）。 */
  manager?: AgentRunManager;
  /** SSE 背压预算，已由 runtime 预算解析。 */
  sse: SseAdapterBudgets;
}

export type GenerateRequestParse =
  | { ok: true; request: AgentGenerateRequest }
  | { ok: false; message: string };

/** 生成请求体的形状校验；拒绝文案是契约的一部分，两种传输逐字相同。 */
export function parseGenerateRequest(body: unknown): GenerateRequestParse {
  if (!isRecord(body)) return { ok: false, message: '请求体必须是 JSON 对象' };
  if (body.message !== undefined && typeof body.message !== 'string')
    return { ok: false, message: 'message 必须是字符串' };
  if (body.catalogId !== undefined && typeof body.catalogId !== 'string')
    return { ok: false, message: 'catalogId 必须是字符串' };
  if (!Object.keys(body).every((key) => key === 'message' || key === 'catalogId'))
    return { ok: false, message: '生成请求包含未知字段' };
  return {
    ok: true,
    request: {
      message: typeof body.message === 'string' ? body.message : undefined,
      catalogId: typeof body.catalogId === 'string' ? body.catalogId : undefined,
    },
  };
}

export interface HttpJsonResponse {
  status: 400 | 403 | 503;
  body: { error: string; message: string };
}

function invalidRequest(message: string): HttpJsonResponse {
  return { status: 400, body: { error: 'INVALID_REQUEST', message } };
}

/**
 * 入队拒绝 → HTTP 状态映射（SPEC §5.4 状态码表）：容量 503（RUN_CAPACITY_
 * REJECTED，可稍后重试）、access 未配置/拒绝 403、其余请求级错误保持 400。
 * 全部发生在响应占用之前：无 SSE 头、无运行记录。
 */
export function enqueueRejectionOf(
  outcome: Extract<EnqueueOutcome, { accepted: false }>,
): HttpJsonResponse {
  if (outcome.stage === 'capacity') {
    return {
      status: 503,
      body: { error: outcome.code ?? 'RUN_CAPACITY_REJECTED', message: outcome.message },
    };
  }
  if (
    outcome.code === 'GENERATE_ACCESS_NOT_CONFIGURED' ||
    outcome.code === 'GENERATE_ACCESS_DENIED' ||
    outcome.code === 'ACTION_ACCESS_NOT_CONFIGURED' ||
    outcome.code === 'ACTION_ACCESS_DENIED'
  ) {
    return { status: 403, body: { error: outcome.code, message: outcome.message } };
  }
  return invalidRequest(outcome.message);
}

/** 入队 → 映射拒绝或占用响应并发送运行；断连监听的生命周期与 Koa 路由既有行为一致。 */
async function enqueueRun(
  exchange: RunRequestExchange,
  options: RunRequestOptions,
  enqueue: (prepare: AgentPrepareOptions) => Promise<EnqueueOutcome>,
): Promise<void> {
  const requestAbort = createRequestAbortSignal(exchange);
  // access 由 adapter 在入队前评估（缺省拒绝）；上下文只作可信透传，宿主闭包自行
  // 提取身份，SDK 不解释其内容。
  let outcome: EnqueueOutcome;
  try {
    outcome = await enqueue({ signal: requestAbort.signal, context: exchange.context });
  } catch (error) {
    requestAbort.dispose();
    throw error;
  }
  if (!outcome.accepted) {
    requestAbort.dispose();
    const rejection = enqueueRejectionOf(outcome);
    exchange.sendJson(rejection.status, rejection.body);
    return;
  }
  try {
    // 发送层同步接管连接监听；占用成功后它返回的 Promise 不再 reject。
    void sendAgentRunVia(exchange, outcome.run, {
      ...(options.streamDelayMs === undefined ? {} : { streamDelayMs: options.streamDelayMs }),
      ...(options.manager === undefined ? {} : { manager: options.manager }),
      signal: requestAbort.signal,
      sse: options.sse,
    });
  } finally {
    // 占用失败（同步抛出）时也释放入队阶段的监听。
    requestAbort.dispose();
  }
}

/** 读 JSON 请求体；读不出（类型、大小、超时、JSON 合法性任一不符）时已回 400。 */
async function readJsonBodyOrReject(
  exchange: RunRequestExchange,
  options: RunRequestOptions,
): Promise<{ ok: true; body: unknown } | { ok: false }> {
  try {
    const body = await readJsonBody(exchange.req, {
      maxBodySize: options.maxRequestBodyBytes,
      timeoutMs: options.requestBodyTimeoutMs,
    });
    return { ok: true, body };
  } catch (error) {
    const rejection = invalidRequest(error instanceof Error ? error.message : '请求体解析失败');
    exchange.sendJson(rejection.status, rejection.body);
    return { ok: false };
  }
}

/** 读体 → 校验生成请求 → 入队并发送。响应被拒绝（JSON）或被占用（SSE）后落定。 */
export async function handleGenerateRequest(
  exchange: RunRequestExchange,
  options: RunRequestOptions,
): Promise<void> {
  const read = await readJsonBodyOrReject(exchange, options);
  if (!read.ok) return;
  const parsed = parseGenerateRequest(read.body);
  if (!parsed.ok) {
    const rejection = invalidRequest(parsed.message);
    exchange.sendJson(rejection.status, rejection.body);
    return;
  }
  const { request } = parsed;
  await enqueueRun(exchange, options, (prepare) => options.generate(request, prepare));
}

/** 读体 → 校验 action 信封 → 入队并发送。响应被拒绝（JSON）或被占用（SSE）后落定。 */
export async function handleActionRequest(
  exchange: RunRequestExchange,
  options: RunRequestOptions,
): Promise<void> {
  const read = await readJsonBodyOrReject(exchange, options);
  if (!read.ok) return;
  // 与既有路由同一判定顺序：非对象的请求体也按“信封不合法”拒绝，不另给一条
  // “必须是 JSON 对象”。
  const request = parseNexusActionRequest(read.body);
  if (!request) {
    const rejection = invalidRequest('action 请求必须提供合法的 { message, nexus } envelope');
    exchange.sendJson(rejection.status, rejection.body);
    return;
  }
  await enqueueRun(exchange, options, (prepare) =>
    options.action({ ...request.message.action, ...request.nexus }, prepare),
  );
}
