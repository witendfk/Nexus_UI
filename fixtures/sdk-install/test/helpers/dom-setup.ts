import { JSDOM, VirtualConsole } from 'jsdom';

/**
 * 在 Node 里装上最小浏览器环境，供 React 渲染。
 *
 * 必须是 DOM 测试文件的第一个 import，且本文件不得 import react/react-dom：
 * react-dom 在模块初始化时判断有没有 DOM，环境装得比它晚就按“无 DOM”运行。
 * fetch 保留 Node 原生的：会话经它访问真实的本地服务。
 *
 * 页面里未捕获的错误与控制台 error 不直接打印，而是记下来（见 pageErrors）：
 * 事件处理器里抛出的错只会体现为“页面没反应”，用例应当因为“控制台有报错”失败，
 * 而不是等到某个等待超时。
 */
const consoleErrors: string[] = [];
const consoleWarnings: string[] = [];
const describe = (value: unknown): string =>
  value instanceof Error ? value.message : String(value);
const stackOf = (error: unknown): string => {
  const stack = error instanceof Error ? error.stack : undefined;
  return stack === undefined ? '' : `\n${stack.split('\n').slice(1, 5).join('\n')}`;
};
const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', (error: Error & { detail?: unknown }) => {
  // detail 是页面脚本里真正抛出的异常（没有时 error 本身就是）。
  const thrown = error.detail;
  const message =
    thrown instanceof Error
      ? `页面未捕获的异常：${thrown.message}${stackOf(thrown)}`
      : `页面错误：${describe(error)}${stackOf(error)}`;
  consoleErrors.push(message);
});
virtualConsole.on('error', (...args: unknown[]) => {
  consoleErrors.push(`console.error：${args.map(describe).join(' ')}`);
});
virtualConsole.on('warn', (...args: unknown[]) => {
  consoleWarnings.push(`console.warn：${args.map(describe).join(' ')}`);
});

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://127.0.0.1/',
  virtualConsole,
});
const source = dom.window as unknown as Record<string, unknown>;

// 这些名字 Node 全局里本来就有（Event、navigator 等），必须换成 jsdom 的实现：
// DOM 元素只认自己文档里的事件类。
const REPLACED = [
  'window',
  'document',
  'navigator',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'Event',
  'UIEvent',
  'MouseEvent',
  'KeyboardEvent',
  'InputEvent',
  'FocusEvent',
  'CustomEvent',
  'DocumentFragment',
  'MutationObserver',
  'getComputedStyle',
];
for (const name of REPLACED) {
  Object.defineProperty(globalThis, name, {
    value: name === 'window' ? dom.window : source[name],
    configurable: true,
    writable: true,
  });
}
// 告诉 React：这里由测试用 act 驱动，状态更新落在 act 之外时直接报错而不是静默。
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
  value: true,
  configurable: true,
  writable: true,
});

/** 自上次 resetPageConsole 以来，页面里未捕获的异常与 console.error（相当于 DevTools 的红色报错）。 */
export function pageErrors(): readonly string[] {
  return [...consoleErrors];
}

/** 同期的 console.warn：只供排查，不作为失败条件。 */
export function pageWarnings(): readonly string[] {
  return [...consoleWarnings];
}

export function resetPageConsole(): void {
  consoleErrors.length = 0;
  consoleWarnings.length = 0;
}
