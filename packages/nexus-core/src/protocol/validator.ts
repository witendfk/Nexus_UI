/**
 * A2UI v0.9 校验边界。
 *
 * `validateProtocolMessage` 只判断官方 v0.9 消息结构；`validateNexusProfileMessage`
 * 判断 Nexus 当前 Runtime Profile 是否支持。旧的 `validateA2UIMessage` 保持兼容，
 * 等价于先协议校验、再 Profile 校验。
 */
import { PROTOCOL_VERSION } from './types.js';
import type { A2UIError, A2UIMessage, ParseResult } from './types.js';
import {
  MAX_REGEX_PATTERN_LENGTH,
  SUPPORTED_CHECK_FUNCTIONS,
  getRegexPatternRejection,
} from '../checks/index.js';
import { isUnsafeSegment, isValidDataPath } from '../dataModel/index.js';
import { jsonPointer } from './errors.js';
import { isSafeMediaUrl } from './media-url.js';

const MESSAGE_KEYS = [
  'createSurface',
  'updateComponents',
  'updateDataModel',
  'deleteSurface',
] as const;

const CHECK_FUNCTIONS = new Set(SUPPORTED_CHECK_FUNCTIONS);
const FUNCTION_RETURN_TYPES = new Set([
  'string',
  'number',
  'boolean',
  'array',
  'object',
  'any',
  'void',
]);

type MessageKey = (typeof MESSAGE_KEYS)[number];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

/** 第一个不在白名单里的键；「包含未知字段」的位置按它给出。 */
function firstUnknownKey(
  value: Record<string, unknown>,
  allowed: readonly string[],
): string | undefined {
  return Object.keys(value).find((key) => !allowed.includes(key));
}

/**
 * 校验失败的结构化结果：`message` 是既有报错文本，`path` 是相对被校验节点的
 * JSON Pointer（空串指节点本身），供对外错误消息定位（S6.4）。
 */
interface ProtocolFault {
  readonly message: string;
  readonly path: string;
}

function fault(path: string, message: string): ProtocolFault {
  return { message, path };
}

function isStringRecord(value: unknown): value is Record<string, unknown> {
  return isObject(value);
}

function isSupportedDynamicValue(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    return true;
  if (Array.isArray(value)) return true;
  return (
    isObject(value) &&
    Object.keys(value).length === 1 &&
    value.path !== undefined &&
    typeof value.path === 'string'
  );
}

function isDynamicString(value: unknown): boolean {
  return (
    typeof value === 'string' ||
    (isObject(value) && Object.keys(value).length === 1 && typeof value.path === 'string')
  );
}

function isDynamicBoolean(value: unknown): boolean {
  return (
    typeof value === 'boolean' ||
    (isObject(value) && Object.keys(value).length === 1 && typeof value.path === 'string')
  );
}

function isDynamicNumber(value: unknown): boolean {
  return (
    (typeof value === 'number' && Number.isFinite(value)) ||
    (isObject(value) && Object.keys(value).length === 1 && typeof value.path === 'string')
  );
}

function isDynamicStringList(value: unknown): boolean {
  return (
    (Array.isArray(value) && value.every((item) => typeof item === 'string')) ||
    (isObject(value) && Object.keys(value).length === 1 && typeof value.path === 'string')
  );
}

function isProtocolDataBinding(value: unknown): boolean {
  return (
    isObject(value) &&
    hasOnlyKeys(value, ['path']) &&
    typeof value.path === 'string' &&
    value.path.length > 0
  );
}

function validateProtocolFunctionCall(value: unknown): string | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['call', 'args', 'returnType'])) {
    return 'FunctionCall 只支持 call/args/returnType';
  }
  if (typeof value.call !== 'string' || value.call.length === 0) {
    return 'FunctionCall.call 必须是非空字符串';
  }
  if (value.args !== undefined && !isObject(value.args)) {
    return 'FunctionCall.args 必须是对象';
  }
  if (value.returnType !== undefined && !FUNCTION_RETURN_TYPES.has(value.returnType as string)) {
    return `FunctionCall.returnType 只支持 ${[...FUNCTION_RETURN_TYPES].join('/')}`;
  }
  return null;
}

function validateProtocolDynamicValue(value: unknown, returnType?: string): string | null {
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    Array.isArray(value)
  ) {
    return null;
  }
  if (isProtocolDataBinding(value)) return null;
  if (isObject(value) && 'call' in value) {
    const functionError = validateProtocolFunctionCall(value);
    if (functionError) return functionError;
    if (returnType && value.returnType !== undefined && value.returnType !== returnType) {
      return `FunctionCall.returnType 必须是 ${returnType}`;
    }
    return null;
  }
  return '动态值必须是字面量、{ path } 或 FunctionCall';
}

