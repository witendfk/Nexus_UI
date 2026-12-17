/**
 * S6.3 证伪测试：runtime 每条消息上的进行中检查与收尾检查。
 * 默认是流式进行中的口径（子组件与 root 可以晚到，环与深度当场拒绝）；
 * `validationConfig: {}` 是官方判卷器的严格口径；`checkSurfaceTopology` 是收尾。
 * 反例都配只差一处的合法对照；去掉对应检查时反例断言翻掉。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import {
  A2UIRuntime,
  CatalogRegistry,
  standardCatalogComponentDeclarations,
  type CatalogDefinition,
  type RuntimeOptions,
} from '../../src/index';

const baseCatalog = (): CatalogDefinition => ({
  catalogId: 'cat',
  components: standardCatalogComponentDeclarations(),
  actions: [],
});

const HEX_THEME = {
  type: 'object' as const,
  properties: { primaryColor: { type: 'string' as const, pattern: '^#[0-9a-fA-F]{6}$' } },
  required: ['primaryColor'],
  additionalProperties: false,
};

function runtime(
  catalog: CatalogDefinition = baseCatalog(),
  options: Omit<RuntimeOptions, 'catalogRegistry'> = {},
) {
  const rt = new A2UIRuntime({ catalogRegistry: new CatalogRegistry([catalog]), ...options });
  const created = rt.dispatchChecked({
    version: 'v0.9',
    createSurface: { surfaceId: 's', catalogId: catalog.catalogId },
  });
  assert.equal(created.ok, true, '夹具的 createSurface 应当通过');
  return rt;
}

const send = (rt: A2UIRuntime, components: unknown[]) =>
  rt.dispatchChecked({ version: 'v0.9', updateComponents: { surfaceId: 's', components } });
const componentIds = (rt: A2UIRuntime) =>
  Object.keys(rt.store.getState().componentsBySurface.s ?? {}).sort();
const lastError = (rt: A2UIRuntime) => rt.store.getState().errors.at(-1)?.message ?? '';
const column = (id: string, children?: string[]) => ({
  id,
  component: 'Column',
  ...(children === undefined ? {} : { children }),
});

/** 没有 root 的首尾相接的链 n1 → n2 → … → n(count)，最深处深度为 count - 1。 */
const looseChain = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    column(`n${index + 1}`, index === count - 1 ? undefined : [`n${index + 2}`]),
  );
/** root → n1 → … → n(count)，最深处深度为 count。 */
const rootedChain = (count: number) => [column('root', ['n1']), ...looseChain(count)];

describe('S6.3 · 默认口径：流式进行中', () => {
  it('root 先引用尚未到达的子组件被接受，子组件到达后补齐（对照）', () => {
    const rt = runtime();
    assert.equal(send(rt, [column('root', ['late'])]).ok, true);
    assert.equal(send(rt, [column('late')]).ok, true);
    assert.deepEqual(rt.store.getState().errors, []);
    assert.deepEqual(componentIds(rt), ['late', 'root']);
  });

  it('引用成环的消息被拒且不落到状态里；之后的合法消息照常处理', () => {
    const rt = runtime();
    assert.equal(send(rt, [column('root', ['a']), column('a', ['b'])]).ok, true);
    const closing = send(rt, [column('b', ['a'])]);
    assert.equal(closing.ok, false);
    assert.match(lastError(rt), /引用成环/);
    assert.deepEqual(componentIds(rt), ['a', 'root']);
    // 对照：同一个新组件不再回指，就被接受。
    assert.equal(send(rt, [column('b')]).ok, true);
    assert.deepEqual(componentIds(rt), ['a', 'b', 'root']);
  });

  it('自引用被拒；对照：引用别人被接受', () => {
    const rt = runtime();
    assert.equal(send(rt, [column('x', ['x'])]).ok, false);
    assert.match(lastError(rt), /引用了它自己/);
    assert.equal(send(rt, [column('x', ['y'])]).ok, true);
  });

  it('没有 root 时沿链量深度：52 个相接的组件被拒，51 个通过（对照）', () => {
    const tooDeep = runtime();
    assert.equal(send(tooDeep, looseChain(52)).ok, false);
    assert.match(lastError(tooDeep), /嵌套深度/);
    assert.deepEqual(componentIds(tooDeep), []);
    const fine = runtime();
    assert.equal(send(fine, looseChain(51)).ok, true);
    assert.deepEqual(fine.store.getState().errors, []);
  });
});

describe('S6.3 · 严格口径：validationConfig: {}', () => {
  it('缺 root、孤儿、悬空引用在每条消息上被拒；补齐后通过（对照）', () => {
    const rt = runtime(baseCatalog(), { validationConfig: {} });
    assert.equal(send(rt, [column('a')]).ok, false);
    assert.match(lastError(rt), /缺少 id 为 root 的根组件/);
    assert.equal(send(rt, [column('root', ['a']), column('a')]).ok, true);
    assert.equal(send(rt, [column('b')]).ok, false);
    assert.match(lastError(rt), /组件 b 不可达/);
    assert.equal(send(rt, [column('root', ['a', 'missing'])]).ok, false);
    assert.match(lastError(rt), /引用了不存在的组件 missing/);
    assert.equal(send(rt, [column('root', ['a', 'b']), column('b')]).ok, true);
  });

  it('严格口径下环同样被拒', () => {
    const rt = runtime(baseCatalog(), { validationConfig: {} });
    assert.equal(
      send(rt, [column('root', ['a']), column('a', ['b']), column('b', ['a'])]).ok,
      false,
    );
    assert.match(lastError(rt), /引用成环/);
  });

  it('非法 validationConfig 在构造时抛错', () => {
    for (const validationConfig of [{ maxDepth: 0 }, { allowMissingRoot: 1 }, 'strict']) {
      assert.throws(
        () => new A2UIRuntime({ validationConfig: validationConfig as never }),
        /validationConfig/,
      );
    }
  });
});

