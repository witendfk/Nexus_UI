# ARCHITECTURE — SDK 架构与接入模型

更新：2026-10-30。本文同时描述现状和已决策目标，各节显式标注。需求见 [PRD](PRD.md)，字段与 wire 契约见 [SPEC](SPEC.md)，取舍见 [DESIGN](DESIGN.md)，实施状态只见 [CURRENT](tasks/CURRENT.md)。目标图与示意 API 不代表当前已经交付。

## 1. 系统定位与架构约束

Nexus 是嵌入宿主应用的 Agent UI Runtime。它消费候选 A2UI 消息，执行宿主声明的组件与交互约束，维护可渲染状态，并把 action 交给宿主注册的处理器。宿主拥有布局、设计系统、业务事实、身份权限和副作用。

架构遵循以下约束：

- core 不依赖 DOM、React、HTTP、Node API 或业务模型。
- Catalog/schema/绑定规则只有一份通用解释实现，前后端复用；服务端仍独立校验所有不可信输入。
- 生成源、Host Policy、handler 与状态实现由宿主显式装配；SDK 不依据业务词或模型凭证选择流程。
- surface、run 与业务 operation 是三种不同状态；SDK 不承诺业务事务或 exactly-once。
- 一切消费方只依赖公开入口；示例与参考服务不向 SDK 反向提供实现。
- 未实现的生命周期与安全保证必须作为差距记录，不能靠架构图宣称完成。

## 2. 仓库、模块与依赖

### 2.0 当前仓库布局

```text
Nexus_UI/
├─ packages/
│  ├─ nexus-client/           框架无关会话、预览/提交与 fetch/SSE transport
│  ├─ nexus-core/             现有协议、Catalog、状态与绑定内核
│  ├─ nexus-react/            现有 Provider、renderer、17 标准组件、主题变量（theme/）
│  └─ nexus-server/           SDK 装配、guard、SSE 传输（参考服务已迁出，无 src/main.ts）
├─ web/nexus-playground/      开发者试验台前端，/api 代理到参考服务 3001
├─ examples/
│  ├─ playground-server/      参考服务：演示 Catalog、LLM/mock 生成源、本地 Koa 装配（只经公开入口消费）
│  ├─ standalone-host-demo/   独立宿主接入示例（仓内，经 workspace 链接消费公开入口）
│  └─ agent-demo/             业务应用占位，由应用自行定义场景
├─ fixtures/                  共享正常/非法 fixture、Session v1 oracle 与预算；sdk-install/ 是仓外安装夹具模板
├─ scripts/release/           当次四包打包、产物检查（release:check）与仓外安装夹具运行器（fixture:install）
├─ specification/v0_9/        上游协议与指南快照
└─ docs/                     PRD / SPEC / ARCHITECTURE / DESIGN / tasks/CURRENT
```

当前依赖为 `react → core`、`client → core`、`server → core`、`playground-server → core + server`；两处浏览器均通过 `client` 处理网络会话（S4.3，2026-10-29）。`packages/nexus-client/` 已随 S4.1 创建（2026-10-28），会话/传输、视图隔离与恢复已实现，React Provider/Surface 已交付；两个示例已切换到 client；独立矩阵、联合与浏览器验收已完成，见 [S4-ACCEPTANCE](tasks/S4-ACCEPTANCE.md)。参考工厂显式装配自己的演示 Policy，SDK 缺省 Policy 保持中立。

四包构建先清理各自 dist，再由 tsc 以 NodeNext 直接产出，不做构建后修补；根 build/build:packages 串行执行，避免依赖包清理竞态。server 的产物清单测试对照当前 src（S1 的产物卫生检查），防止源码迁出后遗留旧 listener、模型 SDK、业务模块或测试。发行面由 `scripts/release/` 承担：`pnpm release:check` 把当次四包 `pnpm pack` 到仓外临时目录，核对清单、入口、依赖声明与逐模块加载副作用；`pnpm fixture:install` 在仓外项目里（`~/.cache/nexus-ui/install-fixture`，不放系统临时目录）用四个本地 tarball 安装，并做两种类型检查、构建、夹具用例与运行核对，不使用 workspace 链接（S5.3、S5.4，2026-12-16）。

