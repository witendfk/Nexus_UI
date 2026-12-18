# DESIGN — SDK 设计决策

更新：2026-12-16。需求见 [PRD](PRD.md)，精确契约见 [SPEC](SPEC.md)，结构见 [ARCHITECTURE](ARCHITECTURE.md)，实施顺序见 [CURRENT](tasks/CURRENT.md)。已决策不代表已实现；本文不记录应用业务决策。

## 决策索引

| 决策 | 选择                                            | 状态                                    |
| ---- | ----------------------------------------------- | --------------------------------------- |
| D1   | Protocol / Profile / Catalog / Host Policy 分层 | 保留；默认示例规则按 D4 迁出            |
| D2   | 以独立接入和 SDK 门禁验收                       | 更新；业务应用不再是发行前置            |
| D3   | Koa 适配器调用时同步占用 SSE 响应               | 保留已有修复，限定在 Koa 适配层         |
| D4   | SDK 中立默认值与显式宿主装配                    | server 侧已实施（含 runs 准入默认拒绝） |
| D5   | 区分消息状态、运行提交与业务结果                | server/client 已实施；阶段验收见 CURRENT |
| D6   | 四包目标与可选框架适配                          | 已实施；四包已在仓外经 tarball 安装并验收（S5，2026-12-16），公开发布待定 |
| D7   | Provider / Surface 分离，runtime 身份稳定       | 已实施并验收，证据见 S4-ACCEPTANCE          |
| D8   | 声明式输入与 action 能力                        | 已实施（S2.2–S2.6，草稿确认语义 2026-10-20） |
| D9   | 单一运行调度与有界资源                          | S3 已实施并验收（2026-10-28），证据见 S3-ACCEPTANCE |
| D10  | ESM 与类型声明为首发产物，消除产物路径修补      | 已实施并验收（S5.1、S5.2，2026-12-15） |
| D11  | 保留段、媒体 URL 与正则求值的统一安全口径       | 已决策，S1 已实施（core/react）         |
| D12  | 按职责分包，通过层内高层 API 聚合接入能力       | 已决策，暂不新增总门面包                |
| D13  | 骨架样式的透明度淡入、减少动效与零特指度          | 已决策并实施（S5.5，2026-12-16）          |
| D14  | 请求语义与发送层单一来源，HTTP 入口不绑定 Koa     | 已决策并实施（S6.1，2026-12-17）          |
| D15  | 数据模型寻址只有一种写法                        | 已决策并实施（S6.2，2026-12-17）          |
| D16  | 组件结构校验分两档，收尾只查这一轮变更的组件      | 已决策并实施（S6.3，2026-12-17）          |
| D17  | 对外错误消息只有一份映射，挂在 Session 的 error 事件上 | 已决策并实施（S6.4，2026-12-17）        |
| D18  | 标准组件的颜色走 CSS 变量，品牌归宿主       | 已决策并实施（S6.6，2026-12-17）          |

## D1. 分层准入

**选择**：Protocol 判断 A2UI v0.9 结构；Profile 声明支持子集；Catalog 定义组件、字段、绑定和 action 能力；Host Policy 表达显式注入的宿主规则。安全基线始终执行。prompt contract 从相同 Catalog 生成，只指导生成，不替代准入。

**依据与代价**：协议合法不代表当前宿主支持。保留分层 diagnostics 和 conformance 偏差，避免把受限 Profile 宣称为完整官方 Basic Catalog。公共纯校验逻辑只维护一份；客户端本地校验和服务端权威准入可复用它，但承担不同责任。

## D2. SDK 门禁独立于业务应用

**选择**：用仓外独立宿主、自定义组件和失败反例验收 SDK。业务副作用以可观测宿主替身证明；验证宿主与 Agent 尚未选定，不以现有 demo 代替选型。SDK 评审只核对公开接入契约，不评审业务应用的内部工程；业务应用自行定义领域验收。先解决接入模型，再冻结公开 API，随后完成最终产物/兼容/浏览器门禁。

**变更依据**：旧决策把首条业务闭环与 alpha 绑定，扩大了 SDK 的验收范围。当前用户已明确要求 SDK 只提供基建能力。真实应用继续提供集成反馈，SDK 交付不等待业务应用重建。

**代价**：须维护能触发失败条件的独立验收夹具；无法用业务演示或旧测试数字代替门禁。

## D3. Koa SSE 响应及时占用

**已有证据**：2026-10-15 修复 `105ee34`，`sendAgentRun` 调用时同步 `ctx.respond = false`、`flushHeaders`、`pipe`，让排队 run 不回落 404，宿主 `void`/`await` 均保持流式下发。

**限定范围**：这是 HTTP 适配器的实现决策。运行模块负责调度、准入、提交、取消与释放；HTTP 适配器负责响应占用、序列化、背压和连接生命周期（Koa 适配器与原生 http 处理器共用同一段发送代码，见 D14）。运行模块不接受 Koa Context，不用 `streamClaimed` 一类由 HTTP 层回写的标志决定锁所有权。

**代价与回归要求**：保留两种调用写法、排队响应和错误转发反例；移出参考服务时不得破坏已有时序。SDK 通用契约不要求其他框架复制 socket 操作；不依赖 Koa 的宿主直接用 D14 的处理器或发送入口。

## D4. SDK 默认行为保持业务中立

**选择**：生成源、Catalog、Host Policy 和 handler 显式注入。缺少必需依赖显式报错；未声明 action 不继承示例白名单；未声明业务 Policy 不继承搜索、表单或客户跟进规则。模型 key 不改变通用 runtime 的生成源选择。runs 查询访问控制默认拒绝：宿主未配置 `access.read` 时（S3.5 前为 `runsAccess`） `GET /api/a2ui/runs` 一律 403，`surfaceId` 不作为凭据。

**实施状态（2026-10-16，server 侧）**：`AgentAdapterOptions.registry` 必填；`historyStore` 缺省为每实例隔离新建，模块级全局单例已删除；`useLlm` 默认 false，启用必须显式注入 `streamLlm`；generate 请求 `catalogId` 必填，legacy URL 不再静默归一；guard 序列选项 `catalogId`/`registry`/`supportedActions` 必填，Button/TaskButton 挂载特判删除（归 Catalog v2 声明能力）；当时 `sendAgentRun` 必须显式传 `manager`（由下述 S2.5 决策取代）；参考 Catalog/LLM/prompt/演示 handler/环境读取/listener 迁至 `examples/playground-server/`。上述行为均有先失败后通过的证伪测试。

**保留与迁出**：标准组件契约、安全 URL 使用约束、原型防护、正则与资源限制保留。联系人/任务/Workbench Catalog、流程 Policy、prompt、模型调用、模拟 handler、环境读取和 listener 迁至参考应用。外部 RPC helper 作为可选适配保留，不引入 Agent 编排或业务模型。

**代价**：默认行为变更属于破坏性迁移，须同步示例、API 契约和迁移说明；不以删除 demo 能力替代依赖隔离。

**S2.5 所有权修正（2026-10-20）**：runManager 在 adapter 注入或默认隔离新建，HTTP 与非 HTTP 共用 managed run 的生命周期；router/sender 不另建记录所有者，显式 manager 不一致即拒绝。容量准入先于生成源工厂/handler 调用及 SSE 占用，工厂/handler 异常属于运行失败。发布绑定实际 adapter 的首次固定 Catalog，拒绝独立的第二份执行 registry；这样直接消费与 HTTP 具有同一结果事实，不将 Koa 当运行事实所有者。完整 scheduler 已随 S3.2 抽取。

## D5. 三种状态与预览隔离

**选择**：core 按 A2UI 消息顺序更新状态；client/server 的运行层区分临时预览和已提交 revision；业务成功与失败由宿主认定。Nexus 的运行元数据不写入 A2UI 消息 payload。

client 只在明确成功终态且本地校验通过后开放当前 revision 的 action。失败丢弃本次预览；已有提交视图可保留展示，但在提交结果未知或版本不一致时必须标记失同步并禁用 action。缺失终态、网络中断和提交确认丢失不能推断服务端未提交。

**S4.1 门控决定（2026-10-28）**：是否已调用 transport.open 是客户端能可靠观察的发送边界，未收到响应头不证明未送达；发送后取消/网络失败按失同步处理。准入错误暂未细分 revision/hash 原因，统一关闭旧动作资格，不通过错误文案猜测安全性；确定未发送的取消与可信 notCommitted、未改动视图且无准入拒绝的失败可保留旧基准。消息接受结果由 core 显式返回，避免复制校验器或依赖有界日志长度。S4.1.2 已实现独立候选 runtime、成功发布时草稿协调与受控恢复（2026-10-29）；可信 notCommitted 即使已有候选 patch 也保留原提交视图与动作资格。

