#!/usr/bin/env node
/**
 * Nexus UI —— 产物检查规则的证伪测试（S5.0 起，S5.2 扩充）。
 *
 * 每条规则都先用合法包目录证明能通过，再用同一目录的篡改版本证明会被对应规则
 * 拒绝，避免夹具本身不合法造成的假阳性。加载探针用真实子进程跑。
 */
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import {
  collectSpecifiers,
  compareDirectories,
  inspectPackage,
  inspectRootEngines,
  isSpdxLike,
  matchesFilesEntry,
  packageNameOf,
  shipsOwnTypes,
  typesPackageNameOf,
} from './artifact-rules.mjs';
import { distExportKeys, distStatus } from './dist-snapshot.mjs';
import { checkLoadSideEffects } from './load-probe.mjs';

const EXPECTATIONS = { rootEngines: { node: '>=24', pnpm: '>=9' }, nodeMajor: 24 };
const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-artifact-rules-'));
  tempDirs.push(dir);
  return dir;
}

function write(dir, rel, content) {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

/** 构造一个能通过全部规则的包目录；返回值可逐文件改写。 */
function makePackage() {
  const dir = tempDir();
  const manifest = {
    name: '@nexus-ui/fake',
    version: '0.1.0',
    license: 'Apache-2.0',
    author: 'fake-author',
    repository: { type: 'git', url: 'git+https://example.com/fake.git' },
    type: 'module',
    main: './dist/index.js',
    types: './dist/index.d.ts',
    exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } },
    files: ['dist', 'README.md'],
    sideEffects: false,
    engines: { node: '>=24', pnpm: '>=9' },
    dependencies: { 'left-pad': '1.0.0' },
  };
  write(dir, 'package.json', JSON.stringify(manifest));
  write(dir, 'README.md', '# fake\n');
  write(dir, 'LICENSE', 'Apache License\nVersion 2.0\n(test placeholder, not the license text)\n');
  write(dir, 'dist/util.js', 'export const util = 1;\n');
  write(dir, 'dist/util.d.ts', 'export declare const util: number;\n');
  write(dir, 'dist/index.d.ts', 'export declare const value: string;\n');
  write(
    dir,
    'dist/index.js',
    [
      "import pad from 'left-pad';",
      "import { util } from './util.js';",
      'export const value = pad(String(util), 2);',
      '',
    ].join('\n'),
  );
  return {
    dir,
    write: (rel, content) => write(dir, rel, content),
    remove: (rel) => unlinkSync(join(dir, rel)),
    setManifest: (patch) => write(dir, 'package.json', JSON.stringify({ ...manifest, ...patch })),
  };
}

const findingsOf = (dir) => inspectPackage(dir, EXPECTATIONS);
const rulesOf = (dir) => findingsOf(dir).map((finding) => finding.rule);

/** 依次加载包内的若干模块（首个视为根入口）。 */
function probe(pkg, ...entries) {
  return checkLoadSideEffects({
    entryPaths: entries.map((entry) => join(pkg.dir, 'dist', entry)),
    packageRoot: join(pkg.dir, 'dist'),
    timeoutMs: 15000,
  });
}

test('合法包目录通过全部规则（后续反例的对照）', () => {
  assert.deepEqual(findingsOf(makePackage().dir), []);
});

test('files：未声明或越界的文件被拒绝，声明范围内的通过', () => {
  const inside = makePackage();
  inside.write('dist/nested/deep.js', 'export const deep = 1;\n');
  inside.write('dist/nested/deep.d.ts', 'export declare const deep: number;\n');
  assert.deepEqual(rulesOf(inside.dir), []);

  const leaked = makePackage();
  leaked.write('src/leak.ts', 'export const leak = 1;\n');
  assert.deepEqual(
    findingsOf(leaked.dir).map(({ rule, file }) => [rule, file]),
    [['unexpected-file', 'src/leak.ts']],
  );

  const undeclared = makePackage();
  undeclared.setManifest({ files: undefined });
  assert.deepEqual(rulesOf(undeclared.dir), ['files-declared']);
});

