import type { A2UIDiagnostic, Component } from '../protocol/types.js';
import { getByPath } from '../dataModel/index.js';
import {
  MAX_REGEX_PATTERN_LENGTH,
  compileSafeRegExp,
  hasNestedQuantifierRisk,
} from '../checks/index.js';

export type SchemaValueType =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'array'
  | 'object'
  | 'null';

export type DynamicBindingPolicy = 'forbidden' | 'allowed' | 'required';
export type CatalogFieldOrigin = 'official-basic' | 'nexus-extension' | 'host-extension';

/** 组件/字段 origin 的合法枚举；注册闸门据此拒绝未知来源（v1 曾静默放行）。 */
export const CATALOG_FIELD_ORIGINS: readonly CatalogFieldOrigin[] = [
  'official-basic',
  'nexus-extension',
  'host-extension',
];

/**
 * A deterministic JSON-Schema-like subset for catalog component props.
 *
 * `dynamic` is the A2UI extension: a value may be a literal, or `{ path }`
 * pointing to a value in the surface dataModel. Structural fields (`children`,
 * `child`, `tabs`, and `action`) remain owned by the protocol validator.
 * `dynamic` 是绑定能力的唯一权威：未声明即 `forbidden`。
 */
export interface ComponentSchemaNode {
  readonly type?: SchemaValueType;
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minItems?: number;
  readonly items?: ComponentSchemaNode;
  readonly properties?: Readonly<Record<string, ComponentSchemaNode>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
  readonly dynamic?: DynamicBindingPolicy;
}

export interface ComponentPropsSchema extends ComponentSchemaNode {
  readonly type?: 'object';
}

/**
 * v2 字段策略：只承载 origin/componentRef 元数据。绑定能力由 schema 节点的
 * `dynamic` 唯一声明（缺省即 forbidden），`binding` 成员已随 v1 移除。
 */
export interface CatalogFieldPolicy {
  readonly origin?: CatalogFieldOrigin;
  /** The field must be a ComponentId reference (for example Button.child). */
  readonly componentRef?: boolean;
}

export interface CatalogChecksPolicy {
  readonly enabled?: boolean;
  readonly functions?: readonly string[];
  readonly maxRules?: number;
  readonly maxMessageLength?: number;
  readonly maxPatternLength?: number;
}

/** 组件级 action 声明；挂载来源由 CatalogActionDeclaration.sources 统一决定。 */
export interface CatalogComponentActionRequirement {
  /** 为 true 时组件必须携带 action，且必须出现在至少一个 action 的 sources 中。 */
  readonly required?: boolean;
}

export interface CatalogComponentDeclaration {
  /** 必填 props schema；标准组件复用 SDK 提供的同型声明。 */
  readonly schema: ComponentPropsSchema;
  /** 字段元数据（origin/componentRef）；键必须是 schema.properties 已声明字段。 */
  readonly fields?: Readonly<Record<string, CatalogFieldPolicy>>;
  /**
   * 可写输入绑定：绑定属性名 → 值 schema。缺省或空表示该组件无本地输入。
   * 键必须是 schema.properties 中 dynamic 非 forbidden 的可绑定字段；
   * 值 schema 描述浏览器提交的字面值，不得声明 dynamic。
   */
  readonly inputs?: Readonly<Record<string, ComponentSchemaNode>>;
  readonly action?: CatalogComponentActionRequirement;
  /** checks 能力边界；enabled 为 true 时 functions 必须非空。 */
  readonly checks?: CatalogChecksPolicy;
  readonly origin?: CatalogFieldOrigin;
}

export interface CatalogActionDeclaration {
  /** action 名称；与组件挂载的 action.event.name 匹配，单个 Catalog 内唯一。 */
  readonly name: string;
  /** 允许挂载该 action 的组件名；非空、无重复且均为已声明组件。 */
  readonly sources: readonly string[];
  /** 服务端重算后的参数 schema；缺省表示参数必须是空对象。 */
  readonly paramSchema?: ComponentPropsSchema;
}