### 2.1 已决策的目标包图

```mermaid
flowchart TB
  HostWeb[宿主页面 / 布局] --> React[react: Provider / Surface / renderMap]
  HostWeb --> Client[client: session / fetch-SSE]
  React --> Core[core: 协议 / Catalog / 状态 / 绑定]
  Client --> Core
  HostAPI[宿主 API / 访问控制] --> Server[server: guard / runtime / action 准入]
  Server --> Core
  HostAPI --> Business[宿主业务 handler / 数据 / 事务]
  HostAPI --> Agent[宿主生成源 / Agent]
  Client -. HTTP / SSE .-> HostAPI
```

箭头为代码依赖；虚线为通信。client 与 server 不互相 import 实现，React 不强依赖 client。共享的纯消息、运行元数据与组件能力类型放在 core；请求读取、SSE framing 和 HTTP 对象留在适配层。

`packages/nexus-client/` 已随 S4.1 新增（2026-10-28）：会话状态机与可注入 transport（自带 fetch/SSE），React 接入归 S4.2。参考程序已在 `examples/playground-server/`，只通过 SDK 根入口消费对应包，client 消费迁移已随 S4.3 落地。现有 web 路径保留，不为整齐重命名无关目录；根 dev/递归脚本已随迁移更新。

不额外拆分 guard、Catalog、Policy 或 Agent 包。Node server 的根入口不启动 listener、不读取项目环境、不隐式依赖模型 SDK；Koa/RPC 适配为显式可选能力。实际产物验证框架无关入口的可加载性。

统一接入通过各包公开根入口和职责内高层 API 实现，暂不新增总门面包（DESIGN D12）。浏览器入口不重导出 Node server，框架无关入口不引入 React/后续 Vue；环境隔离不依赖 tree shaking。

### 2.2 模块职责与验收归属

| 模块            | 负责                                                                          | 验收归属                                   |
| --------------- | ----------------------------------------------------------------------------- | ------------------------------------------ |
| core            | 协议/Profile、Catalog/schema、组件结构校验（`catalog/topology`）、对外错误消息的映射（`protocol/errors`）、JSON Pointer、状态更新、VNode、输入/action 原语 | conformance、纯状态与安全反例              |
| client  | run/surface 会话状态、预览与提交协调、终态、取消、恢复、transport 适配        | headless 会话测试与浏览器接入              |
| React           | runtime/context、按 surface 订阅、组件映射与交互门控                          | 布局嵌入、多 surface、自定义控件与可访问性 |
| server          | 候选准入（逐条含进行中的结构检查，收尾含完整的结构检查；拒绝带官方 `error` 消息）、surface 快照、action 输入准入、调度与提交；Koa/原生 http/RPC 薄适配 | 通用运行测试、HTTP 时序与资源反例          |
| playground      | 模型装配、联系人/任务/Workbench 演示、调试 UI                                 | 示例可用性，不决定 SDK 业务范围            |
| standalone host | 自有 Catalog、布局、控件、handler 的完整接入                                  | SDK 独立安装与集成验收                     |
| agent-demo      | 应用业务场景、数据与事务                                                      | 应用自己的 docs 与验收                     |

## 3. 信任边界与能力契约

### 3.1 四层准入

```text
不可信候选消息
  → Protocol：A2UI 信封与结构
  → Profile：Nexus 支持子集
  → Catalog：组件 / props / 绑定 / action 能力
  → Host Policy：宿主显式注入的附加规则
  → 可见预览；完整运行提交后才可 action
```

Protocol/Profile/Catalog 是 SDK 的通用机制；Host Policy 的具体业务规则由宿主拥有。原型防护、安全 URL 使用、正则与资源限制不能被一次业务 Policy 覆盖绕过。prompt contract 只帮助生成。

Catalog hash 固定当前契约内容，不是权限证明。已提交 surface 快照证明“SDK 接受过这些 UI 声明”，不证明模型写入的金额、对象 ID 或审批资格是真实业务事实。宿主使用可信身份与服务端数据再判业务可执行性。

