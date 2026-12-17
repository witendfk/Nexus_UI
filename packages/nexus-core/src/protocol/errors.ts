/**
 * 对外错误消息（S6.4）。
 *
 * 官方 A2UI v0.9 规定渲染端把校验失败回给 Agent 的 `error` 消息：
 * `{ version, error: { code, surfaceId, path, message } }`。内核的错误记录
 * `A2UIError` 面向本地回调；要发给 Agent 时经 `toA2UIErrorMessage` 转换，
 * 分类到错误码的规则与官方 `mapErrorToRendererMessage` 一致，全仓只在这里定义。
 */
import { PROTOCOL_VERSION } from './types.js';
import type { A2UIError, A2UIErrorCategory } from './types.js';

/** 官方 `error` 消息的 `error` 对象。`VALIDATION_FAILED` 必带 `path`，其余错误码可以省略。 */
export interface A2UIErrorDetail {
  readonly code: string;
  readonly surfaceId: string;
  readonly path?: string;
  readonly message: string;
}

/** 官方 client-to-server `error` 消息：校验失败时渲染端回给 Agent，供其自纠。 */
export interface A2UIErrorMessage {
  readonly version: typeof PROTOCOL_VERSION;
  readonly error: A2UIErrorDetail;
}

/** 分类到官方错误码。 */
const CATEGORY_CODES: Readonly<Record<A2UIErrorCategory, string>> = {
  validation: 'VALIDATION_FAILED',
  integrity: 'INTEGRITY_ERROR',
  recursion: 'RECURSION_LIMIT_EXCEEDED',
  catalog: 'CATALOG_NOT_FOUND',
};

function isPointer(path: unknown): path is string {
  return typeof path === 'string' && path.startsWith('/');
}

/**
 * 没有分类时按边界码推断：生命周期问题归 `INTEGRITY_ERROR`，Policy 拒绝沿用自身码
 * （官方通用错误允许 `VALIDATION_FAILED` 以外的任意码），其余消息校验归 `VALIDATION_FAILED`。
 */
function resolveCode(error: A2UIError): string {
  if (error.category !== undefined) return CATEGORY_CODES[error.category];
  if (error.code === 'POLICY_REJECTED') return 'POLICY_REJECTED';
  return error.code === 'LIFECYCLE_INVALID' ? 'INTEGRITY_ERROR' : 'VALIDATION_FAILED';
}

/**
 * 把内核错误记录转成官方 `error` 消息。`fallbackSurfaceId` 在记录本身没有
 * surfaceId 时使用（官方在信封字段非法时取上下文里的 surface，缺省为空串）。
 */
export function toA2UIErrorMessage(error: A2UIError, fallbackSurfaceId = ''): A2UIErrorMessage {
  const code = resolveCode(error);
  const path = isPointer(error.path) ? error.path : undefined;
  return {
    version: PROTOCOL_VERSION,
    error: {
      code,
      surfaceId: typeof error.surfaceId === 'string' ? error.surfaceId : fallbackSurfaceId,
      ...(path !== undefined ? { path } : code === 'VALIDATION_FAILED' ? { path: '/' } : {}),
      message: error.message,
    },
  };
}

/** JSON Pointer 的段转义（RFC 6901）：`~` → `~0`，`/` → `~1`。 */
export function escapePointerToken(token: string | number): string {
  return String(token).replace(/~/g, '~0').replace(/\//g, '~1');
}

/** 把若干段拼成以 `/` 开头的 JSON Pointer。 */
export function jsonPointer(...tokens: readonly (string | number)[]): string {
  return tokens.map((token) => `/${escapePointerToken(token)}`).join('');
}

/**
 * Catalog 诊断的逻辑路径（`ComponentType.prop.path[0]`、`theme.primaryColor`）转成
 * 载荷内的 JSON Pointer，去掉前 `drop` 段（组件类型名、`theme` 前缀不属于载荷内的位置）。
 * 形状不符或去掉后没有剩余段时返回 undefined——调用方退回到组件级的位置。
 */
export function diagnosticPathToPointer(path: string, drop = 0): string | undefined {
  const tokens: string[] = [];
  for (const segment of path.split('.')) {
    const match = /^([^[.]+)((?:\[\d+\])*)$/.exec(segment);
    if (!match) return undefined;
    tokens.push(match[1]);
    for (const index of match[2].matchAll(/\[(\d+)\]/g)) tokens.push(index[1]);
  }
  return tokens.length > drop ? jsonPointer(...tokens.slice(drop)) : undefined;
}
