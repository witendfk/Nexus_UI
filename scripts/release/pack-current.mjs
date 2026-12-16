/**
 * Nexus UI —— 当次四包打包（S5.3.1）。
 *
 * 把 workspace 里已构建的四个包按各自 manifest `pnpm pack` 到指定目录，供产物检查
 * 与仓外安装夹具共用。不改版本、不提交 tarball；依赖里的 `workspace:*` 由 pnpm 在
 * 打包时改写为实际版本号。
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** 四包短名，按依赖顺序：core 最前。 */
export const PACKAGES = ['core', 'client', 'react', 'server'];

/**
 * 触发本次脚本的 pnpm（`pnpm run` 经 npm_execpath 给出）；未经 pnpm 运行时取 PATH 上的 pnpm。
 */
export function pnpmCommand() {
  const execPath = process.env.npm_execpath;
  return execPath && /\.([cm]?js)$/.test(execPath) ? [process.execPath, execPath] : ['pnpm'];
}

/**
 * 打包一个 workspace 包，返回 tarball 路径。目标目录里已有同前缀的 tarball 即报错：
 * 同名同版本的 tarball 不会被 pnpm 重读，每次打包都必须用全新目录。
 */
export function packPackage(repoRoot, shortName, destination) {
  const packageDir = join(repoRoot, 'packages', `nexus-${shortName}`);
  mkdirSync(destination, { recursive: true });
  const prefix = `nexus-ui-${shortName}-`;
  for (const name of readdirSync(destination)) {
    if (name.startsWith(prefix) && name.endsWith('.tgz')) {
      throw new Error(`目标目录已有 ${name}：每次打包请使用全新目录`);
    }
  }
  const [command, ...args] = pnpmCommand();
  execFileSync(command, [...args, 'pack', '--pack-destination', destination], {
    cwd: packageDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const tarballs = readdirSync(destination).filter((name) => name.startsWith(prefix));
  if (tarballs.length !== 1) {
    throw new Error(`nexus-${shortName} pack 后应恰有一个 tarball，实际 ${tarballs.length}`);
  }
  return join(destination, tarballs[0]);
}

/** 打包全部四包，返回 [{ shortName, name, version, tarball }]。 */
export function packPackages(repoRoot, destination) {
  return PACKAGES.map((shortName) => {
    const tarball = packPackage(repoRoot, shortName, destination);
    const match = /^nexus-ui-[a-z]+-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.tgz$/.exec(
      tarball.split('/').pop(),
    );
    return { shortName, name: `@nexus-ui/${shortName}`, version: match[1], tarball };
  });
}
