# @nexus-ui/react

A2UI 的 React 渲染层。它消费 `@nexus-ui/core` 输出的 VNode，通过 `renderMap` 映射为 React 元素；mount、update 和 unmount 全部交给 React。

## 当前组件

`standardRenderMap` 实现当前 Nexus Basic Task Profile 的 17 个 Basic-like 组件名：

```text
Text, TextField, CheckBox, ChoicePicker, DateTimeInput, Slider, Button, Column, Row, List, Tabs, Image, Video, AudioPlayer, Card, Icon, Divider
```

`List` 当前只支持静态 `children` id 数组、`direction` 和 `align`；协议的 ChildList template 属于后续版本。

`Tabs` 当前只支持静态 `tabs` 定义、动态 `title` 和静态 `child` 引用；激活状态由 React 渲染层本地维护。

`Image` 使用协议字段 `url` 渲染图片，`description` 映射为 HTML `alt`，远程图片以 `no-referrer` 加载以兼容防盗链 CDN；不兼容 HTML 风格 `src` / `alt`。

`Video` 与 `AudioPlayer` 使用协议字段 `url` 渲染原生播放器；`AudioPlayer.description` 渲染为说明文本。播放器控制属性由 React 渲染层提供，Agent 不能输出 HTML 风格 `src`、`controls` 或 action。

A2UI v0.9 官方 Basic Catalog 共有 18 个组件；当前 Profile 只开放上述 17 个，并且不承诺每个组件的全部官方字段和渲染语义。`TextField` 支持 `shortText / longText / number / obscured`、`validationRegexp`、`{ path }` 双向绑定和最小 `checks`；`CheckBox` 支持布尔 `{ path }` 双向绑定；`ChoicePicker` 支持单选 / 多选、`checkbox / chips`、筛选和 `string[]` `{ path }` 双向绑定；`DateTimeInput` 支持 date / time / date-time、`min` / `max` 和 ISO 8601 字符串 `{ path }` 双向绑定；`Slider` 使用原生 range 输入、支持有限数字范围、小数步进、数字 `value: { path }` 写回和最小 `checks`。`Button` 会根据失败 checks 禁用按钮；core 仍会在 action 出口二次阻断。官方 `Modal`、完整字段一致性、`checks` 组合条件和通用 FunctionCall 属于后续能力收敛后的扩展。

## 源码结构

```text
src/
  index.tsx       对外唯一出口
  provider/       A2UIProvider、useA2UI
  surface/        A2UISurface 独立订阅、A2UIPreview 只读候选展示
  renderer/       ReactRenderer
  components/     标准 17 组件与 standardRenderMap
  types/          RenderMap 等渲染契约
  version/        包版本与协议版本
  theme/          主题变量：CSS 变量名与默认值（换肤入口）
  theme/          主题变量：CSS 变量名与默认值（换肤入口）
  style/          浏览器端挂载动画样式
  examples/       可测试的最小宿主接入示例
```

## 公开 API

`src/index.tsx` 是唯一公开入口，当前 `REACT_API_VERSION = 2`。Provider / hook、Renderer、RenderMap 类型、`standardRenderMap` 和 17 个标准组件均从根入口导出。当前渲染层支持 core `0.1.x`（含预发布版本，范围 `>=0.1.0-alpha.0 <0.2.0-0`）、core API `1` 和 A2UI `v0.9`；宿主可用 `getReactCoreCompatibility()` 做装配期诊断。内部组件、renderer 和 style 路径不承诺兼容。

## 使用

```tsx
import { CatalogRegistry, standardCatalogComponentDeclarations } from '@nexus-ui/core';
import { A2UIProvider, A2UISurface, injectNexusStyle } from '@nexus-ui/react';

// 可选：显式选择基线动画；import 本身无全局样式副作用。
// 挂载淡入只动透明度。系统开启“减少动态效果”时不播放；宿主给自己的组件写的 animation 规则总是优先。
injectNexusStyle();

// 宿主可信装配；实际接入使用与服务端同源的 Catalog v2 声明。
const registry = new CatalogRegistry([{
  catalogId: 'https://example.com/catalogs/form/v1',
  components: standardCatalogComponentDeclarations(),
  actions: [{ name: 'submit', sources: ['Button'] }],
}]);

function App() {
  return (
    <A2UIProvider
      catalogRegistry={registry}
      onAction={(event) => {
        // 这里只暴露范式无关事件，不内置 HTTP 或 Agent 逻辑
      }}
      onError={(error) => {
        // core A2UIError；error.diagnostics 保留结构化 Catalog 诊断
      }}
    >
      <Controls />
      <A2UISurface surfaceId="form" />
    </A2UIProvider>
  );
}
```

