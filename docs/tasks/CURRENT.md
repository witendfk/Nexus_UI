# CURRENT — 唯一任务与进度源

更新：2026-12-18。需求、契约、结构、决策分别见 [PRD](../PRD.md)、[SPEC](../SPEC.md)、[ARCHITECTURE](../ARCHITECTURE.md)、[DESIGN](../DESIGN.md)。本文件保留当前状态、阶段摘要与未解决事项；完成的拆分和整改过程从 Git 历史追溯，最终证据在阶段报告维护。

## 当前结论

**产品方向：宿主约束的 Agent UI Runtime SDK。** SDK 提供协议、Catalog、绑定、渲染、运行与交互基建；业务 prompt、Agent/模型编排、业务权限与副作用由宿主负责。只评审 SDK 及公开接入契约；业务宿主与 Agent 尚未选定，不阻塞确定性夹具验收。

**落地产物定位（2026-12-16 用户确认）：主产物是服务端的一致性与资源治理层。** 即提交基准、防重放、提交事实三态、运行治理（排队、预算、背压、取消）与恢复；`@nexus-ui/client` 的 Session 与 `@nexus-ui/react` 是把这层契约端到端跑通的参考消费端。界面渲染、主题与动效不与官方实现及高德 AGenUI 竞争。主线转为先与官方协议对齐，依据与数字见 [S5 验收报告](S5-ACCEPTANCE.md) §5。

**当前节点：S5 已完成阶段验收（2026-12-16），S6 发布前收口的改动已提交（2026-12-18），尚未发布。** 四包定为原生 ESM 产物，在仓库之外经本地 tarball 安装并通过 PRD §5.1 用例，全新克隆的完整门禁与远端 CI 通过。alpha 就绪，范围以声明为限；首发支持子集与限制见 [README](../../README.md)，证据见 [S5 验收报告](S5-ACCEPTANCE.md)。四个包定版 `0.1.0-alpha.0`（`publishConfig` 的 dist-tag 为 `alpha`）：core API 1、React API 2、Catalog Contract 2、Session 1。按 DESIGN D12 保持职责分包，通过层内高层 API 简化接入，不新增总门面包。

## 阶段与依赖

| 阶段 | 状态 | 交付与证据 |
| --- | --- | --- |
| S0 文档与评审规范 | 已完成 | 产品方向、契约/结构/决策基线与 SDK review 范围 |
| S1 安全基线与业务中立 | 已验收 | 2026-10-16 复核、随 `b44b639` 推送；保留段/原型/媒体 URL/pattern、预算拒绝、显式装配与参考服务迁出；原始记录见该提交 |
| S2 Catalog v2 与交互扩展 | 已验收 | 2026-10-21，随 `eb5f8cd` 推送；声明式输入/action、共享准入、固定运行结果与消费迁移；见 [S2-ACCEPTANCE](S2-ACCEPTANCE.md) |
| S3 通用 server runtime | 已验收 | 2026-10-28，随 `021f27f` 推送；唯一调度、Session/提交三态、访问准入、预算/背压与 Koa/RPC 薄适配；见 [S3-ACCEPTANCE](S3-ACCEPTANCE.md) |
| S4 client 与可嵌入 React | 已验收 | 2026-10-30；core 直调用边界、候选/提交/草稿、恢复、Provider/Surface、消费迁移与真实浏览器；见 [S4-ACCEPTANCE](S4-ACCEPTANCE.md) |
| S5 独立契约验收与发行 | 已验收 | 2026-12-16；证据基线 `6ffb7f3`，报告、变更日志与发行元数据随后提交；见 [S5-ACCEPTANCE](S5-ACCEPTANCE.md) |
| S6 发布前收口 | 进行中 | 2026-12-17 起；S6.1–S6.7 已实施、验证并提交（2026-12-18），只差发布（见下） |
| S7 渲染层拆包 | 待做 | Vue 与 React 都必须支持（2026-12-17 用户确认）：新增框架无关的 `@nexus-ui/render` 与 `@nexus-ui/vue`，见下 |