### 3.2 扩展契约（目标）

组件契约在 schema 与能力声明处定义，React 只实现视图；标准组件可复用同样的声明。展示、输入与 action 三条扩展路径都必须可用：

| 扩展        | 宿主提供                                             | SDK 解释                           |
| ----------- | ---------------------------------------------------- | ---------------------------------- |
| 展示组件    | props schema、能力声明、renderMap                    | 属性/绑定校验与 VNode 映射         |
| 输入组件    | 可写绑定属性、值 schema、允许编辑的路径、renderMap   | 本地写回、最新输入收集与服务端提取 |
| action 组件 | action 挂载能力、action/参数声明、handler、renderMap | 来源核对、参数构造与分发           |

首发不提供任意代码执行、任意 dataModel deep-merge 或业务规则 DSL。Catalog schema 子集明确版本化，非法/不支持的配置初始化即报错。自定义组件不能依赖在 runtime 中增加组件名分支。

## 4. core：消息与状态

### 4.1 当前流水线（保留）

```text
push(chunk) ─ JSONLBuffer ─ JSON.parse ─┐
                                     ├→ Protocol → Profile → Catalog（配置时）
dispatch(message) ────────────────────┘
  → surface 生命周期校验
  → CoreStore：surfaces / componentsBySurface / dataModelBySurface
  → buildTree：扁平组件表 → VNode
  → onRender(root, surfaceId)
```

单条非法消息记录结构化错误并丢弃，同 chunk 后续消息可继续；这只是单消息接受语义，不承诺运行级回滚。组件/dataModel 可渐进到达，缺失引用显示占位；进行中的结构检查只拒绝环、自引用与超深（DESIGN D16）。

CoreStore 每 runtime 一份，按 surfaceId 隔离。JSON Pointer 更新不可变；路径语法在 `dataModel` 定义一次（`isValidDataPath`、`parseDataPath`），协议校验、数据模型的读写删、输入写回与 server 的输入准入都调用它（DESIGN D15）。组件结构校验只有一份实现（`catalog/topology.ts`）：runtime 的每条消息检查与收尾检查、server 的 guard 与 verifier、`restoreSurfaceView` 都调用它。校验拒绝的错误记录带载荷内的位置与官方分类，`toA2UIErrorMessage` 是把它转成官方 `error` 消息的唯一一处：server 的 guard 拒绝经它得到 `a2uiError`，随运行终态进入 Session 的 `error` 事件，由宿主转回给 Agent（DESIGN D17）。树构建使用显式栈、环检测、共享子树 memo、节点/深度预算。继续使用有界整树重建，不自研 reconciler。

### 4.2 受控状态接口（S4.1.2 已实施）

core 提供 `getSurfaceView/subscribeSurface`、完整重验的 `restoreSurfaceView`、协调发送代次与新草稿的 `commitSurfaceView`、级联渲染清理的 `removeSurfaceView`，以及只复用 Catalog/预算的 `createViewRuntime`。完整快照包含 surfaceId/catalogId、组件、模型及可选 theme/sendDataModel；入界隔离、出界冻结、未变引用稳定。渲染层经 `getLastRoot/subscribeSurfaceRender` 读取稳定根与可解除订阅。client 将每次流写入隔离 runtime，成功后发布到身份稳定的公开 runtime；候选与固定提交快照分别由状态 preview 和 getCommittedSurface 公开。core 不读取 SSE done，也不拥有网络连接。

输入绑定和 action context 仍由 core 的通用解释器解析。组件能力来自 Catalog；读/写路径必须防保留段与继承链，值按声明校验。原始低层 runtime 继续支持宿主本地消息流；高层 client 管理的 surface 经 client 的门控 action 出口提交。

## 5. client 与 React：嵌入已有应用（目标）

### 5.1 组合模型

client session 创建并持有稳定 runtime、运行状态和 transport；React Provider 接收 runtime 与按 surface 的交互状态订阅。无网络场景由宿主直接提供 core runtime，默认使用低层消息语义。