function validateProtocolAction(value: unknown): string | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['event', 'functionCall'])) {
    return 'action 结构非法';
  }
  if (value.event !== undefined) {
    const event = value.event;
    if (!isObject(event) || !hasOnlyKeys(event, ['name', 'context'])) {
      return 'action.event 结构非法';
    }
    if (typeof event.name !== 'string' || event.name.length === 0) {
      return 'action.event.name 必须是非空字符串';
    }
    if (event.context !== undefined) {
      if (!isObject(event.context)) return 'action.event.context 必须是对象';
      for (const contextKey of Object.keys(event.context)) {
        if (isUnsafeSegment(contextKey)) {
          return `action.event.context 键不得为保留段（__proto__/constructor/prototype）: ${contextKey}`;
        }
      }
      for (const contextValue of Object.values(event.context)) {
        const error = validateProtocolDynamicValue(contextValue);
        if (error) return `action.event.context ${error}`;
      }
    }
    return null;
  }
  if (value.functionCall !== undefined) return validateProtocolFunctionCall(value.functionCall);
  return 'action 必须包含 event 或 functionCall';
}

function validateProtocolChecks(value: unknown): string | null {
  if (!Array.isArray(value)) return 'checks 必须是数组';
  for (const check of value) {
    if (!isObject(check) || !hasOnlyKeys(check, ['condition', 'message'])) {
      return 'checks[] 必须是只包含 condition 和 message 的对象';
    }
    if (typeof check.message !== 'string') return 'checks[].message 必须是字符串';
    const error = validateProtocolDynamicValue(check.condition, 'boolean');
    if (error) return `checks.condition ${error}`;
  }
  return null;
}

function validateProtocolComponent(value: unknown): ProtocolFault | null {
  if (!isObject(value)) return fault('', 'components[] 项必须是对象');
  if (typeof value.id !== 'string' || value.id.length === 0) {
    return fault('/id', 'component.id 必须是非空字符串');
  }
  if (typeof value.component !== 'string' || value.component.length === 0) {
    return fault('/component', 'component.component 必须是非空字符串');
  }
  if (value.child !== undefined && typeof value.child !== 'string') {
    return fault('/child', 'component.child 必须是字符串');
  }
  if (value.children !== undefined) {
    if (Array.isArray(value.children)) {
      const badIndex = value.children.findIndex((id) => typeof id !== 'string');
      if (badIndex !== -1) {
        return fault(`/children/${badIndex}`, 'children[] 必须是组件 id 字符串');
      }
    } else if (
      !isObject(value.children) ||
      !hasOnlyKeys(value.children, ['componentId', 'path']) ||
      typeof value.children.componentId !== 'string' ||
      typeof value.children.path !== 'string'
    ) {
      return fault('/children', 'children 必须是 id 数组或 { componentId, path }');
    }
  }
  if (value.tabs !== undefined) {
    if (!Array.isArray(value.tabs) || value.tabs.length === 0) {
      return fault('/tabs', 'component.tabs 必须是非空数组');
    }
    for (const [index, tab] of value.tabs.entries()) {
      if (!isObject(tab) || !hasOnlyKeys(tab, ['title', 'child'])) {
        return fault(`/tabs/${index}`, 'component.tabs[] 必须是只包含 title 和 child 的对象');
      }
      const titleError = validateProtocolDynamicValue(tab.title, 'string');
      if (titleError) return fault(`/tabs/${index}/title`, `component.tabs[].title ${titleError}`);
      if (typeof tab.child !== 'string') {
        return fault(`/tabs/${index}/child`, 'component.tabs[].child 必须是字符串');
      }
    }
  }
  if (value.checks !== undefined) {
    const checksError = validateProtocolChecks(value.checks);
    if (checksError) return fault('/checks', checksError);
  }
  if (value.action !== undefined) {
    const actionError = validateProtocolAction(value.action);
    if (actionError) return fault('/action', actionError);
  }
  return null;
}

/**
 * 组件内任何对象上的字符串 `path` 都按数据路径语法校验（与官方校验器遍历消息的
 * 做法一致）：绑定 `{ path }`、checks 的条件、action 的 context 取值都覆盖到。
 * 返回第一个语法非法的路径；嵌套超过 32 层的部分由 Profile 校验的深度检查拒绝。
 */
function findInvalidDataPath(value: unknown, depth = 0): string | null {
  if (depth > 32) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const invalid = findInvalidDataPath(item, depth + 1);
      if (invalid !== null) return invalid;
    }
    return null;
  }
  if (!isObject(value)) return null;
  if (typeof value.path === 'string' && !isValidDataPath(value.path)) return value.path;
  for (const child of Object.values(value)) {
    const invalid = findInvalidDataPath(child, depth + 1);
    if (invalid !== null) return invalid;
  }
  return null;
}

