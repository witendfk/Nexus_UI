/**
 * Nexus UI —— 发行产物检查规则（S5.0 起，S5.2.5 扩充）。
 *
 * 只看「打包后能拿到什么」：对解包后的包目录做静态核对，不 import 源码、不借
 * workspace 解析。唯一的例外是「依赖是否自带类型」：判断的是依赖包自身的属性，
 * 从 workspace 的包目录解析该依赖来读它的清单。规则与 CLI 分离，证伪测试直接喂
 * 构造出来的包目录。
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import validateNpmPackageLicense from 'validate-npm-package-license';

/** npm 始终随包发布的文件；即使没写进 files 也不算越界。 */
export const ALWAYS_INCLUDED = new Set([
  'package.json',
  'README',
  'README.md',
  'LICENSE',
  'LICENSE.md',
  'CHANGELOG',
  'CHANGELOG.md',
]);

/** 列出目录下全部文件的相对路径（POSIX 分隔、排序）。 */
export function listFiles(dir) {
  const out = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(relative(dir, full).split(sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

const GLOB_CHARS = /[*?[\]!{}]/;

function segmentToRegExp(segment) {
  let out = '';
  for (const ch of segment) {
    if (ch === '*') out += '[^/]*';
    else if (ch === '?') out += '[^/]';
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return out;
}

/** files 数组条目的最小匹配：字面路径/目录按前缀，含通配符的条目按 glob；命中目录即包含其下全部。 */
export function matchesFilesEntry(relPath, entry) {
  const normalized = entry.replace(/\/+$/, '');
  if (!GLOB_CHARS.test(normalized)) {
    return relPath === normalized || relPath.startsWith(`${normalized}/`);
  }
  // `**` 展开后自带尾部斜杠，其余段补斜杠后再去掉末尾那个。
  const source = normalized
    .split('/')
    .map((segment) => (segment === '**' ? '(?:.*/)?' : `${segmentToRegExp(segment)}/`))
    .join('')
    .replace(/\/$/, '');
  return new RegExp(`^(?:${source})(?:/.*)?$`).test(relPath);
}

const SPECIFIER_PATTERNS = [
  /\b(?:from|import)\s*['"]([^'"\n]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"\n]+)['"]/g,
];

/** 取出 JS 文本里的模块说明符（静态 import / export-from 与字面量动态 import）。 */
export function collectSpecifiers(code) {
  const found = new Set();
  for (const pattern of SPECIFIER_PATTERNS) {
    pattern.lastIndex = 0;
    let match = pattern.exec(code);
    while (match !== null) {
      found.add(match[1]);
      match = pattern.exec(code);
    }
  }
  return [...found];
}

/** 裸说明符对应的包名：`@scope/name/sub` → `@scope/name`，`name/sub` → `name`。 */
export function packageNameOf(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/** 包名对应的 DefinitelyTyped 包名：`koa` → `@types/koa`，`@koa/router` → `@types/koa__router`。 */
export function typesPackageNameOf(name) {
  return name.startsWith('@') ? `@types/${name.slice(1).replace('/', '__')}` : `@types/${name}`;
}

function hasTypesCondition(target) {
  if (typeof target === 'string') return false;
  if (Array.isArray(target)) return target.some(hasTypesCondition);
  return (
    target !== null &&
    typeof target === 'object' &&
    Object.entries(target).some(([key, value]) => key === 'types' || hasTypesCondition(value))
  );
}

/**
 * 依赖是否自带类型声明：从 resolveFrom（workspace 包目录）逐级查 node_modules 找到该依赖的
 * package.json，读 types/typings、exports 里的 types 条件或包根 index.d.ts。这里刻意不经
 * `require.resolve('<包>/package.json')`：依赖的 exports 没导出 ./package.json 时它会抛错，
 * 把「自带类型」误判成「无法确认」。找不到依赖时返回 'unknown'——不能证明的事不替它
 * 通过，由调用方按未确认上报。
 */
export function shipsOwnTypes(name, resolveFrom) {
  try {
    const manifestPath = dependencyManifestPath(name, resolveFrom);
    if (manifestPath === null) return 'unknown';
    const dependency = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const shipped =
      typeof dependency.types === 'string' ||
      typeof dependency.typings === 'string' ||
      hasTypesCondition(dependency.exports) ||
      existsSync(join(dirname(manifestPath), 'index.d.ts'));
    return shipped ? 'yes' : 'no';
  } catch {
    return 'unknown';
  }
}

/** 仿 Node 的查找规则：从 startingDir 起逐级找 node_modules/<name>/package.json。 */
function dependencyManifestPath(name, startingDir) {
  for (let dir = resolve(startingDir); ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name, 'package.json');
    if (existsSync(candidate)) return candidate;
    if (dirname(dir) === dir) return null;
  }
}

const ENGINES_LOWER_BOUND = /^(?:>=\s*|\^|~\s*)?(\d+)/;

/** 版本范围的下界是否正好覆盖给定主版本。 */
function coversMajor(declared, major) {
  const lower = ENGINES_LOWER_BOUND.exec(declared);
  return lower !== null && Number(lower[1]) === major;
}

function hashFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * 是否为 SPDX 许可标识符或表达式（MIT、Apache-2.0、MIT OR Apache-2.0）。用 npm 发布时自带的
 * 校验器判断，与 registry 的口径一致。只接受 SPDX：npm 同样放行的「UNLICENSED」与
 * 「SEE LICENSE IN <文件>」不算声明了许可。
 */
export function isSpdxLike(value) {
  if (typeof value !== 'string') return false;
  const result = validateNpmPackageLicense(value);
  return result.validForNewPackages === true && result.spdx === true;
}

/** 包根的许可全文文件名（npm 始终随包发布）。 */
const LICENSE_FILE = /^(?:LICEN[SC]E|LICEN[SC]E\.(?:md|txt))$/i;

/** repository 字段的 url：字符串直接就是地址，对象取其 url；形状不对返回 undefined。 */
function repositoryUrlOf(repository) {
  if (typeof repository === 'string') return repository;
  if (repository === null || typeof repository !== 'object' || Array.isArray(repository))
    return undefined;
  return typeof repository.url === 'string' ? repository.url : undefined;
}

/** author 字段的名字：字符串直接就是署名，对象取其 name；形状不对返回 undefined。 */
function authorNameOf(author) {
  if (typeof author === 'string') return author;
  if (author === null || typeof author !== 'object' || Array.isArray(author)) return undefined;
  return typeof author.name === 'string' ? author.name : undefined;
}

function isFileInside(root, path) {
  return path.startsWith(resolve(root) + sep) && existsSync(path) && statSync(path).isFile();
}

/**
 * 核对一个解包后的包目录，返回全部问题（空数组即通过）。
 * expectations：{ rootEngines: { node, pnpm }, nodeMajor }。
 * resolveFrom：workspace 里本包的目录，仅用于解析依赖以判断其是否自带类型；缺省为包目录自身。
 */
export function inspectPackage(pkgDir, expectations = {}, { resolveFrom = pkgDir } = {}) {
  const findings = [];
  const add = (rule, message, file) => {
    findings.push({ rule, message, ...(file ? { file } : {}) });
  };

  const manifestPath = join(pkgDir, 'package.json');
  if (!existsSync(manifestPath)) {
    add('manifest', '缺少 package.json');
    return findings;
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    add('manifest', `package.json 不是合法 JSON：${error.message}`);
    return findings;
  }

  // 1. 基本字段
  if (manifest.type !== 'module') add('manifest', 'type 必须是 "module"（首发只发 ESM）');
  if (typeof manifest.name !== 'string' || manifest.name === '') add('manifest', '缺少 name');
  if (typeof manifest.version !== 'string' || !/^\d+\.\d+\.\d+/.test(manifest.version)) {
    add('manifest', 'version 必须是 semver');
  }
  if (manifest.sideEffects !== false) {
    add('side-effects', '须声明 "sideEffects": false：import 不得有副作用，由加载探针逐模块验证');
  }

  // 2. files 声明与越界文件
  const declaredFiles = Array.isArray(manifest.files) ? manifest.files : null;
  const files = listFiles(pkgDir);
  if (declaredFiles === null || declaredFiles.length === 0) {
    add('files-declared', '未声明 files：npm 会把整个包目录打进 tarball');
  } else {
    for (const file of files) {
      const covered = declaredFiles.some(
        (entry) => typeof entry === 'string' && matchesFilesEntry(file, entry),
      );
      if (!ALWAYS_INCLUDED.has(file) && !covered) {
        add('unexpected-file', '不在 files 声明范围内的文件被打进了包', file);
      }
    }
  }

  // 3. 入口与类型目标必须真实存在于包内
  const exportsField = manifest.exports;
  const rootEntry =
    exportsField && typeof exportsField === 'object' && !Array.isArray(exportsField)
      ? exportsField['.']
      : undefined;
  const entryConditions =
    rootEntry && typeof rootEntry === 'object' && !Array.isArray(rootEntry) ? rootEntry : {};
  if (rootEntry === undefined) add('missing-entry', '缺少 exports["."]');
  for (const condition of ['types', 'import']) {
    if (!entryConditions[condition]) add('missing-entry', `exports["."] 缺少 "${condition}" 条件`);
  }
  const exportedTypes = entryConditions.types;
  if (
    typeof manifest.types !== 'string' ||
    (typeof exportedTypes === 'string' && manifest.types !== exportedTypes)
  ) {
    add(
      'missing-entry',
      '顶层 types 须声明且与 exports["."].types 一致（moduleResolution 为 node10 的消费方只读顶层字段）',
    );
  }
  const entryTargets = [];
  const collectTargets = (target) => {
    if (typeof target === 'string') entryTargets.push(target);
    else if (Array.isArray(target)) target.forEach(collectTargets);
    else if (target && typeof target === 'object') Object.values(target).forEach(collectTargets);
  };
  collectTargets(rootEntry);
  for (const field of ['main', 'module', 'types']) {
    if (typeof manifest[field] === 'string') entryTargets.push(manifest[field]);
  }
  for (const target of entryTargets) {
    if (!target.startsWith('./') || target.includes('..')) {
      add('missing-entry', `入口必须是包内相对路径（"./" 开头且不含 ".."）：${target}`);
    } else if (!isFileInside(pkgDir, resolve(pkgDir, target))) {
      add('missing-entry', `入口目标不存在：${target}`);
    }
  }

  // 4. 每个 .js 都有同名 .d.ts
  const fileSet = new Set(files);
  for (const file of files) {
    if (file.endsWith('.js') && !fileSet.has(`${file.slice(0, -3)}.d.ts`)) {
      add('missing-types', '缺少同名 .d.ts', file);
    }
  }

  // 5. 导入说明符：相对路径必须原样可解析，裸包必须已声明，声明了的必须真在用
  const runtimeDependencies = Object.keys(manifest.dependencies ?? {});
  const optionalPeers = new Set(
    Object.entries(manifest.peerDependenciesMeta ?? {})
      .filter(([, meta]) => meta?.optional === true)
      .map(([name]) => name),
  );
  const declared = new Set([
    ...runtimeDependencies,
    ...Object.keys(manifest.peerDependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
  ]);
  const usedBare = new Set();
  const usedTypes = new Set();
  for (const file of files) {
    const isModule = file.endsWith('.js');
    const isDeclaration = file.endsWith('.d.ts');
    if (!isModule && !isDeclaration) continue;
    const code = readFileSync(join(pkgDir, file), 'utf8');
    for (const specifier of collectSpecifiers(code)) {
      if (specifier.startsWith('.')) {
        if (!isModule) continue;
        const target = resolve(dirname(join(pkgDir, file)), specifier);
        if (!isFileInside(pkgDir, target)) {
          add(
            'unresolved-import',
            `相对导入无法原样解析（Node ESM 不补扩展名、不找目录）：${specifier}`,
            file,
          );
        }
      } else if (!specifier.startsWith('#')) {
        const name = packageNameOf(specifier);
        if (isBuiltin(name)) continue;
        if (isDeclaration) {
          // 类型导入：算作该包与其 @types 替身“在用”，声明与否同样受约束。
          usedTypes.add(name);
          usedTypes.add(typesPackageNameOf(name));
        } else {
          usedBare.add(name);
        }
        if (!declared.has(name)) {
          add(
            'undeclared-dependency',
            `导入了未在 dependencies/peerDependencies 声明的包：${name}`,
            file,
          );
        }
      }
    }
  }
  for (const name of runtimeDependencies) {
    if (!usedBare.has(name) && !usedTypes.has(name)) {
      add('unused-dependency', `声明了运行时依赖但包内没有任何导入：${name}`);
    }
  }

  // 5b. 公开类型声明引用的外部包，类型必须随本包的依赖声明到达使用方（2026-12-15：
  //     server 的 .d.ts 引用 koa/@koa/router 类型，而对应 @types 包只在 devDependencies，
  //     关掉 skipLibCheck 的宿主引用 server 即报错）。dependencies 与可选 peer 由本包负责：
  //     该包自带类型，或把 @types/<包> 写进 dependencies；必装 peer 的类型由使用方自备。
  for (const file of files) {
    if (!file.endsWith('.d.ts')) continue;
    const code = readFileSync(join(pkgDir, file), 'utf8');
    for (const specifier of collectSpecifiers(code)) {
      const name = packageNameOf(specifier);
      if (
        specifier.startsWith('.') ||
        specifier.startsWith('#') ||
        isBuiltin(name) ||
        !(runtimeDependencies.includes(name) || optionalPeers.has(name))
      ) {
        continue;
      }
      const typesName = typesPackageNameOf(name);
      if (runtimeDependencies.includes(typesName)) continue;
      const shipped = shipsOwnTypes(name, resolveFrom);
      if (shipped === 'unknown') {
        add(
          'unresolved-type-dependency',
          `公开类型声明导入了 ${name}，但无法确认它是否自带类型（workspace 里解析不到）：请核对，或把 ${typesName} 写进 dependencies`,
          file,
        );
      } else if (shipped === 'no') {
        add(
          'unresolved-type-dependency',
          `公开类型声明导入了 ${name}，但它的类型不会随包到达使用方：${name} 不自带类型，须把 ${typesName} 写进 dependencies`,
          file,
        );
      }
    }
  }

  // 6. source map 的 sources 必须在包内可解析，不发布指向缺失源文件的调试资源
  for (const file of files) {
    if (!file.endsWith('.map')) continue;
    let map;
    try {
      map = JSON.parse(readFileSync(join(pkgDir, file), 'utf8'));
    } catch (error) {
      add('dangling-source-map', `source map 不是合法 JSON：${error.message}`, file);
      continue;
    }
    for (const source of Array.isArray(map.sources) ? map.sources : []) {
      if (typeof source !== 'string') continue;
      if (!isFileInside(pkgDir, resolve(dirname(join(pkgDir, file)), source))) {
        add('dangling-source-map', `source map 指向包内不存在的源文件：${source}`, file);
      }
    }
  }

  // 7. engines：node 必须声明并与根一致；pnpm 只在声明时要求一致（发布包不约束宿主的包管理器）
  const engines = manifest.engines ?? {};
  const declaredNode = engines.node;
  const expectedNode = expectations.rootEngines?.node;
  if (typeof declaredNode !== 'string' || declaredNode === '') {
    add('engines-mismatch', 'engines.node 未声明');
  } else if (expectedNode && declaredNode !== expectedNode) {
    add(
      'engines-mismatch',
      `engines.node 为 "${declaredNode}"，与根 package.json 的 "${expectedNode}" 不一致`,
    );
  } else if (
    expectations.nodeMajor !== undefined &&
    !coversMajor(declaredNode, expectations.nodeMajor)
  ) {
    add(
      'engines-mismatch',
      `engines.node 下界须覆盖 .nvmrc 基线 ${expectations.nodeMajor}，实际 "${declaredNode}"`,
    );
  }
  const expectedPnpm = expectations.rootEngines?.pnpm;
  if (
    typeof engines.pnpm === 'string' &&
    engines.pnpm !== '' &&
    expectedPnpm &&
    engines.pnpm !== expectedPnpm
  ) {
    add(
      'engines-mismatch',
      `engines.pnpm 为 "${engines.pnpm}"，与根 package.json 的 "${expectedPnpm}" 不一致`,
    );
  }

  // 8. 发行元数据：license 须是 SPDX 标识符；声明了许可，许可全文须随包并与仓库根的 LICENSE
  //    一致（expectations.rootLicensePath 给出根 LICENSE 的位置）；repository 与 author 须声明
  if (manifest.license === undefined) {
    add('license', '未声明 license：发布包须以 SPDX 许可标识符声明许可');
  } else if (!isSpdxLike(manifest.license)) {
    add('license', `license "${String(manifest.license)}" 不是 SPDX 许可标识符或表达式`);
  }
  if (manifest.license !== undefined) {
    const shipped = files.filter((file) => !file.includes('/') && LICENSE_FILE.test(file));
    const rootLicense = expectations.rootLicensePath;
    if (shipped.length === 0) {
      add('license-file', '声明了许可，但包内没有 LICENSE：许可全文须随包一起到达使用方');
    } else if (statSync(join(pkgDir, shipped[0])).size === 0) {
      add('license-file', 'LICENSE 是空文件', shipped[0]);
    } else if (rootLicense !== undefined) {
      if (!existsSync(rootLicense)) {
        add(
          'license-file',
          `仓库根没有 LICENSE（期望在 ${rootLicense}），无法核对包内许可全文`,
          shipped[0],
        );
      } else if (hashFile(join(pkgDir, shipped[0])) !== hashFile(rootLicense)) {
        add('license-file', '包内 LICENSE 与仓库根的 LICENSE 不一致', shipped[0]);
      }
    }
  }
  const repositoryUrl = repositoryUrlOf(manifest.repository);
  if (repositoryUrl === undefined || repositoryUrl.trim() === '') {
    add('repository', 'repository 须声明：字符串，或带非空 url 的对象');
  }
  const authorName = authorNameOf(manifest.author);
  if (authorName === undefined || authorName.trim() === '') {
    add('author', 'author 须声明：字符串，或带非空 name 的对象');
  }
  return findings;
}

/**
 * 核对仓库自身的运行环境声明：根 engines.node 须覆盖 .nvmrc 主版本，engines.pnpm 须覆盖
 * packageManager 指定的 pnpm 主版本。
 */
export function inspectRootEngines(rootEngines, { nodeMajor, pnpmMajor } = {}) {
  const findings = [];
  for (const [field, major] of [
    ['node', nodeMajor],
    ['pnpm', pnpmMajor],
  ]) {
    const declared = rootEngines?.[field];
    if (typeof declared !== 'string' || declared === '') {
      findings.push({ rule: 'engines-mismatch', message: `根 engines.${field} 未声明` });
    } else if (major !== undefined && !coversMajor(declared, major)) {
      findings.push({
        rule: 'engines-mismatch',
        message: `根 engines.${field} 下界须覆盖基线 ${major}，实际 "${declared}"`,
      });
    }
  }
  return findings;
}

/** 逐文件比较两个目录（路径集合 + 内容哈希），返回差异说明；空数组即一致。 */
export function compareDirectories(expectedDir, actualDir) {
  if (!existsSync(expectedDir) || !existsSync(actualDir)) return ['目录不存在，无法比较'];
  const left = new Map(
    listFiles(expectedDir).map((file) => [file, hashFile(join(expectedDir, file))]),
  );
  const right = new Map(
    listFiles(actualDir).map((file) => [file, hashFile(join(actualDir, file))]),
  );
  const diffs = [];
  for (const [file, digest] of left) {
    if (!right.has(file)) diffs.push(`仅解包产物存在：${file}`);
    else if (right.get(file) !== digest) diffs.push(`内容不同：${file}`);
  }
  for (const file of right.keys()) {
    if (!left.has(file)) diffs.push(`仅工作区 dist 存在：${file}`);
  }
  return diffs;
}
