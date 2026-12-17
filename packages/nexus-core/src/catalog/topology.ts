/**
 * @nexus-ui/core/catalog/topology —— 组件结构校验（纯函数）。
 *
 * 规则与官方参考实现相同（a2ui `typescript/core/web_core/src/state/
 * surface-components-model.ts` 的 `validateTopology`，以及官方 Agent 的
 * `renderer-state.ts` 的 `checkTopology`），检查顺序也一致：
 * 缺 root → 悬空引用 → 自引用 → 环与深度 → 孤儿组件。
 *
 * 两档配置对应官方的两种用法：
 *   - `IN_PROGRESS_TOPOLOGY`：流式进行中。一条消息可以引用后续消息才到达的
 *     子组件，root 与可达性留到收尾检查；环与深度照常检查。
 *   - `STRICT_TOPOLOGY`：整棵树严格——有 root、引用都存在、没有孤儿。
 *
 * 收尾用 `validateTurnTopology`：root、引用、环、深度按整棵树查；可达性只查
 * 这一轮新增或替换的组件。被这一轮改写父节点而掉出树的旧组件是合法残留——
 * 协议没有删除单个组件的消息，替换画布的一部分必然会留下这类组件。
 *
 * 哪些字段是子组件引用：协议结构键 `children`、`child`、`tabs[].child`，加上
 * 当前宿主 Catalog 声明里 `fields[x].componentRef` 为 true 的字段。标准组件名
 * 不在这里分支。
 */
import { diagnosticPathToPointer, escapePointerToken } from '../protocol/errors.js';
import type { Component } from '../protocol/types.js';
import type { CatalogComponentDeclaration } from './schema.js';

/** 官方 `MAX_GLOBAL_DEPTH`：从 root 起沿子组件引用的最大逻辑深度。 */
export const MAX_COMPONENT_DEPTH = 50;

/** 字段名与语义同官方 `ValidationConfig` 的拓扑部分；省略的项按严格处理。 */
export interface TopologyConfig {
  /** 根组件 id，默认 `root`。 */
  readonly rootId?: string;
  /** 是否允许引用尚不存在的组件 id。 */
  readonly allowDanglingReferences?: boolean;
  /** 是否允许从 root 不可达的组件。 */
  readonly allowOrphanComponents?: boolean;
  /** 是否允许没有 root；为 true 时不检查可达性。 */
  readonly allowMissingRoot?: boolean;
  /** 沿子组件引用的最大逻辑深度，默认 50。 */
  readonly maxDepth?: number;
}

export const IN_PROGRESS_TOPOLOGY: TopologyConfig = Object.freeze({
  allowDanglingReferences: true,
  allowMissingRoot: true,
  allowOrphanComponents: true,
});

export const STRICT_TOPOLOGY: TopologyConfig = Object.freeze({});

export type TopologyIssueKind =
  | 'missing-root'
  | 'dangling-reference'
  | 'self-reference'
  | 'circular-reference'
  | 'depth-exceeded'
  | 'orphan-component';

export interface TopologyIssue {
  readonly kind: TopologyIssueKind;
  readonly message: string;
  readonly componentId?: string;
  readonly field?: string;
  readonly childId?: string;
}

/** `[被引用的组件 id, 引用所在字段]`。 */
export type ChildReference = readonly [childId: string, field: string];

type Declarations = Readonly<Record<string, CatalogComponentDeclaration>> | undefined;

const STRUCTURAL_REF_FIELDS: readonly string[] = ['children', 'child', 'tabs'];

/**
 * 非法配置在构造入口拒绝：布尔项必须是布尔值，`maxDepth` 必须是正安全整数，
 * `rootId` 必须是非空字符串。
 */
export function assertTopologyConfig(config: TopologyConfig): void {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new Error('validationConfig 必须是对象');
  }
  for (const key of [
    'allowDanglingReferences',
    'allowOrphanComponents',
    'allowMissingRoot',
  ] as const) {
    const value = config[key];
    if (value !== undefined && typeof value !== 'boolean') {
      throw new Error(`validationConfig.${key} 必须是布尔值`);
    }
  }
  if (
    config.maxDepth !== undefined &&
    (!Number.isSafeInteger(config.maxDepth) || config.maxDepth <= 0)
  ) {
    throw new Error('validationConfig.maxDepth 必须是正安全整数');
  }
  if (config.rootId !== undefined && (typeof config.rootId !== 'string' || config.rootId === '')) {
    throw new Error('validationConfig.rootId 必须是非空字符串');
  }
}

