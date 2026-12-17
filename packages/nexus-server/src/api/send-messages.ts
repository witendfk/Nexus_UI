import type { IncomingMessage, ServerResponse } from 'node:http';
import type Koa from 'koa';
import { PassThrough } from 'stream';
import type { A2UIErrorCode } from '@nexus-ui/core';
import { validateNexusProfileMessage, validateProtocolMessage } from '@nexus-ui/core';
import {
  createAgentStreamState,
  validateAgentStreamFinalDetailed,
  validateAgentStreamMessageDetailed,
} from '../agent/agent-guard.js';
import type { AgentSequenceOptions } from '../agent/agent-guard.js';
import type { ComponentSchemaDiagnostic } from '@nexus-ui/core';
import type { AgentRun } from '../agent/adapter.js';
import { reportRunDiagnostic, type NexusRunDiagnostic } from '../agent/run-diagnostic.js';
import { assertPositiveSafeInteger } from '../agent/limits.js';
import type { AgentRunManager } from '../agent/run-manager.js';
import { RuntimeRunHandle } from '../runtime/run-handle.js';
import type { RunOutcome, RuntimeRunListener } from '../runtime/run-handle.js';
import { startCustomRunTask } from '../runtime/agent-runtime.js';
import {
  DEFAULT_SLOW_CONSUMER_TIMEOUT_MS,
  DEFAULT_SSE_HIGH_WATER_MARK,
  resolveSseBudgets,
} from '../runtime/budgets.js';
import type { AgentRuntimeBudgets, SseAdapterBudgets } from '../runtime/budgets.js';
import { RunTaskError } from '../runtime/run-handle.js';
import { formatSseEvent, prepareSseResponse, sseResponseHeaders } from '../transport/sse.js';
import type { PrepareSseResponseOptions } from '../transport/sse.js';

export interface SendMessagesResult {
  messages: unknown[];
  ok: boolean;
}

type BeforeDone = (messages: unknown[]) => unknown | Promise<unknown>;

export interface SendMessagesOptions {
  signal?: AbortSignal;
  streamDelayMs?: number;
}

const CANCELED_OUTPUT_GRACE_MS = 100;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type AgentStreamError = Error & {
  boundaryCode?: A2UIErrorCode;
  diagnostics?: readonly ComponentSchemaDiagnostic[];
};

function createAgentStreamError(
  message: string,
  diagnostics?: readonly ComponentSchemaDiagnostic[],
  boundaryCode?: A2UIErrorCode,
) {
  const error = new Error(message) as AgentStreamError;
  if (diagnostics !== undefined) error.diagnostics = diagnostics;
  if (boundaryCode !== undefined) error.boundaryCode = boundaryCode;
  return error;
}

/** 响应占用需要的全部选项：运行标识头与背压高水位。 */
export type ClaimSseOptions = PrepareSseResponseOptions & { highWaterMark?: number };

function createSseStream(options?: { highWaterMark?: number }): PassThrough {
  // 契约默认 1 MiB（SPEC §6.6）：超过即暂停读取，尊重背压。
  const highWaterMark = options?.highWaterMark ?? DEFAULT_SSE_HIGH_WATER_MARK;
  assertPositiveSafeInteger('sse.highWaterMarkBytes', highWaterMark);
  return new PassThrough({ highWaterMark });
}

/**
 * Claim the HTTP response for an SSE stream, synchronously.
 *
 * Koa only hands `ctx.body` to the socket in `respond()`, which runs after the
 * middleware chain settles. Two consequences, both handled here:
 *
 * 1. The response must be claimed before the caller returns to the middleware
 *    chain. Claiming later — for example inside a per-surface queue callback —
 *    leaves `ctx.body` unset when Koa responds, so the client receives a 404
 *    while the queued run keeps streaming and committing.
 * 2. Koa's own piping must not be what starts the stream. If the host awaits
 *    `sendAgentRun`, the chain settles only after the run finishes and the whole
 *    stream would be buffered into one burst. `ctx.respond = false` takes over
 *    the response lifecycle so bytes flow from the moment of the claim, no
 *    matter when — or whether — the caller returns.
 *
 * Response headers (including the run id header when `options.runId` is given)
 * are written by `prepareSseResponse` before `flushHeaders`, so a claimed
 * response — queued runs included — carries its identity from the moment it is
 * occupied.
 */
