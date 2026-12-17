/**
 * S6.2 证伪测试：数据模型寻址只有一种写法（路径语法单一来源）。
 *
 * 官方口径（a2ui `typescript/core/web_core/src/state/data-model.ts` 与
 * `validation/integrity-checker.ts`）：空段丢弃；数组只按规范十进制下标寻址；
 * 非法转义在写入前拒绝；删除不存在的目标是无操作。改动前实测：`/items/01`、
 * `/items/1.0`、`/items/1e0`、`/items/0x1`、`/items/ 1` 都落到下标 1，`/items/`
 * 落到下标 0，`/foo/` 写出空字符串键。
 * 每个反例都配一个只差写法的合法对照：对照成立而反例被拒，才说明拒绝来自
 * 寻址规则而不是别的检查。移除规范下标检查或语法检查时，对应的反例断言翻掉。
 */
import { describe, it } from 'mocha';
import { strict as assert } from 'node:assert';
import {
  DataPathSyntaxError,
  canonicalDataPath,
  getByPath,
  isArrayIndexSegment,
  isValidDataPath,
  parseDataPath,
  removeAtPath,
  setValueAtPath,
} from '../../src/dataModel';

const ITEMS = { items: ['a', 'b', 'c'], foo: { bar: 'x' } };
/** 都曾被 Number() 当成 1 的写法。 */
const ALIASES_OF_ONE = ['01', '1.0', '1e0', '+1', ' 1', '0x1'];

describe('S6.2 · 路径语法（isValidDataPath / parseDataPath）', () => {
  it('合法：根、绝对、相对（首段不带 /）、~0 与 ~1 转义、空段', () => {
    for (const path of ['', '/', '/a', '/a/b', 'a/b', '/a~1b', '/a~0b', '/a/', '//a///b//']) {
      assert.equal(isValidDataPath(path), true, path);
    }
  });

  it('非法：非字符串、裸 ~ 或 ~2 这类转义', () => {
    for (const path of [undefined, null, 42, {}, '~', '/a~', '/a~2b', '/a/~', 'a/b~']) {
      assert.equal(isValidDataPath(path), false, String(path));
    }
  });

  it('切段丢弃空段并反转义；规范形只去空段', () => {
    assert.deepEqual(parseDataPath(''), []);
    assert.deepEqual(parseDataPath('/'), []);
    assert.deepEqual(parseDataPath('/foo/'), ['foo']);
    assert.deepEqual(parseDataPath('//a///b//'), ['a', 'b']);
    assert.deepEqual(parseDataPath('/a~1b/c~0d'), ['a/b', 'c~d']);
    assert.equal(canonicalDataPath('//a///b//'), '/a/b');
    assert.equal(canonicalDataPath('a//b'), 'a/b');
  });

  it('规范十进制下标：0 与无前导零的整数', () => {
    for (const ok of ['0', '1', '10', '10000']) assert.equal(isArrayIndexSegment(ok), true, ok);
    for (const no of [...ALIASES_OF_ONE, '', '-1', '1_0']) {
      assert.equal(isArrayIndexSegment(no), false, no);
    }
  });
});

describe('S6.2 · 读路径按寻址规则解析', () => {
  it('数组别名下标读为不存在；规范下标对照读到值', () => {
    assert.equal(getByPath(ITEMS, '/items/1'), 'b');
    for (const alias of ALIASES_OF_ONE) {
      assert.equal(getByPath(ITEMS, `/items/${alias}`), undefined, alias);
    }
    assert.equal(getByPath(ITEMS, '/items/3'), undefined);
    // 末尾斜杠是空段：`/items/` 就是 `/items`，不是下标 0。
    assert.equal(getByPath(ITEMS, '/items/'), ITEMS.items);
  });

  it('空段折叠：带斜杠的写法读到同一个值', () => {
    assert.equal(getByPath(ITEMS, '/foo/bar'), 'x');
    assert.equal(getByPath(ITEMS, '/foo/bar/'), 'x');
    assert.equal(getByPath(ITEMS, '//foo//bar//'), 'x');
    assert.equal(getByPath(ITEMS, ''), ITEMS);
    assert.equal(getByPath(ITEMS, '/'), ITEMS);
  });

  it('相对路径从根解析；保留段读为不存在', () => {
    assert.equal(getByPath(ITEMS, 'foo/bar'), 'x');
    assert.equal(getByPath(ITEMS, '/__proto__/x'), undefined);
    assert.equal(getByPath(undefined, '/x'), undefined);
  });
});

