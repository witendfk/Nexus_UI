/**
 * S5.4.6 可替换与路径对测。
 *
 * 路径对测：同一份宿主装配分别接到 Koa（`AgentAdapter` + SDK 的 `createAgentRouter`）与
 * 原生 http（`createAgentRuntime` + SDK 的 `createAgentHttpHandlers`）。同一组请求在两条
 * 路径上逐项比较：流的形状（去掉每次运行都不同的 runId）、服务端提交基准、运行记录、
 * 宿主 handler 的调用。
 *
 * 两条路径在 SDK 内部共用同一份请求语义与发送实现；这组对测守的是两个公开入口在已安装
 * 产物上的行为一致——任一适配器（Koa 路由或原生 http 处理器）走样都会在这里被比出来。
 *
 * 可替换：生成源、Catalog、handler 的替换见 surfaces / falsify / neutrality 用例；这里替换
 * transport——会话经进程内 transport（不经 HTTP）与经 HTTP 得到同样的结论。
 */
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { test } from 'node:test';
import type { SessionTransport } from '@nexus-ui/client';
import type { AgentRunRecord } from '@nexus-ui/server';
import { noteMessages } from '../src/shared/host.js';
import { createInProcessTransport } from '../src/server/in-process-transport.js';
import { NOTE_ACTION, NOTE_CATALOG_ID } from '../src/shared/catalog.js';
import {
  actionEnvelope,
  contractOf,
  createSession,
  delay,
  doneOf,
  errorOf,
  eventShape,
  generate,
  generateCommit,
  post,
  readJson,
  readStream,
  sendAction,
  startHost,
  startKoaHost,
  streamFacts,
} from './helpers/harness.js';
import type { Commit, RunningHost, StreamResponse } from './helpers/harness.js';
import type { HostServerOptions } from '../src/server/http.js';
import type { StreamFaults } from '../src/server/stream.js';
import type { HostStandIn } from '../src/shared/host.js';

type Starter = (options?: HostServerOptions) => Promise<RunningHost>;

/** 两条路径上可比较的事实：全部经 SDK 公开入口读取，runId 每次运行都不同，统一抹掉。 */
async function facts(
  host: RunningHost,
  surfaceId: string,
  ...streams: StreamResponse[]
): Promise<Record<string, unknown>> {
  const anonymous = (commit: Commit | undefined): unknown =>
    commit === undefined ? null : { ...commit, runId: '<runId>' };
  return {
    streams: streams.map(streamFacts),
    contract: await host.adapter.describeSurfaceContract(surfaceId),
    runs: host.adapter.runManager.listBySurface(surfaceId).map((record) => ({
      kind: record.kind,
      state: record.state,
      message: record.message,
      commit: anonymous(record.commit),
    })),
    handlerCalls: host.assembly.standIn.handlerCalls,
  };
}

/** 生成一个 surface，再按 `patch` 发一次 action，返回这次 action 的事实。 */
async function afterGeneration(
  host: RunningHost,
  actionId: string,
  patch: Parameters<typeof sendAction>[3] = {},
): Promise<unknown> {
  const { commit } = await generateCommit(host);
  const stream = await sendAction(host, commit, actionId, patch);
  return facts(host, commit.surfaceId, stream);
}

/** 挂起的 handler：每条路径各建一份（放行句柄不能跨宿主共用）。 */
function suspendedHandler(): {
  options: HostServerOptions;
  began: Promise<void>;
  release(): void;
} {
  let open!: () => void;
  let markBegan!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const began = new Promise<void>((resolve) => {
    markBegan = resolve;
  });
  const beforePatch: HostStandIn['beforePatch'] = async () => {
    markBegan();
    await gate;
    return undefined;
  };
  const release = (): void => {
    markBegan();
    open();
  };
  return { options: { beforePatch }, began, release };
}

const envelopeFor = (commit: Commit, actionId: string): unknown =>
  actionEnvelope({
    name: NOTE_ACTION,
    surfaceId: commit.surfaceId,
    sourceComponentId: 'submitCard',
    catalogHash: commit.catalogHash,
    surfaceRevision: commit.surfaceRevision,
    actionId,
  });

