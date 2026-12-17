/**
 * S6.3 证伪测试：组件结构校验与官方 `validateTopology`、`checkTopology` 同口径
 * （a2ui `typescript/core/web_core/src/state/surface-components-model.ts` 与
 * `agents/a2ui_agent/src/utils/renderer-state.ts`）。
 * 每个问题都配一个只差一处的合法对照：对照通过而反例被拒，才说明拒绝来自这条
 * 规则。移除对应检查时，反例断言翻掉。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import type { Component } from '../../src/protocol/types';
import {
  IN_PROGRESS_TOPOLOGY,
  MAX_COMPONENT_DEPTH,
  STRICT_TOPOLOGY,
  assertTopologyConfig,
  childReferences,
  validateComponentTopology,
  validateTurnTopology,
  type TopologyConfig,
} from '../../src/catalog/topology';

const comp = (id: string, extra: Record<string, unknown> = {}): Component =>
  ({ id, component: 'Column', ...extra }) as unknown as Component;

const kindOf = (components: Component[], config: TopologyConfig = STRICT_TOPOLOGY) =>
  validateComponentTopology(components, config)?.kind ?? null;

/** root → n1 → n2 → … → n<count>：共 count + 1 个组件，最深处深度为 count。 */
const chain = (count: number): Component[] => [
  comp('root', { children: ['n1'] }),
  ...Array.from({ length: count }, (_, index) =>
    comp(`n${index + 1}`, index === count - 1 ? {} : { children: [`n${index + 2}`] }),
  ),
];

describe('S6.3 · 合法结构', () => {
  it('完整的树在两档配置下都没有问题；共享子树合法', () => {
    const tree = [
      comp('root', { children: ['a', 'b', 'c'] }),
      comp('a', { children: ['c'] }),
      comp('b'),
      comp('c'),
    ];
    for (const config of [STRICT_TOPOLOGY, IN_PROGRESS_TOPOLOGY]) {
      assert.equal(kindOf(tree, config), null);
    }
  });

  it('空组件表没有问题', () => {
    assert.equal(kindOf([]), null);
  });
});

describe('S6.3 · 缺 root、悬空引用、孤儿只在严格口径下拒绝', () => {
  const noRoot = [comp('a', { children: ['b'] }), comp('b')];
  const dangling = [comp('root', { children: ['a'] }), comp('a', { child: 'missing' })];
  const orphan = [comp('root'), comp('a'), comp('b')];

  it('严格：缺 root、悬空引用、孤儿分别报出，并带上出问题的组件', () => {
    assert.equal(kindOf(noRoot), 'missing-root');
    const issue = validateComponentTopology(dangling);
    assert.equal(issue?.kind, 'dangling-reference');
    assert.equal(issue?.componentId, 'a');
    assert.equal(issue?.field, 'child');
    assert.equal(issue?.childId, 'missing');
    assert.equal(kindOf(orphan), 'orphan-component');
    assert.equal(validateComponentTopology(orphan)?.componentId, 'a');
  });

  it('进行中：三者都放行——子组件与 root 可以晚到（对照）', () => {
    assert.equal(kindOf(noRoot, IN_PROGRESS_TOPOLOGY), null);
    assert.equal(kindOf(dangling, IN_PROGRESS_TOPOLOGY), null);
    assert.equal(kindOf(orphan, IN_PROGRESS_TOPOLOGY), null);
  });

  it('省略的项按严格处理；只放开一项时其余照查', () => {
    assert.equal(kindOf(noRoot, { allowMissingRoot: true }), null);
    assert.equal(kindOf(dangling, { allowMissingRoot: true }), 'dangling-reference');
    assert.equal(kindOf(orphan, { allowOrphanComponents: true }), null);
    // 孤儿放开后 root 仍然必须存在。
    assert.equal(kindOf(noRoot, { allowOrphanComponents: true }), 'missing-root');
  });

  it('rootId 可配置', () => {
    assert.equal(kindOf([comp('top', { children: ['a'] }), comp('a')]), 'missing-root');
    assert.equal(kindOf([comp('top', { children: ['a'] }), comp('a')], { rootId: 'top' }), null);
  });
});

describe('S6.3 · 自引用与环在两档配置下都拒绝', () => {
  it('自引用', () => {
    const selfRef = [comp('root', { children: ['root'] })];
    for (const config of [STRICT_TOPOLOGY, IN_PROGRESS_TOPOLOGY]) {
      assert.equal(kindOf(selfRef, config), 'self-reference');
    }
  });

  it('从 root 可达的环', () => {
    const cycle = [
      comp('root', { children: ['a'] }),
      comp('a', { children: ['b'] }),
      comp('b', { children: ['a'] }),
    ];
    for (const config of [STRICT_TOPOLOGY, IN_PROGRESS_TOPOLOGY]) {
      assert.equal(kindOf(cycle, config), 'circular-reference');
    }
  });

  it('还没有 root 时组件之间成环同样拒绝（流式进行中环不会因后续消息变合法）', () => {
    const earlyCycle = [comp('a', { children: ['b'] }), comp('b', { child: 'a' })];
    assert.equal(kindOf(earlyCycle, IN_PROGRESS_TOPOLOGY), 'circular-reference');
  });

  it('对照：把环解开就被接受', () => {
    const opened = [comp('root', { children: ['a'] }), comp('a', { children: ['b'] }), comp('b')];
    assert.equal(kindOf(opened, IN_PROGRESS_TOPOLOGY), null);
  });
});

