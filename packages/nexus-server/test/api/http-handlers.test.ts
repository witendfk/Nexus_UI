import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import Koa from 'koa';
import { parseSessionEvent } from '@nexus-ui/core';
import { createCatalogContractHash } from '../../src/agent/catalog-contract';
import type { AgentRuntimeOptions } from '../../src/runtime/agent-runtime';
import {
  DEFAULT_MAX_BODY_SIZE,
  NEXUS_RUN_ID_HEADER,
  createAgentHttpHandlers,
  createAgentRouter,
  sseOptionsFromBudgets,
} from '../../src/index';
import type { AgentRuntime, RuntimeRunHandle } from '../../src/index';
import {
  TEST_CATALOG_ACTIONS,
  TEST_CATALOG_ID,
  createTestRegistry,
} from '../../tests/helpers/test-catalog';
// 对测共用的夹具在 ./harness.ts（S6.5 起；本文件原先内含同一份实现）。
import { clientOf, closeServer, framesOf, jsonOf, listen } from './harness';
import { makeRuntime, surfaceMessages } from './harness';
import type { Frame, Reply } from './harness';

/**
 * S6.1 不依赖 Koa 的 HTTP 处理器与 Koa 路由的对测（SPEC §5.4/§6.7）：同一份装配
 * 分别接到 `createAgentRouter` 与 `createAgentHttpHandlers`，同一组请求在两条路径上
 * 比较状态码、拒绝响应体与 SSE 帧；慢消费在两条路径上都是 AGENT_STREAM_ERROR 且
 * 不提交。处理器自身的契约（占用后落定、access 上下文、只在占用前 reject、请求体
 * 超时）单独核对。
 */

const registry = createTestRegistry();
const HASH = createCatalogContractHash(registry.require(TEST_CATALOG_ID));
const ACTION_NAME = TEST_CATALOG_ACTIONS[0];
const GENERATE = '/api/a2ui/generate';
const EVENT = '/api/a2ui/event';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Host {
  name: 'koa' | 'http';
  port: number;
  runtime: AgentRuntime;
  /** 发起 POST，不等响应体（排队运行的响应在释放前不会结束）。 */
  send(path: string, body: unknown, headers?: Record<string, string>): Promise<Response>;
  reply(path: string, body: unknown, headers?: Record<string, string>): Promise<Reply>;
  close(): Promise<void>;
}

/**
 * 宿主在原生 http 上的分派：路径归宿主，请求语义归处理器。处理器只在占用之前
 * reject；这里 reject 后直接断开（没有可回的响应）。
 */
function createHandlerServer(handlers: {
  generate(req: IncomingMessage, res: ServerResponse): Promise<void>;
  action(req: IncomingMessage, res: ServerResponse): Promise<void>;
}): Server {
  return createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    if (pathname === GENERATE) handlers.generate(req, res).catch(() => res.destroy());
    else if (pathname === EVENT) handlers.action(req, res).catch(() => res.destroy());
    else res.writeHead(404).end();
  });
}

/**
 * 同一份装配接到 Koa 路由与原生 http 处理器，各起一个服务。
 * `options` 是函数时每个运行时各取一次（需要各自独立的闸门时用）。
 */
async function startPair(
  options: Partial<AgentRuntimeOptions> | (() => Partial<AgentRuntimeOptions>) = {},
): Promise<[Host, Host]> {
  const koaRuntime = makeRuntime(typeof options === 'function' ? options() : options);
  const httpRuntime = makeRuntime(typeof options === 'function' ? options() : options);
  const app = new Koa();
  app.use(createAgentRouter({ adapter: koaRuntime.adapter }).routes());
  const koaServer = app.listen(0, '127.0.0.1') as Server;
  const httpServer = createHandlerServer(createAgentHttpHandlers({ runtime: httpRuntime }));
  httpServer.listen(0, '127.0.0.1');
  await Promise.all(
    [koaServer, httpServer].map(
      (server) => new Promise<void>((resolve) => server.once('listening', resolve)),
    ),
  );
  const hosts: Host[] = (
    [
      ['koa', koaServer, koaRuntime],
      ['http', httpServer, httpRuntime],
    ] as const
  ).map(([name, server, runtime]) => {
    const { port } = server.address() as AddressInfo;
    return {
      name,
      runtime,
      port,
      ...clientOf(`http://127.0.0.1:${port}`),
      close: () => closeServer(server),
    };
  });
  return hosts as [Host, Host];
}