export function claimSseResponse(ctx: Koa.Context, options?: ClaimSseOptions): PassThrough {
  prepareSseResponse(ctx, options);
  const stream = createSseStream(options);
  const previousRespond = ctx.respond;
  try {
    ctx.body = stream;
    ctx.respond = false;
    ctx.res.flushHeaders?.();
    stream.pipe(ctx.res);
  } catch (error) {
    stream.unpipe(ctx.res);
    stream.destroy();
    ctx.body = null;
    ctx.respond = previousRespond;
    throw error;
  }
  // respond() is no longer what connects the body, so Koa's stream error
  // forwarding is gone too. Report instead of letting an 'error' event go
  // unhandled; the sender always ends the stream, so the response still closes.
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPIPE') return;
    ctx.onerror?.(error);
  });
  return stream;
}

/**
 * 原生 http 版的响应占用（`sendAgentRunHttp` 与 HTTP 处理器共用），时序与 Koa 版
 * 一致：状态与全部响应头（含运行标识头）先于任何字节到达连接，随后交给 pipe。
 * Koa 把 `ctx.set` 的头推迟到 `respond()` 统一写出，原生响应没有这一步，所以这里
 * 直接 `writeHead`——响应头已发出或连接已关闭时它同步抛错，响应不被占用。
 * 头发出之后的失败撤不回占用：断开连接，不让客户端等一个再无下文的流。
 */
export function claimSseResponseHttp(
  res: ServerResponse,
  options: ClaimSseOptions,
  report: (error: Error) => void,
): PassThrough {
  const headers = sseResponseHeaders(options);
  const stream = createSseStream(options);
  // 逐个 setHeader 再 writeHead：占用之后宿主仍能经 res.getHeader() 读到这批头
  //（writeHead 直接带对象时 Node 不保留它们）。
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.writeHead(200);
  try {
    res.flushHeaders?.();
    stream.pipe(res);
  } catch (error) {
    stream.unpipe(res);
    stream.destroy();
    res.destroy();
    throw error;
  }
  // 原生响应没有 Koa 的 onerror：发送层的 error 事件经诊断回调报告，不留给进程
  // 当未处理异常；发送层总会结束这个流，响应照常关闭。
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPIPE') return;
    report(error);
  });
  return stream;
}