export interface ComponentSchemaDiagnostic extends A2UIDiagnostic {
  // Intentionally structural: protocol diagnostics remain transport-neutral.
}

const SCHEMA_TYPES: readonly SchemaValueType[] = [
  'string',
  'number',
  'integer',
  'boolean',
  'array',
  'object',
  'null',
];

const DYNAMIC_POLICIES: readonly DynamicBindingPolicy[] = ['forbidden', 'allowed', 'required'];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `{ path }` 数据绑定形状（单键、非空字符串路径）；组件可绑定字段与输入目标共用此判定。 */
export function isDataBinding(value: unknown): value is { path: string } {
  return (
    isObject(value) &&
    Object.keys(value).length === 1 &&
    typeof value.path === 'string' &&
    value.path.length > 0
  );
}

/** 结构键：形状由协议校验负责，props schema 不校验它们的值；Catalog 可以把它们声明为必填。 */
const STRUCTURAL_KEYS: readonly string[] = ['children', 'child', 'tabs', 'checks', 'action'];

export function validateComponentPolicyDiagnostics(
  component: Component,
  declaration: CatalogComponentDeclaration,
): readonly ComponentSchemaDiagnostic[] {
  const diagnostics: ComponentSchemaDiagnostic[] = [];
  const record = component as unknown as Record<string, unknown>;
  for (const key of declaration.schema.required ?? []) {
    if (STRUCTURAL_KEYS.includes(key) && record[key] === undefined) {
      const path = `${component.component}.${key}`;
      diagnostics.push({ path, message: `${path} 是必填字段` });
    }
  }
  const checksEnabled = declaration.checks?.enabled ?? false;
  // action 挂载来源由 Catalog actions 的 sources 决定（见 Registry 诊断），
  // 组件级诊断只负责 required 一致性与 checks 边界；绑定准入由 schema.dynamic 承担，
  // props 字段白名单由 schema 的 additionalProperties 语义承担。
  for (const [field, fieldPolicy] of Object.entries(declaration.fields ?? {})) {
    if (!Object.prototype.hasOwnProperty.call(component, field)) continue;
    const value = component[field];
    const path = `${component.component}.${field}`;
    // 单个引用是字符串，列表引用是字符串数组；空串与空数组元素都不是组件 id。
    if (
      fieldPolicy.componentRef === true &&
      !(
        (typeof value === 'string' && value.length > 0) ||
        (Array.isArray(value) && value.every((id) => typeof id === 'string' && id.length > 0))
      )
    ) {
      diagnostics.push({
        path,
        message: `${path} 必须是组件 id`,
      });
    }
  }

  if (declaration.action?.required === true && component.action === undefined) {
    diagnostics.push({
      path: `${component.component}.action`,
      message: `${component.component} 必须挂载 action`,
    });
  }

  if (!checksEnabled && component.checks !== undefined) {
    diagnostics.push({
      path: `${component.component}.checks`,
      message: `${component.component} 不支持 checks`,
    });
  }

  if (checksEnabled && component.checks !== undefined) {
    const checksPolicy = declaration.checks;
    const maxRules = checksPolicy?.maxRules ?? Number.POSITIVE_INFINITY;
    const maxMessageLength = checksPolicy?.maxMessageLength ?? Number.POSITIVE_INFINITY;
    const maxPatternLength = checksPolicy?.maxPatternLength ?? Number.POSITIVE_INFINITY;
    const functions = new Set(checksPolicy?.functions ?? []);

    if (!Array.isArray(component.checks)) {
      diagnostics.push({
        path: `${component.component}.checks`,
        message: `${component.component}.checks 必须是数组`,
      });
    } else {
      if (component.checks.length > maxRules) {
        diagnostics.push({
          path: `${component.component}.checks`,
          message: `${component.component}.checks 数量不能超过 ${maxRules}`,
        });
      }
      component.checks.forEach((check, index) => {
        const path = `${component.component}.checks[${index}]`;
        if (
          typeof check !== 'object' ||
          check === null ||
          Array.isArray(check) ||
          !Object.keys(check).every((key) => key === 'condition' || key === 'message')
        ) {
          diagnostics.push({
            path,
            message: `${path} 必须是只包含 condition 和 message 的对象`,
          });
          return;
        }
        if (
          typeof check.message !== 'string' ||
          check.message.length === 0 ||
          check.message.length > maxMessageLength
        ) {
          diagnostics.push({
            path: `${path}.message`,
            message: `${path}.message 必须是 1-${maxMessageLength} 个字符`,
          });
        }

        const condition = check.condition;
        const isBooleanBinding =
          typeof condition === 'object' &&
          condition !== null &&
          !Array.isArray(condition) &&
          Object.keys(condition).length === 1 &&
          typeof (condition as { path?: unknown }).path === 'string';
        const isFunctionCall =
          typeof condition === 'object' &&
          condition !== null &&
          !Array.isArray(condition) &&
          'call' in condition;
        if (typeof condition !== 'boolean' && !isBooleanBinding && !isFunctionCall) {
          diagnostics.push({
            path: `${path}.condition`,
            message: `${path}.condition 必须是布尔值、{ path } 或 FunctionCall`,
          });
          return;
        }
        if (!isFunctionCall) return;

        const call = (condition as { call?: unknown }).call;
        if (typeof call !== 'string' || !functions.has(call)) {
          diagnostics.push({
            path: `${path}.condition.call`,
            message: `${path}.condition.call 只支持 ${[...functions].join('/')}`,
          });
          return;
        }
        const args = (condition as { args?: unknown }).args;
        if (typeof args !== 'object' || args === null || Array.isArray(args)) {
          diagnostics.push({
            path: `${path}.condition.args`,
            message: `${path}.condition.args 必须是对象`,
          });
          return;
        }
        const requiredArgs =
          call === 'required' || call === 'email'
            ? ['value']
            : call === 'regex'
              ? ['value', 'pattern']
              : ['value'];
        if (!requiredArgs.every((key) => key in args)) {
          diagnostics.push({
            path: `${path}.condition.args`,
            message: `${path}.condition.args 缺少 ${requiredArgs.join('/')}`,
          });
        }
        const pattern = (args as { pattern?: unknown }).pattern;
        if (call === 'regex') {
          if (typeof pattern !== 'string' || pattern.length > maxPatternLength) {
            diagnostics.push({
              path: `${path}.condition.args.pattern`,
              message: `${path}.condition.args.pattern 必须是不超过 ${maxPatternLength} 个字符的字符串`,
            });
          } else {
            try {
              new RegExp(pattern);
            } catch {
              diagnostics.push({
                path: `${path}.condition.args.pattern`,
                message: `${path}.condition.args.pattern 必须是合法正则表达式`,
              });
            }
          }
        }
      });
    }
  }

  return diagnostics;
}