const generateBody = () => ({ message: '对测生成', catalogId: TEST_CATALOG_ID });

function envelope(surfaceId: string, surfaceRevision: number, actionId: string) {
  return {
    message: {
      version: 'v0.9',
      action: {
        name: ACTION_NAME,
        surfaceId,
        sourceComponentId: 'confirm',
        timestamp: new Date().toISOString(),
        context: {},
        actionId,
      },
    },
    nexus: { sessionVersion: 1, actionId, surfaceRevision, catalogHash: HASH, inputs: [] },
  };
}

/** 生成一次，返回响应与帧形状。 */
async function generateOn(host: Host): Promise<{ reply: Reply; frames: Frame[] }> {
  const reply = await host.reply(GENERATE, generateBody());
  return { reply, frames: framesOf(reply) };
}

/** 慢消费用的大流：远超 loopback 上内核收发缓冲与各级水位之和，保证背压真实发生。 */
const SLOW_MESSAGES = 240;
const SLOW_PAYLOAD_BYTES = 80_000;
const SLOW_STREAM_BYTES = SLOW_MESSAGES * SLOW_PAYLOAD_BYTES;
const SLOW_SURFACE = 'handlers-slow';

function slowOptions(): Partial<AgentRuntimeOptions> {
  return {
    createSurfaceId: () => SLOW_SURFACE,
    budgets: { slowConsumerTimeoutMs: 300, maxTotalBytesPerRun: 64_000_000 },
    createGenerationSource: (request) =>
      (async function* () {
        yield* surfaceMessages(request.surfaceId);
        for (let i = 0; i < SLOW_MESSAGES; i++)
          yield {
            version: 'v0.9',
            updateDataModel: {
              surfaceId: request.surfaceId,
              value: { fill: 'x'.repeat(SLOW_PAYLOAD_BYTES), i },
            },
          };
      })(),
  };
}

/** 两条路径都经 adapter 入队：包住它就能拿到入队成功的句柄，读到运行的权威终态。 */
function captureHandles(runtime: AgentRuntime, sink: RuntimeRunHandle[]): void {
  const adapter = runtime.adapter;
  const enqueueGeneration = adapter.enqueueGeneration.bind(adapter);
  adapter.enqueueGeneration = async (request, prepare) => {
    const outcome = await enqueueGeneration(request, prepare);
    if (outcome.accepted) sink.push(outcome.run);
    return outcome;
  };
}

/** 发起 POST，读到首块响应后停读；`finish` 恢复读取直到连接关闭（或 5 s）。 */
async function postAndStall(port: number, path: string): Promise<{ finish(): Promise<string> }> {
  const body = JSON.stringify(generateBody());
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => undefined);
  const chunks: Buffer[] = [];
  socket.on('data', (chunk) => chunks.push(chunk));
  const firstChunk = new Promise<void>((resolve) => socket.once('data', () => resolve()));
  await new Promise<void>((resolve) => socket.once('connect', resolve));
  socket.write(
    `POST ${path} HTTP/1.1\r\nHost: r\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
  );
  await firstChunk;
  socket.pause();
  return {
    finish: () =>
      new Promise<string>((resolve) => {
        const timer = setTimeout(() => resolve(Buffer.concat(chunks).toString('utf8')), 5_000);
        socket.once('close', () => {
          clearTimeout(timer);
          resolve(Buffer.concat(chunks).toString('utf8'));
        });
        socket.resume();
      }),
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: 超过 ${ms}ms 未落定`)), ms);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