/**
 * `updateDataModel.path` 省略或为空串表示整表替换；其余必须是以 `/` 开头、
 * 转义只用 `~0` 与 `~1` 的 JSON Pointer（与官方消息处理器的检查一致）。
 */
function validateUpdateDataModelPath(path: unknown): string | null {
  if (path === undefined || path === '') return null;
  if (typeof path !== 'string') return 'updateDataModel.path 必须是字符串';
  if (!path.startsWith('/') || !isValidDataPath(path)) {
    return `updateDataModel.path 语法非法: ${path}（须为以 / 开头的 JSON Pointer，转义只能用 ~0 与 ~1）`;
  }
  return null;
}

function validateProtocolPayload(key: MessageKey, payload: unknown): ProtocolFault | null {
  if (!isObject(payload)) return fault('', `${key} 必须是对象`);
  const unknownField = (allowed: readonly string[]): string | undefined =>
    firstUnknownKey(payload, allowed);

  if (key === 'createSurface') {
    const extra = unknownField(['surfaceId', 'catalogId', 'theme', 'sendDataModel']);
    if (extra !== undefined) {
      return fault(jsonPointer(extra), 'createSurface 包含未知字段');
    }
    if (typeof payload.surfaceId !== 'string' || payload.surfaceId.length === 0) {
      return fault('/surfaceId', 'createSurface.surfaceId 必须是非空字符串');
    }
    if (typeof payload.catalogId !== 'string' || payload.catalogId.length === 0) {
      return fault('/catalogId', 'createSurface.catalogId 必须是非空字符串');
    }
    if (payload.theme !== undefined && !isObject(payload.theme)) {
      return fault('/theme', 'createSurface.theme 必须是对象');
    }
    if (payload.sendDataModel !== undefined && typeof payload.sendDataModel !== 'boolean') {
      return fault('/sendDataModel', 'createSurface.sendDataModel 必须是布尔值');
    }
    return null;
  }

  if (key === 'updateComponents') {
    const extra = unknownField(['surfaceId', 'components']);
    if (extra !== undefined) {
      return fault(jsonPointer(extra), 'updateComponents 包含未知字段');
    }
    if (typeof payload.surfaceId !== 'string' || payload.surfaceId.length === 0) {
      return fault('/surfaceId', 'updateComponents.surfaceId 必须是非空字符串');
    }
    if (!Array.isArray(payload.components) || payload.components.length === 0) {
      return fault('/components', 'updateComponents.components 必须是非空数组');
    }
    const ids = new Set<string>();
    for (const [index, component] of payload.components.entries()) {
      const componentFault = validateProtocolComponent(component);
      if (componentFault) {
        return fault(`/components/${index}${componentFault.path}`, componentFault.message);
      }
      const invalidPath = findInvalidDataPath(component);
      if (invalidPath !== null) {
        return fault(
          `/components/${index}`,
          `组件内路径语法非法（转义只能用 ~0 与 ~1）: ${invalidPath}`,
        );
      }
      const id = (component as { id?: unknown }).id;
      if (typeof id === 'string') {
        if (ids.has(id)) return fault(`/components/${index}/id`, `component.id 重复: ${id}`);
        ids.add(id);
      }
    }
    return null;
  }

  if (key === 'updateDataModel') {
    const extra = unknownField(['surfaceId', 'path', 'value']);
    if (extra !== undefined) {
      return fault(jsonPointer(extra), 'updateDataModel 包含未知字段');
    }
    if (typeof payload.surfaceId !== 'string' || payload.surfaceId.length === 0) {
      return fault('/surfaceId', 'updateDataModel.surfaceId 必须是非空字符串');
    }
    const pathError = validateUpdateDataModelPath(payload.path);
    return pathError === null ? null : fault('/path', pathError);
  }

  const extra = unknownField(['surfaceId']);
  if (extra !== undefined) return fault(jsonPointer(extra), 'deleteSurface 包含未知字段');
  if (typeof payload.surfaceId !== 'string' || payload.surfaceId.length === 0) {
    return fault('/surfaceId', 'deleteSurface.surfaceId 必须是非空字符串');
  }
  return null;
}

