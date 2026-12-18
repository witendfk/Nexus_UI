# 变更日志

格式沿用 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本。四个包（`@nexus-ui/core`、`@nexus-ui/client`、`@nexus-ui/react`、`@nexus-ui/server`）同版本发布。

## [0.1.0-alpha.0] - 2026-12-17

首个 alpha，dist-tag 为 `alpha`，四包同版本。以下是从未发布的 workspace 状态迁到 alpha 需要知道的全部改动。协议 A2UI v0.9；core API 1、React API 2、Catalog Contract 2、Session 1。

### 升级步骤

1. 把 Node 升到 24、pnpm 升到 9。
2. React 宿主把原先由 `A2UIProvider` 隐式输出的界面改成显式的 `<A2UISurface surfaceId="…" />`；只读预览用 `<A2UIPreview view={surface.preview} />`。
3. 需要挂载淡入的宿主自己调用 `injectNexusStyle()`；它不再随 import 注入。
4. 交互输入要装配与服务端同源的 Catalog v2 声明（`catalogRegistry`），否则输入写回返回 `false`。
5. 只按 ESM 引用：四包不提供 CJS、UMD 或 IIFE，宿主的构建工具要能解析原生 ESM 与 `.d.ts`。
6. 要把校验失败回给 Agent 的宿主：读 Session `error` 事件的 `a2uiError`（或在 core 的错误记录上调用 `toA2UIErrorMessage`），原样转发。对 server guard 的拒绝对象对它做整体相等断言的测试，要把新增的 `path` 与 `category` 算进去。
7. 自定义 `renderMap` 现在是对标准组件的局部覆盖：只写要替换的组件即可。想让 Agent 在 `createSurface.theme` 里带的 `primaryColor` 生效，要在 `A2UIProvider`（或 `A2UIPreview`）上显式设 `allowAgentTheme`。

### Added

- `@nexus-ui/client`：框架无关的会话控制器，负责候选/提交/草稿隔离、固定提交、失同步与恢复、可替换的 fetch/SSE 传输。
- `@nexus-ui/react`：`A2UISurface`（独立订阅一个 surface）与 `A2UIPreview`（只读候选展示）。
- `@nexus-ui/react`：主题变量——标准组件的颜色与卡片阴影读 11 个 CSS 变量（`--nexus-primary-color` 等），宿主在任意祖先元素上赋值即可换肤。`A2UIProvider` 与 `A2UIPreview` 新增 `allowAgentTheme`（默认 false）：授权后把 Agent 的 `createSurface.theme.primaryColor` 换算成主色、主色上的文字色与浅底，写在那个 surface 的根节点上。
- `@nexus-ui/server`：根入口导出 `parseNexusActionRequest`，非 Koa 的 HTTP 宿主用它解析 action 信封，与 Koa 路由共用同一份校验。
- `@nexus-ui/server`：根入口导出 `createAgentHttpHandlers`——不依赖 Koa 的 generate / action HTTP 处理器，接 Node 原生的 `IncomingMessage`/`ServerResponse`（Express、Fastify 暴露的也是这两个对象）。它与 Koa 路由共用同一份请求语义与 SSE 治理：请求体上限与超时、拒绝文案与状态码、背压、慢消费期限、断连即取消。
- `@nexus-ui/server`：根入口导出 `sendAgentRunHttp`（`sendAgentRun` 的原生 http 版，契约相同）、`sseOptionsFromBudgets`，以及 `readJsonBody` 与 `DEFAULT_MAX_BODY_SIZE`、`DEFAULT_BODY_TIMEOUT_MS`。
- `@nexus-ui/server`：诊断回调 `onRunDiagnostic` 的 stage 新增 `sse-output`（原生 http 发送层的连接层错误，EPIPE 除外）。
- `@nexus-ui/server`：Session 的 `error` 事件新增可选字段 `a2uiError`——Agent 输出被校验拒绝时带官方 A2UI `error` 消息，宿主原样转回给 Agent 供其自纠。运行、准入、传输、取消类的失败不带；Koa 路由与原生 http 处理器写出同一形状，运行记录的失败结果带同一字段。
- `@nexus-ui/server`：`createAgentHttpHandlers` 另返回查询类接口的处理器 `health`、`catalogContract`、`publishedCatalogs`、`runs`、`surfaceState`、`agentOnboarding`，与 Koa 路由共用同一份判定（参数、准入、状态码、响应体）。装配参数 `catalogContracts`、`agentOnboarding`、`healthAgentMode`、`healthActionMode`、`access` 与 `createAgentRouter` 同名同义；`publicOrigin` 指定 `published-catalogs` 里指向自身的 URL 的 origin（缺省按请求的 socket 与 `Host` 头拼出，不信任 `X-Forwarded-*`；字符串必须是不含路径的 http(s) origin，否则装配时抛错）。
- `@nexus-ui/core`：对外错误消息。根入口导出 `toA2UIErrorMessage`——把错误记录转成官方 client-to-server `error` 消息 `{ version, error: { code, surfaceId, path?, message } }`，错误码用官方的 `VALIDATION_FAILED`、`INTEGRITY_ERROR`、`RECURSION_LIMIT_EXCEEDED`、`CATALOG_NOT_FOUND`（宿主 Policy 拒绝沿用 `POLICY_REJECTED`）。同时导出 `diagnosticPathToPointer`、`topologyIssueCategory`、`topologyIssuePointer` 与类型 `A2UIErrorCategory`、`A2UIErrorDetail`、`A2UIErrorMessage`。
- `@nexus-ui/core`：根入口导出 `isValidDataPath`、`parseDataPath` 与 `DataPathSyntaxError`——数据路径语法的唯一来源，协议校验、数据模型与输入写回共用。
- `@nexus-ui/core`：组件结构校验。根入口导出 `validateComponentTopology`、`validateTurnTopology`、`childReferences`、`IN_PROGRESS_TOPOLOGY`、`STRICT_TOPOLOGY` 与 `MAX_COMPONENT_DEPTH`；`RuntimeOptions.validationConfig`（字段名同官方 `ValidationConfig` 的拓扑部分）控制每条消息上的检查；`runtime.checkSurfaceTopology(surfaceId)` 做收尾检查。
- `@nexus-ui/core`：`CatalogDefinition` 新增可选的 `theme`（`createSurface.theme` 的值 schema），根入口导出 `validateThemeDiagnostics`。