**提交事实口径（S3.1 补充，2026-10-22）**：服务端 commitState 由 store 结果契约三分（SPEC §6.3）——确定性拒绝为 notCommitted，确认提交为 committed，store 异常且无法证明未写入为 unknown（不得凭异常推断未提交）；确认后不可倒写。客户端在未获得可信终态时保守使用 unknown。

**副作用边界**：取消与 patch 失败不回滚宿主事务。SDK 不自动重试业务 action，不把 ledger 的 failed 当作业务可重试。宿主可提供不透明操作关联标识及恢复回调；SDK 不内建领域结果库。

**代价**：每次运行持有独立候选 runtime，增加一份有界视图；公开 runtime 保留提交视图与本地草稿，固定提交快照不含编辑。recover 只检查结构、身份、已知版本与内容一致性，来源与同次权威读取由可信宿主保证，不虚构对任意 JSON 的提交认证。

## D6. 四包目标与适配分层

**选择**：目标为 core/client/react/server。core 负责协议与状态；client 依赖 core，提供无 React 依赖的浏览器会话和 fetch/SSE 适配；React 依赖 core，接收稳定 runtime/视图状态，不强制使用 client；server 依赖 core，内部区分通用运行模块与可选 HTTP/RPC 适配。client 与 server 不互相 import 实现。

**依据与现状**：两个浏览器曾重复实现 SSE 消费，促成 client 抽取；S4.3 已统一使用 client 并删除复制实现。Provider/Surface 已分离；server 的通用运行逻辑已随 S3 从 Koa sender 移出，阶段验收见 CURRENT。

**约束**：client 已随 S4.1 新增（2026-10-28，`packages/nexus-client`，依赖 core，无 React/server 依赖），四包的安装声明已在仓外验收（S5.3，2026-12-15）。共享协议与运行元数据类型放在 core 的纯契约模块；不额外拆 guard、Policy、Catalog 或 Agent 包。Koa 入口可留在 server 公开根入口，框架无关入口的加载不执行 listener/环境读取，也不要求模型 SDK。**依赖面（S5.2，2026-12-15）**：core 零运行时依赖——原依赖 zustand 会经其依赖把 `react` 作为必装 peer 带入 Node 宿主的安装树，改为包内最小 store；server 的 `koa` 只用于类型，声明为可选 peer，Koa 适配的运行时依赖只有 `@koa/router`。公开类型声明引用的 `koa` 与 `@koa/router` 类型不随这两个包自带，`@types/koa` 与 `@types/koa__router` 因此是 server 的正式依赖（2026-12-15 仓外严格类型检查发现缺失并修复）：不装 Koa 的宿主安装树里没有 koa 运行时代码，但有它的类型声明。

**代价**：新增一个包的构建、兼容和发行维护；由消除跨示例关键逻辑复制获得收益。不同 transport 通过薄适配接入，不在首发建设通用插件平台。

## D7. 稳定 runtime 与独立 Surface

**选择**：Provider 管理上下文与订阅所有权；Surface 按 surfaceId 渲染到宿主选择的位置。外部 runtime 的销毁由创建者负责；Provider 自建 runtime 在卸载时释放。React 使用稳定快照订阅，renderMap/onAction 变化不意外清空已有 surface。

**依据**：原 Provider 以一个 `tree` 接收全部 surface 且固定输出在 children 前，不适合多 surface 和宿主布局。现已改为按 surface 的显式槽位。

**只读预览（S4.3）**：React 提供 `A2UIPreview` 展示 client 暴露的候选快照，关闭输入/action 回调且不读写 Provider 状态；React 不依赖 client。生成可渐进展示，action 运行期间保留可编辑的已提交视图。动作禁用仅作用于动作控件与回调出口；Surface 根使用普通状态标记，避免 ARIA 禁用语义传播到可编辑输入（S4.4 浏览器复验）。示例重新生成是显式替换会话，不以意外 Provider 重渲重置状态；切换与卸载由创建者解除订阅并 dispose。

**代价**：Provider 的隐式输出迁到显式 Surface，是公开行为变更。提供迁移示例；保留轻量 core 接入，不要求本地 JSONL 使用者配置 HTTP。

## D8. 声明式输入与 action 能力

**选择**：组件声明提供可写绑定属性、值 schema；宿主运行配置限制允许编辑的 JSON Pointer。SDK 验证组件与 revision、声明路径及类型后提取最新输入；从服务端持有的 action 声明重新解析参数。宿主 handler 再核对身份、业务对象和业务状态。

自定义 action 组件依据 Catalog 能力准入，不按 Button/TaskButton 名称特判。未声明字段与 action 拒绝。schema 的支持子集和新增声明随 Catalog Contract 版本演进，禁止忽略不支持的配置。

**契约定型（2026-10-16，S2.1）**：

- v2 采用单一组件声明表（`CatalogDefinitionV2.components`），替换 v1 的 components/componentSchemas/componentPolicies 三张平行表，name-only 条目不复存在；`actions` 必填，展示型显式 `[]`。
- action 挂载权威在 `CatalogActionDeclaration.sources`；组件侧只保留 `action.required`，「required 组件不在任何 sources 中」属矛盾声明，注册报错。该选择取代 v1 组件侧 `action.allowed` 与 validator 中按组件名禁止挂载的分散规则，注册闸门同时校验两向一致性。
- `inputs` 声明可写绑定属性 → 值 schema，键必须是 `dynamic` 非 `forbidden` 的已声明字段；值 schema 只描述浏览器提交的字面值，不含 `dynamic`。字段绑定能力唯一权威是 schema 节点的 `dynamic`（缺省即 `forbidden`），`fields` 收窄为 origin/componentRef 元数据、不再声明 `binding`，v1 风格双源声明按未知键注册拒绝。浏览器只提交 `{ componentId, property, value }`，目标路径由服务端从已提交声明解析，客户端永不提交写路径。
- 可编辑白名单为宿主按 surface 提供的精确 JSON Pointer 集合：绝对指针、规范化后判重、默认拒绝、无通配与前缀继承；白名单自身允许嵌套重叠。同批 inputs 写入与数组顺序无关：重复、同目标路径、解析路径互为祖先/后代（按段比较）均判冲突拒绝；未变化输入合法，按普通输入幂等写回。
- resolver 扩展点后置：共享准入（revision/hash 核对、声明、白名单、值 schema、重复冲突）先执行，resolver 输出仍须通过未声明字段拒绝与 `paramSchema`；`paramSchema` 缺省即参数必须为空对象。
- nexus 元数据类型定在 core `session` 模块（`NEXUS_SESSION_VERSION`、`NexusActionInput`、`NexusActionMetadata`），server 组合 `{ message, nexus }` 请求 envelope。固定提交结果 `NexusSurfaceCommit` 同样由 core 定义，server 的 `SurfaceStateBaseline` 为其别名；S2 通过 `GET /api/a2ui/surface-state?surfaceId=&runId=` 查询指定运行在提交边界保存的不可变结果（宿主准入沿用 `access.read`，S3.5 起由 `runsAccess` 迁移，未配置 403），成功 done 已随 S2.4 复审提前携带该结果，S3 接续完整 Session 生命周期。S2.5 由生成/action 响应头 `X-Nexus-Run-Id` 关联本地流，跨源时显式暴露；原始 A2UI message 形状不变，SDK 提交结果放在 done data。记录缺失/淘汰拒绝，绝不回退为最新快照；浏览器只能给同一成功且已校验的运行视图附上该结果。其他运行更新 surface 时，旧视图仍携带旧 revision 并被拒，必须恢复视图，不能仅查询元数据解除失同步。surface 快照固定 contractVersion/hash；`pattern` 注册口径与有界求值引擎一致。
- 共享正常/非法 fixture 定稿于 `fixtures/catalog-v2/`，core 注册与 server 准入对同一数据必须给出一致结论。

