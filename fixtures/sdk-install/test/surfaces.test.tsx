/**
 * PRD §5.1 前两条（S5.4.1、S5.4.2）与 S5.4.5，在仓外项目里只经公开入口完成：
 * - 自有 Catalog 的展示组件、自定义输入、自定义 action 触发器：生成 → 输入 → handler → 同 surface patch；
 * - 自有布局同时挂载两个 surface：更新或删除其一不影响另一个，删除后另一个的动作仍可用；
 * - 两个互不相关的 Catalog 走同一套页面机制。
 *
 * 页面是真实渲染的宿主页面组件（jsdom），网络是到夹具服务的真实 HTTP；每条用例结束时
 * 核对页面控制台没有报错。
 */
import './helpers/dom-setup.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NOTE_CATALOG_ID, TRACKER_CATALOG_ID } from '../src/shared/catalog.js';
import { noteMessages } from '../src/shared/host.js';
import { byTestId, click, clickButton, textOf, toggle, type, waitFor } from './helpers/dom.js';
import { recordingTransport } from './helpers/harness.js';
import {
  generateFromPage,
  mountedSurfaceIds,
  section,
  setupPage,
  statusOf,
  waitForRun,
} from './helpers/page.js';

test('S5.4.2 自有 Catalog 全链路：生成 → 输入 → handler → 同 surface patch', async (context) => {
  const { host, page } = await setupPage(context);

  const surfaceId = await generateFromPage(page, '生成反馈面', 'summary', '生成反馈面');
  assert.equal(textOf(byTestId(page.container, 'summary-detail')), '给本次会话打分并选择是否置顶');

  // 输入：自定义整数输入与布尔输入，写回由 SDK 按宿主 Catalog 的声明校验。
  await type(byTestId(page.container, 'score'), '80');
  await toggle(byTestId(page.container, 'pinned'));
  // 写回成功才进入草稿；页面显示的也是新值。
  assert.deepEqual(page.session.runtime.getLatestInputs(surfaceId), [
    { componentId: 'scoreDial', property: 'score', value: 80 },
    { componentId: 'pinnedToggle', property: 'pinned', value: true },
  ]);
  assert.equal((byTestId(page.container, 'score') as HTMLInputElement).value, '80');
  assert.equal((byTestId(page.container, 'pinned') as HTMLInputElement).checked, true);
  // 提交：自定义 action 触发器。
  await click(byTestId(page.container, 'record'));
  await waitFor(
    () => textOf(byTestId(page.container, 'summary-detail')).startsWith('已记录'),
    'handler 的 patch 渲染到同一个 surface',
  );
  await waitForRun(page, 'action');

  // handler 收到的是服务端按输入重算的权威参数，且只被调用一次。
  assert.deepEqual(host.assembly.standIn.handlerCalls, [
    { action: 'record', surfaceId, params: { score: 80, pinned: true } },
  ]);
  assert.equal(textOf(byTestId(page.container, 'summary-detail')), '已记录：score=80，pinned=true');
  // patch 落在同一个 surface：没有新建 surface，提交基准推进到 revision 2。
  assert.deepEqual(mountedSurfaceIds(page.container), [surfaceId]);
  const committed = page.session.getCommittedSurface(surfaceId);
  assert.equal(committed?.commit.surfaceRevision, 2);
  assert.equal(committed?.commit.catalogId, NOTE_CATALOG_ID);
  // 提交成功后草稿已确认：同一次输入不会随下次提交重发。
  assert.deepEqual(page.session.runtime.getLatestInputs(surfaceId), []);
});

