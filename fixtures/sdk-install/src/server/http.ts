/**
 * 宿主的 Node 服务：原生 http + `createAgentRuntime`（非 Koa 路径）。
 *
 * 同一个端口提供静态页面（Vite 构建产物）与两个运行接口。action 信封用 SDK 公开的
 * `parseNexusActionRequest` 解析——与 Koa 路由是同一份校验；SSE 帧格式与 SDK 的 Koa
 * 适配器一致，所以浏览器端用 `@nexus-ui/client` 的默认 transport 就能消费。
 *
 * 请求体的读取与校验（类型、大小、JSON 合法性、字段形状）是宿主自己的责任：SDK 的
 * `readJsonBody` 只随 Koa 路由提供，不单独公开。这里按同一口径实现，拒绝时的状态码与
 * 文案与 Koa 路由逐条对齐（test/parity.test.ts 对测）。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEXUS_RUN_ID_HEADER } from '@nexus-ui/core';
import { createAgentRuntime, parseNexusActionRequest } from '@nexus-ui/server';
import type { AgentRuntime, EnqueueOutcome, RuntimeRunHandle } from '@nexus-ui/server';
import { frameText, sessionFrames } from './stream.js';
import type { StreamFaults } from './stream.js';
import { createHostAssembly } from '../shared/host.js';
import type { HostAssembly, HostOptions } from '../shared/host.js';

const staticRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'dist');
/** 与 SDK Koa 路由的缺省上限相同（`DEFAULT_MAX_BODY_SIZE`）。 */
const MAX_BODY_BYTES = 1024 * 1024;
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
const ACCESS_REJECTION_CODES = new Set([
  'GENERATE_ACCESS_NOT_CONFIGURED',
  'GENERATE_ACCESS_DENIED',
  'ACTION_ACCESS_NOT_CONFIGURED',
  'ACTION_ACCESS_DENIED',
]);

export interface HostServerOptions extends HostOptions {
  /** 传输层故障注入（缺省无）。运行期间可改：每个流在写出时读取当时的值。 */
  faults?: StreamFaults;
}

export interface HostServer {
  server: Server;
  runtime: AgentRuntime;
  assembly: HostAssembly;
  /** 当前生效的故障注入；测试可按阶段切换。 */
  faults: StreamFaults;
}