/** Write one guarded stream into an already-claimed response body. Always ends the stream. */
async function pumpMessages(
  stream: PassThrough,
  messages: Iterable<unknown> | AsyncIterable<unknown>,
  idPrefix: string,
  sequence: AgentSequenceOptions,
  beforeDone: BeforeDone,
  options: SendMessagesOptions,
): Promise<SendMessagesResult> {
  const sent: unknown[] = [];
  if (options.signal?.aborted) {
    stream.end();
    return { messages: [], ok: false };
  }

  const streamDelayMs = options.streamDelayMs ?? 200;
  try {
    let index = 0;
    let hasRoot = sequence.kind === 'action';
    const streamState = createAgentStreamState(sequence);
    for await (const candidate of messages) {
      if (options.signal?.aborted) throw new Error('客户端断开，Agent 流已取消');
      const protocolResult = validateProtocolMessage(candidate);
      if (!protocolResult.ok || !protocolResult.message) {
        throw createAgentStreamError(
          protocolResult.error?.message ?? 'A2UI 消息结构非法',
          undefined,
          protocolResult.error?.code,
        );
      }
      const profileError = validateNexusProfileMessage(protocolResult.message);
      if (profileError) {
        throw createAgentStreamError(profileError.message, undefined, profileError.code);
      }
      const result = { ok: true, message: protocolResult.message };
      const sequenceIssue = validateAgentStreamMessageDetailed(
        result.message,
        index,
        sequence,
        streamState,
      );
      if (sequenceIssue) {
        throw createAgentStreamError(
          sequenceIssue.message,
          sequenceIssue.diagnostics,
          sequenceIssue.boundaryCode,
        );
      }
      if (
        'updateComponents' in result.message &&
        result.message.updateComponents.components.some((component) => component.id === 'root')
      ) {
        hasRoot = true;
      }

      stream.write(formatSseEvent('message', result.message, `${idPrefix}:${index}`));
      sent.push(result.message);
      index += 1;
      await sleep(streamDelayMs);
      if (options.signal?.aborted) throw new Error('客户端断开，Agent 流已取消');
    }
    if (sent.length === 0 && sequence.kind !== 'action')
      throw new Error('Agent 没有返回 A2UI 消息');
    if (!hasRoot) throw new Error('生成流必须包含 id 为 root 的组件');
    const finalIssue = validateAgentStreamFinalDetailed(sequence, streamState);
    if (finalIssue) {
      throw createAgentStreamError(
        finalIssue.message,
        finalIssue.diagnostics,
        finalIssue.boundaryCode,
      );
    }
    const commit = await beforeDone(sent);
    stream.write(formatSseEvent('done', commit ?? {}, `${idPrefix}:done`));
  } catch (error) {
    const streamError = error as AgentStreamError;
    const diagnostics = streamError.diagnostics;
    stream.write(
      formatSseEvent('error', {
        code: 'AGENT_STREAM_ERROR',
        boundaryCode: streamError.boundaryCode,
        message: error instanceof Error ? error.message : 'Agent 流式输出失败',
        ...(diagnostics ? { diagnostics } : {}),
      }),
    );
    return { messages: sent, ok: false };
  } finally {
    stream.end();
  }
  return { messages: sent, ok: true };
}

/**
 * Raw guarded-stream utility: the caller owns framing and naming (`idPrefix`).
 * Unlike `sendAgentRun` this is not an SDK run — no run record, no `runId`, and
 * its terminal `done` does not carry a `NexusSurfaceCommit`.
 */
export function sendMessages(
  ctx: Koa.Context,
  messages: Iterable<unknown> | AsyncIterable<unknown>,
  idPrefix: string,
  sequence: AgentSequenceOptions,
  beforeDone: BeforeDone = () => undefined,
  options: SendMessagesOptions = {},
): Promise<SendMessagesResult> {
  const stream = claimSseResponse(ctx);
  return pumpMessages(stream, messages, idPrefix, sequence, beforeDone, options).catch(() => ({
    messages: [],
    ok: false,
  }));
}

export interface SendAgentRunOptions {
  /** 附加取消源；不替代 sender 自己的 req/res 断连监听。 */
  signal?: AbortSignal;
  /** 演示用逐条间隔 ms（默认 0，不再人为限速；真实背压由 drain 闸门承担）。 */
  streamDelayMs?: number;
  /** SSE 背压预算（S3.6.3）；缺省用契约默认（HWM 1 MiB、慢消费 30s）。 */
  sse?: { highWaterMarkBytes?: number; slowConsumerTimeoutMs?: number };
  /** 自定义 run 的 run 级消息流预算（缺省契约默认，预算默认常开）。 */
  budgets?: AgentRuntimeBudgets;
  /** Defaults to the SDK run owner; custom runs require one. A different owner is rejected. */
  manager?: AgentRunManager;
  /** 自定义 AgentRun 的扩展故障诊断；SDK 句柄使用 runtime 装配的诊断回调。 */
  onRunDiagnostic?: (diagnostic: NexusRunDiagnostic) => void;
  dispose?: () => void;
}

