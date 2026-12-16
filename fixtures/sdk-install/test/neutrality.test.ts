/**
 * S5.4.5 业务中立：两个互不相关的 Catalog 复用同一套机制，结论一致；请求、组件名、
 * action 名、属性名、context 键里出现“搜索/表单/客户”这类业务词时，SDK 不触发任何特例。
 *
 * 三个 Catalog 跑同一张检查表：反馈面、进度面（夹具自带）与一个名字里全是业务词的
 * 客户搜索面（本文件定义）。页面层面的“两个 Catalog 同在一个布局”见 surfaces.test.tsx。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { CatalogDefinition } from '@nexus-ui/core';
import type { AgentActionHandler, AgentGenerationSource } from '@nexus-ui/server';
import {
  NOTE_ACTION,
  NOTE_CATALOG_ID,
  TRACKER_ACTION,
  TRACKER_CATALOG_ID,
} from '../src/shared/catalog.js';
import {
  contractOf,
  doneOf,
  errorOf,
  generateCommit,
  sendAction,
  startHost,
} from './helpers/harness.js';
import type { RunningHost, StreamResponse } from './helpers/harness.js';
import type { HostServerOptions } from '../src/server/http.js';

const CRM_CATALOG_ID = 'https://example.com/catalogs/install-fixture/customer-search/v1';
const CRM_ACTION = 'submitCustomerForm';
const KEYWORD = { type: 'string' } as const;

/** 名字里全是业务词的 Catalog：组件、action、参数都不回避具体业务。 */
const crmCatalog: CatalogDefinition = {
  catalogId: CRM_CATALOG_ID,
  components: {
    Column: { schema: { type: 'object' } },
    SearchBar: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['keyword'],
        properties: { keyword: { type: 'string', dynamic: 'required' } },
      },
      inputs: { keyword: KEYWORD },
      origin: 'host-extension',
    },
    CustomerForm: {
      schema: { type: 'object' },
      action: { required: true },
      origin: 'host-extension',
    },
  },
  actions: [
    {
      name: CRM_ACTION,
      sources: ['CustomerForm'],
      // 交给 handler 的参数形状；客户端 context 也只能带这里声明的键。
      paramSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['keyword', 'customerTier'],
        properties: { keyword: KEYWORD, customerTier: { type: 'string' } },
      },
    },
  ],
};

/** 生成源收到的请求（核对 message 是否原样到达）。 */
const generationRequests: Array<{ message: string | undefined; catalogId: string }> = [];

const crmGenerationSource: AgentGenerationSource = (request) => {
  generationRequests.push({ message: request.message, catalogId: request.catalogId });
  const { surfaceId } = request;
  return [
    { version: 'v0.9', createSurface: { surfaceId, catalogId: CRM_CATALOG_ID } },
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId,
        // guarded Agent 流要求根组件的 id 是 root；其余 id、属性名都可以带业务词。
        components: [
          { id: 'root', component: 'Column', children: ['customer-search-bar', 'customer-form'] },
          { id: 'customer-search-bar', component: 'SearchBar', keyword: { path: '/keyword' } },
          {
            id: 'customer-form',
            component: 'CustomerForm',
            action: {
              event: {
                name: CRM_ACTION,
                context: {
                  keyword: { path: '/keyword' },
                  customerTier: { path: '/customerTier' },
                },
              },
            },
          },
        ],
      },
    },
    {
      version: 'v0.9',
      updateDataModel: { surfaceId, value: { keyword: '', customerTier: 'vip' } },
    },
  ];
};

/** handler 看到的两样东西：服务端重算的参数，与客户端原样带来的（已声明的）context。 */
const handlerSeen: Array<{
  params: Record<string, unknown>;
  clientContext: Record<string, unknown>;
}> = [];