test('sideEffects：未声明或声明为 true 都被拒绝', () => {
  const missing = makePackage();
  missing.setManifest({ sideEffects: undefined });
  assert.deepEqual(rulesOf(missing.dir), ['side-effects']);

  const truthy = makePackage();
  truthy.setManifest({ sideEffects: true });
  assert.deepEqual(rulesOf(truthy.dir), ['side-effects']);
});

test('exports / main / types 的目标必须真实存在于包内，顶层 types 与 exports 一致', () => {
  const missing = makePackage();
  missing.setManifest({
    exports: { '.': { types: './dist/index.d.ts', import: './dist/missing.js' } },
  });
  assert.deepEqual(rulesOf(missing.dir), ['missing-entry']);

  const escaping = makePackage();
  escaping.setManifest({ main: '../outside.js' });
  assert.deepEqual(
    findingsOf(escaping.dir).map(({ rule, message }) => [rule, message.includes('包内相对路径')]),
    [['missing-entry', true]],
  );

  const noConditions = makePackage();
  noConditions.setManifest({ exports: { '.': './dist/index.js' } });
  assert.deepEqual(rulesOf(noConditions.dir), ['missing-entry', 'missing-entry']);

  const typesMismatch = makePackage();
  typesMismatch.write('dist/other.d.ts', 'export declare const other: number;\n');
  typesMismatch.setManifest({ types: './dist/other.d.ts' });
  assert.deepEqual(
    findingsOf(typesMismatch.dir).map(({ rule, message }) => [
      rule,
      message.includes('顶层 types'),
    ]),
    [['missing-entry', true]],
  );
});

test('每个 .js 都要有同名 .d.ts', () => {
  const pkg = makePackage();
  pkg.remove('dist/util.d.ts');
  assert.deepEqual(
    findingsOf(pkg.dir).map(({ rule, file }) => [rule, file]),
    [['missing-types', 'dist/util.js']],
  );
});

test('相对导入必须原样可解析：无扩展名、指向目录、指向包外都被拒绝', () => {
  for (const specifier of ["'./util'", "'./nested'", "'./missing.js'", "'../outside.js'"]) {
    const pkg = makePackage();
    pkg.write(
      'dist/index.js',
      `import pad from 'left-pad';\nexport * from ${specifier};\nexport const value = pad;\n`,
    );
    assert.deepEqual(
      findingsOf(pkg.dir).map(({ rule, file }) => [rule, file]),
      [['unresolved-import', 'dist/index.js']],
      specifier,
    );
  }
});

test('裸导入必须已声明；写进 dependencies 或 peerDependencies 后通过', () => {
  const pkg = makePackage();
  pkg.write(
    'dist/extra.js',
    "import throttle from 'lodash.debounce';\nimport x from '@scope/pkg/sub';\nexport const extra = throttle(x);\n",
  );
  pkg.write('dist/extra.d.ts', 'export declare const extra: unknown;\n');
  const undeclared = findingsOf(pkg.dir);
  assert.deepEqual(
    undeclared.map(({ rule }) => rule),
    ['undeclared-dependency', 'undeclared-dependency'],
  );
  assert.deepEqual(undeclared.map(({ message }) => message.split('：').pop()).sort(), [
    '@scope/pkg',
    'lodash.debounce',
  ]);

  pkg.setManifest({
    dependencies: { 'left-pad': '1.0.0', '@scope/pkg': '1.0.0' },
    peerDependencies: { 'lodash.debounce': '^4' },
  });
  assert.deepEqual(rulesOf(pkg.dir), []);
});

test('声明了却没有任何导入的运行时依赖被拒绝；peer 不受限', () => {
  const pkg = makePackage();
  pkg.setManifest({
    dependencies: { 'left-pad': '1.0.0', 'never-used': '1.0.0' },
    peerDependencies: { 'host-only': '^1' },
  });
  assert.deepEqual(rulesOf(pkg.dir), ['unused-dependency']);
});

/** 另建一个目录充当 workspace（放假依赖，不进被检查的包目录）；可控制依赖是否自带类型。 */
function workspaceWith(entries) {
  const dir = tempDir();
  for (const [name, manifest, files = {}] of entries) {
    write(dir, join('node_modules', name, 'package.json'), JSON.stringify(manifest));
    for (const [rel, content] of Object.entries(files)) {
      write(dir, join('node_modules', name, rel), content);
    }
  }
  return dir;
}