function describeEnum(values: readonly unknown[]): string {
  return values.map((value) => JSON.stringify(value) ?? 'null').join('/');
}

function typeMatches(value: unknown, type: SchemaValueType): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isObject(value);
    case 'null':
      return value === null;
  }
}

function deepEquals(left: unknown, right: unknown, depth = 0): boolean {
  if (depth > 32) return false;
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => deepEquals(item, right[index], depth + 1))
    );
  }
  if (!isObject(left) || !isObject(right)) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(right, key) &&
        deepEquals(left[key], right[key], depth + 1),
    )
  );
}

type DiagnosticCollector = (path: string, message: string, dataPath?: string) => void;

/** 注册与执行校验共用的受限 schema 关键字；未知关键字注册即拒绝。 */
const ALLOWED_SCHEMA_KEYWORDS: readonly string[] = [
  'type',
  'enum',
  'const',
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  'minItems',
  'items',
  'properties',
  'required',
  'additionalProperties',
  'dynamic',
];

function validateSchemaNode(node: unknown, path: string, depth = 0): string | null {
  if (depth > 32) return `${path} 嵌套深度不能超过 32`;
  if (!isObject(node)) return `${path} 必须是 schema 对象`;

  for (const key of Object.keys(node)) {
    if (!ALLOWED_SCHEMA_KEYWORDS.includes(key)) {
      return `${path} 含不支持的 schema 关键字: ${key}`;
    }
  }

  if (node.type !== undefined && !SCHEMA_TYPES.includes(node.type as SchemaValueType)) {
    return `${path}.type 只支持 ${SCHEMA_TYPES.join('/')}`;
  }
  if (
    node.dynamic !== undefined &&
    !DYNAMIC_POLICIES.includes(node.dynamic as DynamicBindingPolicy)
  ) {
    return `${path}.dynamic 只支持 ${DYNAMIC_POLICIES.join('/')}`;
  }
  if (node.enum !== undefined) {
    if (!Array.isArray(node.enum) || node.enum.length === 0) {
      return `${path}.enum 必须是非空数组`;
    }
    if (
      new Set(node.enum.map((value) => JSON.stringify(value) ?? 'null')).size !== node.enum.length
    ) {
      return `${path}.enum 不能包含重复值`;
    }
  }

  for (const key of ['minLength', 'maxLength'] as const) {
    const value = node[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      return `${path}.${key} 必须是非负整数`;
    }
  }
  if (
    typeof node.minLength === 'number' &&
    typeof node.maxLength === 'number' &&
    node.minLength > node.maxLength
  ) {
    return `${path}.minLength 不能大于 maxLength`;
  }

  for (const key of ['minimum', 'maximum'] as const) {
    const value = node[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return `${path}.${key} 必须是数字`;
    }
  }
  if (
    typeof node.minimum === 'number' &&
    typeof node.maximum === 'number' &&
    node.minimum > node.maximum
  ) {
    return `${path}.minimum 不能大于 maximum`;
  }

  if (node.pattern !== undefined) {
    if (typeof node.pattern !== 'string') return `${path}.pattern 必须是字符串`;
    // 注册闸门与 checks 路径（validator）口径一致：长度上限 + 灾难性回溯启发式。
    if (node.pattern.length > MAX_REGEX_PATTERN_LENGTH) {
      return `${path}.pattern 长度不得超过 ${MAX_REGEX_PATTERN_LENGTH}`;
    }
    if (hasNestedQuantifierRisk(node.pattern)) {
      return `${path}.pattern 含嵌套量词，属不安全正则`;
    }
    // 注册口径与运行期有界求值引擎一致：原生 RegExp 可编译但引擎不支持的
    // 语法（环视、反向引用等）在注册时拒绝，不允许先注册再在取值时失败。
    if (compileSafeRegExp(node.pattern) === null) {
      return `${path}.pattern 含不受支持的语法，无法求值`;
    }
  }

  if (node.minItems !== undefined) {
    if (
      typeof node.minItems !== 'number' ||
      !Number.isInteger(node.minItems) ||
      node.minItems < 0
    ) {
      return `${path}.minItems 必须是非负整数`;
    }
  }

  if (node.items !== undefined) {
    const itemError = validateSchemaNode(node.items, `${path}.items`, depth + 1);
    if (itemError) return itemError;
  }

  if (node.properties !== undefined) {
    if (!isObject(node.properties)) return `${path}.properties 必须是对象`;
    for (const [key, property] of Object.entries(node.properties)) {
      if (!key) return `${path}.properties 的字段名不能为空`;
      const propertyError = validateSchemaNode(property, `${path}.properties.${key}`, depth + 1);
      if (propertyError) return propertyError;
    }
  }

  if (node.required !== undefined) {
    if (
      !Array.isArray(node.required) ||
      node.required.length === 0 ||
      node.required.some((key) => typeof key !== 'string' || key.length === 0)
    ) {
      return `${path}.required 必须是非空字符串数组`;
    }
    const required = new Set(node.required as string[]);
    if (required.size !== node.required.length) {
      return `${path}.required 不能包含重复字段`;
    }
    if (node.properties) {
      for (const key of required) {
        if (!(key in node.properties)) return `${path}.required 引用了未定义字段: ${key}`;
      }
    }
  }

  if (node.additionalProperties !== undefined && typeof node.additionalProperties !== 'boolean') {
    return `${path}.additionalProperties 只支持 true/false`;
  }

  return null;
}

