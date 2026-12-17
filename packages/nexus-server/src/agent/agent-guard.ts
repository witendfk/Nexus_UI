import type { A2UIErrorCategory, A2UIErrorCode, A2UIMessage, Component } from '@nexus-ui/core';
import type { CatalogDefinition, CatalogRegistry } from '@nexus-ui/core';
import {
  IN_PROGRESS_TOPOLOGY,
  STRICT_TOPOLOGY,
  applyDataModelUpdate,
  diagnosticPathToPointer,
  topologyIssueCategory,
  topologyIssuePointer,
  validateComponentTopology,
  validateThemeDiagnostics,
  validateTurnTopology,
} from '@nexus-ui/core';
import type { ComponentSchemaDiagnostic } from '@nexus-ui/core';
import { resolveAgentPolicy, type AgentPolicy } from './policy/index.js';

export interface AgentSequenceOptions {
  kind: 'generate' | 'action';
  surfaceId: string;
  /** Required host-owned catalog identity; no default catalog is assumed. */
  catalogId: string;
  /** Required host-owned registry; no default registry is assumed. */
  registry: CatalogRegistry;
  /** Required catalog-declared action whitelist; no demo fallback actions. */
  supportedActions: readonly string[];
  initialState?: { components: readonly Component[]; dataModel: unknown };
  message?: string;
  policy?: AgentPolicy;
}

function getMessageInfo(message: A2UIMessage): { key: string; surfaceId: string } {
  if ('createSurface' in message) {
    return { key: 'createSurface', surfaceId: message.createSurface.surfaceId };
  }
  if ('updateComponents' in message) {
    return { key: 'updateComponents', surfaceId: message.updateComponents.surfaceId };
  }
  if ('updateDataModel' in message) {
    return { key: 'updateDataModel', surfaceId: message.updateDataModel.surfaceId };
  }
  return { key: 'deleteSurface', surfaceId: message.deleteSurface.surfaceId };
}

/**
 * 拒绝的位置信息（S6.4）：`path` 是消息载荷内的 JSON Pointer（官方 `error.path`
 * 的口径），`category` 是官方错误分类；定位不到或分类由边界码可推断时省略。
 */
interface IssueLocation {
  readonly path?: string;
  readonly category?: A2UIErrorCategory;
}

const at = (path: string | undefined, category?: A2UIErrorCategory): IssueLocation => ({
  ...(path === undefined ? {} : { path }),
  ...(category === undefined ? {} : { category }),
});

interface AgentSequenceValidationIssue extends IssueLocation {
  readonly message: string;
  readonly boundaryCode?: A2UIErrorCode;
}