const findingsFrom = (pkg, workspace) =>
  inspectPackage(pkg.dir, EXPECTATIONS, { resolveFrom: workspace });
const rulesFrom = (pkg, workspace) => findingsFrom(pkg, workspace).map(({ rule }) => rule);

test('公开类型声明导入自带类型的依赖：通过（对照）', () => {
  const pkg = makePackage();
  const workspace = workspaceWith([['left-pad', { name: 'left-pad', types: './index.d.ts' }]]);
  pkg.write(
    'dist/index.d.ts',
    "import type pad from 'left-pad';\nexport declare const value: string;\n",
  );
  assert.deepEqual(rulesFrom(pkg, workspace), []);
});

test('“自带类型”的判定：types/typings 字段、exports 的 types 条件、包根 index.d.ts 都算', () => {
  const workspace = workspaceWith([
    ['has-field', { name: 'has-field', typings: './index.d.ts' }],
    [
      'has-condition',
      { name: 'has-condition', exports: { '.': { import: './a.js', types: './a.d.ts' } } },
    ],
    ['has-index', { name: 'has-index', main: './index.js' }, { 'index.d.ts': 'export {};\n' }],
    ['no-types', { name: 'no-types', main: './index.js' }],
  ]);
  assert.equal(shipsOwnTypes('has-field', workspace), 'yes');
  assert.equal(shipsOwnTypes('has-condition', workspace), 'yes');
  assert.equal(shipsOwnTypes('has-index', workspace), 'yes');
  assert.equal(shipsOwnTypes('no-types', workspace), 'no');
  assert.equal(shipsOwnTypes('not-installed', workspace), 'unknown');
  assert.equal(typesPackageNameOf('koa'), '@types/koa');
  assert.equal(typesPackageNameOf('@koa/router'), '@types/koa__router');
});

test('依赖不自带类型又没声明 @types：公开类型声明到达不了使用方，被拒绝；补上后通过', () => {
  const pkg = makePackage();
  const workspace = workspaceWith([['left-pad', { name: 'left-pad', main: './index.js' }]]);
  pkg.write(
    'dist/index.d.ts',
    "import type pad from 'left-pad';\nexport declare const value: string;\n",
  );
  assert.deepEqual(
    findingsFrom(pkg, workspace).map(({ rule, file }) => [rule, file]),
    [['unresolved-type-dependency', 'dist/index.d.ts']],
  );

  pkg.setManifest({
    dependencies: { 'left-pad': '1.0.0', '@types/left-pad': '1.0.0' },
  });
  assert.deepEqual(rulesFrom(pkg, workspace), []);
});

test('可选 peer 的类型同样由本包负责（server 与 koa 的形状）', () => {
  const pkg = makePackage();
  const workspace = workspaceWith([
    ['koa', { name: 'koa' }],
    ['@koa/router', { name: '@koa/router' }],
  ]);
  const peers = {
    peerDependencies: { koa: '^2' },
    peerDependenciesMeta: { koa: { optional: true } },
  };
  pkg.setManifest({ dependencies: { 'left-pad': '1.0.0', '@koa/router': '^12' }, ...peers });
  pkg.write('dist/index.d.ts', "import type { Context } from 'koa';\n");
  pkg.write('dist/extra.js', "import Router from '@koa/router';\nexport const extra = Router;\n");
  pkg.write(
    'dist/extra.d.ts',
    "import Router from '@koa/router';\nexport declare const extra: Router;\n",
  );
  const findings = findingsFrom(pkg, workspace);
  assert.deepEqual(
    findings.map(({ rule, file }) => [rule, file]),
    [
      ['unresolved-type-dependency', 'dist/extra.d.ts'],
      ['unresolved-type-dependency', 'dist/index.d.ts'],
    ],
  );
  assert.match(findings[0].message, /须把 @types\/koa__router 写进 dependencies/);
  assert.match(findings[1].message, /须把 @types\/koa 写进 dependencies/);

  pkg.setManifest({
    dependencies: {
      'left-pad': '1.0.0',
      '@koa/router': '^12',
      '@types/koa': '^2',
      '@types/koa__router': '^12',
    },
    ...peers,
  });
  assert.deepEqual(rulesFrom(pkg, workspace), []);
});

