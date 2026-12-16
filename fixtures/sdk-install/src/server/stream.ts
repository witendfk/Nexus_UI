/**
 * Session v1 事件 → SSE 帧。与 SDK 的 Koa 发送层（`sendAgentRun`）同一帧格式：
 *   event: <start|message|done|error>
 *   id: <runId>:<start|序号|done|error>
 *   data: <JSON>（start 为整个事件、message 为事件里的消息、done 为提交结果）
 *
 * 原生 http 服务与进程内 transport 共用它：帧格式只在这一处定义。
 */
import type { RuntimeRunHandle } from '@nexus-ui/server';
import type { SseFrame } from '@nexus-ui/client';

/** 测试可注入的宿主侧故障：模拟传输层把流截断（服务端状态不受影响）。 */
export interface StreamFaults {
  /** 不向客户端写出 done 帧：流以 EOF 结束但没有终态。 */
  dropDoneFrame?: boolean;
}

export async function* sessionFrames(
  run: RuntimeRunHandle,
  faults: StreamFaults = {},
): AsyncGenerator<SseFrame> {
  let messages = 0;
  for await (const event of run.events()) {
    switch (event.type) {
      case 'start':
        yield { event: 'start', id: `${run.runId}:start`, data: JSON.stringify(event) };
        break;
      case 'message':
        yield {
          event: 'message',
          id: `${run.runId}:${messages}`,
          data: JSON.stringify(event.message),
        };
        messages += 1;
        break;
      case 'done':
        if (faults.dropDoneFrame) continue;
        yield { event: 'done', id: `${run.runId}:done`, data: JSON.stringify(event.commit) };
        break;
      case 'error': {
        const { type: _type, ...payload } = event;
        yield { event: 'error', id: `${run.runId}:error`, data: JSON.stringify(payload) };
        break;
      }
    }
  }
}

export function frameText(frame: SseFrame): string {
  return `event: ${frame.event}\nid: ${frame.id}\ndata: ${frame.data}\n\n`;
}