S1–S4 的测试总数与门禁为历史证据，以各阶段报告为准；不能替代当前产物验证。各切片同步消费方和迁移说明，不长期维护两套通用解释器。

## S4 — 已验收摘要

| 单元 | 最终交付 | 当前证据 |
| --- | --- | --- |
| S4.0 | core 直调用数组寻址、模型字节/组件数量预算，原子拒绝 | core model-bounds 与 server storage-budgets 正反例 |
| S4.1 | 框架无关 client；稳定 runtime/订阅、独立候选、固定提交、草稿代次、恢复、可替换 fetch/SSE | 2026-10-30 完整矩阵签收：公开产物 30 项 / 17 cell，client 共 108 项 |
| S4.2 | Provider/Surface、只读 Preview、动作出口门控、外部/自建所有权、显式样式 | 2026-10-30 联合矩阵 14 项 / 12 cell，DOM 身份 3 项，React 共 78 项 |
| S4.3 | 两处浏览器只经 client 公开入口；删除重复 SSE/基准/草稿状态机 | 2026-10-29 实施；本轮真实 HTTP 基本表单与自定义 scorecard 回流通过 |
| S4.4 | 浏览器/工程门禁、SDK review、报告和交接；完成细项收口 | [最终阶段报告](S4-ACCEPTANCE.md)；本轮可访问性缺陷已修复并经实际 AX 与临时产物证伪 |

## S5 — 已验收摘要

| 单元 | 交付 | 证据 |
| --- | --- | --- |
| S5.0 产物早期检查 | 四包打包后的产物检查器，每条规则带合法对照与篡改反例 | 随根 test（发行脚本 73 项） |
| S5.1 原生 ESM 路径 | 四包 `src` 325 处相对导入补 `.js`（71 个文件），`tsconfig.build.json` 改 NodeNext，删除构建后修补脚本 | 提交点复核：该提交点单独导出后门禁 exit 0 |
| S5.2 产物定型 | Node 24、不发布 source map、core 零运行时依赖、server 的 `koa` 改为可选 peer、`sideEffects: false`、public-api 测试核对构建产物 | `pnpm release:check` exit 0 |
| S5.3 仓外安装 | 仓外 React + Node 项目只经四个本地 tarball 与公开根入口安装；两种类型检查、Vite 构建、运行时模块来源核对 | `pnpm fixture:install` exit 0 |
| S5.4 PRD §5.1 用例 | 仓外项目里 39 项用例：双 surface、自有 Catalog 全链路、九类证伪、失败语义、业务中立、Koa 与非 Koa 路径对测 | 同上 |
| S5.5 浏览器 | SDK 夹具 9 行 36 项在开发服务器与生产构建上逐项一致；仓外项目与独立宿主 Demo 走查；390×844 视口；骨架样式修复（DESIGN D13） | [S5 验收报告](S5-ACCEPTANCE.md) §4 |
| S5.6 门禁与 CI | 全新克隆 install、build、typecheck、lint、test（1272 项）、format、产物检查全 exit 0；根 test 连续 3 次通过；CI 增加 `format:check` 与 `release:check` | 远端 `verify` success |
| S5.7 报告与发行结论 | 阶段报告、`CHANGELOG.md`、仓库与四包的许可元数据及检查规则、README 的支持子集与限制 | alpha 就绪，范围以声明为限 |

对官方 `conformance/core` 的 25 个套件共 776 例，适用于 v0.9 的 395 例里可判 114 例，core 与官方等价的是 52 例（2026-12-17，S6.4 后复判，判卷时按官方判卷器的默认给 Nexus 配严格口径）。验收当天只判了校验与消息处理两个套件，等价 19/78。差距归组、判卷方法与数据模型寻址的实测记录见 [S5 验收报告](S5-ACCEPTANCE.md) §5。

## S6 — 进行中

