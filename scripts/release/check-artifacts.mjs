#!/usr/bin/env node
/**
 * Nexus UI —— 发行产物检查（S5.0 起，S5.2.5 加逐模块探针）。
 *
 * 把当次四包 pnpm pack 到仓外临时目录，只看解包后的产物：清单、入口、原生可解析性、
 * 依赖声明、source map、engines、加载声明、发行元数据（许可、许可全文、仓库与作者），
 * 以及 dist 内每个模块在 Node 下的加载副作用。
 * 不改版本、不提交 tarball、不触碰 workspace 消费方的依赖声明。
 *
 * 用法：
 *   node scripts/release/check-artifacts.mjs          # 人类可读，有问题 exit 1
 *   node scripts/release/check-artifacts.mjs --json   # 机器可读（列出全部问题）
 *   node scripts/release/check-artifacts.mjs --keep   # 保留临时目录便于排查
 *
 * 产物须先按当前源码构建（根脚本 release:check 已包含 pnpm build:packages）。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compareDirectories,
  inspectPackage,
  inspectRootEngines,
  isSpdxLike,
  listFiles,
} from './artifact-rules.mjs';
import { checkLoadSideEffects } from './load-probe.mjs';
import { PACKAGES, packPackage } from './pack-current.mjs';

const MIN_NODE_MAJOR = 24;
/** 人类可读输出里每条规则最多展开的样例数。 */
const EXAMPLES_PER_RULE = 3;

const repoRoot = resolve(fileURLToPath(import.meta.url), '../../..');

function fail(message) {
  console.error(`产物检查无法进行：${message}`);
  process.exit(2);
}

/** 把一个 workspace 包 pack 到临时目录并解包，返回解包目录。 */
function packAndExtract(shortName, destination) {
  const tarball = packPackage(repoRoot, shortName, join(destination, 'tarballs'));
  const extracted = join(destination, 'extracted');
  mkdirSync(extracted);
  execFileSync('tar', ['-xzf', tarball, '-C', extracted, '--strip-components', '1']);
  return extracted;
}

/** dist 内全部模块，根入口排最前：先让它把可达模块全部初始化，其余模块逐个补加载。 */
function distEntryPaths(workspaceDist) {
  return listFiles(workspaceDist)
    .filter((file) => file.endsWith('.js'))
    .sort((a, b) => (a === 'index.js' ? -1 : b === 'index.js' ? 1 : a.localeCompare(b)))
    .map((file) => join(workspaceDist, file));
}

function printFindings(findings) {
  const byRule = new Map();
  for (const finding of findings) {
    const group = byRule.get(finding.rule) ?? [];
    group.push(finding);
    byRule.set(finding.rule, group);
  }
  for (const [rule, group] of byRule) {
    console.log(`  - ${rule} ×${group.length}`);
    for (const finding of group.slice(0, EXAMPLES_PER_RULE)) {
      console.log(`      ${finding.file ? `${finding.file}  ` : ''}${finding.message}`);
    }
  }
}

function summarize(report) {
  console.log(`Nexus 产物检查 · Node ${process.version} · ${report.packages.length} 个包`);
  if (report.rootFindings.length > 0) {
    console.log(`根 package.json：${report.rootFindings.length} 项问题`);
    printFindings(report.rootFindings);
  }
  for (const pkg of report.packages) {
    console.log(`${pkg.name}@${pkg.version}：${pkg.findings.length} 项问题`);
    printFindings(pkg.findings);
  }
}

function main() {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const keep = args.includes('--keep');
  const unknown = args.filter((arg) => !['--json', '--keep'].includes(arg));
  if (unknown.length > 0) fail(`未知参数 ${unknown.join(' ')}`);
  if (Number(process.versions.node.split('.')[0]) < MIN_NODE_MAJOR) {
    fail(`需要 Node ${MIN_NODE_MAJOR}+，当前 ${process.version}`);
  }

  const rootManifest = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  const nodeMajor = Number(readFileSync(join(repoRoot, '.nvmrc'), 'utf8').trim());
  const pnpmMatch = /pnpm@(\d+)/.exec(rootManifest.packageManager ?? '');
  const pnpmMajor = pnpmMatch === null ? undefined : Number(pnpmMatch[1]);
  const expectations = {
    rootEngines: rootManifest.engines ?? {},
    nodeMajor,
    rootLicensePath: join(repoRoot, 'LICENSE'),
  };
  const rootFindings = inspectRootEngines(rootManifest.engines, { nodeMajor, pnpmMajor });
  if (!isSpdxLike(rootManifest.license)) {
    rootFindings.push({
      rule: 'license',
      message: '根 package.json 的 license 须是 SPDX 许可标识符',
    });
  }
  if (!existsSync(expectations.rootLicensePath)) {
    rootFindings.push({ rule: 'license-file', message: '仓库根没有 LICENSE' });
  }
  const tempRoot = mkdtempSync(join(tmpdir(), 'nexus-artifacts-'));

  try {
    const packages = PACKAGES.map((shortName) => {
      const extracted = packAndExtract(shortName, join(tempRoot, shortName));
      const workspacePackage = join(repoRoot, 'packages', `nexus-${shortName}`);
      const workspaceDist = join(workspacePackage, 'dist');
      const manifest = JSON.parse(readFileSync(join(extracted, 'package.json'), 'utf8'));
      const findings = inspectPackage(extracted, expectations, { resolveFrom: workspacePackage });
      // 加载探针跑在工作区 dist 上（依赖可解析）；先证明它与解包产物逐文件一致。
      for (const diff of compareDirectories(join(extracted, 'dist'), workspaceDist)) {
        findings.push({ rule: 'tarball-stale', message: diff });
      }
      if (!existsSync(join(workspaceDist, 'index.js'))) {
        return { name: manifest.name, version: manifest.version, findings, exportNames: [] };
      }
      const load = checkLoadSideEffects({
        entryPaths: distEntryPaths(workspaceDist),
        packageRoot: workspaceDist,
      });
      for (const failure of load.importErrors) {
        findings.push({
          rule: 'load-side-effect',
          message: `import 失败：${failure.error}`,
          file: failure.entry,
        });
      }
      for (const violation of load.violations) {
        findings.push({
          rule: 'load-side-effect',
          message: `${violation.kind}：${violation.detail}`,
          ...(violation.entry ? { file: violation.entry } : {}),
        });
      }
      return {
        name: manifest.name,
        version: manifest.version,
        findings,
        exportNames: load.exportNames,
      };
    });
    const report = {
      node: process.version,
      nodeMajor,
      rootEngines: expectations.rootEngines,
      rootFindings,
      packages,
      total: rootFindings.length + packages.reduce((sum, pkg) => sum + pkg.findings.length, 0),
    };
    if (json) console.log(JSON.stringify(report, null, 2));
    else {
      summarize(report);
      console.log(report.total === 0 ? '产物检查通过' : `共 ${report.total} 项问题`);
    }
    process.exitCode = report.total === 0 ? 0 : 1;
  } finally {
    if (keep) console.error(`临时目录保留：${tempRoot}`);
    else rmSync(tempRoot, { recursive: true, force: true });
  }
}

main();
