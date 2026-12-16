/** dist 相对源码的状态：未构建 / 早于源码 / 与源码一致。 */
export type DistStatus = 'missing' | 'stale' | 'fresh';

export function distStatus(packageDir: string): DistStatus;

/** 导入 dist 根入口并返回排序后的导出名；dist 缺失或早于源码时抛错。 */
export function distExportKeys(packageDir: string): Promise<string[]>;