| 单元 | 交付 | 证据 |
| --- | --- | --- |
| S6.1 非 Koa HTTP 入口 | generate/action 的请求语义（读体、形状校验、入队拒绝映射）与 Session→SSE 发送各收敛为一份实现；新增 `createAgentHttpHandlers`、`sendAgentRunHttp`，公开 `readJsonBody`、`sseOptionsFromBudgets`；Koa 路由改用同一份；仓外夹具的原生 http 服务改用处理器（DESIGN D14） | server 467 项（新增 18 项：原生发送入口 8、Koa 路由与处理器对测 10，真实 socket 上同一慢客户端在两条路径上同为 `AGENT_STREAM_ERROR` 且不提交）；证伪：关掉背压闸门后两条慢消费用例翻掉；`pnpm fixture:install` exit 0，夹具用例 41 项（新增 2 条慢消费对测）；Express 5.3 与 Fastify 5.12 仓外实跑（server README） |
| S6.2 数据模型寻址对齐 | 路径语法只有一处定义（DESIGN D15）：非法转义在准入处拒绝、空段折叠、数组下标只认规范十进制，读、写、删一致；删除不存在的目标不做任何事；白名单按去掉空段的规范形比较 | 已实施并验证（2026-12-17）。core 404 项（新增 26 项，实测表每行都有合法对照）；server 469 项（新增 2 项）；官方套件复判：路径组 5 例从「应拒不拒 4、应过拒 1」变为「等价 1、结论同 3、应拒不拒 1」，可判 114 例里等价 46 例；证伪：去掉任一处保护都有用例翻掉；根 test 1322 项、lint、typecheck、`release:check`、`fixture:install` 全 0 |
| S6.3 组件结构与主题校验 | 结构校验只有一份实现（DESIGN D16），规则同官方：每条消息拒绝引用成环、自引用与嵌套超过 50 层（流式进行中子组件与 root 可以晚到；`validationConfig` 可换成严格口径），运行收尾要求 root、引用完整并且这一轮新增的组件可达；主题按 Catalog 的 `theme` schema 校验；Catalog 可把结构键声明为必填 | 已实施并验证（2026-12-17）。core 445 项（新增 41 项）；server 473 项（新增 4 项）；playground-server 两个夹具留好结果组件的位置；官方套件复判（配严格口径）：结构 20 例变为等价 4、结论同 16，主题 3 例与必填字段 1 例变为结论同，「应拒不拒」从 26 降到 1，可判 114 例里等价 50 例；证伪：逐项去掉检查都有用例翻掉，另抓到并修掉迭代器二次遍历导致孤儿漏检的缺陷；根 test 1367 项、lint、typecheck、`release:check`、`fixture:install` 全 0 |
| S6.4 对外错误消息 | 校验失败时产出官方 `error` 消息 `{ version, error: { code, surfaceId, path, message } }`，映射只有一份（DESIGN D17）：core 的错误记录带载荷内的位置与官方分类，`toA2UIErrorMessage` 按官方的规则给出 `VALIDATION_FAILED`、`INTEGRITY_ERROR`、`RECURSION_LIMIT_EXCEEDED`、`CATALOG_NOT_FOUND`；server guard 的拒绝经它得到 `a2uiError`，挂在 Session `error` 事件与运行记录的失败结果上，宿主原样转回给 Agent | 已实施并验证（2026-12-17）。core 523 项（新增 78 项）；server 494 项（新增 21 项：每类拒绝的官方消息，Koa 路由与原生 http 处理器的 `error` 事件逐字相同，运行记录与 wire 一致）；官方套件复判：`error_responses` 的 v0.9 用例变为等价，主题组另一例变为等价，可判 114 例里等价 52 例；证伪 9 项逐项翻掉，另抓到并修掉 Catalog 诊断路径有两种写法导致位置算错的缺陷；根 test 1466 项、lint、typecheck、`release:check`、`fixture:install`（41 项）全 0 |
| S6.5 查询类路由 | 查询类接口（health、catalog-contract、published-catalogs、runs、surface-state、agent-onboarding）的判定只有一份（`api/query-handlers.ts`，公开表在 `api/published.ts` 装配一次）；Koa 路由改为此实现的薄适配，`createAgentHttpHandlers` 一并给出六个处理器，装配参数与 `createAgentRouter` 同名同义；`publicOrigin` 指定 published-catalogs 里指向自身的 URL 的 origin（DESIGN D14） | 已实施并验证（2026-12-17）。server 503 项（新增 9 项：六个接口在 Koa 路由与处理器上的状态码、Content-Type、响应体逐字相同，surface-state 的 400 → 403 → 404 → 409 → 200 每一档，access 钩子各拿到本传输的上下文，origin 的来源与不信任转发头）；证伪 9 项逐项翻掉；`pnpm fixture:install` exit 0，仓外夹具 43 项（新增 2 项：done 没有送达时经 HTTP 确认提交事实、未配置 read 准入时都是 403），页面用例「传输丢失 done」的恢复改成经真实 HTTP 取回固定提交；根 test 1475 项、lint、typecheck、`release:check` 全 0 |
| S6.6 主题透传 | 标准组件的颜色与卡片阴影读 CSS 变量，宿主在祖先元素上赋值即换肤（DESIGN D18）；品牌归宿主——Agent 的 `createSurface.theme.primaryColor` 默认不生效，`allowAgentTheme` 授权后才写到该 surface 的根节点；`renderMap` 改为局部覆盖；标题走字号阶梯，卡片文字颜色取令牌 | 已实施并验证（2026-12-17）。React 包 132 项（新增 8 项：默认不生效与授权开关、局部覆盖、标题阶梯、卡片文字颜色）；无头 Chrome 加载浏览器验收页，计算后的颜色 64 项逐项一致（含暗色宿主里卡内文字仍可读）；根 test 1522 项、lint、typecheck、`release:check`、`fixture:install`（43 项）全 0；证伪 6 项逐项翻掉 |
| S6.7 alpha 发布 | 四包去掉 `private`，定版 `0.1.0-alpha.0`，`publishConfig` 为 `access: public` 与 `tag: alpha`；core 与 server 的 `VERSION`、React 的 `REACT_RENDERER_VERSION` 跟着改并由测试与 `package.json` 钉死，health 响应改读常量（此前单独写死一个版本串）；发布动作由仓库所有者本人执行 | 已提交（定版提交 `4a3b821`，2026-12-18），待仓库所有者发布。根 test 1522 项、lint、typecheck、`release:check`（四包均为 `0.1.0-alpha.0`，各 0 项问题）、`fixture:install`（43 项，四个 tarball 都是 `0.1.0-alpha.0`）全 0；证伪 5 项逐项翻掉（版本常量与 `package.json` 脱节、health 响应不读常量、预发布的 core 被判不兼容）。发布演练（`pnpm -r publish --dry-run`）抓到一个问题：pnpm 9 不读 `publishConfig.tag`，不带参数会把 alpha 发成 `latest`；根脚本 `publish:alpha` 显式带 `--tag alpha`，演练确认四个包都是 `with tag alpha` |

