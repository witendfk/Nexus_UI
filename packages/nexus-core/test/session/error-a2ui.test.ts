/**
 * S6.4 证伪测试：Session `error` 事件的 `a2uiError`（官方 A2UI `error` 消息）的
 * 解析。合法形状原样读回（JSON 往返不丢字段）；形状不对时整条事件显式拒绝，
 * 不把残缺的官方消息交给宿主转发给 Agent。每条反例配一条只差一处的合法对照。
 */
import { describe, it } from 'mocha';
import { strict as assert } from 'node:assert';
import {
  NEXUS_SESSION_DIAGNOSTIC_LIMIT,
  NEXUS_SESSION_VERSION,
  parseSessionEvent,
} from '../../src/session';

const VALID_ERROR = {
  type: 'error',
  sessionVersion: NEXUS_SESSION_VERSION,
  runId: 'run-1',
  surfaceId: 'surface-1',
  code: 'RUN_FAILED',
  commitState: 'notCommitted',
  message: 'createSurface.theme 必须是对象',
};

const A2UI_ERROR = {
  version: 'v0.9',
  error: {
    code: 'VALIDATION_FAILED',
    surfaceId: 'surface-1',
    path: '/theme',
    message: 'createSurface.theme 必须是对象',
  },
};

function parsedEvent(data: Record<string, unknown>) {
  const result = parseSessionEvent('error', data);
  assert.equal(result.ok, true, result.ok ? '' : result.error.message);
  return result.ok && result.event.type === 'error' ? result.event : null;
}

function assertRejected(data: Record<string, unknown>, fragment: string): void {
  const result = parseSessionEvent('error', data);
  assert.equal(result.ok, false, '形状不对的 a2uiError 应当让整条事件被拒绝');
  assert.equal(result.ok ? '' : result.error?.code, 'PROTOCOL_INVALID');
  assert.match(result.ok ? '' : (result.error?.message ?? ''), new RegExp(fragment));
}

describe('S6.4 · error 事件的 a2uiError', () => {
  it('合法的官方 error 消息原样读回', () => {
    const event = parsedEvent({ ...VALID_ERROR, a2uiError: A2UI_ERROR });
    assert.deepEqual(event?.a2uiError, A2UI_ERROR);
  });

  it('JSON 往返后不变：wire 上是什么，宿主拿到的就是什么', () => {
    const wire = JSON.parse(JSON.stringify({ ...VALID_ERROR, a2uiError: A2UI_ERROR }));
    assert.deepEqual(parsedEvent(wire)?.a2uiError, A2UI_ERROR);
  });

  it('不带 a2uiError 的事件照旧合法（运行、准入、传输类失败）', () => {
    const event = parsedEvent(VALID_ERROR);
    assert.equal(event?.a2uiError, undefined);
    assert.equal('a2uiError' in (event ?? {}), false, '不上 undefined 键');
  });

  it('VALIDATION_FAILED 以外的错误码可以不带 path', () => {
    const event = parsedEvent({
      ...VALID_ERROR,
      a2uiError: {
        version: 'v0.9',
        error: { code: 'INTEGRITY_ERROR', surfaceId: 'surface-1', message: 'Surface 已存在' },
      },
    });
    assert.deepEqual(event?.a2uiError?.error, {
      code: 'INTEGRITY_ERROR',
      surfaceId: 'surface-1',
      message: 'Surface 已存在',
    });
  });

  it('文本截断到诊断上限，结构与位置不动', () => {
    const long = 'x'.repeat(NEXUS_SESSION_DIAGNOSTIC_LIMIT + 30);
    const event = parsedEvent({
      ...VALID_ERROR,
      a2uiError: { ...A2UI_ERROR, error: { ...A2UI_ERROR.error, message: long } },
    });
    assert.equal(event?.a2uiError?.error.message.length, NEXUS_SESSION_DIAGNOSTIC_LIMIT);
    assert.equal(event?.a2uiError?.error.path, '/theme');
  });

  it('官方对象以外的键不读回', () => {
    const event = parsedEvent({
      ...VALID_ERROR,
      a2uiError: { ...A2UI_ERROR, extra: 1, error: { ...A2UI_ERROR.error, diagnostics: [] } },
    });
    assert.deepEqual(event?.a2uiError, A2UI_ERROR);
  });

  it('VALIDATION_FAILED 必须带 path（官方 schema 的必填项）', () => {
    const { path: _path, ...withoutPath } = A2UI_ERROR.error;
    assertRejected(
      { ...VALID_ERROR, a2uiError: { version: 'v0.9', error: withoutPath } },
      'VALIDATION_FAILED 必须带',
    );
  });

  it('path 必须是 JSON Pointer', () => {
    // VALIDATION_FAILED 带了 path 但不是 JSON Pointer：按必填项的口径拒绝。
    assertRejected(
      {
        ...VALID_ERROR,
        a2uiError: { ...A2UI_ERROR, error: { ...A2UI_ERROR.error, path: 'theme' } },
      },
      'JSON Pointer',
    );
    // 其余错误码的 path 是可选项，带了也同样必须是 JSON Pointer。
    assertRejected(
      {
        ...VALID_ERROR,
        a2uiError: {
          version: 'v0.9',
          error: { code: 'INTEGRITY_ERROR', surfaceId: 'surface-1', path: 'theme', message: 'x' },
        },
      },
      '必须是 JSON Pointer',
    );
    // 对照：只差开头的 /。
    assert.equal(
      parsedEvent({ ...VALID_ERROR, a2uiError: A2UI_ERROR })?.a2uiError?.error.path,
      '/theme',
    );
  });

  it('版本、surfaceId、message 缺一不可', () => {
    assertRejected({ ...VALID_ERROR, a2uiError: { ...A2UI_ERROR, version: 'v0.8' } }, 'v0.9');
    assertRejected({ ...VALID_ERROR, a2uiError: { version: 'v0.9' } }, 'v0.9');
    assertRejected(
      {
        ...VALID_ERROR,
        a2uiError: { ...A2UI_ERROR, error: { code: 'VALIDATION_FAILED', path: '/', message: 'x' } },
      },
      'surfaceId',
    );
    assertRejected(
      {
        ...VALID_ERROR,
        a2uiError: {
          ...A2UI_ERROR,
          error: { code: 'VALIDATION_FAILED', surfaceId: 's', path: '/' },
        },
      },
      'message',
    );
    assertRejected({ ...VALID_ERROR, a2uiError: 'nope' }, 'v0.9');
  });
});
