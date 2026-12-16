/**
 * Nexus UI —— 仓外安装后的模块来源判读（S5.3.3 / S5.3.5）。
 *
 * 回答“装上的、运行时加载的，到底是不是本项目里的本地 tarball”：落点取 realpath 后
 * 必须在夹具自己的 node_modules 里，且目录名带 `file+tarballs`（pnpm 对 file: tarball
 * 的虚拟目录命名；registry 安装的目录是 `@nexus-ui+core@0.1.0`）。
 *
 * 两边都先取 realpath 再比较：macOS 临时目录的 /var 是 /private/var 的符号链接，
 * 按原样比较前缀会把所有问题漏成 0 违规（AGENTS.md 工程 SOP 27）。
 */
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCAL_TARBALL_DIR = 'file+tarballs';

/**
 * @param {object} options
 * @param {readonly string[]} options.names 包短名列表。
 * @param {string} options.nodeModulesDir 夹具的 node_modules 目录。
 * @param {(name: string) => string | null | undefined} options.targetOf 每个包的实际落点
 *   （文件系统路径或 file:// URL）；null/undefined 表示缺失。
 * @returns {string[]} 问题描述；空数组即通过。
 */
export function moduleSourceProblems({ names, nodeModulesDir, targetOf }) {
  let nodeModules;
  try {
    nodeModules = realpathSync(nodeModulesDir);
  } catch {
    return [`node_modules 不存在：${nodeModulesDir}`];
  }
  const problems = [];
  for (const name of names) {
    const label = `@nexus-ui/${name}`;
    const target = targetOf(name);
    if (target === null || target === undefined) {
      problems.push(`${label} 缺失`);
      continue;
    }
    let real;
    try {
      real = realpathSync(target.startsWith('file:') ? fileURLToPath(target) : target);
    } catch {
      problems.push(`${label} 的落点不存在：${target}`);
      continue;
    }
    if (!real.startsWith(`${nodeModules}${sep}`)) {
      problems.push(`${label} 落在夹具的 node_modules 之外：${target}`);
      continue;
    }
    if (!real.includes(LOCAL_TARBALL_DIR)) {
      problems.push(`${label} 不是本地 tarball 安装：${target}`);
    }
  }
  return problems;
}

/**
 * 夹具工作目录的父目录。刻意不用系统临时目录（os.tmpdir()）：macOS 的 dirhelper 会定期
 * 清理 /var/folders/<用户>/T 下访问时间超过 3 天的文件，判定看的是 inode 的访问时间；pnpm 以
 * 硬链接安装，文件的访问时间是 store 里那一份的旧时间，于是刚装好的 node_modules 会被
 * 掏空（2026-12-15 实测两次：运行结束后数十秒内 4563 个文件只剩 1925 个，留下的都是
 * 被 tsc 或测试读过、访问时间较新的文件）。NEXUS_FIXTURE_HOME 可指定别的位置。
 */
export function fixtureHome(env = process.env) {
  const override = env.NEXUS_FIXTURE_HOME?.trim();
  return override ? resolve(override) : join(homedir(), '.cache', 'nexus-ui', 'install-fixture');
}

/**
 * 夹具目录必须真的“仓外、干净”：不在仓库目录内，且任何上级目录都没有 node_modules
 * （Node 解析裸包名时逐级向上找；上级有的话 import 可能越出夹具自己的安装而不被发现）。
 * @returns {string[]} 问题描述；空数组即通过。
 */
export function locationProblems(appDir, repoRoot) {
  const problems = [];
  const app = realpathSync(appDir);
  const repo = realpathSync(repoRoot);
  if (app === repo || app.startsWith(`${repo}${sep}`)) {
    problems.push(`夹具目录在仓库目录内，不算仓外安装：${app}`);
  }
  for (let dir = dirname(app); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'node_modules'))) {
      problems.push(`夹具的上级目录有 node_modules，模块解析可能越出夹具：${dir}`);
    }
    if (dirname(dir) === dir) break;
  }
  return problems;
}