S6.2–S6.7 做不做、先做哪个由实施方按最佳实践确定（2026-12-17），仓库所有者对每一条保留否决权。Vue 与渲染公共包是 alpha 之后的 S7，不属于首发 alpha。不进首发：FunctionCall、ChildList 模板、`sendDataModel`、v0.9.1 版本串、会话「忘记 surface」、性能优化。

## S7 — 待做

Vue 与 React 都必须支持（2026-12-17 用户确认），按「两个框架共用一份、各自只写绑定」拆。

| 单元 | 交付 | 证据 |
| --- | --- | --- |
| S7.1 渲染公共包 | 新增 `@nexus-ui/render`（依赖 core，不依赖任何框架）：令牌表、组件样式表与注入、17 个组件的无界面行为函数、类名常量、矢量图标、渲染树遍历。样式从行内搬到样式表，同时补悬停、聚焦、禁用状态与亮暗成套的令牌 | 待做 |
| S7.2 React 改为消费公共包 | React 包只留 Provider/Surface/Preview、hooks 与组件模板；现有测试当回归 | 待做 |
| S7.3 Vue 包 | 新增 `@nexus-ui/vue`：Provider/Surface/Preview 与组件模板；与 React 包做行为对测（同一份 Agent 输出得到相同的可访问性语义与相同的写回、action 序列） | 待做 |
| S7.4 发行收尾 | 发行脚本的包名单、仓外安装夹具加 Vue 项目、产物检查规则、文档与仓库地图、DESIGN 新决策 | 待做 |

