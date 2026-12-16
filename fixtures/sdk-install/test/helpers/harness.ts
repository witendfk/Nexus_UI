/**
 * 测试工具：启动夹具服务（原生 http 与 Koa 两种承载）、发请求读流、经公开入口核对运行
 * 结果、像页面入口那样建会话。全部只经 SDK 公开入口。
 */
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import { parseSessionEvent } from '@nexus-ui/core';
import type { NexusActionInput, NexusSessionEvent, NexusSurfaceCommit } from '@nexus-ui/core';
import { fetchSseTransport } from '@nexus-ui/client';
import type { SessionTransport } from '@nexus-ui/client';
import { createCatalogContractHash } from '@nexus-ui/server';
import type {
  AgentAdapter,
  AgentRuntime,
  RuntimeRunEvent,
  RuntimeRunHandle,
  RunOutcome,
} from '@nexus-ui/server';
import { NOTE_ACTION, NOTE_CATALOG_ID } from '../../src/shared/catalog.js';
import { createHostServer } from '../../src/server/http.js';
import type { HostServerOptions } from '../../src/server/http.js';
import { createHostKoaApp } from '../../src/server/koa-app.js';
import type { StreamFaults } from '../../src/server/stream.js';
import type { HostAssembly, HostOptions } from '../../src/shared/host.js';
import { createHostSession } from '../../src/browser/session.js';
import type { HostSession } from '../../src/browser/session.js';

export interface RunningHost {
  base: string;
  port: number;
  assembly: HostAssembly;
  /** 两种承载共有的 SDK 入口：查提交基准、查运行记录。 */
  adapter: AgentAdapter;
  /** 原生 http 宿主经 `createAgentRuntime` 装配，暴露 runtime；Koa 宿主经 `AgentAdapter` 装配，没有。 */
  runtime?: AgentRuntime;
  /** 原生 http 宿主的传输层故障注入（运行期间可切换）。 */
  faults?: StreamFaults;
  contractHashes: ReadonlyMap<string, string>;
  close(): Promise<void>;
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return (server.address() as AddressInfo).port;
}

/** fetch 会保持长连接：先断开它们，再等服务关闭。 */
async function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

function running(
  server: Server,
  assembly: HostAssembly,
  adapter: AgentAdapter,
  runtime?: AgentRuntime,
  faults?: StreamFaults,
): RunningHost {
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    port: (server.address() as AddressInfo).port,
    assembly,
    adapter,
    runtime,
    faults,
    contractHashes: new Map(
      assembly.registry
        .list()
        .map((catalog) => [catalog.catalogId, createCatalogContractHash(catalog)]),
    ),
    close: () => closeServer(server),
  };
}

export async function startHost(options: HostServerOptions = {}): Promise<RunningHost> {
  const { server, runtime, assembly, faults } = createHostServer(options);
  await listen(server);
  return running(server, assembly, runtime.adapter, runtime, faults);
}

export async function startKoaHost(options: HostOptions = {}): Promise<RunningHost> {
  const { app, assembly, adapter } = createHostKoaApp(options);
  const server = createServer(app.callback());
  await listen(server);
  return running(server, assembly, adapter);
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
}

export function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

export const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export interface SseFrame {
  event: string;
  id: string;
  data: string;
}

export interface StreamResponse {
  status: number;
  runId: string | null;
  frames: SseFrame[];
  raw: string;
}

export function parseSse(text: string): SseFrame[] {
  return text.split(/\r?\n\r?\n/).flatMap((block) => {
    const frame = { event: '', id: '', data: '' };
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) frame.event = line.slice(6).trim();
      else if (line.startsWith('id:')) frame.id = line.slice(3).trim();
      else if (line.startsWith('data:')) frame.data += line.slice(5).trim();
    }
    return frame.event === '' ? [] : [frame];
  });
}

export async function readStream(response: Response): Promise<StreamResponse> {
  const raw = await response.text();
  return {
    status: response.status,
    runId: response.headers.get('x-nexus-run-id'),
    frames: parseSse(raw),
    raw,
  };
}