**实施状态（S2.2 已完成，2026-10-17 收尾）**：`CatalogDefinition` 已切换为 v2 形状（V2 后缀移除）；注册闸门实施 §4.2 全部拒绝规则（含 enabled/componentRef 布尔、安全整数预算等类型校验）；`standardCatalogComponentDeclarations()` 提供 17 个标准组件声明且每次调用返回深拷贝；checks 能力、函数子集与预算统一由当前 Catalog 决定（Profile 只校验结构与安全基线，不读取 SDK 固定标准声明；DateTimeInput/媒体组件的 checks 名字禁令删除）；FunctionCall 仅在已校验的组件 checks.condition 位置豁免，参数内部仍递归检查；字段结构契约与 URL/正则/原型/预算基线保留；未注册 action 名与 sources 越权由共享 Catalog 诊断统一报告；成员判断只读自有属性。conformance 基线经分类决策更新为 36/13/23/5/3（ChoicePicker/CheckBox 共 3 条 checks 用例转为 pass，DateTimeInput 仍由字段约束拒绝；详见 SPEC §1）。该时点待接线的浏览器/server 输入准入，现已由下述 S2.3/S2.4 完成。

**实施状态（S2.3 已完成，2026-10-18）**：浏览器本地写回与输入收集落地。`setInputValue(componentId, surfaceId, property, value)` 删除五组件名字分支：可写属性必须是当前宿主 Catalog `inputs` 声明键（自有属性查表），值经声明值 schema 字面校验（`{ path }` 形状的值按绑定拒绝），写回目标取组件 `{ path }` 绑定并拒绝保留段；未注入 registry 即无任何写回能力（标准名不隐含能力），写路径异常（中间节点非容器）收敛为拒绝而非向宿主抛错。成功写回按 surface 记录「组件 + 绑定属性 → 最新值」草稿（structuredClone 值快照隔离），`getLatestInputs(surfaceId)` 返回与内部模型、草稿隔离的深拷贝 `NexusActionInput[]`。草稿保存来源（Catalog、组件类型、绑定路径、组件声明指纹），在接受组件更新后立即清除失效条目并于提取时复核，防止改绑或替换再恢复时复活旧值；同类型同绑定的普通属性更新保留草稿，`deleteSurface` 清理；这是 S4 client 读取输入草稿的公开原语。React `RenderContext.setInputValue` 同形增加 `property` 参数，五个标准控件固定上报 `value`，不解释可信写路径。本地拒绝类别与草稿语义见 SPEC §4.3。Playground 从现有同源 `/api/a2ui/catalog-contract` 接口加载三个已发布声明，全部通过 SDK 注册闸门后再挂载 Provider；加载失败显式报错，不复制另一套浏览器声明表。

**实施状态（S2.4，2026-10-19 复审修复）**：server 的 `agent/action-admission.ts` 在 surface 锁内完成必填 nexus 基准、来源能力、整批输入、精确白名单与声明参数重算；resolver 后置且最终输出仍受未声明键/paramSchema 校验。core 共享严格输入寻址按实际对象/数组容器解释，拒绝根替换别名与所有非规范数组索引。存储入界/出界、临时模型、待提交输入与扩展上下文均隔离引用；准入、流 guard 和提交复核使用固定 Catalog 副本，guard 以已提交组件表和临时输入模型为起点。

提交采用「输入基础模型 → handler patch」顺序，归一化结果及根替换以 handler 为准；消息源先发输入模型再发 patch，保证浏览器与存储组合一致。实例级单调计数器不因删除/淘汰重号，action 提交同时核对 revision/epoch；非 HTTP 正常 EOF 仍持锁，直到 commit/onError/dispose。移除按 HTTP 回写 `streamClaimed` 转移锁所有权的机制。

**实施状态（S2.6.4.1，2026-10-20）**：草稿确认语义定型并落地 core 公开原语。备选方案对比：按「发送前值快照相等」删除会把发送期间改回同值的新编辑误删；按「整 surface 计数器」删除会让同 surface 的部分编辑拖住全部草稿不确认，旧值在下次提交重发并覆盖服务端归一化结果。选择逐条草稿代次：每条草稿在成功写回时取得 runtime 内单调 serial；`extractLatestInputDrafts(surfaceId)` 返回 entries（wire 输入 + serial，与 `getLatestInputs` 同一套失效清理），`confirmInputDrafts(snapshot)` 仅删除 surfaceId 匹配且 serial 仍相等的条目。快照携带 runtime 实例标识，跨实例确认不改状态；确认幂等；失败/取消/本地拒绝不调用即不确认。2026-10-21 复审修正：action 流按输入基础模型 → handler patch 应用；成功接受后 `confirmInputDrafts(snapshot): boolean` 确认未再编辑项，并原子恢复剩余有效草稿到本地编辑模型，serial 不变。已确认字段显示服务端归一化结果，新编辑保持可见，避免隐藏草稿被下次提交。恢复不是服务端提交或 revision 更新；写路径失败返回 false、模型与有效草稿均不部分修改，消费方不开放新基准；跨 runtime 返回 false。

**实施状态（S2.6 消费方迁移，2026-10-20）**：两个参考服务与两个参考浏览器已按上述语义迁移——发布列表取自 adapter 固定执行声明；可编辑白名单由宿主侧 surface→Catalog 映射（生成提交边界记录、有界、未记录即拒绝）按 Catalog 精确给出；浏览器契约加载经版本/身份/hash（Web Crypto 复算 core 公开的规范化载荷）/标准 prompt/注册闸门后才挂载；运行标识以响应头为权威，event id 只作帧信息；请求代次在逐帧写入前核对，取消/切换 Catalog/卸载立即失效并清理 reader，晚到结果不写视图或基准；在途重复 action 忽略而不打断原运行。生成必须消费本次新建 surface 与 root，核对请求 Catalog，拒绝 done-only 响应借用旧视图；action 核对固定身份与递增 revision。hash 规范化先使用 JSON 传输形状，显式 undefined 可选字段不产生传输前后摘要差异。中立 scorecard 夹具（整数非 value 属性、布尔、非 Button 触发器）与 Basic 表单作为两组无关 Catalog 完成连续交互与隔离对测。`sendAgentRun` 的 idPrefix 兼容槽位随 S2.6.5 删除。

复审同时提前接通最小 HTTP 契约：只接收 `{ message, nexus }`，保留客户端 actionId，不读取最新快照为旧视图填充基准。commit 捕获并返回固定 `NexusSurfaceCommit`，成功 done 直接发布；两个参考浏览器仅为成功消费的本次视图保存该结果，缺终态/失败/本地拒绝后不开放 action。**S2.5.1/.2/.5 已交付并完成评审修复（2026-10-20）**：运行 ID 与提交身份统一校验，adapter 持有传输无关的结果留存所有者；发布强制绑定实际执行声明，首次使用固定副本；onboarding 完整校验。**S2.5 全部七项已完成（2026-10-20）**：按 run 查询、`X-Nexus-Run-Id`、verifier/RPC 贯通与并发关联复核已交付。整体评审修正将 onboarding 发布/消费的完整校验合并为内部单一入口；verifier 观察实际 handler 权威参数，并消费响应目的流至结束，避免缓冲阈值影响验收结论。消费方完整关联门控归 S2.6.3，完整调度/背压/commitState 归 S3，会话和预览隔离仍属 S3/S4。此处替代首轮七项整改中的 patch 后写输入、仅 epoch 核对与可信 HTTP 补基准方案。

**依据与代价（改造前基线）**：原写回只支持五个内置输入且不读 Catalog，默认 resolver 看不到浏览器编辑，自定义 resolver 可整体跳过未声明字段检查；每个宿主自写 resolver 容易复制安全逻辑。未知键从静默忽略收紧为注册报错属破坏性收敛，playground-server 等既有 Catalog 已随注册闸门切片迁移，依赖透传客户端 context 的测试写法将失效并改为显式声明。增加通用输入准入有维护成本，但不扩展为业务规则 DSL 或任意 dataModel 写接口。

## D9. 单实例调度与资源边界

**选择**：同一 server runtime 的每个 surface 只有一个运行调度所有者，覆盖读取快照、action 准入、handler 调用和 patch 提交；HTTP 适配器不另建全局 surface 队列。不同 runtime 的状态默认隔离。所有资源预算在超限时显式拒绝或降级，运行中记录不能静默淘汰。

**范围**：首发保证单实例内行为，允许宿主注入存储；持久化存储本身不产生多实例锁或领域幂等保证。分布式协调与业务唯一约束由宿主部署/业务设计承担。

**代价**：双锁/全局 store 迁移需要并发和取消反例；保留有界整树重建，暂不建设分布式执行引擎或自研 reconciler。

**契约定型（S3.1，2026-10-22）**：