/**
 * 组件引用的子组件。只把字符串当作组件 id：组件形状已由协议校验负责，
 * 这里不重复报形状错误。
 */
export function childReferences(
  component: Component,
  declaration?: CatalogComponentDeclaration,
): ChildReference[] {
  const record = component as unknown as Record<string, unknown>;
  const refs: ChildReference[] = [];
  const children = record.children;
  if (Array.isArray(children)) {
    children.forEach((child, index) => {
      if (typeof child === 'string') refs.push([child, `children[${index}]`]);
    });
  }
  if (typeof record.child === 'string') refs.push([record.child, 'child']);
  const tabs = record.tabs;
  if (Array.isArray(tabs)) {
    tabs.forEach((tab, index) => {
      const child = (tab as Record<string, unknown> | null | undefined)?.child;
      if (typeof child === 'string') refs.push([child, `tabs[${index}].child`]);
    });
  }
  for (const [field, policy] of Object.entries(declaration?.fields ?? {})) {
    if (policy.componentRef !== true || STRUCTURAL_REF_FIELDS.includes(field)) continue;
    const value = record[field];
    // 单个引用是字符串，列表引用是字符串数组（与官方 extractPointers 同口径）。
    if (typeof value === 'string') refs.push([value, field]);
    else if (Array.isArray(value)) {
      value.forEach((id, index) => {
        if (typeof id === 'string') refs.push([id, `${field}[${index}]`]);
      });
    }
  }
  return refs;
}

interface Graph {
  readonly table: Map<string, Component>;
  readonly refsOf: (component: Component) => ChildReference[];
}

function buildGraph(components: Iterable<Component>, declarations: Declarations): Graph {
  const table = new Map<string, Component>();
  for (const component of components) table.set(component.id, component);
  return {
    table,
    refsOf: (component: Component) =>
      childReferences(component, declarations?.[component.component]),
  };
}

/**
 * 从给定起点出发的先序遍历，返回到达的组件与第一个环或深度问题。显式栈：
 * 进入某节点时它在栈中的深度就是逻辑深度（起点为 0），越过 `maxDepth` 即拒绝。
 */
function traverse(
  graph: Graph,
  starts: readonly string[],
  maxDepth: number,
): { visited: Set<string>; issue: TopologyIssue | null } {
  const visited = new Set<string>();
  const onPath = new Set<string>();
  for (const startId of starts) {
    const start = graph.table.get(startId);
    if (start === undefined || visited.has(startId)) continue;
    const stack: { id: string; refs: ChildReference[]; next: number }[] = [
      { id: startId, refs: graph.refsOf(start), next: 0 },
    ];
    visited.add(startId);
    onPath.add(startId);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1] as (typeof stack)[number];
      if (frame.next >= frame.refs.length) {
        onPath.delete(frame.id);
        stack.pop();
        continue;
      }
      const [childId, field] = frame.refs[frame.next] as ChildReference;
      frame.next += 1;
      if (!graph.table.has(childId)) continue;
      if (!visited.has(childId)) {
        if (stack.length > maxDepth) {
          return {
            visited,
            issue: {
              kind: 'depth-exceeded',
              message: `组件嵌套深度超过上限 ${maxDepth}：${frame.id} 的 ${field} 之下`,
              componentId: frame.id,
              field,
              childId,
            },
          };
        }
        visited.add(childId);
        onPath.add(childId);
        stack.push({
          id: childId,
          refs: graph.refsOf(graph.table.get(childId) as Component),
          next: 0,
        });
      } else if (onPath.has(childId)) {
        return {
          visited,
          issue: {
            kind: 'circular-reference',
            message: `组件引用成环：${frame.id} 的 ${field} 引用 ${childId}，而 ${childId} 又回到 ${frame.id}`,
            componentId: frame.id,
            field,
            childId,
          },
        };
      }
    }
  }
  return { visited, issue: null };
}

/**
 * 候选组件表的结构问题；没有问题返回 null。`components` 是这条消息应用后的
 * 完整组件表（已有组件加本条消息），不是本条消息里的那几个组件。
 */