/** 绕过 fetch 直接发原始请求：可以不带 Content-Type、声明不实的长度。 */
function rawPost(
  host: RunningHost,
  path: string,
  body: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: unknown }> {
  const target = new URL(path, host.base);
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      { host: target.hostname, port: target.port, path: target.pathname, method: 'POST', headers },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: response.statusCode ?? 0,
            body: text === '' ? null : JSON.parse(text),
          });
        });
        response.on('error', reject);
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

const JSON_TYPE = { 'content-type': 'application/json' };
const MAX_BODY = 1024 * 1024;

async function malformedRequests(host: RunningHost): Promise<unknown> {
  const action = {
    version: 'v0.9',
    name: NOTE_ACTION,
    surfaceId: 'surface-1',
    sourceComponentId: 'submitCard',
    timestamp: new Date(0).toISOString(),
    context: {},
  };
  const nexus = {
    sessionVersion: 1,
    actionId: 'a',
    surfaceRevision: 1,
    catalogHash: `sha256:${'a'.repeat(64)}`,
    inputs: [],
  };
  const cases: Array<[string, string, string, Record<string, string>]> = [
    ['event：非法 JSON', '/api/a2ui/event', '{not json', JSON_TYPE],
    ['event：数组请求体', '/api/a2ui/event', '[1,2]', JSON_TYPE],
    ['event：缺少 Content-Type', '/api/a2ui/event', '{}', {}],
    [
      'event：缺少 nexus',
      '/api/a2ui/event',
      JSON.stringify({ message: { version: 'v0.9', action } }),
      JSON_TYPE,
    ],
    [
      'event：多余字段',
      '/api/a2ui/event',
      JSON.stringify({ message: { version: 'v0.9', action }, nexus, extra: 1 }),
      JSON_TYPE,
    ],
    [
      'event：revision 为 0',
      '/api/a2ui/event',
      JSON.stringify({
        message: { version: 'v0.9', action },
        nexus: { ...nexus, surfaceRevision: 0 },
      }),
      JSON_TYPE,
    ],
    [
      'event：hash 格式非法',
      '/api/a2ui/event',
      JSON.stringify({
        message: { version: 'v0.9', action },
        nexus: { ...nexus, catalogHash: 'md5:zz' },
      }),
      JSON_TYPE,
    ],
    ['generate：非法 JSON', '/api/a2ui/generate', '{not json', JSON_TYPE],
    ['generate：数组请求体', '/api/a2ui/generate', '[]', JSON_TYPE],
    [
      'generate：未知字段',
      '/api/a2ui/generate',
      JSON.stringify({ catalogId: NOTE_CATALOG_ID, extra: 1 }),
      JSON_TYPE,
    ],
    [
      'generate：message 不是字符串',
      '/api/a2ui/generate',
      JSON.stringify({ message: 5 }),
      JSON_TYPE,
    ],
    [
      'generate：catalogId 不是字符串',
      '/api/a2ui/generate',
      JSON.stringify({ catalogId: 7 }),
      JSON_TYPE,
    ],
    [
      'generate：声明的长度超过上限',
      '/api/a2ui/generate',
      '{}',
      { ...JSON_TYPE, 'content-length': String(MAX_BODY + 1) },
    ],
  ];
  const results: Record<string, unknown> = {};
  for (const [label, path, body, headers] of cases)
    results[label] = await rawPost(host, path, body, headers);
  return results;
}

/** 慢消费用的大流：远超 loopback 上内核收发缓冲与各级水位之和，保证背压真实发生。 */
const SLOW_MESSAGES = 240;
const SLOW_PAYLOAD_BYTES = 80_000;
const SLOW_STREAM_BYTES = SLOW_MESSAGES * SLOW_PAYLOAD_BYTES;

/** 同一份大流、同一个慢消费期限（300 ms），两条路径各按自己的装配读取这份预算。 */
function slowOptions(): HostServerOptions {
  return {
    budgets: { slowConsumerTimeoutMs: 300, maxTotalBytesPerRun: 64_000_000 },
    createGenerationSource: ({ surfaceId }) => {
      const messages = [...noteMessages(surfaceId)];
      for (let i = 0; i < SLOW_MESSAGES; i++)
        messages.push({
          version: 'v0.9',
          updateDataModel: {
            surfaceId,
            value: {
              title: '会话反馈',
              note: 'x'.repeat(SLOW_PAYLOAD_BYTES),
              score: 50,
              pinned: false,
            },
          },
        });
      return messages;
    },
  };
}