describe('S6.2 · 写路径在改动前拒绝别名与非法语法', () => {
  it('数组别名下标（末段与中间段）抛 DataPathSyntaxError，模型不变；规范下标对照写入成功', () => {
    for (const alias of ALIASES_OF_ONE) {
      assert.throws(() => setValueAtPath(ITEMS, `/items/${alias}`, 'Z'), DataPathSyntaxError);
      assert.throws(
        () => setValueAtPath(ITEMS, `/items/${alias}/nested`, 'Z'),
        DataPathSyntaxError,
      );
    }
    assert.deepEqual(ITEMS, { items: ['a', 'b', 'c'], foo: { bar: 'x' } });
    assert.deepEqual(setValueAtPath(ITEMS, '/items/1', 'Z'), {
      items: ['a', 'Z', 'c'],
      foo: { bar: 'x' },
    });
    // 对照：`/items//nested` 是 `/items/nested`（数组上放非数字段），照常被拒。
    assert.throws(() => setValueAtPath(ITEMS, '/items//nested', 'Z'), DataPathSyntaxError);
  });

  it('非法转义的写与删都抛 DataPathSyntaxError；~0 与 ~1 对照写入成功', () => {
    for (const path of ['/a~', '/a~2b', '/a/~']) {
      assert.throws(() => setValueAtPath({}, path, 1), DataPathSyntaxError);
      assert.throws(() => removeAtPath({}, path), DataPathSyntaxError);
    }
    assert.deepEqual(setValueAtPath({}, '/a~1b', 1), { 'a/b': 1 });
    assert.deepEqual(setValueAtPath({}, '/a~0b', 1), { 'a~b': 1 });
  });

  it('空段折叠：带斜杠的写法落到同一个键，不产生空字符串键', () => {
    assert.deepEqual(setValueAtPath({}, '/foo/', 'bar'), { foo: 'bar' });
    assert.deepEqual(setValueAtPath({}, '//a///b//', 1), { a: { b: 1 } });
    // 转义过的斜杠是键的一部分，不是分隔符。
    assert.deepEqual(setValueAtPath({}, '/a~1b/', 1), { 'a/b': 1 });
    assert.deepEqual(setValueAtPath({ a: 1 }, '', { b: 2 }), { b: 2 });
    assert.deepEqual(setValueAtPath({ a: 1 }, '/', { b: 2 }), { b: 2 });
  });

  it('规范下标的越界规则不变：界内或末尾追加可写，跳写拒绝', () => {
    assert.deepEqual(setValueAtPath(ITEMS, '/items/3', 'd'), {
      items: ['a', 'b', 'c', 'd'],
      foo: { bar: 'x' },
    });
    assert.throws(() => setValueAtPath(ITEMS, '/items/4', 'e'), /数组下标越界/);
  });
});

describe('S6.2 · 删除不存在的目标是无操作', () => {
  it('越界下标（末段与中间段）不改动模型', () => {
    const before = JSON.stringify(ITEMS);
    assert.deepEqual(removeAtPath(ITEMS, '/items/10'), ITEMS);
    assert.deepEqual(removeAtPath(ITEMS, '/items/1/inner'), ITEMS);
    assert.equal(JSON.stringify(ITEMS), before);
  });

  it('经过非容器或不存在的路径不改动模型', () => {
    const model = { a: 'text', b: { c: 1 } };
    assert.deepEqual(removeAtPath(model, '/a/deeper'), model);
    assert.deepEqual(removeAtPath(model, '/missing/deep/path'), model);
    const fn = function probe(): void {};
    assert.deepEqual(removeAtPath({ handler: fn }, '/handler/polluted'), { handler: fn });
  });

  it('界内删除保留数组长度、删对象键；带斜杠的写法删同一个目标', () => {
    assert.deepEqual(removeAtPath([1, 2, 3], '/1'), [1, undefined, 3]);
    assert.deepEqual(removeAtPath({ a: 1, b: 2 }, '/b/'), { a: 1 });
  });

  it('对照：同一个越界下标在写入路径上被拒绝', () => {
    assert.throws(() => setValueAtPath(ITEMS, '/items/10', 'x'), /数组下标越界/);
  });

  it('保留段、非法语法与别名下标仍然拒绝', () => {
    assert.throws(() => removeAtPath(ITEMS, '/constructor/x'), /保留段/);
    assert.throws(() => removeAtPath(ITEMS, '/a~'), DataPathSyntaxError);
    assert.throws(() => removeAtPath(ITEMS, '/items/01'), DataPathSyntaxError);
  });
});
