/**
 * Nexus UI —— Session v1 SSE 流的判读（S5.3.5）。
 *
 * 仓外安装夹具自己按 SDK 帧格式发流，运行器据此判断“一次生成是否真的提交了”：
 * 帧形状与 `packages/nexus-server/src/api/send-messages.ts` 一致——
 *   event: <start|message|done|error>
 *   id: <runId>:<start|序号|done|error>
 *   data: <JSON>（start 为整个事件、message 为事件里的消息、done 为提交结果）
 */

const CATALOG_HASH = /^sha256:[0-9a-f]{64}$/;

/** 把 SSE 文本解析为 [{ event, id, data }]；空块忽略，多行 data 以换行拼接。 */
export function parseSseFrames(text) {
  return text.split(/\r?\n\r?\n/).flatMap((block) => {
    const frame = { event: '', id: '', data: '' };
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) frame.event = line.slice(6).trimStart();
      else if (line.startsWith('id:')) frame.id = line.slice(3).trimStart();
      else if (line.startsWith('data:')) {
        const value = line.slice(5).trimStart();
        frame.data = frame.data === '' ? value : `${frame.data}\n${value}`;
      }
    }
    return frame.event === '' && frame.data === '' ? [] : [frame];
  });
}

/**
 * 一次成功生成的流：start → 至少一个 message → done，全程同一 runId，没有 error，
 * start/done 的身份与提交摘要一致。runId 取自响应头（客户端以它关联本次运行）。
 * @returns {string[]} 问题描述；空数组即通过。
 */
export function sessionStreamProblems(text, runId) {
  const problems = [];
  const frames = parseSseFrames(text);
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (!runId) problems.push('响应头缺少运行标识');
  if (first?.event !== 'start') problems.push(`首帧应为 start，实际 ${first?.event ?? '无帧'}`);
  if (last?.event !== 'done') problems.push(`末帧应为 done，实际 ${last?.event ?? '无帧'}`);
  if (!frames.some((frame) => frame.event === 'message')) problems.push('流里没有 message 帧');
  // 终态只发一次，之后不再有任何帧。
  if (frames.filter((frame) => frame.event === 'done').length > 1)
    problems.push('流里出现多个 done 帧');
  for (const frame of frames) {
    if (frame.id.split(':')[0] !== runId) {
      problems.push(`${frame.event} 帧的 id 不属于本次运行：${frame.id}`);
    }
    if (frame.event === 'error') problems.push(`流里出现 error 帧：${frame.data.slice(0, 200)}`);
  }
  if (first?.event === 'start' && last?.event === 'done') {
    identityProblems(first.data, last.data, runId, problems);
  }
  return problems;
}

/** start 与 done 是同一运行的两端：runId、surfaceId、catalogHash 必须一致。 */
function identityProblems(startData, doneData, runId, problems) {
  let start;
  let done;
  try {
    start = JSON.parse(startData);
    done = JSON.parse(doneData);
  } catch {
    problems.push('start/done 的 data 不是合法 JSON');
    return;
  }
  if (start.runId !== runId || done.runId !== runId)
    problems.push('start/done 的 runId 与响应头不一致');
  if (start.surfaceId !== done.surfaceId) problems.push('done 的 surfaceId 与 start 不一致');
  if (!CATALOG_HASH.test(done.catalogHash ?? '')) {
    problems.push(`done 的 catalogHash 不是 sha256 摘要：${String(done.catalogHash)}`);
  }
  if (start.catalogHash !== done.catalogHash) problems.push('start 与 done 的 catalogHash 不一致');
}
