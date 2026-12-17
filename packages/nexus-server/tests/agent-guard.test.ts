import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createAgentStreamState,
  validateAgentSequence,
  validateAgentStreamFinalDetailed,
  validateAgentStreamMessageDetailed,
} from '../src/agent/agent-guard';
import { TEST_CATALOG_ID, createTestRegistry, testCatalog } from './helpers/test-catalog';
import { CatalogRegistry } from '@nexus-ui/core';
import type { A2UIMessage } from '@nexus-ui/core';

const registry = createTestRegistry();

function options(
  overrides: Partial<Parameters<typeof validateAgentSequence>[2]> = {},
): Parameters<typeof validateAgentSequence>[2] {
  return {
    kind: 'generate',
    surfaceId: 'surface-1',
    catalogId: TEST_CATALOG_ID,
    registry,
    supportedActions: ['submit'],
    ...overrides,
  };
}

const create = {
  version: 'v0.9',
  createSurface: { surfaceId: 'surface-1', catalogId: TEST_CATALOG_ID },
} as A2UIMessage;

const update = {
  version: 'v0.9',
  updateDataModel: { surfaceId: 'surface-1', value: {} },
} as A2UIMessage;

const createWithWrongCatalog = {
  version: 'v0.9',
  createSurface: { surfaceId: 'surface-1', catalogId: 'custom-catalog' },
} as A2UIMessage;

const updateWithUnsupportedComponent = {
  version: 'v0.9',
  updateComponents: {
    surfaceId: 'surface-1',
    components: [{ id: 'input', component: 'TextInput' }],
  },
} as A2UIMessage;

const updateWithRoot = {
  version: 'v0.9',
  updateComponents: {
    surfaceId: 'surface-1',
    components: [{ id: 'root', component: 'Text', text: 'Root' }],
  },
} as A2UIMessage;

const updateWithUnsupportedAction = {
  version: 'v0.9',
  updateComponents: {
    surfaceId: 'surface-1',
    components: [
      {
        id: 'button',
        component: 'Button',
        child: 'buttonLabel',
        action: { event: { name: 'refresh', context: {} } },
      },
      { id: 'buttonLabel', component: 'Text', text: '刷新' },
    ],
  },
} as A2UIMessage;

const updateWithActionOnText = {
  version: 'v0.9',
  updateComponents: {
    surfaceId: 'surface-1',
    components: [
      {
        id: 'label',
        component: 'Text',
        text: '联系',
        action: { event: { name: 'submit', context: {} } },
      },
    ],
  },
} as A2UIMessage;

const updateWithUrlText = {
  version: 'v0.9',
  updateComponents: {
    surfaceId: 'surface-1',
    components: [{ id: 'root', component: 'Text', text: 'see https://example.com/a.png' }],
  },
} as A2UIMessage;

describe('validateAgentSequence（通用 guard，宿主 registry 显式注入）', () => {
  it('生成流必须先 create 再 update', () => {
    assert.equal(
      validateAgentSequence(update, 0, options()),
      '生成流第一条消息必须是 createSurface',
    );
    assert.equal(validateAgentSequence(create, 0, options()), null);
    assert.equal(validateAgentSequence(update, 1, options()), null);
  });

  it('action 响应不能创建或删除 surface', () => {
    assert.equal(validateAgentSequence(update, 0, options({ kind: 'action' })), null);
    assert.equal(
      validateAgentSequence(create, 0, options({ kind: 'action' })),
      'action 响应只能包含 updateComponents 或 updateDataModel',
    );
  });

  it('createSurface.catalogId 必须保持为序列声明的 catalog', () => {
    assert.equal(
      validateAgentSequence(createWithWrongCatalog, 0, options()),
      `createSurface.catalogId 必须保持为 ${TEST_CATALOG_ID}`,
    );
  });

  it('拒绝 registry 未声明的组件', () => {
    assert.equal(
      validateAgentSequence(updateWithUnsupportedComponent, 1, options()),
      '当前 Agent 线不支持组件: TextInput',
    );
  });

  it('拒绝 catalog 未声明的 action 名称', () => {
    // 未注册 action 名由共享 Catalog 诊断统一报告（S2.2 收尾：runtime 不再另设一套）。
    assert.equal(
      validateAgentSequence(updateWithUnsupportedAction, 1, options()),
      'Catalog https://example.com/catalogs/server-test/v1 不支持 action: refresh',
    );
  });

  it('action 挂载由 Catalog sources 声明决定，不按组件名特判（SPEC §4）', () => {
    // 测试 Catalog 将 Text 列入 submit 的 sources，因此 Text 挂载 action 合法。
    assert.equal(validateAgentSequence(updateWithActionOnText, 1, options()), null);
  });

  it('消息 surfaceId 必须与序列一致', () => {
    const wrongSurface = {
      version: 'v0.9',
      updateDataModel: { surfaceId: 'surface-other', value: {} },
    } as A2UIMessage;
    assert.match(
      validateAgentSequence(wrongSurface, 1, options()) ?? '',
      /消息 surfaceId 必须保持为 surface-1/,
    );
  });
});