test('必装 peer 不自带类型时不报：类型由使用方自备（如 @types/react）', () => {
  const pkg = makePackage();
  const workspace = workspaceWith([['react', { name: 'react', main: './index.js' }]]);
  pkg.setManifest({
    dependencies: { 'left-pad': '1.0.0' },
    peerDependencies: { react: '>=18' },
  });
  pkg.write('dist/index.d.ts', "import type { ReactNode } from 'react';\n");
  assert.deepEqual(rulesFrom(pkg, workspace), []);
});

test('类型导入只算作被导入包的 @types 在用：没人导入的 @types 依赖、只在开发依赖里的类型导入都被拒绝', () => {
  const pkg = makePackage();
  pkg.setManifest({ dependencies: { 'left-pad': '1.0.0', '@types/nobody': '1.0.0' } });
  assert.deepEqual(rulesOf(pkg.dir), ['unused-dependency']);

  const devOnly = makePackage();
  devOnly.write('dist/index.d.ts', "import type x from 'dev-only-types';\n");
  assert.deepEqual(
    findingsOf(devOnly.dir).map(({ rule, file }) => [rule, file]),
    [['undeclared-dependency', 'dist/index.d.ts']],
  );
});

test('依赖在 workspace 里解析不到时按未确认上报，不静默通过', () => {
  const pkg = makePackage();
  pkg.write('dist/index.d.ts', "import type pad from 'left-pad';\n");
  const findings = inspectPackage(pkg.dir, EXPECTATIONS, { resolveFrom: tempDir() });
  assert.deepEqual(
    findings.map(({ rule, message }) => [rule, message]),
    [
      [
        'unresolved-type-dependency',
        '公开类型声明导入了 left-pad，但无法确认它是否自带类型（workspace 里解析不到）：请核对，或把 @types/left-pad 写进 dependencies',
      ],
    ],
  );
});

test('source map：指向包内不存在的源文件被拒绝，源文件随包发布则通过', () => {
  const pkg = makePackage();
  pkg.write('dist/index.js.map', JSON.stringify({ version: 3, sources: ['../src/index.ts'] }));
  assert.deepEqual(rulesOf(pkg.dir), ['dangling-source-map']);

  const shipped = makePackage();
  shipped.write('dist/index.js.map', JSON.stringify({ version: 3, sources: ['../src/index.ts'] }));
  shipped.setManifest({ files: ['dist', 'src', 'README.md'] });
  shipped.write('src/index.ts', 'export const value = 1;\n');
  assert.deepEqual(rulesOf(shipped.dir), []);
});

test('engines：未声明、与根不一致、下界低于 .nvmrc 都被拒绝', () => {
  const cases = [
    [{ pnpm: '>=9' }, ['engines-mismatch']],
    [{ node: '>=18', pnpm: '>=9' }, ['engines-mismatch']],
    [{ node: '>=24', pnpm: '>=8' }, ['engines-mismatch']],
    [{ node: '>=24', pnpm: '>=9' }, []],
    // 发布包不约束宿主的包管理器：不声明 pnpm 即可
    [{ node: '>=24' }, []],
  ];
  for (const [engines, expected] of cases) {
    const pkg = makePackage();
    pkg.setManifest({ engines });
    assert.deepEqual(rulesOf(pkg.dir), expected, JSON.stringify(engines));
  }
});

test('engines：没有根声明可对照时只看下界，^24 与 >=24 都覆盖基线', () => {
  const cases = [
    ['^24', []],
    ['>=24', []],
    ['^18', ['engines-mismatch']],
  ];
  for (const [node, expected] of cases) {
    const pkg = makePackage();
    pkg.setManifest({ engines: { node, pnpm: '>=9' } });
    assert.deepEqual(
      inspectPackage(pkg.dir, { nodeMajor: 24 }).map((finding) => finding.rule),
      expected,
      node,
    );
  }
});

test('engines：包与根声明一致、但下界低于 .nvmrc 时仍被拒绝', () => {
  const pkg = makePackage();
  pkg.setManifest({ engines: { node: '>=18', pnpm: '>=9' } });
  const findings = inspectPackage(pkg.dir, {
    rootEngines: { node: '>=18', pnpm: '>=9' },
    nodeMajor: 24,
  });
  assert.deepEqual(
    findings.map(({ rule, message }) => [rule, message.includes('.nvmrc 基线')]),
    [['engines-mismatch', true]],
  );
});

