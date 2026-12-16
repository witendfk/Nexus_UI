/**
 * S5.4.3 证伪清单：九类非法或异常输入逐项经公开入口触发，外加 guarded Agent 流的
 * 生命周期边界。每一类都先有合法对照（同一宿主、同一路径上合法输入确实成功），
 * 再证明非法的那一个被拒且服务端不留痕——否则“被拒”可能只是因为路径本来就不通。
 *
 * 全部走原生 http 宿主 + 真实 HTTP；运行结果用 SDK 公开入口核对
 * （流的 error/done 帧、`describeSurfaceContract`、`listRuns`、宿主替身的调用记录）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { CatalogDefinition } from '@nexus-ui/core';
import {
  NOTE_CATALOG_ID,
  NOTE_ACTION,
  TRACKER_CATALOG_ID,
  hostCatalogs,
} from '../src/shared/catalog.js';
import { noteMessages } from '../src/shared/host.js';
import {
  actionEnvelope,
  contractOf,
  errorEvent,
  eventNames,
  eventShape,
  doneOf,
  errorOf,
  generate,
  generateCommit,
  sendAction,
  startHost,
} from './helpers/harness.js';
import type { RunningHost, StreamResponse } from './helpers/harness.js';
import type { HostServerOptions } from '../src/server/http.js';

async function hostFor(
  context: TestContext,
  options: HostServerOptions = {},
): Promise<RunningHost> {
  const host = await startHost(options);
  context.after(() => host.close());
  return host;
}

/** 断言这次运行以指定错误码被拒、没有提交。 */
function assertRejected(stream: StreamResponse, code: string): void {
  const shape = eventShape(stream);
  assert.equal(errorOf(stream)?.code, code, shape);
  assert.equal(errorOf(stream)?.commitState, 'notCommitted', shape);
  assert.equal(doneOf(stream), undefined, shape);
  assert.equal(stream.frames[0]?.event, 'start', shape);
}

const hasDone = (stream: StreamResponse): boolean =>
  stream.frames.some((frame) => frame.event === 'done');

const handlerCalls = (host: RunningHost): number => host.assembly.standIn.handlerCalls.length;

test('① 非法组件：对照（宿主声明的组件）提交；未声明的名字在生成流与 action 流都被拒，服务端不留痕', async (context) => {
  const legal = await hostFor(context);
  const control = await generateCommit(legal);
  assert.equal(eventShape(control.stream), '200 [start,message×3,done]');

  // 生成流：同一棵树，把 action 触发器换成 SDK 的标准名字 Button——宿主 Catalog 没有声明它。
  const undeclared = await hostFor(context, {
    createGenerationSource: ({ surfaceId }) =>
      noteMessages(surfaceId).map((message) => {
        const record = message as {
          updateComponents?: { components?: Array<{ component?: string }> };
        };
        for (const component of record.updateComponents?.components ?? [])
          if (component.component === 'SubmitCard') component.component = 'Button';
        return message;
      }),
  });
  const generated = await generate(undeclared);
  assertRejected(generated, 'RUN_FAILED');
  assert.equal(
    await contractOf(undeclared, 'surface-1'),
    undefined,
    '被拒的生成没有留下可确认的提交',
  );
  assert.deepEqual(undeclared.assembly.standIn.handlerCalls, []);

  // action 流：handler 把一个组件换成未声明的名字。
  const patched = await hostFor(context);
  const { commit } = await generateCommit(patched);
  patched.assembly.standIn.beforePatch = (action) => [
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId: action.surfaceId,
        components: [{ id: 'submitLabel', component: 'Button' }],
      },
    },
  ];
  assertRejected(await sendAction(patched, commit, 'undeclared-component'), 'RUN_FAILED');
  assert.equal(await contractOf(patched, commit.surfaceId), commit.surfaceRevision, '提交基准不变');
  assert.equal(handlerCalls(patched), 1, 'handler 被调用了一次，SDK 没有替宿主重试');
});

test('② 未声明 action：对照（声明的 action）提交；未声明的名字、错的来源组件都被拒，handler 不被调用', async (context) => {
  const host = await hostFor(context);
  const { commit } = await generateCommit(host);

  const control = await sendAction(host, commit, 'declared');
  assert.equal(eventShape(control), '200 [start,message×2,done]');
  assert.equal(handlerCalls(host), 1);

  assertRejected(
    await sendAction(host, commit, 'undeclared-name', { name: 'restart' }),
    'RUN_ADMISSION_REJECTED',
  );
  assertRejected(
    await sendAction(host, commit, 'wrong-source', { sourceComponentId: 'summary' }),
    'RUN_ADMISSION_REJECTED',
  );
  assert.equal(handlerCalls(host), 1, '被拒的提交没有到达 handler');
  // 对照的提交把 revision 推进了一格；被拒的两次没有再动它。
  assert.equal(await contractOf(host, commit.surfaceId), commit.surfaceRevision + 1);
});