- 入口与调度：server 公开 `createAgentRuntime` 工厂（见 D12）；每 runtime 实例一份调度器，同 surface 的 generation 与 action 同队列 FIFO 串行，覆盖快照读取到提交全链；不同 surface 并发，跨实例互不阻塞。入队阶段只做 access 钩子、队列容量与请求级校验，三类拒绝不建运行记录；调度内准入失败是运行失败终态（不再是入队前 400）。adapter 的 `prepareGeneration/prepareAction` 保留为委托同一实现的兼容外壳，不构成旁路。
- 提交事实三分：store 提交方法返回 `committed | notCommitted | unknown` 结果契约——确定性拒绝（revision/epoch 比较、结构校验）返回 notCommitted；无法证明未写入的异常一律映射 unknown；确认提交后取消/失败/传输异常不得倒写。发布点之后的 history/hook/recordCommit/传输失败按诊断面报告，不删除快照、不改写留存（替代 S2 的 hook/history 异常回滚快照方案）。
- ledger 重放：留存窗口内任意已知记录（含 failed/canceled）拒绝重入，`failed` 不是重试许可；SDK 不自动重放，业务重试归宿主。备选方案「failed 重入=业务重试入口」被拒：SDK 无法证明 failed 记录的 handler 未执行，把重试许可建在不可证明的事实上会把重复副作用伪装成安全行为。
- 资源预算：默认值定稿于 `fixtures/session-v1/budgets.json`（SPEC §6.6 同源）——run 512、ledger 1024、surface 256、history 64×20 沿 S2 并补活动/排队保护；每 surface 排队 32、全部活动/排队/隔离 surface 合计 512；每 run 消息、完整快照和 history 分别有字节上限。非 HTTP 迭代源与 SSE 都执行消费水位及慢消费期限，SSE 资源由适配器持有至响应结束或超时回收；执行/排队超时默认不启用、显式配置。非法配置装配抛错，超限显式拒绝，全部活动时拒绝新建而不淘汰活动记录。
- 访问准入：`access.read/generate/action` 钩子缺省一律拒绝（D4 默认拒绝原则扩展到写入路径），拒绝在入队前、不建记录不泄露存在性；`runsAccess` 迁移为 `access.read`，可信身份由宿主闭包从自己的上下文提取，SDK 不解释 context。（已实施，S3.5，2026-10-27：generate/action 配置于 adapter，钩子接收入口快照的冻结隔离副本，异步鉴权与执行使用同一入口值；HTTP 路由透传 Context；读取路由保持既有 403 码，generate/action 拒绝映射 403、容量拒绝映射 503。）
- Session 准备失败（S3.4 复审，2026-10-24）：身份尚不可得时不造 start，以 `beforeStart:true/notCommitted` 的唯一 error 收敛；generation 固定身份后即 start，history 读取失败仍是 start→error。core 检查跨事件身份与 action revision 推进；句柄在入队固定 actionId，提前退出归还未读缓存（含终态），接续消费不依赖生产速度。已存在的无标记排队取消形状继续可解析；不允许 beforeStart 声称 unknown。
- 取消语义：sender 始终组合连接断开与外部 signal，不以存在 signal 推断连接监听所有权；routes 入队阶段的监听在 sender 同步接入后释放，重复关闭/abort 幂等。自定义 run 初始化失败统一释放宿主资源，清理异常仅诊断并保留原错误。排队取消先于工厂/handler，无 start 事件、唯一 error 终态；store 确认提交后的迟到取消不倒写终态；宿主不理会 signal 时不假装已杀死业务代码，超时按取消收敛并丢弃晚到的 handler 返回（提交由 SDK 介导，悬挂 handler 无法自行提交）。（S3.6 已实施，2026-10-27：执行/排队超时可配置、默认不启用；执行超时发出 abort 并返回取消终态，宿主与关闭退出前隔离 surface、拒绝重叠；隔离计入全局 surface 硬上限。提交已在飞时按 §6.3 等待 store 确认。）

**S3.2 所有权落实（2026-10-23）**：调度关联放在运行模块，adapter/runtime/自定义 run 按 runManager 身份取得同一 scheduler；传输层不另建平行队列。显式共用记录所有者就共用调度；对同一所有者装配冲突 scheduler 直接报错，避免静默覆盖预算或串行边界。入队时隔离 action 请求，取消排队即释放额度；记录终态写入失败作为诊断报告，不能阻断句柄本地终态，也不假装外部记录已修复。

**S3.3 复审落实（2026-10-24）**：adapter 与自定义 run 共用 `RunRecordHandle.commitValidated`，确认提交后的留存、终态记录和宿主清理失败只报告诊断，不改写已发布事实。store 返回确认由 `runtime/commit-result` 核对结构、身份/固定契约和版本，异常确认按 unknown；取消状态不能覆盖确定拒绝。最终校验失败与其他发布前失败共用幂等 ledger 收敛，组合故障保留原错误分类。拒绝将「进入提交函数」等同「写入发生/结果未知」：提交步还包含可确定拒绝的最终校验和 store 返回结果。

## D10. 产物格式与原生 ESM 路径

**选择**：首发提供 ESM JavaScript 与 `.d.ts`；alpha 不发布 source map（S5.2，2026-12-15）：map 只指向不随包发布的源码，安装后不可用，需要调试映射时随包发布 `src` 并内嵌 `sourcesContent` 后再评估。React/后续 Vue 可提供显式导入的独立样式。暂不双发 CJS，不提供 UMD/IIFE；有明确消费需求再评估。SDK 保留模块结构，由宿主负责最终应用打包，React/Vue 为 peer dependency，内部包间依赖不重复内嵌。

**构建方向**：源码使用显式 `.js` 模块路径，以 TypeScript NodeNext 检查 Node ESM 可解析性；浏览器包同时验证现代构建工具接入。四包 `src` 已完成迁移（S5.1，2026-12-15）：`tsconfig.build.json` 用 NodeNext，产物由 tsc 直接产出、不做构建后修补，`fix-esm-imports.mjs` 已在原生 Node 加载验收后删除；测试不发行，保持 bundler 解析，宿主无需任何修补脚本。四包声明 `sideEffects: false`，产物检查对 dist 内每个模块逐个加载，验证 import 无监听、环境读取、定时器、输出或全局改写。

**代价与验收**：源码路径已统一迁移，类型导出与包边界不变；S5 用当前构建产物验证 Node、浏览器打包和 TS 消费。source map 若发布须包含可用的源码映射，不发布指向缺失源文件的调试资源。此决策不代表当前已有独立 CSS。

## D11. 保留段、媒体 URL 与正则求值的统一安全口径

**选择**：`__proto__`/`constructor`/`prototype` 为 SDK 唯一保留段口径，判断逻辑在 dataModel 定义处导出（`isUnsafeSegment`），准入与运行层共用。准入侧：`action.event.context` 键与组件 props 层自有键含保留段拒绝；`component.id` 与四处 `surfaceId` 三段全拒。运行侧纵深防御：`resolveContext` 遇保留段键抛错（写返回对象会触发 `__proto__` 访问器改写原型），`buildProps` 静默跳过保留段键。媒体组件 Image/Video/AudioPlayer 的字面量 `url` 准入时必须经 `isSafeMediaUrl` 判定为 http(s)（URL 解析后读 protocol，不做字符串前缀匹配——前缀写法可被大小写与协议相对形式绕过）；`{ path }` 绑定无法在准入层判定真值，React 渲染层解析后复用同一 util 守卫，非法时不输出 `src` 并渲染带说明性 alt/aria 的占位。Catalog schema `pattern` 与 checks 路径同口径：注册闸门强制长度上限并拒绝嵌套量词，求值统一走 `compileSafeRegExp` 有界线性引擎（checks 的 safe-regex 为唯一正则求值实现），编译失败产生 schema 诊断。

**评审补充**：安全闭环还覆盖组件表、Catalog schema/Policy 表和 renderMap 的自有属性查找；不通过黑名单代替正确查表，显式自有注册仍可使用同名组件。renderMap 值不是函数时降级。渲染与 store 容量须为正安全整数，空树也校验，避免 NaN/Infinity 关闭预算或负数导致无限淘汰循环。业务中立不意味着参考应用丢失自己的规则：参考工厂显式接回演示 Policy。SDK 三包 build 清除旧 dist，再验证当前源码对应的产物清单。

**依据**：三条路径的原有实现各自为政——dataModel 三段全拦、validator 只拦 `__proto__`、schema.pattern 裸用原生 RegExp（`(a|aa)+$` 类歧义 pattern 在失败值上指数回溯）。证伪测试确认均可复现污染、注入或挂起；统一口径后规则只有一份定义，准入拒绝与运行降级各司其职，避免下游消费方再自行推断边界。