```text
宿主创建 session / 或本地 runtime
  → Provider：上下文与订阅
    → 宿主自己的布局
      → Surface(surfaceId=A)
      → 宿主表单 / 导航 / 其他内容
      → Surface(surfaceId=B)
```

`createClientSession` 已由 client 根入口导出（S4.1.1/§7 会话与传输）；`A2UISurface` 已从 React 根入口导出（API 2）；S4.2 联合与 S4.4 阶段验收已完成。Provider 不输出固定 div；Surface 决定渲染位置并按 id 独立订阅。`A2UIPreview(view, renderMap)` 是无需 Provider 的只读展示，不接 transport、不写 runtime，展示已准入但可能未到齐的候选引用；宿主选择布局，预览不授予动作资格。更新/删除 B 不清空 A，Provider 配置重渲不重建 runtime。标准组件的颜色与卡片阴影读 `theme/` 定义的 CSS 变量，宿主在祖先元素上赋值即换肤；`A2UIProvider` 的 `allowAgentTheme` 决定是否把 Agent 的 `createSurface.theme.primaryColor` 写到 surface 根节点（默认不写）。renderMap 是对标准组件的局部覆盖，没有覆盖的类型回落到标准组件。标准组件的颜色与卡片阴影读 `theme/` 定义的 CSS 变量，宿主在祖先元素上赋值即换肤；`A2UIProvider` 的 `allowAgentTheme` 决定是否把 Agent 的 `createSurface.theme.primaryColor` 写到 surface 根节点（默认不写）。renderMap 是对标准组件的局部覆盖，没有覆盖的类型回落到标准组件。

外部 runtime/session 由创建者销毁；Provider 自建 runtime 在卸载时释放。视图层使用可取消且稳定快照的订阅，避免 React 并发渲染下的状态撕裂。标准样式显式选择，不在 import 时注入全局动画。

### 5.2 会话层承担的完整路径

```text
发起生成 / action
  → 创建 run，关闭该 surface 的提交入口
  → fetch/SSE：核对 start / version / runId / revision / hash
  → message 经 core 校验，更新隔离预览
  → done：核对成功提交与本地校验，发布新视图并开放 action
  → error / cancel / 缺失终态：丢弃预览，按 commitState 决定是否失同步
```

当前实现（S4.1.1/S4.1.3）：client 通过 core 的 `dispatchChecked` 取得每条消息的完整准入结果，不读取有界错误日志推断接受。运行先登记再通知；发送前、写入前与 EOF 后的终态副作用前检查取消/销毁。open 已调用即可能送达宿主；网络失败、发送后取消及未细分原因的准入拒绝均关闭 action。默认 transport 对正常流/错误体执行同一超时和取消边界，按单帧内容限制缓冲，详情见 SPEC §7。隔离候选/完整恢复已随 S4.1.2 落地；候选不写公开 runtime，两个应用通过纯展示 `A2UIPreview` 渐进渲染，成功后挂载已提交 `A2UISurface`。

EOF 不是 done。失败后可以保留上次已提交视图展示，但提交结果未知时不能继续执行其 action。取消须关闭 reader/监听器并阻止晚到事件覆盖新 run；frame、响应大小和处理时间有上限。恢复使用重新生成或宿主提供的受控快照；不盲目重发业务操作。

会话层与 React 同时执行交互门控：标准/自定义动作组件反映禁用态，动作出口也核对当前 revision 可提交。一个组件忽略 disabled 不能绕过 session 门控。

S2.5 在完整 session 抽取前，通过生成/action 响应头 `X-Nexus-Run-Id` 关联本地流，与已在 S2.4 接通的成功 done 固定结果核对；按 surfaceId/runId 查询仅用于核对该次运行结果。结果由 server 在提交边界保存，不能由最新快照事后拼装；浏览器只有在同一运行成功、本地消息校验通过且关联字段吻合时才把视图和基准成对启用。S3 继续复用同一结果类型并补齐完整 Session 生命周期；仅查询元数据不构成视图恢复。

## 6. server：准入、运行与 HTTP 分离（目标）

### 6.1 模块分层