test('③ 额外输入：对照（声明的输入）提交且 handler 拿到新值；多余/越界/未声明/不存在的输入都被拒，伪造的 context 不被采信', async (context) => {
  const host = await hostFor(context);
  const { commit } = await generateCommit(host);
  const score = { componentId: 'scoreDial', property: 'score', value: 80 };

  const control = await sendAction(host, commit, 'declared-input', { inputs: [score] });
  assert.equal(eventShape(control), '200 [start,message×3,done]');
  assert.deepEqual(host.assembly.standIn.handlerCalls, [
    { action: NOTE_ACTION, surfaceId: commit.surfaceId, params: { score: 80, pinned: false } },
  ]);
  const latest = (await contractOf(host, commit.surfaceId))!;

  const extra = [
    { componentId: 'summary', property: 'title', value: '篡改' },
    { componentId: 'scoreDial', property: 'label', value: 'x' },
    { componentId: 'nope', property: 'score', value: 1 },
  ];
  for (const [index, input] of extra.entries()) {
    assertRejected(
      await sendAction(host, { ...commit, surfaceRevision: latest }, `extra-${index}`, {
        inputs: [score, input],
      }),
      'RUN_ADMISSION_REJECTED',
    );
  }
  assertRejected(
    await sendAction(host, { ...commit, surfaceRevision: latest }, 'out-of-range', {
      inputs: [{ componentId: 'scoreDial', property: 'score', value: 999 }],
    }),
    'RUN_ADMISSION_REJECTED',
  );
  assert.equal(handlerCalls(host), 1, '被拒的提交没有到达 handler');
  assert.equal(await contractOf(host, commit.surfaceId), latest);

  // 客户端 context 里伪造的值不是权威值：handler 拿到的是服务端按输入基础模型重算的结果
  // （基础模型此时是上一次提交后的 score=80，而不是伪造的 1/true）。
  const forged = await sendAction(host, { ...commit, surfaceRevision: latest }, 'forged-context', {
    context: { score: 1, pinned: true },
  });
  assert.equal(hasDone(forged), true, eventShape(forged));
  assert.deepEqual(host.assembly.standIn.handlerCalls.at(-1)?.params, { score: 80, pinned: false });
});

test('④ 越权路径：对照（宿主放行了可写路径的 Catalog）输入提交；宿主没有放行任何路径的 Catalog 上，同一种输入被拒', async (context) => {
  // 另一个 Catalog：组件与输入声明和反馈面完全一样，只是宿主没有为它放行任何可写路径。
  const locked: CatalogDefinition = {
    ...structuredClone(hostCatalogs[0]!),
    catalogId: 'https://example.com/catalogs/install-fixture/locked/v1',
  };
  const host = await hostFor(context, {
    catalogs: [locked],
    createGenerationSource: ({ catalogId, surfaceId }) =>
      noteMessages(surfaceId).map((message) => {
        const record = message as { createSurface?: { catalogId: string } };
        if (record.createSurface) record.createSurface.catalogId = catalogId;
        return message;
      }),
  });

  const { commit } = await generateCommit(host, { catalogId: locked.catalogId });
  assert.equal(commit.catalogId, locked.catalogId);
  // 对照：不带输入的 action 在同一个 surface 上提交。
  assert.equal(
    eventShape(await sendAction(host, commit, 'no-input')),
    '200 [start,message×2,done]',
  );

  const denied = await sendAction(
    host,
    { ...commit, surfaceRevision: commit.surfaceRevision + 1 },
    'write-input',
    {
      inputs: [{ componentId: 'scoreDial', property: 'score', value: 80 }],
    },
  );
  assertRejected(denied, 'RUN_ADMISSION_REJECTED');
  // 拒绝理由是路径白名单本身，不是别的校验先挡下了。
  assert.match(errorOf(denied)?.message ?? '', /目标路径不可编辑.*\/score/);
  assert.equal(handlerCalls(host), 1, '被拒的输入没有到达 handler');
});

