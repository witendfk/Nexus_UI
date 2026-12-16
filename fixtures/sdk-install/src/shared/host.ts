import { CatalogRegistry } from '@nexus-ui/core';
import type { CatalogDefinition } from '@nexus-ui/core';
import type {
  AgentAccessHooks,
  AgentAction,
  AgentActionContext,
  AgentActionHandler,
  AgentAdapterOptions,
  AgentGenerationSource,
  AgentMessageSource,
  AgentRuntimeBudgets,
} from '@nexus-ui/server';
import {
  NOTE_ACTION,
  NOTE_CATALOG_ID,
  TRACKER_ACTION,
  TRACKER_CATALOG_ID,
  editablePathsByCatalog,
  hostCatalogs,
} from './catalog.js';

/**
 * 宿主装配：Catalog、生成源、action handler、访问准入与预算都在这里显式给出。
 * 原生 http 服务、Koa 应用与测试共用同一份装配——服务、测试都只经 SDK 公开入口。
 */

/**
 * 一次运行的消息序列：数组本身就是 SDK 的 AgentMessageSource（可同步迭代）。
 * 写成具体类型而不是 SDK 的联合类型，宿主与测试才能逐条改写它。
 */
export type HostMessages = object[];

/** 两个 Catalog 的确定性生成流：创建 surface、一棵带输入与 action 触发器的树、初始数据模型。 */
export function noteMessages(surfaceId: string): HostMessages {
  return [
    { version: 'v0.9', createSurface: { surfaceId, catalogId: NOTE_CATALOG_ID } },
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId,
        components: [
          {
            id: 'root',
            component: 'Column',
            children: ['summary', 'scoreDial', 'pinnedToggle', 'submitCard'],
          },
          {
            id: 'summary',
            component: 'FeedbackSummary',
            title: { path: '/title' },
            note: { path: '/note' },
          },
          { id: 'scoreDial', component: 'ScoreDial', score: { path: '/score' }, label: '评分' },
          {
            id: 'pinnedToggle',
            component: 'PinnedToggle',
            pinned: { path: '/pinned' },
          },
          {
            id: 'submitCard',
            component: 'SubmitCard',
            children: ['submitLabel'],
            action: {
              event: {
                name: NOTE_ACTION,
                context: { score: { path: '/score' }, pinned: { path: '/pinned' } },
              },
            },
          },
          { id: 'submitLabel', component: 'Text', text: '记录反馈' },
        ],
      },
    },
    {
      version: 'v0.9',
      updateDataModel: {
        surfaceId,
        value: {
          title: '会话反馈',
          note: '给本次会话打分并选择是否置顶',
          score: 50,
          pinned: false,
        },
      },
    },
  ];
}

export function trackerMessages(surfaceId: string): HostMessages {
  return [
    { version: 'v0.9', createSurface: { surfaceId, catalogId: TRACKER_CATALOG_ID } },
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId,
        components: [
          { id: 'root', component: 'Column', children: ['banner', 'stepper', 'commitChip'] },
          {
            id: 'banner',
            component: 'ProgressBanner',
            headline: { path: '/headline' },
            detail: { path: '/detail' },
          },
          { id: 'stepper', component: 'Stepper', step: { path: '/step' }, label: '步数' },
          {
            id: 'commitChip',
            component: 'CommitChip',
            children: ['chipLabel'],
            action: { event: { name: TRACKER_ACTION, context: { step: { path: '/step' } } } },
          },
          { id: 'chipLabel', component: 'Text', text: '推进一步' },
        ],
      },
    },
    {
      version: 'v0.9',
      updateDataModel: { surfaceId, value: { headline: '进度', detail: '尚未推进', step: 1 } },
    },
  ];
}

export const defaultGenerationSource: AgentGenerationSource = ({ surfaceId, catalogId }) =>
  catalogId === TRACKER_CATALOG_ID ? trackerMessages(surfaceId) : noteMessages(surfaceId);

/**
 * 宿主业务替身：记录 handler 收到的权威参数，以及“已经发生的业务副作用”。
 * 副作用一旦记下就代表宿主外部系统已经执行；测试据此断言 SDK 失败时既不重放也不回滚。
 */
export class HostStandIn {
  readonly handlerCalls: Array<{
    action: string;
    surfaceId: string;
    params: Record<string, unknown>;
  }> = [];
  readonly effects: Array<{ action: string; surfaceId: string }> = [];
  /**
   * 可注入：副作用之后、返回 patch 之前的环节（挂起、抛错、换成非法 patch）。
   * 返回 undefined 表示仍用默认 patch——只想挂起或观察时不必自己拼 patch。
   */
  beforePatch: (
    action: AgentAction,
    context: AgentActionContext,
  ) => AgentMessageSource | Promise<AgentMessageSource | void> | void = () => {};
}