```text
宿主 API：认证、可信请求上下文、surface 访问准入
  → HTTP 适配（二选一，请求语义是同一份）：
      createAgentRouter（Koa） / createAgentHttpHandlers（原生 http）
      读请求体、校验请求形状、映射入队拒绝、及时占用响应、访问钩子接线
  → AgentRuntime（已实施，公开工厂 createAgentRuntime）：
      单一调度（每 surface 队列）、快照、输入/action 准入、候选 guard、
      UI 提交、Session 事件源、预算与取消收敛
  → 宿主注入的生成源 / handler
  → 运行事件（start/message/done/error，SPEC §5.4）
  → HTTP 适配：SSE 序列化、背压、慢消费期限、断开与收尾
```

**当前结构（S3 已实施，2026-10-28 验收）**：`runtime/` 承载高层工厂、唯一 surface scheduler、运行句柄、候选校验、提交确认和预算；adapter 持有固定 Catalog、Policy、handler 与状态依赖。HTTP sender 只接线响应、Session 事件、背压和连接，不解释业务或另建队列。**请求语义单一来源（S6.1，2026-12-17）**：`api/run-request.ts` 持有 generate/action 的读体、形状校验与入队拒绝映射，`api/send-messages.ts` 持有 Session→SSE 发送；Koa 路由与原生 http 处理器各只提供连接面——怎么写 JSON 响应、怎么占用响应、交给宿主 access 钩子的上下文是什么。**查询类接口判定单一来源（S6.5，2026-12-17）**：`api/query-handlers.ts` 持有 health、catalog-contract、published-catalogs、runs、surface-state、agent-onboarding 的参数校验、准入、状态码与响应体，`api/published.ts` 在装配期把要公开的 Catalog contract 与 onboarding contract 装配成一张表；Koa 路由是这份实现的薄适配，`createAgentHttpHandlers` 用同一份实现给出同名处理器，宿主的 access 钩子在两种传输上各拿到本传输的上下文。adapter/runtime/自定义 run 按 runManager 身份共用调度与记录所有者。公开签名及迁移见 SPEC §6 和 server README。

运行事件使用 core Session v1 的类型、解析与序列检查：start 绑定调度内实际基准，候选经 guard 后发出，最终完整校验与 store 确认后才发 done；身份准备失败以 beforeStart error 收敛。提交事实为 notCommitted/committed/unknown，history/hook/记录/传输失败不能倒写已确认提交，ledger 在留存窗口内拒绝所有重复 action。

资源与取消（SPEC §6.6）：run 消息、完整 snapshot、history 分别有字节预算；容量全部保护时拒绝新工作，不临时越界。`events()` 的消息/字节水位在拉源前等待；SSE write/drain 与响应结束各有期限。取消/超时立即发出 abort，提交前句柄及时收敛；宿主或源关闭尚未退出时，surface 保持受总量限制的隔离并拒绝重叠，真实退出后才释放。提交已在飞时等待 store 确认。阶段证据与 S4/S5 边界见 [S3 验收报告](tasks/S3-ACCEPTANCE.md)。

发布路由强制读取实际 adapter 的 Catalog 并核对声明 hash；adapter 每个 Catalog 首次发布/执行时固定副本，外部修改不能造成发布/执行分裂。onboarding 发布与消费共用内部完整校验（注册闸门、版本、hash、标准 prompt），无独立 executionRegistry 权威。按 surfaceId/runId 查询只读同一 runManager 中的固定结果；响应头在占用响应时写入。verifier 消费实际响应目的流并等待收完，使用成功 done 固定基准；报告 actionContext 是 handler 实际收到的权威参数隔离副本。RPC 完整序列化与并发关联复核已完成。**消费方迁移（S2.6，2026-10-20）**：两个参考服务经实际入口发布执行 Catalog（发布列表取自 adapter 固定声明）、宿主侧 surface→Catalog 映射提供精确可编辑白名单；两个参考浏览器在挂载前校验契约（版本/身份/Web Crypto 复算 hash/标准 prompt/注册闸门）、以 `X-Nexus-Run-Id` 响应头关联成功 done 并核对 catalog/hash、请求代次在逐帧写入前核对，取消/切换 Catalog/卸载立即失效、在途重复 action 忽略、生成只接受本次创建且含 root 的请求 Catalog 视图（拒绝 done-only 贴旧视图）、按发送快照确认草稿并恢复请求期间的新编辑为可见本地草稿（core `extractLatestInputDrafts`/`confirmInputDrafts`）；两组无关 Catalog（Basic 表单、中立 scorecard）完成连续两次 action 与双 surface 隔离 headless 对测。hash 以 JSON 传输形状规范化后计算，省略字段与显式 undefined 等价。上述消费方边界于 2026-10-21 复审修正；完整调度/背压/commitState 归 S3，Session 与 client 包归 S3/S4。

