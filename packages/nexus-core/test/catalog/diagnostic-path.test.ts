/**
 * S6.4 回归测试：Catalog 组件诊断的逻辑路径只有一种写法 `<组件类型>.<字段路径>`
 * （主题是 `theme.<字段>`）。runtime 与 server guard 靠它把诊断落到载荷内的
 * JSON Pointer——去掉类型名，剩下的就是字段位置。
 *
 * 此前「未注册 action」的诊断写成 `components.<组件 id>.action.event.name`，转换后
 * 把组件 id 当成了字段（`/components/1/b/action/event/name`），由 server 的对测抓到。
 * 这里把每一类诊断的写法都钉住：再出现第二种写法时对应断言翻掉。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import {
  CatalogRegistry,
  diagnosticPathToPointer,
  standardCatalogComponentDeclarations,
  validateThemeDiagnostics,
  type CatalogDefinition,
  type Component,
} from '../../src/index';

const CATALOG_ID = 'diag-cat';

const catalog = (): CatalogDefinition => ({
  catalogId: CATALOG_ID,
  components: {
    ...standardCatalogComponentDeclarations(),
    // 自有组件带对象字段：诊断路径要能一直落到嵌套字段上。
    TaskSummary: {
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          meta: {
            type: 'object',
            properties: { tags: { type: 'array', items: { type: 'string' } } },
          },
        },
      },
    },
  },
  actions: [{ name: 'submit', sources: ['Button'] }],
  theme: {
    type: 'object',
    properties: { primaryColor: { type: 'string' } },
    additionalProperties: false,
  },
});

const diagnosticsOf = (component: unknown) =>
  new CatalogRegistry([catalog()]).getComponentDiagnostics(CATALOG_ID, component as Component);

interface Case {
  name: string;
  component: unknown;
  /** 逻辑路径（去掉首段前）与它对应的载荷内位置（去掉首段后）。 */
  path: string;
  pointer: string | undefined;
}

const CASES: Case[] = [
  {
    name: 'Catalog 里没有的组件',
    component: { id: 'x', component: 'Nope' },
    path: 'Nope',
    pointer: undefined,
  },
  {
    name: '顶层字段类型不对',
    component: { id: 'x', component: 'Text', text: 123 },
    path: 'Text.text',
    pointer: '/text',
  },
  {
    name: '不允许的字段',
    component: { id: 'x', component: 'Button', owner: 1 },
    path: 'Button.owner',
    pointer: '/owner',
  },
  {
    name: '嵌套字段里的数组项',
    component: { id: 'x', component: 'TaskSummary', meta: { tags: ['a', 1] } },
    path: 'TaskSummary.meta.tags[1]',
    pointer: '/meta/tags/1',
  },
  {
    name: '未注册的 action 名',
    component: {
      id: 'b',
      component: 'Button',
      child: 'l',
      action: { event: { name: 'nope', context: {} } },
    },
    path: 'Button.action.event.name',
    pointer: '/action/event/name',
  },
  {
    name: 'action 不允许挂载在该组件上',
    component: {
      id: 'x',
      component: 'Text',
      text: 'go',
      action: { event: { name: 'submit', context: {} } },
    },
    path: 'Text.action',
    pointer: '/action',
  },
];

describe('S6.4 · Catalog 诊断的逻辑路径只有一种写法', () => {
  for (const testCase of CASES) {
    it(testCase.name, () => {
      const diagnostics = diagnosticsOf(testCase.component);
      assert.ok(diagnostics.length > 0, '夹具应当产生诊断');
      const first = diagnostics[0];
      assert.equal(first.path, testCase.path);
      // 首段是组件类型名；去掉它就是字段在组件里的位置，类型名本身不进位置。
      const type = (testCase.component as { component: string }).component;
      assert.equal(first.path === type || first.path.startsWith(`${type}.`), true);
      assert.equal(diagnosticPathToPointer(first.path, 1), testCase.pointer);
    });
  }

  it('没有问题的组件没有诊断；同一组件的所有诊断都是这一种写法', () => {
    assert.deepEqual(diagnosticsOf({ id: 'x', component: 'Text', text: 'ok' }), []);
    const all = diagnosticsOf({
      id: 'x',
      component: 'Button',
      owner: 1,
      action: { event: { name: 'nope', context: {} } },
    });
    assert.ok(all.length > 1);
    for (const diagnostic of all) {
      assert.match(diagnostic.path, /^Button\./);
    }
  });

  it('主题诊断以 theme 开头，去掉后是主题里的字段', () => {
    const definition = catalog();
    const diagnostics = validateThemeDiagnostics(definition, { primaryColor: 1 });
    assert.ok(diagnostics.length > 0);
    assert.equal(diagnostics[0].path, 'theme.primaryColor');
    assert.equal(diagnosticPathToPointer(diagnostics[0].path, 1), '/primaryColor');
    for (const diagnostic of diagnostics) assert.match(diagnostic.path, /^theme\./);
  });
});
