# Nexus UI

Nexus UI 是基于 A2UI v0.9 消息模型的受宿主约束的 Agent UI Runtime SDK。Agent 生成候选声明式界面；宿主通过协议、Profile、Catalog 和 Policy guard 后渲染，绑定输入、回传 action，并在同一 surface 更新结果。当前交付的是 Nexus Agent Task Profile，不宣称完整 v0.9 或官方 Basic Catalog 兼容。

**SDK 是主产品，目标是达到生产级设计规范并提供可安装、可集成的公开能力。** 这是用于开源展示和面试的个人项目，但用途不降低 SDK 的边界、安全、兼容和验证标准。验证宿主与 Agent 尚未选定；`examples/agent-demo/` 仅为业务示例占位，不构成 SDK 验收的前置依赖。

## 当前状态

Nexus core/React/参考 server、独立宿主 Demo 已证明生成 → guard → SSE → 渲染 → action → 同 surface patch。Catalog Contract 带版本与 hash，可发现、校验并用于外部 Agent 接入。四包可在仓库之外经本地 tarball 安装、类型检查、构建并运行，完整门禁（全新克隆与远端 CI）已通过；四包定版 `0.1.0-alpha.0`（dist-tag `alpha`），发布动作由仓库所有者本人执行，发布后按下一节安装。内存 surface 快照和 action ledger 不代替业务事务。

**S1/S2 已交付并验收**：安全基线与业务中立装配、Catalog Contract v2、声明式输入与 action、服务端权威准入、固定运行结果，以及参考消费方迁移。S2 于 2026-10-21 完成验收，随 `eb5f8cd` 于 2026-10-22 推送；验收证据与限制见 [S2 验收报告](docs/tasks/S2-ACCEPTANCE.md)。

**S3 已交付并验收（2026-10-28）**：传输无关 server runtime、唯一 surface 调度、Session v1、提交事实三态、访问准入、双端背压、资源预算与取消隔离。验收证据、公开入口迁移和限制见 [S3 验收报告](docs/tasks/S3-ACCEPTANCE.md)。

**S4 已完成阶段验收（2026-10-30）**：框架无关 client、预览/提交/草稿隔离与恢复、Provider/Surface 分离（React API 2）及两处浏览器消费迁移。公开产物 headless 30 项 / React 联合 14 项，真实浏览器验证双 surface、输入/action、失败反馈与基本可访问性；本轮修复动作禁用向输入传播的 ARIA 语义问题。根构建/类型/lint/1190 项测试通过；全仓格式检查仍有 5 处既有问题。证据与边界见 [S4 验收报告](docs/tasks/S4-ACCEPTANCE.md)。

**S5 已完成阶段验收（2026-12-16）**：四包定为原生 ESM 产物（Node 24、不发布 source map、core 零运行时依赖）；仓外项目经本地 tarball 安装，并通过 PRD §5.1 用例、九类证伪清单、失败语义、业务中立与 Koa/非 Koa 路径对测；浏览器关键路径在最终产物上复跑。全新克隆上 install、build、typecheck、lint、test（1272 项）、format、产物检查全 exit 0，根 test 连续 3 次通过，远端 CI 为 success。首发支持子集与限制见下节，证据与边界见 [S5 验收报告](docs/tasks/S5-ACCEPTANCE.md)。

**S6.1（2026-12-17）**：不依赖 Koa 的 HTTP 入口。`createAgentHttpHandlers` 让原生 http、Express、Fastify 等宿主拿到与 Koa 路由同一份请求语义与 SSE 治理——此前这类宿主只能自己写，S5 的对测量到同一个慢客户端在 Koa 路径上运行失败且不提交、在原生宿主上却照常提交。现在两条路径结论相同：server 包 467 项、仓外安装夹具 41 项通过。

**S6.2（2026-12-17）**：数据模型寻址对齐官方，同一目标只有一种规范写法。此前 `/items/01`、`/items/1.0`、`/items/0x1` 都落到下标 1，`/foo/` 会写出空字符串键；现在这些别名读为不存在、写入被拒，非法转义 `~2` 在准入处拒绝，带斜杠的写法归到同一路径。core 包 404 项通过，官方套件复判见下节。