**代价**：准入口径收紧属破坏性收敛——含保留段键/组件 id 的历史消息（含经 `JSON.parse` 注入的自有 `__proto__`）与字面量非 http(s) 媒体 URL 从放行变为拒绝；原生 RegExp 可编译但超出有界引擎兼容子集（环视、反向引用、超大重复计数）的 pattern 在匹配时产生「无法求值」诊断而非原生语义。误报场景按 Profile 兼容范围声明处理，不做静默兼容。

## D12. 高层接入 API 与包边界

**选择**：保留 core/client/react/server 的目标分包，暂不新增统一重导出四包的总门面包。各包通过公开根入口及职责内的高层 API 简化接入：client 会话控制器聚合生成/action、订阅、取消与恢复；React 提供 Provider/Surface/hooks；server 运行工厂装配准入、调度、生成源与 handler。名称与精确类型按对应实现切片定型。

**server 高层 API（S3 已实施，2026-10-28 验收）**：server 公开 `createAgentRuntime(options): AgentRuntime` 作为传输无关运行入口——聚合 adapter 全部显式装配项并新增调度/访问/预算配置，暴露 `generate`/`action` 入队结果、运行句柄（事件流、终态、取消/dispose）与只读查询；Koa router 退为薄适配。不新增包、不新增总门面包。

**依据**：宿主按环境与框架选用能力。浏览器入口不重导出 Node server，框架无关入口不引入 React/后续 Vue，不依靠 tree shaking 消除跨环境解析与可选依赖问题。统一文档和兼容说明可以提供一致接入体验；减少重复接线比减少包名更有价值。

**代价与重评条件**：消费方需要安装其使用的包；SDK 须保证跨包类型兼容与组合示例完整。只有实际接入证明安装/组合仍有明显成本时，才评估薄便捷包，并验证环境隔离、依赖和产物加载。当前不为该可能性预建新包。

## D13. 骨架样式的透明度淡入、减少动效与零特指度

**选择**：`injectNexusStyle()` 注入的挂载淡入遵守三条约束（S5.5，2026-12-16）。其一，只动透明度，不动位置。其二，用户在系统里选择“减少动态效果”时不播放：`@media (prefers-reduced-motion: reduce)` 下对全部带动画的选择器写 `animation: none`。其三，选择器包在 `:where()` 里，特指度为 0，宿主给自己的组件写的任何 `animation` 规则都优先。样式仍由宿主显式注入，import 不带样式副作用（S4.2）。

**依据（A2UI 落地产物，2026-12-16 读源码）**：

- 高德与千问团队开源的 AGenUI（`AGenUI/AGenUI`，完整实现 A2UI v0.9）是各家里唯一带挂载淡入的。Android 渲染层在 `Surface.attachChildView` 里对每个新加入的子视图做纯透明度淡入（alpha 从 0 到目标值，500 ms），受 surface 级的动画开关控制（`setAnimationEnabled`，默认开；`createSurface` 消息扩展了可选的 `animated` 字段）。iOS 只有图片加载过渡受这个开关控制，鸿蒙没有挂载动画。样式是 Catalog 里的 55 项 CSS 子集，没有任何动画属性；主题走 Design Token，每个 token 带 light 与 dark 两套值。
- 官方 `a2ui-project/a2ui` 的 Lit、React、Angular 渲染器都没有挂载动画，只有组件内部的交互过渡。React v0.8 用显式的 `injectStyles()` 注入结构样式，调色板由宿主在 `:root` 上定义 CSS 变量。
- Google Maps 的 `@googlemaps/a2ui` 把主题做成可构造样式表导出，由宿主 `adoptedStyleSheets`。社区的 a2ui-vue、a2ui-react、easyops a2ui-sdk 同样没有挂载动画，样式都带自家前缀或走 CSS 变量。
- 以上各家全仓都没有处理 `prefers-reduced-motion` 或系统的减少动效设置。

三条约束的来源因此不同。纯透明度淡入对齐 AGenUI；位移动画也是前庭不适的主要诱因，Motion 的文档建议用透明度过渡替代它。`reduce` 下关闭沿用的是通用无障碍标准——Bootstrap 文档写明默认支持该媒体特性，WCAG 2.2 的 2.3.3 把“用 CSS `prefers-reduced-motion` 查询阻止动效”列为达标技术 C39，web.dev 给出的标准写法是在 `reduce` 下 `animation: none`——这一条超出了 A2UI 生态的现状。零特指度对应各家“样式不与宿主争层叠”的做法：它们靠自家类名前缀、自定义元素或 CSS 变量做到，本仓的骨架样式只有一条动画规则，用 `:where()` 的 0 特指度达到同一目的（MDN）。

**修复前的实际问题**（Chrome 158 加载构建产物实测）：`prefers-reduced-motion: reduce` 下淡入照常播放；写在 SDK 注入之前的宿主规则 `.spinner { animation: spin 1s linear infinite }` 被 `.nexus-surface *` 整条覆盖，spinner 实际跑的是 `nexusFadeIn`。同特指度时后声明者胜，骨架样式因此会顶掉宿主放在 surface 里的加载、进度类动画。

**代价**：`reduce` 下 SDK 只关闭自己的淡入，不替宿主关闭它自己的动画，那部分由宿主处理。不支持 `:where()` 的浏览器丢弃整条规则，表现为没有淡入、内容照常显示。淡入范围没有改，仍是新挂载的节点各播一次。没有像 AGenUI 那样提供 surface 级的动画开关：不注入即没有动效，宿主也可以用自己的 CSS 覆盖。

## D14. 请求语义与发送层的单一来源，HTTP 入口不绑定 Koa

**选择**：generate/action 的请求语义（读请求体、请求形状与拒绝文案、入队拒绝的状态码映射、断连监听）和 Session→SSE 发送（响应占用、序列化、背压闸门、慢消费与最终响应期限、断连取消）各只有一份实现。`createAgentRouter`（Koa）与 `createAgentHttpHandlers`（Node 原生 `IncomingMessage`/`ServerResponse`）是这份实现的两种连接面，差别只在怎么写 JSON 响应、怎么占用响应、交给宿主 access 钩子的上下文是什么。发送层同理：`sendAgentRun`（Koa）与 `sendAgentRunHttp`（原生）共用一个主体。公开类型直接用 `node:http` 的 `IncomingMessage`/`ServerResponse`，不为它们另造结构化接口——Node 是运行前提，`@types/node` 由宿主自备。

**依据**：

- S5.4 的仓外对测（2026-12-16）量到了不这样做的代价：原生 http 宿主手抄了一份请求体校验、拒绝状态码映射和 SSE 写出，抄漏了背压——同一个慢客户端在 Koa 路径上运行失败且不提交，在原生宿主上 3.2 MB 被无界缓冲并照常提交（[S5 验收报告](tasks/S5-ACCEPTANCE.md) §7）。主产物是服务端的一致性与资源治理层；治理只在一种宿主上生效，等于对另一半宿主没有这个产物。
- 一致性不能靠宿主自觉对齐。S5.4 的对测证明两条路径逐项相同，但那只约束夹具，真实宿主没有这组测试；两份实现并成一份，才没有抄错的可能。
- 用 Node 的真实类型，而不是结构化接口。发送层把流 `pipe` 进响应，需要的就是 Node 的可写响应；Express 的 `req`/`res`、Fastify 的 `request.raw`/`reply.raw` 都是这两个对象（2026-12-17 在仓外用 Express 5.3、Fastify 5.12 实跑确认）。结构化接口能让 `.d.ts` 不依赖 `@types/node`，代价是把“必须是 Node 响应”这个前提从类型里挪进文档。

**实施（S6.1，2026-12-17）**：`api/run-request.ts` 持有请求语义，Koa 路由的两个运行路由改为调用它；`api/send-messages.ts` 的发送主体抽成与传输无关的函数，两个入口只差响应占用。仓外夹具的原生 http 服务改用处理器，删掉了自己写的读体、校验与 SSE 循环。

**证据**：server 包 467 项通过，其中新增 18 项——原生发送入口的同步占用、慢消费、断连、占用失败；Koa 路由与处理器在同一组请求上的状态码与拒绝响应体逐字相同，SSE 帧形状相同；真实 socket 上同一个停读的客户端让两条路径的运行都以 `AGENT_STREAM_ERROR` 失败且不提交，持续读取的对照完整提交。证伪：把发送层的背压闸门关掉后，两条慢消费用例都翻掉。仓外安装夹具 41 项通过（`pnpm fixture:install` exit 0）。

