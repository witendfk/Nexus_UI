/** Text：text（{path} 绑定已在 tree-builder 解析）+ variant（官方 7 档全消费，默认 body→p）。 */
import { createElement } from 'react';
import type { CSSProperties } from 'react';
import { toDisplayString } from '@nexus-ui/core';
import { token } from '../theme/index.js';
import type { RenderFn } from '../types/index.js';

/**
 * 标题走一套字号阶梯（h1 最大、h5 与正文同号加粗），不再用浏览器的默认字号与边距。
 * 下边距与容器 gap 同一档（8px）；文字颜色跟随容器，不在这里写死。
 */
const headingStyles: Record<string, CSSProperties> = {
  h1: { fontSize: 28, fontWeight: 700, lineHeight: 1.25, margin: '0 0 8px' },
  h2: { fontSize: 22, fontWeight: 700, lineHeight: 1.25, margin: '0 0 8px' },
  h3: { fontSize: 18, fontWeight: 650, lineHeight: 1.3, margin: '0 0 8px' },
  h4: { fontSize: 16, fontWeight: 600, lineHeight: 1.35, margin: '0 0 8px' },
  h5: { fontSize: 14, fontWeight: 600, lineHeight: 1.4, margin: '0 0 8px' },
};

export const Text: RenderFn = (vnode) => {
  const text = toDisplayString(vnode.props.text);
  const heading = headingStyles[String(vnode.props.variant)];
  if (heading !== undefined) {
    return createElement(String(vnode.props.variant), { key: vnode.id, style: heading }, text);
  }
  if (vnode.props.variant === 'caption') {
    return createElement(
      'span',
      { key: vnode.id, style: { fontSize: 12, color: token.muted, lineHeight: 1.6 } },
      text,
    );
  }
  return createElement('p', { key: vnode.id, style: { margin: 0 } }, text);
};
