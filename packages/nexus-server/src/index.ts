export { SERVER_API_VERSION, VERSION } from './version.js';

export { AgentAdapter } from './agent/adapter.js';
export type {
  AgentAccessActionHook,
  AgentAccessDecision,
  AgentAccessGenerateHook,
  AgentAccessHooks,
  AgentAccessReadHook,
  AgentAccessRejectionCode,
  AgentAction,
  AgentActionContext,
  AgentActionHandler,
  AgentAdapterOptions,
  AgentActionContextResolution,
  AgentActionContextResolver,
  AgentGenerateRequest,
  AgentGenerationSource,
  AgentGenerationSourceRequest,
  AgentGenerationCommitEvent,
  AgentLlmStreamRequest,
  AgentLlmStreamSource,
  AgentMessageSource,
  AgentPlan,
  AgentRun,
  AgentPrepareOptions,
} from './agent/adapter.js';
export {
  createExternalAgentActionHandler,
  createExternalAgentGenerationSource,
} from './agent/external-agent.js';
export type { ExternalAgentRpcConfig } from './agent/external-agent.js';
export {
  CATALOG_CONTRACT_VERSION,
  createCatalogContractHash,
  createCatalogContractReference,
} from './agent/catalog-contract.js';
export type { CatalogContractReference } from './agent/catalog-contract.js';
export { InMemorySurfaceHistoryStore } from './agent/history.js';
export type { InMemorySurfaceHistoryStoreOptions, SurfaceHistoryStore } from './agent/history.js';
export { FileSurfaceHistoryStore } from './agent/file-history.js';
export type { FileSurfaceHistoryStoreOptions } from './agent/file-history.js';
export { InMemoryAgentRunManager } from './agent/run-manager.js';
export type { AgentRunManager, AgentRunRecord, AgentRunState } from './agent/run-manager.js';
export type {
  ResolvedSurfaceAction,
  SurfaceActionLedger,
  SurfaceActionLedgerRecord,
  SurfaceActionSnapshot,
  SurfaceActionStateStore,
  SurfaceCommitOutcome,
  SurfaceCommitResult,
  SurfaceLedgerBegin,
} from './agent/surface-action-state.js';
export type { NexusRunDiagnostic } from './agent/run-diagnostic.js';
export type { AgentTurn } from './agent/agent-turn.js';
export {
  createAgentStreamState,
  validateAgentSequence,
  validateAgentStreamFinal,
  validateAgentStreamFinalDetailed,
  validateAgentStreamMessage,
  validateAgentStreamMessageDetailed,
} from './agent/agent-guard.js';
export type {
  AgentSequenceOptions,
  AgentStreamState,
  AgentStreamValidationIssue,
} from './agent/agent-guard.js';
export { verifyExternalAgentIntegration } from './agent/verification.js';
export type {
  ExternalAgentVerificationOptions,
  ExternalAgentVerificationCheck,
  ExternalAgentVerificationReport,
} from './agent/verification.js';
export { verifyExternalAgentOnboarding } from './agent/onboarding-verification.js';
export type {
  ExternalAgentOnboardingVerificationOptions,
  ExternalAgentOnboardingVerificationReport,
} from './agent/onboarding-verification.js';
export type {
  AgentPolicy,
  AgentPolicyContext,
  MediaComponent,
  RequiredMediaPolicy,
  ResolvedAgentPolicy,
} from './agent/policy/index.js';
export { createAgentRuntime } from './runtime/runtime-facade.js';
export type { AgentRuntime } from './runtime/runtime-facade.js';
export { DEFAULT_MAX_QUEUED_PER_SURFACE, SurfaceScheduler } from './runtime/surface-scheduler.js';
export type { AgentSchedulerOptions } from './runtime/agent-runtime.js';
export type { AgentRuntimeOptions, EnqueueOutcome } from './runtime/agent-runtime.js';
export {
  DEFAULT_SLOW_CONSUMER_TIMEOUT_MS,
  DEFAULT_SSE_HIGH_WATER_MARK,
  DEFAULT_RUN_STREAM_BUDGETS,
  DEFAULT_STORAGE_BUDGETS,
  DEFAULT_SOURCE_CLEANUP_TIMEOUT_MS,
} from './runtime/budgets.js';
export type {
  AgentRuntimeBudgets,
  RunStreamBudgets,
  SseAdapterBudgets,
} from './runtime/budgets.js';
export type {
  CommitState,
  RunOutcome,
  RuntimeErrorCode,
  RuntimeRunEvent,
  RuntimeRunListener,
} from './runtime/run-handle.js';
export { RuntimeRunHandle } from './runtime/run-handle.js';
export { createAgentRouter } from './api/routes.js';
// 非 Koa 的 HTTP 宿主经它解析 action 信封，与 Koa 路由用同一份校验（S5.4.6）。
export { parseNexusActionRequest } from './api/nexus-request.js';
export type { NexusActionRequest } from './api/nexus-request.js';
export type { SurfaceStateBaseline } from './api/surface-state.js';
export type {
  AgentRunListPayload,
  AgentOnboardingContractPayload,
  AgentRouterOptions,
  CatalogContractPayload,
  PublishedCatalogsPayload,
  PublishedCatalogSummary,
} from './api/routes.js';
export { fetchPublishedCatalogs } from './api/catalog-discovery-client.js';
export type { PublishedCatalogsClientOptions } from './api/catalog-discovery-client.js';
export {
  AGENT_ONBOARDING_BOUNDARY_CODES,
  AGENT_ONBOARDING_CHECKS,
  AGENT_ONBOARDING_CONTRACT_VERSION,
  createAgentOnboardingContract,
} from './api/agent-onboarding.js';
export type {
  AgentOnboardingBoundaryCode,
  AgentOnboardingCheckId,
} from './api/agent-onboarding.js';
// 不依赖 Koa 的 HTTP 入口：generate / action 处理器、查询类接口的处理器（health、
// catalog-contract、published-catalogs、runs、surface-state、agent-onboarding）、原生 http
// 发送层、请求体读取。与 Koa 路由共用同一份请求语义、判定与 SSE 治理，宿主自选框架。
export { createAgentHttpHandlers } from './api/http-handlers.js';
export type { AgentHttpHandlerOptions, AgentHttpHandlers } from './api/http-handlers.js';
export { readJsonBody, DEFAULT_BODY_TIMEOUT_MS, DEFAULT_MAX_BODY_SIZE } from './api/request.js';
export type { JsonBodyOptions } from './api/request.js';
export { sendAgentRun, sendAgentRunHttp, sseOptionsFromBudgets } from './api/send-messages.js';
export type { SendMessagesResult, SendAgentRunOptions } from './api/send-messages.js';
export { NEXUS_RUN_ID_HEADER } from './transport/sse.js';
