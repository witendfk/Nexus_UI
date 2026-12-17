import type { Context } from 'koa';
import { NEXUS_RUN_ID_HEADER } from '@nexus-ui/core';

export type SseEventName = 'start' | 'message' | 'error' | 'done';

/**
 * SSE 运行标识响应头（S2.5.4）。常量定义在 core（`NEXUS_RUN_ID_HEADER`），
 * server 写入、client 读取，两端按值比对，避免同一契约出现两份字面量。
 * 跨源读取须由宿主 CORS 装配显式 `Access-Control-Expose-Headers` 暴露并合并
 * 其已有暴露配置。消费者以该头与成功 `done` 关联本次运行；SDK 不提供解析
 * event id 格式猜 runId 的任何途径，按 run 查询以显式参数提交（SPEC §5.3）。
 */
export { NEXUS_RUN_ID_HEADER };

export interface PrepareSseResponseOptions {
  /**
   * 本次运行标识。提供时写入 `NEXUS_RUN_ID_HEADER`；必须是已在运行准备阶段
   * 分配的非空不可变 ID，且不得晚于 `flushHeaders`（由调用方在本函数内一并完成）。
   */
  runId?: string;
}

/** 将一个事件格式化为符合 SSE 规范的帧。 */
export function formatSseEvent(event: SseEventName, data: unknown, id?: string): string {
  const lines = [`event: ${event}`];
  if (id !== undefined) lines.push(`id: ${id}`);
  lines.push(`data: ${JSON.stringify(data)}`);
  return `${lines.join('\n')}\n\n`;
}

/**
 * SSE 响应必需的头（Koa 与原生 http 发送层共用）；代理链路不做响应缓冲。
 * 运行标识头与其余响应头同批给出，不晚于响应头发出。
 */
export function sseResponseHeaders(options?: PrepareSseResponseOptions): Record<string, string> {
  const runId = options?.runId;
  if (runId !== undefined && (typeof runId !== 'string' || runId === '')) {
    // 先于任何响应头写入显式报错，不留半占用的 SSE 响应。
    throw new Error('SSE 运行标识头必须是非空字符串（运行准备阶段分配的 runId）');
  }
  return {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...(runId === undefined ? {} : { [NEXUS_RUN_ID_HEADER]: runId }),
  };
}

/** Koa 版：把同一批头交给 `ctx.set`，由 Koa 在 `respond()` 时写出。 */
export function prepareSseResponse(ctx: Context, options?: PrepareSseResponseOptions): void {
  const headers = sseResponseHeaders(options);
  ctx.status = 200;
  for (const [name, value] of Object.entries(headers)) ctx.set(name, value);
}