运行模块不接受 Koa Context，不通过 HTTP 层回写 `streamClaimed` 来转移锁所有权。HTTP 适配器保留已有调用时响应占用语义（Koa 路由、原生 http 处理器与 `sendAgentRunHttp` 同）；相同运行在非 HTTP 消费中无需伪造任何 HTTP 对象。Host 可保留自己的路由与认证栈：不启用参考 router 的宿主经 `createAgentHttpHandlers` 取得同样的运行接口与查询类接口（health、catalog-contract、published-catalogs、runs、surface-state、agent-onboarding，S6.5），背压、慢消费期限与断连取消不因框架而异（DESIGN D14）。

### 6.2 生成与 action 顺序

生成：检查依赖/预算/访问准入 → 调度 → 候选逐条 guard → 预览事件 → 完整性校验 → 发布 UI revision → done。声明的 onCommit/观测不伪装为与业务库的跨存储事务。

action：访问准入 → 进入 surface 调度 → 读取已提交快照 → 核对 revision/hash/来源与 action → SDK 重放检查 → 提取声明过的最新输入 → 重新解析并校验参数 → Host handler → patch 基于已提交快照校验 → 发布新 UI revision → done。

handler 在排队准入完成后调用。输入只形成临时模型；未经接受的浏览器内容不直接改服务端快照。宿主从可信上下文查询业务事实并执行事务；其返回的 patch 仍是候选输出。

### 6.3 调度、存储与所有权

当前实现（S3，2026-10-28 验收）：每 surface 调度覆盖读取快照、准入、handler、候选与提交；正常 source EOF 后由调度任务做完整校验再提交，不提前释放调度权。store 比较读取时 revision + epoch，实例级单调计数器在删除/淘汰后继续递增；准入与 guard 使用固定 Catalog，输入基础模型先于 handler patch 应用。HTTP 不补当前基准、不换 actionId，done 返回本次固定结果；运行结果留存与查询延续 S2 语义。自定义原始 run 的手动非 HTTP 消费仍需显式 commit/onError/dispose；高层 runtime 句柄自动完成校验、提交与 Session 终态；client 生命周期归 S4。

同一 server runtime 每个 surface 一个调度所有者，覆盖 handler 和最终提交，不由 transport 再建队列。跨 surface 可并行，但活动 run、排队长度、消息量和内存有明确预算。终态或 dispose 请求释放监听器与源；不协作宿主尚未退出时保留有界隔离，不将句柄终态当成业务退出。

S3.1 锁定（2026-10-22）：调度队列按 runtime 实例隔离、generation 与 action 同队列 FIFO；提交事实由 store 结果契约三分（committed/notCommitted/unknown，SPEC §6.3），发布后观察者/传输失败不改写 UI 事实；ledger 留存窗口内任意已知记录拒绝重入；资源预算与活动保护定稿于 `fixtures/session-v1/budgets.json`。取消收敛、背压与字节预算已随 S3.6 落地。

默认状态、ledger 和调度按实例隔离，禁止模块全局 store 把无关宿主绑在一起。UI revision 的发布点明确；已发布后连接或 history/观测失败，不得伪报未提交。默认内存重启后旧 surface 失效；可注入持久化存储，但首发不宣称多实例调度或业务幂等。

## 7. 状态、失败与恢复

