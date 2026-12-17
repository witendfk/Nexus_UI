import assert from 'node:assert/strict';
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { describe, it } from 'node:test';
import Koa from 'koa';
import type { AgentAccessHooks, AgentRuntimeOptions } from '../../src/index';
import {
  NEXUS_RUN_ID_HEADER,
  VERSION,
  createAgentHttpHandlers,
  createAgentRouter,
} from '../../src/index';
import { createCatalogContractHash } from '../../src/agent/catalog-contract';
import { TEST_CATALOG_ID, testCatalog } from '../../tests/helpers/test-catalog';
import { allowAllAccess } from '../../tests/helpers/access';
import { clientOf, framesOf, jsonOf, listen, makeRuntime } from './harness';
import type { Frame, Reply } from './harness';

/**
 * S6.5 对测：查询类接口（health、catalog-contract、published-catalogs、runs、
 * surface-state、agent-onboarding）在 Koa 路由与不依赖 Koa 的处理器上的结论相同。
 * 同一份装配分别接到 `createAgentRouter` 与 `createAgentHttpHandlers`，同一组请求
 * 比较状态码、Content-Type 与响应体。处理器自身的契约（对外 origin 的来源、默认
 * 不信任转发头、配置非法在装配时报错）单独核对。
 */

const GENERATE = '/api/a2ui/generate';
const HASH = createCatalogContractHash(testCatalog);
const ONBOARDING = {
  rpcEndpoint: 'https://agent.example.com/rpc',
  verificationCommand: 'npx @nexus-ui/verify',
};
const CATALOG_PATH = '/api/a2ui/catalog-contract?catalogId=' + encodeURIComponent(TEST_CATALOG_ID);
const ONBOARDING_PATH =
  '/api/a2ui/agent-onboarding?catalogId=' + encodeURIComponent(TEST_CATALOG_ID);

/** 没有 read 钩子的 access：运行照常，查询一律 403 RUNS_ACCESS_NOT_CONFIGURED。 */
const NO_READ: AgentAccessHooks = { generate: () => true, action: () => true };
const READ_ALL: AgentAccessHooks = { ...NO_READ, read: () => true };

interface Assembly {
  /** 两个入口的 access；缺省是没有 read 钩子（查询一律 403）。 */
  access?: AgentAccessHooks;
  healthAgentMode?: string;
  healthActionMode?: string;
  publicOrigin?: string | ((req: IncomingMessage) => string);
  /** 每个宿主自己的运行时装配（生成源等）。 */
  runtime?: () => Partial<AgentRuntimeOptions>;
}

interface QueryHost {
  name: 'koa' | 'http';
  origin: string;
  get(path: string, headers?: Record<string, string>): Promise<Reply>;
  /** 发起一次生成，返回 SSE 帧与运行标识头。 */
  generate(): Promise<{ frames: Frame[]; runId: string }>;
  close(): Promise<void>;
}

type Pair = [QueryHost, QueryHost];

/** 两个入口同名同义的装配参数：access、公开的 Catalog、onboarding 发布细节、health 展示字段。 */
function publication(assembly: Assembly) {
  return {
    access: assembly.access ?? NO_READ,
    catalogContracts: [testCatalog],
    agentOnboarding: ONBOARDING,
    ...(assembly.healthAgentMode === undefined
      ? {}
      : { healthAgentMode: assembly.healthAgentMode }),
    ...(assembly.healthActionMode === undefined
      ? {}
      : { healthActionMode: assembly.healthActionMode }),
  };
}

const runtimeOf = (assembly: Assembly) =>
  makeRuntime({ access: assembly.access ?? allowAllAccess, ...(assembly.runtime?.() ?? {}) });

async function clientHost(
  name: QueryHost['name'],
  server: ReturnType<typeof createServer>,
): Promise<QueryHost> {
  const { port, close } = await listen(server);
  const origin = `http://127.0.0.1:${port}`;
  const client = clientOf(origin);
  return {
    name,
    origin,
    get: (path, headers) => client.get(path, headers),
    generate: async () => {
      const reply = await client.reply(GENERATE, {
        message: '查询对测',
        catalogId: TEST_CATALOG_ID,
      });
      return { frames: framesOf(reply), runId: reply.headers.get(NEXUS_RUN_ID_HEADER) ?? '' };
    },
    close,
  };
}

async function startKoa(assembly: Assembly): Promise<QueryHost> {
  const runtime = runtimeOf(assembly);
  const app = new Koa();
  app.use(createAgentRouter({ adapter: runtime.adapter, ...publication(assembly) }).routes());
  return clientHost('koa', createServer(app.callback()));
}

