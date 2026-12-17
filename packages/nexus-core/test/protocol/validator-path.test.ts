/**
 * S6.2 证伪测试：路径语法在准入处检查，数据模型按同一规则寻址。
 *
 * 官方校验器遍历消息里对象上的字符串 `path` 并按 RELAXED_PATH_PATTERN 拒绝非法
 * 转义；消息处理器要求 `updateDataModel.path` 以 `/` 开头。改动前这两处都放行，
 * `~2` 作为字面键写进模型。
 * 反例都配只差写法的合法对照。走 runtime 的用例同时断言拒绝后状态不变；
 * 移除准入检查时，准入用例翻掉；移除数据模型的规范下标检查时，runtime 用例翻掉。
 */
import { describe, it } from 'mocha';
import { strict as assert } from 'node:assert';
import { A2UIRuntime } from '../../src/runtime';
import { validateA2UIMessage, validateProtocolMessage } from '../../src/protocol/validator';
import type { VNode } from '../../src/protocol/types';

const message = (payload: string): unknown => JSON.parse(`{"version":"v0.9",${payload}}`);

const updateComponents = (components: string): unknown =>
  message(`"updateComponents":{"surfaceId":"s1","components":[${components}]}`);

const rejectedBy = (value: unknown): string => {
  const protocol = validateProtocolMessage(value);
  assert.equal(protocol.ok, false, '协议校验应当拒绝');
  assert.equal(protocol.ok ? '' : (protocol.error?.code ?? ''), 'PROTOCOL_INVALID');
  const both = validateA2UIMessage(value);
  assert.equal(both.ok, false);
  return both.ok ? '' : (both.error?.message ?? '');
};

const acceptedBy = (value: unknown): void => {
  assert.equal(validateProtocolMessage(value).ok, true, '协议校验应当接受');
  assert.equal(validateA2UIMessage(value).ok, true, '协议加 Profile 校验应当接受');
};

describe('S6.2 · 准入拒绝非法路径语法', () => {
  it('updateDataModel.path 的非法转义 ~2 被拒；~0、~1 与空段对照被接受', () => {
    assert.match(
      rejectedBy(
        message('"updateDataModel":{"surfaceId":"s1","path":"/user/~2invalid","value":"Alice"}'),
      ),
      /语法非法/,
    );
    for (const path of ['/user/a~1b', '/user/a~0b', '/user/']) {
      acceptedBy(
        message(`"updateDataModel":{"surfaceId":"s1","path":${JSON.stringify(path)},"value":1}`),
      );
    }
  });

  it('updateDataModel.path 必须以 / 开头；省略或空串表示整表替换', () => {
    assert.match(
      rejectedBy(message('"updateDataModel":{"surfaceId":"s1","path":"user","value":1}')),
      /语法非法/,
    );
    acceptedBy(message('"updateDataModel":{"surfaceId":"s1","value":{"a":1}}'));
    acceptedBy(message('"updateDataModel":{"surfaceId":"s1","path":"","value":{"a":1}}'));
    assert.match(
      rejectedBy(message('"updateDataModel":{"surfaceId":"s1","path":5,"value":1}')),
      /必须是字符串/,
    );
  });

  it('组件内任意嵌套位置的绑定路径：非法转义被拒', () => {
    for (const component of [
      '{"id":"t","component":"Text","text":{"path":"/invalid/escape/~2"}}',
      '{"id":"t","component":"Text","text":"ok","action":{"event":{"name":"go","context":{"why":{"path":"/ctx~"}}}}}',
      '{"id":"t","component":"Text","text":"ok","action":{"event":{"name":"go","context":{"why":{"path":"/a/~"}}}}}',
      '{"id":"t","component":"Tabs","tabs":[{"title":{"path":"/title~"},"child":"t"}]}',
    ]) {
      assert.match(rejectedBy(updateComponents(component)), /路径语法非法/);
    }
  });

  it('对照：同位置的合法写法被接受，含相对路径与带斜杠的写法', () => {
    for (const component of [
      '{"id":"t","component":"Text","text":{"path":"/invalid/~1escape~0"}}',
      '{"id":"t","component":"Text","text":{"path":"relative/name"}}',
      '{"id":"t","component":"Text","text":"ok","action":{"event":{"name":"go","context":{"why":{"path":"/ctx/"}}}}}',
    ]) {
      acceptedBy(updateComponents(component));
    }
  });

  it('数据值不是绑定：updateDataModel.value 里带 path 键的对象不参与路径语法检查', () => {
    acceptedBy(
      message('"updateDataModel":{"surfaceId":"s1","path":"/data","value":{"path":"file~name"}}'),
    );
  });
});

