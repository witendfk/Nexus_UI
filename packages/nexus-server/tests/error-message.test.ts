import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CatalogRegistry, NEXUS_SESSION_DIAGNOSTIC_LIMIT, type A2UIMessage } from '@nexus-ui/core';
import {
  AgentCandidateError,
  inspectCandidate,
  finalizeCandidates,
} from '../src/runtime/stream-inspect';
import { createAgentStreamState } from '../src/agent/agent-guard';
import { TEST_CATALOG_ID, createTestRegistry, testCatalog } from './helpers/test-catalog';

/**
 * S6.4 证伪测试：Agent 输出被 guard 拒绝时，同一个拒绝同时给出边界码（既有）、
 * 会话诊断（既有）与官方 A2UI `error` 消息（`a2uiError`，宿主转回给 Agent）。
 * 每类拒绝一条反例，配一条只差一处的合法对照；改映射或去掉位置时对应断言翻掉。
 * 错误码与位置的口径同官方 `mapErrorToRendererMessage` 与 `error_responses` 套件。
 */

const registry = createTestRegistry();

function options(
  overrides: Partial<Parameters<typeof inspectCandidate>[2]> = {},
): Parameters<typeof inspectCandidate>[2] {
  return {
    kind: 'generate',
    surfaceId: 'surface-1',
    catalogId: TEST_CATALOG_ID,
    registry,
    supportedActions: ['submit'],
    ...overrides,
  };
}

const create = (extra: Record<string, unknown> = {}) =>
  ({
    version: 'v0.9',
    createSurface: { surfaceId: 'surface-1', catalogId: TEST_CATALOG_ID, ...extra },
  }) as A2UIMessage;
const update = (components: unknown[], surfaceId = 'surface-1') =>
  ({ version: 'v0.9', updateComponents: { surfaceId, components } }) as A2UIMessage;

/** 执行并返回抛出的候选拒绝；通过返回 null。 */
function rejection(run: () => unknown): AgentCandidateError | null {
  try {
    run();
    return null;
  } catch (error) {
    assert.ok(
      error instanceof AgentCandidateError,
      `应当抛 AgentCandidateError，实际：${String(error)}`,
    );
    return error;
  }
}

function rejected(run: () => unknown): AgentCandidateError {
  const error = rejection(run);
  assert.ok(error, '消息应当被拒绝');
  return error;
}

/** 逐条送入并返回第一个拒绝；全部通过返回 null。 */
function firstRejection(
  messages: readonly unknown[],
  sequence = options(),
): AgentCandidateError | null {
  const state = createAgentStreamState(sequence);
  for (const [index, message] of messages.entries()) {
    const error = rejection(() => inspectCandidate(message, index, sequence, state));
    if (error) return error;
  }
  return null;
}

interface Expected {
  code: string;
  surfaceId: string;
  path?: string;
}

/** 官方 error 对象只有 code、surfaceId、path、message 四个字段，按官方键序出现。 */
function expectA2UIError(
  error: AgentCandidateError,
  expected: Expected,
  message: string | RegExp,
): void {
  assert.ok(error.a2uiError, '校验拒绝必须带官方 error 消息');
  assert.equal(error.a2uiError.version, 'v0.9');
  const detail = error.a2uiError.error;
  assert.deepEqual(
    Object.keys(detail),
    expected.path === undefined
      ? ['code', 'surfaceId', 'message']
      : ['code', 'surfaceId', 'path', 'message'],
  );
  assert.equal(detail.code, expected.code);
  assert.equal(detail.surfaceId, expected.surfaceId);
  assert.equal(detail.path, expected.path);
  if (typeof message === 'string') assert.equal(detail.message, message);
  else assert.match(detail.message, message);
}