export function post(base: string, path: string, body: unknown): Promise<Response> {
  return fetch(new URL(path, base), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** 读出 JSON 响应的状态码与响应体（入队拒绝、请求不合法时用）。 */
export async function readJson(response: Response): Promise<{ status: number; body: unknown }> {
  const text = await response.text();
  return { status: response.status, body: text === '' ? null : JSON.parse(text) };
}

export interface ActionEnvelopeInput {
  name: string;
  surfaceId: string;
  sourceComponentId: string;
  catalogHash: string;
  surfaceRevision: number;
  actionId: string;
  context?: Record<string, unknown>;
  inputs?: NexusActionInput[];
}

/** 浏览器提交给 `/api/a2ui/event` 的 `{ message, nexus }` 信封。 */
export function actionEnvelope(input: ActionEnvelopeInput) {
  return {
    message: {
      version: 'v0.9' as const,
      action: {
        name: input.name,
        surfaceId: input.surfaceId,
        sourceComponentId: input.sourceComponentId,
        timestamp: new Date().toISOString(),
        context: input.context ?? {},
      },
    },
    nexus: {
      sessionVersion: 1 as const,
      actionId: input.actionId,
      surfaceRevision: input.surfaceRevision,
      catalogHash: input.catalogHash,
      inputs: input.inputs ?? [],
    },
  };
}

/** 经 core 的公开解析器把 SSE 帧还原成 Session 事件；任何一帧解析失败都直接报错。 */
export function sessionEvents(stream: StreamResponse): NexusSessionEvent[] {
  return stream.frames.map((frame) => {
    const parsed = parseSessionEvent(frame.event, JSON.parse(frame.data));
    if (!parsed.ok)
      throw new Error(`帧无法解析为 Session 事件：${frame.event} ${frame.data.slice(0, 200)}`);
    return parsed.event;
  });
}

export type Commit = NexusSurfaceCommit;

/** 流里 done 携带的提交基准；没有 done（失败、被截断）时为 undefined。 */
export function doneOf(stream: StreamResponse): Commit | undefined {
  for (const event of sessionEvents(stream))
    if (event.type === 'done') return event.commit as Commit;
  return undefined;
}

export interface StreamError {
  code: string;
  message: string;
  commitState: string;
}

/** 流里 error 帧的载荷；没有 error 时为 undefined。 */
export function errorOf(stream: StreamResponse): StreamError | undefined {
  const frame = stream.frames.find((item) => item.event === 'error');
  if (frame === undefined) return undefined;
  const data = JSON.parse(frame.data) as Record<string, unknown>;
  return {
    code: String(data.code),
    message: String(data.message),
    commitState: String(data.commitState),
  };
}

/** 事件序列的紧凑形状，例如 `200 [start,message×3,done]`、`200 [start,error(RUN_FAILED)]`。 */
export function eventShape(stream: StreamResponse): string {
  const parts: string[] = [];
  for (const frame of stream.frames) {
    const last = parts.at(-1);
    if (frame.event === 'message' && last !== undefined && last.startsWith('message')) {
      parts[parts.length - 1] = `message×${Number(/×(\d+)$/.exec(last)?.[1] ?? 1) + 1}`;
      continue;
    }
    const code =
      frame.event === 'error' ? String((JSON.parse(frame.data) as { code?: unknown }).code) : '';
    parts.push(frame.event === 'error' ? `error(${code})` : frame.event);
  }
  if (parts.length === 0) return `${stream.status} ${stream.raw.slice(0, 200)}`;
  return `${stream.status} [${parts.join(',')}]`;
}

/** 去掉每次运行都不同的标识，得到可跨路径比较的流事实。 */
export function streamFacts(stream: StreamResponse): unknown {
  const runId = stream.runId ?? '';
  return {
    status: stream.status,
    hasRunIdHeader: stream.runId !== null,
    contentType: stream.frames.length > 0 ? 'text/event-stream' : 'json',
    events: stream.frames.map((frame) => {
      const data = JSON.parse(frame.data) as Record<string, unknown>;
      delete data.runId;
      return { event: frame.event, idSuffix: frame.id.slice(runId.length), data };
    }),
  };
}

const NOTE_GENERATE = { catalogId: NOTE_CATALOG_ID };

export async function generate(
  host: Pick<RunningHost, 'base'>,
  body: unknown = NOTE_GENERATE,
): Promise<StreamResponse> {
  return readStream(await post(host.base, '/api/a2ui/generate', body));
}

/** 发一次生成并返回它的提交基准；流里没有 done 时直接报错并带上流的形状。 */
export async function generateCommit(
  host: Pick<RunningHost, 'base'>,
  body: unknown = NOTE_GENERATE,
): Promise<{ commit: Commit; stream: StreamResponse }> {
  const stream = await generate(host, body);
  const commit = doneOf(stream);
  if (commit === undefined) throw new Error(`生成没有提交：${eventShape(stream)}`);
  return { commit, stream };
}

/** 服务端权威的当前提交 revision；surface 没有可确认的提交时为 undefined。 */
export async function contractOf(
  host: Pick<RunningHost, 'adapter'>,
  surfaceId: string,
): Promise<number | undefined> {
  return (await host.adapter.describeSurfaceContract(surfaceId))?.surfaceRevision;
}

export interface ActionPatch {
  name?: string;
  sourceComponentId?: string;
  context?: Record<string, unknown>;
  inputs?: NexusActionInput[];
  surfaceRevision?: number;
  catalogHash?: string;
}

/** 按提交基准发一次 action；`patch` 用来替换其中任何一项（证伪时用）。 */
export async function sendAction(
  host: Pick<RunningHost, 'base'>,
  commit: Commit,
  actionId: string,
  patch: ActionPatch = {},
): Promise<StreamResponse> {
  return readStream(
    await post(
      host.base,
      '/api/a2ui/event',
      actionEnvelope({
        name: NOTE_ACTION,
        sourceComponentId: 'submitCard',
        surfaceId: commit.surfaceId,
        catalogHash: commit.catalogHash,
        surfaceRevision: commit.surfaceRevision,
        actionId,
        ...patch,
      }),
    ),
  );
}

export interface RunSummary {
  events: RuntimeRunEvent[];
  outcome: RunOutcome;
}

/** 直接消费句柄的事件直到终态（非 HTTP 路径）。 */
export async function collect(run: RuntimeRunHandle): Promise<RunSummary> {
  const events: RuntimeRunEvent[] = [];
  try {
    for await (const event of run.events()) events.push(event);
    return { events, outcome: await run.result };
  } finally {
    run.dispose();
  }
}

export const eventNames = (events: readonly RuntimeRunEvent[]): string[] =>
  events.map((event) => event.type);

export function errorEvent(
  events: readonly RuntimeRunEvent[],
): Extract<RuntimeRunEvent, { type: 'error' }> {
  const error = events.find((event) => event.type === 'error');
  if (error === undefined || error.type !== 'error')
    throw new Error(`流里没有 error 事件：${eventNames(events).join(',')}`);
  return error;
}

export function doneEvent(
  events: readonly RuntimeRunEvent[],
): Extract<RuntimeRunEvent, { type: 'done' }> {
  const done = events.find((event) => event.type === 'done');
  if (done === undefined || done.type !== 'done')
    throw new Error(`流里没有 done 事件：${eventNames(events).join(',')}`);
  return done;
}

export interface SessionOptions {
  /** 会话与之通信的宿主：地址、契约 hash 与 Catalog 都从它来。 */
  host: Pick<RunningHost, 'base' | 'contractHashes' | 'assembly'>;
  /** 可替换的 transport：缺省用 client 自带的 fetch/SSE。 */
  transport?: SessionTransport;
}

export interface WireRecord {
  url: string;
  /** 请求体快照，用来证伪“请求根本没有发出”或核对发出去的内容。 */
  body: unknown;
  runIdHeader: string | null;
  /** 这次运行实际交付给会话的帧（客户端视角的权威证据）。 */
  frames: Array<{ event: string; id?: string; data: string }>;
}

export interface RecordingTransport {
  transport: SessionTransport;
  requests: WireRecord[];
}

/** 给真实 transport 包一层记录器：请求照常发出，同时记下发了什么、收到了什么帧。 */
export function recordingTransport(
  inner: SessionTransport = fetchSseTransport(),
): RecordingTransport {
  const requests: WireRecord[] = [];
  return {
    requests,
    transport: {
      open: async (request) => {
        const response = await inner.open(request);
        const record: WireRecord = {
          url: request.url,
          body: structuredClone(request.body),
          runIdHeader: response.runIdHeader,
          frames: [],
        };
        requests.push(record);
        async function* tee(): AsyncIterable<{ event: string; id?: string; data: string }> {
          for await (const frame of response.frames) {
            record.frames.push(frame);
            yield frame;
          }
        }
        return { ...response, frames: tee() };
      },
    },
  };
}

/**
 * 像页面入口那样建会话：调的就是页面入口那个工厂（同一份装配），地址、契约 hash 与
 * Catalog 取自参数里的宿主。不经 React 的用例（只驱动会话）也用它。
 */
export function createSession(options: SessionOptions): HostSession {
  return createHostSession({
    endpoints: {
      generate: new URL('/api/a2ui/generate', options.host.base).href,
      event: new URL('/api/a2ui/event', options.host.base).href,
    },
    catalogHashes: options.host.contractHashes,
    catalogs: options.host.assembly.registry.list(),
    ...(options.transport === undefined ? {} : { transport: options.transport }),
  });
}