/** Official A2UI v0.9 structural validation only. Profile support is a separate boundary. */
export function validateProtocolMessage(value: unknown): ParseResult {
  if (!isObject(value)) {
    return {
      ok: false,
      error: { code: 'PROTOCOL_INVALID', message: 'A2UI 消息必须是对象' },
    };
  }
  if (value.version !== PROTOCOL_VERSION) {
    return {
      ok: false,
      error: { code: 'PROTOCOL_INVALID', message: 'version 必须是 v0.9', path: '/version' },
    };
  }

  const keys = Object.keys(value).filter((key): key is MessageKey =>
    (MESSAGE_KEYS as readonly string[]).includes(key),
  );
  if (keys.length !== 1) {
    return {
      ok: false,
      error: { code: 'PROTOCOL_INVALID', message: '消息必须且只能包含一个 A2UI payload' },
    };
  }
  const extra = firstUnknownKey(value, ['version', ...MESSAGE_KEYS]);
  if (extra !== undefined) {
    return {
      ok: false,
      error: {
        code: 'PROTOCOL_INVALID',
        message: '消息信封包含未知字段',
        path: jsonPointer(extra),
      },
    };
  }

  const key = keys[0] as MessageKey;
  const payloadFault = validateProtocolPayload(key, value[key]);
  if (payloadFault) {
    return {
      ok: false,
      error: {
        code: 'PROTOCOL_INVALID',
        message: payloadFault.message,
        ...payloadErrorLocation(value[key], payloadFault.path),
      },
    };
  }
  return { ok: true, message: value as unknown as A2UIMessage };
}

/**
 * 载荷校验失败时的定位信息（S6.4）：`path` 是载荷内的 JSON Pointer，空串指载荷本身
 * 则省略；`surfaceId` 取载荷里合法的 surfaceId，取不到则省略。
 */
function payloadErrorLocation(
  payload: unknown,
  path: string,
): { path?: string; surfaceId?: string } {
  const surfaceId = isObject(payload) ? payload.surfaceId : undefined;
  return {
    ...(path === '' ? {} : { path }),
    ...(typeof surfaceId === 'string' && surfaceId.length > 0 ? { surfaceId } : {}),
  };
}

function isIsoDateTimeValue(value: string, allowEmpty: boolean): boolean {
  if (allowEmpty && value === '') return true;
  const date = /^\d{4}-\d{2}-\d{2}$/;
  const time = /^\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
  const dateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
  return date.test(value) || time.test(value) || dateTime.test(value);
}

function containsUnsupportedFunctionCall(
  value: unknown,
  allowComponentChecks = false,
  path: readonly string[] = [],
): boolean {
  if (path.length > 32) return true;
  if (Array.isArray(value))
    return value.some((item, index) =>
      containsUnsupportedFunctionCall(item, allowComponentChecks, [...path, String(index)]),
    );
  if (!isObject(value)) return false;

  const keys = Object.keys(value);
  const looksLikeFunctionCall =
    typeof value.call === 'string' &&
    keys.length > 0 &&
    keys.every((key) => key === 'call' || key === 'args' || key === 'returnType');
  // 仅豁免已由 validatePayload → validateChecks 校验的组件 condition。
  // 路径相对于消息 payload；普通 props/dataModel/theme 的同名键不获豁免。
  const isValidatedCheckCondition =
    allowComponentChecks &&
    path.length === 5 &&
    path[0] === 'components' &&
    path[2] === 'checks' &&
    path[4] === 'condition';
  return (
    (looksLikeFunctionCall && !isValidatedCheckCondition) ||
    keys.some((key) =>
      containsUnsupportedFunctionCall(value[key], allowComponentChecks, [...path, key]),
    )
  );
}

/** 组件结构键由各自规则校验；其余自有键属于 props 层。 */
const STRUCTURAL_COMPONENT_KEYS = new Set([
  'id',
  'component',
  'children',
  'child',
  'tabs',
  'checks',
  'action',
]);

function validateAction(value: unknown): string | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['event', 'functionCall'])) {
    return 'action 结构非法';
  }
  if (value.functionCall !== undefined) return '当前 Agent 线不支持 action.functionCall';
  if (value.event === undefined) return 'action 必须包含 event 或 functionCall';

  const event = value.event;
  if (!isObject(event) || !hasOnlyKeys(event, ['name', 'context'])) return 'action.event 结构非法';
  if (typeof event.name !== 'string') return 'action.event.name 必须是字符串';
  if (event.context !== undefined) {
    if (!isStringRecord(event.context)) return 'action.event.context 必须是对象';
    for (const contextKey of Object.keys(event.context)) {
      if (isUnsafeSegment(contextKey)) {
        return `action.event.context 键不得为保留段（__proto__/constructor/prototype）: ${contextKey}`;
      }
    }
    for (const contextValue of Object.values(event.context)) {
      if (!isSupportedDynamicValue(contextValue)) {
        return 'action.event.context 包含不支持的动态值';
      }
    }
  }
  return null;
}

function isDataBindingObject(value: unknown): boolean {
  return isObject(value) && Object.keys(value).length === 1 && typeof value.path === 'string';
}

