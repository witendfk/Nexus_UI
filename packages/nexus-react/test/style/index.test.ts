/**
 * 骨架样式（src/style/index.ts）的契约。import 不注入、调用幂等在 acceptance.test.tsx；
 * 这里核对注入文本的结构（DESIGN D13）：
 * - 淡入只动透明度，关键帧不声明位移、尺寸类属性；
 * - 凡声明了 animation 的选择器，在 `prefers-reduced-motion: reduce` 下都有对应的关闭规则；
 * - 选择器的特指度为 0（包在 `:where()` 里），宿主给自己的组件写的规则总是优先。
 *
 * 层叠结果 jsdom 算不了（不实现特指度），由真实浏览器加载构建产物核对（CURRENT S5.5）。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { injectNexusStyle } from '../../src';

interface Rule {
  selector: string;
  declarations: string;
}

const KEYFRAMES = /@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g;
const REDUCED =
  /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{((?:[^{}]*\{[^{}]*\})*\s*)\}/g;
const RULE = /([^{}]+)\{([^{}]*)\}/g;
const ANIMATION = /(?:^|;)\s*(animation|animation-name)\s*:\s*([^;]+)/g;
const POSITION =
  /(?:^|[;{\s])(transform|translate|rotate|scale|top|right|bottom|left|inset(?:-\w+)?|margin(?:-\w+)?|width|height)\s*:/;
const NOT_A_NAME = new Set([
  'ease',
  'linear',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'step-start',
  'step-end',
  'infinite',
  'forwards',
  'backwards',
  'both',
  'normal',
  'reverse',
  'alternate',
  'alternate-reverse',
  'running',
  'paused',
]);

/** 只在括号外按逗号拆；`:where(.a, .a *)` 是一个选择器。 */
function splitSelectors(selector: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < selector.length; index += 1) {
    const char = selector[index];
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === ',' && depth === 0) {
      parts.push(selector.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(selector.slice(start));
  return parts.map((part) => part.trim().replace(/\s+/g, ' '));
}

/** 规则实际播放的动画名；没有动画声明时为 null。`animation: none` 是 `none`。 */
function animationName(declarations: string): string | null {
  for (const [, property, value] of declarations.matchAll(ANIMATION)) {
    const tokens = (value ?? '').trim().split(/\s+/);
    if (property === 'animation-name') return tokens[0] ?? null;
    return (
      tokens.find(
        (token) =>
          !NOT_A_NAME.has(token) && !/^\d*\.?\d+(ms|s)$/.test(token) && !token.includes('('),
      ) ?? null
    );
  }
  return null;
}

/** 整个选择器就是一层 `:where(...)` 时特指度为 0。 */
function isZeroSpecificity(selector: string): boolean {
  if (!selector.startsWith(':where(') || !selector.endsWith(')')) return false;
  let depth = 0;
  for (let index = 0; index < selector.length; index += 1) {
    if (selector[index] === '(') depth += 1;
    if (selector[index] === ')') {
      depth -= 1;
      if (depth === 0 && index !== selector.length - 1) return false;
    }
  }
  return depth === 0;
}

/** 返回样式文本的问题清单；空数组表示符合契约。 */
function review(text: string): { problems: string[]; animated: string[] } {
  const problems: string[] = [];
  const keyframes = new Map<string, string>();
  for (const [, name, block] of text.matchAll(KEYFRAMES)) keyframes.set(name ?? '', block ?? '');
  const body = text.replace(KEYFRAMES, '');
  const reduced: Rule[] = [];
  const rest = body.replace(REDUCED, (_match, block: string) => {
    for (const rule of block.matchAll(RULE)) {
      reduced.push({ selector: (rule[1] ?? '').trim(), declarations: rule[2] ?? '' });
    }
    return '';
  });
  const base: Rule[] = [];
  for (const rule of rest.matchAll(RULE)) {
    base.push({ selector: (rule[1] ?? '').trim(), declarations: rule[2] ?? '' });
  }
  if (rest.includes('@media')) problems.push('存在判读器解析不了的 @media 块');
  for (const selector of [...base, ...reduced].flatMap((rule) => splitSelectors(rule.selector))) {
    if (!isZeroSpecificity(selector)) problems.push(`选择器特指度不为 0：${selector}`);
  }
  const off = new Set(
    reduced
      .filter((rule) => animationName(rule.declarations) === 'none')
      .flatMap((rule) => splitSelectors(rule.selector)),
  );
  const animated: string[] = [];
  const moving = new Set<string>();
  for (const rule of base) {
    const name = animationName(rule.declarations);
    if (name === null || name === 'none') continue;
    animated.push(...splitSelectors(rule.selector));
    if (POSITION.test(keyframes.get(name) ?? '')) moving.add(name);
  }
  for (const selector of animated) {
    if (!off.has(selector)) problems.push(`reduce 下没有关闭规则：${selector}`);
  }
  for (const name of moving) problems.push(`淡入动了位置：${name}`);
  return { problems, animated };
}

let text = '';
beforeAll(() => {
  injectNexusStyle();
  text = document.getElementById('nexus-react-style')?.textContent ?? '';
});

describe('骨架样式的透明度淡入、减少动效与特指度', () => {
  it('注入的样式：关键帧只动透明度，reduce 下有关闭规则，特指度都为 0', () => {
    const { problems, animated } = review(text);
    // 先确认确实读到了动画规则，避免没有规则时空过。
    expect(animated.length).toBeGreaterThan(0);
    expect(animated.some((selector) => selector.includes('.nexus-surface'))).toBe(true);
    expect(problems).toEqual([]);
  });

  it('判读器证伪：去掉 reduce 规则后，每个带动画的选择器都被报出', () => {
    const { problems, animated } = review(text.replace(REDUCED, ''));
    expect(animated.length).toBeGreaterThan(0);
    expect(problems).toEqual(animated.map((selector) => `reduce 下没有关闭规则：${selector}`));
  });

  it('判读器证伪：reduce 规则的选择器与带动画的选择器不完全相同时，报出没被关闭的', () => {
    const sample = [
      '@keyframes k { from { opacity: 0; } to { opacity: 1; } }',
      ':where(.a, .a *) { animation: k .2s ease both; }',
      '@media (prefers-reduced-motion: reduce) { :where(.a) { animation: none; } }',
    ].join('\n');
    expect(review(sample).problems).toEqual(['reduce 下没有关闭规则：:where(.a, .a *)']);
  });

  it('判读器证伪：修复前的样式文本被报出——带位移、不响应 reduce、覆盖宿主的动画', () => {
    const before = [
      '@keyframes nexusFadeIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }',
      '.nexus-surface, .nexus-surface * { animation: nexusFadeIn .28s ease both; }',
    ].join('\n');
    expect(review(before).problems).toEqual([
      '选择器特指度不为 0：.nexus-surface',
      '选择器特指度不为 0：.nexus-surface *',
      'reduce 下没有关闭规则：.nexus-surface',
      'reduce 下没有关闭规则：.nexus-surface *',
      '淡入动了位置：nexusFadeIn',
    ]);
  });

  it('判读器证伪：其余都合规、只有关键帧带位移时，恰好报出这一处', () => {
    const sample = [
      '@keyframes k { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }',
      ':where(.a, .a *) { animation: k .28s ease both; }',
      '@media (prefers-reduced-motion: reduce) { :where(.a, .a *) { animation: none; } }',
    ].join('\n');
    expect(review(sample).problems).toEqual(['淡入动了位置：k']);
  });

  it('判读器证伪：`:where()` 外面还挂着别的选择器时不算特指度 0', () => {
    const sample = [
      '@keyframes k { from { opacity: 0; } to { opacity: 1; } }',
      ':where(.a) span { animation: k .2s; }',
      '@media (prefers-reduced-motion: reduce) { :where(.a) span { animation: none; } }',
    ].join('\n');
    expect(review(sample).problems).toEqual([
      '选择器特指度不为 0：:where(.a) span',
      '选择器特指度不为 0：:where(.a) span',
    ]);
  });
});
