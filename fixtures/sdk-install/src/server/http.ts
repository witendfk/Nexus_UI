/**
 * 宿主的 Node 服务：原生 http + `createAgentRuntime` + `createAgentHttpHandlers`（非 Koa 路径）。
 *
 * 同一个端口提供静态页面（Vite 构建产物）、健康检查、两个运行接口与五个查询接口。运行接口的请求语义
 * ——请求体上限与超时、请求形状与拒绝文案、入队拒绝的状态码、SSE 背压与慢消费期限、
 * 断连即取消——与查询接口的判定（状态码、响应体、准入）全部来自 SDK 的处理器，与 Koa 路由
 * （`koa-app.ts`）是同一份实现；宿主只负责路径分派与错误兜底。帧格式相同，浏览器端用
 * `@nexus-ui/client` 的默认 transport 就能消费。
 *
 * 传输层故障注入（丢 done 帧）包在响应的 write 上：服务端照常运行并记录终态，只是帧没到
 * 客户端。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgentHttpHandlers, createAgentRuntime } from '@nexus-ui/server';
import type { AgentRuntime } from '@nexus-ui/server';
import type { StreamFaults } from './stream.js';
import { createHostAssembly } from '../shared/host.js';
import type { HostAssembly, HostOptions } from '../shared/host.js';

const staticRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'dist');
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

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

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

const DONE_FRAME = /event: done\nid: [^\n]*\ndata: [^\n]*\n\n/;

/**
 * 传输层故障注入：按当时的 faults 在帧写出前丢掉 done 帧。服务端不受影响——它照常
 * 运行、提交并记录终态，只是客户端收不到这一帧。
 */
function withStreamFaults(response: ServerResponse, faults: StreamFaults): ServerResponse {
  const write = response.write.bind(response) as (...args: unknown[]) => boolean;
  response.write = ((chunk: Uint8Array | string, ...rest: unknown[]) => {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    const kept = faults.dropDoneFrame ? text.replace(DONE_FRAME, '') : text;
    return kept === '' ? true : write(kept, ...rest);
  }) as ServerResponse['write'];
  return response;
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
  // 请求语义与 SSE 治理来自 SDK：与 Koa 路由共用同一份实现（读体、校验、拒绝映射、发送）。
  const handlers = createAgentHttpHandlers({ runtime });
  // 查询类接口（S6.5）：判定同样来自 SDK 的处理器，与 Koa 路由共用一份；这里只分派路径。
  const queryHandlers: Record<
    string,
    (req: IncomingMessage, res: ServerResponse) => Promise<void>
  > = {
    '/api/a2ui/catalog-contract': handlers.catalogContract,
    '/api/a2ui/published-catalogs': handlers.publishedCatalogs,
    '/api/a2ui/runs': handlers.runs,
    '/api/a2ui/surface-state': handlers.surfaceState,
    '/api/a2ui/agent-onboarding': handlers.agentOnboarding,
  };

  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    // 处理器只在占用响应之前 reject（入队或占用本身抛错）：按服务端错误收尾并留在日志里。
    const guard = (work: Promise<void>): void => {
      work.catch((error: unknown) => {
        console.error('接口处理失败:', error);
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    };
    const query = queryHandlers[pathname];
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
      guard(handlers.generate(request, withStreamFaults(response, faults)));
    } else if (pathname === '/api/a2ui/event' && request.method === 'POST') {
      guard(handlers.action(request, withStreamFaults(response, faults)));
    } else if (query !== undefined && request.method === 'GET') {
      guard(query(request, response));
    } else if (request.method === 'GET') {
      guard(serveStatic(pathname, response));
    } else {
      response.writeHead(404).end();
    }
  });

  return { server, runtime, assembly, faults };
}