/**
 * 发起 POST，读到首块响应后停读。返回的函数恢复读取并等到连接关闭，给出收到的全部文本。
 */
function postAndStall(host: RunningHost, path: string): Promise<() => Promise<string>> {
  const body = JSON.stringify({ catalogId: NOTE_CATALOG_ID });
  const socket = connect(host.port, '127.0.0.1');
  const chunks: Buffer[] = [];
  socket.on('data', (chunk: Buffer) => chunks.push(chunk));
  const received = (): string => Buffer.concat(chunks).toString('utf8');
  return new Promise((resolve, reject) => {
    socket.on('error', () => undefined);
    socket.once('connect', () => {
      socket.off('error', reject);
      socket.once('data', () => {
        socket.pause();
        resolve(
          () =>
            new Promise<string>((done) => {
              const timer = setTimeout(() => done(received()), 5_000);
              socket.once('close', () => {
                clearTimeout(timer);
                done(received());
              });
              socket.resume();
            }),
        );
      });
    });
    socket.once('error', reject);
    socket.write(
      `POST ${path} HTTP/1.1\r\nHost: r\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
    );
  });
}

/** 等这个 surface 上最近的一次运行走到终态（最多 8 s）。 */
async function terminalRecord(host: RunningHost, surfaceId: string): Promise<AgentRunRecord> {
  const deadline = Date.now() + 8_000;
  for (;;) {
    const record = host.adapter.runManager.listBySurface(surfaceId).at(-1);
    if (record && record.state !== 'queued' && record.state !== 'running') return record;
    if (Date.now() > deadline) throw new Error(`${surfaceId} 上的运行没有在 8s 内走到终态`);
    await delay(20);
  }
}

interface Scenario {
  label: string;
  /** 每条路径各跑一次；自己起宿主、自己收尾。 */
  run(start: Starter): Promise<unknown>;
}

const SCENARIOS: readonly Scenario[] = [
  {
    label: '合法生成',
    run: async (start) => {
      const host = await start();
      try {
        return await facts(host, 'surface-1', await generate(host));
      } finally {
        await host.close();
      }
    },
  },
  { label: '合法 action', run: (start) => withHost(start, (host) => afterGeneration(host, 'a1')) },
  {
    label: '带输入的 action',
    run: (start) =>
      withHost(start, (host) =>
        afterGeneration(host, 'a1', {
          inputs: [{ componentId: 'scoreDial', property: 'score', value: 80 }],
        }),
      ),
  },
  {
    label: '未声明的 action',
    run: (start) => withHost(start, (host) => afterGeneration(host, 'a1', { name: 'restart' })),
  },
  {
    label: '来源组件不对',
    run: (start) =>
      withHost(start, (host) => afterGeneration(host, 'a1', { sourceComponentId: 'summary' })),
  },
  {
    label: '额外输入',
    run: (start) =>
      withHost(start, (host) =>
        afterGeneration(host, 'a1', {
          inputs: [
            { componentId: 'scoreDial', property: 'score', value: 80 },
            { componentId: 'summary', property: 'title', value: '篡改' },
          ],
        }),
      ),
  },
  {
    label: '旧 revision 与 hash 不符',
    run: (start) =>
      withHost(start, async (host) => {
        const { commit } = await generateCommit(host);
        const stale = await sendAction(host, commit, 'a1');
        const current = (await contractOf(host, commit.surfaceId))!;
        const wrongHash = await sendAction(host, { ...commit, surfaceRevision: current }, 'a2', {
          catalogHash: `sha256:${'0'.repeat(64)}`,
        });
        return facts(host, commit.surfaceId, stale, wrongHash);
      }),
  },
  {
    label: 'handler 的 patch 非法',
    run: (start) =>
      withHost(start, (host) => afterGeneration(host, 'a1'), {
        beforePatch: (action) => [
          {
            version: 'v0.9',
            updateComponents: {
              surfaceId: action.surfaceId,
              components: [{ id: 'submitLabel', component: 'Button' }],
            },
          },
        ],
      }),
  },
  {
    label: 'handler 抛错',
    run: (start) =>
      withHost(start, (host) => afterGeneration(host, 'a1'), {
        beforePatch: () => {
          throw new Error('库存服务不可用');
        },
      }),
  },
  {
    label: '超过单次运行消息预算',
    run: (start) =>
      withHost(start, async (host) => facts(host, 'surface-1', await generate(host)), {
        budgets: { maxMessagesPerRun: 2 },
      }),
  },
  {
    label: '生成被访问准入拒绝',
    run: (start) =>
      withHost(
        start,
        async (host) =>
          readJson(await post(host.base, '/api/a2ui/generate', { catalogId: NOTE_CATALOG_ID })),
        {
          access: { generate: () => false, action: () => true },
        },
      ),
  },
  {
    label: 'action 没有配置访问准入',
    run: (start) =>
      withHost(
        start,
        async (host) => {
          const { commit } = await generateCommit(host);
          return readJson(await post(host.base, '/api/a2ui/event', envelopeFor(commit, 'a1')));
        },
        { access: { generate: () => true } },
      ),
  },
  {
    label: '未注册的 Catalog',
    run: (start) =>
      withHost(start, async (host) =>
        readJson(
          await post(host.base, '/api/a2ui/generate', { catalogId: 'https://example.com/unknown' }),
        ),
      ),
  },
  { label: '请求体不合法（13 种）', run: (start) => withHost(start, malformedRequests) },
  {
    label: '同一 surface 排队已满',
    run: async (start) => {
      const hang = suspendedHandler();
      const host = await start({ budgets: { maxQueuedPerSurface: 1 }, ...hang.options });
      try {
        const { commit } = await generateCommit(host);
        const first = post(host.base, '/api/a2ui/event', envelopeFor(commit, 'q1'));
        await hang.began;
        const second = post(host.base, '/api/a2ui/event', envelopeFor(commit, 'q2'));
        await delay(30);
        const third = await readJson(
          await post(host.base, '/api/a2ui/event', envelopeFor(commit, 'q3')),
        );
        hang.release();
        const streams = [await readStream(await first), await readStream(await second)];
        return { third, ...(await facts(host, commit.surfaceId, ...streams)) };
      } finally {
        hang.release();
        await host.close();
      }
    },
  },
  {
    label: '客户端中途断开',
    run: async (start) => {
      const hang = suspendedHandler();
      const host = await start(hang.options);
      try {
        const { commit } = await generateCommit(host);
        const controller = new AbortController();
        const response = await fetch(new URL('/api/a2ui/event', host.base), {
          method: 'POST',
          headers: JSON_TYPE,
          body: JSON.stringify(envelopeFor(commit, 'c1')),
          signal: controller.signal,
        });
        const reader = response.body!.getReader();
        await reader.read();
        await hang.began;
        controller.abort();
        hang.release();
        await delay(60);
        return facts(host, commit.surfaceId);
      } finally {
        hang.release();
        await host.close();
      }
    },
  },
  {
    label: '慢消费：客户端停读超过期限，运行失败且不提交',
    run: (start) =>
      withHost(
        start,
        async (host) => {
          const stalled = await postAndStall(host, '/api/a2ui/generate');
          const record = await terminalRecord(host, 'surface-1');
          const received = await stalled();
          assert.equal(record.state, 'failed', '慢消费让运行失败');
          assert.match(record.message ?? '', /SSE 输出未能在 300ms 内恢复或结束/);
          assert.equal(record.commit, undefined, '没有提交');
          assert.equal(await contractOf(host, 'surface-1'), undefined, '没有提交基准');
          assert.equal(received.includes('event: done'), false, '客户端没有收到终态');
          assert.ok(
            received.length < SLOW_STREAM_BYTES,
            `流没有被无界缓冲下发（收到 ${received.length} 字节）`,
          );
          return {
            record: { state: record.state, message: record.message, commit: record.commit ?? null },
            contract: (await contractOf(host, 'surface-1')) ?? null,
            doneDelivered: received.includes('event: done'),
            receivedWholeStream: received.length >= SLOW_STREAM_BYTES,
          };
        },
        slowOptions(),
      ),
  },
  {
    label: '慢消费对照：同一条大流持续读取，完整下发并提交',
    run: (start) =>
      withHost(
        start,
        async (host) => {
          const stream = await generate(host);
          const record = await terminalRecord(host, 'surface-1');
          assert.equal(record.state, 'succeeded');
          assert.match(eventShape(stream), /done\]$/);
          return facts(host, 'surface-1', stream);
        },
        slowOptions(),
      ),
  },
  {
    label: 'done 没有送达：经 HTTP 查询接口确认提交事实',
    // S6.5：查询类接口在原生 http 宿主上由 SDK 处理器提供。客户端没收到 done 时，宿主经
    // /api/a2ui/runs 找到那次运行、经 /api/a2ui/surface-state 取回固定提交——恢复的来源。
    run: (start) =>
      withHost(
        start,
        async (host) => {
          const { commit } = await generateCommit(host);
          // 这里的 done 是被客户端忽略的：服务端的提交事实与查询结果不依赖客户端收到了什么。
          await sendAction(host, commit, 'a1');
          const get = async (path: string) => readJson(await fetch(`${host.base}${path}`));
          const runs = await get(`/api/a2ui/runs?surfaceId=${commit.surfaceId}`);
          const records = (runs.body as { runs: AgentRunRecord[] }).runs;
          const committed = records.find(
            (item) => item.commit?.surfaceRevision === commit.surfaceRevision + 1,
          );
          const state = committed
            ? await get(
                `/api/a2ui/surface-state?surfaceId=${commit.surfaceId}&runId=${committed.id}`,
              )
            : { status: 0, body: null };
          return {
            runsStatus: runs.status,
            runStates: [...records.map((item) => item.state)].sort(),
            stateStatus: state.status,
            state: state.body === null ? null : { ...(state.body as Commit), runId: '<runId>' },
            authoritativeRevision: await contractOf(host, commit.surfaceId),
            unknownRun: (
              await get(`/api/a2ui/surface-state?surfaceId=${commit.surfaceId}&runId=no-such-run`)
            ).status,
            missingParam: (await get(`/api/a2ui/surface-state?surfaceId=${commit.surfaceId}`))
              .status,
          };
        },
        { access: { generate: () => true, action: () => true, read: () => true } },
      ),
  },
  {
    label: '查询接口没有配置 read 准入：运行记录与固定提交都是 403',
    run: (start) =>
      withHost(start, async (host) => {
        const get = async (path: string) => readJson(await fetch(`${host.base}${path}`));
        const runs = await get('/api/a2ui/runs?surfaceId=note-1');
        const state = await get('/api/a2ui/surface-state?surfaceId=note-1&runId=no-such-run');
        return {
          runs: [runs.status, runs.body],
          state: [state.status, state.body],
        };
      }),
  },
];

async function withHost(
  start: Starter,
  body: (host: RunningHost) => Promise<unknown>,
  options: HostServerOptions = {},
): Promise<unknown> {
  const host = await start(options);
  try {
    return await body(host);
  } finally {
    await host.close();
  }
}

for (const scenario of SCENARIOS) {
  test(`Koa 与原生 http 结论相同：${scenario.label}`, async () => {
    const koa = await scenario.run(startKoaHost);
    const raw = await scenario.run(startHost);
    assert.deepEqual(raw, koa);
  });
}

test('证伪对测本身：两条路径的 runId 确实不同而被抹掉；任何一项事实不同都会被比出来', async (context) => {
  const koa = await startKoaHost();
  const raw = await startHost();
  context.after(() => koa.close());
  context.after(() => raw.close());

  // 同一次合法生成：runId 不同，其余事实相同——相等不是因为没有可比的东西。
  const koaStream = await generate(koa);
  const rawStream = await generate(raw);
  assert.notEqual(koaStream.runId, rawStream.runId, '前提：两次运行的 runId 不同');
  assert.deepEqual(streamFacts(rawStream), streamFacts(koaStream));
  assert.ok(
    JSON.stringify(streamFacts(koaStream)).includes('createSurface'),
    '前提：事实里带着流的内容',
  );

  // 被拒的流与合法的流不同：比较对“结论不同”敏感。
  const commit = doneOf(koaStream)!;
  const rejected = await sendAction(koa, commit, 'x', { name: 'restart' });
  assert.notDeepEqual(streamFacts(rejected), streamFacts(koaStream));
  assert.equal(errorOf(rejected)?.code, 'RUN_ADMISSION_REJECTED');

  // 换掉一项装配（消息预算），同一请求的事实不同。
  const limited = await startHost({ budgets: { maxMessagesPerRun: 2 } });
  context.after(() => limited.close());
  assert.notDeepEqual(streamFacts(await generate(limited)), streamFacts(rawStream));
});

test('transport 可替换：同一个宿主上，进程内 transport 与 HTTP transport 的结论一致', async (context) => {
  const host = await startHost();
  context.after(() => host.close());
  const httpFaults: StreamFaults = host.faults!;
  const inProcessFaults: StreamFaults = {};
  const inProcess = createInProcessTransport(host.runtime!, inProcessFaults);

  /**
   * 经会话走一遍：生成 → 写回输入 → 提交 → 再发一次被拒的提交。
   * `between` 在生成之后、提交之前执行（用来只对提交阶段丢 done）。返回去掉 runId 的结论。
   */
  const walk = async (
    transport: SessionTransport | undefined,
    between: () => void = () => {},
  ): Promise<unknown> => {
    host.assembly.standIn.handlerCalls.length = 0;
    const { session } = createSession({ host, ...(transport === undefined ? {} : { transport }) });
    try {
      const generated = await session.generate({ catalogId: NOTE_CATALOG_ID });
      assert.equal(generated.status, 'committed');
      const { surfaceId } = generated;
      assert.equal(
        session.runtime.setInputValue('scoreDial', surfaceId, 'score', 80),
        true,
        '写回输入',
      );
      between();
      const actioned = await session.action({
        surfaceId,
        name: NOTE_ACTION,
        sourceComponentId: 'submitCard',
      });
      const denied = await session.action({
        surfaceId,
        name: 'restart',
        sourceComponentId: 'submitCard',
      });
      const surface = session.getSurface(surfaceId);
      // 同一个宿主上每走一遍都会新建 surface、推进 revision：这些随遍数变化的标识抹掉，只比结论。
      const anonymize = (value: unknown): unknown =>
        JSON.parse(
          JSON.stringify(value, (_key, item) =>
            typeof item === 'string' ? item.replace(/surface-\d+/g, 'surface-N') : item,
          ),
        );
      return {
        actioned: anonymize({
          status: actioned.status,
          revisionAdvanced:
            actioned.status === 'committed'
              ? actioned.commit.surfaceRevision > generated.commit.surfaceRevision
              : null,
          reason: 'reason' in actioned ? actioned.reason : null,
        }),
        denied: anonymize(denied),
        phase: surface?.phase,
        actionOpen: surface?.actionOpen,
        handlerCalls: anonymize(host.assembly.standIn.handlerCalls),
      };
    } finally {
      session.dispose();
      httpFaults.dropDoneFrame = false;
      inProcessFaults.dropDoneFrame = false;
    }
  };

  const overHttp = await walk(undefined);
  assert.equal((overHttp as { actioned: { status: string } }).actioned.status, 'committed');
  assert.deepEqual(await walk(inProcess), overHttp);

  // done 帧丢失时两种 transport 结论相同：都不采信，报告失同步；之后的提交被门控，handler 只执行了一次。
  const lostOverHttp = await walk(undefined, () => {
    httpFaults.dropDoneFrame = true;
  });
  assert.equal((lostOverHttp as { actioned: { status: string } }).actioned.status, 'desync');
  assert.equal((lostOverHttp as { actionOpen: boolean | undefined }).actionOpen, false);
  assert.equal((lostOverHttp as { handlerCalls: unknown[] }).handlerCalls.length, 1);
  assert.deepEqual(
    await walk(inProcess, () => {
      inProcessFaults.dropDoneFrame = true;
    }),
    lostOverHttp,
  );
});
