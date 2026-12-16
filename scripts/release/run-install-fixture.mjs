#!/usr/bin/env node
/**
 * Nexus UI —— 仓外安装夹具运行器（S5.3）。
 *
 * 在仓库之外生成一个干净项目：复制 fixtures/sdk-install 模板，把当次四包 pack 成
 * tarball 放进项目，用与仓库相同版本的 pnpm 安装（四个 tarball 经 file: 依赖、包间
 * 依赖经 overrides 指向本地 tarball、`@nexus-ui` scope 指向一个连不上的 registry），
 * 再跑类型检查（NodeNext 与 Bundler 两种解析）、Vite 生产构建（并核对浏览器产物里三个
 * 前端包都在、server 不在）、夹具自己的用例（PRD §5.1，必须确实执行并通过），最后启动服务
 * 核对运行时实际加载的 Nexus 模块路径，以及宿主注册的每个 Catalog 各一次生成的完整流。
 * 每次都用全新目录，不存在同名同版本 tarball 不重读的问题；不改版本、不提交 tarball、
 * 不触碰 workspace 消费方的依赖声明。
 *
 * 目录放在 ~/.cache/nexus-ui/install-fixture 下（NEXUS_FIXTURE_HOME 可改），不放系统临时
 * 目录：macOS 的 dirhelper 会按访问时间清理 /var/folders 下的文件，pnpm 硬链接带着仓库
 * store 的旧访问时间，刚装好的 node_modules 会被它掏空（2026-12-15 实测）。
 *
 * 用法（根脚本 fixture:install 已含 pnpm build:packages）：
 *   node scripts/release/run-install-fixture.mjs            # 有问题 exit 1
 *   node scripts/release/run-install-fixture.mjs --keep     # 保留生成的项目便于排查
 *   node scripts/release/run-install-fixture.mjs --reuse <dir>   # 复用已保留的项目，跳过复制与安装
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listFiles } from './artifact-rules.mjs';
import { bundleProblems } from './bundle-markers.mjs';
import { PACKAGES, packPackages, pnpmCommand } from './pack-current.mjs';
import { distStatus } from './dist-snapshot.mjs';
import { lockfileProblems } from './local-lockfile.mjs';
import { fixtureHome, locationProblems, moduleSourceProblems } from './local-install.mjs';
import { sessionStreamProblems } from './sse-frames.mjs';

const repoRoot = resolve(fileURLToPath(import.meta.url), '../../..');
const templateDir = join(repoRoot, 'fixtures', 'sdk-install');
const MIN_NODE_MAJOR = 24;
const START_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 10_000;

function fail(message) {
  console.error(`仓外安装夹具无法进行：${message}`);
  process.exit(2);
}

function parseArgs() {
  const args = process.argv.slice(2);
  const reuseAt = args.indexOf('--reuse');
  const options = {
    keep: args.includes('--keep'),
    reuseDir: reuseAt === -1 ? null : args[reuseAt + 1],
  };
  const known = new Set(['--keep', '--reuse']);
  const unknown = args.filter((arg, index) => !known.has(arg) && index !== reuseAt + 1);
  if (unknown.length > 0 || (reuseAt !== -1 && !options.reuseDir)) {
    fail(`参数不合法：${args.join(' ')}`);
  }
  return options;
}

function run(label, command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    console.error(`✗ ${label}（exit ${result.status ?? 'signal'}）`);
    console.error(
      `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim().split('\n').slice(-25).join('\n'),
    );
    return false;
  }
  console.log(`✓ ${label}`);
  return true;
}

/**
 * 夹具自己的用例。读 TAP 汇总行：必须确实执行并通过了至少一个用例——
 * 一个用例都没跑的“通过”不算数（2026-12-15 曾因 test 目录为空而静默通过）。
 */
function runFixtureTests(appDir, pnpmBin, pnpmPrefix) {
  const result = spawnSync(pnpmBin, [...pnpmPrefix, 'run', 'test', '--silent'], {
    cwd: appDir,
    encoding: 'utf8',
  });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  const count = (label) => Number(new RegExp(`^# ${label} (\\d+)`, 'm').exec(output)?.[1] ?? NaN);
  const summary = { tests: count('tests'), pass: count('pass'), fail: count('fail') };
  const ok =
    result.status === 0 &&
    summary.tests > 0 &&
    summary.fail === 0 &&
    summary.pass === summary.tests;
  if (!ok) {
    console.error(
      `✗ 夹具用例（PRD §5.1）（exit ${result.status ?? 'signal'}；tests=${summary.tests} pass=${summary.pass} fail=${summary.fail}）`,
    );
    console.error(output.trim().split('\n').slice(-40).join('\n'));
    return null;
  }
  console.log(`✓ 夹具用例（PRD §5.1）：${summary.pass} 项通过`);
  return summary;
}

function installedModuleProblems(appDir) {
  // node_modules/@nexus-ui/* 必须都装在本项目的本地 tarball 目录里。
  return moduleSourceProblems({
    names: PACKAGES,
    nodeModulesDir: join(appDir, 'node_modules'),
    targetOf: (shortName) => {
      const link = join(appDir, 'node_modules', '@nexus-ui', shortName);
      return existsSync(link) ? link : null;
    },
  }).map((problem) => `安装后 ${problem}`);
}