**S6.3（2026-12-17）**：组件结构校验，规则同官方。此前循环引用、自引用、悬空引用、孤儿组件、缺 root 全部放行；现在每条消息拒绝成环、自引用与嵌套超过 50 层，运行收尾要求 root 存在、引用完整，并且这一轮新增的组件都接进了 root 的树，否则运行失败、不提交。流式进行中子组件与 root 仍然可以晚到。主题可按 Catalog 声明的 schema 校验。官方套件复判：「应拒不拒」从 26 例降到 1 例。

**S6.4（2026-12-17）**：校验失败时产出官方形状的错误消息，Agent 拿得到「哪里错了」并能自纠。此前拒绝只有本地的边界码和一句中文说明，没有位置，也没有官方错误码；现在 Agent 输出被拒时，Session 的 `error` 事件带 `a2uiError`——官方的 `{ version, error: { code, surfaceId, path, message } }`，错误码用 `VALIDATION_FAILED`、`INTEGRITY_ERROR`、`RECURSION_LIMIT_EXCEEDED`、`CATALOG_NOT_FOUND`，`path` 指到出问题的组件与字段（如 `/components/1/text`、`/theme/primaryColor`）。宿主把它原样转回给 Agent。官方 `error_responses` 的 v0.9 用例复判为等价，可判 114 例里等价 52 例。

**S6.5（2026-12-17）**：查询类接口有了不依赖 Koa 的处理器。此前原生 http、Express、Fastify 宿主只能拿到 generate/action 两个处理器，运行记录、固定提交、已公开的 Catalog 这些查询接口只有 Koa 路由——宿主要么自己再写一份，要么用不了「done 丢失后经查询恢复」这条链路。现在 `createAgentHttpHandlers` 一并给出 health、catalog-contract、published-catalogs、runs、surface-state、agent-onboarding 六个处理器，与 Koa 路由是同一份判定，状态码与响应体逐字相同。仓外夹具在原生 http 服务上走通了 done 丢失后的恢复：经 HTTP 查到那次运行的固定提交，再交给会话恢复。

**S6.6（2026-12-17）**：标准组件的颜色与卡片阴影全部改读 CSS 变量，宿主在任意祖先元素上给变量赋值即可换肤。此前颜色写死在组件里（主按钮 `#2563eb`，已选项与滑块是另一套青色），想改样子只能整套替换 renderMap；暗色宿主里卡片的文字还会跟着宿主变浅，落在白底上看不清。品牌归宿主：Agent 在 `createSurface.theme` 里带的 `primaryColor` 默认不生效，宿主用 `allowAgentTheme` 显式授权后才作用到那一个 surface，主色上的文字色按对比度自动选白或深。另外三处：标题 `h1`–`h5` 走字号阶梯；`renderMap` 改成局部覆盖，只写要替换的组件；主按钮、勾选框、已选项与滑块统一用主色。React 包 132 项；无头 Chrome 上 64 项颜色核对逐项一致。

## 安装

alpha 发布后（Node 24+，仅 ESM）：

```bash
pnpm add @nexus-ui/core@alpha @nexus-ui/client@alpha @nexus-ui/react@alpha @nexus-ui/server@alpha
```

只用服务端的宿主装 `@nexus-ui/core` 与 `@nexus-ui/server`；浏览器端装 `@nexus-ui/core`、`@nexus-ui/client` 与 `@nexus-ui/react`。四个包同版本发布，请用同一个 dist-tag，避免预发布版本之间错配。

## 首发支持子集与限制

以下是 alpha 声明支持的范围；契约细节见 [SPEC §1](docs/SPEC.md)。