describe('S6.4 · 协议与 Profile 拒绝', () => {
  it('协议结构不合法：VALIDATION_FAILED，位置在载荷内的字段', () => {
    const error = rejected(() =>
      inspectCandidate(create({ foo: 1 }), 0, options(), createAgentStreamState()),
    );
    assert.equal(error.boundaryCode, 'PROTOCOL_INVALID');
    expectA2UIError(
      error,
      { code: 'VALIDATION_FAILED', surfaceId: 'surface-1', path: '/foo' },
      'createSurface 包含未知字段',
    );
  });

  it('消息里的 surfaceId 不合法时用运行自己的 surfaceId 兜底（官方取上下文里的 surface）', () => {
    const error = rejected(() =>
      inspectCandidate(
        { version: 'v0.9', updateComponents: { surfaceId: '', components: [] } },
        1,
        options(),
        createAgentStreamState(),
      ),
    );
    expectA2UIError(
      error,
      { code: 'VALIDATION_FAILED', surfaceId: 'surface-1', path: '/surfaceId' },
      'updateComponents.surfaceId 必须是非空字符串',
    );
  });

  it('Profile 不支持：VALIDATION_FAILED，边界码仍是 FEATURE_UNSUPPORTED', () => {
    const error = rejected(() =>
      inspectCandidate(create({ sendDataModel: true }), 0, options(), createAgentStreamState()),
    );
    assert.equal(error.boundaryCode, 'FEATURE_UNSUPPORTED');
    expectA2UIError(
      error,
      { code: 'VALIDATION_FAILED', surfaceId: 'surface-1', path: '/sendDataModel' },
      '当前 Agent 线不支持 sendDataModel',
    );
  });

  it('合法对照：通过的候选不产生拒绝', () => {
    assert.equal(
      firstRejection([create(), update([{ id: 'root', component: 'Text', text: 'ok' }])]),
      null,
    );
  });
});

describe('S6.4 · 序列、Catalog 与 Policy 拒绝', () => {
  it('surfaceId 与运行不一致：INTEGRITY_ERROR（官方的生命周期类）', () => {
    const error = rejected(() =>
      inspectCandidate(
        update([{ id: 'root', component: 'Text', text: 'ok' }], 'other'),
        1,
        options(),
        createAgentStreamState(),
      ),
    );
    assert.equal(error.boundaryCode, 'LIFECYCLE_INVALID');
    expectA2UIError(
      error,
      { code: 'INTEGRITY_ERROR', surfaceId: 'surface-1', path: '/surfaceId' },
      /必须保持为 surface-1/,
    );
  });

  it('生成流的顺序错误：没有显式分类与位置，按边界码 LIFECYCLE_INVALID 推断为 INTEGRITY_ERROR', () => {
    const error = rejected(() =>
      inspectCandidate(
        update([{ id: 'root', component: 'Text', text: 'ok' }]),
        0,
        options(),
        createAgentStreamState(),
      ),
    );
    assert.equal(error.boundaryCode, 'LIFECYCLE_INVALID');
    expectA2UIError(
      error,
      { code: 'INTEGRITY_ERROR', surfaceId: 'surface-1' },
      /第一条消息必须是 createSurface/,
    );
  });

  it('Catalog 未注册：CATALOG_NOT_FOUND，位置在 catalogId', () => {
    const error = rejected(() =>
      inspectCandidate(
        create({ catalogId: 'missing' }),
        0,
        options({ catalogId: 'missing' }),
        createAgentStreamState(),
      ),
    );
    assert.equal(error.boundaryCode, 'CATALOG_UNSUPPORTED');
    expectA2UIError(
      error,
      { code: 'CATALOG_NOT_FOUND', surfaceId: 'surface-1', path: '/catalogId' },
      /未注册/,
    );
  });

  it('Agent 线不支持的组件：定位到本条消息的第几个组件', () => {
    const error = firstRejection([
      create(),
      update([
        { id: 'root', component: 'Text', text: 'ok' },
        { id: 'x', component: 'TextInput' },
      ]),
    ]);
    assert.ok(error);
    expectA2UIError(
      error,
      { code: 'VALIDATION_FAILED', surfaceId: 'surface-1', path: '/components/1' },
      /不支持组件: TextInput/,
    );
  });

  it('组件属性不符合 Catalog：位置到字段', () => {
    const error = firstRejection([
      create(),
      update([{ id: 'root', component: 'Text', text: 123 }]),
    ]);
    assert.ok(error);
    expectA2UIError(
      error,
      { code: 'VALIDATION_FAILED', surfaceId: 'surface-1', path: '/components/0/text' },
      /text/,
    );
  });

  it('不支持的 action：位置到 action.event.name', () => {
    const error = firstRejection([
      create(),
      update([
        { id: 'label', component: 'Text', text: 'go' },
        {
          id: 'b',
          component: 'Button',
          child: 'label',
          action: { event: { name: 'nope', context: {} } },
        },
      ]),
    ]);
    assert.ok(error);
    expectA2UIError(
      error,
      {
        code: 'VALIDATION_FAILED',
        surfaceId: 'surface-1',
        path: '/components/1/action/event/name',
      },
      /不支持 action: nope/,
    );
  });

  it('宿主 Policy 拒绝：沿用 POLICY_REJECTED（官方通用错误允许的码），位置到组件', () => {
    const error = rejected(() =>
      inspectCandidate(
        update([{ id: 'root', component: 'Text', text: 'ok' }]),
        1,
        options({ policy: { name: 'p', validateComponent: () => 'no' } }),
        createAgentStreamState(),
      ),
    );
    assert.equal(error.boundaryCode, 'POLICY_REJECTED');
    expectA2UIError(
      error,
      { code: 'POLICY_REJECTED', surfaceId: 'surface-1', path: '/components/0' },
      'no',
    );
  });
});