function validateAgentSequenceDetailed(
  message: A2UIMessage,
  index: number,
  sequence: AgentSequenceOptions,
): AgentSequenceValidationIssue | null {
  const kind = sequence.kind;
  const surfaceId = sequence.surfaceId;
  const catalogId = sequence.catalogId;
  const registry = sequence.registry;
  const supportedActions = sequence.supportedActions;
  const resolvedPolicy = resolveAgentPolicy(sequence.policy);
  const policyContext = {
    kind,
    surfaceId,
    catalogId,
    message: sequence.message,
  };
  const info = getMessageInfo(message);
  if (info.surfaceId !== surfaceId) {
    return {
      boundaryCode: 'LIFECYCLE_INVALID',
      message: `消息 surfaceId 必须保持为 ${surfaceId}`,
      ...at('/surfaceId', 'integrity'),
    };
  }
  const catalog = registry.get(catalogId);
  if (!catalog) {
    return {
      boundaryCode: 'CATALOG_UNSUPPORTED',
      message: `Agent catalog 未注册: ${catalogId}`,
      ...at('/catalogId', 'catalog'),
    };
  }

  if ('createSurface' in message && message.createSurface.catalogId !== catalogId) {
    return {
      boundaryCode: 'LIFECYCLE_INVALID',
      message: `createSurface.catalogId 必须保持为 ${catalogId}`,
      ...at('/catalogId', 'integrity'),
    };
  }
  if ('updateComponents' in message) {
    for (const [componentIndex, component] of message.updateComponents.components.entries()) {
      const location = (field = ''): IssueLocation => at(`/components/${componentIndex}${field}`);
      if (catalog.components[component.component] === undefined) {
        return {
          boundaryCode: 'CATALOG_UNSUPPORTED',
          message: `当前 Agent 线不支持组件: ${String(component.component)}`,
          ...location(),
        };
      }
      const capabilityError = registry.getComponentDiagnostics(catalogId, component)[0];
      if (capabilityError) {
        // 诊断路径是 `<组件类型>.<字段路径>`：去掉类型名接到本条消息的第几个组件上。
        const field = diagnosticPathToPointer(capabilityError.path, 1) ?? '';
        return {
          boundaryCode: 'CATALOG_UNSUPPORTED',
          message: capabilityError.message,
          ...location(field),
        };
      }

      const componentPolicyError = resolvedPolicy.validateComponent(component, policyContext);
      if (componentPolicyError) {
        return {
          boundaryCode: 'POLICY_REJECTED',
          message: componentPolicyError,
          ...location(),
        };
      }
      const mediaPolicyError = resolvedPolicy.validateLiteralMedia(component, policyContext);
      if (mediaPolicyError) {
        return {
          boundaryCode: 'POLICY_REJECTED',
          message: mediaPolicyError,
          ...location(),
        };
      }
      const actionName = component.action?.event?.name;
      if (actionName !== undefined && !supportedActions.includes(actionName)) {
        return {
          boundaryCode: 'CATALOG_UNSUPPORTED',
          message: `当前 Agent 线不支持 action: ${actionName}`,
          ...location('/action/event/name'),
        };
      }
      // Action-mount capability becomes a declarative Catalog v2 concern (SPEC §4);
      // the catalog-specific Button/TaskButton special case is gone.
    }
  }
  if (kind === 'action') {
    if (info.key === 'createSurface' || info.key === 'deleteSurface') {
      return {
        boundaryCode: 'LIFECYCLE_INVALID',
        message: 'action 响应只能包含 updateComponents 或 updateDataModel',
      };
    }
    return null;
  }
  if (index === 0 && info.key !== 'createSurface') {
    return {
      boundaryCode: 'LIFECYCLE_INVALID',
      message: '生成流第一条消息必须是 createSurface',
    };
  }
  if (index > 0 && info.key !== 'updateComponents' && info.key !== 'updateDataModel') {
    return {
      boundaryCode: 'LIFECYCLE_INVALID',
      message: 'createSurface 之后只能包含 updateComponents 或 updateDataModel',
    };
  }
  return null;
}

/** Backward-compatible string wrapper for sequence validation. */
export function validateAgentSequence(
  message: A2UIMessage,
  index: number,
  sequence: AgentSequenceOptions,
): string | null {
  return validateAgentSequenceDetailed(message, index, sequence)?.message ?? null;
}

export interface AgentStreamState {
  componentsById: Map<string, Component>;
  /** 本次运行新增或替换的组件 id：收尾的可达性检查只查它们（S6.3）。 */
  changedIds: Set<string>;
  dataModel: unknown;
  hasRoot: boolean;
  hasBasicMedia: Record<'Image' | 'Video' | 'AudioPlayer', boolean>;
}

export interface AgentStreamValidationIssue extends IssueLocation {
  readonly message: string;
  readonly boundaryCode?: A2UIErrorCode;
  readonly diagnostics?: readonly ComponentSchemaDiagnostic[];
}

export function createAgentStreamState(sequence?: AgentSequenceOptions): AgentStreamState {
  return {
    componentsById: new Map(
      (sequence?.initialState?.components ?? []).map((c) => [c.id, structuredClone(c)]),
    ),
    dataModel: structuredClone(sequence?.initialState?.dataModel),
    hasRoot: false,
    changedIds: new Set(),
    hasBasicMedia: { Image: false, Video: false, AudioPlayer: false },
  };
}

function collectCatalogDiagnostics(
  components: Iterable<Component>,
  dataModel: unknown,
  sequence: AgentSequenceOptions,
): ComponentSchemaDiagnostic[] {
  const registry = sequence.registry;
  const catalogId = sequence.catalogId;
  const diagnostics: ComponentSchemaDiagnostic[] = [];

  for (const component of components) {
    diagnostics.push(...registry.getComponentDiagnostics(catalogId, component, dataModel));
  }
  return diagnostics;
}

function formatDiagnostics(diagnostics: readonly ComponentSchemaDiagnostic[]): string {
  return diagnostics.map((diagnostic) => diagnostic.message).join('; ');
}

/** 当前宿主 Catalog 的组件声明：结构校验据此找出声明为组件引用的字段。 */
function declarationsOf(
  sequence: AgentSequenceOptions,
): CatalogDefinition['components'] | undefined {
  return sequence.registry.get(sequence.catalogId)?.components;
}

