/**
 * Nexus UI —— 构建产物快照辅助（S5.2.6）。
 *
 * 包内公开 API 测试用它对 dist 根入口做与源码相同的导出清单断言，并在 dist 缺失或
 * 早于源码时显式失败：防止拿陈旧产物当证据。
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

function newestMtime(dir) {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const mtime = entry.isDirectory() ? newestMtime(full) : statSync(full).mtimeMs;
    if (mtime > newest) newest = mtime;
  }
  return newest;
}

/** dist 相对源码的状态：missing（未构建）/ stale（早于源码）/ fresh。 */
export function distStatus(packageDir) {
  const entry = join(packageDir, 'dist', 'index.js');
  if (!existsSync(entry)) return 'missing';
  const srcDir = join(packageDir, 'src');
  return existsSync(srcDir) && newestMtime(srcDir) > statSync(entry).mtimeMs ? 'stale' : 'fresh';
}

/** 导入 dist 根入口并返回排序后的导出名；dist 缺失或早于源码时抛错。 */
export async function distExportKeys(packageDir) {
  const status = distStatus(packageDir);
  if (status !== 'fresh') {
    throw new Error(
      `dist ${status === 'missing' ? '不存在' : '早于源码'}：请先按当前源码构建本包（pnpm build）再跑测试`,
    );
  }
  const namespace = await import(pathToFileURL(join(packageDir, 'dist', 'index.js')).href);
  return Object.keys(namespace).sort();
}
