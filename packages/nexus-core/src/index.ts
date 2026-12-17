/**
 * @nexus-ui/core —— 框架无关的 A2UI v0.9 流式协议运行时（内核）。
 *
 * 三个范式无关 seam（预埋 agent 线 + ToB 线）：
 *   IN   push(chunk) / dispatch(message)    协议流入（两范式响应回流都进这）
 *   OUT  onRender(VNode)                    渲染出
 *   OUT  onAction(ActionEvent)              action 出口（两范式唯一差异点）
 *
 * 渲染由宿主框架（@nexus-ui/react 等）通过 onRender 挂载；交互经 onAction 出口交宿主。
 */
export const VERSION = '0.1.0-alpha.0';
/** Root-entry API contract version. Internal module paths are not public. */
export const CORE_API_VERSION = 1;

export {
  PROTOCOL_VERSION,
  diagnosticPathToPointer,
  isA2UIMessage,
  isSafeMediaUrl,
  validateA2UIMessage,
  validateNexusProfileMessage,
  validateProtocolMessage,
  toA2UIErrorMessage,
} from './protocol/index.js';
export type {
  A2UIVersion,
  ComponentId,
  DataPath,
  DataBinding,
  LocalFunctionCall,
  ServerActionEvent,
  DynamicValue,
  DynamicBoolean,
  Action,
  Component,
  CheckRule,
  TabItem,
  CreateSurfacePayload,
  UpdateComponentsPayload,
  UpdateDataModelPayload,
  DeleteSurfacePayload,
  CreateSurfaceMessage,
  UpdateComponentsMessage,
  UpdateDataModelMessage,
  DeleteSurfaceMessage,
  A2UIMessage,
  ParseResult,
  Theme,
  VNode,
  ComponentValidation,
  Surface,
  RenderFn,
  RenderMap,
  A2UIError,
  A2UIDiagnostic,
  A2UIErrorCode,
  A2UIErrorCategory,
  A2UIErrorDetail,
  A2UIErrorMessage,
  ActionEvent,
} from './protocol/index.js';
export { JSONLBuffer } from './buffer/index.js';
export { createCoreStore } from './state/index.js';
export type { CoreState, CoreStore, A2UIErrorRecord } from './state/index.js';
export {
  getByPath,
  setValueAtPath,
  removeAtPath,
  applyDataModelUpdate,
  resolveDynamic,
  resolveContext,
  toDisplayString,
  isUnsafeDataPath,
  isValidDataPath,
  parseDataPath,
} from './dataModel/index.js';
export { buildTree } from './render/index.js';
export {
  IN_PROGRESS_TOPOLOGY,
  MAX_COMPONENT_DEPTH,
  STRICT_TOPOLOGY,
  childReferences,
  topologyIssueCategory,
  topologyIssuePointer,
  validateComponentTopology,
  validateTurnTopology,
} from './catalog/topology.js';
export type { TopologyConfig, TopologyIssue, TopologyIssueKind } from './catalog/topology.js';
export { buildActionEvent } from './action/index.js';
export { A2UIRuntime } from './runtime/index.js';
export type { SurfaceViewSnapshot } from './runtime/index.js';
export type {
  InputDraftSnapshot,
  InputDraftSnapshotEntry,
  RuntimeOptions,
} from './runtime/index.js';
export { compileSafeRegExp } from './checks/index.js';
export type { SafeRegExp } from './checks/index.js';
export { CatalogRegistry } from './catalog/index.js';
export { standardCatalogComponentDeclarations } from './catalog/standard.js';
export type {
  CatalogActionDeclaration,
  CatalogChecksPolicy,
  CatalogComponentActionRequirement,
  CatalogComponentDeclaration,
  CatalogFieldOrigin,
  CatalogFieldPolicy,
} from './catalog/schema.js';
export type { CatalogDefinition } from './catalog/index.js';
export { validateThemeDiagnostics } from './catalog/index.js';
export { createCatalogPromptContract } from './catalog/prompt.js';
export {
  isDataBinding,
  validateComponentPolicyDiagnostics,
  validateComponentProps,
  validateComponentPropsDiagnostics,
  validateComponentSchema,
  validateInputValueDiagnostics,
  validateInputValueSchema,
} from './catalog/schema.js';
export type {
  ComponentPropsSchema,
  ComponentSchemaDiagnostic,
  ComponentSchemaNode,
  DynamicBindingPolicy,
  SchemaValueType,
} from './catalog/schema.js';
export { NEXUS_RUN_ID_HEADER, NEXUS_SESSION_VERSION } from './session/index.js';
export type { NexusActionInput, NexusActionMetadata, NexusSurfaceCommit } from './session/index.js';

export { normalizeJsonPointer, getStrictPath, setStrictPath } from './dataModel/strict-path.js';
export { DataModelResourceLimitError, DataPathSyntaxError } from './dataModel/index.js';
export { parseSurfaceCommit } from './session/index.js';
export {
  NEXUS_SESSION_DIAGNOSTIC_LIMIT,
  NEXUS_SESSION_ERROR_CODES,
  createSessionStreamCheck,
  parseSessionEvent,
} from './session/index.js';
export type {
  NexusSessionDiagnostic,
  NexusSessionDoneEvent,
  NexusSessionErrorEvent,
  NexusSessionErrorCode,
  NexusSessionEvent,
  NexusSessionEventName,
  NexusSessionMessageEvent,
  NexusSessionStartEvent,
  ParseSessionResult,
  SessionStreamCheck,
} from './session/index.js';

export { CATALOG_CONTRACT_VERSION } from './catalog/index.js';
export {
  CATALOG_CONTRACT_HASH_PATTERN,
  getCatalogContractHashInput,
  isCatalogContractHash,
} from './catalog/contract-hash.js';