async function startHttp(assembly: Assembly): Promise<QueryHost> {
  const runtime = runtimeOf(assembly);
  const handlers = createAgentHttpHandlers({
    runtime,
    ...publication(assembly),
    ...(assembly.publicOrigin === undefined ? {} : { publicOrigin: assembly.publicOrigin }),
  });
  const routes: Record<string, (req: IncomingMessage, res: ServerResponse) => Promise<void>> = {
    '/health': handlers.health,
    '/api/a2ui/catalog-contract': handlers.catalogContract,
    '/api/a2ui/published-catalogs': handlers.publishedCatalogs,
    '/api/a2ui/runs': handlers.runs,
    '/api/a2ui/surface-state': handlers.surfaceState,
    '/api/a2ui/agent-onboarding': handlers.agentOnboarding,
  };
  return clientHost(
    'http',
    createServer((req, res) => {
      const { pathname } = new URL(req.url ?? '/', 'http://localhost');
      const handler = pathname === GENERATE ? handlers.generate : routes[pathname];
      // 处理器只在占用响应之前 reject：这里 reject 后直接断开。
      if (handler === undefined) res.writeHead(404).end();
      else handler(req, res).catch(() => res.destroy());
    }),
  );
}

async function startPair(assembly: Assembly = {}): Promise<Pair> {
  return Promise.all([startKoa(assembly), startHttp(assembly)]) as Promise<Pair>;
}

const close = (pair: Pair) => Promise.all(pair.map((host) => host.close()));

async function both(
  pair: Pair,
  path: string,
  headers?: Record<string, string>,
): Promise<[Reply, Reply]> {
  return Promise.all([pair[0].get(path, headers), pair[1].get(path, headers)]);
}

/** 两条路径的状态码、Content-Type 与响应体相同；`normalize` 用来抹掉随宿主变化的部分。 */
function same(
  pair: Pair,
  [left, right]: [Reply, Reply],
  path: string,
  normalize?: (host: QueryHost, body: string) => string,
): void {
  assert.equal(right.status, left.status, `${path}：状态码不同`);
  assert.equal(
    right.headers.get('content-type'),
    left.headers.get('content-type'),
    `${path}：Content-Type 不同`,
  );
  const pick = normalize ?? ((_host, text) => text);
  assert.equal(pick(pair[1], right.text), pick(pair[0], left.text), `${path}：响应体不同`);
}

/** 一条会被 guard 拒绝的生成流：运行失败、没有提交结果。 */
const failingSource = (): Partial<AgentRuntimeOptions> => ({
  createGenerationSource: (request) => [
    {
      version: 'v0.9',
      createSurface: { surfaceId: request.surfaceId, catalogId: TEST_CATALOG_ID },
    },
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId: request.surfaceId,
        components: [{ id: 'root', component: 'Column', children: ['root'] }],
      },
    },
  ],
});

