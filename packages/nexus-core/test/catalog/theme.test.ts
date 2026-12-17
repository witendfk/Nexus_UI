/**
 * S6.3 证伪测试：主题按 Catalog 声明的 theme schema 做字面值校验；
 * 结构键（children/child/tabs）被 Catalog 声明为必填时，缺失即拒绝。
 * 反例都配合法对照；去掉 theme 校验或必填检查时对应断言翻掉。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import {
  CatalogRegistry,
  getCatalogContractHashInput,
  standardCatalogComponentDeclarations,
  validateThemeDiagnostics,
  type CatalogDefinition,
} from '../../src/index';
import type { Component } from '../../src/protocol/types';

const HEX_THEME = {
  type: 'object' as const,
  properties: { primaryColor: { type: 'string' as const, pattern: '^#[0-9a-fA-F]{6}$' } },
  required: ['primaryColor'],
  additionalProperties: false,
};

const themeCatalog = (theme?: CatalogDefinition['theme']): CatalogDefinition => ({
  catalogId: 'theme-cat',
  components: { ...standardCatalogComponentDeclarations() },
  actions: [],
  ...(theme === undefined ? {} : { theme }),
});

describe('S6.3 · Catalog 的 theme schema', () => {
  it('合法 theme schema 可以注册；声明 dynamic、根不是对象、未知关键字都在注册时拒绝', () => {
    assert.doesNotThrow(() => new CatalogRegistry([themeCatalog(HEX_THEME)]));
    assert.throws(
      () =>
        new CatalogRegistry([
          themeCatalog({
            type: 'object',
            properties: { a: { type: 'string', dynamic: 'allowed' } },
          }),
        ]),
      /dynamic/,
    );
    assert.throws(() => new CatalogRegistry([themeCatalog({ type: 'string' } as never)]), /object/);
    assert.throws(
      () =>
        new CatalogRegistry([
          themeCatalog({
            type: 'object',
            properties: { a: { type: 'string', format: 'uri' } },
          } as never),
        ]),
      /format/,
    );
  });

  it('theme 进入发布契约的 hash 输入：加或不加 theme，摘要输入不同', () => {
    assert.notEqual(
      getCatalogContractHashInput(themeCatalog()),
      getCatalogContractHashInput(themeCatalog(HEX_THEME)),
    );
  });
});

describe('S6.3 · createSurface.theme 的字面值校验', () => {
  const catalog = themeCatalog(HEX_THEME);

  it('不合法的主题报出字段路径：pattern、必填、多余键、类型', () => {
    assert.deepEqual(validateThemeDiagnostics(catalog, { primaryColor: 'not-a-hex' }), [
      { path: 'theme.primaryColor', message: 'theme.primaryColor 不符合 schema.pattern' },
    ]);
    assert.deepEqual(validateThemeDiagnostics(catalog, {}), [
      { path: 'theme.primaryColor', message: 'theme.primaryColor 是必填字段' },
    ]);
    assert.deepEqual(validateThemeDiagnostics(catalog, { primaryColor: '#ff0000', extra: 1 }), [
      { path: 'theme.extra', message: 'theme.extra 不是允许的字段' },
    ]);
    assert.match(
      validateThemeDiagnostics(catalog, { primaryColor: 5 })[0]?.message ?? '',
      /string/,
    );
  });

  it('合法主题通过；Catalog 没声明 theme schema 或消息没带 theme 时不校验（对照）', () => {
    assert.deepEqual(validateThemeDiagnostics(catalog, { primaryColor: '#00BFFF' }), []);
    assert.deepEqual(validateThemeDiagnostics(themeCatalog(), { anything: 'goes' }), []);
    assert.deepEqual(validateThemeDiagnostics(catalog, undefined), []);
  });
});

describe('S6.3 · Catalog 把结构键声明为必填', () => {
  const canvasCatalog: CatalogDefinition = {
    catalogId: 'canvas',
    actions: [],
    components: {
      ...standardCatalogComponentDeclarations(),
      Canvas: {
        schema: {
          type: 'object',
          properties: {
            children: { type: 'array', items: { type: 'string' } },
            title: { type: 'string' },
          },
          required: ['children'],
        },
        origin: 'host-extension',
      },
    },
  };
  const registry = new CatalogRegistry([canvasCatalog]);
  const canvas = (extra: Record<string, unknown>): Component =>
    ({ id: 'c1', component: 'Canvas', ...extra }) as unknown as Component;

  it('缺 children 被拒并报出字段；空数组与非空数组都算给了（对照）', () => {
    assert.deepEqual(registry.getComponentDiagnostics('canvas', canvas({})), [
      { path: 'Canvas.children', message: 'Canvas.children 是必填字段' },
    ]);
    assert.deepEqual(registry.getComponentDiagnostics('canvas', canvas({ children: [] })), []);
    assert.deepEqual(
      registry.getComponentDiagnostics('canvas', canvas({ children: ['x'], title: 't' })),
      [],
    );
  });

  it('结构键的值仍由协议校验负责：props schema 不重复报必填，也不报形状', () => {
    // 给了 children 时 props 校验不得再把它当成缺失。
    assert.deepEqual(registry.getComponentDiagnostics('canvas', canvas({ children: ['x'] })), []);
  });
});
