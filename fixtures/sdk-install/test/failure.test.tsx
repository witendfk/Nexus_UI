/**
 * S5.4.4 失败语义：patch 或传输失败时，不把 SDK 的失败推断成业务失败——宿主替身把
 * “已经发生的业务副作用”记下来，断言 SDK 既不重放它、也不假装回滚它。
 *
 * 页面是真实渲染的宿主页面组件（jsdom），网络是到夹具服务的真实 HTTP（经记录型 transport，
 * 留下“发了什么、收到什么帧”的证据）。
 */
import './helpers/dom-setup.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NexusSurfaceCommit } from '@nexus-ui/core';
import { NOTE_ACTION } from '../src/shared/catalog.js';
import { byTestId, click, textOf, waitFor } from './helpers/dom.js';
import { generateFromPage, section, setupPage, statusOf, waitForRun } from './helpers/page.js';
import { contractOf, errorOf, recordingTransport, sendAction } from './helpers/harness.js';
import type { MountedPage } from './helpers/dom.js';
import type { RunningHost } from './helpers/harness.js';

const effectCount = (host: RunningHost): number => host.assembly.standIn.effects.length;
const callCount = (host: RunningHost): number => host.assembly.standIn.handlerCalls.length;

interface Prepared {
  surfaceId: string;
  /** 失败发生前的页面 DOM（反馈面这一段）。 */
  domBefore: string;
  /** 失败发生前的固定提交基准。 */
  baseline: NexusSurfaceCommit;
}

/** 经页面生成一个反馈面，记下提交前的 DOM 与提交基准。 */
async function prepare(page: MountedPage): Promise<Prepared> {
  const surfaceId = await generateFromPage(page, '生成反馈面', 'summary', '生成反馈面');
  const committed = page.session.getCommittedSurface(surfaceId);
  assert.ok(committed !== undefined, '生成后应有可确认的提交');
  return {
    surfaceId,
    domBefore: section(page.container, surfaceId).innerHTML,
    baseline: committed.commit,
  };
}

/** 页面保持失败前的样子：DOM、提交基准都没变。 */
function assertViewUnchanged(page: MountedPage, ready: Prepared, what: string): void {
  assert.equal(
    section(page.container, ready.surfaceId).innerHTML,
    ready.domBefore,
    `${what}：页面保持已提交视图`,
  );
  assert.deepEqual(
    page.session.getCommittedSurface(ready.surfaceId)?.commit,
    ready.baseline,
    `${what}：客户端的固定提交没变`,
  );
}

test('handler 的 patch 非法：运行失败、页面保持已提交视图；已发生的副作用既不重放也不回滚', async (context) => {
  const { host, page } = await setupPage(context);
  const ready = await prepare(page);

  // 副作用先发生，然后 handler 返回一个含未声明组件的 patch。
  host.assembly.standIn.beforePatch = (action) => [
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId: action.surfaceId,
        components: [{ id: 'submitLabel', component: 'Button' }],
      },
    },
  ];
  await click(byTestId(page.container, 'record'));
  await waitForRun(page, 'patch 非法');

  assert.match(statusOf(page), /^failed：/, '页面把 SDK 的失败如实显示为“未提交”');
  assert.match(statusOf(page), /Button/);
  assertViewUnchanged(page, ready, 'patch 被拒');
  assert.equal(
    await contractOf(host, ready.surfaceId),
    ready.baseline.surfaceRevision,
    '服务端基准不变',
  );
  assert.deepEqual(host.assembly.standIn.effects, [
    { action: NOTE_ACTION, surfaceId: ready.surfaceId },
  ]);
  assert.equal(callCount(host), 1, 'SDK 没有替宿主重试');

  // 服务端明确未提交、基准仍可信：动作出口保持打开，修好后的提交照常可用。
  assert.equal(page.session.getSurface(ready.surfaceId)?.actionOpen, true);
  host.assembly.standIn.beforePatch = () => {};
  await click(byTestId(page.container, 'record'));
  await waitFor(
    () => textOf(byTestId(page.container, 'summary-detail')).startsWith('已记录'),
    '修好后的 patch 渲染',
  );
  await waitForRun(page, '修好后提交');
  assert.equal(statusOf(page), 'committed');
  assert.equal(effectCount(host), 2, '第二次是用户的新提交，业务副作用再发生一次');
  assert.equal(callCount(host), 2);
});

