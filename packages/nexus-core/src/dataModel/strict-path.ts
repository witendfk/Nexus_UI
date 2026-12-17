import {
  DataModelResourceLimitError,
  canonicalDataPath,
  isArrayIndexSegment,
  isUnsafeSegment,
  isValidDataPath,
  parseDataPath,
} from './index.js';

/**
 * Absolute RFC 6901 input path. Document-root aliases are excluded for input bindings.
 * 返回规范形：空段丢弃（`/a/` 与 `/a` 是同一路径），白名单按规范形比较。
 */
export function normalizeJsonPointer(path: string): string {
  const notAbsolute = '输入路径必须是绝对 JSON Pointer，拒绝空串根指针与 /';
  if (typeof path !== 'string' || !path.startsWith('/') || path === '/') {
    throw new Error(notAbsolute);
  }
  if (!isValidDataPath(path)) throw new Error(`JSON Pointer 非法转义: ${path}`);
  const canonical = canonicalDataPath(path);
  if (canonical === '/') throw new Error(notAbsolute);
  if (parseDataPath(canonical).some(isUnsafeSegment)) {
    throw new Error(`JSON Pointer 含保留段: ${path}`);
  }
  return canonical;
}

function segments(path: string): string[] {
  return parseDataPath(normalizeJsonPointer(path));
}

function container(value: unknown): value is Record<string, unknown> | unknown[] {
  if (Array.isArray(value)) return true;
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function keyOf(value: Record<string, unknown> | unknown[], segment: string): string | number {
  if (!Array.isArray(value)) return segment;
  if (!isArrayIndexSegment(segment) || Number(segment) >= 0xffffffff) {
    throw new Error(`数组下标必须是规范十进制索引: ${segment}`);
  }
  return Number(segment);
}

export function getStrictPath(model: unknown, path: string): unknown {
  let value = model;
  for (const segment of segments(path)) {
    if (value === undefined || value === null) return undefined;
    if (!container(value)) throw new Error(`路径中间节点不是容器: ${path}`);
    const key = keyOf(value, segment);
    value = Object.prototype.hasOwnProperty.call(value, key)
      ? (value as Record<string | number, unknown>)[key]
      : undefined;
  }
  return value;
}

/** Immutable input write; array addressing is validated against the actual container. */
export function setStrictPath(model: unknown, path: string, input: unknown): unknown {
  const parts = segments(path);
  const write = (value: unknown, index: number): unknown => {
    const current = value === undefined || value === null ? {} : value;
    if (!container(current)) throw new Error(`路径中间节点不是容器: ${path}`);
    const segment = parts[index] as string;
    const key = keyOf(current, segment);
    // 数组容器只允许修改界内元素或在末尾紧凑追加（key === length）：越界跳写
    //（会造稀疏空洞）显式拒绝（S4.0 资源边界；server 准入 inputWrites 与本地
    // 输入写回共用本路径）。
    if (Array.isArray(current) && typeof key === 'number' && key > current.length) {
      throw new DataModelResourceLimitError(
        `数组下标越界: ${path}（下标 ${key}，当前长度 ${current.length}）`,
      );
    }
    const result = (Array.isArray(current) ? [...current] : { ...current }) as Record<
      string | number,
      unknown
    >;
    const child = Object.prototype.hasOwnProperty.call(current, key)
      ? (current as Record<string | number, unknown>)[key]
      : undefined;
    result[key] = index === parts.length - 1 ? input : write(child, index + 1);
    return result;
  };
  return write(model, 0);
}
