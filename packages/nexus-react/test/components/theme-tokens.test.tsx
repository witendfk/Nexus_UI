import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { buildTree } from '@nexus-ui/core';
import type { Component, VNode } from '@nexus-ui/core';
import { standardRenderMap } from '../../src/components/index';
import { Slider } from '../../src/components/Slider';
import { TextField } from '../../src/components/TextField';
import { ReactRenderer } from '../../src/renderer/index';

/**
 * 颜色只有一处来源（S6.6，DESIGN D18）：SDK 渲染出来的每个元素，颜色与阴影都读 CSS 变量，
 * 宿主覆盖变量就能换肤。守卫的对象是渲染结果里的行内样式，不是源码——写死的颜色只要
 * 落到 DOM 上就会被抓到。夹具本身也要证明覆盖完整，否则守卫是空转的。
 */

afterEach(cleanup);

const ctx = { triggerAction: () => {}, setInputValue: () => false };

function component(id: string, type: string, props: Record<string, unknown> = {}): Component {
  return { id, component: type, ...props } as unknown as Component;
}

const text = (id: string, extra: Record<string, unknown> = {}) =>
  component(id, 'Text', { text: id, ...extra });

/** 17 个标准组件各至少出现一次，带选中态与各种 variant。 */
const fixture: Record<string, Component> = {
  root: component('root', 'Column', {
    children: [
      'heading',
      'caption',
      'body',
      'avatar',
      'picture',
      'icon',
      'card',
      'card-body',
      'row',
      'row-cell',
      'list',
      'list-item',
      'tabs',
      'tab-a',
      'tab-b',
      'divider',
      'btn-primary',
      'btn-primary-label',
      'btn-default',
      'btn-borderless',
      'name',
      'agree',
      'picks',
      'tags',
      'when',
      'score',
      'clip',
      'audio',
    ],
  }),
  heading: text('heading', { variant: 'h1' }),
  caption: text('caption', { variant: 'caption' }),
  body: text('body'),
  avatar: component('avatar', 'Image', {
    url: 'https://example.com/a.png',
    variant: 'avatar',
  }),
  picture: component('picture', 'Image', { url: 'https://example.com/b.png', fit: 'contain' }),
  icon: component('icon', 'Icon', { name: 'warning' }),
  card: component('card', 'Card', { child: 'card-body' }),
  'card-body': text('card-body'),
  row: component('row', 'Row', { children: ['row-cell'], align: 'center', justify: 'between' }),
  'row-cell': text('row-cell'),
  list: component('list', 'List', { children: ['list-item'], align: 'start' }),
  'list-item': text('list-item'),
  tabs: component('tabs', 'Tabs', {
    tabs: [
      { title: '甲', child: 'tab-a' },
      { title: '乙', child: 'tab-b' },
    ],
  }),
  'tab-a': text('tab-a'),
  'tab-b': text('tab-b'),
  divider: component('divider', 'Divider'),
  'btn-primary': component('btn-primary', 'Button', {
    child: 'btn-primary-label',
    variant: 'primary',
    action: { event: { name: 'submit', context: {} } },
  }),
  'btn-primary-label': text('btn-primary-label'),
  'btn-default': component('btn-default', 'Button', { child: 'body' }),
  'btn-borderless': component('btn-borderless', 'Button', {
    child: 'body',
    variant: 'borderless',
  }),
  name: component('name', 'TextField', { label: '名称', value: 'x' }),
  agree: component('agree', 'CheckBox', { label: '同意', value: true }),
  picks: component('picks', 'ChoicePicker', {
    label: '标签',
    options: [
      { label: '甲', value: 'a' },
      { label: '乙', value: 'b' },
    ],
    value: ['a'],
  }),
  tags: component('tags', 'ChoicePicker', {
    label: '标签',
    displayStyle: 'chips',
    filterable: true,
    options: [
      { label: '甲', value: 'a' },
      { label: '乙', value: 'b' },
    ],
    value: ['a'],
  }),
  when: component('when', 'DateTimeInput', {
    label: '时间',
    value: '2026-12-17T10:00:00',
    enableDate: true,
    enableTime: true,
  }),
  score: component('score', 'Slider', { label: '分数', min: 0, max: 10, value: 3 }),
  clip: component('clip', 'Video', { url: 'https://example.com/v.mp4' }),
  audio: component('audio', 'AudioPlayer', {
    url: 'https://example.com/a.mp3',
    description: '录音',
  }),
};

