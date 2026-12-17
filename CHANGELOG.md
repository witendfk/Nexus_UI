# 变更日志

格式沿用 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本。四个包（`@nexus-ui/core`、`@nexus-ui/client`、`@nexus-ui/react`、`@nexus-ui/server`）同版本发布。

## [Unreleased]

首个 alpha 尚未发布。以下是从未发布的 workspace 状态迁到 alpha 需要知道的全部改动。协议 A2UI v0.9；core API 1、React API 2、Catalog Contract 2、Session 1。

### 升级步骤

1. 把 Node 升到 24、pnpm 升到 9。
2. React 宿主把原先由 `A2UIProvider` 隐式输出的界面改成显式的 `<A2UISurface surfaceId="…" />`；只读预览用 `<A2UIPreview view={surface.preview} />`。
3. 需要挂载淡入的宿主自己调用 `injectNexusStyle()`；它不再随 import 注入。
4. 交互输入要装配与服务端同源的 Catalog v2 声明（`catalogRegistry`），否则输入写回返回 `false`。
5. 只按 ESM 引用：四包不提供 CJS、UMD 或 IIFE，宿主的构建工具要能解析原生 ESM 与 `.d.ts`。

### Added

- `@nexus-ui/client`：框架无关的会话控制器，负责候选/提交/草稿隔离、固定提交、失同步与恢复、可替换的 fetch/SSE 传输。
- `@nexus-ui/react`：`A2UISurface`（独立订阅一个 surface）与 `A2UIPreview`（只读候选展示）。
- `@nexus-ui/server`：根入口导出 `parseNexusActionRequest`，非 Koa 的 HTTP 宿主用它解析 action 信封，与 Koa 路由共用同一份校验。
- `@nexus-ui/server`：根入口导出 `createAgentHttpHandlers`——不依赖 Koa 的 generate / action HTTP 处理器，接 Node 原生的 `IncomingMessage`/`ServerResponse`（Express、Fastify 暴露的也是这两个对象）。它与 Koa 路由共用同一份请求语义与 SSE 治理：请求体上限与超时、拒绝文案与状态码、背压、慢消费期限、断连即取消。
- `@nexus-ui/server`：根入口导出 `sendAgentRunHttp`（`sendAgentRun` 的原生 http 版，契约相同）、`sseOptionsFromBudgets`，以及 `readJsonBody` 与 `DEFAULT_MAX_BODY_SIZE`、`DEFAULT_BODY_TIMEOUT_MS`。
- `@nexus-ui/server`：诊断回调 `onRunDiagnostic` 的 stage 新增 `sse-output`（原生 http 发送层的连接层错误，EPIPE 除外）。

### Changed

- **运行环境**：根与四包声明 `engines.node >=24`、根声明 `pnpm >=9`；`@types/node` 基线升到 24，类型库基线提到 ES2022。
- **产物形态**：每包发布原生可加载的 ESM `.js` 与 `.d.ts`，不发布 source map；四包 `src` 的相对导入带显式 `.js`，构建用 NodeNext，构建后不再修补。四包声明 `"sideEffects": false`。
- **React API 2**：`A2UIProvider` 不再隐式输出界面；动作出口由 `actionsEnabled` 统一门控。
- **依赖**：`@nexus-ui/core` 零运行时依赖，`state` 模块改为包内最小 store（移除 `zustand`）。`@nexus-ui/server` 的 `koa` 改为可选 peer，移除 `@koa/cors`；`@types/koa` 与 `@types/koa__router` 归入 `dependencies`，关闭 `skipLibCheck` 的宿主可以直接引用 server。
- **样式**：`injectNexusStyle()` 改为显式调用。
- `@nexus-ui/server`：Koa 路由的 generate/action 改为与原生 http 处理器共用同一份实现（请求语义在 `api/run-request.ts`，发送在 `api/send-messages.ts`）。行为不变：同一组请求的状态码、拒绝响应体与 SSE 帧经对测逐字相同。

### Fixed

- 挂载淡入只动透明度，不再带位移，也不覆盖宿主组件自己的 `animation`；系统开启“减少动态效果”时不播放。
- Surface 根节点改用 `data-actions-disabled` 标记动作状态，不再设置 `aria-disabled`，提交输入在无障碍树里不再被报告为禁用。

### 发行元数据

- 仓库与四包采用 Apache-2.0；四包 manifest 补 `license`、`repository`、`author`，每个包随附许可全文。`pnpm release:check` 核对这三项，并核对包内许可全文与仓库根的一致。
