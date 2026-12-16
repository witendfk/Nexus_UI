import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import { fileURLToPath } from 'node:url';
import * as publicApi from '../src/index';
import { distExportKeys } from '../../../scripts/release/dist-snapshot.mjs';

const PACKAGE_DIR = fileURLToPath(new URL('../', import.meta.url));

describe('core public API surface', () => {
  it('exports only the documented root-entry contract', () => {
    assert.deepEqual(Object.keys(publicApi).sort(), [
      'A2UIRuntime',
      'CATALOG_CONTRACT_HASH_PATTERN',
      'CATALOG_CONTRACT_VERSION',
      'CORE_API_VERSION',
      'CatalogRegistry',
      'DataModelResourceLimitError',
      'JSONLBuffer',
      'NEXUS_RUN_ID_HEADER',
      'NEXUS_SESSION_DIAGNOSTIC_LIMIT',
      'NEXUS_SESSION_ERROR_CODES',
      'NEXUS_SESSION_VERSION',
      'PROTOCOL_VERSION',
      'VERSION',
      'applyDataModelUpdate',
      'buildActionEvent',
      'buildTree',
      'compileSafeRegExp',
      'createCatalogPromptContract',
      'createCoreStore',
      'createSessionStreamCheck',
      'getByPath',
      'getCatalogContractHashInput',
      'getStrictPath',
      'isA2UIMessage',
      'isCatalogContractHash',
      'isDataBinding',
      'isSafeMediaUrl',
      'isUnsafeDataPath',
      'normalizeJsonPointer',
      'parseSessionEvent',
      'parseSurfaceCommit',
      'removeAtPath',
      'resolveContext',
      'resolveDynamic',
      'setStrictPath',
      'setValueAtPath',
      'standardCatalogComponentDeclarations',
      'toDisplayString',
      'validateA2UIMessage',
      'validateComponentPolicyDiagnostics',
      'validateComponentProps',
      'validateComponentPropsDiagnostics',
      'validateComponentSchema',
      'validateInputValueDiagnostics',
      'validateInputValueSchema',
      'validateNexusProfileMessage',
      'validateProtocolMessage',
    ]);
  });

  it('marks the current root API and protocol contract', () => {
    assert.equal(publicApi.CORE_API_VERSION, 1);
    assert.equal(publicApi.PROTOCOL_VERSION, 'v0.9');
    assert.equal(publicApi.VERSION, '0.1.0');
  });

  it('built dist exports the same contract as source', async () => {
    assert.deepEqual(await distExportKeys(PACKAGE_DIR), Object.keys(publicApi).sort());
  });
});