/** 校验未通过的输入控件：core 的 checks 把结论挂在 vnode.validation 上。 */
function invalid(id: string, type: string, props: Record<string, unknown>): VNode {
  return {
    id,
    surfaceId: 's-1',
    component: type,
    props,
    validation: { valid: false, message: '格式不符合要求' },
  } as unknown as VNode;
}

/** 带默认值的变量引用，默认值里可以有一层括号（如 rgba()）。 */
const TOKEN_REFERENCE = /var\(--nexus-[a-z-]+,\s*(?:[^()]|\([^()]*\))*\)/g;
const COLOR_LITERAL = /#[0-9a-fA-F]{3,8}\b|rgba?\(/i;
const VARIABLE_NAME = /var\(--nexus-([a-z-]+),/g;

function styledElements(container: HTMLElement): Array<[string, string]> {
  return Array.from(container.querySelectorAll('*'))
    .map((element) => [element.tagName, element.getAttribute('style') ?? ''] as [string, string])
    .filter(([, style]) => style !== '');
}

/** 渲染全部夹具，收集每个带行内样式元素的标签与样式，以及全部文本。 */
function renderEverything(): { styled: Array<[string, string]>; texts: string[] } {
  const renderer = new ReactRenderer();
  const root = buildTree(fixture, 's-1', {});
  if (root === null) throw new Error('夹具没有渲染出根节点');
  const nodes = [
    renderer.renderTree(root, ctx),
    TextField(invalid('bad-name', 'TextField', { label: '名称', value: 'x' }), [], ctx),
    Slider(invalid('bad-score', 'Slider', { label: '分数', min: 0, max: 1, value: 0.5 }), [], ctx),
    renderer.render(
      { id: 'p', surfaceId: 's-1', type: '__placeholder__', props: {} } as unknown as VNode,
      ctx,
    ),
    renderer.render(
      { id: 'u', surfaceId: 's-1', type: 'NotAComponent', props: {} } as unknown as VNode,
      ctx,
    ),
    // 预算压到 5 个元素：树没画完就出现「预算已用尽」占位。
    renderer.renderTree(root, ctx, { maxElements: 5 }),
  ];
  const styled: Array<[string, string]> = [];
  const texts: string[] = [];
  for (const node of nodes) {
    const { container, unmount } = render(node);
    styled.push(...styledElements(container));
    for (const element of container.querySelectorAll('*')) {
      texts.push(element.textContent ?? '');
    }
    unmount();
  }
  return { styled, texts };
}

describe('SDK 渲染结果里没有写死的颜色', () => {
  it('标准组件、占位与降级元素的行内样式里，颜色与阴影一律是带默认值的变量引用', () => {
    const offenders = renderEverything()
      .styled.filter(([, style]) => COLOR_LITERAL.test(style.replace(TOKEN_REFERENCE, '')))
      .map(([tag, style]) => `${tag} { ${style} }`);
    expect(offenders).toEqual([]);
  });

  it('夹具覆盖全部 17 个标准组件、校验未通过的状态与全部 11 个变量（守卫不是空转的）', () => {
    const used = new Set(Object.values(fixture).map((item) => item.component));
    expect([...used].sort()).toEqual(Object.keys(standardRenderMap).sort());

    const { styled, texts } = renderEverything();
    expect(texts.some((text) => text.includes('预算已用尽'))).toBe(true);
    expect(texts.some((text) => text.includes('格式不符合要求'))).toBe(true);

    const referenced = new Set<string>();
    for (const [, style] of styled) {
      for (const match of style.matchAll(VARIABLE_NAME)) referenced.add(match[1]);
    }
    expect([...referenced].sort()).toEqual(
      [
        'border-color',
        'card-shadow',
        'control-border-color',
        'error-color',
        'muted-color',
        'neutral-fill-color',
        'on-primary-color',
        'primary-color',
        'primary-soft-color',
        'surface-color',
        'text-color',
      ].sort(),
    );
  });
});