function validateCheckCondition(value: unknown): string | null {
  if (typeof value === 'boolean' || isDataBindingObject(value)) return null;
  if (!isObject(value) || !hasOnlyKeys(value, ['call', 'args', 'returnType'])) {
    return 'checks.condition 必须是布尔值、{ path } 绑定或 FunctionCall';
  }
  if (typeof value.call !== 'string' || !CHECK_FUNCTIONS.has(value.call)) {
    return `checks.condition.call 只支持 ${[...CHECK_FUNCTIONS].join('/')}`;
  }
  if (value.returnType !== undefined && value.returnType !== 'boolean') {
    return 'checks.condition.returnType 必须是 boolean';
  }
  if (!isObject(value.args)) return 'checks.condition.args 必须是对象';

  const args = value.args;
  const expectedArgs: Record<string, readonly string[]> = {
    required: ['value'],
    regex: ['value', 'pattern'],
    length: ['value', 'min', 'max'],
    numeric: ['value', 'min', 'max'],
    email: ['value'],
  };
  if (!hasOnlyKeys(args, expectedArgs[value.call as string])) {
    return `checks.condition.args 字段不符合 ${value.call} 契约`;
  }
  if (!isSupportedDynamicValue(args.value)) {
    return 'checks.condition.args.value 必须是合法动态值';
  }
  if (value.call === 'regex') {
    if (typeof args.pattern !== 'string') return 'checks.condition.args.pattern 必须是字符串';
    if (args.pattern.length > MAX_REGEX_PATTERN_LENGTH) {
      return `checks.condition.args.pattern 长度不得超过 ${MAX_REGEX_PATTERN_LENGTH}`;
    }
    const rejection = getRegexPatternRejection(args.pattern);
    if (rejection) return `checks.condition.args.pattern ${rejection}`;
  }
  if (value.call === 'length' || value.call === 'numeric') {
    if (args.min === undefined && args.max === undefined) {
      return `checks.condition.args 必须提供 min 或 max`;
    }
    for (const key of ['min', 'max'] as const) {
      const bound = args[key];
      if (bound === undefined) continue;
      if (value.call === 'length') {
        if (!(typeof bound === 'number' && Number.isInteger(bound) && bound >= 0)) {
          return `checks.condition.args.${key} 必须是非负整数`;
        }
      } else if (!(typeof bound === 'number' && Number.isFinite(bound))) {
        return `checks.condition.args.${key} 必须是有限数字`;
      }
    }
  }
  return null;
}

function validateChecks(component: Record<string, unknown>): string | null {
  if (!Array.isArray(component.checks)) return 'checks 必须是数组';
  for (const check of component.checks) {
    if (!isObject(check) || !hasOnlyKeys(check, ['condition', 'message'])) {
      return 'checks[] 必须是只包含 condition 和 message 的对象';
    }
    if (typeof check.message !== 'string') return 'checks[].message 必须是字符串';
    const conditionError = validateCheckCondition(check.condition);
    if (conditionError) return conditionError;
  }
  return null;
}

function validateTextField(component: Record<string, unknown>): string | null {
  if (component.component !== 'TextField') return null;
  if (!isDynamicString(component.label)) {
    return 'TextField.label 必须是字符串或 { path } 绑定';
  }
  if (component.value !== undefined && !isDynamicString(component.value)) {
    return 'TextField.value 必须是字符串或 { path } 绑定';
  }
  const variant = component.variant;
  if (
    variant !== undefined &&
    !['longText', 'number', 'shortText', 'obscured'].includes(variant as string)
  ) {
    return 'TextField.variant 只支持 longText/number/shortText/obscured';
  }
  if (component.validationRegexp !== undefined && typeof component.validationRegexp !== 'string') {
    return 'TextField.validationRegexp 必须是字符串';
  }
  if (typeof component.validationRegexp === 'string') {
    if (component.validationRegexp.length > MAX_REGEX_PATTERN_LENGTH) {
      return `TextField.validationRegexp 长度不得超过 ${MAX_REGEX_PATTERN_LENGTH}`;
    }
    const rejection = getRegexPatternRejection(component.validationRegexp);
    if (rejection) return `TextField.validationRegexp ${rejection}`;
  }
  return null;
}

function validateCheckBox(component: Record<string, unknown>): string | null {
  if (component.component !== 'CheckBox') return null;
  if (!isDynamicString(component.label)) {
    return 'CheckBox.label 必须是字符串或 { path } 绑定';
  }
  if (!isDynamicBoolean(component.value)) {
    return 'CheckBox.value 必须是布尔值或 { path } 绑定';
  }
  return null;
}