test('engines：根声明须覆盖 .nvmrc 与 packageManager 的主版本', () => {
  const low = inspectRootEngines({ node: '>=18', pnpm: '>=8' }, { nodeMajor: 24, pnpmMajor: 9 });
  assert.deepEqual(
    low.map(({ rule, message }) => [rule, message.includes('下界须覆盖基线')]),
    [
      ['engines-mismatch', true],
      ['engines-mismatch', true],
    ],
  );
  assert.deepEqual(
    inspectRootEngines({ node: '>=24', pnpm: '>=9' }, { nodeMajor: 24, pnpmMajor: 9 }),
    [],
  );
  assert.deepEqual(
    inspectRootEngines({}, { nodeMajor: 24, pnpmMajor: 9 }).map(({ message }) => message),
    ['根 engines.node 未声明', '根 engines.pnpm 未声明'],
  );
});

/** 带上仓库根 LICENSE 位置的核对：包内许可全文必须与它逐字一致。 */
const findingsWithRootLicense = (rootLicensePath, dir) =>
  inspectPackage(dir, { ...EXPECTATIONS, rootLicensePath });

test('发行元数据：license 缺失或不是 SPDX 标识符都被拒绝；合法标识符与表达式通过', () => {
  for (const [patch, why] of [
    [{ license: undefined }, '未声明'],
    [{ license: 'UNLICENSED' }, 'npm 的「无许可」占位'],
    [{ license: 'SEE LICENSE IN LICENSE.md' }, '不是 SPDX'],
    [{ license: 'MIT OR' }, '表达式结尾是运算符'],
    [{ license: '' }, '空串'],
  ]) {
    const pkg = makePackage();
    pkg.setManifest(patch);
    // 证明篡改生效：读回清单确认字段确实是被测的值
    const written = JSON.parse(readFileSync(join(pkg.dir, 'package.json'), 'utf8')).license;
    assert.equal(written, patch.license, why);
    assert.deepEqual(rulesOf(pkg.dir), ['license'], why);
  }
  for (const license of ['MIT', 'Apache-2.0', 'MIT OR Apache-2.0', '(MIT OR Apache-2.0)']) {
    const pkg = makePackage();
    pkg.setManifest({ license });
    assert.deepEqual(rulesOf(pkg.dir), [], license);
  }
});

test('许可全文：没有 LICENSE、LICENSE 为空、与仓库根的不一致都被拒绝；一致时通过', () => {
  const missing = makePackage();
  missing.remove('LICENSE');
  assert.equal(existsSync(join(missing.dir, 'LICENSE')), false);
  assert.deepEqual(rulesOf(missing.dir), ['license-file']);

  const empty = makePackage();
  empty.write('LICENSE', '');
  assert.equal(statSync(join(empty.dir, 'LICENSE')).size, 0);
  assert.deepEqual(rulesOf(empty.dir), ['license-file']);

  const text = readFileSync(join(makePackage().dir, 'LICENSE'), 'utf8');
  const root = tempDir();
  write(root, 'LICENSE', text);
  const same = makePackage();
  assert.equal(readFileSync(join(same.dir, 'LICENSE'), 'utf8'), text);
  assert.deepEqual(findingsWithRootLicense(join(root, 'LICENSE'), same.dir), []);

  const drifted = makePackage();
  drifted.write('LICENSE', `${text}// changed\n`);
  const driftedRules = findingsWithRootLicense(join(root, 'LICENSE'), drifted.dir);
  assert.deepEqual(
    driftedRules.map(({ rule }) => rule),
    ['license-file'],
  );
  assert.match(driftedRules[0].file, /^LICEN[SC]E/);

  const noRoot = findingsWithRootLicense(join(root, 'missing', 'LICENSE'), makePackage().dir);
  assert.deepEqual(
    noRoot.map(({ rule }) => rule),
    ['license-file'],
  );
});

