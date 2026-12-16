/**
 * Nexus UI —— 仓外安装的锁文件判读（S5.3.3）。
 *
 * 只读 pnpm-lock.yaml 文本，回答两个问题：
 * 1. 每个 @nexus-ui 包是否都解析到本地 tarball（file:tarballs/…），没有任何 registry 来源；
 * 2. 每个包是否只有一个解析结果（packages 与 snapshots 各一条）——同一个包装成两份时
 *    core 会出现双实例，宿主构造的 CatalogRegistry 与 server 内部校验用的不是同一个类。
 */
import { PACKAGES } from './pack-current.mjs';

/** 本地 tarball 的两种写法：importer/overrides 的 `file:./tarballs/x.tgz`、包键与依赖引用的 `file:tarballs/x.tgz`。 */
const LOCAL_TARBALL = /file:(?:\.\/)?tarballs\//;
/** importer 依赖块里的包名行：包名与解析结果分三行书写（包名 / specifier / version）。 */
const IMPORTER_DEPENDENCY = /^ {6}'@nexus-ui\/[a-z]+':$/;
/** packages/snapshots 段里的包键：两格缩进的 `  '@nexus-ui/<name>@<解析结果>':`，后可跟 ` {}` 或 peer 后缀。 */
const PACKAGE_KEY = /^ {2}'@nexus-ui\/([a-z]+)@[^']*':/;

/** @returns {string[]} 问题描述；空数组即通过。 */
export function lockfileProblems(lockfileText) {
  const lines = lockfileText.split('\n');
  const problems = [];
  const counts = Object.fromEntries(PACKAGES.map((name) => [name, { packages: 0, snapshots: 0 }]));
  let section = '';
  for (const [index, line] of lines.entries()) {
    if (/^\S[^:]*:$/.test(line)) section = line.slice(0, -1);
    if (!line.includes('@nexus-ui/')) continue;
    if (IMPORTER_DEPENDENCY.test(line)) {
      const version = lines[index + 2] ?? '';
      if (!/^ {8}version: /.test(version) || !LOCAL_TARBALL.test(version)) {
        problems.push(
          `importer 的 @nexus-ui 解析结果不是本地 tarball：${version.trim() || '（缺 version 行）'}`,
        );
      }
      continue;
    }
    // 包键、依赖引用与 overrides 都把解析结果写在同一行。
    if (!LOCAL_TARBALL.test(line)) {
      problems.push(`锁文件把 @nexus-ui 解析到了非本地来源：${line.trim()}`);
    }
    const name = PACKAGE_KEY.exec(line)?.[1];
    if (
      name !== undefined &&
      name in counts &&
      (section === 'packages' || section === 'snapshots')
    ) {
      counts[name][section] += 1;
    }
  }
  for (const [name, { packages, snapshots }] of Object.entries(counts)) {
    if (packages !== 1 || snapshots !== 1) {
      problems.push(
        `锁文件里 @nexus-ui/${name} 应只有一个解析结果（packages/snapshots 各 1），实际 ${packages}/${snapshots}`,
      );
    }
  }
  return problems;
}