/** 启动夹具服务，等它把实际监听端口打印出来；独立进程组，便于结束时整组回收。 */
function startServer(appDir) {
  const child = spawn(join(appDir, 'node_modules', '.bin', 'tsx'), ['src/server/main.ts'], {
    cwd: appDir,
    detached: true,
    env: {
      ...process.env,
      PATH: `${dirname(process.execPath)}${sep}${process.env.PATH ?? ''}`,
      PORT: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const ready = new Promise((resolveReady, reject) => {
    let output = '';
    const timer = setTimeout(
      () => reject(new Error(`服务未在 ${START_TIMEOUT_MS}ms 内监听：${output}`)),
      START_TIMEOUT_MS,
    );
    const collect = (chunk) => {
      output += chunk;
      const line = output.split('\n').find((text) => text.startsWith('{"listening"'));
      if (line) {
        clearTimeout(timer);
        resolveReady(JSON.parse(line).listening);
      }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`服务无法启动：${error.message}`));
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`服务提前退出（exit ${code}）：${output}`));
    });
  });
  return { child, ready };
}

function killGroup(child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    // 进程组已不存在：服务自己退出了。
  }
}

/** 先结束整个进程组（tsx 会再派生一个 node 子进程），等服务退出；超时则强杀。 */
async function stopServer(child) {
  if (child.exitCode !== null || child.pid === undefined) return;
  const exited = new Promise((done) => child.once('exit', done));
  killGroup(child, 'SIGTERM');
  const force = setTimeout(() => killGroup(child, 'SIGKILL'), STOP_TIMEOUT_MS);
  await exited;
  clearTimeout(force);
}

/** 浏览器产物对照已安装包的 dist：三个前端包必须在产物里，server 不能在。 */
function bundleContentProblems(appDir) {
  const assets = join(appDir, 'dist', 'assets');
  const bundle = readdirSync(assets)
    .filter((file) => file.endsWith('.js'))
    .map((file) => readFileSync(join(assets, file), 'utf8'))
    .join('\n');
  return bundleProblems({
    bundleText: bundle,
    packageTextOf: (shortName) => {
      const dist = join(appDir, 'node_modules', '@nexus-ui', shortName, 'dist');
      return existsSync(dist)
        ? listFiles(dist)
            .filter((file) => file.endsWith('.js'))
            .map((file) => readFileSync(join(dist, file), 'utf8'))
            .join('\n')
        : undefined;
    },
  });
}