test('repository 与 author：缺失、空白、形状不对都被拒绝；字符串与对象两种写法都通过', () => {
  for (const [field, patch, why] of [
    ['repository', { repository: undefined }, '未声明'],
    ['repository', { repository: '' }, '空串'],
    ['repository', { repository: { type: 'git' } }, '对象缺 url'],
    ['repository', { repository: ['git'] }, '数组'],
    ['author', { author: undefined }, '未声明'],
    ['author', { author: '   ' }, '空白'],
    ['author', { author: { email: 'a@example.com' } }, '对象缺 name'],
  ]) {
    const pkg = makePackage();
    pkg.setManifest(patch);
    // 证明篡改生效：读回清单确认字段确实是被测的值
    const written = JSON.parse(readFileSync(join(pkg.dir, 'package.json'), 'utf8'))[field];
    assert.deepEqual(written, patch[field], `${field} ${why}`);
    assert.deepEqual(rulesOf(pkg.dir), [field], `${field} ${why}`);
  }
  for (const patch of [
    { repository: 'https://example.com/fake', author: 'Someone' },
    {
      repository: { type: 'git', url: 'git+https://example.com/fake.git', directory: 'x' },
      author: { name: 'Someone', email: 'a@example.com' },
    },
  ]) {
    const pkg = makePackage();
    pkg.setManifest(patch);
    assert.deepEqual(rulesOf(pkg.dir), []);
  }
});

test('isSpdxLike：占位值、运算符开头或结尾、非字符串都不是许可', () => {
  assert.equal(isSpdxLike('MIT'), true);
  assert.equal(isSpdxLike('Apache-2.0'), true);
  for (const bad of ['OR MIT', 'MIT OR', 'UNLICENSED', 'NOASSERTION', 'AND', '', 42, null]) {
    assert.equal(isSpdxLike(bad), false, String(bad));
  }
});

test('compareDirectories：路径集合与内容都一致才算一致', () => {
  const expected = tempDir();
  const actual = tempDir();
  write(expected, 'dist/a.js', 'a\n');
  write(actual, 'dist/a.js', 'a\n');
  assert.deepEqual(compareDirectories(expected, actual), []);

  write(actual, 'dist/a.js', 'b\n');
  write(actual, 'dist/extra.js', 'x\n');
  assert.deepEqual(compareDirectories(expected, actual), [
    '内容不同：dist/a.js',
    '仅工作区 dist 存在：dist/extra.js',
  ]);

  write(expected, 'dist/gone.js', 'g\n');
  assert.deepEqual(compareDirectories(expected, actual), [
    '内容不同：dist/a.js',
    '仅解包产物存在：dist/gone.js',
    '仅工作区 dist 存在：dist/extra.js',
  ]);
});

test('files 通配与说明符解析的最小行为', () => {
  assert.equal(matchesFilesEntry('dist/a/b.js', 'dist'), true);
  assert.equal(matchesFilesEntry('distx/a.js', 'dist'), false);
  assert.equal(matchesFilesEntry('dist/a.js', '**/*.js'), true);
  assert.equal(matchesFilesEntry('dist/a.d.ts', '**/*.js'), false);
  assert.deepEqual(
    collectSpecifiers(
      "import a from \"x\";export * from'./y.js';const m = await import('z');import.meta.url;",
    ),
    ['x', './y.js', 'z'],
  );
  assert.equal(packageNameOf('@nexus-ui/core'), '@nexus-ui/core');
  assert.equal(packageNameOf('zustand/vanilla'), 'zustand');
  assert.equal(packageNameOf('react'), 'react');
});

test('加载探针：纯净入口没有副作用，并返回根入口导出清单（对照）', () => {
  const pkg = makePackage();
  pkg.write(
    'dist/probe-clean.js',
    "import { util } from './util.js';\nexport const value = util;\n",
  );
  const result = probe(pkg, 'probe-clean.js');
  assert.deepEqual(result.violations, []);
  assert.equal(result.importError, null);
  assert.deepEqual(result.exportNames, ['value']);
});