describe('S6.4 · 主题与组件结构', () => {
  const HEX_THEME = {
    type: 'object' as const,
    properties: { primaryColor: { type: 'string' as const, pattern: '^#[0-9a-fA-F]{6}$' } },
    required: ['primaryColor'],
    additionalProperties: false,
  };
  const themed = () =>
    options({
      registry: new CatalogRegistry([{ ...testCatalog, theme: HEX_THEME }]),
    });

  it('主题字段类型不对：/theme/primaryColor（官方 error_responses 的 v0.9 用例）', () => {
    const legal = inspectCandidate(
      create({ theme: { primaryColor: '#112233' } }),
      0,
      themed(),
      createAgentStreamState(),
    );
    assert.ok(legal.message, '合法对照：合法主题通过');
    const error = rejected(() =>
      inspectCandidate(
        create({ theme: { primaryColor: 12345 } }),
        0,
        themed(),
        createAgentStreamState(),
      ),
    );
    assert.equal(error.boundaryCode, undefined);
    expectA2UIError(
      error,
      { code: 'VALIDATION_FAILED', surfaceId: 'surface-1', path: '/theme/primaryColor' },
      /primaryColor/,
    );
  });

  it('自引用：RECURSION_LIMIT_EXCEEDED，位置在引用所在的下标', () => {
    const error = firstRejection([
      create(),
      update([{ id: 'root', component: 'Column', children: ['root'] }]),
    ]);
    assert.ok(error);
    assert.equal(error.boundaryCode, 'PROTOCOL_INVALID');
    expectA2UIError(
      error,
      {
        code: 'RECURSION_LIMIT_EXCEEDED',
        surfaceId: 'surface-1',
        path: '/components/0/children/0',
      },
      /结构非法/,
    );
  });

  it('收尾检查：这一轮新增的组件不可达 → INTEGRITY_ERROR；整棵树没有对应单条消息的位置，所以不带 path', () => {
    const sequence = options();
    const state = createAgentStreamState(sequence);
    inspectCandidate(create(), 0, sequence, state);
    inspectCandidate(
      update([
        { id: 'root', component: 'Column', children: [] },
        { id: 'lost', component: 'Text', text: 'x' },
      ]),
      1,
      sequence,
      state,
    );
    const error = rejected(() => finalizeCandidates(2, true, sequence, state));
    assert.equal(error.boundaryCode, 'PROTOCOL_INVALID');
    expectA2UIError(error, { code: 'INTEGRITY_ERROR', surfaceId: 'surface-1' }, /不可达/);
  });

  it('合法对照：root 与全部组件可达的生成流通过收尾检查', () => {
    const sequence = options();
    const state = createAgentStreamState(sequence);
    inspectCandidate(create(), 0, sequence, state);
    inspectCandidate(
      update([
        { id: 'root', component: 'Column', children: ['t'] },
        { id: 't', component: 'Text', text: 'x' },
      ]),
      1,
      sequence,
      state,
    );
    assert.doesNotThrow(() => finalizeCandidates(2, true, sequence, state));
  });
});

describe('S6.4 · 官方 error 消息的文本边界', () => {
  it('message 截断到 Session 诊断上限，与 error 事件的 message 同一口径', () => {
    const long = 'x'.repeat(NEXUS_SESSION_DIAGNOSTIC_LIMIT + 40);
    const error = rejected(() =>
      inspectCandidate(
        update([{ id: 'root', component: 'Text', text: 'ok' }]),
        1,
        options({ policy: { name: 'p', validateComponent: () => long } }),
        createAgentStreamState(),
      ),
    );
    assert.equal(error.a2uiError?.error.message.length, NEXUS_SESSION_DIAGNOSTIC_LIMIT);
    assert.equal(error.message.length, long.length, '异常自身的文本不截断');
  });
});