API 2 不再由 Provider 隐式输出界面，宿主须显式放置 `A2UISurface`。外部 runtime 回调由创建者装配；Provider 自建 runtime 通过 `onAction/onError` 接收当前回调。Surface 使用稳定快照订阅，卸载解除；`actionsEnabled={false}` 统一关闭 action 出口并禁用标准按钮，自定义控件读取 `ctx.actionsEnabled` 提供可见状态。根节点 `data-actions-disabled` 仅标记动作状态，不通过 `aria-disabled` 把可编辑输入标为禁用。

`A2UIPreview` 无需 Provider，以 `view={surface.preview}` 和可选 `renderMap/maxElements/allowAgentTheme` 属性展示已准入候选；外层禁用 fieldset，输入写回返回 false，action 无操作。它不授予提交资格，完整成功后使用 Surface；action 请求期间可继续显示已提交 Surface，关闭 actionsEnabled 但允许新输入。

`A2UIProviderProps.renderMap` 是对标准组件的局部覆盖：只写要替换的类型，没有写的回落到 `standardRenderMap`，自定义 Catalog 的组件名照常解析；自有属性里不是函数的项被忽略。企业设计系统可以只换个别组件，但组件行为和 props 语义仍以 catalog 契约为准。

`catalogRenderMaps` 可以按 surface 的 `catalogId` 选择组件实现；未匹配的 catalog 会回退到 `renderMap`。服务端必须注册同名 catalog 并约束 Agent 输出，不能只靠前端 renderMap 扩展。

`catalogRegistry` 对只读展示可省略；交互输入必须装配与服务端同源的 Catalog v2 声明。传入后，core runtime 会拒绝未注册 catalog、未注册组件和违反组件 `schema` 的候选组件；未传入时全部输入写回返回 `false`。`renderMap` 只决定渲染实现，不授予写回能力。

自定义控件调用 `ctx.setInputValue(componentId, surfaceId, property, value)`；五个标准输入控件上报 `property='value'`。绑定路径和值域由 core 解释，拒绝时返回 `false`。宿主可通过 `useA2UI()` 获取 runtime，再调用 `getLatestInputs(surfaceId)` 读取独立输入快照；React 不组装 action 请求或代替服务端准入。

最小宿主示例见 [`examples/minimal-host.tsx`](examples/minimal-host.tsx)。它演示本地 JSONL 输入、catalog registry、自定义 props schema、自定义 renderMap 和 action 出口；网络宿主使用 `@nexus-ui/client` 管理 Session；React 不解析网络流，两个仓内浏览器提供公开入口接线示例。

```tsx
<A2UIProvider
  catalogRegistry={registry}
  catalogRenderMaps={{
    'https://example.com/catalogs/task/v1': {
      TaskSummary: (vnode) => <section>{vnode.props.title}</section>,
    },
  }}
/>
```

## 主题与换肤

标准组件的颜色与卡片阴影全部读 CSS 变量，变量名与默认值只在 `src/theme` 定义一处。宿主在自己的样式里给这些变量赋值即可换肤，写在任意祖先元素上都行；SDK 不注入样式规则去和宿主争层叠。

```css
.brand {
  --nexus-primary-color: #b45309;
  --nexus-on-primary-color: #ffffff;
  --nexus-primary-soft-color: rgba(180, 83, 9, 0.16);
}
```

| 变量 | 默认值 | 用在哪 |
| --- | --- | --- |
| `--nexus-primary-color` | `#2563eb` | 主按钮、无边框按钮文字、复选框与滑块的强调色、选中态边框、标签页下划线 |
| `--nexus-on-primary-color` | `#fff` | 主色上的文字 |
| `--nexus-primary-soft-color` | `rgba(37, 99, 235, 0.16)` | 选中选项的浅底 |
| `--nexus-text-color` | `#444` | 正文与标签、卡片内文字 |
| `--nexus-muted-color` | `#666` | 未选中的标签页标题、说明文字 |
| `--nexus-border-color` | `#e3e3e3` | 卡片、分隔线、默认按钮、标签页底线 |
| `--nexus-control-border-color` | `#ccc` | 输入框、可选项 |
| `--nexus-surface-color` | `#fff` | 卡片、可选项的底色 |
| `--nexus-neutral-fill-color` | `#f3f4f6` | 默认按钮、未选中的胶囊选项 |
| `--nexus-error-color` | `#dc2626` | 校验未通过的边框与说明文字 |
| `--nexus-card-shadow` | `0 1px 4px rgba(0,0,0,0.06)` | 卡片阴影 |

