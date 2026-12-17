import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as publicApi from '../src/index';
import { distExportKeys } from '../../../scripts/release/dist-snapshot.mjs';

const PACKAGE_DIR = fileURLToPath(new URL('../', import.meta.url));
const MANIFEST = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

describe('core public API surface', () => {
  it('exports only the documented root-entry contract', () => {
    assert.deepEqual(Object.keys(publicApi).sort(), [
      'A2UIRuntime',
      'CATALOG_CONTRACT_HASH_PATTERN',
      'CATALOG_CONTRACT_VERSION',
      'CORE_API_VERSION',
      'CatalogRegistry',
      'DataModelResourceLimitError',
      'DataPathSyntaxError',
      'IN_PROGRESS_TOPOLOGY',
      'JSONLBuffer',
      'MAX_COMPONENT_DEPTH',
      'NEXUS_RUN_ID_HEADER',
      'NEXUS_SESSION_DIAGNOSTIC_LIMIT',
      'NEXUS_SESSION_ERROR_CODES',
      'NEXUS_SESSION_VERSION',
      'PROTOCOL_VERSION',
      'STRICT_TOPOLOGY',
      'VERSION',
      'applyDataModelUpdate',
      'buildActionEvent',
      'buildTree',
      'childReferences',
      'compileSafeRegExp',
      'createCatalogPromptContract',
      'createCoreStore',
      'createSessionStreamCheck',
      'diagnosticPathToPointer',
      'getByPath',
      'getCatalogContractHashInput',
      'getStrictPath',
      'isA2UIMessage',
      'isCatalogContractHash',
      'isDataBinding',
      'isSafeMediaUrl',
      'isUnsafeDataPath',
      'isValidDataPath',
      'normalizeJsonPointer',
      'parseDataPath',
      'parseSessionEvent',
      'parseSurfaceCommit',
      'removeAtPath',
      'resolveContext',
      'resolveDynamic',
      'setStrictPath',
      'setValueAtPath',
      'standardCatalogComponentDeclarations',
      'toA2UIErrorMessage',
      'toDisplayString',
      'topologyIssueCategory',
      'topologyIssuePointer',
      'validateA2UIMessage',
      'validateComponentPolicyDiagnostics',
      'validateComponentProps',
      'validateComponentPropsDiagnostics',
      'validateComponentSchema',
      'validateComponentTopology',
      'validateInputValueDiagnostics',
      'validateInputValueSchema',
      'validateNexusProfileMessage',
      'validateProtocolMessage',
      'validateThemeDiagnostics',
      'validateTurnTopology',
    ]);
  });

  it('marks the current root API and protocol contract', () => {
    assert.equal(publicApi.CORE_API_VERSION, 1);
    assert.equal(publicApi.PROTOCOL_VERSION, 'v0.9');
    // 版本常量与 package.json 是同一个值：改了一处没改另一处时在这里失败。
    assert.equal(publicApi.VERSION, MANIFEST.version);
  });

  it('built dist exports the same contract as source', async () => {
    assert.deepEqual(await distExportKeys(PACKAGE_DIR), Object.keys(publicApi).sort());
  });
});