| 方面 | 支持 | 不支持 |
| --- | --- | --- |
| 协议消息 | A2UI `v0.9` 的 `createSurface`、`updateComponents`、`updateDataModel`、`deleteSurface`（core 支持；guarded Agent 流不发出它） | 其它协议版本；`sendDataModel` 端到端 |
| 组件 | 17 个标准组件：Text、Image、Icon、Row、Column、List、Card、Tabs、Divider、Button、TextField、CheckBox、ChoicePicker、DateTimeInput、Slider、Video、AudioPlayer；宿主可声明自有组件 | 官方 18 个里的 Modal；List 的 ChildList 模板 |
| 主题与换肤 | 标准组件的颜色与卡片阴影读 CSS 变量，宿主在任意祖先元素上赋值即换肤；`renderMap` 可只替换个别组件；Agent 的 `createSurface.theme.primaryColor` 经宿主 `allowAgentTheme` 授权后作用于该 surface（`theme` 的其余字段只校验保存） | 悬停、聚焦等交互状态与亮暗成套的令牌（随渲染层拆包补上）；Agent 写自由样式 |
| 表达与校验 | `checks` 子集 required、regex、length、numeric、email（默认只为 TextField、Slider、Button 启用）；组件结构校验（每条消息拒绝环、自引用与嵌套超过 50 层，运行收尾查 root、引用与可达性） | 任意 FunctionCall、组合 checks |
| 运行环境 | Node 24+、pnpm 9+；仅 ESM（`.js` 与 `.d.ts`）；React 与 React DOM 18+；fetch/SSE 传输 | CJS、UMD、IIFE；source map；WebSocket、A2A、MCP 传输 |
| 服务端接入 | Koa 路由（`koa` 为可选 peer）；不依赖 Koa 的 HTTP 处理器与发送层（原生 http、Express、Fastify）：generate、action，以及 health、catalog-contract、published-catalogs、runs、surface-state、agent-onboarding | 业务权限、业务事务与副作用，由宿主负责 |
| 错误回传 | Agent 输出被校验拒绝时产出官方 `error` 消息（`code`、`surfaceId`、`path`、`message`），core 的 `toA2UIErrorMessage` 与 Session `error` 事件的 `a2uiError`；报错文本是中文 | 把 `error` 消息送达 Agent 的通道，由宿主负责 |

与官方一致性套件有差距：对官方 `conformance/core` 的 25 个套件里适用于 v0.9 的 395 例，可判的 114 例中 core 与官方等价 52 例（2026-12-17，判卷时按官方判卷器的默认配严格口径）；其余 281 例属于本仓没有对应 API、设计不同或声明不支持的能力。剩下的主要差距是报错文本与官方不同（错误码与位置已按官方对齐）、FunctionCall 与 ChildList 模板等能力。渲染树构建有节点数与深度上限，结构问题不会耗尽资源；Nexus 不宣称官方 Basic Catalog 兼容。

浏览器关键路径只在内置浏览器（Chromium 152，1280×720 与 390×844）上执行过；系统 Chrome 158 只验证了样式层叠。Firefox、Safari、Edge、触摸、DPR≠1 与屏幕阅读器未验证。

```text
Agent / LLM → A2UI v0.9 JSONL → Host guard → SSE
  → @nexus-ui/client 会话 → @nexus-ui/core 状态 → @nexus-ui/react + Host renderMap
  → 人工输入与 action → Host 业务 handler → 同 surface patch
```

## 文档主链

| 文档                                 | 回答的问题                                       |
| ------------------------------------ | ------------------------------------------------ |
| [PRD](docs/PRD.md)                   | SDK 产品目标、生产级设计门禁与验证场景           |
| [SPEC](docs/SPEC.md)                 | 双端必须遵守的协议、Catalog、RPC、数据与状态契约 |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 包边界、服务拓扑和生成/执行数据流                |
| [DESIGN](docs/DESIGN.md)             | 关键设计选择及代价                               |
| [CURRENT](docs/tasks/CURRENT.md)     | 当前任务、进度与验证门禁                         |

各示例的实际运行命令见其 README；A2UI 上游快照在 `specification/v0_9`。历史讨论可从 Git 记录查阅。仓库与四个包采用 [Apache-2.0](LICENSE)，每个包随附同一份许可全文；变更与升级说明见 [CHANGELOG](CHANGELOG.md)。

## 仓库地图