/** 抹掉随运行变化的 runId，保留结构与结论字段。 */
function anonymized(frames: Frame[]): Frame[] {
  return frames.map((frame) => ({
    event: frame.event,
    data: JSON.parse(JSON.stringify(frame.data).replace(/"runId":"[^"]*"/g, '"runId":"<runId>"')),
  }));
}

describe('Koa 路由与原生 http 处理器：同一组请求的结论相同', () => {
  it('正常生成：两条路径的 SSE 帧形状相同，都带运行标识头与固定提交', async () => {
    const pair = await startPair();
    try {
      const results = [];
      for (const host of pair) results.push(await generateOn(host));
      const [left, right] = results;
      assert.equal(left.reply.status, 200);
      assert.equal(right.reply.status, 200);
      assert.deepEqual(anonymized(right.frames), anonymized(left.frames));
      assert.deepEqual(
        left.frames.map((frame) => frame.event),
        ['start', 'message', 'message', 'message', 'done'],
      );
      const runIds: string[] = [];
      for (const { reply, frames } of results) {
        const start = frames[0].data as { surfaceId: string; catalogHash: string };
        const done = frames.at(-1)?.data as { runId: string; surfaceRevision: number };
        assert.equal(start.catalogHash, HASH);
        assert.equal(reply.headers.get('x-nexus-run-id'), done.runId, '运行标识头与 done 同值');
        assert.equal(reply.headers.get('cache-control'), 'no-cache, no-transform');
        assert.equal(done.surfaceRevision, 1);
        runIds.push(done.runId);
      }
      assert.notEqual(runIds[0], runIds[1], '两条路径是两次各自独立的运行');
    } finally {
      await Promise.all(pair.map((host) => host.close()));
    }
  });

  it('正常 action 与旧基准拒绝：两条路径的帧形状相同', async () => {
    const pair = await startPair();
    try {
      const shapes = [];
      for (const host of pair) {
        const generated = await generateOn(host);
        const commit = generated.frames.at(-1)?.data as {
          surfaceId: string;
          surfaceRevision: number;
        };
        const actioned = framesOf(
          await host.reply(
            EVENT,
            envelope(commit.surfaceId, commit.surfaceRevision, `action-${host.name}`),
          ),
        );
        const stale = framesOf(
          await host.reply(EVENT, envelope(commit.surfaceId, commit.surfaceRevision + 5, 'stale')),
        );
        shapes.push({ actioned, stale });
      }
      assert.deepEqual(anonymized(shapes[1].stale), anonymized(shapes[0].stale));
      assert.deepEqual(anonymized(shapes[1].actioned), anonymized(shapes[0].actioned));
      assert.deepEqual(
        shapes[0].actioned.map((frame) => frame.event),
        ['start', 'message', 'done'],
      );
      assert.equal(
        (shapes[0].actioned.at(-1)?.data as { surfaceRevision: number }).surfaceRevision,
        2,
      );
      assert.deepEqual(
        shapes[0].stale.map((frame) => frame.event),
        ['start', 'error'],
      );
      assert.equal(
        (shapes[0].stale.at(-1)?.data as { code: string }).code,
        'RUN_ADMISSION_REJECTED',
      );
    } finally {
      await Promise.all(pair.map((host) => host.close()));
    }
  });

  it('拒绝表：两条路径的状态码、错误码与文案逐字相同', async () => {
    const cases: Array<{
      name: string;
      path: string;
      body: unknown;
      headers?: Record<string, string>;
      status: number;
      error: string;
      message: string | RegExp;
    }> = [
      {
        name: 'Content-Type 不是 JSON',
        path: GENERATE,
        body: '{}',
        headers: { 'content-type': 'text/plain' },
        status: 400,
        error: 'INVALID_REQUEST',
        message: 'Content-Type 必须是 application/json',
      },
      {
        name: 'JSON 不合法',
        path: GENERATE,
        body: '{"catalogId":',
        status: 400,
        error: 'INVALID_REQUEST',
        message: /JSON/,
      },
      {
        name: '请求体超过上限',
        path: GENERATE,
        body: { catalogId: TEST_CATALOG_ID, pad: 'x'.repeat(DEFAULT_MAX_BODY_SIZE) },
        status: 400,
        error: 'INVALID_REQUEST',
        message: `请求体超过 ${DEFAULT_MAX_BODY_SIZE} 字节限制`,
      },
      {
        name: '生成请求体不是对象',
        path: GENERATE,
        body: [generateBody()],
        status: 400,
        error: 'INVALID_REQUEST',
        message: '请求体必须是 JSON 对象',
      },
      {
        name: 'action 请求体不是对象',
        path: EVENT,
        body: [],
        status: 400,
        error: 'INVALID_REQUEST',
        message: 'action 请求必须提供合法的 { message, nexus } envelope',
      },
      {
        name: 'message 不是字符串',
        path: GENERATE,
        body: { message: 1, catalogId: TEST_CATALOG_ID },
        status: 400,
        error: 'INVALID_REQUEST',
        message: 'message 必须是字符串',
      },
      {
        name: 'catalogId 不是字符串',
        path: GENERATE,
        body: { catalogId: 1 },
        status: 400,
        error: 'INVALID_REQUEST',
        message: 'catalogId 必须是字符串',
      },
      {
        name: '生成请求含未知字段',
        path: GENERATE,
        body: { ...generateBody(), extra: true },
        status: 400,
        error: 'INVALID_REQUEST',
        message: '生成请求包含未知字段',
      },
      {
        name: '缺 catalogId',
        path: GENERATE,
        body: {},
        status: 400,
        error: 'INVALID_REQUEST',
        message: /catalogId/,
      },
      {
        name: 'action 缺 nexus 信封',
        path: EVENT,
        body: { message: { version: 'v0.9', action: { name: ACTION_NAME, surfaceId: 's' } } },
        status: 400,
        error: 'INVALID_REQUEST',
        message: 'action 请求必须提供合法的 { message, nexus } envelope',
      },
    ];
    const pair = await startPair();
    try {
      for (const testCase of cases) {
        const replies: Reply[] = [];
        for (const host of pair) {
          replies.push(await host.reply(testCase.path, testCase.body, testCase.headers));
        }
        for (const reply of replies) {
          const body = jsonOf(reply);
          assert.equal(reply.status, testCase.status, `${testCase.name}：状态码`);
          assert.equal(body.error, testCase.error, `${testCase.name}：错误码`);
          if (typeof testCase.message === 'string')
            assert.equal(body.message, testCase.message, `${testCase.name}：文案`);
          else assert.match(body.message ?? '', testCase.message, `${testCase.name}：文案`);
          assert.equal(reply.headers.get('x-nexus-run-id'), null, '拒绝发生在占用之前');
        }
        assert.deepEqual(replies[1].text, replies[0].text, `${testCase.name}：两条路径逐字相同`);
      }
    } finally {
      await Promise.all(pair.map((host) => host.close()));
    }
  });

  it('access 拒绝与未配置：403 错误码在两条路径上相同，钩子各自收到本传输的上下文', async () => {
    const contexts: unknown[] = [];
    const denied = await startPair({
      access: {
        generate: (_request, context) => {
          contexts.push(context);
          return false;
        },
        action: () => false,
      },
    });
    const unconfigured = await startPair({ access: undefined });
    try {
      const action = envelope('handlers-access', 1, 'a1');
      for (const host of denied) {
        const generate = await host.reply(GENERATE, generateBody());
        assert.equal(generate.status, 403);
        assert.equal(jsonOf(generate).error, 'GENERATE_ACCESS_DENIED');
        assert.equal(generate.headers.get('x-nexus-run-id'), null);
        assert.equal(jsonOf(await host.reply(EVENT, action)).error, 'ACTION_ACCESS_DENIED');
      }
      for (const host of unconfigured) {
        const generate = await host.reply(GENERATE, generateBody());
        assert.equal(generate.status, 403);
        assert.equal(jsonOf(generate).error, 'GENERATE_ACCESS_NOT_CONFIGURED');
        assert.equal(jsonOf(await host.reply(EVENT, action)).error, 'ACTION_ACCESS_NOT_CONFIGURED');
      }
      // Koa 路由把 Koa Context 交给钩子；原生处理器交出的是本次请求的 { req, res }。
      const koaContext = contexts[0] as Koa.Context;
      assert.equal(typeof koaContext.set, 'function');
      assert.equal(koaContext.path, GENERATE);
      assert.deepEqual(Object.keys(contexts[1] as object).sort(), ['req', 'res']);
    } finally {
      await Promise.all([...denied, ...unconfigured].map((host) => host.close()));
    }
  });

  it('排队容量拒绝：两条路径都是 503 RUN_CAPACITY_REJECTED，且无运行标识头', async () => {
    const releases: Array<() => void> = [];
    // 每个运行时各自的闸门：首个运行的生成源挂在闸门上，占住这个 surface。
    const pair = await startPair(() => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      releases.push(release);
      let first = true;
      return {
        createSurfaceId: () => 'handlers-capacity',
        budgets: { maxQueuedPerSurface: 1 },
        createGenerationSource: (request) => {
          if (!first) return surfaceMessages(request.surfaceId);
          first = false;
          return (async function* () {
            await gate;
            yield* surfaceMessages(request.surfaceId);
          })();
        },
      };
    });
    const held: Array<Promise<string>> = [];
    try {
      for (const host of pair) {
        held.push(host.send(GENERATE, generateBody()).then((response) => response.text()));
        await sleep(30);
        const queued = await host.send(GENERATE, generateBody());
        assert.equal(queued.status, 200, `${host.name}：第一席排队仍被接受`);
        assert.ok(queued.headers.get('x-nexus-run-id'));
        const rejected = await host.reply(GENERATE, generateBody());
        assert.equal(rejected.status, 503);
        assert.equal(jsonOf(rejected).error, 'RUN_CAPACITY_REJECTED');
        assert.equal(rejected.headers.get('x-nexus-run-id'), null, '容量拒绝在占用之前');
      }
    } finally {
      for (const release of releases) release();
      await Promise.all(held);
      await Promise.all(pair.map((host) => host.close()));
    }
  });

  it('慢消费：同一个停读的客户端在两条路径上都让运行失败且不提交；持续读取的对照完整提交', async () => {
    // SSE 预算由 runtime 的同一份预算解析：处理器不另传也生效。
    assert.deepEqual(
      sseOptionsFromBudgets({ sseHighWaterMark: 4_096, slowConsumerTimeoutMs: 300 }),
      {
        highWaterMarkBytes: 4_096,
        slowConsumerTimeoutMs: 300,
      },
    );
    const stalled = await startPair(slowOptions());
    const control = await startPair(slowOptions());
    const handles: RuntimeRunHandle[] = [];
    for (const host of [...stalled, ...control]) captureHandles(host.runtime, handles);
    try {
      // 对照先行：同一 Catalog、同一条大流，客户端持续读取就完整下发并提交。
      for (const host of control) {
        const reply = await host.reply(GENERATE, generateBody());
        assert.equal(reply.status, 200);
        assert.match(reply.text.slice(-4_096), /event: done/, `${host.name}：持续读取收到终态`);
      }
      assert.equal(handles.length, control.length);
      for (const handle of handles) {
        const outcome = await handle.result;
        assert.ok(outcome.terminal === 'succeeded');
        assert.equal(outcome.commitState, 'committed');
      }

      const clients: Array<{ host: Host; finish(): Promise<string> }> = [];
      for (const host of stalled)
        clients.push({ host, finish: (await postAndStall(host.port, GENERATE)).finish });
      assert.equal(handles.length, stalled.length + control.length);
      for (const [index, client] of clients.entries()) {
        const { host } = client;
        const outcome = await withTimeout(
          handles[control.length + index].result,
          8_000,
          `${host.name} 慢消费`,
        );
        assert.ok(outcome.terminal === 'failed', `${host.name}：运行失败`);
        assert.equal(outcome.code, 'AGENT_STREAM_ERROR');
        // 失败原因钉在 SSE 慢消费期限上：不是别的路径把运行判死的。
        assert.match(outcome.message ?? '', /SSE 输出未能在 300ms 内恢复或结束/);
        assert.equal(outcome.commitState, 'notCommitted');
        const received = await client.finish();
        assert.doesNotMatch(received, /event: done/, `${host.name}：客户端没有收到终态`);
        assert.ok(
          received.length < SLOW_STREAM_BYTES,
          `${host.name}：流没有被无界缓冲下发（收到 ${received.length} 字节）`,
        );
        const records = host.runtime.listRuns(SLOW_SURFACE);
        assert.deepEqual(
          records.map((record) => record.state),
          ['failed'],
        );
        assert.equal(records[0].commit, undefined, '慢消费失败的运行没有留下提交');
      }
    } finally {
      await Promise.all([...stalled, ...control].map((host) => host.close()));
    }
  });
});

