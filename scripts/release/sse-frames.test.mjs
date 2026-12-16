/**
 * sse-frames 的证伪测试（S5.3.5）：合法对照取自仓外夹具真实响应的帧形状，
 * 再逐项篡改成“没有终态”“error 帧”“串了别的运行”“没有消息”“身份或摘要不符”，
 * 确认判读确实报出来。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSseFrames, sessionStreamProblems } from './sse-frames.mjs';

const RUN_ID = '79149f11-641e-4743-ac1a-6a4384424d19';
const CATALOG_ID = 'https://example.com/catalogs/install-fixture/v1';
const HASH = 'sha256:4df2c84f91457d233469ceccee4f04300778b36e756604d611508fc07afd3715';

function frame(event, id, data) {
  return `event: ${event}\nid: ${id}\ndata: ${JSON.stringify(data)}\n\n`;
}

const START = {
  type: 'start',
  sessionVersion: 1,
  runId: RUN_ID,
  surfaceId: 'surface-1',
  catalogId: CATALOG_ID,
  contractVersion: 2,
  catalogHash: HASH,
};
const MESSAGE = {
  version: 'v0.9',
  updateComponents: {
    surfaceId: 'surface-1',
    components: [{ id: 'title', component: 'Text', text: '安装夹具' }],
  },
};
const COMMIT = {
  sessionVersion: 1,
  runId: RUN_ID,
  surfaceId: 'surface-1',
  catalogId: CATALOG_ID,
  contractVersion: 2,
  catalogHash: HASH,
  surfaceRevision: 1,
};
const GOOD_STREAM =
  frame('start', `${RUN_ID}:start`, START) +
  frame('message', `${RUN_ID}:0`, MESSAGE) +
  frame('done', `${RUN_ID}:done`, COMMIT);

test('start → message → done、身份与摘要一致：通过', () => {
  assert.deepEqual(sessionStreamProblems(GOOD_STREAM, RUN_ID), []);
  assert.deepEqual(
    parseSseFrames(GOOD_STREAM).map((item) => [item.event, item.id]),
    [
      ['start', `${RUN_ID}:start`],
      ['message', `${RUN_ID}:0`],
      ['done', `${RUN_ID}:done`],
    ],
  );
});

test('EOF 没有终态帧：报末帧不是 done', () => {
  const problems = sessionStreamProblems(
    GOOD_STREAM.slice(0, GOOD_STREAM.lastIndexOf('event: done')),
    RUN_ID,
  );
  assert.deepEqual(problems, ['末帧应为 done，实际 message']);
});

test('流里出现 error 帧：即使后面仍有 done 也报出', () => {
  const errorFrame = frame('error', `${RUN_ID}:error`, {
    code: 'X',
    commitState: 'notCommitted',
    message: 'boom',
  });
  const withError = GOOD_STREAM.replace('event: done', `${errorFrame}event: done`);
  assert.equal(parseSseFrames(withError).length, 4);
  assert.deepEqual(sessionStreamProblems(withError, RUN_ID), [
    '流里出现 error 帧：{"code":"X","commitState":"notCommitted","message":"boom"}',
  ]);
});

test('帧串了别的运行：id 前缀与响应头不一致', () => {
  const other = '0a0a0a0a-641e-4743-ac1a-6a4384424d19';
  const mixed = GOOD_STREAM.replace(`id: ${RUN_ID}:0`, `id: ${other}:0`);
  assert.notEqual(mixed, GOOD_STREAM);
  assert.deepEqual(sessionStreamProblems(mixed, RUN_ID), [
    `message 帧的 id 不属于本次运行：${other}:0`,
  ]);
});

test('响应头运行标识与流内身份不符：报不一致', () => {
  assert.deepEqual(sessionStreamProblems(GOOD_STREAM, '11111111-1111-4111-8111-111111111111'), [
    'start 帧的 id 不属于本次运行：79149f11-641e-4743-ac1a-6a4384424d19:start',
    'message 帧的 id 不属于本次运行：79149f11-641e-4743-ac1a-6a4384424d19:0',
    'done 帧的 id 不属于本次运行：79149f11-641e-4743-ac1a-6a4384424d19:done',
    'start/done 的 runId 与响应头不一致',
  ]);
});

test('流里没有 message 帧：报出', () => {
  const noMessage =
    frame('start', `${RUN_ID}:start`, START) + frame('done', `${RUN_ID}:done`, COMMIT);
  assert.deepEqual(sessionStreamProblems(noMessage, RUN_ID), ['流里没有 message 帧']);
});

test('done 之后还有帧（终态发了两次）：报出', () => {
  const twice = GOOD_STREAM + frame('done', `${RUN_ID}:done`, COMMIT);
  assert.deepEqual(sessionStreamProblems(twice, RUN_ID), ['流里出现多个 done 帧']);
});

test('done 提交的 surfaceId 或 catalogHash 与 start 不符：报出', () => {
  const otherSurface = frame('done', `${RUN_ID}:done`, { ...COMMIT, surfaceId: 'surface-2' });
  assert.deepEqual(
    sessionStreamProblems(
      frame('start', `${RUN_ID}:start`, START) +
        frame('message', `${RUN_ID}:0`, MESSAGE) +
        otherSurface,
      RUN_ID,
    ),
    ['done 的 surfaceId 与 start 不一致'],
  );
  const badHash = frame('done', `${RUN_ID}:done`, { ...COMMIT, catalogHash: 'sha256:short' });
  assert.deepEqual(
    sessionStreamProblems(
      frame('start', `${RUN_ID}:start`, START) + frame('message', `${RUN_ID}:0`, MESSAGE) + badHash,
      RUN_ID,
    ),
    ['done 的 catalogHash 不是 sha256 摘要：sha256:short', 'start 与 done 的 catalogHash 不一致'],
  );
});

test('响应头没有运行标识、流为空：都显式报出而不是通过', () => {
  assert.deepEqual(sessionStreamProblems('', null), [
    '响应头缺少运行标识',
    '首帧应为 start，实际 无帧',
    '末帧应为 done，实际 无帧',
    '流里没有 message 帧',
  ]);
});

test('多行 data 以换行拼接，CRLF 与空块不影响解析', () => {
  const text = `\r\n${frame('message', 'a', {}).replace('data: {}', 'data: {\ndata: }')}\r\n`;
  assert.deepEqual(parseSseFrames(text), [{ event: 'message', id: 'a', data: '{\n}' }]);
});