test('加载探针：import 期间的监听、定时器、输出、环境读取与 process 事件被记录', () => {
  const pkg = makePackage();
  pkg.write(
    'dist/probe-loud.js',
    [
      "import net from 'node:net';",
      'setInterval(() => {}, 1000);',
      'process.env.NEXUS_PROBE_FLAG;',
      "console.log('noise');",
      "process.on('SIGINT', () => {});",
      'net.createServer().listen(0);',
      'export const loud = true;',
    ].join('\n'),
  );
  const violations = probe(pkg, 'probe-loud.js').violations;
  const kinds = violations.map((violation) => violation.kind);
  for (const kind of ['env', 'listen', 'output', 'process-on', 'timer']) {
    assert.ok(kinds.includes(kind), `缺少 ${kind}，实际 ${[...new Set(kinds)].join(',')}`);
  }
  assert.deepEqual(
    violations.filter((violation) => violation.kind === 'env').map(({ entry }) => entry),
    ['probe-loud.js'],
  );
});

test('加载探针：依赖替包读取环境不算包自身的副作用', () => {
  const pkg = makePackage();
  pkg.write('helper/outside.js', 'export const read = () => process.env.NEXUS_PROBE_FLAG;\n');
  pkg.write(
    'dist/probe-via-dep.js',
    "import { read } from '../helper/outside.js';\nread();\nexport const viaDep = true;\n",
  );
  assert.deepEqual(probe(pkg, 'probe-via-dep.js').violations, []);
});

test('加载探针：逐模块加载能抓到根入口够不着的模块的副作用', () => {
  const pkg = makePackage();
  pkg.write('dist/quiet.js', 'export const quiet = true;\n');
  pkg.write('dist/loud.js', "console.log('side effect');\nexport const loud = true;\n");
  assert.deepEqual(probe(pkg, 'util.js', 'quiet.js').violations, []);
  assert.deepEqual(probe(pkg, 'util.js', 'quiet.js', 'loud.js').violations, [
    { kind: 'output', detail: '加载期间有输出', entry: 'loud.js' },
  ]);
});

test('加载探针：import 新增的全局属性被记录', () => {
  const pkg = makePackage();
  pkg.write(
    'dist/probe-global.js',
    'globalThis.__nexusProbeMarker = 1;\nexport const marked = true;\n',
  );
  assert.deepEqual(
    probe(pkg, 'probe-global.js').violations.map(({ kind, detail }) => [
      kind,
      detail.includes('__nexusProbeMarker'),
    ]),
    [['global', true]],
  );
});

test('加载探针：逐个 import 失败按模块上报，不影响其余模块的导出清单', () => {
  const pkg = makePackage();
  pkg.write('dist/probe-ok.js', 'export const ok = true;\n');
  pkg.write('dist/probe-bad.js', 'export const bad = window.innerWidth;\n');
  const result = probe(pkg, 'probe-ok.js', 'probe-bad.js');
  assert.equal(result.violations.length, 0);
  assert.deepEqual(
    result.importErrors.map(({ entry }) => entry),
    ['probe-bad.js'],
  );
  assert.match(result.importError, /window is not defined/);
  assert.deepEqual(result.exportNames, ['ok']);
});

test('加载探针：import 留下的句柄按增量上报，进程自身的 stdio 不计', () => {
  const pkg = makePackage();
  pkg.write(
    'dist/probe-handle.js',
    "import { watch } from 'node:fs';\nconst watcher = watch(new URL('.', import.meta.url));\nexport const watching = Boolean(watcher);\n",
  );
  const violations = probe(pkg, 'probe-handle.js').violations;
  assert.equal(violations.length, 1);
  assert.equal(violations[0].kind, 'handle');
  assert.match(violations[0].detail, /FSEventWrap/);
});

test('dist 新鲜度守卫：缺失、早于源码时拒绝出快照，新于源码时返回导出清单', async () => {
  const pkg = tempDir();
  write(pkg, 'src/index.ts', 'export const a = 1;\n');
  assert.equal(distStatus(pkg), 'missing');
  await assert.rejects(distExportKeys(pkg), /dist 不存在/);

  write(pkg, 'dist/index.js', 'export const a = 1;\n');
  const past = new Date('2020-01-01T00:00:00Z');
  utimesSync(join(pkg, 'dist', 'index.js'), past, past);
  assert.equal(distStatus(pkg), 'stale');
  await assert.rejects(distExportKeys(pkg), /dist 早于源码/);

  utimesSync(join(pkg, 'src', 'index.ts'), past, past);
  assert.equal(distStatus(pkg), 'fresh');
  assert.deepEqual(await distExportKeys(pkg), ['a']);
});