function patchOf(action: AgentAction): HostMessages {
  if (action.name === NOTE_ACTION) {
    return [
      {
        version: 'v0.9',
        updateDataModel: {
          surfaceId: action.surfaceId,
          path: '/note',
          value: `已记录：score=${String(action.context.score)}，pinned=${String(action.context.pinned === true)}`,
        },
      },
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: action.surfaceId,
          components: [{ id: 'submitLabel', component: 'Text', text: '已提交' }],
        },
      },
    ];
  }
  if (action.name === TRACKER_ACTION) {
    // 不带 path 的 updateDataModel 整体替换 dataModel（v0.9）：要保留的字段必须回显。
    return [
      {
        version: 'v0.9',
        updateDataModel: {
          surfaceId: action.surfaceId,
          value: {
            headline: '进度',
            detail: `已推进到第 ${String(action.context.step)} 步`,
            step: action.context.step,
          },
        },
      },
    ];
  }
  throw new Error(`宿主没有名为 ${action.name} 的业务操作`);
}

function standInHandler(standIn: HostStandIn): AgentActionHandler {
  return async (action, context) => {
    standIn.handlerCalls.push({
      action: action.name,
      surfaceId: action.surfaceId,
      params: structuredClone(action.context),
    });
    // 业务副作用先发生：之后的任何 SDK 结论都不改变它已经发生的事实。
    standIn.effects.push({ action: action.name, surfaceId: action.surfaceId });
    const replaced = await standIn.beforePatch(action, context);
    return replaced ?? patchOf(action);
  };
}

export interface HostOptions {
  catalogs?: readonly CatalogDefinition[];
  access?: AgentAccessHooks;
  budgets?: AgentRuntimeBudgets;
  createSurfaceId?: () => string;
  /** 可替换：生成源。 */
  createGenerationSource?: AgentGenerationSource;
  /** 可替换：action handler（键为 `<catalogId>:<actionName>`）。 */
  actionHandlers?: Map<string, AgentActionHandler>;
  /** 可预设业务替身的“副作用之后、返回 patch 之前”环节（挂起、抛错、换成非法 patch）。 */
  beforePatch?: HostStandIn['beforePatch'];
  /** 可替换：每个 Catalog 放行哪些可写路径；缺省查 `editablePathsByCatalog`，不在表内的 Catalog 不放行任何路径。 */
  editablePathsOf?: (catalogId: string) => readonly string[];
}

export interface HostAssembly {
  registry: CatalogRegistry;
  /** 同时适用于 `new AgentAdapter(options)` 与 `createAgentRuntime(options)`：不含 runtime 自己装配的 scheduler。 */
  options: Omit<AgentAdapterOptions, 'scheduler'>;
  standIn: HostStandIn;
}

export function createHostAssembly(userOptions: HostOptions = {}): HostAssembly {
  const catalogs = [...(userOptions.catalogs ?? hostCatalogs)];
  const standIn = new HostStandIn();
  if (userOptions.beforePatch) standIn.beforePatch = userOptions.beforePatch;
  const handlers = new Map<string, AgentActionHandler>();
  for (const catalog of catalogs) {
    for (const action of catalog.actions) {
      handlers.set(`${catalog.catalogId}:${action.name}`, standInHandler(standIn));
    }
  }
  if (userOptions.actionHandlers) {
    for (const [key, handler] of userOptions.actionHandlers) handlers.set(key, handler);
  }
  let counter = 0;
  const surfaceCatalog = new Map<string, string>();
  const registry = new CatalogRegistry(catalogs);
  return {
    registry,
    standIn,
    options: {
      registry,
      actionHandlers: handlers,
      createSurfaceId: userOptions.createSurfaceId ?? (() => `surface-${(counter += 1)}`),
      createGenerationSource: userOptions.createGenerationSource ?? defaultGenerationSource,
      // 夹具显式放行；真实宿主从请求的可信身份判断。
      access: userOptions.access ?? { generate: () => true, action: () => true },
      budgets: userOptions.budgets,
      // surface → Catalog 的映射由宿主自己在生成提交时记下；未记录或不在白名单的路径一律拒绝。
      editablePaths: (surfaceId) => {
        const catalogId = surfaceCatalog.get(surfaceId) ?? '';
        return userOptions.editablePathsOf
          ? userOptions.editablePathsOf(catalogId)
          : (editablePathsByCatalog.get(catalogId) ?? []);
      },
      onGenerationCommitted: (event) => {
        surfaceCatalog.set(event.surfaceId, event.catalogId);
      },
    },
  };
}
