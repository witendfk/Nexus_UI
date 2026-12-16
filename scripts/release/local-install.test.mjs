/**
 * moduleSourceProblems 的证伪测试（S5.3.3 / S5.3.5）：用临时目录搭出真实的 pnpm 目录形状
 * （.pnpm 虚拟目录 + 符号链接），先证明合法落点通过，再逐项换成“指向仓库源码”“registry
 * 目录”“前缀相同的兄弟目录”“悬空链接”“缺失”，确认判读确实报出来。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { fixtureHome, locationProblems, moduleSourceProblems } from './local-install.mjs';

const NAMES = ['core', 'server'];
const CORE_DIR = '@nexus-ui+core@file+tarballs+nexus-ui-core-0.1.0.tgz';
const SERVER_DIR = '@nexus-ui+server@file+tarballs+nexus-ui-server-0.1.0.tgz';

/**
 * 搭一个 pnpm 形状的最小安装：
 *   <root>/node_modules/@nexus-ui/<name> → .pnpm/<virtualDir>/node_modules/@nexus-ui/<name>（目录符号链接）
 * 传 `dangling` 时建完链接再删掉目标目录（卸载后的悬空形状）。
 */
function install(root, virtualDir, name, { dangling = false } = {}) {
  const target = join(root, 'node_modules', '.pnpm', virtualDir, 'node_modules', '@nexus-ui', name);
  mkdirSync(join(target, 'dist'), { recursive: true });
  const entry = join(target, 'dist', 'index.js');
  writeFileSync(entry, '');
  const link = join(root, 'node_modules', '@nexus-ui', name);
  symlinkSync(target, link);
  if (dangling) rmSync(target, { recursive: true, force: true });
  return { link, entry };
}

function writeFile(path) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, '');
  return path;
}