/** Validate a schema definition before it is allowed to enter a registry. */
export function validateComponentSchema(schema: unknown, label: string): void {
  const error = validateSchemaNode(schema, label);
  if (error) throw new Error(error);
  if (isObject(schema) && schema.type !== undefined && schema.type !== 'object') {
    throw new Error(`${label}.type 必须是 object`);
  }
}

/** 递归收集嵌套节点中的 dynamic 声明；输入值 schema 全树不得声明绑定策略。 */
function findNestedDynamic(node: unknown, path: string, depth = 0): string | null {
  if (depth > 32) return null;
  if (!isObject(node)) return null;
  if (node.dynamic !== undefined) {
    return `${path}.dynamic 不受支持：输入值是字面值，不得声明绑定策略`;
  }
  if (node.items !== undefined) {
    const nested = findNestedDynamic(node.items, `${path}.items`, depth + 1);
    if (nested) return nested;
  }
  if (node.properties !== undefined && isObject(node.properties)) {
    for (const [key, property] of Object.entries(node.properties)) {
      const nested = findNestedDynamic(property, `${path}.properties.${key}`, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

/**
 * Validate an input value schema (a single value, not a props object).
 * 值 schema 描述浏览器提交的字面值，全树（含嵌套 properties/items）禁止声明 dynamic。
 */
export function validateInputValueSchema(schema: unknown, label: string): void {
  const error = validateSchemaNode(schema, label);
  if (error) throw new Error(error);
  const nested = findNestedDynamic(schema, label);
  if (nested) throw new Error(nested);
}

/**
 * Validate a browser-submitted input value against the declared value schema.
 * 只做字面值校验（不解析 dataModel 绑定）：值 schema 全树无 `dynamic`，
 * `{ path }` 形状的值一律按「不支持绑定」拒绝。
 */
export function validateInputValueDiagnostics(
  value: unknown,
  schema: ComponentSchemaNode,
  label: string,
): readonly ComponentSchemaDiagnostic[] {
  const diagnostics: ComponentSchemaDiagnostic[] = [];
  collectValueErrors(
    value,
    schema,
    label,
    undefined,
    (path, message) => {
      diagnostics.push({ path, message });
    },
    0,
  );
  return diagnostics;
}

function collectLiteralErrors(
  value: unknown,
  schema: ComponentSchemaNode,
  path: string,
  add: DiagnosticCollector,
  dataPath: string | undefined,
  depth: number,
  dataModel: unknown | undefined,
): void {
  if (depth > 64) {
    add(path, `${path} 嵌套深度不能超过 64`, dataPath);
    return;
  }

  if (schema.type !== undefined && !typeMatches(value, schema.type)) {
    add(path, `${path} 必须是 ${schema.type}`, dataPath);
    return;
  }
  if (schema.enum !== undefined) {
    if (!schema.enum.some((candidate) => deepEquals(candidate, value))) {
      add(path, `${path} 只支持 ${describeEnum(schema.enum)}`, dataPath);
    }
  }
  if (schema.const !== undefined && !deepEquals(schema.const, value)) {
    add(path, `${path} 必须等于 ${JSON.stringify(schema.const) ?? 'null'}`, dataPath);
  }

  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      add(path, `${path} 长度不能小于 ${schema.minLength}`, dataPath);
    }
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
      add(path, `${path} 长度不能超过 ${schema.maxLength}`, dataPath);
    }
    if (schema.pattern !== undefined) {
      // 匹配走有界引擎（与 checks 一致）：不裸 new RegExp——歧义 pattern 的指数
      // 回溯会挂起主线程；编译失败（超限/不受支持语法）产生 schema 诊断。
      const compiled = compileSafeRegExp(schema.pattern);
      if (compiled === null) {
        add(path, `${path}.pattern 不安全或包含不受支持的语法，无法求值`, dataPath);
      } else if (!compiled.test(value)) {
        add(path, `${path} 不符合 schema.pattern`, dataPath);
      }
    }
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      add(path, `${path} 不能小于 ${schema.minimum}`, dataPath);
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      add(path, `${path} 不能超过 ${schema.maximum}`, dataPath);
    }
  }

  if (
    Array.isArray(value) &&
    typeof schema.minItems === 'number' &&
    value.length < schema.minItems
  ) {
    add(path, `${path} 数量不能少于 ${schema.minItems}`, dataPath);
  }

  if (Array.isArray(value) && schema.items) {
    for (const [index, item] of value.entries()) {
      collectValueErrors(
        item,
        schema.items,
        `${path}[${index}]`,
        dataModel,
        add,
        depth + 1,
        dataPath,
      );
    }
  }

  if (!isObject(value)) return;

  const properties = schema.properties ?? {};
  for (const key of schema.required ?? []) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) {
      add(`${path}.${key}`, `${path}.${key} 是必填字段`, dataPath);
    }
  }
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(value)) {
      if (!Object.prototype.hasOwnProperty.call(properties, key)) {
        add(`${path}.${key}`, `${path}.${key} 不是允许的字段`, dataPath);
      }
    }
  }
  for (const [key, propertySchema] of Object.entries(properties)) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    collectValueErrors(
      value[key],
      propertySchema,
      `${path}.${key}`,
      dataModel,
      add,
      depth + 1,
      dataPath,
    );
  }
}

