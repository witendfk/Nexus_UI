/**
 * Button：child（单子，通常 Text）作 label；variant 样式 hint（官方枚举
 * default/primary/borderless）映射为基线设计令牌；点击 → ctx.triggerAction（范式无关出口）。
 */
import { createElement } from 'react';
import type { CSSProperties } from 'react';
import { token } from '../theme/index.js';
import type { RenderFn } from '../types/index.js';

const baseStyle: CSSProperties = {
  padding: '6px 14px',
  borderRadius: 6,
  fontSize: 'inherit',
  fontFamily: 'inherit',
  lineHeight: 1.4,
  cursor: 'pointer',
};

const variantStyles: Record<string, CSSProperties> = {
  default: {
    ...baseStyle,
    background: token.neutralFill,
    border: `1px solid ${token.border}`,
    color: 'inherit',
  },
  primary: {
    ...baseStyle,
    background: token.primary,
    border: `1px solid ${token.primary}`,
    color: token.onPrimary,
  },
  borderless: {
    ...baseStyle,
    background: 'none',
    border: 'none',
    padding: '2px 4px',
    color: token.primary,
    textDecoration: 'underline',
  },
};

export const Button: RenderFn = (vnode, children, ctx) =>
  createElement(
    'button',
    {
      key: vnode.id,
      type: 'button',
      style: variantStyles[String(vnode.props.variant)] ?? variantStyles.default,
      disabled:
        ctx.actionsEnabled === false ||
        vnode.props.disabled === true ||
        vnode.validation?.valid === false,
      onClick: () => ctx.triggerAction(vnode.id, vnode.surfaceId),
    },
    ...children,
  );
