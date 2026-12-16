/**
 * Nexus UI —— 模块加载副作用探针（S5.0 起，S5.2.5 支持逐模块）。
 *
 * 子进程里先给全局副作用装记录器，再按顺序 import 目标模块。监听一律记录；定时器、
 * 输出、process 事件挂载与环境读取只归因到包自身代码（最近一层调用帧位于包目录），
 * Node 内部与第三方依赖的触发不算。import 后新增的全局属性与残留句柄单独上报。
 *
 * checkLoadSideEffects 在父进程调用；probeLoad 只在子进程里跑。
 */
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MARKER = '__NEXUS_PROBE__';

/** 调用栈里最近一层非探针、非 Node 内部的帧所在文件（绝对路径）；取不到返回 null。 */
function callerFile() {
  const frames = (new Error().stack ?? '').split('\n').slice(1);
  const caller = frames.find(
    (line) =>
      !line.includes('(node:') &&
      !line.includes('node:internal') &&
      !line.includes(import.meta.url),
  );
  if (caller === undefined) return null;
  const match = /\b((?:file:\/\/)?\/[^\s():]+):\d+:\d+/.exec(caller);
  if (match === null) return null;
  return match[1].startsWith('file://') ? fileURLToPath(match[1]) : match[1];
}

const toPosix = (value) => value.split(sep).join('/');

/** 规范到真实路径：调用栈里是解析过符号链接的路径（如 macOS 的 /var → /private/var）。 */
function realPath(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export async function probeLoad(entryUrls, packageRoot) {
  const root = realPath(packageRoot);
  const violations = [];
  let armed = false;
  let currentEntry = null;
  const report = (kind, detail, entry = currentEntry) => {
    violations.push({ kind, detail, entry });
  };
  /** 只记录包自身代码触发的副作用，并带上触发的模块。 */
  const attributed = (kind, detail) => {
    if (!armed) return;
    const file = callerFile();
    if (file === null) return;
    const realFile = realPath(file);
    if (realFile.startsWith(`${root}${sep}`)) {
      report(kind, detail, toPosix(relative(root, realFile)));
    }
  };

  const net = await import('node:net');
  const realListen = net.Server.prototype.listen;
  net.Server.prototype.listen = function listen(...args) {
    if (armed) {
      // 只记录不真正监听：句柄会拖住进程，且违规已经被抓到。
      report('listen', '加载期间调用了 server.listen()');
      return this;
    }
    return realListen.apply(this, args);
  };

  Object.defineProperty(process, 'env', {
    value: new Proxy(process.env, {
      get(target, key, receiver) {
        if (typeof key === 'string') attributed('env', `加载期间读取 process.env.${key}`);
        return Reflect.get(target, key, receiver);
      },
    }),
    configurable: true,
    enumerable: true,
    writable: true,
  });

  for (const name of ['setTimeout', 'setInterval', 'setImmediate']) {
    const real = globalThis[name];
    globalThis[name] = function timer(...args) {
      attributed('timer', `加载期间调用了 ${name}()`);
      return real.apply(this, args);
    };
  }

  for (const stream of [process.stdout, process.stderr]) {
    const real = stream.write.bind(stream);
    stream.write = function write(...args) {
      attributed('output', '加载期间有输出');
      return real(...args);
    };
  }

  const realOn = process.on.bind(process);
  const tracedOn = function on(event, ...rest) {
    attributed('process-on', `加载期间挂载 process 事件：${String(event)}`);
    return realOn(event, ...rest);
  };
  for (const name of ['on', 'addListener', 'once', 'prependListener']) process[name] = tracedOn;

  // 全局属性与句柄都只看 import 带来的增量：进程自身的 stdio 等不计。
  const countResources = () => {
    const counts = new Map();
    for (const kind of process.getActiveResourcesInfo()) {
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
    return counts;
  };
  const baseline = countResources();
  const globalNames = new Set(Object.getOwnPropertyNames(globalThis));

  let namespace;
  const importErrors = [];
  armed = true;
  for (const [index, url] of entryUrls.entries()) {
    currentEntry = toPosix(relative(packageRoot, fileURLToPath(url)));
    try {
      const loaded = await import(url);
      if (index === 0) namespace = loaded;
    } catch (error) {
      importErrors.push({ entry: currentEntry, error: String((error && error.stack) || error) });
    }
  }
  armed = false;

  const addedGlobals = Object.getOwnPropertyNames(globalThis).filter(
    (name) => !globalNames.has(name),
  );
  if (addedGlobals.length > 0) {
    report('global', `import 后新增全局属性：${addedGlobals.join(', ')}`, null);
  }

  const surplus = [];
  for (const [kind, count] of countResources()) {
    const added = count - (baseline.get(kind) ?? 0);
    if (added > 0) surplus.push(added > 1 ? `${kind}×${added}` : kind);
  }
  if (surplus.length > 0) report('handle', `import 后新增句柄：${surplus.join(', ')}`, null);

  return {
    violations,
    importErrors,
    importError: importErrors[0]?.error ?? null,
    exportNames: namespace ? Object.keys(namespace).sort() : [],
  };
}

/**
 * 在干净子进程里按顺序加载模块并取回探针报告。
 * target：{ entryPaths（单个路径或数组，首个须为根入口）, packageRoot, timeoutMs }。
 */
export function checkLoadSideEffects({ entryPaths, packageRoot, timeoutMs = 20000 }) {
  const entries = (Array.isArray(entryPaths) ? entryPaths : [entryPaths]).map(
    (path) => pathToFileURL(path).href,
  );
  const code = [
    `const { probeLoad } = await import(${JSON.stringify(import.meta.url)});`,
    `const report = await probeLoad(${JSON.stringify(entries)}, ${JSON.stringify(packageRoot)});`,
    `process.stdout.write('\\n${MARKER}' + JSON.stringify(report) + '\\n');`,
    'process.exit(0);',
  ].join('\n');
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    encoding: 'utf8',
    timeout: timeoutMs,
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' },
  });
  const line = (result.stdout ?? '').split('\n').find((text) => text.startsWith(MARKER));
  if (!line) {
    const detail = result.error
      ? `子进程异常结束：${result.error.message}`
      : `未取得探针报告：${(result.stderr ?? '').trim().slice(0, 400)}`;
    return {
      violations: [{ kind: 'no-report', detail, entry: null }],
      importErrors: [],
      importError: null,
      exportNames: [],
    };
  }
  return JSON.parse(line.slice(MARKER.length));
}
