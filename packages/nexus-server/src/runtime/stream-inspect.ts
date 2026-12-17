import {
  NEXUS_SESSION_DIAGNOSTIC_LIMIT,
  toA2UIErrorMessage,
  validateNexusProfileMessage,
  validateProtocolMessage,
  type A2UIError,
  type A2UIErrorMessage,
} from '@nexus-ui/core';
import {
  createAgentStreamState,
  validateAgentStreamFinalDetailed,
  validateAgentStreamMessageDetailed,
  type AgentSequenceOptions,
  type AgentStreamState,
  type AgentStreamValidationIssue,
} from '../agent/agent-guard.js';

/** A rejected candidate: boundaryCode carries the protocol/profile diagnostics code. */
export class AgentCandidateError extends Error {
  readonly boundaryCode?: string;
  readonly diagnostics?: readonly unknown[];
  /**
   * 官方 A2UI `error` 消息（S6.4）：由校验产生的拒绝才有，宿主原样转回给 Agent
   * 供其自纠。`diagnostics` 面向会话诊断，这个面向 Agent，两者出自同一次拒绝。
   */
  readonly a2uiError?: A2UIErrorMessage;

  constructor(
    message: string,
    extra?: {
      boundaryCode?: string;
      diagnostics?: readonly unknown[];
      a2uiError?: A2UIErrorMessage;
    },
  ) {
    super(message);
    if (extra?.boundaryCode) this.boundaryCode = extra.boundaryCode;
    if (extra?.diagnostics) this.diagnostics = extra.diagnostics;
    if (extra?.a2uiError) this.a2uiError = extra.a2uiError;
  }
}

/** 一次校验拒绝：错误记录、会话诊断与官方 error 消息出自同一处。 */
function candidateError(
  error: A2UIError,
  sequence: AgentSequenceOptions,
  diagnostics?: readonly unknown[],
): AgentCandidateError {
  return new AgentCandidateError(error.message, {
    boundaryCode: error.code,
    diagnostics,
    // 文本按 Session 诊断上限截断，与 error 事件的 message 同一口径。
    a2uiError: toA2UIErrorMessage(
      { ...error, message: error.message.slice(0, NEXUS_SESSION_DIAGNOSTIC_LIMIT) },
      sequence.surfaceId,
    ),
  });
}

function issueError(
  issue: AgentStreamValidationIssue,
  sequence: AgentSequenceOptions,
): AgentCandidateError {
  const path = issue.path;
  return candidateError(
    {
      message: issue.message,
      code: issue.boundaryCode,
      category: issue.category,
      surfaceId: sequence.surfaceId,
      ...(path === undefined ? {} : { path }),
    },
    sequence,
    issue.diagnostics,
  );
}

export interface InspectedCandidate {
  /** The validated message object (same shape pumpMessages published in S2). */
  message: unknown;
  /** Whether this message carried a `root` component update. */
  hasRootUpdate: boolean;
}

/**
 * Single candidate guard shared by the scheduled task and the raw tool path:
 * protocol → profile → sequence, plus root tracking for generation streams.
 */
export function inspectCandidate(
  candidate: unknown,
  index: number,
  sequence: AgentSequenceOptions,
  state: AgentStreamState,
): InspectedCandidate {
  const protocolResult = validateProtocolMessage(candidate);
  if (!protocolResult.ok || !protocolResult.message) {
    throw candidateError(protocolResult.error ?? { message: 'A2UI 消息结构非法' }, sequence);
  }
  const profileError = validateNexusProfileMessage(protocolResult.message);
  if (profileError) {
    throw candidateError(profileError, sequence);
  }
  const message = protocolResult.message;
  const sequenceIssue = validateAgentStreamMessageDetailed(message, index, sequence, state);
  if (sequenceIssue) {
    throw issueError(sequenceIssue, sequence);
  }
  let hasRootUpdate = false;
  if (
    'updateComponents' in message &&
    message.updateComponents.components.some((component) => component.id === 'root')
  ) {
    hasRootUpdate = true;
  }
  return { message, hasRootUpdate };
}

/** End-of-stream checks: non-empty generation, root presence and final validation. */
export function finalizeCandidates(
  sentCount: number,
  hasRoot: boolean,
  sequence: AgentSequenceOptions,
  state: AgentStreamState,
): void {
  if (sentCount === 0 && sequence.kind !== 'action') {
    throw new Error('Agent 没有返回 A2UI 消息');
  }
  if (!hasRoot) throw new Error('生成流必须包含 id 为 root 的组件');
  const finalIssue = validateAgentStreamFinalDetailed(sequence, state);
  if (finalIssue) {
    throw issueError(finalIssue, sequence);
  }
}

/** Full re-validation of a complete candidate list (authoritative commit-side guard). */
export function validateAgentCandidateSequence(
  messages: readonly unknown[],
  sequence: AgentSequenceOptions,
): void {
  const state = createAgentStreamState(sequence);
  let hasRoot = sequence.kind === 'action';
  for (const [index, candidate] of messages.entries()) {
    const inspected = inspectCandidate(candidate, index, sequence, state);
    hasRoot = hasRoot || inspected.hasRootUpdate;
  }
  finalizeCandidates(messages.length, hasRoot, sequence, state);
}