const postTo = (port: number, path: string, body: unknown = generateBody()) =>
  fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('S6.4 · 校验拒绝带官方 error 消息：两条路径相同', () => {
  interface ErrorFrame {
    runId: string;
    surfaceId: string;
    code: string;
    commitState: string;
    a2uiError?: {
      version: string;
      error: { code: string; surfaceId: string; path?: string; message: string };
    };
  }

  /** 指定生成源的两条路径各跑一次，返回 error 事件与帧形状。 */
  async function failingPair(
    source: NonNullable<AgentRuntimeOptions['createGenerationSource']>,
  ): Promise<{ errors: ErrorFrame[]; shapes: Frame[][]; pair: [Host, Host] }> {
    const pair = await startPair({ createGenerationSource: source });
    try {
      const errors: ErrorFrame[] = [];
      const shapes: Frame[][] = [];
      for (const host of pair) {
        const { frames } = await generateOn(host);
        shapes.push(anonymized(frames));
        const errorFrames = frames.filter((frame) => frame.event === 'error');
        assert.equal(errorFrames.length, 1, '恰有一个 error 事件');
        errors.push(errorFrames[0].data as ErrorFrame);
      }
      return { errors, shapes, pair };
    } finally {
      await Promise.all(pair.map((host) => host.close()));
    }
  }

  const guarded =
    (components: unknown[]): NonNullable<AgentRuntimeOptions['createGenerationSource']> =>
    (request) => [
      {
        version: 'v0.9',
        createSurface: { surfaceId: request.surfaceId, catalogId: TEST_CATALOG_ID },
      },
      { version: 'v0.9', updateComponents: { surfaceId: request.surfaceId, components } },
    ];

  it('组件属性不符合 Catalog：a2uiError 是 VALIDATION_FAILED，位置到本条消息的第几个组件的哪个字段', async () => {
    const { errors, shapes } = await failingPair(
      guarded([
        { id: 'root', component: 'Column', children: ['bad'] },
        { id: 'bad', component: 'Text', text: 123 },
      ]),
    );
    assert.deepEqual(shapes[1], shapes[0], '两条路径的帧逐字相同（runId 除外）');
    for (const error of errors) {
      assert.equal(error.code, 'RUN_FAILED');
      assert.equal(error.commitState, 'notCommitted', '被拒绝的运行不提交');
      assert.equal(shapes[0].at(-1)?.event, 'error', '没有 done');
      assert.deepEqual(error.a2uiError, {
        version: 'v0.9',
        error: {
          code: 'VALIDATION_FAILED',
          surfaceId: error.surfaceId,
          path: '/components/1/text',
          message: (error as { message?: string }).message,
        },
      });
    }
    // 同一个事件用 core 的 Session 解析器读回来：形状合法、JSON 往返不丢字段。
    for (const error of errors) {
      const parsed = parseSessionEvent('error', error);
      assert.equal(parsed.ok, true);
      assert.deepEqual(
        parsed.ok && parsed.event.type === 'error' ? parsed.event.a2uiError : null,
        error.a2uiError,
      );
    }
  });

  it('自引用：a2uiError 是 RECURSION_LIMIT_EXCEEDED，位置在引用所在的下标', async () => {
    const { errors } = await failingPair(
      guarded([{ id: 'root', component: 'Column', children: ['root'] }]),
    );
    for (const error of errors) {
      assert.equal(error.a2uiError?.error.code, 'RECURSION_LIMIT_EXCEEDED');
      assert.equal(error.a2uiError?.error.path, '/components/0/children/0');
    }
  });

  it('运行记录的权威失败结果带同一个 a2uiError：从运行句柄读到的与 wire 上的一致', async () => {
    const pair = await startPair({
      createGenerationSource: guarded([{ id: 'root', component: 'Column', children: ['root'] }]),
    });
    try {
      const handles: RuntimeRunHandle[] = [];
      for (const host of pair) captureHandles(host.runtime, handles);
      const wired: (ErrorFrame['a2uiError'] | undefined)[] = [];
      for (const host of pair) {
        const { frames } = await generateOn(host);
        wired.push((frames.find((frame) => frame.event === 'error')?.data as ErrorFrame).a2uiError);
      }
      assert.equal(handles.length, 2, '两条路径各入队一次');
      for (const [index, handle] of handles.entries()) {
        const outcome = await handle.result;
        assert.equal(outcome.terminal, 'failed');
        assert.deepEqual(outcome.terminal === 'failed' ? outcome.a2uiError : null, wired[index]);
      }
    } finally {
      await Promise.all(pair.map((host) => host.close()));
    }
  });

  it('对照：不是校验产生的失败（Agent 没有输出）不带 a2uiError，两条路径相同', async () => {
    const pair = await startPair({ createGenerationSource: () => [] });
    try {
      const events: string[][] = [];
      for (const host of pair) {
        const { frames } = await generateOn(host);
        const error = frames.find((frame) => frame.event === 'error')?.data as Record<
          string,
          unknown
        >;
        assert.equal(error.code, 'RUN_FAILED');
        assert.equal('a2uiError' in error, false, '非校验类失败不带官方 error 消息');
        events.push(frames.map((frame) => frame.event));
      }
      assert.deepEqual(events[1], events[0]);
    } finally {
      await Promise.all(pair.map((host) => host.close()));
    }
  });

  it('对照：正常生成没有 error 事件', async () => {
    const pair = await startPair();
    try {
      for (const host of pair) {
        const { frames } = await generateOn(host);
        assert.equal(
          frames.some((frame) => frame.event === 'error'),
          false,
        );
      }
    } finally {
      await Promise.all(pair.map((host) => host.close()));
    }
  });
});