function validateChoicePicker(component: Record<string, unknown>): string | null {
  if (component.component !== 'ChoicePicker') return null;
  if (component.label !== undefined && !isDynamicString(component.label)) {
    return 'ChoicePicker.label 必须是字符串或 { path } 绑定';
  }
  if (
    component.variant !== undefined &&
    !['multipleSelection', 'mutuallyExclusive'].includes(component.variant as string)
  ) {
    return 'ChoicePicker.variant 只支持 multipleSelection/mutuallyExclusive';
  }
  if (!Array.isArray(component.options) || component.options.length === 0) {
    return 'ChoicePicker.options 必须是非空数组';
  }
  const optionValues: string[] = [];
  for (const option of component.options) {
    if (!isObject(option) || !hasOnlyKeys(option, ['label', 'value'])) {
      return 'ChoicePicker.options[] 必须是只包含 label 和 value 的对象';
    }
    if (!isDynamicString(option.label)) {
      return 'ChoicePicker.options[].label 必须是字符串或 { path } 绑定';
    }
    if (typeof option.value !== 'string' || option.value.length === 0) {
      return 'ChoicePicker.options[].value 必须是非空字符串';
    }
    if (optionValues.includes(option.value)) {
      return 'ChoicePicker.options[].value 不能重复';
    }
    optionValues.push(option.value);
  }
  if (!isDynamicStringList(component.value)) {
    return 'ChoicePicker.value 必须是字符串数组或 { path } 绑定';
  }
  if (
    component.displayStyle !== undefined &&
    !['checkbox', 'chips'].includes(component.displayStyle as string)
  ) {
    return 'ChoicePicker.displayStyle 只支持 checkbox/chips';
  }
  if (component.filterable !== undefined && typeof component.filterable !== 'boolean') {
    return 'ChoicePicker.filterable 必须是布尔值';
  }
  return null;
}

function validateSlider(component: Record<string, unknown>): string | null {
  if (component.component !== 'Slider') return null;
  if (component.label !== undefined && !isDynamicString(component.label)) {
    return 'Slider.label 必须是字符串或 { path } 绑定';
  }
  if (
    component.min !== undefined &&
    !(typeof component.min === 'number' && Number.isFinite(component.min))
  ) {
    return 'Slider.min 必须是有限数字';
  }
  if (!(typeof component.max === 'number' && Number.isFinite(component.max))) {
    return 'Slider.max 必须是有限数字';
  }
  if (!isDynamicNumber(component.value)) {
    return 'Slider.value 必须是有限数字或 { path } 绑定';
  }
  if (
    typeof component.min === 'number' &&
    typeof component.max === 'number' &&
    component.min >= component.max
  ) {
    return 'Slider.min 必须小于 max';
  }
  if (
    typeof component.value === 'number' &&
    typeof component.min === 'number' &&
    component.value < component.min
  ) {
    return 'Slider.value 不能小于 min';
  }
  if (
    typeof component.value === 'number' &&
    typeof component.max === 'number' &&
    component.value > component.max
  ) {
    return 'Slider.value 不能大于 max';
  }
  return null;
}

function validateDateTimeInput(component: Record<string, unknown>): string | null {
  if (component.component !== 'DateTimeInput') return null;
  if (component.label !== undefined && !isDynamicString(component.label)) {
    return 'DateTimeInput.label 必须是字符串或 { path } 绑定';
  }
  if (!isDynamicString(component.value)) {
    return 'DateTimeInput.value 必须是 ISO 8601 字符串或 { path } 绑定';
  }
  if (typeof component.value === 'string' && !isIsoDateTimeValue(component.value, true)) {
    return 'DateTimeInput.value 必须是 ISO 8601 date/time/date-time 字符串';
  }
  const enableDate = component.enableDate;
  const enableTime = component.enableTime;
  if (enableDate !== undefined && typeof enableDate !== 'boolean') {
    return 'DateTimeInput.enableDate 必须是布尔值';
  }
  if (enableTime !== undefined && typeof enableTime !== 'boolean') {
    return 'DateTimeInput.enableTime 必须是布尔值';
  }
  if (enableDate !== true && enableTime !== true) {
    return 'DateTimeInput.enableDate/enableTime 至少一个为 true';
  }
  for (const key of ['min', 'max'] as const) {
    const value = component[key];
    if (value === undefined) continue;
    if (!isDynamicString(value)) {
      return `DateTimeInput.${key} 必须是 ISO 8601 字符串或 { path } 绑定`;
    }
    if (typeof value === 'string' && !isIsoDateTimeValue(value, false)) {
      return `DateTimeInput.${key} 必须是 ISO 8601 date/time/date-time 字符串`;
    }
  }
  return null;
}

/** 媒体组件字面量 url 必须 http(s)；{ path } 绑定由渲染层在解析后用 isSafeMediaUrl 守卫。 */
function validateMediaUrl(component: Record<string, unknown>, name: string): string | null {
  if (!isDynamicString(component.url)) {
    return `${name}.url 必须是字符串或 { path } 绑定`;
  }
  if (typeof component.url === 'string' && !isSafeMediaUrl(component.url)) {
    return `${name}.url 必须是 http/https URL`;
  }
  return null;
}