describe('validateAgentStreamMessageDetailed（流式语义 + 宿主 policy 注入）', () => {
  it('未注入 policy 时不施加任何业务规则（媒体关键词/URL 文本不再由 SDK 拦截）', () => {
    const state = createAgentStreamState();
    const issue = validateAgentStreamMessageDetailed(
      updateWithUrlText,
      1,
      options({ message: '生成一张带头像的联系人卡片 https://example.com/a.png' }),
      state,
    );
    assert.equal(issue, null);
    const finalIssue = validateAgentStreamFinalDetailed(options({ message: '搜索 表单 视频' }), {
      ...createAgentStreamState(),
      hasRoot: true,
      componentsById: state.componentsById,
    });
    assert.equal(finalIssue, null);
  });

  it('宿主 policy 的 validateComponent 结果标记为 POLICY_REJECTED', () => {
    const issue = validateAgentStreamMessageDetailed(
      updateWithRoot,
      1,
      options({
        policy: {
          name: 'host-policy',
          validateComponent: () => 'host policy rejected',
        },
      }),
      createAgentStreamState(),
    );

    // S6.4：拒绝带载荷内的位置（官方 error.path），宿主据此定位到本条消息的第几个组件。
    assert.deepEqual(issue, {
      boundaryCode: 'POLICY_REJECTED',
      message: 'host policy rejected',
      path: '/components/0',
    });
  });

  it('宿主 policy 的 validateFinal 结果标记为 POLICY_REJECTED', () => {
    const state = createAgentStreamState();
    state.hasRoot = true;
    state.componentsById.set('root', {
      id: 'root',
      component: 'Text',
      text: 'final surface',
    });
    const issue = validateAgentStreamFinalDetailed(
      options({
        policy: {
          name: 'host-policy',
          validateFinal: () => 'workflow rejected',
        },
      }),
      state,
    );

    assert.deepEqual(issue, {
      boundaryCode: 'POLICY_REJECTED',
      message: 'workflow rejected',
    });
  });

  it('流式状态在 updateDataModel 后保留组件表用于诊断', () => {
    const state = createAgentStreamState();
    const dataModelUpdate = {
      version: 'v0.9',
      updateDataModel: { surfaceId: 'surface-1', value: { ok: true } },
    } as A2UIMessage;
    assert.equal(validateAgentStreamMessageDetailed(updateWithRoot, 1, options(), state), null);
    assert.equal(validateAgentStreamMessageDetailed(dataModelUpdate, 2, options(), state), null);
    // applyDataModelUpdate 把 value 对象写入 dataModel。
    assert.deepEqual(state.dataModel, { ok: true });
    assert.ok(state.hasRoot);
  });
});

/**
 * S6.3 证伪测试：Agent 流的结构校验与主题校验。进行中允许子组件与 root 晚到、
 * 环与深度当场拒绝；收尾按完整的树查，可达性只查本次运行新增或替换的组件。
 * 反例都配只差一处的合法对照。
 */
