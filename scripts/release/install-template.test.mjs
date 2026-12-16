/**
 * 仓外安装夹具模板的约束测试（S5.3.2 / S5.3.5）：模板自己不许“抄近路”。
 *
 * 仓外安装要回答的是“别人能不能在仓库之外把 SDK 装上并用起来”，所以模板必须真的像
 * 一个仓外项目：Nexus 只经四个本地 tarball、只 import 公开根入口、相对 import 不逃出
 * 模板目录、不被 workspace 纳入，并且给 @nexus-ui scope 留着连不上的 registry。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { listFiles } from './artifact-rules.mjs';
import { PACKAGES, pnpmCommand } from './pack-current.mjs';

const repoRoot = resolve(fileURLToPath(import.meta.url), '../../..');
const templateDir = join(repoRoot, 'fixtures', 'sdk-install');
const PUBLIC_ENTRY = /^@nexus-ui\/(core|client|react|server)$/;
const ANY_IMPORT = /\b(?:from|import)\s*\(?\s*['"]([^'"]*)['"]/g;
const RELATIVE_IMPORT = /\b(?:from|import)\s*\(?\s*['"](\.[^'"]*)['"]/g;

function sourceFiles() {
  return listFiles(templateDir).filter(
    (file) => /\.(ts|tsx|json|html)$/.test(file) || file.endsWith('.npmrc'),
  );
}

test('Nexus 只经四个本地 tarball 引入，没有 workspace:/link: 与绝对路径', () => {
  const manifest = JSON.parse(readFileSync(join(templateDir, 'package.json'), 'utf8'));
  for (const shortName of PACKAGES) {
    assert.equal(
      manifest.dependencies[`@nexus-ui/${shortName}`],
      `file:./tarballs/__TARBALL_${shortName}__`,
    );
  }
  assert.deepEqual(
    Object.keys(manifest.dependencies)
      .filter((name) => name.startsWith('@nexus-ui/'))
      .sort(),
    PACKAGES.map((name) => `@nexus-ui/${name}`).sort(),
  );
  assert.equal(manifest.pnpm.overrides['@nexus-ui/core'], 'file:./tarballs/__TARBALL_core__');
  assert.equal(manifest.packageManager, 'pnpm@__PNPM_VERSION__');
  const text = JSON.stringify(manifest);
  assert.ok(!/workspace:|link:|file:\/\/|\/Users\/|\/home\//.test(text), text);
});

test('@nexus-ui scope 指向连不上的 registry：安装期的 registry 请求只会失败，不会解析到别处', () => {
  const npmrc = readFileSync(join(templateDir, '.npmrc'), 'utf8');
  assert.match(npmrc, /^@nexus-ui:registry=http:\/\/127\.0\.0\.1:9\/$/m);
});

test('源码只 import 四包的公开根入口，不出现 packages/ 路径或 workspace 协议', () => {
  const sources = sourceFiles().filter((file) => /\.(ts|tsx)$/.test(file));
  assert.ok(sources.length >= 4, `模板源码文件过少：${sources.join(', ')}`);
  const nexusSpecifiers = new Set();
  for (const file of sources) {
    const text = readFileSync(join(templateDir, file), 'utf8');
    assert.ok(!/workspace:/.test(text), `${file} 出现 workspace: 协议`);
    assert.ok(!/packages\/nexus-/.test(text), `${file} 出现 packages/ 路径`);
    for (const [, specifier] of text.matchAll(ANY_IMPORT)) {
      if (specifier.startsWith('@nexus-ui/')) nexusSpecifiers.add(specifier);
    }
  }
  assert.deepEqual([...nexusSpecifiers].sort(), PACKAGES.map((name) => `@nexus-ui/${name}`).sort());
  for (const specifier of nexusSpecifiers) assert.match(specifier, PUBLIC_ENTRY);
});

test('相对 import 全部落在模板目录内', () => {
  for (const file of sourceFiles().filter((name) => /\.(ts|tsx)$/.test(name))) {
    const text = readFileSync(join(templateDir, file), 'utf8');
    for (const [, specifier] of text.matchAll(RELATIVE_IMPORT)) {
      const base = resolve(dirname(join(templateDir, file)), specifier);
      // NodeNext 约定：.ts 源码以 .js 说明符互相引用。
      const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        base.replace(/\.js$/, '.ts'),
        base.replace(/\.js$/, '.tsx'),
      ];
      const target = candidates.find((candidate) => existsSync(candidate));
      assert.ok(target !== undefined, `${file} 的相对 import 无法解析：${specifier}`);
      assert.ok(
        target.startsWith(`${templateDir}${sep}`),
        `${file} 的相对 import 逃出模板：${specifier}`,
      );
    }
  }
});

test('模板目录不在 workspace 里（pnpm 自己的视角）', () => {
  const [command, ...args] = pnpmCommand();
  const projects = JSON.parse(
    execFileSync(command, [...args, 'ls', '-r', '--depth', '-1', '--json'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }),
  );
  assert.ok(projects.length >= 1 + PACKAGES.length, `workspace 项目数异常：${projects.length}`);
  const inside = projects
    .map((project) => relative(templateDir, project.path))
    .filter((path) => path === '' || (!path.startsWith('..') && !path.startsWith(sep)));
  assert.deepEqual(inside, [], '模板目录被 workspace 纳入');
});
