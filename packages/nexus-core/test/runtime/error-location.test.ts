/**
 * S6.4 证伪测试：runtime 的拒绝带官方错误分类与载荷内的位置，经
 * `toA2UIErrorMessage` 得到官方 `error` 消息。覆盖生命周期、Catalog 未注册、
 * 主题、组件属性、组件结构五类；每条反例都有一条「只差这一处」的合法对照。
 * 官方 error_responses 的 v0.9 用例（主题字段类型不对 → /theme/primaryColor）在最后一条。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import {
  A2UIRuntime,
  CatalogRegistry,
  standardCatalogComponentDeclarations,
  toA2UIErrorMessage,
  topologyIssueCategory,
  topologyIssuePointer,
  type A2UIError,
  type CatalogDefinition,
  type RuntimeOptions,
} from '../../src/index';

const V = 'v0.9';
const HEX_THEME = {
  type: 'object' as const,
  properties: { primaryColor: { type: 'string' as const, pattern: '^#[0-9a-fA-F]{6}$' } },
  required: ['primaryColor'],
  additionalProperties: false,
};
const catalog = (theme?: CatalogDefinition['theme']): CatalogDefinition => ({
  catalogId: 'cat',
  components: standardCatalogComponentDeclarations(),
  actions: [],
  ...(theme === undefined ? {} : { theme }),
});

const newRuntime = (
  options: Omit<RuntimeOptions, 'catalogRegistry'> = {},
  theme?: CatalogDefinition['theme'],
) => new A2UIRuntime({ catalogRegistry: new CatalogRegistry([catalog(theme)]), ...options });

const create = (rt: A2UIRuntime, surfaceId = 's', extra: Record<string, unknown> = {}) =>
  rt.dispatchChecked({ version: V, createSurface: { surfaceId, catalogId: 'cat', ...extra } });
const update = (rt: A2UIRuntime, components: unknown[], surfaceId = 's') =>
  rt.dispatchChecked({ version: V, updateComponents: { surfaceId, components } });
const column = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  component: 'Column',
  ...extra,
});
const text = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  component: 'Text',
  text: 'hi',
  ...extra,
});

/** 断言消息被拒绝，返回错误记录与映射后的官方 error 对象。 */
function rejected(send: () => { ok: boolean; error?: A2UIError }) {
  const result = send();
  assert.equal(result.ok, false, '消息应当被拒绝');
  assert.ok(result.error, '被拒绝的消息带错误记录');
  const error = result.error as A2UIError;
  return { error, official: toA2UIErrorMessage(error).error };
}

describe('S6.4 · 生命周期拒绝 → INTEGRITY_ERROR', () => {
  it('重复创建 surface：带 surfaceId、没有 path', () => {
    const rt = newRuntime();
    assert.equal(create(rt).ok, true, '合法对照：第一次创建通过');
    const { error, official } = rejected(() => create(rt));
    assert.equal(error.code, 'LIFECYCLE_INVALID');
    assert.equal(error.category, 'integrity');
    assert.deepEqual(
      { code: official.code, surfaceId: official.surfaceId },
      { code: 'INTEGRITY_ERROR', surfaceId: 's' },
    );
    assert.equal('path' in official, false);
  });

  it('更新不存在的 surface：同上', () => {
    const rt = newRuntime();
    const { error, official } = rejected(() => update(rt, [text('a')], 'nope'));
    assert.equal(error.category, 'integrity');
    assert.equal(official.code, 'INTEGRITY_ERROR');
    assert.equal(official.surfaceId, 'nope');
  });
});

describe('S6.4 · Catalog 未注册 → CATALOG_NOT_FOUND，位置在 catalogId', () => {
  it('createSurface 指向未注册的 Catalog', () => {
    const rt = newRuntime();
    const { error, official } = rejected(() =>
      rt.dispatchChecked({ version: V, createSurface: { surfaceId: 's', catalogId: 'other' } }),
    );
    assert.equal(error.code, 'CATALOG_UNSUPPORTED');
    assert.equal(error.category, 'catalog');
    assert.equal(error.path, '/catalogId');
    assert.deepEqual(
      { code: official.code, surfaceId: official.surfaceId, path: official.path },
      { code: 'CATALOG_NOT_FOUND', surfaceId: 's', path: '/catalogId' },
    );
  });
});

