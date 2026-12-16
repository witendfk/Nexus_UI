/**
 * @nexus-ui/core/state —— 多 Surface 隔离的状态中心。
 *
 * 状态：surfaces / 每 surface 扁平组件表 / 每 surface 数据模型 / 错误。全框架无关。
 * 关键设计：
 *   - 按 surfaceId 全维度隔离；deleteSurface 级联清理该 surface 的组件表与数据。
 *   - 数据模型两条写入路径：`applyDataModel`（消费 updateDataModel 消息）、
 *     `setDataModelValueAtPath`（two-way binding：输入组件即时写本地模型），
 *     均复用 dataModel 纯函数。
 *   - store 是包内自带的最小实现（getState / setState / subscribe），core 因此零运行时依赖。
 */
import { applyDataModelUpdate, setValueAtPath } from '../dataModel/index.js';
import type {
  A2UIError,
  Component,
  DataPath,
  Surface,
  UpdateDataModelPayload,
} from '../protocol/types.js';

/** 内核错误记录。 */
export type A2UIErrorRecord = A2UIError;

/** `[契约]` 内核 store 状态形状 + 动作。 */
export interface CoreState {
  surfaces: Record<string, Surface>;
  componentsBySurface: Record<string, Record<string, Component>>;
  dataModelBySurface: Record<string, unknown>;
  errors: A2UIErrorRecord[];

  createSurface(surface: Surface): void;
  upsertComponents(surfaceId: string, components: Component[]): void;
  applyDataModel(payload: UpdateDataModelPayload): void;
  /** [seam] 双向绑定写路径：输入组件即时写本地模型（范式 1 表单预留）。 */
  setDataModelValueAtPath(surfaceId: string, path: DataPath, value: unknown): void;
  deleteSurface(surfaceId: string): void;
  /**
   * [S4.1.2-A] 单 surface 视图原子替换：三维（surface 元数据/组件表/数据模型）
   * 在同一次 set 内落地，不存在可观察的中间态。调用方（runtime 恢复原语）
   * 负责资源边界与 Catalog 校验，store 只保证原子性与引用隔离。
   */
  replaceSurfaceView(view: {
    surfaceId: string;
    catalogId: string;
    components: Record<string, Component>;
    dataModel: unknown;
    theme?: Record<string, unknown>;
    sendDataModel?: boolean;
  }): void;
  addError(error: A2UIErrorRecord): void;
}

/**
 * 内核 store 实例接口。`setState` 接受局部状态或其计算函数并浅合并（`replace` 为 true
 * 时整体替换）；状态对象每次替换后同步通知订阅者，计算结果与当前状态相同时不通知。
 */
export interface CoreStore {
  getState(): CoreState;
  setState(
    next: Partial<CoreState> | CoreState | ((state: CoreState) => Partial<CoreState> | CoreState),
    replace?: boolean,
  ): void;
  subscribe(listener: (state: CoreState, previousState: CoreState) => void): () => void;
  /** 创建时的初始状态；动作函数引用在后续 setState 中保持不变。 */
  getInitialState(): CoreState;
}

/** 错误记录容量上限（环形淘汰最旧）；超出部分仅经 onError 通知，不无界累积。 */
const MAX_ERRORS = 200;
/** 单条错误 raw 原文的截断长度，防恶意超长行常驻内存。 */
const MAX_RAW_LENGTH = 2_000;

function boundError(error: A2UIErrorRecord): A2UIErrorRecord {
  if (error.raw === undefined || error.raw.length <= MAX_RAW_LENGTH) return error;
  return { ...error, raw: `${error.raw.slice(0, MAX_RAW_LENGTH)}…[已截断]` };
}

/** 创建一个独立的内核 store（每运行时一个，避免状态串味）。 */
export function createCoreStore(): CoreStore {
  let state: CoreState;
  const listeners = new Set<(state: CoreState, previousState: CoreState) => void>();
  const getState = (): CoreState => state;
  const setState: CoreStore['setState'] = (next, replace) => {
    const partial = typeof next === 'function' ? next(state) : next;
    if (Object.is(partial, state)) return;
    const previousState = state;
    state = (replace ? partial : { ...state, ...partial }) as CoreState;
    for (const listener of listeners) listener(state, previousState);
  };

  state = {
    surfaces: {},
    componentsBySurface: {},
    dataModelBySurface: {},
    errors: [],

    createSurface: (surface) =>
      setState((st) => ({ surfaces: { ...st.surfaces, [surface.id]: surface } })),

    upsertComponents: (surfaceId, components) =>
      setState((st) => {
        const existing = st.componentsBySurface[surfaceId] ?? {};
        const next: Record<string, Component> = { ...existing };
        for (const c of components) next[c.id] = c;
        return { componentsBySurface: { ...st.componentsBySurface, [surfaceId]: next } };
      }),

    applyDataModel: (payload) =>
      setState((st) => ({
        dataModelBySurface: {
          ...st.dataModelBySurface,
          [payload.surfaceId]: applyDataModelUpdate(
            st.dataModelBySurface[payload.surfaceId],
            payload,
          ),
        },
      })),

    setDataModelValueAtPath: (surfaceId, path, value) =>
      setState((st) => ({
        dataModelBySurface: {
          ...st.dataModelBySurface,
          [surfaceId]: setValueAtPath(st.dataModelBySurface[surfaceId], path, value),
        },
      })),

    deleteSurface: (surfaceId) =>
      setState((st) => {
        const surfaces = { ...st.surfaces };
        delete surfaces[surfaceId];
        const componentsBySurface = { ...st.componentsBySurface };
        delete componentsBySurface[surfaceId];
        const dataModelBySurface = { ...st.dataModelBySurface };
        delete dataModelBySurface[surfaceId];
        return { surfaces, componentsBySurface, dataModelBySurface };
      }),

    replaceSurfaceView: (view) =>
      setState((st) => {
        // runtime 已校验完整视图；包括元数据一并替换。
        const surfaces = {
          ...st.surfaces,
          [view.surfaceId]: {
            id: view.surfaceId,
            catalogId: view.catalogId,
            ...(view.theme === undefined ? {} : { theme: view.theme }),
            ...(view.sendDataModel === undefined ? {} : { sendDataModel: view.sendDataModel }),
          },
        };
        const componentsBySurface = {
          ...st.componentsBySurface,
          [view.surfaceId]: view.components,
        };
        const dataModelBySurface = {
          ...st.dataModelBySurface,
          [view.surfaceId]: view.dataModel,
        };
        return { surfaces, componentsBySurface, dataModelBySurface };
      }),

    addError: (error) =>
      setState((st) => {
        const next = [...st.errors, boundError(error)];
        if (next.length > MAX_ERRORS) next.splice(0, next.length - MAX_ERRORS);
        return { errors: next };
      }),
  };
  const initialState = state;

  return {
    getState,
    setState,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getInitialState: () => initialState,
  };
}