function runtimeWithData(dataModel: unknown, onRender: (root: VNode | null) => void): A2UIRuntime {
  const runtime = new A2UIRuntime({ onRender });
  runtime.push('{"version":"v0.9","createSurface":{"surfaceId":"d","catalogId":"basic"}}\n');
  runtime.push(
    `${JSON.stringify({
      version: 'v0.9',
      updateComponents: {
        surfaceId: 'd',
        components: [{ id: 'root', component: 'Column', children: ['t'] }],
      },
    })}\n`,
  );
  runtime.push(
    `${JSON.stringify({ version: 'v0.9', updateDataModel: { surfaceId: 'd', value: dataModel } })}\n`,
  );
  assert.deepEqual(runtime.store.getState().errors, []);
  return runtime;
}

function textOf(root: VNode | null): unknown {
  return root?.children?.[0]?.props.text;
}

describe('S6.2 · runtime 按同一规则寻址', () => {
  it('别名下标的 updateDataModel 被拒且模型不变；规范下标对照写入成功', () => {
    const runtime = runtimeWithData({ items: ['a', 'b', 'c'] }, () => undefined);
    const before = JSON.stringify(runtime.store.getState().dataModelBySurface.d);
    runtime.push(
      '{"version":"v0.9","updateDataModel":{"surfaceId":"d","path":"/items/01","value":"Z"}}\n',
    );
    assert.equal(runtime.store.getState().errors.length, 1);
    assert.equal(JSON.stringify(runtime.store.getState().dataModelBySurface.d), before);
    runtime.push(
      '{"version":"v0.9","updateDataModel":{"surfaceId":"d","path":"/items/1","value":"Z"}}\n',
    );
    assert.deepEqual(runtime.store.getState().dataModelBySurface.d, { items: ['a', 'Z', 'c'] });
  });

  it('别名下标的绑定读不到值；规范下标对照读到值', () => {
    let rendered: VNode | null = null;
    const runtime = new A2UIRuntime({ onRender: (root) => (rendered = root) });
    runtime.push('{"version":"v0.9","createSurface":{"surfaceId":"d","catalogId":"basic"}}\n');
    runtime.push(
      '{"version":"v0.9","updateComponents":{"surfaceId":"d","components":[{"id":"root","component":"Column","children":["t"]},{"id":"t","component":"Text","text":{"path":"/items/01"}}]}}\n',
    );
    runtime.push(
      '{"version":"v0.9","updateDataModel":{"surfaceId":"d","value":{"items":["a","b","c"]}}}\n',
    );
    assert.deepEqual(runtime.store.getState().errors, []);
    assert.equal(textOf(rendered), undefined);

    runtime.push(
      '{"version":"v0.9","updateComponents":{"surfaceId":"d","components":[{"id":"t","component":"Text","text":{"path":"/items/1"}}]}}\n',
    );
    assert.deepEqual(runtime.store.getState().errors, []);
    assert.equal(textOf(rendered), 'b');
  });

  it('带斜杠的写法与不带斜杠的是同一路径：写入后不带斜杠的绑定读到值', () => {
    let rendered: VNode | null = null;
    const runtime = runtimeWithData({}, (root) => (rendered = root));
    runtime.push(
      '{"version":"v0.9","updateComponents":{"surfaceId":"d","components":[{"id":"root","component":"Column","children":["t"]},{"id":"t","component":"Text","text":{"path":"/foo"}}]}}\n',
    );
    assert.equal(textOf(rendered), undefined);
    runtime.push(
      '{"version":"v0.9","updateDataModel":{"surfaceId":"d","path":"/foo/","value":"bar"}}\n',
    );
    assert.deepEqual(runtime.store.getState().errors, []);
    assert.equal(textOf(rendered), 'bar');
  });

  it('删除越界下标被接受且模型不变', () => {
    const runtime = runtimeWithData({ items: ['a', 'b', 'c'] }, () => undefined);
    runtime.push('{"version":"v0.9","updateDataModel":{"surfaceId":"d","path":"/items/10"}}\n');
    assert.deepEqual(runtime.store.getState().errors, []);
    assert.deepEqual(runtime.store.getState().dataModelBySurface.d, { items: ['a', 'b', 'c'] });
    runtime.push('{"version":"v0.9","updateDataModel":{"surfaceId":"d","path":"/items/1"}}\n');
    assert.deepEqual(runtime.store.getState().dataModelBySurface.d, {
      items: ['a', undefined, 'c'],
    });
  });
});