describe('S6.3 · 收尾检查 checkSurfaceTopology', () => {
  it('完整的树通过；之后未被引用的新组件被报为孤儿，接上后通过', () => {
    const rt = runtime();
    assert.equal(send(rt, [column('root', ['a']), column('a')]).ok, true);
    assert.equal(rt.checkSurfaceTopology('s'), null);
    assert.equal(send(rt, [column('b')]).ok, true);
    assert.equal(rt.checkSurfaceTopology('s')?.kind, 'orphan-component');
    assert.equal(rt.checkSurfaceTopology('s')?.componentId, 'b');
    assert.equal(send(rt, [column('root', ['a', 'b'])]).ok, true);
    assert.equal(rt.checkSurfaceTopology('s'), null);
  });

  it('被这一轮改写父节点而掉出树的旧组件是合法残留（对照：新加的孤儿照报）', () => {
    const rt = runtime();
    assert.equal(send(rt, [column('root', ['a', 'b']), column('a'), column('b')]).ok, true);
    assert.equal(rt.checkSurfaceTopology('s'), null);
    assert.equal(send(rt, [column('root', ['a'])]).ok, true);
    assert.deepEqual(componentIds(rt), ['a', 'b', 'root']);
    assert.equal(rt.checkSurfaceTopology('s'), null);
    assert.equal(send(rt, [column('c')]).ok, true);
    assert.equal(rt.checkSurfaceTopology('s')?.componentId, 'c');
  });

  it('整棵树的深度从 root 量：进行中放行的 51 层在收尾被拒，50 层通过（对照）', () => {
    const deep = runtime();
    assert.equal(send(deep, rootedChain(51)).ok, true);
    assert.equal(deep.checkSurfaceTopology('s')?.kind, 'depth-exceeded');
    const fine = runtime();
    assert.equal(send(fine, rootedChain(50)).ok, true);
    assert.equal(fine.checkSurfaceTopology('s'), null);
  });

  it('没有组件或 surface 不存在时返回 null；非法配置抛错', () => {
    const rt = runtime();
    assert.equal(rt.checkSurfaceTopology('s'), null);
    assert.equal(rt.checkSurfaceTopology('nope'), null);
    assert.throws(() => rt.checkSurfaceTopology('s', { maxDepth: -1 }), /validationConfig/);
  });
});

describe('S6.3 · 主题与必填结构键经 runtime 生效', () => {
  const createWithTheme = (catalog: CatalogDefinition, theme: unknown) => {
    const rt = new A2UIRuntime({ catalogRegistry: new CatalogRegistry([catalog]) });
    const result = rt.dispatchChecked({
      version: 'v0.9',
      createSurface: { surfaceId: 't', catalogId: catalog.catalogId, theme },
    });
    return { result, rt };
  };

  it('不合法的主题被拒且 surface 不建立；合法主题被保存；Catalog 没声明 theme schema 则不校验', () => {
    const withSchema = { ...baseCatalog(), theme: HEX_THEME };
    const rejected = createWithTheme(withSchema, { primaryColor: 'not-a-hex' });
    assert.equal(rejected.result.ok, false);
    assert.match(lastError(rejected.rt), /theme\.primaryColor/);
    assert.equal(rejected.rt.store.getState().surfaces.t, undefined);

    const accepted = createWithTheme(withSchema, { primaryColor: '#00BFFF' });
    assert.equal(accepted.result.ok, true);
    assert.deepEqual(accepted.rt.store.getState().surfaces.t?.theme, { primaryColor: '#00BFFF' });

    const lax = createWithTheme(baseCatalog(), { anything: 'goes' });
    assert.equal(lax.result.ok, true);
  });

  it('自定义组件把 children 声明为必填：缺失被拒且状态不变；给了就通过（对照）', () => {
    const catalog: CatalogDefinition = {
      ...baseCatalog(),
      components: {
        ...standardCatalogComponentDeclarations(),
        Canvas: {
          schema: {
            type: 'object',
            properties: { children: { type: 'array', items: { type: 'string' } } },
            required: ['children'],
          },
          origin: 'host-extension',
        },
      },
    };
    const rt = runtime(catalog);
    assert.equal(send(rt, [column('root')]).ok, true);
    const missing = send(rt, [{ id: 'c1', component: 'Canvas' }]);
    assert.equal(missing.ok, false);
    assert.match(lastError(rt), /Canvas\.children 是必填字段/);
    assert.deepEqual(componentIds(rt), ['root']);
    assert.equal(send(rt, [{ id: 'c1', component: 'Canvas', children: [] }]).ok, true);
  });
});
