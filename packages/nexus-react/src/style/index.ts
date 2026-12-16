/**
 * @nexus-ui/react/style —— 显式注入骨架样式（挂载淡入）。S4.2 起不再随包
 * import 自动注入：宿主按需调用本函数（幂等，重复调用只注入一次）。
 *
 * 仅浏览器环境生效；React 按 key 复用 DOM：已挂载节点不会重新插入，动画只在
 * **新挂载**节点上跑一次。
 *
 * 三条约束（DESIGN D13）：
 * - 只动透明度，不动位置。A2UI 落地产物里唯一的挂载淡入（高德 AGenUI 的 Android
 *   渲染层）就是这样做的；位移动画也是前庭不适的主要诱因。
 * - 用户在系统里选择“减少动态效果”时不播放（`prefers-reduced-motion: reduce`）。
 * - 选择器的特指度为 0：宿主给自己的组件写的 `animation` 规则总是优先。骨架样式
 *   不覆盖宿主的动画，也不替宿主关闭它的动画。
 */
let injected = false;

/** 特指度为 0。不支持 `:where()` 的浏览器会丢弃整条规则：没有淡入，内容照常显示。 */
const fadeSelector = ':where(.nexus-surface, .nexus-surface *)';

export function injectNexusStyle(): void {
  if (injected) return;
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
  if (document.getElementById('nexus-react-style')) {
    injected = true;
    return;
  }
  const style = document.createElement('style');
  style.id = 'nexus-react-style';
  style.textContent = [
    '@keyframes nexusFadeIn { from { opacity: 0; } to { opacity: 1; } }',
    `${fadeSelector} { animation: nexusFadeIn .28s ease both; }`,
    `@media (prefers-reduced-motion: reduce) { ${fadeSelector} { animation: none; } }`,
  ].join('\n');
  document.head.appendChild(style);
  injected = true;
}

export {};