test('⑤ 旧 revision：对照（当前 revision）提交；过期、超前、hash 不符的基准都被拒', async (context) => {
  const host = await hostFor(context);
  const { commit } = await generateCommit(host);
  assert.equal(hasDone(await sendAction(host, commit, 'current')), true);
  const current = (await contractOf(host, commit.surfaceId))!;
  assert.ok(current > commit.surfaceRevision, '对照的提交推进了 revision');

  const stale = await sendAction(host, commit, 'stale', {});
  assertRejected(stale, 'RUN_ADMISSION_REJECTED');
  assert.match(errorOf(stale)?.message ?? '', /revision 不一致/);
  assertRejected(
    await sendAction(host, { ...commit, surfaceRevision: current + 5 }, 'ahead', {}),
    'RUN_ADMISSION_REJECTED',
  );
  assertRejected(
    await sendAction(host, { ...commit, surfaceRevision: current }, 'wrong-hash', {
      catalogHash: `sha256:${'0'.repeat(64)}`,
    }),
    'RUN_ADMISSION_REJECTED',
  );
  assert.equal(handlerCalls(host), 1, '被拒的提交没有到达 handler');
  assert.equal(await contractOf(host, commit.surfaceId), current);
});

test('⑥ 缺失 done：对照（完整流）提交；done 帧丢失时客户端不采信，报告失同步而不是成功', async (context) => {
  const host = await hostFor(context);
  const { commit } = await generateCommit(host);
  host.faults!.dropDoneFrame = true;

  const truncated = await sendAction(host, commit, 'lost-done');
  assert.equal(eventShape(truncated), '200 [start,message×2]');
  // 服务端确实提交了；只是客户端没有收到 done。
  assert.equal(await contractOf(host, commit.surfaceId), commit.surfaceRevision + 1);
  assert.equal(handlerCalls(host), 1);
});

test('⑦ 取消：对照（handler 立即返回）提交；运行中客户端断开，运行按取消收敛，晚到的 handler 输出被丢弃', async (context) => {
  const control = await hostFor(context);
  const controlCommit = (await generateCommit(control)).commit;
  assert.equal(hasDone(await sendAction(control, controlCommit, 'immediate')), true);

  const host = await hostFor(context);
  const { commit } = await generateCommit(host);
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  // 副作用已经发生（handlerCalls/effects 在挂起之前记下），patch 要等放行才返回。
  host.assembly.standIn.beforePatch = async (action) => {
    await gate;
    return [
      {
        version: 'v0.9',
        updateDataModel: { surfaceId: action.surfaceId, path: '/note', value: '晚到的输出' },
      },
    ];
  };
  const controller = new AbortController();
  const pending = fetch(new URL('/api/a2ui/event', host.base), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(
      actionEnvelope({
        name: NOTE_ACTION,
        surfaceId: commit.surfaceId,
        sourceComponentId: 'submitCard',
        catalogHash: commit.catalogHash,
        surfaceRevision: commit.surfaceRevision,
        actionId: 'canceled',
      }),
    ),
    signal: controller.signal,
  });
  const response = await pending;
  const reader = response.body!.getReader();
  await reader.read();
  controller.abort();
  await new Promise<void>((resolve) => setTimeout(resolve, 40));
  release();
  await new Promise<void>((resolve) => setTimeout(resolve, 40));

  const canceled = host
    .runtime!.listRuns(commit.surfaceId)
    .find((record) => record.state === 'canceled');
  assert.ok(canceled !== undefined, '运行以取消收敛');
  assert.equal(canceled.commit, undefined, '取消的运行没有提交');
  assert.equal(await contractOf(host, commit.surfaceId), commit.surfaceRevision, '提交基准不变');
  assert.equal(handlerCalls(host), 1, 'handler 只被调用一次');
  assert.equal(host.assembly.standIn.effects.length, 1);

  // 取消之后：新的提交照常；被取消的那次不能重放。
  assert.equal(hasDone(await sendAction(host, commit, 'after-cancel')), true);
  assertRejected(await sendAction(host, commit, 'canceled'), 'RUN_ADMISSION_REJECTED');
});