describe('Koa 路由与原生 http 处理器：查询类接口的结论相同', () => {
  it('health：状态码与响应体相同', async () => {
    const pair = await startPair({ healthAgentMode: 'llm', healthActionMode: 'local' });
    try {
      const replies = await both(pair, '/health');
      same(pair, replies, '/health');
      assert.equal(replies[0].status, 200);
      assert.deepEqual(JSON.parse(replies[0].text), {
        status: 'ok',
        service: '@nexus-ui/server',
        version: VERSION,
        agentMode: 'llm',
        actionMode: 'local',
      });
    } finally {
      await close(pair);
    }
  });

  it('catalog-contract：缺参数 400、未公开 404、已公开 200，两条路径逐字相同', async () => {
    const pair = await startPair();
    try {
      const cases: [string, number, string, string][] = [
        ['/api/a2ui/catalog-contract', 400, 'INVALID_REQUEST', 'catalogId 必须是非空字符串'],
        [
          '/api/a2ui/catalog-contract?catalogId=',
          400,
          'INVALID_REQUEST',
          'catalogId 必须是非空字符串',
        ],
        // 重复键按「恰出现一次」判：与 Koa 的 ctx.query 给数组的结论相同。
        [
          '/api/a2ui/catalog-contract?catalogId=a&catalogId=b',
          400,
          'INVALID_REQUEST',
          'catalogId 必须是非空字符串',
        ],
        ['/api/a2ui/catalog-contract?catalogId=other', 404, 'CATALOG_CONTRACT_NOT_FOUND', '未公开'],
      ];
      for (const [path, status, code, fragment] of cases) {
        const replies = await both(pair, path);
        same(pair, replies, path);
        assert.equal(replies[0].status, status, path);
        assert.equal(jsonOf(replies[0]).error, code, path);
        assert.match(jsonOf(replies[0]).message ?? '', new RegExp(fragment), path);
      }
      const ok = await both(pair, CATALOG_PATH);
      // promptContract 很长且与对测无关：只比其余字段。
      same(pair, ok, CATALOG_PATH, (_host, text) => {
        const { promptContract: _prompt, ...rest } = JSON.parse(text) as Record<string, unknown>;
        return JSON.stringify(rest);
      });
      assert.equal(ok[0].status, 200);
      const contract = JSON.parse(ok[0].text) as {
        contractHash: string;
        catalog: { catalogId: string };
      };
      assert.equal(contract.contractHash, HASH);
      assert.equal(contract.catalog.catalogId, TEST_CATALOG_ID);
    } finally {
      await close(pair);
    }
  });

  it('agent-onboarding：缺参数 400、未公开 404、已公开 200（带发布细节），两条路径逐字相同', async () => {
    const pair = await startPair();
    try {
      const cases: [string, number, string][] = [
        ['/api/a2ui/agent-onboarding', 400, 'INVALID_REQUEST'],
        ['/api/a2ui/agent-onboarding?catalogId=other', 404, 'AGENT_ONBOARDING_CONTRACT_NOT_FOUND'],
        [ONBOARDING_PATH, 200, ''],
      ];
      for (const [path, status, code] of cases) {
        const replies = await both(pair, path);
        same(pair, replies, path);
        assert.equal(replies[0].status, status, path);
        if (code !== '') assert.equal(jsonOf(replies[0]).error, code, path);
        else {
          assert.ok(replies[0].text.includes(ONBOARDING.rpcEndpoint), '带 rpcEndpoint');
          assert.ok(
            replies[0].text.includes(ONBOARDING.verificationCommand),
            '带 verificationCommand',
          );
        }
      }
    } finally {
      await close(pair);
    }
  });

  it('published-catalogs：摘要相同，URL 指向各自的 origin；URL 能在同一宿主上取回 contract', async () => {
    const pair = await startPair();
    try {
      const replies = await both(pair, '/api/a2ui/published-catalogs');
      // 各自抹掉自己的 origin 后必须相同：两条路径只在「指向谁」上不同。
      same(pair, replies, '/api/a2ui/published-catalogs', (host, text) =>
        text.split(host.origin).join('<origin>'),
      );
      for (const [index, host] of pair.entries()) {
        const list = JSON.parse(replies[index].text) as {
          kind: string;
          catalogs: {
            catalogId: string;
            contractHash: string;
            catalogContractUrl: string;
            agentOnboardingUrl: string;
          }[];
        };
        assert.equal(list.kind, 'published-catalog-list');
        assert.equal(list.catalogs.length, 1);
        const [summary] = list.catalogs;
        assert.equal(summary.catalogId, TEST_CATALOG_ID);
        assert.equal(summary.contractHash, HASH);
        // URL 指向本宿主自己的 origin，并且能取回已公开的 contract 与 onboarding。
        for (const [url, path] of [
          [summary.catalogContractUrl, '/api/a2ui/catalog-contract'],
          [summary.agentOnboardingUrl, '/api/a2ui/agent-onboarding'],
        ] as const) {
          const target = new URL(url);
          assert.equal(target.origin, host.origin);
          assert.equal(target.pathname, path);
          assert.equal(target.searchParams.get('catalogId'), TEST_CATALOG_ID);
          assert.equal((await host.get(`${target.pathname}${target.search}`)).status, 200);
        }
      }
    } finally {
      await close(pair);
    }
  });

  it('runs：缺参数 400、未配置 403、拒绝 403、放行 200（列表相同）', async () => {
    const pair = await startPair();
    try {
      const missing = await both(pair, '/api/a2ui/runs');
      same(pair, missing, '/api/a2ui/runs');
      assert.equal(missing[0].status, 400);
      // 入口没给 access 时回落 adapter 装配的 read 钩子（这里放行）。
      const fallback = await both(pair, '/api/a2ui/runs?surfaceId=handlers-1');
      same(pair, fallback, '回落 adapter 的 read');
      assert.equal(fallback[0].status, 200);
    } finally {
      await close(pair);
    }

    // 两个入口都没给 read 钩子：查询一律 403。
    const unconfiguredPair = await startPair({ access: NO_READ });
    try {
      const unconfigured = await both(unconfiguredPair, '/api/a2ui/runs?surfaceId=handlers-1');
      same(unconfiguredPair, unconfigured, '/api/a2ui/runs 未配置');
      assert.equal(unconfigured[0].status, 403);
      assert.equal(jsonOf(unconfigured[0]).error, 'RUNS_ACCESS_NOT_CONFIGURED');
    } finally {
      await close(unconfiguredPair);
    }

    /** 宿主 read 钩子收到的 [surfaceId, context]，按调用顺序。 */
    const contexts: Array<[string | undefined, unknown]> = [];
    const denied = await startPair({
      access: {
        ...NO_READ,
        read: (surfaceId, context) => {
          contexts.push([surfaceId, context]);
          return false;
        },
      },
    });
    try {
      const replies = await both(denied, '/api/a2ui/runs?surfaceId=handlers-1');
      same(denied, replies, 'runs 被拒');
      assert.equal(jsonOf(replies[0]).error, 'RUNS_ACCESS_DENIED');
      // 宿主 access 钩子拿到的上下文随传输不同：Koa 是 Context，原生 http 是 { req, res }。
      assert.deepEqual(
        contexts.map(([surfaceId]) => surfaceId),
        ['handlers-1', 'handlers-1'],
      );
      const [koaContext, httpContext] = contexts.map(
        ([, context]) => context as Record<string, unknown>,
      );
      assert.equal(typeof koaContext.origin, 'string', 'Koa 钩子拿到 Koa Context');
      assert.equal(
        typeof (httpContext.req as { headers: object }).headers,
        'object',
        '原生 http 钩子拿到 req',
      );
      assert.equal(typeof (httpContext.res as { writeHead: unknown }).writeHead, 'function');
    } finally {
      await close(denied);
    }

    const allowed = await startPair({ access: READ_ALL });
    try {
      for (const host of allowed) await host.generate();
      const replies = await both(allowed, '/api/a2ui/runs?surfaceId=handlers-1');
      // 运行记录带各自的 runId 与时间戳：抹掉后比较结构与结论字段。
      same(allowed, replies, 'runs 放行', (_host, body) =>
        body
          .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')
          .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '<time>'),
      );
      assert.equal(replies[0].status, 200);
      const list = JSON.parse(replies[0].text) as { kind: string; runs: { state: string }[] };
      assert.equal(list.kind, 'agent-run-list');
      assert.deepEqual(
        list.runs.map((run) => run.state),
        ['succeeded'],
      );
    } finally {
      await close(allowed);
    }
  });

  it('surface-state：400 → 403 → 404 → 409 → 200，两条路径逐字相同', async () => {
    const allowed = await startPair({ access: READ_ALL });
    try {
      const generated = await Promise.all(allowed.map((host) => host.generate()));
      const surfaceId = 'handlers-1';
      const state = (query: string) => `/api/a2ui/surface-state?${query}`;

      // 200：固定提交与同一次运行的 done 帧一致。两个宿主各跑了一次生成，各查自己的。
      for (const [index, host] of allowed.entries()) {
        const reply = await host.get(
          state(`surfaceId=${surfaceId}&runId=${generated[index].runId}`),
        );
        assert.equal(reply.status, 200, `${host.name}：surface-state`);
        assert.deepEqual(JSON.parse(reply.text), generated[index].frames.at(-1)?.data);
      }

      const cases: [string, number, string][] = [
        [state(`surfaceId=${surfaceId}`), 400, 'INVALID_REQUEST'],
        [state(`runId=${generated[0].runId}`), 400, 'INVALID_REQUEST'],
        [state(`surfaceId=${surfaceId}&runId=no-such-run`), 404, 'SURFACE_STATE_NOT_FOUND'],
        // 记录存在但 surface 不匹配：与不存在同一个响应体，不区分原因。
        [
          state(`surfaceId=other-surface&runId=${generated[0].runId}`),
          404,
          'SURFACE_STATE_NOT_FOUND',
        ],
      ];
      for (const [path, status, code] of cases) {
        const replies = await both(allowed, path);
        same(allowed, replies, path);
        assert.equal(replies[0].status, status, path);
        assert.equal(jsonOf(replies[0]).error, code, path);
      }
    } finally {
      await close(allowed);
    }

    // 未配置：先鉴权后查记录——参数合法也拿不到 404，只有 403。
    const unconfigured = await startPair({ access: NO_READ });
    try {
      const replies = await both(
        unconfigured,
        '/api/a2ui/surface-state?surfaceId=handlers-1&runId=no-such-run',
      );
      same(unconfigured, replies, 'surface-state 未配置');
      assert.equal(jsonOf(replies[0]).error, 'RUNS_ACCESS_NOT_CONFIGURED');
    } finally {
      await close(unconfigured);
    }

    // 运行失败、没有提交结果：记录存在，409 而不是 200 或 404。
    const failed = await startPair({ access: READ_ALL, runtime: failingSource });
    try {
      const generated = await Promise.all(failed.map((host) => host.generate()));
      assert.ok(generated[0].runId !== '', '失败的运行也有运行标识');
      for (const [index, host] of failed.entries()) {
        const reply = await host.get(
          `/api/a2ui/surface-state?surfaceId=handlers-1&runId=${generated[index].runId}`,
        );
        assert.equal(reply.status, 409, `${host.name}：没有提交结果的运行`);
        assert.equal(jsonOf(reply).error, 'SURFACE_STATE_COMMIT_UNAVAILABLE');
      }
    } finally {
      await close(failed);
    }
  });
});

