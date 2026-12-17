/** Card：单子（child）容器，带边框/圆角/内边距/轻阴影。 */
import { createElement } from 'react';
import { token } from '../theme/index.js';
import type { RenderFn } from '../types/index.js';

export const Card: RenderFn = (vnode, children) =>
  createElement(
    'div',
    {
      key: vnode.id,
      style: {
        border: `1px solid ${token.border}`,
        borderRadius: 12,
        padding: 20,
        boxShadow: token.cardShadow,
        background: token.surface,
        maxWidth: 360,
        // 底色是令牌，文字颜色也必须是令牌：否则暗色宿主里文字跟着宿主变浅，落在浅底卡片上看不清。
        color: token.text,
      },
    },
    ...children,
  );
