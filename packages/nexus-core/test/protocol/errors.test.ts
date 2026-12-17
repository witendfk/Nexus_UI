/**
 * S6.4 证伪测试：内核错误记录到官方 `error` 消息的映射。
 * 分类、边界码、surfaceId、path 的每条规则都配一条「只差这一处」的对照；
 * 改动映射时对应断言翻掉。规则依据是官方 `message-error-mapper.ts` 的
 * `mapErrorToRendererMessage` 与 `resolveErrorCode`。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import {
  diagnosticPathToPointer,
  toA2UIErrorMessage,
  topologyIssueCategory,
  topologyIssuePointer,
  type A2UIError,
} from '../../src/index';

const detail = (error: A2UIError, fallbackSurfaceId?: string) => {
  const message = toA2UIErrorMessage(error, fallbackSurfaceId);
  assert.deepEqual(Object.keys(message), ['version', 'error']);
  assert.equal(message.version, 'v0.9');
  return message.error;
};

describe('S6.4 · toA2UIErrorMessage：错误码', () => {
  it('分类优先：四种分类各自对应官方错误码', () => {
    const base = { message: 'x', surfaceId: 's' };
    assert.equal(
      detail({ ...base, code: 'PROTOCOL_INVALID', category: 'validation' }).code,
      'VALIDATION_FAILED',
    );
    assert.equal(
      detail({ ...base, code: 'PROTOCOL_INVALID', category: 'integrity' }).code,
      'INTEGRITY_ERROR',
    );
    assert.equal(
      detail({ ...base, code: 'PROTOCOL_INVALID', category: 'recursion' }).code,
      'RECURSION_LIMIT_EXCEEDED',
    );
    // 分类与边界码冲突时以分类为准（结构问题挂在 PROTOCOL_INVALID 上）。
    assert.equal(
      detail({ ...base, code: 'CATALOG_UNSUPPORTED', category: 'catalog' }).code,
      'CATALOG_NOT_FOUND',
    );
  });

  it('没有分类时按边界码推断：生命周期归 INTEGRITY_ERROR，Policy 沿用自身码，其余归 VALIDATION_FAILED', () => {
    const base = { message: 'x', surfaceId: 's' };
    assert.equal(detail({ ...base, code: 'LIFECYCLE_INVALID' }).code, 'INTEGRITY_ERROR');
    assert.equal(detail({ ...base, code: 'POLICY_REJECTED' }).code, 'POLICY_REJECTED');
    for (const code of [
      'PROTOCOL_INVALID',
      'CATALOG_UNSUPPORTED',
      'FEATURE_UNSUPPORTED',
    ] as const) {
      assert.equal(detail({ ...base, code }).code, 'VALIDATION_FAILED', code);
    }
    assert.equal(detail(base).code, 'VALIDATION_FAILED', '没有边界码（JSON 解析失败）');
  });

  it('合法对照：同一个 PROTOCOL_INVALID，不带分类是 VALIDATION_FAILED，带 recursion 分类才是 RECURSION_LIMIT_EXCEEDED', () => {
    const base = { message: 'x', surfaceId: 's', code: 'PROTOCOL_INVALID' as const };
    assert.equal(detail(base).code, 'VALIDATION_FAILED');
    assert.equal(detail({ ...base, category: 'recursion' }).code, 'RECURSION_LIMIT_EXCEEDED');
  });
});

describe('S6.4 · toA2UIErrorMessage：surfaceId 与 path', () => {
  it('surfaceId 取记录上的；没有时取调用方给的兜底值；都没有是空串（官方口径）', () => {
    const base = { message: 'x' };
    assert.equal(detail({ ...base, surfaceId: 'own' }, 'fallback').surfaceId, 'own');
    assert.equal(detail(base, 'fallback').surfaceId, 'fallback');
    assert.equal(detail(base).surfaceId, '');
    // 形状不合法的 surfaceId 不上 wire。
    assert.equal(detail({ ...base, surfaceId: 7 as never }, 'fallback').surfaceId, 'fallback');
  });

  it('记录带 JSON Pointer 时原样保留，键序是 code、surfaceId、path、message', () => {
    const error = detail({ message: 'x', surfaceId: 's', path: '/components/0/a~1b~0c' });
    assert.deepEqual(Object.keys(error), ['code', 'surfaceId', 'path', 'message']);
    assert.equal(error.path, '/components/0/a~1b~0c');
  });

  it('VALIDATION_FAILED 必须带 path：定位不到时是 /（官方口径）', () => {
    assert.equal(detail({ message: 'x' }).path, '/');
    assert.equal(detail({ message: 'x', code: 'CATALOG_UNSUPPORTED' }).path, '/');
    // 不是 JSON Pointer 的位置等同于没有定位。
    assert.equal(detail({ message: 'x', path: 'components/0' }).path, '/');
  });

  it('其余错误码定位不到时省略 path，不上 undefined', () => {
    const integrity = detail({ message: 'x', code: 'LIFECYCLE_INVALID' });
    assert.deepEqual(Object.keys(integrity), ['code', 'surfaceId', 'message']);
    const recursion = detail({ message: 'x', category: 'recursion' });
    assert.deepEqual(Object.keys(recursion), ['code', 'surfaceId', 'message']);
  });

  it('message 原样带出，不拼接边界码', () => {
    assert.equal(
      detail({ code: 'PROTOCOL_INVALID', message: 'createSurface.theme 必须是对象' }).message,
      'createSurface.theme 必须是对象',
    );
  });
});

describe('S6.4 · Catalog 诊断路径到 JSON Pointer', () => {
  it('去掉组件类型名或 theme 前缀，数组下标落成段', () => {
    assert.equal(diagnosticPathToPointer('TaskSummary.title', 1), '/title');
    assert.equal(diagnosticPathToPointer('TaskSummary.meta.tags[1]', 1), '/meta/tags/1');
    assert.equal(diagnosticPathToPointer('theme.primaryColor', 1), '/primaryColor');
    assert.equal(diagnosticPathToPointer('a.b', 0), '/a/b');
  });

  it('去掉后没有剩余段、或形状不符时返回 undefined（调用方退回上一级位置）', () => {
    assert.equal(diagnosticPathToPointer('UnknownWidget', 1), undefined);
    assert.equal(diagnosticPathToPointer('a..b', 1), undefined);
    assert.equal(diagnosticPathToPointer('a.[0]', 1), undefined);
  });

  it('段里的 ~ 与 / 按 RFC 6901 转义', () => {
    assert.equal(diagnosticPathToPointer('T.a~b/c', 1), '/a~0b~1c');
  });
});

describe('S6.4 · 结构问题的分类与位置', () => {
  it('成环、自引用、超深归 recursion；缺 root、悬空引用、孤儿归 integrity', () => {
    const category = (kind: Parameters<typeof topologyIssueCategory>[0]) =>
      topologyIssueCategory(kind);
    assert.equal(category('self-reference'), 'recursion');
    assert.equal(category('circular-reference'), 'recursion');
    assert.equal(category('depth-exceeded'), 'recursion');
    assert.equal(category('missing-root'), 'integrity');
    assert.equal(category('dangling-reference'), 'integrity');
    assert.equal(category('orphan-component'), 'integrity');
  });

  it('出问题的组件在本条消息里时给出 /components/<序号>，有字段再带字段', () => {
    const incoming = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    assert.equal(
      topologyIssuePointer(
        { kind: 'orphan-component', message: 'm', componentId: 'b', field: 'children' },
        incoming,
      ),
      '/components/1/children',
    );
    // 引用位置带下标或嵌套时各成一段。
    assert.equal(
      topologyIssuePointer(
        { kind: 'self-reference', message: 'm', componentId: 'b', field: 'children[0]' },
        incoming,
      ),
      '/components/1/children/0',
    );
    assert.equal(
      topologyIssuePointer(
        { kind: 'dangling-reference', message: 'm', componentId: 'b', field: 'tabs[1].child' },
        incoming,
      ),
      '/components/1/tabs/1/child',
    );
    assert.equal(
      topologyIssuePointer({ kind: 'orphan-component', message: 'm', componentId: 'c' }, incoming),
      '/components/2',
    );
    // 字段名里的 / 转义后仍是单独一段。
    assert.equal(
      topologyIssuePointer(
        { kind: 'self-reference', message: 'm', componentId: 'a', field: 'x/y' },
        incoming,
      ),
      '/components/0/x~1y',
    );
  });

  it('出问题的组件不在本条消息里（引用了更早的组件、缺 root）时返回 undefined', () => {
    assert.equal(
      topologyIssuePointer(
        { kind: 'dangling-reference', message: 'm', componentId: 'old', field: 'child' },
        [{ id: 'a' }],
      ),
      undefined,
    );
    assert.equal(
      topologyIssuePointer({ kind: 'missing-root', message: 'm', childId: 'root' }, [{ id: 'a' }]),
      undefined,
    );
  });
});