function collectValueErrors(
  value: unknown,
  schema: ComponentSchemaNode,
  path: string,
  dataModel: unknown | undefined,
  add: DiagnosticCollector,
  depth: number,
  inheritedDataPath: string | undefined = undefined,
): void {
  if (depth > 64) {
    add(path, `${path} 嵌套深度不能超过 64`);
    return;
  }

  const dynamic = schema.dynamic ?? 'forbidden';
  if (isDataBinding(value)) {
    if (dynamic === 'forbidden') {
      add(path, `${path} 不支持 { path } 绑定`);
      return;
    }
    if (dataModel === undefined) return;

    const resolved = getByPath(dataModel, value.path);
    if (resolved === undefined) return;
    collectLiteralErrors(resolved, schema, path, add, value.path, depth + 1, dataModel);
    return;
  }

  if (dynamic === 'required') {
    add(path, `${path} 必须是 { path } 绑定`);
    return;
  }
  collectLiteralErrors(value, schema, path, add, inheritedDataPath, depth, dataModel);
}

/**
 * Validate catalog-specific props. Protocol-owned fields are intentionally
 * omitted so this validator composes with, rather than duplicates, A2UI checks.
 */
export function validateComponentProps(
  component: Component,
  schema: ComponentPropsSchema,
  dataModel?: unknown,
): string | null {
  return validateComponentPropsDiagnostics(component, schema, dataModel)[0]?.message ?? null;
}

/** Validate props and return every deterministic schema violation. */
export function validateComponentPropsDiagnostics(
  component: Component,
  schema: ComponentPropsSchema,
  dataModel?: unknown,
): readonly ComponentSchemaDiagnostic[] {
  const {
    id: _id,
    component: _component,
    children: _children,
    child: _child,
    tabs: _tabs,
    action: _action,
    checks: _checks,
    ...props
  } = component;

  const diagnostics: ComponentSchemaDiagnostic[] = [];
  // 结构键不参与 props 校验：形状归协议校验，必填归策略诊断（上面已报过）。
  const declaredRequired = schema.required ?? [];
  const required = declaredRequired.filter((key) => !STRUCTURAL_KEYS.includes(key));
  const propsSchema =
    required.length === declaredRequired.length ? schema : { ...schema, required };
  collectValueErrors(
    props,
    propsSchema,
    component.component,
    dataModel,
    (path, message, dataPath) => {
      diagnostics.push(dataPath === undefined ? { path, message } : { path, message, dataPath });
    },
    0,
  );
  return diagnostics;
}