依赖方向单向：`react`、`vue` → `render` → `core`；`server` 不依赖 `render`；`vue`、`react` 是各自包的 peer 依赖，类型由本包负责。依据：DESIGN D12（框架无关入口不引入 React 或 Vue，不为便捷预建总门面包，`render` 是职责包）；官方以 `@a2ui/web_core` 做公共层，Lit、Angular、React 三个渲染器各 6000–9000 行且样式各写各的，本仓只有 17 个组件，共用一份更省。

## 未解决事项与待定

**待仓库所有者决定：**

- 许可类型。仓库与四包已按 Apache-2.0 落地（与官方 a2ui、高德 AGenUI 一致），待确认；改用其它许可只需替换 `LICENSE` 与五个 manifest 的 `license` 字段，`pnpm release:check` 会核对包内许可全文与仓库根一致。
- 是否公开 alpha 与执行 publish，即 S6.7 的最后一步；其余准备工作已完成。

**S5.4 对测发现的处置：** 不依赖 Koa 的 SSE 发送器（慢消费保护与背压）与请求体读取已在 S6.1 落地；查询类路由的不依赖 Koa 的处理器已在 S6.5 落地，仓外夹具的原生 http 服务上「done 丢失后经查询取回固定提交再恢复」已走通。未排期的一项：会话「忘记 surface」的入口。

**已知限制与未解决事项**（详见 [S5 验收报告](S5-ACCEPTANCE.md) §5.1 与 §7）：标准组件没有悬停、聚焦等交互状态，令牌没有亮暗成套的两套值（行内样式写不了伪类），随 S7 补上；主色处在中间亮度时主色上的文字对比度只有 4.2 左右；数据模型按引用保存写入的值（官方在写入时深拷贝），数组不允许稀疏写入（官方用 null 填充到下标 10000）；相对路径解析、路径观察者、能力与数据模型取数接口没有对应 API，随 ChildList 模板与节点解析器列入不支持项；非 Koa 宿主的恢复需要的完整视图仍由宿主自己提供（已提交视图加实际收到的 patch 消息，或宿主自己的存储），SDK 的查询接口只给固定提交；对外错误消息只到「宿主拿到官方 `error` 消息」为止，把它送达 Agent 的通道由宿主负责，浏览器端的参考 client 不消费该字段；报错文本是中文，与官方不同；处理器自己读请求体，宿主不能在这两个接口上挂读体中间件（Express 的 `express.json()`、Fastify 的默认 JSON 解析器）；根测试有两处未定位根因的偶发；浏览器只在 Chromium 152 上验收，Firefox、Safari、移动端与屏幕阅读器未验证；S5 没有做独立的代码评审。

**暂缓项：**

| 待办 | 归属与处置 |
| --- | --- |
| 每消息全量组件重校验的增量优化 | 保持有界正确行为；优化暂缓，依据真实瓶颈决定 |
| 独立 Catalog 包、Vue、完整 v0.9/v1.0、分布式调度 | 非首发范围，暂缓 |

## 验证与文档维护

代码门禁遵循根 AGENTS.md：Node 24、相关单测/typecheck、根与相关包 lint、构建；跨包改动加根 test。core API 变更先构建 core 再跑 React 测试；安全/隔离/幂等声明须有证伪测试，显著或协议面变更须执行 SDK review。仓外、浏览器与 CI 结论只使用实际环境证据。

文档维护：当前阶段保留可执行细项；验收后收敛为交付摘要、最终证据入口及未解决事项，移除已完成拆分、重复修复日志和被取代快照。契约/结构/决策回到主链文档，阶段报告保存验收证据，过程由 Git 追溯，CURRENT 不追加会话流水账。