function createIssue(
  message: string,
  diagnostics: readonly ComponentSchemaDiagnostic[] = [],
  boundaryCode?: A2UIErrorCode,
  location: IssueLocation = {},
): AgentStreamValidationIssue {
  return {
    ...(boundaryCode === undefined ? {} : { boundaryCode }),
    ...(diagnostics.length > 0 ? { diagnostics } : {}),
    ...(location.path === undefined ? {} : { path: location.path }),
    ...(location.category === undefined ? {} : { category: location.category }),
    message,
  };
}

/**
 * Validate cross-message bindings while preserving A2UI streaming semantics.
 * A text component and its URL value can arrive in different messages.
 */
export function validateAgentStreamMessageDetailed(
  message: A2UIMessage,
  index: number,
  sequence: AgentSequenceOptions,
  state: AgentStreamState,
): AgentStreamValidationIssue | null {
  const resolvedPolicy = resolveAgentPolicy(sequence.policy);
  const policyContext = {
    kind: sequence.kind,
    surfaceId: sequence.surfaceId,
    catalogId: sequence.catalogId,
    message: sequence.message,
  };
  const sequenceError = validateAgentSequenceDetailed(message, index, sequence);

  // 主题按 Catalog 声明的 theme schema 做字面值校验；Catalog 没声明就不校验（S6.3）。
  if ('createSurface' in message) {
    const definition = sequence.registry.get(sequence.catalogId);
    const themeDiagnostics =
      definition && message.createSurface.theme !== undefined
        ? validateThemeDiagnostics(definition, message.createSurface.theme)
        : [];
    if (themeDiagnostics.length > 0) {
      // 主题诊断路径是 `theme.<字段>`；载荷内的位置去掉前缀（官方：/theme/primaryColor）。
      const field = diagnosticPathToPointer(themeDiagnostics[0].path, 1);
      return {
        message: `createSurface.theme 不符合 Catalog 的 theme schema: ${formatDiagnostics(themeDiagnostics)}`,
        diagnostics: themeDiagnostics,
        ...at(field === undefined ? '/theme' : `/theme${field}`),
      };
    }
  }

  if ('updateComponents' in message) {
    const nextComponents = new Map(state.componentsById);
    const changedIds = new Set(state.changedIds);
    for (const component of message.updateComponents.components) {
      nextComponents.set(component.id, component);
      changedIds.add(component.id);
    }
    const components = [...nextComponents.values()];

    const catalogDiagnostics = collectCatalogDiagnostics(components, state.dataModel, sequence);
    if (sequenceError) {
      return createIssue(
        sequenceError.message,
        catalogDiagnostics,
        sequenceError.boundaryCode,
        sequenceError,
      );
    }
    if (catalogDiagnostics.length > 0) {
      // 位置：出问题的组件在本条消息里时给出它的序号与字段；是更早的组件则定位不到。
      let location: IssueLocation = {};
      for (const [index, component] of message.updateComponents.components.entries()) {
        const own = sequence.registry.getComponentDiagnostics(
          sequence.catalogId,
          component,
          state.dataModel,
        );
        if (own.length > 0) {
          location = at(`/components/${index}${diagnosticPathToPointer(own[0].path, 1) ?? ''}`);
          break;
        }
      }
      return {
        message: formatDiagnostics(catalogDiagnostics),
        diagnostics: catalogDiagnostics,
        ...location,
      };
    }

    // 结构校验（S6.3）：流式进行中允许子组件与 root 晚于引用它们的组件到达，
    // 引用成环与嵌套深度当场拒绝；缺 root、悬空引用与孤儿留到收尾的完整检查。
    const topologyIssue = validateComponentTopology(
      nextComponents.values(),
      IN_PROGRESS_TOPOLOGY,
      declarationsOf(sequence),
    );
    if (topologyIssue) {
      return createIssue(`组件结构非法：${topologyIssue.message}`, undefined, 'PROTOCOL_INVALID', {
        category: topologyIssueCategory(topologyIssue.kind),
        // 出问题的组件是更早消息里的组件时定位不到，path 省略。
        ...at(topologyIssuePointer(topologyIssue, message.updateComponents.components)),
      });
    }

    for (const component of components) {
      const textError = resolvedPolicy.validateDynamicMedia(
        component,
        state.dataModel,
        policyContext,
      );
      if (textError) return createIssue(textError, undefined, 'POLICY_REJECTED');
    }

    const hasRoot = state.hasRoot || components.some((component) => component.id === 'root');
    const hasBasicMedia = { ...state.hasBasicMedia };
    for (const mediaComponent of ['Image', 'Video', 'AudioPlayer'] as const) {
      hasBasicMedia[mediaComponent] ||= components.some(
        (component) => component.component === mediaComponent,
      );
    }
    const requiredBasicMedia = resolvedPolicy.getRequiredMedia(policyContext);
    const mediaLabels = {
      Image: '图片',
      Video: '视频',
      AudioPlayer: '音频',
    } as const;
    for (const mediaComponent of ['Image', 'Video', 'AudioPlayer'] as const) {
      if (requiredBasicMedia[mediaComponent] && hasRoot && !hasBasicMedia[mediaComponent]) {
        return createIssue(
          `请求${mediaLabels[mediaComponent]}内容的生成流必须包含 Basic Catalog ${mediaComponent} 组件`,
          undefined,
          'POLICY_REJECTED',
        );
      }
    }

    state.componentsById = nextComponents;
    state.changedIds = changedIds;
    state.hasRoot = hasRoot;
    state.hasBasicMedia = hasBasicMedia;
    return null;
  }

  if ('updateDataModel' in message) {
    const nextDataModel = applyDataModelUpdate(state.dataModel, message.updateDataModel);
    const catalogDiagnostics = collectCatalogDiagnostics(
      state.componentsById.values(),
      nextDataModel,
      sequence,
    );
    if (sequenceError) {
      return createIssue(
        sequenceError.message,
        catalogDiagnostics,
        sequenceError.boundaryCode,
        sequenceError,
      );
    }
    if (catalogDiagnostics.length > 0) {
      return {
        message: formatDiagnostics(catalogDiagnostics),
        diagnostics: catalogDiagnostics,
      };
    }

    for (const component of state.componentsById.values()) {
      const textError = resolvedPolicy.validateDynamicMedia(
        component,
        nextDataModel,
        policyContext,
      );
      if (textError) return createIssue(textError, undefined, 'POLICY_REJECTED');
    }
    state.dataModel = nextDataModel;
  }

  if (sequenceError) {
    return createIssue(sequenceError.message, undefined, sequenceError.boundaryCode, sequenceError);
  }
  return null;
}