/** 由 runtime 预算解析发送层 SSE 选项（Koa 路由与 HTTP 处理器的装配都用它）。 */
export function sseOptionsFromBudgets(budgets?: AgentRuntimeBudgets): SseAdapterBudgets {
  const resolved = resolveSseBudgets(budgets);
  return {
    highWaterMarkBytes: resolved.highWaterMarkBytes,
    slowConsumerTimeoutMs: resolved.slowConsumerTimeoutMs,
  };
}

/**
 * 薄发送层依赖的句柄端口（S3.5.1 接口隔离）：发送只消费事件、终态与取消，
 * 不触碰任务侧内部 API（lifecycle/abortSignal/emit*）。RuntimeRunHandle 结构
 * 性满足该端口；测试替身亦按此最小面实现。setEmitGate 是 S3.6.3 的可选背压
 * 闸门：安装后任务侧 message 发出前等待闸门，drain/断连/取消/慢消费超时放行。
 */
interface SessionEventSource {
  readonly runId: string;
  readonly surfaceId: string;
  readonly result: Promise<RunOutcome>;
  subscribe(listener: RuntimeRunListener): () => void;
  cancel(): void;
  interrupt?(error: RunTaskError): void;
  setEmitGate?(gate: (() => Promise<void>) | undefined, onInterrupt?: () => void): void;
}

/**
 * 发送层用到的连接面：Koa 的 `ctx.req`/`ctx.res` 与 Node 原生的请求/响应对象是
 * 同一组类型。断连唤醒与取消只依赖 req/res 的事件，不依赖 Koa Context。
 */
export interface SendConnection {
  /** Koa 测试替身的 Context 可不带 req；断连仍有 res.close 兜底。 */
  req?: IncomingMessage;
  res: ServerResponse;
}

/** 发送入口可占用的 HTTP 连接：Koa 路由与原生 http 处理器各提供自己的占用实现。 */
export interface SendExchange extends SendConnection {
  /**
   * 同步占用 SSE 响应并返回写出流。`report` 接收发送层 error 事件里除 EPIPE 外的
   * 连接层错误（EPIPE 是客户端先断开，属正常收尾）。
   */
  claim(
    options: PrepareSseResponseOptions & { highWaterMark?: number },
    report: (error: Error) => void,
  ): PassThrough;
}

/**
 * 两个公开入口（Koa 的 `sendAgentRun`、原生 http 的 `sendAgentRunHttp`）与 HTTP
 * 处理器共用的发送主体，契约相同（DESIGN D3）：
 * - 同步段：预算/参数校验、运行所有者校验、响应占用；任一失败都在占用前同步
 *   抛出，并按既有顺序收敛运行与 `dispose`；
 * - 占用成功后返回的 Promise 在终态事件写出后落定，之后不再 reject。
 * `entry` 只用于报错文案指出是哪个入口；`claim` 是各传输自己的响应占用。
 */