test('S5.4.1 两个 surface：更新或删除其一不影响另一个，删除后另一个的动作仍可用', async (context) => {
  // 记下每次发出的请求：证伪“被门控的提交没有离开浏览器”要靠它，而不是靠 handler 没被调用。
  const wire = recordingTransport();
  const { host, page } = await setupPage(context, {}, { transport: wire.transport });

  const noteId = await generateFromPage(page, '生成反馈面', 'summary', '生成反馈面');
  const trackerId = await generateFromPage(page, '生成进度面', 'banner', '生成进度面');
  assert.notEqual(noteId, trackerId);
  assert.deepEqual(
    mountedSurfaceIds(page.container),
    [noteId, trackerId],
    '自有布局里同时挂载两个 surface',
  );
  const trackerBefore = section(page.container, trackerId).innerHTML;
  const trackerCommitBefore = page.session.getCommittedSurface(trackerId)?.commit;

  // 更新其一：反馈面提交一次 action。
  await type(byTestId(section(page.container, noteId), 'score'), '70');
  await click(byTestId(section(page.container, noteId), 'record'));
  await waitFor(
    () => textOf(byTestId(section(page.container, noteId), 'summary-detail')).startsWith('已记录'),
    '反馈面更新',
  );
  await waitForRun(page, '更新反馈面');
  assert.equal(statusOf(page), 'committed');
  assert.equal(
    section(page.container, trackerId).innerHTML,
    trackerBefore,
    '另一个 surface 的 DOM 原样不变',
  );
  assert.deepEqual(
    page.session.getCommittedSurface(trackerId)?.commit,
    trackerCommitBefore,
    '另一个 surface 的提交基准原样不变',
  );

  // 删除其一：宿主发起受控删除，布局经渲染订阅的 null 通知把它摘掉。
  await click(byTestId(section(page.container, noteId), `remove-${noteId}`));
  await waitFor(
    () => mountedSurfaceIds(page.container).length === 1,
    `被删除的 surface 从布局里摘掉（当前 ${JSON.stringify(mountedSurfaceIds(page.container))}）`,
  );
  assert.deepEqual(mountedSurfaceIds(page.container), [trackerId]);
  assert.equal(
    section(page.container, trackerId).innerHTML,
    trackerBefore,
    '另一个 surface 的 DOM 仍原样不变',
  );

  // 证伪一：已删除的 surface 上再提交动作，客户端直接门控，请求根本没有发出。
  const sentBefore = wire.requests.length;
  const gated = await page.session.action({
    surfaceId: noteId,
    name: 'record',
    sourceComponentId: 'submitCard',
  });
  assert.equal(gated.status, 'desync');
  assert.equal(wire.requests.length, sentBefore, '被门控的提交没有发出请求');
  assert.equal(host.assembly.standIn.handlerCalls.length, 1, '被门控的提交没有到达 handler');

  // 证伪二：另一个 surface 的动作在删除之后仍然可用，并且落到它自己身上。
  await type(byTestId(section(page.container, trackerId), 'step'), '3');
  await click(byTestId(section(page.container, trackerId), 'advance'));
  await waitFor(
    () =>
      textOf(byTestId(section(page.container, trackerId), 'banner-detail')) === '已推进到第 3 步',
    '另一个 surface 在删除之后仍能提交',
  );
  await waitForRun(page, '删除后提交');
  assert.equal(statusOf(page), 'committed');
  assert.deepEqual(
    host.assembly.standIn.handlerCalls.map((call) => [call.action, call.surfaceId, call.params]),
    [
      ['record', noteId, { score: 70, pinned: false }],
      ['advance', trackerId, { step: 3 }],
    ],
  );
  assert.deepEqual(mountedSurfaceIds(page.container), [trackerId]);
  // 提交基准只被它自己的提交推进。revision 是 runtime 级单调序列（SPEC §4.3），不是每个
  // surface 各自计数——所以这里断言“严格变大”，不断言具体数值。
  const trackerCommitAfter = page.session.getCommittedSurface(trackerId)?.commit;
  assert.equal(trackerCommitAfter?.catalogId, TRACKER_CATALOG_ID);
  assert.ok(
    (trackerCommitAfter?.surfaceRevision ?? 0) > (trackerCommitBefore?.surfaceRevision ?? 0),
    `另一个 surface 的提交基准只被它自己的提交推进：${String(trackerCommitBefore?.surfaceRevision)} → ${String(trackerCommitAfter?.surfaceRevision)}`,
  );
  assert.notEqual(trackerCommitAfter?.runId, trackerCommitBefore?.runId);
});

test('S5.4.2 证伪：未在宿主 Catalog 注册的同名组件（SDK 标准 Button）被拒，页面与服务端都不留痕', async (context) => {
  const { host, page } = await setupPage(context, {
    createSurfaceId: () => 's-unregistered',
    // 同一棵树，只是把 action 触发器换成 SDK 的标准名字 Button——宿主 Catalog 没有声明它。
    createGenerationSource: ({ surfaceId }) =>
      [...noteMessages(surfaceId)].map((message) => {
        const record = message as {
          updateComponents?: { components?: Array<{ component?: string }> };
        };
        for (const component of record.updateComponents?.components ?? []) {
          if (component.component === 'SubmitCard') component.component = 'Button';
        }
        return message;
      }),
  });

  await clickButton(page.container, '生成反馈面');
  await waitForRun(page, '未注册组件');

  assert.match(statusOf(page), /^failed/, '客户端报告未提交');
  assert.deepEqual(mountedSurfaceIds(page.container), [], '布局里没有挂载任何 surface');
  assert.equal(page.session.surfaces().length, 0);
  assert.equal(
    await host.adapter.describeSurfaceContract('s-unregistered'),
    undefined,
    '服务端没有可确认的提交',
  );
  assert.deepEqual(host.assembly.standIn.handlerCalls, []);
});

test('S5.4.5 两个互不相关的 Catalog 走同一套页面机制：各自都能完成 生成 → 输入 → 提交', async (context) => {
  const { host, page } = await setupPage(context);
  const surfaceId = await generateFromPage(page, '生成进度面', 'banner', '生成进度面');
  assert.equal(textOf(byTestId(page.container, 'banner-detail')), '尚未推进');
  await type(byTestId(page.container, 'step'), '6');
  await click(byTestId(page.container, 'advance'));
  await waitFor(
    () => textOf(byTestId(page.container, 'banner-detail')) === '已推进到第 6 步',
    '进度面更新',
  );
  await waitForRun(page, '进度面提交');

  // 不带 path 的 updateDataModel 整体替换 dataModel（v0.9）；handler 的 patch 必须回显要保留的
  // 字段，否则标题随提交消失。
  assert.equal(
    textOf(byTestId(page.container, 'banner').querySelector('h2')),
    '进度',
    '提交后进度条的标题保留',
  );
  assert.deepEqual(host.assembly.standIn.handlerCalls, [
    { action: 'advance', surfaceId, params: { step: 6 } },
  ]);
  assert.equal(page.session.getCommittedSurface(surfaceId)?.commit.catalogId, TRACKER_CATALOG_ID);
  // 与反馈面同一套机制：提交后基准推进、草稿确认、没有新增 surface。
  assert.equal(page.session.getCommittedSurface(surfaceId)?.commit.surfaceRevision, 2);
  assert.deepEqual(page.session.runtime.getLatestInputs(surfaceId), []);
  assert.deepEqual(mountedSurfaceIds(page.container), [surfaceId]);
});