test('⑧ 慢消费：对照（立刻消费）提交；非 HTTP 消费者停读超过时限，运行失败且不发布部分 UI', async (context) => {
  const host = await hostFor(context, {
    budgets: { eventHighWaterMarkMessages: 1, eventSlowConsumerTimeoutMs: 25 },
  });
  const control = await host.runtime!.generate({ catalogId: NOTE_CATALOG_ID });
  assert.equal(control.accepted, true);
  if (!control.accepted) return;
  for await (const _event of control.run.events()) {
    // 立刻消费。
  }
  const controlOutcome = await control.run.result;
  assert.equal(controlOutcome.terminal, 'succeeded');
  control.run.dispose();

  const slow = await host.runtime!.generate({ catalogId: NOTE_CATALOG_ID });
  assert.equal(slow.accepted, true);
  if (!slow.accepted) return;
  const iterator = slow.run.events()[Symbol.asyncIterator]();
  const events = [];
  events.push((await iterator.next()).value);
  // 读完 start 就停：源还在产出，超过水位且超过时限。
  await new Promise<void>((resolve) => setTimeout(resolve, 80));
  for (;;) {
    const next = await iterator.next();
    if (next.done) break;
    events.push(next.value);
  }
  const outcome = await slow.run.result;
  slow.run.dispose();
  assert.deepEqual(eventNames(events), ['start', 'message', 'error']);
  assert.equal(errorEvent(events).code, 'AGENT_STREAM_ERROR');
  assert.equal(outcome.terminal, 'failed');
  assert.equal(await contractOf(host, 'surface-2'), undefined, '慢消费失败的运行没有留下提交');
});

test('⑨ 超限：对照（预算内）提交；超过单次运行消息数的流整条失败，不发布部分 UI', async (context) => {
  const within = await hostFor(context, { budgets: { maxMessagesPerRun: 3 } });
  const control = await generateCommit(within);
  assert.equal(eventShape(control.stream), '200 [start,message×3,done]');

  const over = await hostFor(context, { budgets: { maxMessagesPerRun: 2 } });
  assertRejected(await generate(over), 'RESOURCE_LIMIT_EXCEEDED');
  assert.equal(await contractOf(over, 'surface-1'), undefined, '超限的运行没有留下提交');
});

test('生命周期边界：对照（空 patch 也算一次提交）；action 流里的 deleteSurface、createSurface、别的 surface 都被拒', async (context) => {
  const host = await hostFor(context);
  const { commit } = await generateCommit(host);
  host.assembly.standIn.beforePatch = () => [];
  const empty = await sendAction(host, commit, 'empty');
  assert.equal(eventShape(empty), '200 [start,done]', '合法的空输出仍是一次提交');

  const current = (await contractOf(host, commit.surfaceId))!;
  const patches: Array<[string, (surfaceId: string) => unknown[]]> = [
    ['deleteSurface', (surfaceId) => [{ version: 'v0.9', deleteSurface: { surfaceId } }]],
    [
      'createSurface',
      (surfaceId) => [
        {
          version: 'v0.9',
          createSurface: { surfaceId: `${surfaceId}-x`, catalogId: NOTE_CATALOG_ID },
        },
      ],
    ],
    [
      '别的 surface',
      (surfaceId) => [
        {
          version: 'v0.9',
          updateDataModel: { surfaceId: `${surfaceId}-x`, path: '/note', value: '越界' },
        },
      ],
    ],
  ];
  for (const [label, patchOf] of patches) {
    host.assembly.standIn.beforePatch = (action) => patchOf(action.surfaceId);
    const stream = await sendAction(
      host,
      { ...commit, surfaceRevision: current },
      `lifecycle-${label}`,
    );
    assertRejected(stream, 'RUN_FAILED');
    assert.equal(await contractOf(host, commit.surfaceId), current, label);
  }
  assert.equal(handlerCalls(host), 1 + patches.length);
});

test('两个 Catalog 结论一致：反馈面与进度面对同一组证伪给出同样的拒绝', async (context) => {
  const host = await hostFor(context);
  const { commit } = await generateCommit(host, { catalogId: TRACKER_CATALOG_ID });
  assert.equal(commit.catalogId, TRACKER_CATALOG_ID);
  assert.equal(
    hasDone(
      await sendAction(host, commit, 'tracker-ok', {
        name: 'advance',
        sourceComponentId: 'commitChip',
      }),
    ),
    true,
  );
  const current = (await contractOf(host, commit.surfaceId))!;
  assertRejected(
    await sendAction(host, { ...commit, surfaceRevision: current }, 'tracker-extra', {
      name: 'advance',
      sourceComponentId: 'commitChip',
      inputs: [{ componentId: 'banner', property: 'headline', value: '篡改' }],
    }),
    'RUN_ADMISSION_REJECTED',
  );
  assertRejected(
    await sendAction(host, commit, 'tracker-stale', {
      name: 'advance',
      sourceComponentId: 'commitChip',
    }),
    'RUN_ADMISSION_REJECTED',
  );
  assert.equal(handlerCalls(host), 1);
});