function validateMediaComponent(component: Record<string, unknown>): string | null {
  if (component.component === 'Image') {
    if (component.url !== undefined) return validateMediaUrl(component, 'Image');
    return null;
  }

  if (component.component === 'Video') {
    if (!hasOnlyKeys(component, ['id', 'component', 'url', 'checks'])) {
      return 'Video 只支持 id/component/url/checks';
    }
    return validateMediaUrl(component, 'Video');
  }

  if (component.component === 'AudioPlayer') {
    if (!hasOnlyKeys(component, ['id', 'component', 'url', 'description', 'checks'])) {
      return 'AudioPlayer 只支持 id/component/url/description/checks';
    }
    const urlError = validateMediaUrl(component, 'AudioPlayer');
    if (urlError) return urlError;
    if (component.description !== undefined && !isDynamicString(component.description)) {
      return 'AudioPlayer.description 必须是字符串或 { path } 绑定';
    }
  }
  return null;
}

function validateComponent(value: unknown): string | null {
  if (!isObject(value)) return 'components[] 项必须是对象';
  if (typeof value.id !== 'string') return 'component.id 必须是字符串';
  if (isUnsafeSegment(value.id)) {
    return 'component.id 不得为保留字 __proto__/constructor/prototype';
  }
  if (typeof value.component !== 'string') return 'component.component 必须是字符串';
  for (const key of Object.keys(value)) {
    if (STRUCTURAL_COMPONENT_KEYS.has(key)) continue;
    if (isUnsafeSegment(key)) {
      return `component.props 不得包含保留段键（__proto__/constructor/prototype）: ${key}`;
    }
  }
  const textFieldError = validateTextField(value);
  if (textFieldError) return textFieldError;

  const checkBoxError = validateCheckBox(value);
  if (checkBoxError) return checkBoxError;

  const choicePickerError = validateChoicePicker(value);
  if (choicePickerError) return choicePickerError;

  const sliderError = validateSlider(value);
  if (sliderError) return sliderError;

  const dateTimeInputError = validateDateTimeInput(value);
  if (dateTimeInputError) return dateTimeInputError;

  const mediaError = validateMediaComponent(value);
  if (mediaError) return mediaError;

  if (value.checks !== undefined) {
    // Profile 只验证可解释结构与安全基线；启用能力/函数子集/预算由 Catalog 判定。
    const checksError = validateChecks(value);
    if (checksError) return checksError;
  }

  if (value.children !== undefined) {
    if (!Array.isArray(value.children) || !value.children.every((id) => typeof id === 'string')) {
      return '当前 Agent 线只支持静态 children id 数组';
    }
  }
  if (value.child !== undefined && typeof value.child !== 'string') {
    return 'component.child 必须是字符串';
  }
  if (value.tabs !== undefined) {
    if (!Array.isArray(value.tabs) || value.tabs.length === 0) {
      return 'component.tabs 必须是非空数组';
    }
    for (const tab of value.tabs) {
      if (!isObject(tab) || !hasOnlyKeys(tab, ['title', 'child'])) {
        return 'component.tabs[] 必须是只包含 title 和 child 的对象';
      }
      const isDynamicString =
        typeof tab.title === 'string' ||
        (isObject(tab.title) &&
          Object.keys(tab.title).length === 1 &&
          typeof tab.title.path === 'string');
      if (!isDynamicString) {
        return 'component.tabs[].title 必须是字符串或 { path } 绑定';
      }
      if (typeof tab.child !== 'string') return 'component.tabs[].child 必须是字符串';
    }
  }
  if (value.action !== undefined) {
    const actionError = validateAction(value.action);
    if (actionError) return actionError;
  }
  return null;
}