describe('S6.3 · 嵌套深度', () => {
  it(`默认上限 ${MAX_COMPONENT_DEPTH}：深度 50 通过，51 拒绝`, () => {
    assert.equal(MAX_COMPONENT_DEPTH, 50);
    assert.equal(kindOf(chain(50)), null);
    assert.equal(kindOf(chain(51)), 'depth-exceeded');
  });

  it('进行中没有 root 时从每个组件出发量深度（与官方同口径）', () => {
    // 去掉 root 后剩 count 个首尾相接的组件，最深处深度为 count - 1。
    const loose = (count: number) => chain(count).filter((component) => component.id !== 'root');
    assert.equal(kindOf(loose(51), IN_PROGRESS_TOPOLOGY), null);
    assert.equal(kindOf(loose(52), IN_PROGRESS_TOPOLOGY), 'depth-exceeded');
  });

  it('maxDepth 可配置', () => {
    assert.equal(kindOf(chain(3), { maxDepth: 3 }), null);
    assert.equal(kindOf(chain(4), { maxDepth: 3 }), 'depth-exceeded');
  });
});

describe('S6.3 · 哪些字段是子组件引用', () => {
  it('协议结构键 children、child、tabs[].child', () => {
    assert.deepEqual(
      childReferences(
        comp('x', { children: ['a', 'b'], child: 'c', tabs: [{ title: 't', child: 'd' }] }),
      ),
      [
        ['a', 'children[0]'],
        ['b', 'children[1]'],
        ['c', 'child'],
        ['d', 'tabs[0].child'],
      ],
    );
  });

  it('宿主 Catalog 声明为 componentRef 的字段：单个与列表；同名但未声明的字段不算引用', () => {
    const component = comp('x', { footer: 'f', items: ['i1', 'i2'], lookalike: ['no'] });
    const declaration = {
      schema: { type: 'object' as const },
      fields: { footer: { componentRef: true }, items: { componentRef: true } },
    };
    assert.deepEqual(childReferences(component, declaration), [
      ['f', 'footer'],
      ['i1', 'items[0]'],
      ['i2', 'items[1]'],
    ]);
    assert.deepEqual(childReferences(component), []);
  });

  it('未声明的同名键不参与结构校验（对照：声明后悬空即被拒）', () => {
    const components = [comp('root', { items: ['missing'] })];
    assert.equal(kindOf(components), null);
    assert.equal(
      validateComponentTopology(components, STRICT_TOPOLOGY, {
        Column: { schema: { type: 'object' }, fields: { items: { componentRef: true } } },
      })?.kind,
      'dangling-reference',
    );
  });
});

describe('S6.3 · 一轮结束时的检查只查这一轮变更的组件是否可达', () => {
  const base = [comp('root'), comp('a'), comp('b')];

  it('整棵树的 root、引用、环、深度照常检查', () => {
    assert.equal(
      validateTurnTopology([comp('root', { children: ['missing'] }), comp('a')], [])?.kind,
      'dangling-reference',
    );
    assert.equal(validateTurnTopology([comp('a'), comp('b')], [])?.kind, 'missing-root');
    assert.equal(
      validateTurnTopology([comp('root', { child: 'root' })], [])?.kind,
      'self-reference',
    );
  });

  it('这一轮新增的组件不可达 → 报孤儿；可达 → 通过（对照）', () => {
    assert.equal(validateTurnTopology(base, ['a'])?.kind, 'orphan-component');
    assert.equal(validateTurnTopology(base, ['a', 'b'])?.componentId, 'a');
    assert.equal(validateTurnTopology([comp('root', { children: ['a'] }), comp('a')], ['a']), null);
  });

  it('组件表以迭代器传入时结论相同（函数内部要遍历两遍，不能把迭代器用空）', () => {
    const asMap = new Map(base.map((component) => [component.id, component]));
    assert.equal(validateTurnTopology(asMap.values(), ['a'])?.kind, 'orphan-component');
    assert.equal(validateTurnTopology(base.values(), ['a'])?.componentId, 'a');
  });

  it('被这一轮改写父节点而掉出树的旧组件是合法残留', () => {
    // 上一轮：root → old；这一轮：root 改成不引用 old。
    const after = [comp('root'), comp('old')];
    assert.equal(validateTurnTopology(after, []), null);
    assert.equal(validateComponentTopology(after, STRICT_TOPOLOGY)?.kind, 'orphan-component');
  });

  it('变更集合里已不在表中的 id 被忽略', () => {
    assert.equal(
      validateTurnTopology([comp('root', { children: ['a'] }), comp('a')], ['gone', 'a']),
      null,
    );
  });
});

describe('S6.3 · 配置非法在入口拒绝', () => {
  it('非对象、非布尔、非正整数深度、空 rootId 都抛错；合法配置通过', () => {
    for (const bad of [
      null,
      [],
      'strict',
      { allowMissingRoot: 'yes' },
      { maxDepth: 0 },
      { maxDepth: 1.5 },
      { rootId: '' },
    ]) {
      assert.throws(() => assertTopologyConfig(bad as TopologyConfig), /validationConfig/);
    }
    assert.doesNotThrow(() => assertTopologyConfig({}));
    assert.doesNotThrow(() =>
      assertTopologyConfig({ allowMissingRoot: true, maxDepth: 3, rootId: 'top' }),
    );
  });
});