test('handler 抛错：运行失败、页面保持已提交视图；错误原样到达页面，副作用只发生一次', async (context) => {
  const { host, page } = await setupPage(context);
  const ready = await prepare(page);

  host.assembly.standIn.beforePatch = () => {
    throw new Error('库存服务不可用');
  };
  await click(byTestId(page.container, 'record'));
  await waitForRun(page, 'handler 抛错');

  assert.match(statusOf(page), /^failed：库存服务不可用/, '宿主的错误信息原样到达页面');
  assertViewUnchanged(page, ready, 'handler 抛错');
  assert.equal(await contractOf(host, ready.surfaceId), ready.baseline.surfaceRevision);
  assert.deepEqual(host.assembly.standIn.effects, [
    { action: NOTE_ACTION, surfaceId: ready.surfaceId },
  ]);
  assert.equal(callCount(host), 1);
});

test('传输丢失 done：服务端已提交但客户端不采信——报告失同步、不自动重试，同一 actionId 重发被拒，副作用只有一次；宿主经 HTTP 查询接口取回固定提交后恢复', async (context) => {
  const wire = recordingTransport();
  // 恢复要经服务端的查询接口取回固定提交（S6.5）：查询准入沿用宿主的 access.read。
  const { host, page } = await setupPage(
    context,
    { access: { generate: () => true, action: () => true, read: () => true } },
    { transport: wire.transport },
  );
  const ready = await prepare(page);
  const generationRequests = wire.requests.length;

  // 故障在传输层：服务端照常提交，只是 done 帧没有写出去。
  host.faults!.dropDoneFrame = true;
  await click(byTestId(page.container, 'record'));
  await waitForRun(page, 'done 丢失');
  const lost = wire.requests[generationRequests];
  assert.ok(lost !== undefined, '页面的提交经过了记录型 transport');
  assert.deepEqual(
    lost.frames.map((frame) => frame.event),
    ['start', 'message', 'message'],
    '客户端收到了 patch 消息，但没有 done',
  );

  // SDK 的结论是“提交状态不可知”，不是“业务失败”，也不是成功。
  assert.match(statusOf(page), /^desync：/, '页面报告失同步');
  assertViewUnchanged(page, ready, 'done 丢失');
  assert.equal(page.session.getSurface(ready.surfaceId)?.phase, 'desync');
  assert.equal(page.session.getSurface(ready.surfaceId)?.actionOpen, false, '失同步后动作出口关闭');
  // 服务端确实提交了：业务副作用发生过一次。
  const committedRevision = await contractOf(host, ready.surfaceId);
  assert.equal(committedRevision, ready.baseline.surfaceRevision + 1, '服务端恰好提交了一次');
  assert.deepEqual(host.assembly.standIn.effects, [
    { action: NOTE_ACTION, surfaceId: ready.surfaceId },
  ]);
  assert.equal(callCount(host), 1);

  // SDK 不替宿主重试：再点触发器，客户端直接门控，请求没有发出。
  const sentBefore = wire.requests.length;
  await click(byTestId(page.container, 'record'));
  await waitFor(() => /desync：该 surface 未就绪或已失同步/.test(statusOf(page)), '再次提交被门控');
  assert.equal(wire.requests.length, sentBefore, '被门控的提交没有发出请求');
  assert.equal(callCount(host), 1);
  assert.equal(effectCount(host), 1);

  // 一个绕过会话的客户端拿同一个 actionId 重发（基准换成服务端最新）：ledger 拒绝，handler 不会第二次执行。
  const body = lost.body as {
    message: { action: { name: string; sourceComponentId: string } };
    nexus: { actionId: string };
  };
  const replay = await sendAction(
    host,
    { ...ready.baseline, surfaceRevision: committedRevision! },
    body.nexus.actionId,
    { name: body.message.action.name, sourceComponentId: body.message.action.sourceComponentId },
  );
  assert.equal(errorOf(replay)?.code, 'RUN_ADMISSION_REJECTED', '重发被拒');
  assert.match(errorOf(replay)?.message ?? '', /重放|重复/);
  assert.equal(callCount(host), 1, '重放没有让业务副作用再发生一次');
  assert.equal(effectCount(host), 1);
  assert.equal(await contractOf(host, ready.surfaceId), committedRevision, '重放被拒，基准不变');

  // 恢复：宿主用可信来源的完整视图与固定提交交给会话——视图由已提交视图加上这次实际
  // 收到的 patch 消息重建；提交经服务端的查询接口取回。原生 http 宿主的查询接口由 SDK 的
  // 处理器提供（S6.5），宿主不必与运行时同进程：先在运行记录里找到这次提交，再取固定提交。
  const runsResponse = await fetch(`${host.base}/api/a2ui/runs?surfaceId=${ready.surfaceId}`);
  assert.equal(runsResponse.status, 200, '宿主配置了 access.read 后才能查询运行记录');
  const records = (await runsResponse.json()) as {
    runs: { id: string; commit?: NexusSurfaceCommit }[];
  };
  const record = records.runs.find((item) => item.commit?.surfaceRevision === committedRevision);
  assert.ok(record !== undefined, '服务端留有这次提交的固定结果');
  const stateResponse = await fetch(
    `${host.base}/api/a2ui/surface-state?surfaceId=${ready.surfaceId}&runId=${record.id}`,
  );
  assert.equal(stateResponse.status, 200, '经 HTTP 取回这次运行的固定提交');
  const fixed = (await stateResponse.json()) as NexusSurfaceCommit;
  assert.deepEqual(fixed, record.commit, '查询接口给的固定提交与运行记录里的一致');
  const rebuilt = page.session.runtime.createViewRuntime();
  rebuilt.restoreSurfaceView(page.session.getCommittedSurface(ready.surfaceId)!.view);
  for (const frame of lost.frames)
    if (frame.event === 'message')
      assert.equal(rebuilt.dispatchChecked(JSON.parse(frame.data)).ok, true);
  const view = rebuilt.getSurfaceView(ready.surfaceId);
  assert.ok(view !== undefined);
  assert.equal(page.session.recover({ view, commit: fixed }).status, 'committed');
  assert.equal(
    page.session.getSurface(ready.surfaceId)?.actionOpen,
    true,
    '恢复后动作出口重新打开',
  );

  // 恢复之后是新的提交（新的 actionId）：业务副作用正常再发生一次。
  host.faults!.dropDoneFrame = false;
  await click(byTestId(page.container, 'record'));
  await waitFor(
    () => /已记录/.test(textOf(byTestId(page.container, 'summary-detail'))),
    '恢复后的提交渲染',
  );
  await waitForRun(page, '恢复后提交');
  assert.equal(statusOf(page), 'committed');
  assert.equal(callCount(host), 2);
  assert.equal(effectCount(host), 2);
});

