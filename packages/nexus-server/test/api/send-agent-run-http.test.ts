import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import { Writable } from 'node:stream';
import { describe, it } from 'node:test';
import type { AgentRun } from '../../src/agent/adapter';
import { InMemoryAgentRunManager } from '../../src/agent/run-manager';
import { createCatalogContractHash } from '../../src/agent/catalog-contract';
import { createAgentRuntime } from '../../src/runtime/runtime-facade';
import type { AgentRuntimeOptions } from '../../src/runtime/agent-runtime';
import { InMemorySurfaceActionStateStore } from '../../src/agent/surface-action-state';
import { NEXUS_RUN_ID_HEADER, sendAgentRunHttp } from '../../src/index';
import { TEST_CATALOG_ID, createTestRegistry } from '../../tests/helpers/test-catalog';
import { allowAllAccess } from '../../tests/helpers/access';

/**
 * `sendAgentRunHttp`：不依赖 Koa 的发送入口（S6.1）。它与 `sendAgentRun` 是同一份
 * 实现的两个入口，这里核对原生 http 上的契约与治理：
 * - 调用时同步占用响应：200、SSE 头与 `X-Nexus-Run-Id` 在函数返回前到达连接，
 *   排队的运行也不例外；
 * - 慢消费：闸门合上后任务不再产出；超过期限运行失败（AGENT_STREAM_ERROR）、
 *   不提交、连接被断开、连接监听释放；
 * - 断连：运行取消，不提交；
 * - 占用失败与参数非法：同步抛出，响应不被占用，运行与 `dispose` 按序收敛。
 */

const registry = createTestRegistry();

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function surfaceMessages(surfaceId: string): unknown[] {
  return [
    { version: 'v0.9', createSurface: { surfaceId, catalogId: TEST_CATALOG_ID } },
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId,
        components: [{ id: 'root', component: 'Text', text: 'http' }],
      },
    },
    { version: 'v0.9', updateDataModel: { surfaceId, value: { note: 'generated' } } },
  ];
}

function makeRuntime(
  surfaceId: string,
  createGenerationSource: AgentRuntimeOptions['createGenerationSource'] = (request) =>
    surfaceMessages(request.surfaceId),
) {
  return createAgentRuntime({
    access: allowAllAccess,
    registry,
    createSurfaceId: () => surfaceId,
    createGenerationSource,
  });
}

/** 永不 drain 的响应替身：带 `writeHead`/`flushHeaders`，其余由 Writable 提供。 */
class FakeResponse extends Writable {
  statusCode = 200;
  readonly headers = new Map<string, string>();
  output = '';
  private readonly alreadySent: boolean;
  private sent = false;

  constructor(options: { alreadySent?: boolean; drain?: boolean } = {}) {
    super({
      // 水位显式给小值：Node 24 的默认水位是 64 KiB，用默认值要几十条消息才合闸。
      highWaterMark: 1_000,
      write: (chunk, _encoding, callback) => {
        this.output += chunk.toString('utf8');
        // 缺省不回调：收集但永不 drain，模拟彻底停转的消费者。
        if (options.drain) callback();
      },
    });
    this.alreadySent = options.alreadySent === true;
  }

  get headersSent(): boolean {
    return this.alreadySent || this.sent;
  }

  private refuseAfterSent(): void {
    if (this.headersSent)
      throw Object.assign(new Error('Cannot set headers after they are sent to the client'), {
        code: 'ERR_HTTP_HEADERS_SENT',
      });
  }

  setHeader(name: string, value: string): this {
    this.refuseAfterSent();
    this.headers.set(name.toLowerCase(), value);
    return this;
  }

  writeHead(status: number): this {
    this.refuseAfterSent();
    this.sent = true;
    this.statusCode = status;
    return this;
  }

  getHeader(name: string): string | undefined {
    return this.headers.get(name.toLowerCase());
  }

  flushHeaders(): void {}
}

const fakeRequest = () => new EventEmitter() as unknown as IncomingMessage;
const asResponse = (res: FakeResponse) => res as unknown as ServerResponse;

interface SseFrame {
  event: string;
  id?: string;
  data: string;
}