/** 返回问题描述与运行时加载的模块路径（路径相对项目目录，便于留档）。 */
async function runtimeProblems(appDir, port) {
  const problems = [];
  const health = await fetch(`http://127.0.0.1:${port}/health`).then((response) => response.json());
  const paths = Object.fromEntries(
    PACKAGES.map((shortName) => {
      const url = health.modules?.[shortName];
      if (typeof url !== 'string') return [shortName, null];
      try {
        return [shortName, fileURLToPath(url)];
      } catch {
        // 不是 file URL：原样交给来源判读报错。
        return [shortName, url];
      }
    }),
  );
  problems.push(
    ...moduleSourceProblems({
      names: PACKAGES,
      nodeModulesDir: join(appDir, 'node_modules'),
      targetOf: (shortName) => paths[shortName],
    }).map((problem) => `运行时 ${problem}`),
  );
  const loaded = Object.fromEntries(
    Object.entries(paths).map(([shortName, path]) => [
      shortName,
      path === null ? null : relative(realpathSync(appDir), path),
    ]),
  );
  const page = await fetch(`http://127.0.0.1:${port}/`);
  if (page.status !== 200 || !(await page.text()).includes('id="root"')) {
    problems.push(`静态页面未正常提供（status ${page.status}）`);
  }
  // 宿主注册的每个 Catalog 都要能走完一次生成：至少一个，逐个发流核对。
  const catalogIds = health.catalogIds ?? [];
  if (!Array.isArray(catalogIds) || catalogIds.length === 0) {
    problems.push(`夹具服务应注册至少一个 Catalog，实际 ${JSON.stringify(catalogIds)}`);
    return { problems, loaded };
  }
  for (const catalogId of catalogIds) {
    const stream = await fetch(`http://127.0.0.1:${port}/api/a2ui/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ catalogId }),
    });
    if (
      stream.status !== 200 ||
      !(stream.headers.get('content-type') ?? '').startsWith('text/event-stream')
    ) {
      problems.push(
        `Catalog ${catalogId} 的生成接口应返回 200 + text/event-stream，实际 ${stream.status} ${stream.headers.get('content-type')}`,
      );
    }
    problems.push(
      ...sessionStreamProblems(await stream.text(), stream.headers.get('x-nexus-run-id')).map(
        (problem) => `Catalog ${catalogId}：${problem}`,
      ),
    );
  }
  return { problems, loaded };
}

async function main() {
  const { keep, reuseDir } = parseArgs();
  if (Number(process.versions.node.split('.')[0]) < MIN_NODE_MAJOR) {
    fail(`需要 Node ${MIN_NODE_MAJOR}+，当前 ${process.version}`);
  }
  const [pnpmBin, ...pnpmPrefix] = pnpmCommand();
  // 锁文件形状与安装行为随 pnpm 大版本变化：必须与仓库 packageManager 声明是同一版本。
  const pnpmVersion = spawnSync(pnpmBin, [...pnpmPrefix, '--version'], { encoding: 'utf8' });
  const declared = /pnpm@(\S+)/.exec(
    JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')).packageManager ?? '',
  );
  if (declared === null || pnpmVersion.stdout.trim() !== declared[1]) {
    fail(
      `安装必须用仓库声明的 pnpm@${declared?.[1] ?? '?'}，当前 ${pnpmVersion.stdout.trim() || '不可用'}：请经根脚本 pnpm fixture:install 运行`,
    );
  }
  const problems = [];
  let loaded = {};
  let appDir = reuseDir;
  let tempRoot = null;
  let tarballs = [];
  let testSummary = null;

  if (appDir) {
    console.log(`复用已生成项目：${appDir}`);
  } else {
    for (const shortName of PACKAGES) {
      const status = distStatus(join(repoRoot, 'packages', `nexus-${shortName}`));
      if (status !== 'fresh') {
        fail(
          `packages/nexus-${shortName} 的 dist ${status === 'missing' ? '不存在' : '早于源码'}：请先 pnpm build:packages`,
        );
      }
    }
    // 不用系统临时目录：macOS 的 dirhelper 会把刚装好的 node_modules 当成过期文件清掉（见 fixtureHome）。
    const home = fixtureHome();
    mkdirSync(home, { recursive: true });
    tempRoot = mkdtempSync(join(home, 'nexus-sdk-install-'));
    appDir = join(tempRoot, 'app');
    cpSync(templateDir, appDir, { recursive: true });
    problems.push(...locationProblems(appDir, repoRoot));
    // 位置本身不合格时，装与不装都说明不了问题：直接带着问题收尾。
    if (problems.length === 0) {
      tarballs = packPackages(repoRoot, join(appDir, 'tarballs'));
      const manifestPath = join(appDir, 'package.json');
      writeFileSync(
        manifestPath,
        tarballs.reduce(
          (text, item) =>
            text.replaceAll(`__TARBALL_${item.shortName}__`, item.tarball.split('/').pop()),
          readFileSync(manifestPath, 'utf8').replaceAll('__PNPM_VERSION__', declared[1]),
        ),
      );
      if (!run('pnpm install', pnpmBin, [...pnpmPrefix, 'install', '--prefer-offline'], appDir)) {
        problems.push('pnpm install 失败');
      } else {
        problems.push(...lockfileProblems(readFileSync(join(appDir, 'pnpm-lock.yaml'), 'utf8')));
        problems.push(...installedModuleProblems(appDir));
      }
    }
  }

  if (
    problems.length === 0 &&
    !run('tsc（NodeNext + Bundler）', pnpmBin, [...pnpmPrefix, 'run', 'typecheck'], appDir)
  ) {
    problems.push('夹具类型检查失败');
  }
  if (problems.length === 0) {
    if (!run('vite build', pnpmBin, [...pnpmPrefix, 'run', 'build'], appDir)) {
      problems.push('夹具构建失败');
    } else {
      problems.push(...bundleContentProblems(appDir));
    }
  }
  // 夹具自己的用例（PRD §5.1）：在仓外、只经公开入口、对当次 tarball 执行。
  if (problems.length === 0) {
    testSummary = runFixtureTests(appDir, pnpmBin, pnpmPrefix);
    if (testSummary === null) problems.push('夹具用例失败');
  }
  if (problems.length === 0) {
    const server = startServer(appDir);
    try {
      const port = await server.ready;
      const runtime = await runtimeProblems(appDir, port);
      loaded = runtime.loaded;
      problems.push(...runtime.problems);
      console.log(problems.length === 0 ? '✓ 服务启动、模块来源与生成流' : '✗ 运行验证');
    } catch (error) {
      problems.push(error.message);
    } finally {
      await stopServer(server.child);
    }
  }

  console.log(`\n仓外安装夹具 · Node ${process.version} · pnpm ${pnpmVersion.stdout.trim()}`);
  console.log(`项目目录：${appDir}`);
  for (const item of tarballs)
    console.log(`  ${item.name}@${item.version}  ${item.tarball.split('/').pop()}`);
  if (testSummary !== null) console.log(`  夹具用例：${testSummary.pass} 项通过，0 项失败`);
  for (const [shortName, path] of Object.entries(loaded)) {
    console.log(`  运行时加载 @nexus-ui/${shortName}：${path ?? '未上报'}`);
  }
  for (const problem of problems) console.error(`  ✗ ${problem}`);
  if (keep || reuseDir) {
    console.log(`项目目录已保留：${appDir}`);
  } else if (tempRoot) {
    rmSync(tempRoot, { recursive: true, force: true });
  }
  process.exitCode = problems.length === 0 ? 0 : 1;
}

main().catch((error) => fail(error.stack ?? String(error)));