/** Backward-compatible string guard; detailed callers receive diagnostics. */
export function validateAgentStreamMessage(
  message: A2UIMessage,
  index: number,
  sequence: AgentSequenceOptions,
  state: AgentStreamState,
): string | null {
  return validateAgentStreamMessageDetailed(message, index, sequence, state)?.message ?? null;
}

export function validateAgentStreamFinal(
  sequence: AgentSequenceOptions,
  state: AgentStreamState,
): string | null {
  return validateAgentStreamFinalDetailed(sequence, state)?.message ?? null;
}

export function validateAgentStreamFinalDetailed(
  sequence: AgentSequenceOptions,
  state: AgentStreamState,
): AgentStreamValidationIssue | null {
  // 收尾按完整的树检查（S6.3）：有 root、引用都存在、没有环、深度不超限，并且
  // 本次运行新增或替换的组件都从 root 可达。被这次运行改写父节点而掉出树的旧组件
  // 是合法残留（协议没有删除单个组件的消息）。生成流与 action 流同一口径——
  // action 流的结果是已提交组件加本次补丁。
  const topologyIssue = validateTurnTopology(
    state.componentsById.values(),
    state.changedIds,
    STRICT_TOPOLOGY,
    declarationsOf(sequence),
  );
  if (topologyIssue) {
    // 收尾查的是整棵树，出问题的组件不一定在某一条消息里：只给分类，不给位置。
    return {
      boundaryCode: 'PROTOCOL_INVALID',
      message: `组件结构非法：${topologyIssue.message}`,
      category: topologyIssueCategory(topologyIssue.kind),
    };
  }
  if (sequence.kind !== 'generate') return null;
  const policyContext = {
    kind: sequence.kind,
    surfaceId: sequence.surfaceId,
    catalogId: sequence.catalogId,
    message: sequence.message,
  };
  const finalError = resolveAgentPolicy(sequence.policy).validateFinal(policyContext, [
    ...state.componentsById.values(),
  ]);
  return finalError ? { boundaryCode: 'POLICY_REJECTED', message: finalError } : null;
}
