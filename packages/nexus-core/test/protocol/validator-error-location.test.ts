/**
 * S6.4 证伪测试：协议与 Profile 校验失败时带上载荷内的位置（JSON Pointer）与
 * 合法的 surfaceId，报错文本一字不变。每条反例只差被测的一处，其余字段合法；
 * 合法消息在两个校验器都通过是对照。位置口径同官方 `error.path`
 * （`/theme/primaryColor`、`/components/0/text`：相对消息载荷，不带载荷名前缀）。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import {
  validateNexusProfileMessage,
  validateProtocolMessage,
  toA2UIErrorMessage,
} from '../../src/index';

const V = 'v0.9';
const createSurface = (extra: Record<string, unknown> = {}) => ({
  version: V,
  createSurface: { surfaceId: 's', catalogId: 'cat', ...extra },
});
const update = (components: unknown[], extra: Record<string, unknown> = {}) => ({
  version: V,
  updateComponents: { surfaceId: 's', components, ...extra },
});
const text = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  component: 'Text',
  text: 'hi',
  ...extra,
});
const column = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  component: 'Column',
  ...extra,
});

interface Case {
  name: string;
  message: unknown;
  path: string;
  /** 记录上应带的 surfaceId；省略表示不带。 */
  surfaceId?: string;
  message_text: string;
}

