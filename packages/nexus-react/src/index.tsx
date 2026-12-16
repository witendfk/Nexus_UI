/**
 * @nexus-ui/react —— React 渲染层。
 *
 * 把内核 onRender(VNode) 经 ReactRenderer + renderMap 映射成 React 元素并挂载；
 * 组件 action 经 ctx.triggerAction → runtime.triggerAction → onAction 出口（范式无关）。
 * mount/update/unmount 全交 React，不自研 reconciler。
 *
 * 本文件仅为 barrel（聚合导出）；实现见 renderer / components / provider。
 */

export {
  CORE_VERSION,
  PROTOCOL_VERSION,
  REACT_RENDERER_VERSION,
  REACT_API_VERSION,
  SUPPORTED_CORE_API_VERSION,
  SUPPORTED_CORE_VERSION_RANGE,
  getReactCoreCompatibility,
} from './version/index.js';
export type { ReactCoreCompatibility } from './version/index.js';
export type { RenderContext, RenderFn, RenderMap } from './types/index.js';
export { ReactRenderer } from './renderer/index.js';
export {
  standardRenderMap,
  Text,
  TextField,
  CheckBox,
  ChoicePicker,
  DateTimeInput,
  Slider,
  Button,
  Column,
  Row,
  List,
  Tabs,
  Image,
  Card,
  Icon,
  Divider,
  Video,
  AudioPlayer,
} from './components/index.js';
export { A2UIProvider, useA2UI, useA2UIContext } from './provider/index.js';
export { A2UISurface } from './surface/index.js';
export type { A2UISurfaceProps } from './surface/index.js';
export { A2UIPreview } from './surface/preview.js';
export type { A2UIPreviewProps } from './surface/preview.js';
export type { A2UIProviderProps } from './provider/index.js';
export { injectNexusStyle } from './style/index.js';
export type { ActionEvent, VNode } from '@nexus-ui/core';