```text
Nexus_UI/
├─ packages/            当前 SDK 四包（dist 根入口，私有）
│  ├─ nexus-core        @nexus-ui/core    协议/Profile/Catalog 校验、surface 状态
│  ├─ nexus-client      @nexus-ui/client  会话状态机、per-surface 门控、fetch/SSE transport
│  ├─ nexus-react       @nexus-ui/react   Provider / 17 标准组件 / renderMap
│  └─ nexus-server      @nexus-ui/server  宿主装配 API、guard、SSE 传输（显式注入）
├─ web/nexus-playground 开发者试验台前端（vite proxy → :3001）
├─ examples/
│  ├─ playground-server/        参考服务（:3001）：演示 Catalog、LLM/mock 生成源、本地装配
│  ├─ agent-demo/               Agent 宿主应用（占位，演示业务接入 SDK）
│  └─ standalone-host-demo/     独立宿主接入示例（仓内，经 workspace 链接消费）
├─ fixtures/            共享正常/非法 fixture、Session v1 oracle 与预算；sdk-install/ 是仓外安装夹具模板
├─ scripts/release/     当次四包打包、产物检查（release:check）与仓外安装夹具运行器（fixture:install）
├─ specification/v0_9/  A2UI 官方上游快照（不进 workspace）
└─ docs/                PRD → SPEC → ARCHITECTURE → DESIGN → tasks/CURRENT
```

依赖单向：`core ← client / react / server`；`core + client + react ← playground`；`core + server ← playground-server`；业务宿主应用、standalone-host-demo 与 playground-server 只消费公开根入口，Nexus 不反向依赖业务。client 不依赖 React 或 server；两个浏览器示例已随 S4.3 接入同一 client。完整职责与验收归属见 [ARCHITECTURE §2.0](docs/ARCHITECTURE.md)。

## 本地运行

Node 24、pnpm 9。仓库根目录：

```bash
pnpm install
cp .env.example .env
pnpm dev:server
pnpm dev:web
```

Workbench：`http://localhost:5173/`；参考服务 health：`http://localhost:3001/health`（`pnpm dev:server` 即 `examples/playground-server`，演示 Catalog/LLM 装配见其 [README](examples/playground-server/README.md)）。设置 `OPENAI_API_KEY`、`OPENAI_BASE_URL`、`OPENAI_MODEL` 可用真实 LLM；无 key 时走 fallback。`.env` 不入库。

无 key 的独立宿主演示：

```bash
NEXUS_DEMO_AGENT_MODE=deterministic NEXUS_DEMO_ACTION_MODE=local pnpm demo:standalone
```

打开 `http://127.0.0.1:3100/`，点击「生成审批面」或「生成反馈卡」、执行 action 并检查同 surface patch（反馈卡覆盖整数/布尔输入与连续提交）。外部 Agent 验收、discovery 和环境变量见 [独立宿主 Demo](examples/standalone-host-demo/README.md)；其最小复制点是 CatalogDefinition、renderMap、Host action handler 与 Agent endpoint。Agent 输出只是候选消息，必须经过 Host guard。

业务宿主应用（`examples/agent-demo/`）当前为空目录占位；仓库级质量门禁：

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test                # 各包测试 + 发行脚本自身的测试
pnpm release:check       # 当次四包产物检查（先构建四包）
pnpm fixture:install     # 仓外安装夹具（先构建四包；需要安装其余依赖）
```

发布 alpha（仅仓库所有者，先提交并推送）：`pnpm publish:alpha`，它显式带 `--tag alpha`。不要直接运行 `pnpm publish`：pnpm 9 不读 `package.json` 里的 `publishConfig.tag`，`pnpm -r publish --dry-run` 的演练显示这样会把预发布版本发成 `latest`。发布前可先用 `pnpm -r publish --dry-run --no-git-checks --tag alpha` 演练，输出里应看到四个包都是 `with tag alpha`。

仓内测试只证明当前仓库行为。仓外安装由 `pnpm fixture:install` 在仓外项目里（`~/.cache/nexus-ui/install-fixture`，用完即删）把当次四包作为本地 tarball 安装，再做两种类型检查、浏览器构建、夹具用例与运行核对，不使用 workspace 链接，也不从 registry 取 `@nexus-ui/*`；模板与接入要点见 [fixtures/sdk-install](fixtures/sdk-install/README.md)。证据与限制见 [S5 验收报告](docs/tasks/S5-ACCEPTANCE.md)。mock 演示结果不代表真实业务收益。