describe('S6.3 · Agent 流的结构校验与主题校验', () => {
  type Sequence = Parameters<typeof validateAgentStreamMessageDetailed>[2];
  const componentsMessage = (components: unknown[]) =>
    ({ version: 'v0.9', updateComponents: { surfaceId: 'surface-1', components } }) as A2UIMessage;
  const run = (sequence: Sequence, messages: A2UIMessage[]) => {
    const state = createAgentStreamState(sequence);
    // 生成流必须以 createSurface 开始（序列规则）；它不属于被测的结构问题，结果里不含它。
    const stream = sequence.kind === 'generate' ? [create, ...messages] : messages;
    const issues = stream
      .map((message, index) => validateAgentStreamMessageDetailed(message, index, sequence, state))
      .slice(stream.length - messages.length);
    return { state, issues, final: validateAgentStreamFinalDetailed(sequence, state) };
  };

  it('进行中：root 先引用未到的子组件被接受（对照）；引用成环的消息被拒且不落到状态里', () => {
    const early = run(options(), [
      componentsMessage([{ id: 'root', component: 'Column', children: ['late'] }]),
      componentsMessage([{ id: 'late', component: 'Text', text: 'late' }]),
    ]);
    assert.deepEqual(early.issues, [null, null]);
    assert.equal(early.final, null);

    const cyclic = run(options(), [
      componentsMessage([{ id: 'root', component: 'Column', children: ['a'] }]),
      componentsMessage([
        { id: 'a', component: 'Column', children: ['b'] },
        { id: 'b', component: 'Column', children: ['a'] },
      ]),
    ]);
    assert.equal(cyclic.issues[0], null);
    assert.match(cyclic.issues[1]?.message ?? '', /引用成环/);
    assert.equal(cyclic.issues[1]?.boundaryCode, 'PROTOCOL_INVALID');
    assert.equal(cyclic.state.componentsById.has('a'), false);
  });

  it('收尾：生成流里的悬空引用与孤儿组件都让运行失败；补齐后通过（对照）', () => {
    const dangling = run(options(), [
      componentsMessage([{ id: 'root', component: 'Column', children: ['a', 'lost'] }]),
    ]);
    assert.equal(dangling.issues[0], null, '进行中悬空引用放行');
    assert.match(dangling.final?.message ?? '', /引用了不存在的组件 a/);

    const orphan = run(options(), [
      componentsMessage([{ id: 'root', component: 'Column', children: ['a'] }]),
      componentsMessage([
        { id: 'a', component: 'Text', text: 'a' },
        { id: 'lost', component: 'Text', text: 'x' },
      ]),
    ]);
    assert.match(orphan.final?.message ?? '', /组件 lost 不可达/);

    const complete = run(options(), [
      componentsMessage([{ id: 'root', component: 'Column', children: ['a'] }]),
      componentsMessage([{ id: 'a', component: 'Text', text: 'a' }]),
    ]);
    assert.equal(complete.final, null);
  });

  it('收尾：action 流里新加的组件不可达即失败；被这次补丁改写父节点而掉出树的旧组件是合法残留', () => {
    const committed = {
      components: [
        { id: 'root', component: 'Column', children: ['old'] },
        { id: 'old', component: 'Text', text: 'old' },
      ],
      dataModel: {},
    };
    const action = (overrides: Partial<Sequence> = {}) =>
      options({ kind: 'action', initialState: committed, ...overrides });

    const replaced = run(action(), [
      componentsMessage([{ id: 'root', component: 'Text', text: 'replaced' }]),
    ]);
    assert.equal(replaced.issues[0], null);
    assert.equal(replaced.final, null);

    const stray = run(action(), [
      componentsMessage([{ id: 'stray', component: 'Text', text: 'x' }]),
    ]);
    assert.match(stray.final?.message ?? '', /组件 stray 不可达/);
  });

  it('主题：Catalog 声明 theme schema 后不合法主题被拒并带诊断；合法主题与未声明的 Catalog 都放行（对照）', () => {
    const themed = new CatalogRegistry([
      {
        ...testCatalog,
        theme: {
          type: 'object',
          properties: { primaryColor: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' } },
          required: ['primaryColor'],
          additionalProperties: false,
        },
      },
    ]);
    const createWith = (theme: unknown): A2UIMessage =>
      ({
        version: 'v0.9',
        createSurface: { surfaceId: 'surface-1', catalogId: TEST_CATALOG_ID, theme },
      }) as A2UIMessage;
    const message = (sequence: Sequence, theme: unknown) =>
      validateAgentStreamMessageDetailed(
        createWith(theme),
        0,
        sequence,
        createAgentStreamState(sequence),
      );

    const rejected = message(options({ registry: themed }), { primaryColor: 'not-a-hex' });
    assert.match(rejected?.message ?? '', /theme\.primaryColor/);
    assert.equal(rejected?.diagnostics?.[0]?.path, 'theme.primaryColor');
    assert.equal(message(options({ registry: themed }), { primaryColor: '#00BFFF' }), null);
    assert.equal(message(options(), { anything: 'goes' }), null);
  });
});
