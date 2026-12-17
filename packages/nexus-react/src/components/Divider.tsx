/** Divider：分隔线（无属性）。 */
import { createElement } from 'react';
import { token } from '../theme/index.js';
import type { RenderFn } from '../types/index.js';

export const Divider: RenderFn = (vnode) =>
  createElement('hr', {
    key: vnode.id,
    style: {
      border: 'none',
      borderTop: `1px solid ${token.border}`,
      width: '100%',
      margin: '4px 0',
    },
  });