describe('createAgentHttpHandlers 自身的契约', () => {
  it('处理器在响应被占用后落定：那一刻响应头已发出、运行标识可读，流在落定之后才写完', async () => {
    const handlers = createAgentHttpHandlers({ runtime: makeRuntime() });
    let observed: Record<string, unknown> | undefined;
    const server = createServer((req, res) => {
      void handlers.generate(req, res).then(() => {
        observed = {
          headersSent: res.headersSent,
          statusCode: res.statusCode,
          runId: res.getHeader(NEXUS_RUN_ID_HEADER),
          writableEnded: res.writableEnded,
        };
      });
    });
    const { port, close } = await listen(server);
    try {
      const response = await postTo(port, GENERATE);
      const text = await response.text();
      assert.match(text, /event: done/);
      assert.deepEqual(observed, {
        headersSent: true,
        statusCode: 200,
        runId: response.headers.get('x-nexus-run-id'),
        writableEnded: false,
      });
    } finally {
      await close();
    }
  });

  it('access 钩子拿到的是本次请求的 { req, res } 本身', async () => {
    const seen: Array<{ req: unknown; res: unknown }> = [];
    const handlers = createAgentHttpHandlers({
      runtime: makeRuntime({
        access: {
          generate: (_request, context) => {
            seen.push(context as { req: unknown; res: unknown });
            return true;
          },
          action: () => true,
        },
      }),
    });
    let request: IncomingMessage | undefined;
    let response: ServerResponse | undefined;
    const server = createServer((req, res) => {
      request = req;
      response = res;
      void handlers.generate(req, res);
    });
    const { port, close } = await listen(server);
    try {
      assert.match(await (await postTo(port, GENERATE)).text(), /event: done/);
      assert.equal(seen.length, 1);
      assert.equal(seen[0].req, request);
      assert.equal(seen[0].res, response);
    } finally {
      await close();
    }
  });

  it('只在占用之前 reject：入队抛错时处理器 reject，响应未被占用，宿主可回 500', async () => {
    const runtime = makeRuntime();
    runtime.generate = async () => {
      throw new Error('adapter down');
    };
    const handlers = createAgentHttpHandlers({ runtime });
    let settled: Record<string, unknown> | undefined;
    const server = createServer((req, res) => {
      void handlers.generate(req, res).then(
        () => {
          settled = { state: 'resolved' };
        },
        (error: unknown) => {
          settled = {
            state: 'rejected',
            message: (error as Error).message,
            headersSent: res.headersSent,
          };
          res.writeHead(500).end();
        },
      );
    });
    const { port, close } = await listen(server);
    try {
      const response = await postTo(port, GENERATE);
      assert.equal(response.status, 500);
      assert.deepEqual(settled, { state: 'rejected', message: 'adapter down', headersSent: false });
    } finally {
      await close();
    }
  });

  it('请求体超时：到时结束请求，处理器落定（不 reject），没有运行入队', async () => {
    const runtime = makeRuntime();
    let generateCalls = 0;
    const generate = runtime.generate.bind(runtime);
    runtime.generate = (request, prepare) => {
      generateCalls += 1;
      return generate(request, prepare);
    };
    const handlers = createAgentHttpHandlers({ runtime, requestBodyTimeoutMs: 100 });
    let settled: 'resolved' | 'rejected' | undefined;
    const server = createServer((req, res) => {
      void handlers.generate(req, res).then(
        () => {
          settled = 'resolved';
        },
        () => {
          settled = 'rejected';
        },
      );
    });
    const { port, close } = await listen(server);
    try {
      const socket = connect(port, '127.0.0.1');
      socket.on('error', () => undefined);
      await new Promise<void>((resolve) => socket.once('connect', resolve));
      // 声明 100 字节，只发一部分就停住。
      socket.write(
        `POST ${GENERATE} HTTP/1.1\r\nHost: r\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"catalogId":"${TEST_CATALOG_ID}`,
      );
      const closed = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 3_000);
        socket.once('close', () => {
          clearTimeout(timer);
          resolve(true);
        });
      });
      assert.equal(closed, true, '服务端到时断开这次请求');
      assert.equal(settled, 'resolved');
      assert.equal(generateCalls, 0, '请求体没读完就不入队');
    } finally {
      await close();
    }
  });
});
