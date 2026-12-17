import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as publicApi from '../src/index';
import { distExportKeys } from '../../../scripts/release/dist-snapshot.mjs';

// vitest 在包目录运行（jsdom 环境下 import.meta.url 不可靠，用 cwd 相对路径）
const PACKAGE_DIR = process.cwd();
const MANIFEST = JSON.parse(readFileSync(resolve(PACKAGE_DIR, 'package.json'), 'utf8')) as {
  version: string;
};

describe('React public API surface', () => {
  it('exports only the documented root-entry contract', () => {
    assert.deepEqual(Object.keys(publicApi).sort(), [
      'A2UIPreview',
      'A2UIProvider',
      'A2UISurface',
      'AudioPlayer',
      'Button',
      'CORE_VERSION',
      'Card',
      'CheckBox',
      'ChoicePicker',
      'Column',
      'DateTimeInput',
      'Divider',
      'Icon',
      'Image',
      'List',
      'PROTOCOL_VERSION',
      'REACT_API_VERSION',
      'REACT_RENDERER_VERSION',
      'ReactRenderer',
      'Row',
      'SUPPORTED_CORE_API_VERSION',
      'SUPPORTED_CORE_VERSION_RANGE',
      'Slider',
      'Tabs',
      'Text',
      'TextField',
      'Video',
      'getReactCoreCompatibility',
      'injectNexusStyle',
      'standardRenderMap',
      'useA2UI',
      'useA2UIContext',
    ]);
  });

  it('built dist exports the same contract as source', async () => {
    assert.deepEqual(await distExportKeys(PACKAGE_DIR), Object.keys(publicApi).sort());
  });

  it('reports the supported core range', () => {
    const compatibility = publicApi.getReactCoreCompatibility();

    assert.equal(compatibility.compatible, true);
    assert.equal(compatibility.reactApiVersion, 2);
    assert.equal(compatibility.coreVersion, publicApi.CORE_VERSION);
    assert.equal(compatibility.coreApiVersion, publicApi.SUPPORTED_CORE_API_VERSION);
    assert.equal(compatibility.supportedCoreVersionRange, '>=0.1.0-alpha.0 <0.2.0-0');
    // 渲染层版本与 package.json 是同一个值；预发布版本的 core 也在支持范围内。
    assert.equal(publicApi.REACT_RENDERER_VERSION, MANIFEST.version);
    assert.equal(publicApi.getReactCoreCompatibility('0.1.0-alpha.0').compatible, true);
  });

  it('rejects a core version outside the supported range', () => {
    expect(publicApi.getReactCoreCompatibility('0.2.0').compatible).toBe(false);
    expect(publicApi.getReactCoreCompatibility('0.1.3', 1).compatible).toBe(true);
  });

  it('maps every standard Basic Catalog component in the current MVP subset', () => {
    assert.deepEqual(Object.keys(publicApi.standardRenderMap).sort(), [
      'AudioPlayer',
      'Button',
      'Card',
      'CheckBox',
      'ChoicePicker',
      'Column',
      'DateTimeInput',
      'Divider',
      'Icon',
      'Image',
      'List',
      'Row',
      'Slider',
      'Tabs',
      'Text',
      'TextField',
      'Video',
    ]);
  });
});