export function validateComponentTopology(
  components: Iterable<Component>,
  config: TopologyConfig = {},
  declarations?: Declarations,
): TopologyIssue | null {
  const rootId = config.rootId ?? 'root';
  const allowMissingRoot = config.allowMissingRoot ?? false;
  const allowDanglingReferences = config.allowDanglingReferences ?? false;
  const allowOrphanComponents = config.allowOrphanComponents ?? false;
  const maxDepth = config.maxDepth ?? MAX_COMPONENT_DEPTH;

  const graph = buildGraph(components, declarations);
  const { table } = graph;
  if (table.size === 0) return null;

  if (!allowMissingRoot && !table.has(rootId)) {
    return { kind: 'missing-root', message: `缺少 id 为 ${rootId} 的根组件`, childId: rootId };
  }

  if (!allowDanglingReferences) {
    for (const component of table.values()) {
      for (const [childId, field] of graph.refsOf(component)) {
        if (!table.has(childId)) {
          return {
            kind: 'dangling-reference',
            message: `组件 ${component.id} 的 ${field} 引用了不存在的组件 ${childId}`,
            componentId: component.id,
            field,
            childId,
          };
        }
      }
    }
  }

  for (const component of table.values()) {
    for (const [childId, field] of graph.refsOf(component)) {
      if (childId === component.id) {
        return {
          kind: 'self-reference',
          message: `组件 ${component.id} 的 ${field} 引用了它自己`,
          componentId: component.id,
          field,
          childId,
        };
      }
    }
  }

  // 没有 root 可依时每个组件都是起点（环与深度对孤儿也要查）；否则只从 root 走。
  const starts = allowMissingRoot
    ? [...table.keys()].sort()
    : [rootId].filter((id) => table.has(id));
  const { visited, issue } = traverse(graph, starts, maxDepth);
  if (issue) return issue;

  if (!allowOrphanComponents && !allowMissingRoot && visited.size < table.size) {
    const orphan = [...table.keys()].filter((id) => !visited.has(id)).sort()[0] as string;
    return {
      kind: 'orphan-component',
      message: `组件 ${orphan} 不可达：没有从 ${rootId} 出发的引用链`,
      componentId: orphan,
    };
  }
  return null;
}

/**
 * 一轮结束时的检查（官方 Agent 的 `RendererState.checkTopology` 同此口径）：
 * root、引用、环、深度按整棵树查；`changed` 里的每个组件——这一轮新增或替换的
 * ——必须从 root 可达。`changed` 传空集合表示只查整棵树的前几项。
 */
export function validateTurnTopology(
  components: Iterable<Component>,
  changed: Iterable<string>,
  config: TopologyConfig = STRICT_TOPOLOGY,
  declarations?: Declarations,
): TopologyIssue | null {
  const rootId = config.rootId ?? 'root';
  // 入参可以是迭代器：只物化一次，下面两处用的是同一份组件表。
  const list = [...components];
  const base = validateComponentTopology(
    list,
    { ...config, allowOrphanComponents: true },
    declarations,
  );
  if (base) return base;
  const graph = buildGraph(list, declarations);
  const { visited } = traverse(graph, [rootId], Number.MAX_SAFE_INTEGER);
  const orphan = [...new Set(changed)]
    .filter((id) => graph.table.has(id) && !visited.has(id))
    .sort()[0];
  return orphan === undefined
    ? null
    : {
        kind: 'orphan-component',
        message: `组件 ${orphan} 不可达：没有从 ${rootId} 出发的引用链`,
        componentId: orphan,
      };
}

/** 结构问题的官方错误分类（S6.4）：成环、自引用与超深归 recursion，其余归 integrity。 */
export function topologyIssueCategory(kind: TopologyIssueKind): 'recursion' | 'integrity' {
  return kind === 'self-reference' || kind === 'circular-reference' || kind === 'depth-exceeded'
    ? 'recursion'
    : 'integrity';
}

/**
 * 结构问题在一条 updateComponents 消息里的位置：出问题的组件属于这条消息时给出
 * `/components/<序号>`，引用有具体位置时接到字段与下标（`children[0]` →
 * `/children/0`、`tabs[1].child` → `/tabs/1/child`）；否则返回 undefined，由调用方省略 path。
 */
export function topologyIssuePointer(
  issue: TopologyIssue,
  components: readonly { readonly id: string }[],
): string | undefined {
  const index = components.findIndex((component) => component.id === issue.componentId);
  if (index === -1) return undefined;
  if (issue.field === undefined) return `/components/${index}`;
  const field = diagnosticPathToPointer(`x.${issue.field}`, 1);
  return `/components/${index}${field ?? `/${escapePointerToken(issue.field)}`}`;
}