/** 读 JSON 请求体；任何不符都抛错，由调用方映射为 400。 */
async function readJson(request: IncomingMessage): Promise<unknown> {
  const contentType = request.headers['content-type'];
  const mimeType =
    typeof contentType === 'string' ? contentType.split(';')[0]?.trim().toLowerCase() : undefined;
  if (mimeType !== 'application/json' && mimeType?.endsWith('+json') !== true)
    throw new Error('Content-Type 必须是 application/json');
  const declared = request.headers['content-length'];
  if (declared !== undefined) {
    if (!/^\d+$/.test(declared)) throw new Error('Content-Length 格式非法');
    if (Number(declared) > MAX_BODY_BYTES) throw new Error(`请求体超过 ${MAX_BODY_BYTES} 字节限制`);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new Error(`请求体超过 ${MAX_BODY_BYTES} 字节限制`);
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text === '' ? {} : JSON.parse(text);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

function invalidRequest(response: ServerResponse, message: string): void {
  sendJson(response, 400, { error: 'INVALID_REQUEST', message });
}

/** 读出 JSON 请求体；读不出（类型、大小、JSON 合法性任一不符）时已回 400，返回 undefined。 */
async function readJsonBody(request: IncomingMessage, response: ServerResponse): Promise<unknown> {
  try {
    return await readJson(request);
  } catch (error) {
    invalidRequest(response, error instanceof Error ? error.message : '请求体解析失败');
    return undefined;
  }
}

/** 入队拒绝 → HTTP 状态（SPEC §5.4）：容量 503、访问准入 403、其余 400。发生在占用响应之前。 */
function rejectEnqueue(
  response: ServerResponse,
  outcome: Extract<EnqueueOutcome, { accepted: false }>,
): void {
  if (outcome.stage === 'capacity') {
    sendJson(response, 503, {
      error: outcome.code ?? 'RUN_CAPACITY_REJECTED',
      message: outcome.message,
    });
    return;
  }
  if (outcome.code !== undefined && ACCESS_REJECTION_CODES.has(outcome.code)) {
    sendJson(response, 403, { error: outcome.code, message: outcome.message });
    return;
  }
  invalidRequest(response, outcome.message);
}

async function serveStatic(pathname: string, response: ServerResponse): Promise<void> {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const target = join(
    staticRoot,
    extname(relative) === '' ? join(relative, 'index.html') : relative,
  );
  if (!target.startsWith(`${staticRoot}${sep}`)) {
    response.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(target);
    response.writeHead(200, {
      'content-type': CONTENT_TYPES[extname(target)] ?? 'application/octet-stream',
    });
    response.end(body);
  } catch {
    response.writeHead(404).end('not found');
  }
}

export function createHostServer(options: HostServerOptions = {}): HostServer {
  const { faults: initialFaults, ...hostOptions } = options;
  const faults: StreamFaults = { ...initialFaults };
  const assembly = createHostAssembly(hostOptions);
  const runtime = createAgentRuntime(assembly.options);

  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    // 接口处理器里没接住的异常不能变成断连：按服务端错误收尾并留在日志里。
    const guard = (work: Promise<void>): void => {
      work.catch((error: unknown) => {
        console.error('接口处理失败:', error);
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    };
    if (pathname === '/health') {
      const modules = Object.fromEntries(
        ['core', 'client', 'react', 'server'].map((name) => [
          name,
          import.meta.resolve(`@nexus-ui/${name}`),
        ]),
      );
      const catalogIds = assembly.registry.list().map((item) => item.catalogId);
      sendJson(response, 200, { ok: true, catalogIds, modules });
    } else if (pathname === '/api/a2ui/generate' && request.method === 'POST') {
      guard(generate(request, response));
    } else if (pathname === '/api/a2ui/event' && request.method === 'POST') {
      guard(act(request, response));
    } else if (request.method === 'GET') {
      guard(serveStatic(pathname, response));
    } else {
      response.writeHead(404).end();
    }
  });

  async function generate(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const parsed = await readJsonBody(request, response);
    if (parsed === undefined) return;
    if (!isRecord(parsed)) {
      invalidRequest(response, '请求体必须是 JSON 对象');
      return;
    }
    const body = parsed;
    if (body.message !== undefined && typeof body.message !== 'string') {
      invalidRequest(response, 'message 必须是字符串');
      return;
    }
    if (body.catalogId !== undefined && typeof body.catalogId !== 'string') {
      invalidRequest(response, 'catalogId 必须是字符串');
      return;
    }
    if (!Object.keys(body).every((key) => key === 'message' || key === 'catalogId')) {
      invalidRequest(response, '生成请求包含未知字段');
      return;
    }
    const outcome = await runtime.generate({
      message: typeof body.message === 'string' ? body.message : undefined,
      catalogId: typeof body.catalogId === 'string' ? body.catalogId : undefined,
    });
    if (!outcome.accepted) {
      rejectEnqueue(response, outcome);
      return;
    }
    await stream(request, response, outcome.run);
  }

  async function act(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // 与 Koa 路由同一判定顺序：解析结果直接交给 parseNexusActionRequest——
    // 不是对象的请求体也按“信封不合法”拒绝，不另给一条“必须是 JSON 对象”。
    const body = await readJsonBody(request, response);
    if (body === undefined) return;
    const parsed = parseNexusActionRequest(body);
    if (!parsed) {
      invalidRequest(response, 'action 请求必须提供合法的 { message, nexus } envelope');
      return;
    }
    const outcome = await runtime.action({ ...parsed.message.action, ...parsed.nexus });
    if (!outcome.accepted) {
      rejectEnqueue(response, outcome);
      return;
    }
    await stream(request, response, outcome.run);
  }

  /** 一次运行的 Session v1 事件写成 SSE；运行标识在响应头里先行给出；客户端断开即取消运行。 */
  async function stream(
    request: IncomingMessage,
    response: ServerResponse,
    run: RuntimeRunHandle,
  ): Promise<void> {
    response.writeHead(200, {
      'Content-type': 'text/event-stream; charset=utf-8',
      'Cache-control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      [NEXUS_RUN_ID_HEADER]: run.runId,
    });
    // 客户端断开：取消运行并关闭源，不替客户端继续消费。
    const aborted = (): void => {
      if (!response.writableEnded) run.cancel();
    };
    request.once('aborted', aborted);
    response.once('close', aborted);
    try {
      for await (const frame of sessionFrames(run, faults)) response.write(frameText(frame));
    } finally {
      request.off('aborted', aborted);
      response.off('close', aborted);
      run.dispose();
      response.end();
    }
  }

  return { server, runtime, assembly, faults };
}