function sendRun(
  entry: 'sendAgentRun' | 'sendAgentRunHttp',
  run: AgentRun | RuntimeRunHandle,
  options: SendAgentRunOptions,
  claim: SendExchange['claim'],
  connection: SendConnection,
): Promise<SendMessagesResult> {
  try {
    assertPositiveSafeInteger(
      'sse.highWaterMarkBytes',
      options.sse?.highWaterMarkBytes ?? DEFAULT_SSE_HIGH_WATER_MARK,
    );
    assertPositiveSafeInteger(
      'sse.slowConsumerTimeoutMs',
      options.sse?.slowConsumerTimeoutMs ?? DEFAULT_SLOW_CONSUMER_TIMEOUT_MS,
    );
    if (
      options.streamDelayMs !== undefined &&
      (!Number.isSafeInteger(options.streamDelayMs) || options.streamDelayMs < 0)
    )
      throw new Error('streamDelayMs 必须为非负安全整数');
  } catch (error) {
    if (run instanceof RuntimeRunHandle) run.cancel();
    options.dispose?.();
    throw error;
  }
  const claimOptions = { highWaterMark: options.sse?.highWaterMarkBytes };
  const reporterFor =
    (source: { readonly runId: string; readonly surfaceId: string }) =>
    (error: Error): void => {
      reportRunDiagnostic(options.onRunDiagnostic, {
        runId: source.runId,
        surfaceId: source.surfaceId,
        stage: 'sse-output',
        message: error.message,
      });
    };
  // Identity/owner/capacity validation stays synchronous: callers may rely on
  // a throw before any response claim (S2 contract kept).
  if (run instanceof RuntimeRunHandle) {
    if (options.manager && options.manager !== run.manager) {
      options.dispose?.();
      throw new Error(`${entry} manager 必须与 adapter 的 runManager 所有者一致`);
    }
    // S2 同步占用契约（DESIGN D3）：claim 留在本同步段，占用失败同步抛给
    // 调用方；容量预留已在入队时完成。占用失败同时收敛运行记录（排队 → canceled；
    // 已开跑 → abort 后由任务侧收敛，确认提交仍胜出）。
    let stream: PassThrough;
    try {
      stream = claim({ ...claimOptions, runId: run.runId }, reporterFor(run));
    } catch (error) {
      run.cancel();
      options.dispose?.();
      throw error;
    }
    return sendScheduledRun(run, options, stream, connection);
  }
  // 自定义 run：托管/调度/容量组合属于运行模块（startCustomRunTask，含宿主
  // run 的恰好一次清理）；传输层只负责占用响应与转发 Session 事件。
  let handle: RuntimeRunHandle;
  try {
    handle = startCustomRunTask(run, options);
  } catch (error) {
    options.dispose?.();
    throw error;
  }
  let stream: PassThrough;
  try {
    stream = claim({ ...claimOptions, runId: handle.runId }, reporterFor(handle));
  } catch (error) {
    handle.cancel();
    options.dispose?.();
    throw error;
  }
  return sendScheduledRun(handle, options, stream, connection);
}

/**
 * Stream one scheduled run (or a wrapped custom `AgentRun`) into the Koa `ctx`.
 *
 * S3.5 thin adapter (SPEC §6.7): the sender owns only the response claim, SSE
 * serialization and connection teardown — no Catalog interpretation, no queue,
 * no manager, no commit. Per-surface serialization belongs to the runtime
 * scheduler; custom-run wrapping lives in `startCustomRunTask` (runtime module),
 * so every run reaches the wire as a handle whose Session events are forwarded.
 *
 * Contract kept from S2 (DESIGN D3): the SSE response is claimed synchronously
 * before this function returns, `X-Nexus-Run-Id` is written before
 * `flushHeaders` (queued runs included), and both `void` and `await` call
 * styles stream per-event. The returned promise settles after the terminal
 * event has been written; it never rejects after a successful claim.
 */
export function sendAgentRun(
  ctx: Koa.Context,
  run: AgentRun | RuntimeRunHandle,
  options: SendAgentRunOptions = {},
): Promise<SendMessagesResult> {
  return sendRun(
    'sendAgentRun',
    run,
    options,
    (claimOptions) => claimSseResponse(ctx, claimOptions),
    { req: ctx.req, res: ctx.res },
  );
}

/**
 * `sendAgentRun` 的原生 http 版：不依赖 Koa，接 Node 自带的
 * `IncomingMessage`/`ServerResponse`（Express 的 `req`/`res`、Fastify 的
 * `request.raw`/`reply.raw` 同样可用）。治理与 Koa 版是同一份实现——背压闸门、慢消费
 * 与最终响应期限、断连即取消、终态后 dispose；帧格式相同，`@nexus-ui/client` 的
 * 默认 transport 可直接消费。
 *
 * 契约同 `sendAgentRun`：调用时同步占用响应（状态 200、SSE 头与
 * `X-Nexus-Run-Id` 在函数返回前到达连接），占用失败同步抛出；占用成功后返回的
 * Promise 在终态事件写出后落定，不再 reject。
 */
