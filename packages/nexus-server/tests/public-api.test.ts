import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as publicApi from '@nexus-ui/server';
import { distStatus } from '../../../scripts/release/dist-snapshot.mjs';

const PACKAGE_DIR = fileURLToPath(new URL('../', import.meta.url));
const MANIFEST = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};
// S3.2 迁移：新增运行时句柄契约导出。类型导出在 Object.keys 快照中不可见，
// 以 type-only 再导出在 typecheck 时锚定其存在于公开入口。
export type {
  AgentHttpHandlerOptions,
  AgentHttpHandlers,
  AgentRuntime,
  AgentRuntimeOptions,
  AgentSchedulerOptions,
  AgentRuntimeBudgets,
  AgentAccessHooks,
  AgentPrepareOptions,
  AgentRun,
  AgentRunManager,
  SurfaceActionStateStore,
  SurfaceCommitResult,
  NexusRunDiagnostic,
  CommitState,
  EnqueueOutcome,
  JsonBodyOptions,
  RunOutcome,
  RuntimeErrorCode,
  RuntimeRunEvent,
  RuntimeRunListener,
} from '@nexus-ui/server';

describe('server host-assembly public API surface', () => {
  it('exports only the documented root-entry contract', () => {
    assert.deepEqual(Object.keys(publicApi).sort(), [
      'AGENT_ONBOARDING_BOUNDARY_CODES',
      'AGENT_ONBOARDING_CHECKS',
      'AGENT_ONBOARDING_CONTRACT_VERSION',
      'AgentAdapter',
      'CATALOG_CONTRACT_VERSION',
      'DEFAULT_BODY_TIMEOUT_MS',
      'DEFAULT_MAX_BODY_SIZE',
      'DEFAULT_MAX_QUEUED_PER_SURFACE',
      'DEFAULT_RUN_STREAM_BUDGETS',
      'DEFAULT_SLOW_CONSUMER_TIMEOUT_MS',
      'DEFAULT_SOURCE_CLEANUP_TIMEOUT_MS',
      'DEFAULT_SSE_HIGH_WATER_MARK',
      'DEFAULT_STORAGE_BUDGETS',
      'FileSurfaceHistoryStore',
      'InMemoryAgentRunManager',
      'InMemorySurfaceHistoryStore',
      'NEXUS_RUN_ID_HEADER',
      'RuntimeRunHandle',
      'SERVER_API_VERSION',
      'SurfaceScheduler',
      'VERSION',
      'createAgentHttpHandlers',
      'createAgentOnboardingContract',
      'createAgentRouter',
      'createAgentRuntime',
      'createAgentStreamState',
      'createCatalogContractHash',
      'createCatalogContractReference',
      'createExternalAgentActionHandler',
      'createExternalAgentGenerationSource',
      'fetchPublishedCatalogs',
      'parseNexusActionRequest',
      'readJsonBody',
      'sendAgentRun',
      'sendAgentRunHttp',
      'sseOptionsFromBudgets',
      'validateAgentSequence',
      'validateAgentStreamFinal',
      'validateAgentStreamFinalDetailed',
      'validateAgentStreamMessage',
      'validateAgentStreamMessageDetailed',
      'verifyExternalAgentIntegration',
      'verifyExternalAgentOnboarding',
    ]);
  });

  it('exposes no demo policy, reference server, or default singletons', () => {
    assert.equal('nexusAgentPolicy' in publicApi, false);
    assert.equal('resolveAgentPolicy' in publicApi, false);
    assert.equal('app' in publicApi, false);
    assert.equal('router' in publicApi, false);
    assert.equal('defaultAgentRunManager' in publicApi, false);
    assert.equal('defaultSurfaceHistoryStore' in publicApi, false);
    assert.equal('agentCatalogRegistry' in publicApi, false);
  });

  it('marks the limited assembly API without starting the reference server', () => {
    // 版本常量与 package.json 是同一个值：改了一处没改另一处时在这里失败。
    assert.equal(publicApi.VERSION, MANIFEST.version);
    assert.equal(publicApi.SERVER_API_VERSION, 1);
    assert.equal(publicApi.NEXUS_RUN_ID_HEADER, 'X-Nexus-Run-Id');
  });

  it('snapshot reads a dist built from the current source', () => {
    assert.ok(distStatus(PACKAGE_DIR) === 'fresh', 'dist 缺失或早于源码：请先 pnpm build');
  });
});