test('运行中取消：已发生的副作用不回滚；取消不算业务失败也不算成功，失同步期间的提交被门控', async (context) => {
  const { host, page } = await setupPage(context);
  const ready = await prepare(page);

  let release = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  host.assembly.standIn.beforePatch = async () => {
    await gate;
    return undefined;
  };
  await click(byTestId(page.container, 'record'));
  await waitFor(() => /提交中/.test(statusOf(page)), '提交已发出');
  await waitFor(() => callCount(host) === 1, 'handler 已执行（副作用已发生）');
  page.session.cancel('用户离开页面');
  await waitForRun(page, '取消');
  release();
  await waitFor(
    () => host.runtime!.listRuns(ready.surfaceId).some((item) => item.state === 'canceled'),
    '运行以取消收敛',
  );

  // 请求可能已送达：SDK 不把它算成“未提交的业务失败”，也不算成功。
  assert.match(statusOf(page), /^desync：用户离开页面/, '页面报告失同步并带上取消原因');
  assertViewUnchanged(page, ready, '取消');
  assert.equal(
    await contractOf(host, ready.surfaceId),
    ready.baseline.surfaceRevision,
    '取消的运行没有提交',
  );
  assert.equal(callCount(host), 1);
  assert.equal(effectCount(host), 1, '取消不回滚已发生的副作用');
  assert.equal(page.session.getSurface(ready.surfaceId)?.actionOpen, false);

  host.assembly.standIn.beforePatch = () => {};
  await click(byTestId(page.container, 'record'));
  await waitFor(
    () => /desync：该 surface 未就绪或已失同步/.test(statusOf(page)),
    '失同步期间提交被门控',
  );
  assert.equal(callCount(host), 1, '失同步期间没有新的 handler 调用');
});