function validatePayload(key: MessageKey, payload: unknown): ProtocolFault | null {
  if (!isObject(payload)) return fault('', `${key} 必须是对象`);
  const unknownField = (allowed: readonly string[]): ProtocolFault | null => {
    const extra = firstUnknownKey(payload, allowed);
    return extra === undefined ? null : fault(jsonPointer(extra), `${key} 包含未知字段`);
  };

  if (key === 'createSurface') {
    const extra = unknownField(['surfaceId', 'catalogId', 'theme', 'sendDataModel']);
    if (extra) return extra;
    if (typeof payload.surfaceId !== 'string') {
      return fault('/surfaceId', 'createSurface.surfaceId 必须是字符串');
    }
    if (isUnsafeSegment(payload.surfaceId)) {
      return fault(
        '/surfaceId',
        'createSurface.surfaceId 不得为保留字 __proto__/constructor/prototype',
      );
    }
    if (typeof payload.catalogId !== 'string') {
      return fault('/catalogId', 'createSurface.catalogId 必须是字符串');
    }
    if (payload.theme !== undefined && !isObject(payload.theme)) {
      return fault('/theme', 'createSurface.theme 必须是对象');
    }
    if (payload.sendDataModel === true) {
      return fault('/sendDataModel', '当前 Agent 线不支持 sendDataModel');
    }
    if (payload.sendDataModel !== undefined && typeof payload.sendDataModel !== 'boolean') {
      return fault('/sendDataModel', 'createSurface.sendDataModel 必须是布尔值');
    }
    return null;
  }

  if (key === 'updateComponents') {
    const extra = unknownField(['surfaceId', 'components']);
    if (extra) return extra;
    if (typeof payload.surfaceId !== 'string') {
      return fault('/surfaceId', 'updateComponents.surfaceId 必须是字符串');
    }
    if (isUnsafeSegment(payload.surfaceId)) {
      return fault(
        '/surfaceId',
        'updateComponents.surfaceId 不得为保留字 __proto__/constructor/prototype',
      );
    }
    if (!Array.isArray(payload.components) || payload.components.length === 0) {
      return fault('/components', 'updateComponents.components 必须是非空数组');
    }
    for (const [index, component] of payload.components.entries()) {
      const error = validateComponent(component);
      if (error) return fault(`/components/${index}`, error);
    }
    return null;
  }

  if (key === 'updateDataModel') {
    const extra = unknownField(['surfaceId', 'path', 'value']);
    if (extra) return extra;
    if (typeof payload.surfaceId !== 'string') {
      return fault('/surfaceId', 'updateDataModel.surfaceId 必须是字符串');
    }
    if (isUnsafeSegment(payload.surfaceId)) {
      return fault(
        '/surfaceId',
        'updateDataModel.surfaceId 不得为保留字 __proto__/constructor/prototype',
      );
    }
    if (payload.path !== undefined && typeof payload.path !== 'string') {
      return fault('/path', 'updateDataModel.path 必须是字符串');
    }
    return null;
  }

  const extra = unknownField(['surfaceId']);
  if (extra) return extra;
  if (typeof payload.surfaceId !== 'string') {
    return fault('/surfaceId', 'deleteSurface.surfaceId 必须是字符串');
  }
  if (isUnsafeSegment(payload.surfaceId)) {
    return fault(
      '/surfaceId',
      'deleteSurface.surfaceId 不得为保留字 __proto__/constructor/prototype',
    );
  }
  return null;
}

/**
 * 校验当前 Nexus Runtime Profile。入参必须已通过 `validateProtocolMessage`。
 * 返回 ok 时不改变对象身份，仅将 unknown 收窄为协议消息。
 */
export function validateNexusProfileMessage(value: unknown): A2UIError | null {
  if (!isObject(value)) {
    return { code: 'FEATURE_UNSUPPORTED', message: 'A2UI 消息必须是对象' };
  }
  if (value.version !== PROTOCOL_VERSION) {
    return { code: 'FEATURE_UNSUPPORTED', message: 'version 必须是 v0.9', path: '/version' };
  }

  const keys = Object.keys(value).filter((key): key is MessageKey =>
    (MESSAGE_KEYS as readonly string[]).includes(key),
  );
  if (keys.length !== 1) {
    return { code: 'FEATURE_UNSUPPORTED', message: '消息必须且只能包含一个 A2UI payload' };
  }
  const extra = firstUnknownKey(value, ['version', ...MESSAGE_KEYS]);
  if (extra !== undefined) {
    return {
      code: 'FEATURE_UNSUPPORTED',
      message: '消息信封包含未知字段',
      path: jsonPointer(extra),
    };
  }

  const key = keys[0] as MessageKey;
  const payloadFault = validatePayload(key, value[key]);
  if (payloadFault) {
    return {
      code: 'FEATURE_UNSUPPORTED',
      message: payloadFault.message,
      ...payloadErrorLocation(value[key], payloadFault.path),
    };
  }
  if (containsUnsupportedFunctionCall(value[key], key === 'updateComponents')) {
    return {
      code: 'FEATURE_UNSUPPORTED',
      message: '当前 Agent 线不支持 FunctionCall',
    };
  }
  return null;
}

/** Backward-compatible entry: protocol validity plus the current Nexus profile. */
export function validateA2UIMessage(value: unknown): ParseResult {
  const protocolResult = validateProtocolMessage(value);
  if (!protocolResult.ok) return protocolResult;
  const profileError = validateNexusProfileMessage(protocolResult.message);
  if (profileError) return { ok: false, error: profileError };
  return protocolResult;
}

/** 兼容既有 API 的布尔校验入口。 */
export function isA2UIMessage(value: unknown): value is A2UIMessage {
  return validateA2UIMessage(value).ok;
}
