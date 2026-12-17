# CURRENT — 唯一任务与进度源

更新：2026-12-17。需求、契约、结构、决策分别见 [PRD](../PRD.md)、[SPEC](../SPEC.md)、[ARCHITECTURE](../ARCHITECTURE.md)、[DESIGN](../DESIGN.md)。本文件保留当前状态、阶段摘要与未解决事项；完成的拆分和整改过程从 Git 历史追溯，最终证据在阶段报告维护。

## 当前结论

**产品方向：宿主约束的 Agent UI Runtime SDK。** SDK 提供协议、Catalog、绑定、渲染、运行与交互基建；业务 prompt、Agent/模型编排、业务权限与副作用由宿主负责。只评审 SDK 及公开接入契约；业务宿主与 Agent 尚未选定，不阻塞确定性夹具验收。

**落地产物定位（2026-12-16 用户确认）：主产物是服务端的一致性与资源治理层。** 即提交基准、防重放、提交事实三态、运行治理（排队、预算、背压、取消）与恢复；`@nexus-ui/client` 的 Session 与 `@nexus-ui/react` 是把这层契约端到端跑通的参考消费端。界面渲染、主题与动效不与官方实现及高德 AGenUI 竞争。主线转为先与官方协议对齐，依据与数字见 [S5 验收报告](S5-ACCEPTANCE.md) §5。

**当前节点：S5 已完成阶段验收（2026-12-16），S6 发布前收口进行中，尚未发布。** 四包定为原生 ESM 产物，在仓库之外经本地 tarball 安装并通过 PRD §5.1 用例，全新克隆的完整门禁与远端 CI 通过。alpha 就绪，范围以声明为限；首发支持子集与限制见 [README](../../README.md)，证据见 [S5 验收报告](S5-ACCEPTANCE.md)。四个包仍是 private 0.1.0：core API 1、React API 2、Catalog Contract 2、Session 1。按 DESIGN D12 保持职责分包，通过层内高层 API 简化接入，不新增总门面包。

## 阶段与依赖

| 阶段 | 状态 | 交付与证据 |
| --- | --- | --- |
| S0 文档与评审规范 | 已完成 | 产品方向、契约/结构/决策基线与 SDK review 范围 |
| S1 安全基线与业务中立 | 已验收 | 2026-10-16 复核、随 `b44b639` 推送；保留段/原型/媒体 URL/pattern、预算拒绝、显式装配与参考服务迁出；原始记录见该提交 |
| S2 Catalog v2 与交互扩展 | 已验收 | 2026-10-21，随 `eb5f8cd` 推送；声明式输入/action、共享准入、固定运行结果与消费迁移；见 [S2-ACCEPTANCE](S2-ACCEPTANCE.md) |
| S3 通用 server runtime | 已验收 | 2026-10-28，随 `021f27f` 推送；唯一调度、Session/提交三态、访问准入、预算/背压与 Koa/RPC 薄适配；见 [S3-ACCEPTANCE](S3-ACCEPTANCE.md) |
| S4 client 与可嵌入 React | 已验收 | 2026-10-30；core 直调用边界、候选/提交/草稿、恢复、Provider/Surface、消费迁移与真实浏览器；见 [S4-ACCEPTANCE](S4-ACCEPTANCE.md) |
| S5 独立契约验收与发行 | 已验收 | 2026-12-16；证据基线 `6ffb7f3`，报告、变更日志与发行元数据随后提交；见 [S5-ACCEPTANCE](S5-ACCEPTANCE.md) |
| S6 发布前收口 | 进行中 | 2026-12-17 起；S6.1 已实施并验证（见下） |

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

对官方 `conformance/core` 中适用于 v0.9 的校验与消息处理用例，core 的等价率是 19/78（2026-12-16）。差距的构成、官方一致性套件的判卷方法与未判卷范围见 [S5 验收报告](S5-ACCEPTANCE.md) §5。

## S6 — 进行中

| 单元 | 交付 | 证据 |
| --- | --- | --- |
| S6.1 非 Koa HTTP 入口 | generate/action 的请求语义（读体、形状校验、入队拒绝映射）与 Session→SSE 发送各收敛为一份实现；新增 `createAgentHttpHandlers`、`sendAgentRunHttp`，公开 `readJsonBody`、`sseOptionsFromBudgets`；Koa 路由改用同一份；仓外夹具的原生 http 服务改用处理器（DESIGN D14） | server 467 项（新增 18 项：原生发送入口 8、Koa 路由与处理器对测 10，真实 socket 上同一慢客户端在两条路径上同为 `AGENT_STREAM_ERROR` 且不提交）；证伪：关掉背压闸门后两条慢消费用例翻掉；`pnpm fixture:install` exit 0，夹具用例 41 项（新增 2 条慢消费对测）；Express 5.3 与 Fastify 5.12 仓外实跑（server README） |

## 未解决事项与待定

**待仓库所有者决定：**

- 许可类型。仓库与四包已按 Apache-2.0 落地（与官方 a2ui、高德 AGenUI 一致），待确认；改用其它许可只需替换 `LICENSE` 与五个 manifest 的 `license` 字段，`pnpm release:check` 会核对包内许可全文与仓库根一致。
- 是否公开 alpha，含翻转四包的 `private`、定版本号与 publish。公开发布不属于实施步骤。
- S6 余下单元：与官方协议对齐的节点拆分。建议先做组件结构校验（19 例是同一类活），其后是对外错误消息的形状，再是 FunctionCall 与 ChildList 模板等能力。

**S5.4 对测发现的处置：** 不依赖 Koa 的 SSE 发送器（慢消费保护与背压）与请求体读取已在 S6.1 落地。未排期的两项：会话「忘记 surface」的入口；done 丢失后的恢复由服务端提供完整视图（需要查询类路由有不依赖 Koa 的版本）。

**已知限制与未解决事项**（详见 [S5 验收报告](S5-ACCEPTANCE.md) §7）：官方一致性 19/78；查询类路由（按 run 查询、surface-state、catalog-contract 等）只有 Koa 版，不依赖 Koa 的处理器只覆盖 generate/action；非 Koa 宿主的恢复缺完整视图来源；处理器自己读请求体，宿主不能在这两个接口上挂读体中间件（Express 的 `express.json()`、Fastify 的默认 JSON 解析器）；根测试有两处未定位根因的偶发；浏览器只在 Chromium 152 上验收，Firefox、Safari、移动端与屏幕阅读器未验证；`data_model`、`actions` 等官方套件未判卷；S5 没有做独立的代码评审。

**暂缓项：**

| 待办 | 归属与处置 |
| --- | --- |
| 每消息全量组件重校验的增量优化 | 保持有界正确行为；优化暂缓，依据真实瓶颈决定 |
| 独立 Catalog 包、Vue、完整 v0.9/v1.0、分布式调度 | 非首发范围，暂缓 |

## 验证与文档维护

代码门禁遵循根 AGENTS.md：Node 24、相关单测/typecheck、根与相关包 lint、构建；跨包改动加根 test。core API 变更先构建 core 再跑 React 测试；安全/隔离/幂等声明须有证伪测试，显著或协议面变更须执行 SDK review。仓外、浏览器与 CI 结论只使用实际环境证据。

文档维护：当前阶段保留可执行细项；验收后收敛为交付摘要、最终证据入口及未解决事项，移除已完成拆分、重复修复日志和被取代快照。契约/结构/决策回到主链文档，阶段报告保存验收证据，过程由 Git 追溯，CURRENT 不追加会话流水账。