/** 空的临时根（不建任何东西），用完即删。 */
function tempDir(context) {
  const root = mkdtempSync(join(tmpdir(), 'nexus-module-source-'));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function setup(context) {
  const root = tempDir(context);
  mkdirSync(join(root, 'node_modules', '@nexus-ui'), { recursive: true });
  return root;
}

const nodeModules = (root) => join(root, 'node_modules');

test('安装后的目录链接与运行时加载的入口文件（含 file:// URL）都通过', (context) => {
  const root = setup(context);
  const core = install(root, CORE_DIR, 'core');
  const server = install(root, SERVER_DIR, 'server');
  const byName = { core, server };
  assert.deepEqual(
    moduleSourceProblems({
      names: NAMES,
      nodeModulesDir: nodeModules(root),
      targetOf: (name) => byName[name].link,
    }),
    [],
  );
  assert.deepEqual(
    moduleSourceProblems({
      names: NAMES,
      nodeModulesDir: nodeModules(root),
      targetOf: (name) => pathToFileURL(byName[name].entry).href,
    }),
    [],
  );
});

test('两边都经符号链接访问（/var → /private/var 的形状）：取 realpath 后通过', (context) => {
  const root = setup(context);
  const core = install(root, CORE_DIR, 'core');
  const server = install(root, SERVER_DIR, 'server');
  const alias = join(root, 'alias');
  symlinkSync(root, alias);
  const viaAlias = (file) => join(alias, file.slice(root.length + 1));
  assert.deepEqual(
    moduleSourceProblems({
      names: NAMES,
      nodeModulesDir: join(alias, 'node_modules'),
      targetOf: (name) => viaAlias((name === 'core' ? core : server).link),
    }),
    [],
  );
});

test('只有一边经符号链接：两个方向都通过', (context) => {
  const root = setup(context);
  const core = install(root, CORE_DIR, 'core');
  const server = install(root, SERVER_DIR, 'server');
  const byName = { core, server };
  const alias = join(root, 'alias');
  symlinkSync(root, alias);
  const targets = (name) => byName[name].link;
  assert.deepEqual(
    moduleSourceProblems({
      names: NAMES,
      nodeModulesDir: join(alias, 'node_modules'),
      targetOf: targets,
    }),
    [],
  );
  assert.deepEqual(
    moduleSourceProblems({
      names: NAMES,
      nodeModulesDir: nodeModules(root),
      targetOf: (name) => join(alias, targets(name).slice(root.length + 1)),
    }),
    [],
  );
});

test('链接指向夹具之外（例如指回仓库的 packages/*/dist）：报出', (context) => {
  const root = setup(context);
  const server = install(root, SERVER_DIR, 'server');
  const outside = writeFile(join(root, 'elsewhere', 'packages', 'nexus-core', 'dist', 'index.js'));
  assert.deepEqual(
    moduleSourceProblems({
      names: NAMES,
      nodeModulesDir: nodeModules(root),
      targetOf: (name) => (name === 'core' ? outside : server.link),
    }),
    [`@nexus-ui/core 落在夹具的 node_modules 之外：${outside}`],
  );
});

test('名字以 node_modules 开头的兄弟目录不算在本项目内（纯字符串前缀比较会漏成通过）', (context) => {
  const root = setup(context);
  const core = install(root, CORE_DIR, 'core');
  const sibling = writeFile(
    join(
      root,
      'node_modules-other',
      '.pnpm',
      SERVER_DIR,
      'node_modules',
      '@nexus-ui',
      'server',
      'dist',
      'index.js',
    ),
  );
  assert.ok(
    sibling.startsWith(nodeModules(root)),
    '反例前提：兄弟目录与本项目 node_modules 的路径是字符串前缀关系',
  );
  assert.deepEqual(
    moduleSourceProblems({
      names: NAMES,
      nodeModulesDir: nodeModules(root),
      targetOf: (name) => (name === 'core' ? core.link : sibling),
    }),
    [`@nexus-ui/server 落在夹具的 node_modules 之外：${sibling}`],
  );
});

test('装在 node_modules 里但来自 registry（目录名没有 file+tarballs）：报出', (context) => {
  const root = setup(context);
  const core = install(root, '@nexus-ui+core@0.1.0', 'core');
  assert.deepEqual(
    moduleSourceProblems({
      names: ['core'],
      nodeModulesDir: nodeModules(root),
      targetOf: () => core.link,
    }),
    [`@nexus-ui/core 不是本地 tarball 安装：${core.link}`],
  );
});

test('悬空链接（目标已被删除）：报落点不存在，不因链接本身还在而通过', (context) => {
  const root = setup(context);
  const core = install(root, CORE_DIR, 'core', { dangling: true });
  const server = install(root, SERVER_DIR, 'server');
  assert.deepEqual(
    moduleSourceProblems({
      names: NAMES,
      nodeModulesDir: nodeModules(root),
      targetOf: (name) => (name === 'core' ? core.link : server.link),
    }),
    [`@nexus-ui/core 的落点不存在：${core.link}`],
  );
});

test('缺失、落点不存在、node_modules 不存在：分别报出', (context) => {
  const root = setup(context);
  const core = install(root, CORE_DIR, 'core');
  assert.deepEqual(
    moduleSourceProblems({
      names: NAMES,
      nodeModulesDir: nodeModules(root),
      targetOf: (name) => (name === 'core' ? core.link : null),
    }),
    ['@nexus-ui/server 缺失'],
  );
  const missing = join(root, 'node_modules', '@nexus-ui', 'missing');
  assert.deepEqual(
    moduleSourceProblems({
      names: ['core'],
      nodeModulesDir: nodeModules(root),
      targetOf: () => missing,
    }),
    [`@nexus-ui/core 的落点不存在：${missing}`],
  );
  const absent = join(root, 'absent');
  assert.deepEqual(
    moduleSourceProblems({ names: ['core'], nodeModulesDir: absent, targetOf: () => core.link }),
    [`node_modules 不存在：${absent}`],
  );
});

test('夹具工作目录不落在系统临时目录里；环境变量可覆盖，空白值按未设置处理', () => {
  const fallback = fixtureHome({});
  assert.equal(fixtureHome(), fallback, '未设置环境变量时的默认值是确定的');
  assert.ok(fallback.endsWith(join('.cache', 'nexus-ui', 'install-fixture')), fallback);
  assert.ok(
    !resolve(fallback).startsWith(`${resolve(tmpdir())}${sep}`),
    `默认位置不能落在系统临时目录里：${fallback}`,
  );
  assert.equal(fixtureHome({ NEXUS_FIXTURE_HOME: '/elsewhere/fixture' }), '/elsewhere/fixture');
  assert.equal(fixtureHome({ NEXUS_FIXTURE_HOME: '   ' }), fallback);
});

test('夹具位置：仓外且上级没有 node_modules 才通过；在仓库内或上级有 node_modules 都报出', (context) => {
  // 不能用 setup()：它会建 node_modules，而本测试要的恰恰是一个“上级没有 node_modules”的干净根。
  const root = tempDir(context);
  const repo = join(root, 'repo');
  mkdirSync(repo);
  mkdirSync(join(root, 'elsewhere', 'nexus-sdk-install-x', 'app'), { recursive: true });
  // 前提：仓库的祖先目录里没有 node_modules，否则这个对照本身不成立。
  assert.deepEqual(
    locationProblems(join(root, 'elsewhere', 'nexus-sdk-install-x', 'app'), repo),
    [],
  );

  const inside = join(repo, '.fixture', 'app');
  mkdirSync(inside, { recursive: true });
  assert.deepEqual(locationProblems(inside, repo), [
    `夹具目录在仓库目录内，不算仓外安装：${realpathSync(inside)}`,
  ]);

  // 上级出现 node_modules：Node 解析裸包名会逐级向上找，import 可能越出夹具。
  mkdirSync(join(root, 'elsewhere', 'node_modules'));
  const problems = locationProblems(join(root, 'elsewhere', 'nexus-sdk-install-x', 'app'), repo);
  assert.deepEqual(problems, [
    `夹具的上级目录有 node_modules，模块解析可能越出夹具：${realpathSync(join(root, 'elsewhere'))}`,
  ]);
});
