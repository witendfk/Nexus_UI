/**
 * local-lockfile 的证伪测试（S5.3.3）：合法对照取自真实安装产物的锁文件形状
 * （pnpm 9.15.9、四个 file: tarball），再逐项篡改成 registry 来源、双实例、缺包，
 * 确认判读确实报出来。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { lockfileProblems } from './local-lockfile.mjs';

const CLIENT_IMPORTER_VERSION = '        version: file:tarballs/nexus-ui-client-0.1.0.tgz\n';
const CORE_CLIENT_DEPENDENCY = "      '@nexus-ui/core': file:tarballs/nexus-ui-core-0.1.0.tgz\n\n";
const CORE_PACKAGE_ENTRY =
  "  '@nexus-ui/core@file:tarballs/nexus-ui-core-0.1.0.tgz':\n" +
  '    resolution: {integrity: sha512-core, tarball: file:tarballs/nexus-ui-core-0.1.0.tgz}';
const SERVER_SNAPSHOT_ENTRY =
  "  '@nexus-ui/server@file:tarballs/nexus-ui-server-0.1.0.tgz':\n" +
  '    dependencies:\n' +
  "      '@nexus-ui/core': file:tarballs/nexus-ui-core-0.1.0.tgz\n";

/** 真实锁文件去掉无关依赖后的形状；要改的行以常量给出，避免测试里的篡改悄悄落空。 */
const LOCAL_LOCKFILE = `overrides:
  '@nexus-ui/core': file:./tarballs/nexus-ui-core-0.1.0.tgz

importers:

  .:
    dependencies:
      '@nexus-ui/client':
        specifier: file:./tarballs/nexus-ui-client-0.1.0.tgz
${CLIENT_IMPORTER_VERSION}      '@nexus-ui/core':
        specifier: file:tarballs/nexus-ui-core-0.1.0.tgz
        version: file:tarballs/nexus-ui-core-0.1.0.tgz
      '@nexus-ui/react':
        specifier: file:./tarballs/nexus-ui-react-0.1.0.tgz
        version: file:tarballs/nexus-ui-react-0.1.0.tgz(react-dom@18.3.1(react@18.3.1))(react@18.3.1)
      '@nexus-ui/server':
        specifier: file:./tarballs/nexus-ui-server-0.1.0.tgz
        version: file:tarballs/nexus-ui-server-0.1.0.tgz

packages:

  '@nexus-ui/client@file:tarballs/nexus-ui-client-0.1.0.tgz':
    resolution: {integrity: sha512-client, tarball: file:tarballs/nexus-ui-client-0.1.0.tgz}

${CORE_PACKAGE_ENTRY}

  '@nexus-ui/react@file:tarballs/nexus-ui-react-0.1.0.tgz':
    resolution: {integrity: sha512-react, tarball: file:tarballs/nexus-ui-react-0.1.0.tgz}

  '@nexus-ui/server@file:tarballs/nexus-ui-server-0.1.0.tgz':
    resolution: {integrity: sha512-server, tarball: file:tarballs/nexus-ui-server-0.1.0.tgz}

snapshots:

  '@nexus-ui/client@file:tarballs/nexus-ui-client-0.1.0.tgz':
    dependencies:
      '@nexus-ui/core': file:tarballs/nexus-ui-core-0.1.0.tgz

  '@nexus-ui/core@file:tarballs/nexus-ui-core-0.1.0.tgz': {}

  '@nexus-ui/react@file:tarballs/nexus-ui-react-0.1.0.tgz_react-dom@18.3.1_react@18.3.1':
    dependencies:
      '@nexus-ui/core': file:tarballs/nexus-ui-core-0.1.0.tgz

${SERVER_SNAPSHOT_ENTRY}`;

/** 篡改必须真的改动文本，否则测试会在“没命中”的情况下空转通过。 */
function tamper(from, to) {
  const changed = LOCAL_LOCKFILE.replace(from, to);
  assert.notEqual(changed, LOCAL_LOCKFILE, `篡改未命中：${from}`);
  return changed;
}

test('四个包都来自本地 tarball 且各只有一个解析结果：通过', () => {
  assert.deepEqual(lockfileProblems(LOCAL_LOCKFILE), []);
});

test('包间依赖被解析成 registry 版本（overrides 未生效）：报非本地来源', () => {
  const changed = tamper(CORE_CLIENT_DEPENDENCY, "      '@nexus-ui/core': 0.1.0\n\n");
  assert.deepEqual(lockfileProblems(changed), [
    "锁文件把 @nexus-ui 解析到了非本地来源：'@nexus-ui/core': 0.1.0",
  ]);
});

test('包键指向 registry 上的同版本：报非本地来源', () => {
  const changed = tamper(
    CORE_PACKAGE_ENTRY,
    "  '@nexus-ui/core@0.1.0':\n    resolution: {integrity: sha512-registry-core}",
  );
  assert.deepEqual(lockfileProblems(changed), [
    "锁文件把 @nexus-ui 解析到了非本地来源：'@nexus-ui/core@0.1.0':",
  ]);
});

test('importer 的 version 指向 registry：即使 specifier 仍是本地 tarball 也报出', () => {
  const changed = tamper(CLIENT_IMPORTER_VERSION, '        version: 0.1.0\n');
  assert.deepEqual(lockfileProblems(changed), [
    'importer 的 @nexus-ui 解析结果不是本地 tarball：version: 0.1.0',
  ]);
});

test('同一个包装成两份（双实例）：packages 与 snapshots 各多出一条', () => {
  const registryEntry =
    "  '@nexus-ui/core@0.1.0':\n    resolution: {integrity: sha512-registry}\n\n";
  const changed = tamper(
    '\nsnapshots:\n',
    `\n${registryEntry}snapshots:\n\n  '@nexus-ui/core@0.1.0': {}\n`,
  );
  assert.deepEqual(lockfileProblems(changed), [
    "锁文件把 @nexus-ui 解析到了非本地来源：'@nexus-ui/core@0.1.0':",
    "锁文件把 @nexus-ui 解析到了非本地来源：'@nexus-ui/core@0.1.0': {}",
    '锁文件里 @nexus-ui/core 应只有一个解析结果（packages/snapshots 各 1），实际 2/2',
  ]);
});

test('缺一个包的 snapshots 条目：报出数量不符', () => {
  const changed = tamper(SERVER_SNAPSHOT_ENTRY, '');
  assert.deepEqual(lockfileProblems(changed), [
    '锁文件里 @nexus-ui/server 应只有一个解析结果（packages/snapshots 各 1），实际 1/0',
  ]);
});

test('同一个包装了两份但都来自本地 tarball：数量检查仍报出', () => {
  const changed = tamper(
    "  '@nexus-ui/core@file:tarballs/nexus-ui-core-0.1.0.tgz': {}",
    "  '@nexus-ui/core@file:tarballs/nexus-ui-core-0.1.0.tgz': {}\n\n" +
      "  '@nexus-ui/core@file:tarballs/another/nexus-ui-core-0.1.0.tgz': {}",
  );
  assert.deepEqual(lockfileProblems(changed), [
    '锁文件里 @nexus-ui/core 应只有一个解析结果（packages/snapshots 各 1），实际 1/2',
  ]);
});