**实施（S6.5，2026-12-17）**：查询类接口照同一做法收口。`api/query-handlers.ts` 持有 health、catalog-contract、published-catalogs、runs、surface-state、agent-onboarding 的判定（参数、准入、状态码、响应体），公开表在 `api/published.ts` 装配一次；Koa 路由改为此实现的薄适配，行为不变；`createAgentHttpHandlers` 直接多返回这六个处理器，装配参数与 `createAgentRouter` 同名同义。`published-catalogs` 里指向自身的 URL 在原生 http 上没有 Koa 的 `ctx.origin` 可用：缺省按请求的 socket 与 `Host` 头拼出，不信任 `X-Forwarded-*`；TLS 终止在反向代理之后的部署显式给 `publicOrigin`（字符串必须是不含路径的 http(s) origin，配置非法在装配时抛错；也可以给函数，由宿主决定何时信任转发头）。

**证据（S6.5，2026-12-17）**：server 包 503 项，新增 9 项查询对测；HTTP 对测共用的夹具抽成同目录的共享模块，S6.1 的 15 项对测在新夹具上原样通过。同一份装配分别接到 Koa 路由与处理器，六个接口的状态码、Content-Type 与响应体逐字相同：surface-state 的 400 → 403 → 404 → 409 → 200 每一档都有；`access.read` 未配置与拒绝都是 403，且先鉴权后查记录（参数合法也拿不到 404）；两个入口各拿到本传输的上下文；`surface-state` 给出的固定提交与同一次运行的 `done` 帧一致。仓外夹具 43 项（新增 2 项）：原生 http 服务接上查询接口后，Koa 与原生 http 在「done 没有送达时经 HTTP 查询确认提交事实」与「未配置 read 准入时都是 403」两个场景上结论相同；页面用例「传输丢失 done」的恢复改成经真实 HTTP 取回固定提交。证伪 9 项全部翻掉，还原后全绿：没有提交结果仍回 200、未配置 read 时放行、read 拒绝后仍放行、surface 不匹配不回 404、重复查询参数放行、origin 采信转发头、`publicOrigin` 不校验、contract URL 指错路径、Koa 的 catalog-contract 路由走样，依次翻掉 1、2、1、1、1、1、1、1、1 项。其中 `publicOrigin` 那一项的变异改了两次才成立：先把 `&& false` 接在条件末尾，被前面的 `||` 短路规则抵消，改坏后行为没变——前提不成立的运行不计入证据。根 test 1475 项、lint、typecheck、`pnpm release:check`、`pnpm fixture:install`（仓外夹具 43 项）全 exit 0。

**代价**：公开面多了四个函数（`createAgentHttpHandlers`、`sendAgentRunHttp`、`sseOptionsFromBudgets`、`readJsonBody`）。S6.5 起 `createAgentHttpHandlers` 同时覆盖运行接口与查询类接口，查询类路由不再只有 Koa 版。处理器自己读请求体，宿主在运行接口上不能再挂读体中间件——实测 Express 全局挂 `express.json()` 与 Fastify 的默认 JSON 解析器都会让 SDK 读到空流，请求按缺 `catalogId` 被拒绝；Fastify 需要先注册原样返回 payload 的 content-type parser。没有为别的框架预建适配器：新框架只要拿到 Node 的请求与响应对象就能接。

## D15. 数据模型寻址只有一种写法

**选择**：路径语法只在 core 的 dataModel 模块定义一次（`isValidDataPath`、`parseDataPath`），用的是官方校验器的 `RELAXED_PATH_PATTERN`；协议校验、数据模型的读、写、删和输入写回都调用它。规则与官方参考实现相同：空段丢弃，`/a/`、`//a///b//` 与 `/a`、`/a/b` 是同一路径；数组只按规范十进制下标寻址，`01`、`1.0`、`1e0`、`0x1` 这类别名读为不存在，写与删抛 `DataPathSyntaxError`；非法转义（`~` 后不是 `0` 或 `1`）在准入处拒绝；删除不存在的目标是无操作，界内删除仍以 `undefined` 保留数组长度。写入的越界规则（只允许界内或末尾追加）不变。

**依据**：

- 改动前实测（[S5 验收报告](tasks/S5-ACCEPTANCE.md) §5.1）：读路径与 Agent 的 `updateDataModel` 写入把 `/items/01`、`/items/1.0`、`/items/1e0`、`/items/0x1`、`/items/ 1` 都落到下标 1，`/items/` 落到下标 0，`/foo/` 写出空字符串键。规范十进制的检查只在输入写回的 `strict-path.ts` 里，读路径与 `applyDataModelUpdate` 不经过它：三处对同一条路径的理解不一致，同一个格子可以用多个字符串寻到。
- 规则直接取自官方 TypeScript 参考实现（a2ui `typescript/core/web_core/src/state/data-model.ts` 与 `validation/integrity-checker.ts`，提交 `c7bb83c`）：`parsePath` 丢弃空段，`get` 与 `parseArrayIndex` 只认 `isNumeric`（`^(0|[1-9]\d*)$`），`delete` 即 `set(path, undefined)` 且目标不存在时直接返回，校验器用同一个模式拒绝非法转义。不另造一套规则，官方 Agent 生成的路径在本仓按同一含义解析。
- 语法检查放在准入处，而不是只放在数据模型里。官方校验套件的两例要求校验阶段就拒绝 `~2`；只在写路径上拒绝的话，带非法转义的绑定会一直渲染成空，Agent 得不到任何错误。

**没有采用的做法**：

- 空段直接拒绝。官方折叠，且 `//a///b//` 在 JSON Pointer 里本来就表示 `/a/b`；拒绝会让官方 Agent 生成的合法路径被拒。
- 删除越界继续抛错。删除是幂等的，越界只说明目标不存在；保留抛错只会让 Agent 的合法删除失败。写入的越界规则是资源边界，保持不变。
- 沿用官方对整条消息遍历 `path` 键。官方校验器连 `updateDataModel.value` 里的数据对象也查，`{ path: "file~name" }` 这样的数据值会被误拒；Nexus 只查组件和 `updateDataModel.path`，数据值不是绑定。
- 报错文本改成官方的英文。全仓的拒绝文案是中文，单独给路径错误换语言不一致；官方套件对这几例的判定因此是「结论同、报错文本不同」。

**实施（S6.2，2026-12-17）**：`dataModel/index.ts` 持有语法与切段，`getByPath`、`setValueAtPath`、`removeAtPath` 改用它；`strict-path.ts` 的 `normalizeJsonPointer` 返回去掉空段的规范形；协议校验新增 `updateDataModel.path` 与组件内 `path` 的语法检查；server 的输入准入删掉自己的一份切段函数，改用 core 的 `parseDataPath`。

**证据**：core 包 404 项通过，其中新增 26 项——实测表的每一行都有效果相反的合法对照（`/items/1` 读到值而 `/items/01` 读为不存在，`~0`、`~1` 写入成功而 `~2` 抛错，越界下标写入被拒而删除不改动）。runtime 层：别名下标的 `updateDataModel` 被拒且模型不变，别名下标的绑定渲染为空，带斜杠写入后不带斜杠的绑定读到值。server 包 469 项，新增白名单按规范形命中、同一目标的两种写法判为同批冲突。官方套件复判：路径组的 5 例从「应拒不拒 4、应过拒 1」变为「等价 1、结论同 3、应拒不拒 1」，剩下的一例是保留段读为不存在（有意保持）。证伪：依次去掉规范下标检查、写路径语法检查、两处准入检查，分别有 14、3、2、3 项翻掉；去掉空段折叠（所有路径的首段都变成空串）后有 81 项翻掉。根 test 1322 项、lint、typecheck、`pnpm release:check`、`pnpm fixture:install` 全 exit 0。

**代价**：以前碰巧能跑的别名路径现在读为空、写入被拒。删除越界下标不再报错，Agent 删错下标时不会得到反馈。公开面多了三个导出（`isValidDataPath`、`parseDataPath`、`DataPathSyntaxError`）。值仍按引用保存（官方在写入时深拷贝）：全仓约定不就地改模型，这一点不改。

## D16. 组件结构校验分两档，收尾只查这一轮变更的组件