const PROTOCOL_CASES: Case[] = [
  {
    name: 'version 不对',
    message: { ...createSurface(), version: 'v0.8' },
    path: '/version',
    message_text: 'version 必须是 v0.9',
  },
  {
    name: '信封的未知字段',
    message: { version: V, createSurface: { surfaceId: 's', catalogId: 'cat' }, extra: 1 },
    path: '/extra',
    message_text: '消息信封包含未知字段',
  },
  {
    name: '信封未知字段名里的 / 转义',
    message: { version: V, createSurface: { surfaceId: 's', catalogId: 'cat' }, 'a/b~c': 1 },
    path: '/a~1b~0c',
    message_text: '消息信封包含未知字段',
  },
  {
    name: '载荷不是对象',
    message: { version: V, createSurface: 'x' },
    path: '',
    message_text: 'createSurface 必须是对象',
  },
  {
    name: 'createSurface 未知字段',
    message: createSurface({ foo: 1 }),
    path: '/foo',
    surfaceId: 's',
    message_text: 'createSurface 包含未知字段',
  },
  {
    name: 'createSurface.surfaceId',
    message: createSurface({ surfaceId: '' }),
    path: '/surfaceId',
    message_text: 'createSurface.surfaceId 必须是非空字符串',
  },
  {
    name: 'createSurface.catalogId',
    message: createSurface({ catalogId: '' }),
    path: '/catalogId',
    surfaceId: 's',
    message_text: 'createSurface.catalogId 必须是非空字符串',
  },
  {
    name: 'createSurface.theme',
    message: createSurface({ theme: 1 }),
    path: '/theme',
    surfaceId: 's',
    message_text: 'createSurface.theme 必须是对象',
  },
  {
    name: 'createSurface.sendDataModel',
    message: createSurface({ sendDataModel: 'yes' }),
    path: '/sendDataModel',
    surfaceId: 's',
    message_text: 'createSurface.sendDataModel 必须是布尔值',
  },
  {
    name: 'updateComponents 未知字段',
    message: update([text('a')], { foo: 1 }),
    path: '/foo',
    surfaceId: 's',
    message_text: 'updateComponents 包含未知字段',
  },
  {
    name: 'updateComponents.surfaceId',
    message: { version: V, updateComponents: { surfaceId: 1, components: [text('a')] } },
    path: '/surfaceId',
    message_text: 'updateComponents.surfaceId 必须是非空字符串',
  },
  {
    name: 'updateComponents.components',
    message: update([]),
    path: '/components',
    surfaceId: 's',
    message_text: 'updateComponents.components 必须是非空数组',
  },
  {
    name: '组件不是对象',
    message: update([text('a'), 5]),
    path: '/components/1',
    surfaceId: 's',
    message_text: 'components[] 项必须是对象',
  },
  {
    name: 'component.id',
    message: update([{ component: 'Text', text: 'hi' }]),
    path: '/components/0/id',
    surfaceId: 's',
    message_text: 'component.id 必须是非空字符串',
  },
  {
    name: 'component.component',
    message: update([{ id: 'a' }]),
    path: '/components/0/component',
    surfaceId: 's',
    message_text: 'component.component 必须是非空字符串',
  },
  {
    name: 'component.child',
    message: update([column('a', { child: 1 })]),
    path: '/components/0/child',
    surfaceId: 's',
    message_text: 'component.child 必须是字符串',
  },
  {
    name: 'children 里的非字符串',
    message: update([column('a', { children: ['b', 1] })]),
    path: '/components/0/children/1',
    surfaceId: 's',
    message_text: 'children[] 必须是组件 id 字符串',
  },
  {
    name: 'children 绑定形状',
    message: update([column('a', { children: { componentId: 'b' } })]),
    path: '/components/0/children',
    surfaceId: 's',
    message_text: 'children 必须是 id 数组或 { componentId, path }',
  },
  {
    name: 'tabs 不是非空数组',
    message: update([column('a', { tabs: [] })]),
    path: '/components/0/tabs',
    surfaceId: 's',
    message_text: 'component.tabs 必须是非空数组',
  },
  {
    name: 'tabs 项形状',
    message: update([column('a', { tabs: [{ title: 't', child: 'b', extra: 1 }] })]),
    path: '/components/0/tabs/0',
    surfaceId: 's',
    message_text: 'component.tabs[] 必须是只包含 title 和 child 的对象',
  },
  {
    name: 'tabs 项的 title',
    message: update([column('a', { tabs: [{ title: { foo: 1 }, child: 'b' }] })]),
    path: '/components/0/tabs/0/title',
    surfaceId: 's',
    message_text: 'component.tabs[].title 动态值必须是字面量、{ path } 或 FunctionCall',
  },
  {
    name: 'tabs 项的 child',
    message: update([column('a', { tabs: [{ title: 't', child: 1 }] })]),
    path: '/components/0/tabs/0/child',
    surfaceId: 's',
    message_text: 'component.tabs[].child 必须是字符串',
  },
  {
    name: '重复的 component.id',
    message: update([text('a'), text('a')]),
    path: '/components/1/id',
    surfaceId: 's',
    message_text: 'component.id 重复: a',
  },
  {
    name: '组件内路径语法非法',
    message: update([text('a', { text: { path: 'a~2b' } })]),
    path: '/components/0',
    surfaceId: 's',
    message_text: '组件内路径语法非法（转义只能用 ~0 与 ~1）: a~2b',
  },
  {
    name: 'updateDataModel 未知字段',
    message: { version: V, updateDataModel: { surfaceId: 's', path: '/a', value: 1, foo: 1 } },
    path: '/foo',
    surfaceId: 's',
    message_text: 'updateDataModel 包含未知字段',
  },
  {
    name: 'updateDataModel.path',
    message: { version: V, updateDataModel: { surfaceId: 's', path: 'a/b', value: 1 } },
    path: '/path',
    surfaceId: 's',
    message_text:
      'updateDataModel.path 语法非法: a/b（须为以 / 开头的 JSON Pointer，转义只能用 ~0 与 ~1）',
  },
  {
    name: 'deleteSurface 未知字段',
    message: { version: V, deleteSurface: { surfaceId: 's', foo: 1 } },
    path: '/foo',
    surfaceId: 's',
    message_text: 'deleteSurface 包含未知字段',
  },
  {
    name: 'deleteSurface.surfaceId',
    message: { version: V, deleteSurface: { surfaceId: 1 } },
    path: '/surfaceId',
    message_text: 'deleteSurface.surfaceId 必须是非空字符串',
  },
];