### Changed

- `@nexus-ui/react`：`renderMap`（Provider、Surface、Preview）改为对标准组件的局部覆盖，没有覆盖的类型回落到标准组件；此前必须写全，漏掉的显示为未知组件。标题 `h1`–`h5` 改走字号阶梯（28、22、18、16、14 px）并清掉浏览器默认边距；卡片的文字颜色取自令牌（此前暗色宿主里卡内文字跟着宿主变浅，落在白底上看不清）；主按钮、勾选框、已选项与滑块统一用主色（此前已选项与滑块是另一套青色）。
- **运行环境**：根与四包声明 `engines.node >=24`、根声明 `pnpm >=9`；`@types/node` 基线升到 24，类型库基线提到 ES2022。
- **产物形态**：每包发布原生可加载的 ESM `.js` 与 `.d.ts`，不发布 source map；四包 `src` 的相对导入带显式 `.js`，构建用 NodeNext，构建后不再修补。四包声明 `"sideEffects": false`。
- **React API 2**：`A2UIProvider` 不再隐式输出界面；动作出口由 `actionsEnabled` 统一门控。
- **依赖**：`@nexus-ui/core` 零运行时依赖，`state` 模块改为包内最小 store（移除 `zustand`）。`@nexus-ui/server` 的 `koa` 改为可选 peer，移除 `@koa/cors`；`@types/koa` 与 `@types/koa__router` 归入 `dependencies`，关闭 `skipLibCheck` 的宿主可以直接引用 server。
- **样式**：`injectNexusStyle()` 改为显式调用。
- `@nexus-ui/server`：Koa 路由的 generate/action 改为与原生 http 处理器共用同一份实现（请求语义在 `api/run-request.ts`，发送在 `api/send-messages.ts`）。行为不变：同一组请求的状态码、拒绝响应体与 SSE 帧经对测逐字相同。
- **数据路径寻址对齐官方**：数组只按规范十进制下标寻址。以前 `/items/01`、`/items/1.0`、`/items/1e0`、`/items/0x1` 都落到下标 1，现在读为不存在，写入与删除抛 `DataPathSyntaxError`。非法转义（`~` 后不是 `0` 或 `1`）在准入处拒绝：`updateDataModel.path` 必须是以 `/` 开头的合法 JSON Pointer，组件内的绑定路径按同一规则检查。可编辑白名单按去掉空段的规范形比较。
- **组件结构校验**：引用成环、自引用与嵌套深度超过 50 的 `updateComponents` 现在被拒绝（以前全部放行）。流式进行中子组件与 root 仍然可以晚到。
- **服务端运行收尾更严**：生成流结束时如果有悬空引用，或有组件没有接进 root 的树，运行失败、不提交（以前只查有没有 root）。action 流只查这次运行新增或替换的组件是否可达；被这次补丁改写父节点而掉出树的旧组件照常接受。
- **主题校验**：Catalog 声明了 `theme` schema 时，不合法的 `createSurface.theme` 被拒绝；没声明则行为不变。Catalog 也可以把 `children`、`child`、`tabs` 声明为必填，缺失即拒绝。
- **校验拒绝带位置与分类**：core 的错误记录 `A2UIError` 新增可选的 `path`（出错位置在消息载荷内的 JSON Pointer，如 `/components/0/text`、`/theme/primaryColor`、`/surfaceId`）与 `category`（官方错误分类）；server guard 的拒绝对象同样带这两个字段。报错文本不变。
- **Catalog 诊断路径的写法统一**：「未注册 action」的诊断 `path` 从 `components.<组件 id>.action.event.name` 改为 `<组件类型>.action.event.name`，与其余组件诊断同一写法；`message` 不变。

### Fixed

- 挂载淡入只动透明度，不再带位移，也不覆盖宿主组件自己的 `animation`；系统开启“减少动态效果”时不播放。
- Surface 根节点改用 `data-actions-disabled` 标记动作状态，不再设置 `aria-disabled`，提交输入在无障碍树里不再被报告为禁用。
- 数据路径里的空段不再生成空字符串键：`/foo/` 与 `//a///b//` 现在就是 `/foo` 与 `/a/b`。删除越界的数组下标不再抛错，与官方一致为不改动模型。

### 发行元数据

- 仓库与四包采用 Apache-2.0；四包 manifest 补 `license`、`repository`、`author`，每个包随附许可全文。`pnpm release:check` 核对这三项，并核对包内许可全文与仓库根的一致。