**选择**：结构校验只有一份实现（core `catalog/topology.ts`），规则与检查顺序同官方 `validateTopology`。每条 `updateComponents` 上做进行中检查：子组件与 root 可以晚于引用它们的组件到达，引用成环、自引用与嵌套深度（默认 50）当场拒绝；宿主可以用官方 `ValidationConfig` 的同名字段换成严格口径（`validationConfig: {}`）。运行收尾用 `checkSurfaceTopology`（server 的 guard 与 verifier 调同一个函数）按整棵树查 root、引用、环与深度，可达性只查这一轮新增或替换的组件。主题按 Catalog 声明的 `theme` schema 做字面值校验；Catalog 可以把结构键声明为必填。

**依据**：

- 官方把同一套规则用在两处，口径不同。判卷器与渲染端的 `MessageProcessor` 默认严格：每个 `updateComponents` 之后，候选必须是一棵完整的树。官方 Agent 的 renderer-state 在流式进行中放开引用、root 与可达性，环与深度照查（a2ui `typescript/agents/a2ui_agent/src/utils/renderer-state.ts` 的 `IN_PROGRESS_VALIDATION`，原文：「Messages are applied one at a time, and a component may name a child that a later message adds, so references, the root and reachability are left to `RendererState.checkTopology`」）。Nexus 的服务端 guard 处在官方 Agent 的位置，默认采用进行中的口径；严格口径保留为配置，供宿主和判卷使用。
- 收尾的可达性只查「这一轮新增或替换的组件」，也是官方 Agent 的规则，原文：「A component that an update left unreachable, by rewriting its parent's children, is accepted: the protocol has no message that removes one component, so replacing part of a canvas always leaves such components behind.」按整棵树严查会把这种残留判成错：本仓三个 server 用例（action 把 root 换成别的内容，旧子组件掉出树）就是这样失败的。
- 环不会因为后续消息变合法，所以在进行中就拒绝。深度默认取官方的 50。
- 规则放在 core 一处。runtime 的恢复路径原有一份引用检查（只有悬空与环），server 的 guard 与 verifier 只查有没有 root；现在都调同一个函数。

**没有采用的做法**：

- 默认严格。会让「root 先到、子组件后到」的渐进流在第一条消息上被拒，这是本仓一直支持的渲染方式，也是官方 Agent 的用法。
- 每个组件必须有唯一父节点。那是 v1.0 的组合约束，v0.9 允许共享子树，本仓的树构建也依赖它。
- 沿用 server 里按场景写的业务策略文案。同一类结构问题现在由通用规则先报，业务策略只报它独有的约束。
- 主题 schema 支持 `format` 等更多关键字。schema 子集是明确受限的，`format` 不在其中；判卷适配时丢弃了它，对这类字段比官方宽。

**实施（S6.3，2026-12-17）**：新增 `catalog/topology.ts`；runtime 的准入加上每条消息的结构检查，新增 `RuntimeOptions.validationConfig` 与 `checkSurfaceTopology`，`restoreSurfaceView` 改用同一份检查；server 的 guard 逐条查进行中口径、收尾查完整口径，verifier 同步；`CatalogDefinition` 新增可选的 `theme`，`validateThemeDiagnostics` 由 runtime 与 server guard 共用；结构键的必填由 Catalog 诊断报出。

**证据**：core 包 445 项通过，其中新增 41 项——每种结构问题都配了只差一处的合法对照，runtime 层验证被拒的消息不落到状态里、收尾只报这一轮新增的孤儿。server 包 473 项，新增 4 项：进行中放行晚到的子组件、拒绝成环；收尾拒绝悬空引用与孤儿；action 流里被改写父节点而掉出树的旧组件放行。官方套件复判（给 Nexus 配严格口径，同官方判卷器的默认）：结构类 20 例从全部「应拒不拒」变为「等价 4、结论同 16」，主题 3 例与必填字段 1 例变为「结论同」；v0.9 的 395 例里「应拒不拒」从 26 降到 1，可判 114 例里等价 50 例。证伪：依次去掉环、自引用、深度、悬空引用、缺 root、变更可达性、runtime 接入、主题校验、结构键必填，分别有 5、4、6、6、6、5、6、3、3 项翻掉；server 去掉收尾检查有 2 项翻掉，去掉进行中检查有 1 项翻掉。写测试时抓到并修掉一个缺陷：`validateTurnTopology` 把入参遍历两遍，传迭代器时第二遍已空，孤儿漏检；现在只物化一次，并有回归用例。playground-server 的两个夹具改成在生成时留好结果组件的位置，三处期望的报错文案改为通用结构检查的文案。根 test 1367 项、lint、typecheck、`pnpm release:check`、`pnpm fixture:install` 全 exit 0。

**代价**：公开面多了 `validateComponentTopology`、`validateTurnTopology`、`childReferences`、`IN_PROGRESS_TOPOLOGY`、`STRICT_TOPOLOGY`、`MAX_COMPONENT_DEPTH`、`validateThemeDiagnostics`，以及 `RuntimeOptions.validationConfig` 与 `checkSurfaceTopology`。server 的运行比以前严：收尾时有悬空引用，或这一轮新增的组件没有接进树，运行失败、不提交——以前只查有没有 root。报错文本是中文，与官方不同，判卷里体现为「结论同」。

## D17. 对外错误消息只有一份映射，挂在 Session 的 error 事件上

**选择**：内核错误记录 `A2UIError` 带载荷内的 `path` 与官方分类 `category`；`toA2UIErrorMessage` 是把它转成官方 `error` 消息的唯一一处。server 的 guard 拒绝、运行终态与 Session `error` 事件共用这一次映射的结果（`a2uiError`），Koa 路由与原生 http 处理器写出同一形状。

**依据**：

- 官方 v0.9 规定渲染端把校验失败回给 Agent：`{ version, error: { code, surfaceId, path, message } }`。类到错误码的对应在 a2ui `typescript/core/web_core/src/processing/message-error-mapper.ts` 的 `resolveErrorCode`：`A2uiRecursionError` → `RECURSION_LIMIT_EXCEEDED`，`A2uiIntegrityError`/`A2uiStateError` → `INTEGRITY_ERROR`，`A2uiCatalogError` → `CATALOG_NOT_FOUND`，其余校验错误 → `VALIDATION_FAILED`；`path` 取不到时 `VALIDATION_FAILED` 补 `/`（官方 schema 里它是必填项）。Nexus 的边界码（`PROTOCOL_INVALID` 等）是本地分类，不是这套码；照官方的映射在一处转换，而不是给每个拒绝点各写一遍。
- Nexus 的服务端 guard 处在官方「渲染端校验」的位置——Agent 输出在这里被拒，所以回给 Agent 的消息由 guard 的拒绝产生，随运行终态交付。Agent 通道是什么由宿主决定，SDK 只保证宿主拿到的是可以直接转发的官方消息。
- 位置用载荷内的 JSON Pointer（`/components/0/text`、`/theme/primaryColor`），与官方 `error.path` 同口径。校验器此前只返回「位置写在句首」的文本（`createSurface.surfaceId 必须是非空字符串`），没法结构化定位，解析句子又不可靠；现在让校验器在不改报错文本的前提下返回位置。Catalog 诊断的逻辑路径统一成 `<组件类型>.<字段路径>` 一种写法——此前「未注册 action」写成 `components.<组件 id>.action.event.name`，转成位置时会把组件 id 当成字段（`/components/1/b/action/event/name`），这个缺陷由 server 的单测抓到。
- 既有的边界码、`diagnostics`、`message` 一个不动。`a2uiError` 是新增的可选字段，不读它的消费方不受影响。

**没有采用的做法**：

- 把 Session 的错误码枚举换成官方码。`RUN_FAILED` 等是运行终态的分类，与「Agent 输出哪里不合法」是两个维度；换掉会破坏既有的失败分级（SPEC §7）。
- 在 server 上新增一个接收 `error` 消息的 HTTP 入口。官方 v0.9 没有规定它的传输，Agent 通道属于宿主。
- 把报错文本改成官方的英文文案。文本是给人看的本地化信息，Agent 靠 `code` 与 `path` 自纠；判卷里这类差异记为「结论同、文本不同」。
- 给浏览器端的参考 client Session 增加 `a2uiError` 出口。面向 Agent 的消息不由浏览器转发，参考消费端只消费 `message` 与 `commitState`。

**实施（S6.4，2026-12-17）**：core 新增 `protocol/errors.ts`（`toA2UIErrorMessage`、`diagnosticPathToPointer`）；协议与 Profile 校验器返回结构化位置；runtime 的生命周期、Catalog 未注册、主题、组件属性、组件结构五类拒绝带分类与位置；`catalog/topology` 新增 `topologyIssueCategory` 与 `topologyIssuePointer`。server 的 guard 拒绝带位置与分类，`AgentCandidateError`、`RunTaskError` 与运行记录的失败结果带 `a2uiError`；core 的 Session 解析器读回并核对该字段。