const crmHandler: AgentActionHandler = async (action, context) => {
  handlerSeen.push({
    params: structuredClone(action.context),
    clientContext: structuredClone(context.clientContext),
  });
  return [
    {
      version: 'v0.9',
      // 只追加结果，不改写已有字段：第二次合法提交的参数才与第一次可比。
      updateDataModel: {
        surfaceId: action.surfaceId,
        value: {
          keyword: action.context.keyword,
          customerTier: action.context.customerTier,
          result: `找到 3 位客户：${String(action.context.keyword)}`,
        },
      },
    },
  ];
};

interface Check {
  label: string;
  catalogId: string;
  options?: HostServerOptions;
  action: string;
  sourceComponentId: string;
  /** Catalog 声明的输入：合法时应提交，handler 拿到服务端重算的值。 */
  input: { componentId: string; property: string; value: unknown };
  params: Record<string, unknown>;
  /** 没在 Catalog inputs 里声明的属性：应被拒。 */
  undeclared: { componentId: string; property: string; value: unknown };
}

const CRM_PARAMS = { keyword: '张三', customerTier: 'vip' };

const CHECKS: readonly Check[] = [
  {
    label: '反馈面',
    catalogId: NOTE_CATALOG_ID,
    action: NOTE_ACTION,
    sourceComponentId: 'submitCard',
    input: { componentId: 'scoreDial', property: 'score', value: 80 },
    params: { score: 80, pinned: false },
    undeclared: { componentId: 'scoreDial', property: 'label', value: 'x' },
  },
  {
    label: '进度面',
    catalogId: TRACKER_CATALOG_ID,
    action: TRACKER_ACTION,
    sourceComponentId: 'commitChip',
    input: { componentId: 'stepper', property: 'step', value: 4 },
    params: { step: 4 },
    undeclared: { componentId: 'stepper', property: 'label', value: 'x' },
  },
  {
    label: '客户搜索面（业务词）',
    catalogId: CRM_CATALOG_ID,
    options: {
      catalogs: [crmCatalog],
      createGenerationSource: crmGenerationSource,
      editablePathsOf: (catalogId) => (catalogId === CRM_CATALOG_ID ? ['/keyword'] : []),
      actionHandlers: new Map([[`${CRM_CATALOG_ID}:${CRM_ACTION}`, crmHandler]]),
    },
    action: CRM_ACTION,
    sourceComponentId: 'customer-form',
    input: { componentId: 'customer-search-bar', property: 'keyword', value: '张三' },
    params: CRM_PARAMS,
    undeclared: { componentId: 'customer-search-bar', property: 'customer', value: 7 },
  },
];

async function hostFor(
  context: TestContext,
  options: HostServerOptions = {},
): Promise<RunningHost> {
  const host = await startHost(options);
  context.after(() => host.close());
  return host;
}

const verdictOf = (stream: StreamResponse): string => {
  const error = errorOf(stream);
  if (error) return `rejected(${error.code})`;
  return doneOf(stream) ? 'committed' : 'unknown';
};

/** 一次检查的结论序列：每一步是“提交了”还是“以什么码被拒”。 */
async function verdicts(host: RunningHost, check: Check): Promise<string[]> {
  const { commit } = await generateCommit(host, { catalogId: check.catalogId });
  const send = (actionId: string, surfaceRevision: number, patch: Record<string, unknown> = {}) =>
    sendAction(host, { ...commit, surfaceRevision }, actionId, {
      name: check.action,
      sourceComponentId: check.sourceComponentId,
      ...patch,
    });
  // 每一步都拿服务端当前的 revision：只证伪这一项，不顺便撞上“旧 revision”。
  const step = async (actionId: string, patch: Record<string, unknown> = {}): Promise<string> =>
    verdictOf(await send(actionId, (await contractOf(host, commit.surfaceId))!, patch));

  const results = [await step('control', { inputs: [check.input] })];
  results.push(await step('undeclared-action', { name: 'not-declared' }));
  results.push(await step('extra-input', { inputs: [check.input, check.undeclared] }));
  results.push(await step('control-again'));
  results.push(verdictOf(await send('stale-revision', commit.surfaceRevision)));
  return results;
}