export function sendAgentRunHttp(
  req: IncomingMessage,
  res: ServerResponse,
  run: AgentRun | RuntimeRunHandle,
  options: SendAgentRunOptions = {},
): Promise<SendMessagesResult> {
  return sendRun(
    'sendAgentRunHttp',
    run,
    options,
    (claimOptions, report) => claimSseResponseHttp(res, claimOptions, report),
    { req, res },
  );
}

/** HTTP 处理器与 Koa 路由经同一连接面发送：响应怎么占用由 `exchange.claim` 决定。 */
export function sendAgentRunVia(
  exchange: SendExchange,
  run: AgentRun | RuntimeRunHandle,
  options: SendAgentRunOptions,
): Promise<SendMessagesResult> {
  return sendRun('sendAgentRun', run, options, exchange.claim, exchange);
}

async function sendScheduledRun(
  handle: SessionEventSource,
  options: SendAgentRunOptions,
  stream: PassThrough,
  connection: SendConnection,
): Promise<SendMessagesResult> {
  const { res } = connection;
  const messages: unknown[] = [];
  let settle!: (result: SendMessagesResult) => void;
  const finished = new Promise<SendMessagesResult>((resolve) => {
    settle = resolve;
  });
  const timeoutMs = options.sse?.slowConsumerTimeoutMs ?? DEFAULT_SLOW_CONSUMER_TIMEOUT_MS;
  const delayMs = options.streamDelayMs ?? 0;
  let drainPending = false;
  let gateClosed = false;
  let wakeGate: (() => void) | undefined;
  let drainTimer: ReturnType<typeof setTimeout> | undefined;
  let finalTimer: ReturnType<typeof setTimeout> | undefined;
  let delayTimer: ReturnType<typeof setTimeout> | undefined;
  let wakeDelay: (() => void) | undefined;
  let terminal: SendMessagesResult | undefined;
  let cleaned = false;
  let failure: RunTaskError | undefined;
  let unsubscribe = (): void => {};
  let detachConnection = (): void => {};
  let detachAbortWake = (): void => {};
  const releaseGate = (): void => {
    const wake = wakeGate;
    wakeGate = undefined;
    wake?.();
  };
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(drainTimer);
    clearTimeout(finalTimer);
    clearTimeout(delayTimer);
    gateClosed = true;
    wakeDelay?.();
    releaseGate();
    unsubscribe();
    handle.setEmitGate?.(undefined);
    stream.off('drain', onDrain);
    stream.off('error', onError);
    stream.off('close', onStreamClose);
    res.off('finish', onFinish);
    res.off('close', onClose);
    res.off('error', onError);
    detachAbortWake();
    detachConnection();
    try {
      options.dispose?.();
    } catch (error) {
      reportRunDiagnostic(options.onRunDiagnostic, {
        runId: handle.runId,
        surfaceId: handle.surfaceId,
        stage: 'run-dispose',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };
  const failTransport = (): void => {
    if (cleaned) return;
    failure = new RunTaskError('AGENT_STREAM_ERROR', `SSE 输出未能在 ${timeoutMs}ms 内恢复或结束`);
    gateClosed = true;
    releaseGate();
    if (handle.interrupt) handle.interrupt(failure);
    else handle.cancel();
    settle({ messages, ok: false });
    cleanup();
    stream.unpipe(res);
    stream.destroy();
    res.destroy();
  };
  const onDrain = (): void => {
    drainPending = false; // drain can precede the next candidate/gate
    clearTimeout(drainTimer);
    drainTimer = undefined;
    releaseGate();
  };
  const onFinish = (): void => {
    settle(terminal ?? { messages, ok: false });
    cleanup();
  };
  const onClose = (): void => {
    if (!res.writableFinished) {
      // The shared connection listener owns cancel; avoid a second invocation.
      settle({ messages, ok: false });
    } else settle(terminal ?? { messages, ok: false });
    cleanup();
    stream.destroy();
  };
  const onError = (): void => failTransport();
  const onStreamClose = (): void => {
    if (!stream.writableFinished && !cleaned) failTransport();
  };
  stream.on('drain', onDrain);
  stream.on('error', onError);
  stream.on('close', onStreamClose);
  res.on('finish', onFinish);
  res.on('close', onClose);
  res.on('error', onError);
  const gate = async (): Promise<void> => {
    if (delayMs > 0 && !gateClosed)
      await new Promise<void>((resolve) => {
        delayTimer = setTimeout(() => {
          wakeDelay = undefined;
          resolve();
        }, delayMs);
        wakeDelay = () => {
          clearTimeout(delayTimer);
          wakeDelay = undefined;
          resolve();
        };
      });
    if (failure) throw failure;
    if (drainPending && !gateClosed)
      await new Promise<void>((resolve) => {
        wakeGate = resolve;
      });
    if (failure) throw failure;
  };
  handle.setEmitGate?.(gate, () => {
    gateClosed = true;
    wakeDelay?.();
    releaseGate();
  });
  const write = (frame: string): void => {
    if (cleaned || stream.destroyed) return;
    if (!stream.write(frame)) {
      drainPending = true;
      drainTimer ??= setTimeout(failTransport, timeoutMs);
    }
  };
  unsubscribe = handle.subscribe((event) => {
    switch (event.type) {
      case 'start':
        write(formatSseEvent('start', event, `${handle.runId}:start`));
        break;
      case 'message':
        write(formatSseEvent('message', event.message, `${handle.runId}:${messages.length}`));
        messages.push(event.message);
        break;
      case 'done':
        terminal = { messages, ok: true };
        write(formatSseEvent('done', event.commit, `${handle.runId}:done`));
        break;
      case 'error': {
        const { type: _discriminator, ...payload } = event;
        terminal = { messages, ok: false };
        write(formatSseEvent('error', payload, `${handle.runId}:error`));
        break;
      }
    }
  });
  detachConnection = attachDisconnectTeardown(handle, options, connection);
  detachAbortWake = attachAbortWake(options, connection, () => {
    gateClosed = true;
    wakeDelay?.();
    releaseGate();
  });
  void handle.result
    .catch(() => undefined)
    .then((outcome) => {
      if (cleaned) return;
      stream.end();
      if (res.writableFinished) onFinish();
      else
        finalTimer = setTimeout(
          failTransport,
          outcome?.terminal === 'canceled'
            ? Math.min(timeoutMs, CANCELED_OUTPUT_GRACE_MS)
            : timeoutMs,
        );
    });
  return finished;
}

function attachAbortWake(
  options: SendAgentRunOptions,
  connection: SendConnection,
  wake: () => void,
): () => void {
  if (typeof connection.req?.once === 'function') connection.req.once('aborted', wake);
  if (typeof connection.res?.once === 'function') connection.res.once('close', wake);
  options.signal?.addEventListener('abort', wake, { once: true });
  return () => {
    options.signal?.removeEventListener('abort', wake);
    if (typeof connection.req?.off === 'function') connection.req.off('aborted', wake);
    if (typeof connection.res?.off === 'function') connection.res.off('close', wake);
  };
}

function attachDisconnectTeardown(
  handle: SessionEventSource,
  options: SendAgentRunOptions,
  connection: SendConnection,
): () => void {
  let canceled = false;
  const abortSignal = (): void => {
    if (canceled) return;
    canceled = true;
    handle.cancel();
  };
  const abort = (): void => {
    if (connection.res?.writableEnded === false) abortSignal();
  };
  if (typeof connection.req?.once === 'function') connection.req.once('aborted', abort);
  if (typeof connection.res?.once === 'function') connection.res.once('close', abort);
  options.signal?.addEventListener('abort', abortSignal, { once: true });
  if (
    options.signal?.aborted ||
    connection.req?.aborted ||
    (connection.res?.destroyed && !connection.res.writableEnded)
  )
    abortSignal();
  return () => {
    options.signal?.removeEventListener('abort', abortSignal);
    if (typeof connection.req?.off === 'function') connection.req.off('aborted', abort);
    if (typeof connection.res?.off === 'function') connection.res.off('close', abort);
  };
}