describe('S6.4 · 主题与组件属性不合法 → VALIDATION_FAILED，位置到字段', () => {
  it('主题字段类型不对：/theme/primaryColor（官方 error_responses 的 v0.9 用例）', () => {
    const rt = newRuntime({}, HEX_THEME);
    assert.equal(
      create(rt, 'ok', { theme: { primaryColor: '#112233' } }).ok,
      true,
      '合法对照：合法主题通过',
    );
    const { error, official } = rejected(() =>
      create(rt, 'main', { theme: { primaryColor: 12345 } }),
    );
    assert.equal(error.code, 'CATALOG_UNSUPPORTED');
    assert.equal(error.category, undefined);
    assert.match(error.message, /primaryColor/);
    assert.equal(official.code, 'VALIDATION_FAILED');
    assert.equal(official.surfaceId, 'main');
    assert.equal(official.path, '/theme/primaryColor');
    assert.match(official.message, /primaryColor/);
  });

  it('主题多了 schema 不允许的字段：位置在该字段', () => {
    const rt = newRuntime({}, HEX_THEME);
    const { error } = rejected(() =>
      create(rt, 's', { theme: { primaryColor: '#112233', extra: 1 } }),
    );
    assert.equal(error.path, '/theme/extra');
  });

  it('组件属性类型不对：/components/<序号>/<字段>，序号是它在本次消息里的位置', () => {
    const rt = newRuntime();
    assert.equal(create(rt).ok, true);
    assert.equal(update(rt, [text('a')]).ok, true, '合法对照：合法组件通过');
    const { error, official } = rejected(() => update(rt, [text('b'), text('c', { text: 123 })]));
    assert.equal(error.code, 'CATALOG_UNSUPPORTED');
    assert.equal(error.path, '/components/1/text');
    assert.equal(official.path, '/components/1/text');
    assert.equal(official.surfaceId, 's');
  });

  it('Catalog 里没有的组件类型：定位到组件，没有字段', () => {
    const rt = newRuntime();
    assert.equal(create(rt).ok, true);
    const { error } = rejected(() => update(rt, [{ id: 'x', component: 'Nope' }]));
    assert.equal(error.code, 'CATALOG_UNSUPPORTED');
    assert.equal(error.path, '/components/0');
  });

  it('updateDataModel 让已有组件的绑定失效：带 surfaceId，消息里没有可指的字段所以不带 path', () => {
    const rt = newRuntime();
    assert.equal(create(rt).ok, true);
    assert.equal(update(rt, [text('a', { text: { path: '/title' } })]).ok, true);
    const ok = rt.dispatchChecked({
      version: V,
      updateDataModel: { surfaceId: 's', path: '/title', value: 'ok' },
    });
    assert.equal(ok.ok, true, '合法对照：写入字符串通过');
    const { error, official } = rejected(() =>
      rt.dispatchChecked({
        version: V,
        updateDataModel: { surfaceId: 's', path: '/title', value: {} },
      }),
    );
    assert.equal(error.code, 'CATALOG_UNSUPPORTED');
    assert.equal('path' in error, false);
    assert.equal(official.surfaceId, 's');
    assert.equal(official.path, '/', 'VALIDATION_FAILED 定位不到时是 /');
  });
});

describe('S6.4 · 组件结构问题：成环归 RECURSION_LIMIT_EXCEEDED，缺引用归 INTEGRITY_ERROR', () => {
  it('自引用：recursion，位置在引用所在字段', () => {
    const rt = newRuntime();
    assert.equal(create(rt).ok, true);
    assert.equal(update(rt, [column('root')]).ok, true, '合法对照：没有引用的 Column 通过');
    const { error, official } = rejected(() =>
      update(rt, [column('root', { children: ['root'] })]),
    );
    assert.equal(error.code, 'PROTOCOL_INVALID');
    assert.equal(error.category, 'recursion');
    assert.equal(error.path, '/components/0/children/0');
    assert.equal(official.code, 'RECURSION_LIMIT_EXCEEDED');
    assert.equal(official.path, '/components/0/children/0');
  });

  it('出问题的组件不在本条消息里时不带 path，错误码不变', () => {
    const rt = newRuntime();
    assert.equal(create(rt).ok, true);
    // x 先到并引用尚未到达的 root（进行中允许），补丁只带 root：成环的位置在更早的 x 上。
    assert.equal(
      update(rt, [column('x', { children: ['root'] })]).ok,
      true,
      '进行中：引用可以晚到',
    );
    const { error, official } = rejected(() => update(rt, [column('root', { children: ['x'] })]));
    assert.equal(error.category, 'recursion');
    assert.equal(official.code, 'RECURSION_LIMIT_EXCEEDED');
    assert.equal('path' in error, false);
    assert.equal('path' in official, false);
  });

  it('严格口径下的悬空引用：integrity，位置在引用所在字段', () => {
    const rt = newRuntime({ validationConfig: {} });
    assert.equal(create(rt).ok, true);
    assert.equal(
      update(rt, [column('root', { children: [] })]).ok,
      true,
      '合法对照：没有悬空引用通过',
    );
    const { error, official } = rejected(() => update(rt, [column('root', { children: ['x'] })]));
    assert.equal(error.category, 'integrity');
    assert.equal(error.path, '/components/0/children/0');
    assert.equal(official.code, 'INTEGRITY_ERROR');
  });

  it('严格口径下缺 root：integrity，没有可指的组件所以不带 path', () => {
    const rt = newRuntime({ validationConfig: {} });
    assert.equal(create(rt).ok, true);
    const { error, official } = rejected(() => update(rt, [column('a')]));
    assert.equal(error.category, 'integrity');
    assert.equal('path' in error, false);
    assert.equal(official.code, 'INTEGRITY_ERROR');
    assert.equal('path' in official, false);
  });

  it('收尾检查的结构问题由宿主用同一组函数映射：这一轮新增的组件不可达 → INTEGRITY_ERROR', () => {
    const rt = newRuntime();
    assert.equal(create(rt).ok, true);
    assert.equal(
      update(rt, [column('root', { children: [] }), column('lost')]).ok,
      true,
      '进行中不查可达性',
    );
    const issue = rt.checkSurfaceTopology('s');
    assert.ok(issue, '收尾检查应当报孤儿组件');
    assert.equal(issue.kind, 'orphan-component');
    const official = toA2UIErrorMessage({
      code: 'PROTOCOL_INVALID',
      message: `组件结构非法：${issue.message}`,
      surfaceId: 's',
      category: topologyIssueCategory(issue.kind),
      ...(topologyIssuePointer(issue, [column('lost')]) === undefined
        ? {}
        : { path: topologyIssuePointer(issue, [column('lost')]) }),
    }).error;
    assert.equal(official.code, 'INTEGRITY_ERROR');
    assert.equal(official.path, '/components/0');
    // 没通过时这一轮组件留着不算已检查；把它接进树之后再查通过。
    assert.equal(update(rt, [column('root', { children: ['lost'] })]).ok, true);
    assert.equal(rt.checkSurfaceTopology('s'), null);
  });
});
