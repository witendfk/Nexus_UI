/**
 * bundleProblems 的证伪测试（S5.3.4）：合法对照是三个前端包各自的标记都在产物里、
 * server 的标记不在；再逐项篡改成“某个包没进产物”“server 进了产物”“标记过期”
 * “标记不唯一”，确认判读确实报出来。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { bundleProblems, FRONTEND_MARKERS, SERVER_ONLY_MARKER } from './bundle-markers.mjs';

/** 已安装包的 dist：每个包只含自己的标记，server 只含 server 标记。 */
const DIST = {
  core: `const h="${FRONTEND_MARKERS.core}";`,
  client: `throw new Error("${FRONTEND_MARKERS.client}");`,
  react: `const s=document.createElement("style");s.id="${FRONTEND_MARKERS.react}";`,
  server: `const c="${SERVER_ONLY_MARKER}";`,
};
const BUNDLE = Object.values(DIST)
  .filter((_, index) => index !== 3)
  .join('\n');
const distTextOf = (dist) => (name) => dist[name];
const problemsWith = (bundleText, dist = DIST) =>
  bundleProblems({ bundleText, packageTextOf: distTextOf(dist) });

test('三个前端包的标记都在产物里、server 的标记不在：通过', () => {
  assert.deepEqual(problemsWith(BUNDLE), []);
});

test('某个前端包没进产物：报出缺哪个包', () => {
  const withoutReact = Object.values(DIST)
    .filter((_, index) => index !== 2 && index !== 3)
    .join('\n');
  assert.deepEqual(problemsWith(withoutReact), [
    `浏览器产物缺少 @nexus-ui/react 的内容（未出现 ${JSON.stringify(FRONTEND_MARKERS.react)}）`,
  ]);
});

test('server 被打进了浏览器产物：报出', () => {
  assert.deepEqual(problemsWith(`${BUNDLE}\n${DIST.server}`), [
    `浏览器产物打进了 @nexus-ui/server（出现 ${JSON.stringify(SERVER_ONLY_MARKER)}）`,
  ]);
});

test('前端标记在包的 dist 里已不存在（标记表过期）：显式报出，不因产物里也没有而通过', () => {
  const stale = { ...DIST, client: 'throw new Error("别的文案");' };
  assert.deepEqual(problemsWith(BUNDLE, stale), [
    `标记表过期：已安装的 @nexus-ui/client 产物里没有 ${JSON.stringify(FRONTEND_MARKERS.client)}`,
  ]);
});

test('server 标记过期：反向检查不能空转通过', () => {
  const stale = { ...DIST, server: 'const c="别的码";' };
  assert.deepEqual(problemsWith(BUNDLE, stale), [
    `标记表过期：已安装的 @nexus-ui/server 产物里没有 ${JSON.stringify(SERVER_ONLY_MARKER)}`,
  ]);
});

test('标记不唯一（两个前端包的 dist 都有它）：不能据此证明该包已打进页面', () => {
  const shared = { ...DIST, core: DIST.core + DIST.client, client: DIST.client };
  assert.deepEqual(problemsWith(BUNDLE, shared), [
    `标记不唯一：${JSON.stringify(FRONTEND_MARKERS.client)} 也出现在 @nexus-ui/core 的产物里，不能证明 @nexus-ui/client 已打进页面`,
  ]);
});

test('包缺失（没有 dist 文本）：按标记过期报出', () => {
  assert.deepEqual(
    bundleProblems({
      bundleText: BUNDLE,
      packageTextOf: (name) => (name === 'core' ? DIST.core : undefined),
    }),
    [
      `标记表过期：已安装的 @nexus-ui/client 产物里没有 ${JSON.stringify(FRONTEND_MARKERS.client)}`,
      `标记表过期：已安装的 @nexus-ui/react 产物里没有 ${JSON.stringify(FRONTEND_MARKERS.react)}`,
      `标记表过期：已安装的 @nexus-ui/server 产物里没有 ${JSON.stringify(SERVER_ONLY_MARKER)}`,
    ],
  );
});
