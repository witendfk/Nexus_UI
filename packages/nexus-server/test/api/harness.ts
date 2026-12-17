import assert from 'node:assert/strict';
import { createAgentRuntime } from '../../src/index';
import type { AgentRuntime, AgentRuntimeOptions } from '../../src/index';
import {
  TEST_CATALOG_ACTIONS,
  TEST_CATALOG_ID,
  createTestRegistry,
} from '../../tests/helpers/test-catalog';
import { allowAllAccess } from '../../tests/helpers/access';

const registry = createTestRegistry();
const ACTION_NAME = TEST_CATALOG_ACTIONS[0];
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * HTTP 对测共用的夹具（S6.1 起）：测试客户端、服务器的启动与关闭、SSE 帧解析。
 * 只放与被测实现无关的部分；各对测文件自己定义宿主与分派。
 */

export interface Reply {
  status: number;
  headers: Headers;
  text: string;
}

export interface Frame {
  event: string;
  data: unknown;
}

/** 测试客户端：POST JSON、GET，都读完整个响应体。 */
export function clientOf(baseUrl: string) {
  const send = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  const read = async (response: Response): Promise<Reply> => ({
    status: response.status,
    headers: response.headers,
    text: await response.text(),
  });
  return {
    send,
    reply: async (path: string, body: unknown, headers?: Record<string, string>): Promise<Reply> =>
      read(await send(path, body, headers)),
    get: async (path: string, headers: Record<string, string> = {}): Promise<Reply> =>
      read(await fetch(`${baseUrl}${path}`, { headers })),
  };
}

export async function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

/** 监听随机端口；返回端口与关闭函数。 */
export async function listen(server: Server): Promise<{ port: number; close(): Promise<void> }> {
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return { port, close: () => closeServer(server) };
}

/** 解析 SSE 帧：事件名与 data 载荷（id 行带 runId，比较形状时不用）。 */
export function framesOf(reply: Reply): Frame[] {
  assert.match(reply.headers.get('content-type') ?? '', /^text\/event-stream/);
  return reply.text
    .split('\n\n')
    .filter(Boolean)
    .map((block) => ({
      event: block.match(/^event: (.*)$/m)?.[1] ?? '',
      data: JSON.parse(block.match(/^data: (.*)$/m)?.[1] ?? 'null'),
    }));
}

export function jsonOf(reply: Reply): { error?: string; message?: string } {
  return JSON.parse(reply.text) as { error?: string; message?: string };
}

/** 一条能通过的生成流：root Column → Button(confirm) → Text(label)，外加一次 dataModel 更新。 */
export function surfaceMessages(surfaceId: string): unknown[] {
  return [
    { version: 'v0.9', createSurface: { surfaceId, catalogId: TEST_CATALOG_ID } },
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId,
        components: [
          { id: 'root', component: 'Column', children: ['confirm'] },
          {
            id: 'confirm',
            component: 'Button',
            child: 'label',
            action: { event: { name: ACTION_NAME, context: {} } },
          },
          { id: 'label', component: 'Text', text: '提交' },
        ],
      },
    },
    { version: 'v0.9', updateDataModel: { surfaceId, value: { note: 'generated' } } },
  ];
}

export function makeRuntime(options: Partial<AgentRuntimeOptions> = {}): AgentRuntime {
  let surfaceCounter = 0;
  return createAgentRuntime({
    access: allowAllAccess,
    registry,
    createSurfaceId: () => `handlers-${(surfaceCounter += 1)}`,
    createGenerationSource: (request) => surfaceMessages(request.surfaceId),
    actionHandlers: new Map([
      [
        `${TEST_CATALOG_ID}:${ACTION_NAME}`,
        (action: { surfaceId: string }) => [
          {
            version: 'v0.9',
            updateDataModel: { surfaceId: action.surfaceId, value: { note: 'actioned' } },
          },
        ],
      ],
    ]),
    ...options,
  });
}