**证据**：core 包 523 项通过（mocha 509 项加 node:test 14 项），新增 78 项——映射的每条规则配一条只差一处的对照，校验器的每类拒绝钉住位置与不变的报错文本，每类 Catalog 诊断的逻辑路径钉住写法。server 包 494 项，新增 21 项：每类 guard 拒绝的官方消息，以及 Koa 路由与原生 http 处理器在同一组请求上的 `error` 事件逐字相同（属性不合法是 `VALIDATION_FAILED` + `/components/1/text`，自引用是 `RECURSION_LIMIT_EXCEEDED` + `/components/0/children/0`；非校验类的失败不带该字段），从运行句柄读到的权威失败结果与 wire 上的是同一个对象。官方套件复判：`error_responses` 的 v0.9 用例（主题字段类型不对 → `VALIDATION_FAILED`、`surfaceId`、`/theme/primaryColor`、整条 `rendererError`）由「结论同但字段不同」变为等价，另有一条主题用例变为等价；可判 114 例里等价 52 例。带官方分类的被拒 v0.9 用例 47 例里，46 例的错误码落在官方分类家族内，唯一的例外是 FunctionCall 嵌套深度（Nexus 声明不支持 FunctionCall，拒绝原因不同）。证伪 9 项全部翻掉，还原后全绿、文件逐字节一致：recursion 分类、生命周期推断、诊断路径去前缀、解析器的必填 `path`、事件上的 `a2uiError`、运行 surfaceId 兜底、Catalog 分类、协议校验的位置、运行记录里的 `a2uiError`，依次有 5+5+1、2+2+1、14+14+1、1、2、1、1、26、1 项翻掉（前三项是 core 两个测试文件加 server 单测，其余是 server 的对测或单测、core 的解析器测试）。其中三项的证伪前提经历过更正，不计入证据的运行已弃用：M5 最初把单测也列成必须翻（单测守的是拒绝对象，不是 wire），M6 最初是等价变异（兜底值在另一处仍生效，改坏后行为不变），M2 暴露出 server 单测没有覆盖「只按边界码推断」的路径，补了一条用例后才成立。写测试时抓到并修掉一个缺陷：Catalog 诊断的逻辑路径有两种写法，`components.<组件 id>.action.event.name` 转成位置时把组件 id 当成了字段。playground-server 的两处整体相等断言加上了位置字段。根 test 1466 项（core 523、client 109、server 494、react 85、playground-server 91、standalone-host-demo 57、playground 34、发行脚本 73）、lint、typecheck、`pnpm release:check`、`pnpm fixture:install`（仓外夹具 41 项，含关闭 `skipLibCheck` 的严格类型检查）全 exit 0。

**代价**：公开面多了 `toA2UIErrorMessage`、`diagnosticPathToPointer`、`topologyIssueCategory`、`topologyIssuePointer` 与类型 `A2UIErrorCategory`、`A2UIErrorDetail`、`A2UIErrorMessage`。Session 的 `error` 事件多一个可选字段。guard 的拒绝对象多了 `path`/`category`，对它做整体相等断言的调用方要跟着改（本仓三处）。

## D18. 标准组件的颜色走 CSS 变量，品牌归宿主

**选择**：标准组件的颜色与卡片阴影全部读 CSS 变量，变量名与默认值只在 React 包的主题模块定义一处；宿主在任意祖先元素上给变量赋值即换肤，SDK 不注入样式规则去和宿主争层叠。品牌归宿主：Agent 在 `createSurface.theme` 里带的 `primaryColor` 默认不生效，宿主用 `allowAgentTheme` 显式授权后，渲染层才把它换算成主色、主色上的文字色（按 WCAG 对比度取白或深色）与浅底，写在那个 surface 的根节点上。Agent 的个性化落在布局与语义变体（按钮的主次与无边框、标题档位、图片形态），不落在配色。`renderMap` 是对标准组件的局部覆盖。

**依据**：

- 官方协议的方向是把布局与品牌分开：v0.8 的 surface 有 `styles`，v0.9 换成只含 `primaryColor` 等三个字段的 `theme`，v1.0 把 `theme` 也删了（`specification/v1_0/docs/evolution_guide.md`：「to separate layout from branding」）。本仓锁定 v0.9，`theme` 仍然校验并保存；按这个方向把它做成宿主可以授权、也可以不授权的东西，而不是默认让 Agent 决定品牌。
- 官方 Web 渲染器的组件读带默认值的 CSS 变量（`var(--a2ui-color-primary, #17e)`），Flutter 渲染器以宿主主题为底，高德 AGenUI 由宿主注册主题与设计令牌，a2ui-vue 由应用主题与 surface 主题两层叠加。四处都不是把颜色写死在组件里。
- AGenUI 让模型按令牌给每个组件写样式，但「颜色、间距、圆角只能取令牌」只写在给模型的提示词里，靠设计审查与校验脚本约束。本仓的标准组件由 Catalog 固定属性，不给 Agent 写样式：开放样式等于开放任意背景图地址与任意尺寸，审美也会随模型发挥漂移。
- 实测（Chrome，2026-12-17）：暗色宿主里卡片的文字颜色跟随宿主变浅，落在写死的白底上看不清；说明文字 `#888` 在白底上的对比度只有 3.54（WCAG AA 要求 4.5）。颜色读令牌后，卡片的底色与文字颜色来自同一套取值，说明文字改为 `#666`（对比度 5.74）。
- `renderMap` 此前必须写全 17 个组件，漏掉的显示为「未知组件」；宿主只想换一个按钮时，等于被迫抄一遍其余组件。

**没有采用的做法**：

- 让 Agent 的主色默认生效（官方 v0.9 的 Lit、Angular 渲染器与 a2ui-vue 都这样做）。那意味着 Agent 给了主色就盖过宿主在 CSS 里设的变量，与「品牌归宿主」相反；要这个行为的宿主显式打开 `allowAgentTheme`。
- 给组件加一批语义预设（卡片的浅底分组块、深色焦点块、文字的品牌色强调）让 Agent 选。这些预设偏向品牌，用户选定按官方的分法后不做。
- 把样式从行内搬到样式表，补悬停、聚焦、禁用状态与亮暗成套的令牌。这件事有必要，但它是「Vue 与 React 共用一份渲染公共包」的一部分，随 S7 的拆包一起做，不在 alpha 之前铺开。

**实施（S6.6，2026-12-17）**：React 包新增 `theme/`（变量表、带默认值的引用、`themeVariables` 的换算与门控）；凡是有颜色的标准组件都改读变量；`A2UIProvider` 与 `A2UIPreview` 新增 `allowAgentTheme`；`A2UISurface` 只在授权时订阅 surface 状态并写根节点；`ReactRenderer` 的查表改为「自有函数优先、标准组件回落、其余占位」；标题走字号阶梯。

**证据**：React 包 132 项通过。根节点上的主题变量 13 项：默认不写变量也不订阅 surface 状态，授权后生效、收回即撤下，两个 surface 各用各的主题，经协议创建与恢复视图结果相同，不合法的 `primaryColor` 不进入样式（前提是它确实到了渲染层），VNode 根不变而主题变了时变量照样换，预览与已提交 surface 互不串色。无头 Chrome 加载浏览器验收页，读计算后的颜色 64 项逐项一致：没有主题、授权后的两种主色（含偏浅主色换深色文字）、宿主在 CSS 里设变量、宿主变量加未授权的 Agent 主题（宿主说了算，根节点 0 个主题变量）、宿主变量加授权后的 Agent 主题、未授权的 Agent 主题、不合法的 `primaryColor`、暗色宿主里宿主文字是浅色而卡内正文仍是 `rgb(68, 68, 68)`。证伪 6 项全部翻掉，还原后文件逐字节一致：授权门控、预览的默认开关、Provider 把开关传进上下文、渲染器的标准组件回落、卡片的文字颜色、标题阶梯。根 test 1522 项、lint、typecheck、`release:check`、`fixture:install`（43 项）全 0。

**代价**：Agent 不能决定配色；主色处在中间亮度时（如 `#8b5cf6`）主色上的文字对比度只有 4.2 左右，到不了 4.5；组件没有悬停、聚焦等交互状态，令牌没有亮暗成套的两套值（行内样式写不了伪类），随 S7 补上；`renderMap` 的语义变了，靠「没写就显示未知组件」的宿主要改成显式提供占位。