const PROFILE_CASES: Case[] = [
  {
    name: '不支持的 sendDataModel',
    message: createSurface({ sendDataModel: true }),
    path: '/sendDataModel',
    surfaceId: 's',
    message_text: '当前 Agent 线不支持 sendDataModel',
  },
  {
    name: 'surfaceId 是保留字',
    message: createSurface({ surfaceId: '__proto__' }),
    path: '/surfaceId',
    surfaceId: '__proto__',
    message_text: 'createSurface.surfaceId 不得为保留字 __proto__/constructor/prototype',
  },
  {
    name: '不支持的 action.functionCall 落到组件序号',
    message: update([
      text('a'),
      {
        id: 'b',
        component: 'Button',
        label: 'x',
        action: { functionCall: { call: 'f', args: {} } },
      },
    ]),
    path: '/components/1',
    surfaceId: 's',
    message_text: '当前 Agent 线不支持 action.functionCall',
  },
];

const VALID: unknown[] = [
  createSurface(),
  createSurface({ theme: { primaryColor: '#112233' }, sendDataModel: false }),
  update([text('a'), column('root', { children: ['a'], child: undefined })]),
  update([
    column('t', {
      tabs: [
        { title: 't1', child: 'a' },
        { title: { path: '/x' }, child: 'a' },
      ],
    }),
  ]),
  { version: V, updateDataModel: { surfaceId: 's', path: '/a', value: 1 } },
  { version: V, updateDataModel: { surfaceId: 's', value: { a: 1 } } },
  { version: V, deleteSurface: { surfaceId: 's' } },
];

describe('S6.4 · 协议校验失败带位置', () => {
  for (const testCase of PROTOCOL_CASES) {
    it(testCase.name, () => {
      const result = validateProtocolMessage(testCase.message);
      assert.equal(result.ok, false);
      assert.equal(result.error?.code, 'PROTOCOL_INVALID');
      assert.equal(result.error?.message, testCase.message_text, '报错文本不变');
      // 空串 path 表示载荷本身：记录上不带 path，对外映射成 `/`。
      assert.equal(result.error?.path, testCase.path === '' ? undefined : testCase.path);
      assert.equal(result.error?.surfaceId, testCase.surfaceId);
    });
  }

  it('合法消息不带位置信息（对照：位置只出现在拒绝结果上）', () => {
    // { componentId, path } 形式的 children 结构合法，但当前 Agent 线不支持：只过协议校验。
    const bound = update([column('c', { children: { componentId: 'x', path: '/p' } })]);
    assert.equal(validateProtocolMessage(bound).ok, true);
    assert.equal(
      validateNexusProfileMessage(bound)?.message,
      '当前 Agent 线只支持静态 children id 数组',
    );
    for (const message of VALID) {
      assert.equal(validateProtocolMessage(message).ok, true);
      assert.equal(validateNexusProfileMessage(message), null);
    }
  });
});

describe('S6.4 · Profile 校验失败带位置', () => {
  for (const testCase of PROFILE_CASES) {
    it(testCase.name, () => {
      const protocol = validateProtocolMessage(testCase.message);
      assert.equal(protocol.ok, true, '夹具先过协议校验，只差 Profile 这一处');
      const error = validateNexusProfileMessage(protocol.message);
      assert.equal(error?.code, 'FEATURE_UNSUPPORTED');
      assert.equal(error?.message, testCase.message_text, '报错文本不变');
      assert.equal(error?.path, testCase.path);
      assert.equal(error?.surfaceId, testCase.surfaceId);
    });
  }
});

describe('S6.4 · 校验结果直接映射成官方 error 消息', () => {
  it('字段级错误：VALIDATION_FAILED + 载荷内位置 + 合法的 surfaceId', () => {
    const result = validateProtocolMessage(createSurface({ theme: 1 }));
    assert.deepEqual(toA2UIErrorMessage(result.error!), {
      version: 'v0.9',
      error: {
        code: 'VALIDATION_FAILED',
        surfaceId: 's',
        path: '/theme',
        message: 'createSurface.theme 必须是对象',
      },
    });
  });

  it('surfaceId 不合法时没有兜底值则为空串，宿主可用自己知道的 surface 兜底', () => {
    const result = validateProtocolMessage(createSurface({ surfaceId: '' }));
    const detail = toA2UIErrorMessage(result.error!, 'known').error;
    assert.equal(detail.surfaceId, 'known');
    assert.equal(detail.path, '/surfaceId');
    assert.equal(toA2UIErrorMessage(result.error!).error.surfaceId, '');
  });
});