| 状态                                  | 所有者                             | 保证边界                                     |
| ------------------------------------- | ---------------------------------- | -------------------------------------------- |
| A2UI surface 组件/dataModel           | core                               | 消息级接受与 surface 隔离                    |
| 预览 / 已提交 / 失同步视图            | client                             | 明确终态前不可提交；失败不泄露临时可执行界面 |
| queued/running/终态 与 UI commitState | server runtime / client 的已知视图 | 单实例运行行为；确认丢失时报告 unknown       |
| 业务 operation                        | Host                               | 领域事务、持久化幂等与结果查询               |

`done` 只证明本次 UI 提交；`error`、断线或 canceled 都不能证明业务未执行。SDK 不回滚已执行的宿主副作用，不自动重试 action。宿主可提供不透明操作关联标识，client 把结果未知交给宿主恢复流程。

当前 client 已实现候选隔离与受控恢复，server 已随 S3 完成唯一调度与提交事实整改；完整 S4 矩阵及实际浏览器关键路径已于 2026-10-30 签收，范围与限制见 [S4-ACCEPTANCE](tasks/S4-ACCEPTANCE.md)。

## 8. 安全、资源与诊断

Agent JSON、浏览器事件和 HTTP 字节均按不可信输入处理。SDK 提供属性/绑定/action 的默认拒绝、安全 URL 使用、原型与继承链防护、安全正则、请求/响应与树预算。Host 提供业务授权、业务限额和部署策略；SDK 执行其访问准入结果。

当前上限与实际缺口见 SPEC §3。尤其是记录淘汰配置不等于并发硬限额、checks 的安全正则实现不等于所有 schema.pattern 均已安全。CURRENT 中既有安全挂账须用触发条件核实并闭合，再扩大公开接入。

目标所有预算可配置且非法值显式报错；超限结构化拒绝或有界降级。活动 run/ledger 不可为满足记录数量而静默淘汰。SSE 写入尊重背压，取消能打断排队与慢消费，错误日志/raw 不无界保留。

诊断区分协议/Profile/Catalog/Policy、输入、资源、传输与运行状态，并携带可获得的 surfaceId/runId/actionId。新增运行错误码属于 Nexus session 契约，不伪装为 A2UI 协议字段。日志脱敏、关联标识和宿主观测通过回调接入，不内置业务审计库。

## 9. 现状到目标的迁移

| 切片 | 内容                                                           | 必须保留的证据                                               |
| ---- | -------------------------------------------------------------- | ------------------------------------------------------------ |
| S1   | 关闭可达安全缺陷；中立默认值；参考 Agent/服务迁出              | conformance、坏输出、安全反例、原 demo 行为                  |
| S2   | Catalog v2、自定义输入/action、路径与参数准入                  | 自定义组件闭环、最新输入、只读/越权/额外字段拒绝             |
| S3   | framework-neutral server runtime 与 session 元数据；Koa 薄适配 | 取消、并发、重放、提交前后失败、await/void、非 Koa 对测      |
| S4   | client 包、Provider/Surface 分离、迁移两个浏览器消费方         | EOF/终态、预览清理、失同步、双 surface、订阅释放、浏览器验证 |
| S5   | 当前产物仓外接入、API/兼容、升级文档与发行门禁                 | 干净安装、公开入口、完整 typecheck/lint/test/build/CI        |
| S6   | 非 Koa 宿主补齐治理：请求语义与发送层单一来源 | 两条路径拒绝表逐字相同、慢消费同失败、仓外夹具经公开入口 |

早期产物检查可在 S1 开始；S5 的 API 定型和最终验收在集成模型落地后进行。每个切片同步消费方，保持已交付路径可运行；新旧契约在迁移期显式版本区分，不长期保留两套通用校验实现。任务状态与精确判据只在 CURRENT 维护。

验证宿主与 Agent 尚未选定；现有 standalone 示例只提供 SDK 接入反馈，不代表已选定验证工程。应用内部架构、业务模型、表、端点、状态机与部署不属于 SDK 评审范围；仅检查公开契约消费。业务载体是否重建不阻塞 SDK 改造。