品牌归宿主。Agent 在 `createSurface.theme` 里带的 `primaryColor` 默认不生效；宿主显式授权后，它被换算成主色、主色上的文字色（按 WCAG 对比度取白或深色）与主色浅底，写在那个 surface 根节点的行内样式上，只影响该 surface：

```tsx
<A2UIProvider runtime={runtime} allowAgentTheme>
  <A2UISurface surfaceId="form" />
</A2UIProvider>
```

只接受 6 位十六进制，其余值不进入任何样式声明。要限制 Agent 能选的颜色，在 Catalog 的 `theme` schema 里把 `primaryColor` 声明成枚举，服务端会拒绝范围外的值。`iconUrl`、`agentDisplayName` 等其余主题字段只校验保存，不渲染。只读预览没有 Provider，用 `A2UIPreview` 自己的 `allowAgentTheme`。

## 主题与换肤

标准组件的颜色与卡片阴影全部读 CSS 变量，变量名与默认值只在 `src/theme` 定义一处。宿主在自己的样式里给这些变量赋值即可换肤，写在任意祖先元素上都行；SDK 不注入样式规则去和宿主争层叠。

```css
.brand {
  --nexus-primary-color: #b45309;
  --nexus-on-primary-color: #ffffff;
  --nexus-primary-soft-color: rgba(180, 83, 9, 0.16);
}
```

| 变量 | 默认值 | 用在哪 |
| --- | --- | --- |
| `--nexus-primary-color` | `#2563eb` | 主按钮、无边框按钮文字、复选框与滑块的强调色、选中态边框、标签页下划线 |
| `--nexus-on-primary-color` | `#fff` | 主色上的文字 |
| `--nexus-primary-soft-color` | `rgba(37, 99, 235, 0.16)` | 选中选项的浅底 |
| `--nexus-text-color` | `#444` | 正文与标签、卡片内文字 |
| `--nexus-muted-color` | `#666` | 未选中的标签页标题、说明文字 |
| `--nexus-border-color` | `#e3e3e3` | 卡片、分隔线、默认按钮、标签页底线 |
| `--nexus-control-border-color` | `#ccc` | 输入框、可选项 |
| `--nexus-surface-color` | `#fff` | 卡片、可选项的底色 |
| `--nexus-neutral-fill-color` | `#f3f4f6` | 默认按钮、未选中的胶囊选项 |
| `--nexus-error-color` | `#dc2626` | 校验未通过的边框与说明文字 |
| `--nexus-card-shadow` | `0 1px 4px rgba(0,0,0,0.06)` | 卡片阴影 |

品牌归宿主。Agent 在 `createSurface.theme` 里带的 `primaryColor` 默认不生效；宿主显式授权后，它被换算成主色、主色上的文字色（按 WCAG 对比度取白或深色）与主色浅底，写在那个 surface 根节点的行内样式上，只影响该 surface：

```tsx
<A2UIProvider runtime={runtime} allowAgentTheme>
  <A2UISurface surfaceId="form" />
</A2UIProvider>
```

只接受 6 位十六进制，其余值不进入任何样式声明。要限制 Agent 能选的颜色，在 Catalog 的 `theme` schema 里把 `primaryColor` 声明成枚举，服务端会拒绝范围外的值。`iconUrl`、`agentDisplayName` 等其余主题字段只校验保存，不渲染。只读预览没有 Provider，用 `A2UIPreview` 自己的 `allowAgentTheme`。

## 行为

- VNode 子组件未到达时渲染占位。
- 未知组件渲染错误占位，不抛出异常。
- Button 点击后调用 runtime 的 `triggerAction`。
- React 层不解析 JSONL / SSE，也不包装 client-to-server 信封。

## 命令

```bash
pnpm --filter @nexus-ui/react typecheck
pnpm --filter @nexus-ui/react test
pnpm --filter @nexus-ui/react build
```