const EXPECTED =
  'committed › rejected(RUN_ADMISSION_REJECTED) › rejected(RUN_ADMISSION_REJECTED) › committed › rejected(RUN_ADMISSION_REJECTED)';

const paramsSeen = (check: Check, host: RunningHost): Array<Record<string, unknown>> =>
  check.catalogId === CRM_CATALOG_ID
    ? handlerSeen.map((seen) => seen.params)
    : host.assembly.standIn.handlerCalls.map((call) => call.params);

test('三个互不相关的 Catalog 跑同一张检查表，结论逐项一致', async (context) => {
  handlerSeen.length = 0;
  const conclusions: Record<string, string> = {};
  for (const check of CHECKS) {
    const host = await hostFor(context, check.options);
    const results = await verdicts(host, check);
    conclusions[check.label] = results.join(' › ');
    assert.equal(
      results[0],
      'committed',
      `${check.label}：合法输入应提交（否则后面的“被拒”说明不了问题）`,
    );
    assert.deepEqual(
      paramsSeen(check, host),
      [check.params, check.params],
      `${check.label}：handler 只为合法的两次执行，参数是服务端重算值`,
    );
  }
  assert.equal(conclusions[CHECKS[0]!.label], EXPECTED);
  assert.equal(conclusions[CHECKS[1]!.label], EXPECTED, '进度面与反馈面结论一致');
  assert.equal(conclusions[CHECKS[2]!.label], EXPECTED, '业务词命名的 Catalog 与另外两个结论一致');
});

test('业务词不触发特例：message 原样到达生成源；声明过的业务词 context 键原样到达 handler，没声明的键一律被拒', async (context) => {
  generationRequests.length = 0;
  handlerSeen.length = 0;
  const check = CHECKS[2]!;
  const host = await hostFor(context, check.options);
  const message = '搜索客户 表单 提交';
  const { commit } = await generateCommit(host, { catalogId: check.catalogId, message });
  assert.deepEqual(
    generationRequests.at(-1),
    { message, catalogId: check.catalogId },
    'message 原样到达生成源',
  );
  // 对照：不带 message 的生成，到达生成源的是缺省值，而不是上一次请求留下的内容。
  await generateCommit(host, { catalogId: check.catalogId });
  assert.deepEqual(generationRequests.at(-1), { message: '', catalogId: check.catalogId });

  const send = async (actionId: string, patch: Record<string, unknown>) =>
    sendAction(
      host,
      { ...commit, surfaceRevision: (await contractOf(host, commit.surfaceId))! },
      actionId,
      { name: check.action, sourceComponentId: check.sourceComponentId, ...patch },
    );
  const declaredContext = { keyword: '伪造的关键词', customerTier: 'vip' };
  const accepted = await send('crm-declared', { context: declaredContext, inputs: [check.input] });
  assert.equal(verdictOf(accepted), 'committed', '带业务词 context 键的提交照常通过');
  assert.deepEqual(
    handlerSeen.at(-1)?.params,
    CRM_PARAMS,
    '交给 handler 的参数由服务端按输入基础模型重算，客户端伪造的值不生效',
  );
  assert.deepEqual(
    handlerSeen.at(-1)?.clientContext,
    declaredContext,
    '客户端声明的 context 原样带给 handler',
  );

  // 没在 paramSchema 里声明的键——不管叫什么——都被拒，与“额外输入”是同一类。
  const undeclaredKeys = await send('crm-undeclared-key', {
    context: { search: '客户', form: '表单' },
  });
  assert.equal(verdictOf(undeclaredKeys), 'rejected(RUN_ADMISSION_REJECTED)');
  assert.match(errorOf(undeclaredKeys)?.message ?? '', /未声明的客户端字段: search, form/);

  // 声明了的键但值不符 schema，同样被拒；handler 没有再被调用。
  const badType = await send('crm-bad-type', {
    inputs: [{ componentId: 'customer-search-bar', property: 'keyword', value: 42 }],
  });
  assert.equal(verdictOf(badType), 'rejected(RUN_ADMISSION_REJECTED)');
  assert.equal(handlerSeen.length, 1);
});