describe('createAgentHttpHandlers 查询处理器的对外 origin', () => {
  /** 直接发 HTTP 请求：可以带任意的 Host 与转发头（fetch 会接管 Host）。 */
  const rawGet = (
    host: QueryHost,
    path: string,
    headers: Record<string, string>,
  ): Promise<string> =>
    new Promise((resolve, reject) => {
      const { port } = new URL(host.origin);
      const request = httpRequest(
        { port, path, method: 'GET', headers },
        (response: IncomingMessage) => {
          let text = '';
          response.setEncoding('utf8');
          response.on('data', (chunk: string) => (text += chunk));
          response.on('end', () => resolve(text));
        },
      );
      request.on('error', reject);
      request.end();
    });
  const firstUrl = (text: string): string =>
    (JSON.parse(text) as { catalogs: { catalogContractUrl: string }[] }).catalogs[0]
      .catalogContractUrl;

  it('缺省按请求的 socket 与 Host 头拼出，不信任 X-Forwarded-Host / X-Forwarded-Proto', async () => {
    const host = await startHttp({});
    try {
      const url = new URL(
        firstUrl(
          await rawGet(host, '/api/a2ui/published-catalogs', {
            host: 'ui.example.com',
            'x-forwarded-host': 'attacker.example',
            'x-forwarded-proto': 'https',
          }),
        ),
      );
      // Host 头是请求自己的目标，照常用；协议看 socket 而不是转发头；转发头里的主机名不被采信。
      assert.equal(url.origin, 'http://ui.example.com');
    } finally {
      await host.close();
    }
  });

  it('publicOrigin 配成字符串：URL 一律用它；配置非法在装配时抛错', async () => {
    const host = await startHttp({ publicOrigin: 'https://ui.example.com' });
    try {
      const reply = await host.get('/api/a2ui/published-catalogs');
      const list = JSON.parse(reply.text) as { catalogs: { catalogContractUrl: string }[] };
      assert.equal(new URL(list.catalogs[0].catalogContractUrl).origin, 'https://ui.example.com');
    } finally {
      await host.close();
    }
    for (const invalid of [
      'ui.example.com',
      'https://ui.example.com/app',
      'https://ui.example.com?x=1',
      'ftp://ui.example.com',
    ]) {
      assert.throws(
        () =>
          createAgentHttpHandlers({
            runtime: makeRuntime(),
            catalogContracts: [testCatalog],
            publicOrigin: invalid,
          }),
        /publicOrigin/,
        invalid,
      );
    }
  });

  it('publicOrigin 配成函数：宿主自己决定何时信任转发头', async () => {
    const host = await startHttp({
      publicOrigin: (req) =>
        req.headers['x-forwarded-proto'] === 'https'
          ? 'https://public.example.com'
          : 'http://internal.example.com',
    });
    try {
      const via = async (headers: Record<string, string>) =>
        new URL(
          (
            JSON.parse((await host.get('/api/a2ui/published-catalogs', headers)).text) as {
              catalogs: { catalogContractUrl: string }[];
            }
          ).catalogs[0].catalogContractUrl,
        ).origin;
      assert.equal(await via({ 'x-forwarded-proto': 'https' }), 'https://public.example.com');
      assert.equal(await via({}), 'http://internal.example.com');
    } finally {
      await host.close();
    }
  });
});