function parseSse(text: string): SseFrame[] {
  return text
    .split('\n\n')
    .filter(Boolean)
    .map((block) => ({
      event: block.match(/^event: (.*)$/m)?.[1] ?? '',
      id: block.match(/^id: (.*)$/m)?.[1],
      data: block.match(/^data: (.*)$/m)?.[1] ?? '',
    }));
}

/** 原生 socket 读到的 HTTP/1.1 响应体是分块编码；这里按块还原成字节文本。 */
function decodeChunked(body: string): string {
  let rest = body;
  let out = '';
  for (;;) {
    const lineEnd = rest.indexOf('\r\n');
    const size = Number.parseInt(rest.slice(0, lineEnd), 16);
    assert.ok(Number.isSafeInteger(size), `分块长度行非法: ${rest.slice(0, lineEnd)}`);
    rest = rest.slice(lineEnd + 2);
    if (size === 0) return out;
    out += rest.slice(0, size);
    rest = rest.slice(size + 2);
  }
}

async function listen(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ port: number; close(): Promise<void> }> {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** 连接上归发送层管的事件：断连唤醒、取消、终态落定与传输错误。 */
const CONNECTION_EVENTS = ['close', 'finish', 'error'] as const;
const connectionListeners = (req: IncomingMessage, res: ServerResponse): number =>
  req.listenerCount('aborted') +
  CONNECTION_EVENTS.reduce((sum, event) => sum + res.listenerCount(event), 0);
const describeListeners = (req: IncomingMessage, res: ServerResponse): string =>
  JSON.stringify({
    req: Object.fromEntries(req.eventNames().map((name) => [name, req.listenerCount(name)])),
    res: Object.fromEntries(res.eventNames().map((name) => [name, res.listenerCount(name)])),
  });

describe('sendAgentRunHttp（原生 http 发送入口）', () => {
  it('排队的运行：调用时即占用响应并写明自己的运行标识，轮到它之前响应不结束', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    const runtime = makeRuntime('http-queued', (request) => {
      if (!first) return surfaceMessages(request.surfaceId);
      first = false;
      return (async function* () {
        await gate;
        yield* surfaceMessages(request.surfaceId);
      })();
    });
    const held = await runtime.generate({ catalogId: TEST_CATALOG_ID });
    const queued = await runtime.generate({ catalogId: TEST_CATALOG_ID });
    assert.ok(held.accepted && queued.accepted);
    // 被挂起的首个运行也要有人消费：运行由订阅者拉动，没人订阅它不会走完。
    held.run.subscribe(() => undefined);

    let claimed: Record<string, unknown> | undefined;
    let sent: ReturnType<typeof sendAgentRunHttp> | undefined;
    const { port, close } = await listen((req, res) => {
      sent = sendAgentRunHttp(req, res, queued.run);
      // 调用返回的那一刻连接上的事实：占用必须是同步的。
      claimed = {
        headersSent: res.headersSent,
        statusCode: res.statusCode,
        contentType: res.getHeader('content-type'),
        cacheControl: res.getHeader('cache-control'),
        runId: res.getHeader(NEXUS_RUN_ID_HEADER),
      };
    });
    try {
      const socket = connect(port, '127.0.0.1');
      socket.on('error', () => undefined);
      const head = new Promise<string>((resolve) =>
        socket.once('data', (chunk) => resolve(chunk.toString('utf8'))),
      );
      await new Promise<void>((resolve) => socket.once('connect', resolve));
      socket.write(
        'POST /api/a2ui/generate HTTP/1.1\r\nHost: r\r\nContent-Length: 0\r\nConnection: close\r\n\r\n',
      );
      const responseHead = await head;

      // 响应头在首块运行数据之前到达：前一个运行仍挂在闸门上，这里只收到了头。
      assert.match(responseHead, /^HTTP\/1\.1 200/);
      assert.match(responseHead, /^content-type: text\/event-stream; charset=utf-8\r?$/im);
      assert.match(responseHead, new RegExp(`^x-nexus-run-id: ${queued.run.runId}\\r?$`, 'im'));
      assert.match(responseHead, /^cache-control: no-cache, no-transform\r?$/im);
      assert.equal(responseHead.includes('event: start'), false, '排队的运行尚未开始产出');
      assert.deepEqual(claimed, {
        headersSent: true,
        statusCode: 200,
        contentType: 'text/event-stream; charset=utf-8',
        cacheControl: 'no-cache, no-transform',
        runId: queued.run.runId,
      });

      release();
      // 响应带着 Connection: keep-alive，服务端不会在流结束后立刻关连接：以分块编码的
      // 终止块为准，不等 EOF。
      const body = await new Promise<string>((resolve) => {
        let text = responseHead;
        socket.on('data', (chunk) => {
          text += chunk.toString('utf8');
          if (text.endsWith('\r\n0\r\n\r\n')) resolve(text);
        });
        socket.resume();
      });
      socket.destroy();
      const text = decodeChunked(body.slice(body.indexOf('\r\n\r\n') + 4));
      const frames = parseSse(text);
      assert.deepEqual(
        frames.map((frame) => frame.event),
        ['start', 'message', 'message', 'message', 'done'],
      );
      assert.equal(frames[0].id, `${queued.run.runId}:start`);
      assert.equal(
        JSON.parse(frames[4].data).runId,
        queued.run.runId,
        'done 携带本次运行的固定提交',
      );
      assert.ok(sent, '请求已到达发送入口');
      assert.equal((await sent).ok, true);
      const outcome = await queued.run.result;
      assert.equal(outcome.terminal, 'succeeded');
      assert.equal(outcome.commitState, 'committed');
      const heldOutcome = await held.run.result;
      assert.equal(heldOutcome.terminal, 'succeeded');
    } finally {
      release();
      await close();
    }
  });

  it('慢消费：闸门合上后任务不再产出；超过期限 AGENT_STREAM_ERROR、不提交、连接断开并释放监听', async () => {
    const runtime = makeRuntime('http-slow', (request) =>
      (async function* () {
        yield* surfaceMessages(request.surfaceId);
        // 逐条让出宏任务：真实宿主生产有节奏，消费者有机会停转。
        for (let i = 0; i < 60; i++) {
          await sleep(1);
          yield {
            version: 'v0.9',
            updateDataModel: { surfaceId: request.surfaceId, value: { fill: 'z'.repeat(1200), i } },
          };
        }
      })(),
    );
    const enqueued = await runtime.generate({ catalogId: TEST_CATALOG_ID });
    assert.ok(enqueued.accepted);
    const res = new FakeResponse();
    const req = fakeRequest();
    let emitted = 0;
    const unsubscribe = enqueued.run.subscribe((event) => {
      if (event.type === 'message') emitted += 1;
    });
    const sent = sendAgentRunHttp(req, asResponse(res), enqueued.run, {
      sse: { highWaterMarkBytes: 1_000, slowConsumerTimeoutMs: 300 },
    });
    assert.equal(res.headersSent, true, '调用返回时响应已占用');
    await sleep(60);
    const emittedAtPause = emitted;
    assert.ok(emittedAtPause > 0, '闸门合上前已有事件产出');
    await sleep(150);
    assert.equal(emitted, emittedAtPause, '闸门暂停期间任务不得继续产出事件（不无限预取）');
    unsubscribe();

    const result = await sent;
    assert.equal(result.ok, false);
    assert.ok(result.messages.length < 63, '失败前只发出了闸门合上前的那几条');
    const outcome = await enqueued.run.result;
    assert.ok(outcome.terminal === 'failed');
    assert.equal(outcome.code, 'AGENT_STREAM_ERROR');
    assert.equal(outcome.commitState, 'notCommitted');
    assert.doesNotMatch(res.output, /event: done/);
    assert.equal(res.destroyed, true, '超时后连接被断开');
    assert.equal(connectionListeners(req, asResponse(res)), 0, '连接监听已释放');
    assert.equal(
      runtime.listRuns('http-slow').filter((record) => record.commit !== undefined).length,
      0,
      '慢消费失败的运行没有留下提交',
    );
  });

  it('慢消费对照：同一条流交给持续消费的连接，完整收到终态并提交', async () => {
    const runtime = makeRuntime('http-fast', (request) =>
      (async function* () {
        yield* surfaceMessages(request.surfaceId);
        for (let i = 0; i < 60; i++) {
          await sleep(1);
          yield {
            version: 'v0.9',
            updateDataModel: { surfaceId: request.surfaceId, value: { fill: 'z'.repeat(1200), i } },
          };
        }
      })(),
    );
    const enqueued = await runtime.generate({ catalogId: TEST_CATALOG_ID });
    assert.ok(enqueued.accepted);
    let sent: ReturnType<typeof sendAgentRunHttp> | undefined;
    const { port, close } = await listen((req, res) => {
      sent = sendAgentRunHttp(req, res, enqueued.run, {
        sse: { highWaterMarkBytes: 2_000, slowConsumerTimeoutMs: 300 },
      });
    });
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/a2ui/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('x-nexus-run-id'), enqueued.run.runId);
      const frames = parseSse(await response.text());
      assert.deepEqual(
        frames.map((frame) => frame.event),
        ['start', ...Array.from({ length: 63 }, () => 'message'), 'done'],
      );
      assert.ok(sent, '请求已到达发送入口');
      const result = await sent;
      assert.equal(result.ok, true);
      assert.equal(result.messages.length, 63);
      const outcome = await enqueued.run.result;
      assert.equal(outcome.terminal, 'succeeded');
      assert.equal(outcome.commitState, 'committed');
    } finally {
      await close();
    }
  });

  it('客户端断连：运行取消、不提交，连接监听释放', async () => {
    const runtime = makeRuntime('http-abort', (request) =>
      (async function* () {
        yield* surfaceMessages(request.surfaceId);
        for (let i = 0; i < 40; i++) {
          await sleep(5);
          yield {
            version: 'v0.9',
            updateDataModel: { surfaceId: request.surfaceId, value: { i } },
          };
        }
      })(),
    );
    const enqueued = await runtime.generate({ catalogId: TEST_CATALOG_ID });
    assert.ok(enqueued.accepted);
    let serverRes: ServerResponse | undefined;
    let serverReq: IncomingMessage | undefined;
    let before: string | undefined;
    let sent: ReturnType<typeof sendAgentRunHttp> | undefined;
    const { port, close } = await listen((req, res) => {
      serverReq = req;
      serverRes = res;
      // Node 自己也在连接上挂监听：以进入处理器那一刻为基线，发送层只能加后再撤干净。
      before = describeListeners(req, res);
      sent = sendAgentRunHttp(req, res, enqueued.run);
    });
    try {
      const socket = connect(port, '127.0.0.1');
      socket.on('error', () => undefined);
      await new Promise<void>((resolve) => socket.once('connect', resolve));
      socket.write('POST /api/a2ui/generate HTTP/1.1\r\nHost: r\r\nContent-Length: 0\r\n\r\n');
      await new Promise<void>((resolve) => socket.once('data', () => resolve()));
      socket.destroy();

      const outcome = await enqueued.run.result;
      assert.ok(outcome.terminal === 'canceled');
      assert.equal(outcome.commitState, 'notCommitted');
      assert.ok(sent, '请求已到达发送入口');
      assert.equal((await sent).ok, false);
      assert.equal(runtime.listRuns('http-abort')[0].state, 'canceled');
      assert.ok(serverReq && serverRes);
      assert.equal(describeListeners(serverReq, serverRes), before, '断连后连接监听回到基线');
    } finally {
      await close();
    }
  });

  it('响应头已发出：占用同步失败并抛给调用方，运行取消，dispose 恰好一次，不留监听', async () => {
    const runtime = makeRuntime('http-claimed');
    const enqueued = await runtime.generate({ catalogId: TEST_CATALOG_ID });
    assert.ok(enqueued.accepted);
    const res = new FakeResponse({ alreadySent: true });
    const req = fakeRequest();
    let disposeCalls = 0;
    assert.throws(
      () =>
        sendAgentRunHttp(req, asResponse(res), enqueued.run, {
          dispose: () => (disposeCalls += 1),
        }),
      {
        message: /Cannot set headers after they are sent to the client/,
        code: 'ERR_HTTP_HEADERS_SENT',
      },
    );
    assert.equal(res.statusCode, 200, '占用失败不改写调用方已发出的响应');
    assert.equal(disposeCalls, 1);
    assert.equal(connectionListeners(req, asResponse(res)), 0);
    const outcome = await enqueued.run.result;
    assert.equal(outcome.terminal, 'canceled');
    assert.equal(outcome.commitState, 'notCommitted');
  });

  it('参数非法：占用之前同步抛出，响应不被占用，运行取消', async () => {
    const runtime = makeRuntime('http-invalid');
    const enqueued = await runtime.generate({ catalogId: TEST_CATALOG_ID });
    assert.ok(enqueued.accepted);
    const res = new FakeResponse();
    const req = fakeRequest();
    let disposeCalls = 0;
    assert.throws(
      () =>
        sendAgentRunHttp(req, asResponse(res), enqueued.run, {
          sse: { slowConsumerTimeoutMs: 0 },
          dispose: () => (disposeCalls += 1),
        }),
      /slowConsumerTimeoutMs/,
    );
    assert.equal(res.headersSent, false, '非法预算在占用前拒绝');
    assert.equal(disposeCalls, 1);
    const outcome = await enqueued.run.result;
    assert.equal(outcome.terminal, 'canceled');
  });

  it('运行所有者不一致：同步抛出，文案指向本入口', async () => {
    const runtime = makeRuntime('http-owner');
    const enqueued = await runtime.generate({ catalogId: TEST_CATALOG_ID });
    assert.ok(enqueued.accepted);
    const res = new FakeResponse();
    assert.throws(
      () =>
        sendAgentRunHttp(fakeRequest(), asResponse(res), enqueued.run, {
          manager: new InMemoryAgentRunManager(),
        }),
      /sendAgentRunHttp manager 必须与 adapter 的 runManager 所有者一致/,
    );
    assert.equal(res.headersSent, false);
    enqueued.run.cancel();
  });

  it('自定义 AgentRun：经 sendAgentRunHttp 托管发送，done 携带固定提交，dispose 恰好一次', async () => {
    const catalog = registry.require(TEST_CATALOG_ID);
    const hash = createCatalogContractHash(catalog);
    const store = new InMemorySurfaceActionStateStore();
    const manager = new InMemoryAgentRunManager();
    const surfaceId = 'http-custom';
    let disposeCalls = 0;
    const run: AgentRun = {
      runId: 'run-http-custom',
      sequence: {
        kind: 'generate',
        surfaceId,
        catalogId: TEST_CATALOG_ID,
        registry,
        supportedActions: ['submit', 'call'],
      },
      source: surfaceMessages(surfaceId),
      async commit(messages) {
        const result = await store.commitGeneration(surfaceId, TEST_CATALOG_ID, messages, {
          catalog,
          catalogHash: hash,
          contractVersion: 2,
        });
        assert.equal(result.outcome, 'committed');
        if (result.outcome !== 'committed') throw new Error('write expected');
        return {
          sessionVersion: 1,
          runId: 'run-http-custom',
          surfaceId,
          catalogId: TEST_CATALOG_ID,
          contractVersion: 2,
          catalogHash: hash,
          surfaceRevision: result.snapshot.version,
        };
      },
      onError() {},
      dispose() {
        disposeCalls += 1;
      },
    };
    const res = new FakeResponse({ drain: true });
    const result = await sendAgentRunHttp(fakeRequest(), asResponse(res), run, {
      manager,
      streamDelayMs: 0,
    });
    assert.equal(result.ok, true);
    const frames = parseSse(res.output);
    assert.deepEqual(
      frames.map((frame) => frame.event),
      ['start', 'message', 'message', 'message', 'done'],
    );
    assert.equal(JSON.parse(frames[4].data).surfaceRevision, 1);
    assert.equal((await store.get(surfaceId))?.version, 1);
    assert.equal(disposeCalls, 1);
    assert.equal(res.headersSent, true);
    assert.equal(res.headers.get('x-nexus-run-id'), 'run-http-custom');
  });
});
