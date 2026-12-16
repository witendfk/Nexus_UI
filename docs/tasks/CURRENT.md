# CURRENT — 唯一任务与进度源

更新：2026-12-16。需求、契约、结构、决策分别见 [PRD](../PRD.md)、[SPEC](../SPEC.md)、[ARCHITECTURE](../ARCHITECTURE.md)、[DESIGN](../DESIGN.md)。本文件保留当前计划、阶段摘要与待办；完成的拆分和整改过程从 Git 历史追溯，最终证据在阶段报告维护。

## 当前结论

**产品方向：宿主约束的 Agent UI Runtime SDK。** SDK 提供协议、Catalog、绑定、渲染、运行与交互基建；业务 prompt、Agent/模型编排、业务权限与副作用由宿主负责。只评审 SDK 及公开接入契约；业务宿主与 Agent 尚未选定，不阻塞确定性夹具验收。

**落地产物定位（2026-12-16 用户确认）：主产物是服务端的一致性与资源治理层。** 即提交基准、防重放、提交事实三态、运行治理（排队、预算、背压、取消）与恢复；`@nexus-ui/client` 的 Session 与 `@nexus-ui/react` 是把这层契约端到端跑通的参考消费端。界面渲染、主题与动效不与官方实现及高德 AGenUI 竞争。主线转为先与官方协议对齐，依据与数字见下文「官方一致性套件体检」。

**当前节点：S5 进行中。S5.0–S5.5 已完成并随 `8f866be` 推送，该提交的远端 CI 为 success（2026-12-16）；S5.6 进行中，S5.7 的 6 项细项待开工。** S4 已于 2026-10-30 完成阶段验收：汇总 headless/React 矩阵并实际执行浏览器关键路径，修复 Surface 动作禁用向输入传播的可访问性问题。S4 验收时根构建/类型/根与包 lint/1190 项测试通过，conformance 36 pass / 44 已决策偏差 / 0 fail；全仓格式检查仍有 5 处既有问题。最终证据与限制见 [S4-ACCEPTANCE](S4-ACCEPTANCE.md)。S4.4 的实现基线为已推送的 `1495238`，交付包含浏览器夹具、可访问性修复与文档收口。

当前 core/client/react/server 四个私有包；四个包在仓库之外经本地 tarball 安装、类型检查、浏览器构建与运行核对已通过（S5.3，2026-12-15），PRD §5.1 的用例、证伪清单与 Koa/非 Koa 路径对测已在仓外项目里通过（S5.4，2026-12-16），浏览器关键路径已在最终产物上复跑（S5.5，2026-12-16），但 workspace 使用与本地 tarball 都不等于已可发行：完整门禁、远端 CI 与发行结论仍归 S5.6–S5.7。按 DESIGN D12 保持职责分包，通过层内高层 API 简化接入，不新增总门面包。

## 阶段与依赖

| 阶段 | 状态 | 交付与证据 |
| --- | --- | --- |
| S0 文档与评审规范 | 已完成 | 产品方向、契约/结构/决策基线与 SDK review 范围 |
| S1 安全基线与业务中立 | 已验收 | 2026-10-16 复核、随 `b44b639` 推送；保留段/原型/媒体 URL/pattern、预算拒绝、显式装配与参考服务迁出；原始记录见该提交 |
| S2 Catalog v2 与交互扩展 | 已验收 | 2026-10-21，随 `eb5f8cd` 推送；声明式输入/action、共享准入、固定运行结果与消费迁移；见 [S2-ACCEPTANCE](S2-ACCEPTANCE.md) |
| S3 通用 server runtime | 已验收 | 2026-10-28，随 `021f27f` 推送；唯一调度、Session/提交三态、访问准入、预算/背压与 Koa/RPC 薄适配；见 [S3-ACCEPTANCE](S3-ACCEPTANCE.md) |
| S4 client 与可嵌入 React | 已验收 | 2026-10-30；core 直调用边界、候选/提交/草稿、恢复、Provider/Surface、消费迁移与真实浏览器；见 [S4-ACCEPTANCE](S4-ACCEPTANCE.md) |
| S5 独立契约验收与发行 | 进行中 | 2026-12-15 细拆，S5.0–S5.5 已完成；完整门禁与远端 CI、报告与发行结论，细项见下 |

S1/S2/S3 的测试总数与门禁为历史证据，以各阶段报告为准；不能替代当前产物验证。各切片同步消费方和迁移说明，不长期维护两套通用解释器。

## S4 — 已验收摘要

| 单元 | 最终交付 | 当前证据 |
| --- | --- | --- |
| S4.0 | core 直调用数组寻址、模型字节/组件数量预算，原子拒绝 | core model-bounds 与 server storage-budgets 正反例 |
| S4.1 | 框架无关 client；稳定 runtime/订阅、独立候选、固定提交、草稿代次、恢复、可替换 fetch/SSE | 2026-10-30 完整矩阵签收：公开产物 30 项 / 17 cell，client 共 108 项 |
| S4.2 | Provider/Surface、只读 Preview、动作出口门控、外部/自建所有权、显式样式 | 2026-10-30 联合矩阵 14 项 / 12 cell，DOM 身份 3 项，React 共 78 项 |
| S4.3 | 两处浏览器只经 client 公开入口；删除重复 SSE/基准/草稿状态机 | 2026-10-29 实施；本轮真实 HTTP 基本表单与自定义 scorecard 回流通过 |
| S4.4 | 浏览器/工程门禁、SDK review、报告和交接；完成细项收口 | [最终阶段报告](S4-ACCEPTANCE.md)；本轮可访问性缺陷已修复并经实际 AX 与临时产物证伪 |

本轮 Node v24.16.0 实测：根 build、构建后 typecheck、根/递归包 lint、根 test 均 exit 0，1190 项；conformance 36/44/0。全仓格式检查 exit 1 的 5 处问题已明确交接，S4.4 变更定向格式通过。浏览器为实际内置浏览器默认视口，不代表移动端、多浏览器、实际屏幕阅读器或完整 WCAG；未执行仓外安装和远端 CI。完整 headless/React/浏览器矩阵、命令与证据只维护在报告。

## S5 — 当前产物验收与发行（进行中）

2026-12-15 细拆。目标：按 PRD §5 以**当次构建产物**完成仓外独立宿主验收、产物与兼容定型、完整门禁，并按 §5.2 给出 alpha 发行结论。每轮验收都把当次四包重新 pack 到仓外临时目录：不改版本、不提交 tarball、不触碰 workspace 消费方的 overrides/deps；workspace 直链、源码直链测试与旧 tarball 冒烟不计入证据。仓外项目是 SDK 契约验收夹具，不预设业务宿主。

### 单元总览

| 单元 | 状态 | 交付 | 完成判据 | 依赖 |
| --- | --- | --- | --- | --- |
| S5.0 产物早期检查 | 已完成（2026-12-15） | `scripts/release/` 新增打包与检查脚本：四包 `pnpm pack` 到临时目录，核对 tarball 文件清单、`exports`/`types` 目标存在、包内相对导入可原生解析、依赖声明完整、根入口加载无副作用；检查器带证伪测试并纳入根 test | 证伪测试每条规则有合法对照与篡改反例；`pnpm release:check` 对当次构建的四包 exit 1，190 项均为 S5.2 所列既有问题；根 test exit 0（1208 项） | — |
| S5.1 原生 ESM 路径 | 已完成（2026-12-15） | 四包 `src` 相对导入补显式 `.js`（325 处 / 71 文件，一次性脚本改写，目录导入转 `/index.js`）；`tsconfig.build.json` 改 NodeNext；验证后从四个 build 脚本移除并删除 `fix-esm-imports.mjs`。测试不发行，保持 bundler 解析 | NodeNext 构建 0 错误，dist 文件清单迁移前后一致（360 个）；原生 Node 按包名经 `exports` 加载四包成功；产物检查的解析/清单/加载规则 0 命中；根 build、typecheck、根/包 lint、根 test（1208 项）全 exit 0 | S5.0 |
| S5.2 产物定型 | 已完成（2026-12-15） | 运行环境声明、source map、依赖归属、加载声明、API 快照覆盖构建产物（交付与证据见下） | `pnpm release:check` exit 0（0 项）；四包快照在 dist 上通过；四包 dist 逐模块加载 0 违规；根 build、typecheck、根/包 lint、根 test（1220 项）全 exit 0 | S5.1 |
| S5.3 仓外夹具骨架 | 已完成（2026-12-15） | 仓外临时目录的干净 React + Node 项目，只依赖四个 tarball 与公开根入口；打包步骤与检查器共用（交付与证据见下） | 全新目录 `pnpm fixture:install` exit 0：安装不解析到 workspace 或 registry 上的 Nexus；NodeNext 与 Bundler 两种类型检查、`vite build` exit 0；运行时加载的四个模块全部来自夹具 `node_modules` 的本地 tarball；根 test exit 0（1257 项） | S5.2 |
| S5.4 PRD §5.1 用例 | 已完成（2026-12-16） | 仓外项目里 39 项夹具用例：五条 PRD 用例、九类证伪清单、失败语义、业务中立、Koa/非 Koa 路径对测与 transport 替换（交付与证据见下）；`parseNexusActionRequest` 从 server 根入口导出 | 全新目录 `pnpm fixture:install` exit 0；每条用例有通过证据，证伪清单每类先有合法对照；16 个场景两条路径事实相同，1 项已知差异（SSE 慢消费保护只在 Koa 发送层）记入发现 | S5.3 |
| S5.5 浏览器关键路径与支持矩阵 | 已完成（2026-12-16） | SDK 浏览器夹具 9 行在开发服务器与生产构建上复跑、仓外项目与独立宿主 Demo 的真实页面走查、视口核对、支持矩阵（交付与证据见下） | 9 行各 36 项检查在两种入口上逐项一致且控制台为空；`sideEffects: false` 下未用模块被树摇、行为不变；移动视口 390×844 实测生效；矩阵只列执行过的目标，其余标注为限制 | S5.2 |
| S5.6 完整门禁与 CI | 进行中（2026-12-16） | 格式清理、CI 步骤、根测试稳定性、全新克隆、远端 CI（5 项） | 全新克隆上 build、typecheck、lint、test（含 conformance）、format、产物检查全 exit 0；根 test 连续 3 次 exit 0 | S5.4、S5.5；格式清理可先行 |
| S5.7 报告、升级说明与发行结论 | 待开工 | 阶段报告、支持子集与限制、升级说明、发行元数据、文档收口、alpha 结论（6 项） | 报告含命令、退出码、测试总数与限制；结论不超出实际证据 | S5.6 |

### S5.2 交付摘要（2026-12-15）

S5.0 报出的 190 项已全部关闭，`pnpm release:check` 由 exit 1 变为 exit 0。

| 子项 | 交付与证据 |
| --- | --- |
| S5.2.1 运行环境声明 | 根 `engines` 改为 `node >=24`、`pnpm >=9`；四包声明 `engines.node >=24`（发布包不约束宿主的包管理器；检查器只在包声明了 `pnpm` 时要求与根一致，并新增根声明对 `.nvmrc` 与 `packageManager` 的核对）；5 个包的 `@types/node` 升到 24。类型库基线显式提到 ES2022：此前只是被 Node 18 的类型包顺带带入，升级后 `.at()` 等用法即报错。全仓 typecheck exit 0 |
| S5.2.2 source map | 四包构建不再产出 map，dist 由 360 个文件降到 180 个；server 现有的 dist 清单测试同步为每个源文件只对应 js 与 d.ts |
| S5.2.3 core 零运行时依赖 | `state` 模块改为包内最小 store（新增 3 项语义测试），移除 `zustand`。仓外用与仓库相同版本的 pnpm 9.15.9 安装 core + server，依赖树里没有 `react` |
| S5.2.4 server 依赖归属 | `koa` 改为可选 peer + dev，删除 `@koa/cors` 与 `@types/koa__cors`；非 Koa 宿主的安装树里不再有 koa 运行时代码（`koa` 的类型包是否随包发布见 S5.3.4 的更正） |
| S5.2.5 加载声明与入口字段 | 四包声明 `sideEffects: false`，server 补顶层 `types`。检查器新增逐模块加载探针（监听、环境读取、定时器、输出、进程事件、全局属性新增、残留句柄）与 `side-effects`、顶层 `types`、根 engines 规则，证伪测试 18 项增至 23 项；四包 dist 每个模块加载 0 违规。单元测试抓到归因在符号链接路径下失效（`/var` 与 `/private/var`），已修并记入 AGENTS.md 第 27 条 |
| S5.2.6 API 快照覆盖构建产物 | core/client/react 的 `public-api` 测试补 dist 导出清单断言，server 补 dist 新鲜度断言。守卫在 dist 缺失或早于源码时显式失败，本单元实测拦截过一次「格式化后未重建」 |
| S5.2.7 收口 | `pnpm release:check` exit 0（0 项）；根 build、typecheck、根/包 lint、根 test（1220 项）全 exit 0 |

### S5.3 交付摘要（2026-12-15）

仓外安装已验证：在仓库之外新建 React + Node 项目，四个包只经当次 `pnpm pack` 的本地 tarball 与公开根入口安装，类型检查、浏览器构建与运行核对全部通过。入口 `pnpm fixture:install`（Node 24，约 11 秒，每次用全新临时目录）。

| 子项 | 交付与证据 |
| --- | --- |
| S5.3.1 打包步骤 | `scripts/release/pack-current.mjs` 把已构建的四包按各自 manifest `pnpm pack` 到指定目录，目标目录已有同前缀 tarball 即报错；产物检查器与仓外夹具共用，`pnpm release:check` exit 0（0 项） |
| S5.3.2 项目模板 | `fixtures/sdk-install/`：原生 http 服务、`createClientSession` 页面与共享 Catalog。模板约束测试 5 项：Nexus 只经 `file:` tarball、scope registry、只 import 四包公开根入口、相对 import 不逃出模板、目录不在 workspace 内。判据原写「根 eslint 显式忽略、夹具内自带 lint」，实施时改为根 eslint 直接检查模板（只豁免服务端启动输出的 `no-console`）：模板是本仓文件，根 lint 已覆盖，模板内另装一套 lint 只增加安装负担 |
| S5.3.3 仓外安装 | 运行器 `scripts/release/run-install-fixture.mjs` 用仓库声明的 pnpm 9.15.9 安装。锁文件判读（每个包各一个解析结果且全是本地 tarball）7 项证伪；安装落点判读（realpath 在夹具 `node_modules` 内且目录名带 `file+tarballs`）8 项证伪。`.npmrc` 把 `@nexus-ui` scope 指到连不上的地址：在草稿副本里去掉 `overrides` 后，安装向该地址请求 `@nexus-ui/core` 被拒，以 `ERR_PNPM_META_FETCH_FAIL` 失败且不产出锁文件（pnpm 自带重试，约 70 秒后报错）。同日 `@nexus-ui/core` 在公共 registry 为 404，这项保护针对的是该名字日后出现在 registry 上的情形 |
| S5.3.4 类型与构建 | **更正（2026-12-15，S5.4 动手前复核时发现）**：本项最初的「两种类型检查 exit 0」只在夹具开着 `skipLibCheck` 时成立。关掉后同一项目报 4 个类型错误，全部来自 `@nexus-ui/server` 的公开类型声明（`routes.d.ts`、`surface-state.d.ts` 找不到 `@koa/router` 的类型，`send-messages.d.ts`、`sse.d.ts` 找不到 `koa` 的类型）：这两个类型包当时只在 server 的 devDependencies，不随包安装。任何关闭 `skipLibCheck` 的宿主引用 server 都会报错。修复：`@types/koa`、`@types/koa__router` 改为 server 的正式依赖（运行时依赖不变，非 Koa 宿主仍不装 koa 运行时代码）；产物检查器新增 `unresolved-type-dependency` 规则（`.d.ts` 引用的外部类型必须随包到达使用方），对修复前的清单恰报出同样 4 个文件；夹具两个 tsconfig 改为 `skipLibCheck: false`，修复后全新安装 exit 0。教训记入 AGENTS.md 第 29 条。其余结论不变：`tsc --noEmit`（NodeNext）与 `tsc -p tsconfig.bundler.json`（Bundler）exit 0，`vite build` exit 0。浏览器产物内容判读 7 项证伪：三个前端包的标记必须在产物里且各自只出现在本包 dist，server 的标记不得出现。在真实生成项目上篡改验证：页面改用本地替身、不再 import react 包 → 报出产物缺 react；已安装包里标记消失 → 报标记表过期；页面 import server 包 → `vite build` 自己先失败（`"createHash" is not exported by "__vite-browser-external"`），走不到标记检查，标记检查只作兜底 |
| S5.3.5 运行验证 | 启动服务后经 `/health` 取运行时实际加载的四个模块，全部位于夹具 `node_modules/.pnpm/…file+tarballs…`；静态页 200；一次生成的流经判读（首帧 start、末帧 done、全程同一 runId、无 error 帧、start/done 的 runId/surfaceId/catalogHash 一致）10 项证伪 |
| S5.3 收口 | `pnpm test:release` 60 项（产物规则 23、锁文件 7、SSE 10、模块来源 8、模板约束 5、产物内容 7）；`release:check`、根 typecheck、根 lint exit 0；根 test exit 0（1257 项）。补同步 S5.1/S5.2 漏改的现状句：ARCHITECTURE §2.0 的构建步骤与仓库布局、SPEC §8.1 的 source map 与构建方式、README 的仓库地图与质量门禁 |
| S5.3.6 运行器加固（S5.4 期间，2026-12-15） | 夹具工作目录从系统临时目录移到 `~/.cache/nexus-ui/install-fixture`（`NEXUS_FIXTURE_HOME` 可改），并加位置判读（在仓库内或上级目录有 `node_modules` 即报出）。起因是实测两次：`--keep` 保留的项目隔天 `node_modules` 从 4563 个文件剩 1925 个，删除时间与 `dirhelper` 进程启动时间吻合——macOS 按访问时间清理 `/var/folders`，pnpm 硬链接带着 store 的旧访问时间。运行器另加两项判读：夹具用例必须确实执行并通过（读 TAP 汇总行，此前 test 目录为空时曾静默通过）；宿主注册的每个 Catalog 各发一次生成并核对完整流。`pnpm test:release` 69 项（另含 S5.3.4 的类型依赖规则 7 项、目录位置 2 项） |

### S5.4 交付摘要（2026-12-16）

用例全部在仓外项目里、只经四个包的公开根入口执行，随 `pnpm fixture:install` 运行：全新目录一次走完安装、两种类型检查、Vite 构建、39 项用例、启动服务核对，exit 0。页面用例在 jsdom 里渲染真实的宿主页面，网络是到夹具服务的真实 HTTP。

| 子项 | 交付与证据 |
| --- | --- |
| S5.4.1 双 surface | `surfaces.test.tsx`：自有布局同时挂载两个 surface；更新其一，另一个的 DOM 与客户端固定提交不变；宿主受控删除其一后，另一个的提交照常成功且只推进它自己的基准。证伪：对已删除的 surface 再提交，客户端直接门控（`desync`），记录型 transport 证明请求没有发出 |
| S5.4.2 自有 Catalog 全链路 | 生成 → 自定义整数与布尔输入 → 自定义 action 触发器 → handler → 同 surface patch；handler 收到服务端重算的参数 `{ score: 80, pinned: true }`，草稿在提交后确认。证伪：宿主没声明的同名组件（SDK 标准 `Button`）在生成流以 `RUN_FAILED` 被拒，页面、会话、服务端都不留痕；出现在 action 流里同样被拒 |
| S5.4.3 证伪清单 | `falsify.test.ts` 11 条：九类逐项经公开入口触发，另有 guarded Agent 流的生命周期边界与“两个 Catalog 结论一致”；每类先有合法对照。拒绝形态——未声明 action、来源组件不对、额外输入、越权路径、旧 revision、hash 不符：`RUN_ADMISSION_REJECTED` + `notCommitted`；非法组件、`deleteSurface`/`createSurface`/越到别的 surface、handler 抛错：`RUN_FAILED`；超限：`RESOURCE_LIMIT_EXCEEDED`；非 HTTP 慢消费：`AGENT_STREAM_ERROR`，不发布部分 UI；取消收敛为 canceled、不提交、晚到的 handler 输出被丢弃、该 actionId 不能重放；done 丢失时客户端不采信 |
| S5.4.4 失败语义 | `failure.test.tsx` 4 条，宿主替身记下 handler 调用与已发生的业务副作用。patch 非法、handler 抛错：页面显示 `failed：原因`、保持已提交视图、副作用一次、动作出口保持打开，修好后同一入口可用。传输丢失 done：页面报告 `desync`（既不是业务失败也不是成功）、再点触发器被门控且请求未发出、绕过会话用同一 actionId 重发被 ledger 拒绝、副作用仍只有一次；宿主凭可信视图与服务端运行记录里的固定提交 `recover` 后，新提交正常。运行中取消：`desync`，已发生的副作用不回滚 |
| S5.4.5 业务中立 | `neutrality.test.ts`：反馈面、进度面和一个名字里全是业务词的客户搜索面（`SearchBar`、`CustomerForm`、`customerTier` 等）跑同一张检查表，结论序列逐字相同；`message` 原样到达生成源；声明过的业务词 context 键原样到达 handler，参数由服务端重算；没声明的键不论叫什么都拒 |
| S5.4.6 可替换与路径对测 | `parity.test.ts` 18 条。对测：16 个场景在 Koa（`AgentAdapter` + `createAgentRouter`）与原生 http（`createAgentRuntime`）两条路径上事实相同——流的形状、提交基准、运行记录、handler 调用；场景含合法生成/action/带输入、各类准入拒绝、patch 非法、handler 抛错、超限、访问准入拒绝与未配置、未注册 Catalog、13 种不合法请求体、排队已满、客户端断开。对测本身有证伪：两条路径的 runId 确实不同而被抹掉；被拒的流与合法的流比得出来；换掉一项装配后比得出来。可替换：生成源、Catalog、handler 的替换见前几项与 `surfaces.test.tsx`；transport 替换后（进程内 transport，不经 HTTP）结论与 HTTP 一致，含 done 丢失。`parseNexusActionRequest` 从 server 根入口导出，非 Koa 宿主与 Koa 路由共用同一份信封校验 |
| S5.4 收口 | 运行器新增的四项判读各经反例验证：一条必然失败的用例（`tests=40 pass=39 fail=1`）、test 目录为空（`tests=0`）、生成源坏掉、只坏服务入口时逐 Catalog 生成流判读命中（用例 39 项通过，运行验证报出该 Catalog 末帧为 error）；恢复后 exit 0。`release:check` exit 0（0 项）、`test:release` 69 项、根 typecheck、根 lint exit 0；`format:check` 仍只有既有的 5 处（S5.6 处理）。根 test 第一次抓到一条既有偶发并已修（S5.6.3 的范围提前处理一条）：`examples/standalone-host-demo/tests/scorecard-host.test.ts` 断言整段 SSE 文本不含 `999`，而随机的 surfaceId/runId 本身可能含 `999`；改为只匹配伪造值会出现的位置，并验证新断言对“伪造值进了 note 或模型”仍然命中；修后根 test exit 0（1266 项：core 364 + conformance 14、client 109、server 449、react 79、playground-server 91、standalone-host-demo 45 + 12、web 34、发行脚本 69） |

**S5.4.6 对测结论与发现**（以下均未改 SDK，处置见“待定”）：

- 两条路径的**准入与提交结果**在 16 个场景上逐项相同。
- **已知差异：SSE 慢消费保护只在 Koa 发送层。** 同一个慢客户端（读到 64 KB 后停 400 ms，预算 `slowConsumerTimeoutMs: 50`）：Koa 路径的运行 `failed`（“SSE 输出未能在 50ms 内恢复或结束”）、不提交、连接被切断；原生 http 宿主没有这层保护，3.2 MB 全部缓冲下发，运行 `succeeded` 并提交。原因是 `sendAgentRun(ctx, run, options)` 绑定 Koa ctx，非 Koa 宿主无法复用；只经公开 API 最接近的是 `run.cancel()`（终态是 canceled），复现不了 failed 的语义。
- 非 Koa 宿主要自己实现：请求体读取与校验（`readJsonBody` 不公开）、SSE 帧写出、断开即取消、输出背压。夹具的原生 http 服务可作参照，其请求体判定顺序与文案已与 Koa 路由逐条对齐（对测中比出过一处差异并已改正：action 路由对非对象请求体也按“信封不合法”拒绝）。
- 会话对宿主删除的 surface 保留跟踪：`surfaces()` 仍列出它，再次提交前 `actionOpen` 仍为 true，提交时转 `desync` 并门控。宿主的布局要自己掌握，经 `runtime.subscribeSurfaceRender` 收到 `null` 摘除；会话没有“忘记某个 surface”的入口。
- done 丢失后的恢复需要完整视图加固定提交。服务端查询（`/api/a2ui/surface-state`，只有 Koa 路由）只给提交基准，视图要宿主自己留有或重建；非 Koa 路径连这条查询也没有。
- 夹具装配踩过、SDK 行为正确的三处（已写进夹具 README）：浏览器端 runtime 必须注入宿主 Catalog，否则输入写回一律 `false`；SDK 不自动接管 action 出口；`surfaceRevision` 是实例级单调序列（SPEC §4.3 已写）。
- 测试教训（已记入 AGENTS.md 第 30、31 条）：macOS 系统临时目录下的 pnpm 安装会被 `dirhelper` 掏空；jsdom 里已挂载的 React 元素做严格断言的 actual，失败时 Node 生成错误信息会内存耗尽、进程被杀，表现为测试挂起约 47 秒且没有报错。

### S5.5 交付摘要（2026-12-16）

全部在 ZCode 内置浏览器（Electron 44.7.0 / Chromium 152.0.7977.130，macOS arm64）的真实页面上完成。输入是浏览器受信任的点击、按键与选项；只有独立宿主 Demo 那一轮碰上面板转到后台，改用页面内派发，已单独标注。走查与复跑没有改 SDK，夹具模板改了三处（见“走查中发现”）；走查暴露的骨架样式问题随后按业界做法修复，见表中“处置”一行。截图与走查脚本在 `/tmp/nexus-s55-browser/`，是本地临时证据，不入库。

| 子项 | 交付与证据 |
| --- | --- |
| S5.5.1 关键路径复跑 | `pnpm --filter @nexus-ui/react test:browser`（4174，`@nexus-ui/*` 解析到各包 `dist` 根入口），按夹具 README 的 9 行逐项操作，共 36 项检查通过，每轮控制台为空、资源 `opens=closes`、`active=0`。编辑后 Tab 到 action 按钮按 Enter 提交：A 规范化为大写、revision 前进，请求 `inputs` 为编辑值，B 不变，标签按实例关联。父重渲不换输入节点；卸载重挂后外部视图与未提交草稿都在，会话资源不动。挂起生成时 A 只有禁用预览（禁用 `fieldset`），B 可独立提交，交付终态后 A 才开放。请求期间提交输入可编辑、action 与候选都禁用，交付后保留新编辑，下一请求发送新值。小写失焦后出现格式错误，`aria-invalid` 与本实例的 `aria-describedby` 关联，B 不被标错。缺失 done 与提交未知都保留原视图与 revision、`desync`、action 禁用，提交未知的原因是“运行失败且无法确认视图基准”，不是非法帧。错 hash 恢复被拒且 UI 不变；合法固定快照恢复后 action 开放，请求数不增。挂起 action 取消后再交付终态，动作保持关闭。删除 B 后 B 控件消失，A 的视图、草稿、动作不变 |
| S5.5.1 `sideEffects: false` | 同一夹具 `build:browser` 后用 `vite preview`（4175）以生产构建重跑 9 行，36 项检查的结果与开发服务器逐项相同，控制台为空。产物层面：四包 `dist` 共 90 个 JS 文件，顶层副作用语句扫描 0 命中（同一扫描器对含 `globalThis.x = …` 和顶层调用的探针文件报出 2 行，对函数体内的同类语句和纯声明不报）。SDK 夹具的生产包里没有未使用的 `@nexus-ui/react/style` 模块（带模块级状态），调用 `injectNexusStyle` 的仓外项目生产包里则保留 |
| S5.5.2 仓外项目走查 | `pnpm fixture:install --keep` 保留的仓外项目，`vite build` 产物由夹具的原生 http 服务提供（4180）。生成反馈面 → 评分 80、勾选置顶 → 「记录反馈」→ 摘要变为「已记录：score=80，pinned=true」；生成进度面 → 方向键把步数改成 2 → 「推进一步」→ 「已推进到第 2 步」；删除反馈面后进度面仍能提交。请求体里的 `context` 与 `inputs` 就是页面上的值，控制台记录为空。真实浏览器下的本地拒绝：清空字段、键入成 15、19、37 这类越界值都不形成草稿，字段显示回已提交值，随后的提交 `inputs` 为空 |
| S5.5.3 视口 | 默认视口：面板与页面实测一致，1280×720，DPR 1。移动视口：`setViewportSize(390×844)` 生效，页面 `innerWidth/innerHeight` 为 390×844、`max-width: 600px` 命中、无横向溢出，两个 surface 纵向堆叠，生成 → 输入 → 提交通过；恢复 1280×720 已复测。S4 当时的 override 没有生效，本次是另一套宿主环境下的结果 |
| S5.5.4 支持矩阵 | 见下表 |
| S5.5 收口 | 夹具模板三处修正。全新目录 `pnpm fixture:install` exit 0（39 项用例通过）。根 test 第一次 exit 134：`@nexus-ui/react` 的 79 项全部通过后，vitest 工作线程在 Node 内置的 CJS 模块词法分析器里触发 `FATAL ERROR: v8::ToLocalChecked Empty MaybeLocal`；React 包单独重跑 5 次、根 test 重跑 1 次都 exit 0（1266 项）。已记入 S5.6.3 |
| 提交点复核（2026-12-16） | 拆分提交前，把每个提交点导出到仓外副本（`~/.cache/nexus-ui/commit-verify/`，离线安装）各跑一遍门禁。只做格式化的那一步：build、typecheck、core 测试 exit 0。原生 ESM、产物定型、检查脚本与夹具三个提交点：build、typecheck、lint、根 test 均 exit 0。其中产物定型那一步的根 test 第一次 exit 1：`packages/nexus-server/test/api/sse-backpressure.test.ts` 的「消费方暂停读取」断言 `54 !== 46`，当时另有一份完整门禁在并发运行；该文件单独重跑 12 次、根 test 重跑 2 次都 exit 0。已记入 S5.6.3 |
| S5.5 走查发现的处置 | 用户定为按最佳实践落地，参考对象是 A2UI 协议的落地产物（2026-12-16）。读过的源码：高德与千问团队开源的 AGenUI（`AGenUI/AGenUI`，完整实现 A2UI v0.9）是唯一带挂载淡入的一家——Android 渲染层在 `Surface.attachChildView` 里对每个新加入的子视图做纯透明度淡入（500 ms），受 surface 级动画开关控制（默认开），样式是 Catalog 的 55 项 CSS 子集、没有动画属性，主题走 Design Token；官方 `a2ui-project/a2ui` 的 Lit、React、Angular 渲染器，以及 Google Maps 的 `@googlemaps/a2ui`、a2ui-vue、a2ui-react、easyops a2ui-sdk，都没有挂载动画，样式带自家前缀或走 CSS 变量；各家全仓都没有处理减少动效。`reduce` 下关闭这一条的通用标准出处：Bootstrap 默认支持 `prefers-reduced-motion`（过渡关闭，必要的动画放慢）；WCAG 2.2 的 2.3.3 把“用 CSS `prefers-reduced-motion` 查询阻止动效”列为达标技术 C39，示例场景就是加载新内容时的非必要过渡随系统设置关闭；web.dev 的标准写法是 `reduce` 下 `animation: none`；Motion 的 `reducedMotion="user"` 自动停用位移动画；Tailwind 的 `motion-reduce` 对应同一媒体查询；MDN 写明 `:where()` 恒为 0 特指度。实现见 DESIGN D13：淡入改成只动透明度（对齐 AGenUI）；`injectNexusStyle` 在 `reduce` 下对全部带动画的选择器写 `animation: none`；选择器包进 `:where()`。修复前的问题有三个：淡入带 6px 位移（AGenUI 是纯透明度）；另外两个在 Chrome 158 加载构建产物时实测到——`reduce` 下淡入照常播放；写在 SDK 注入之前的宿主规则 `.spinner { animation: spin 1s linear infinite }` 被 `.nexus-surface *` 整条覆盖。修复后同一条链路：默认设置下淡入只变透明度、`transform` 全程为 `none`，宿主的 `spin` 正常播放；`reduce` 下 `animation-name: none`、没有动画在跑、内容立即可见。新增 `test/style/index.test.ts` 6 项，核对注入文本的结构，判读器带 5 个证伪用例；把源码改回修复前的规则、或把位移加回关键帧，契约测试都变红并报出对应条目。React 包 85 项、根 test exit 0（1272 项）、根 typecheck、根 lint exit 0。层叠结果 jsdom 算不了，由上面的真实浏览器实测覆盖 |

**走查中发现**（走查当时均未改 SDK；其中骨架样式一条随后已修复）：

- 夹具进度面的 handler 用不带 `path` 的 `updateDataModel` 整体替换 dataModel（v0.9 语义；SPEC：根替换以 handler 的完整新模型为准），patch 漏回显 `headline`，提交后进度条标题变空。先加断言证伪（未修时 `expected '进度'`、`actual ''`），再让 patch 回显要保留的字段；夹具 README 补了一条接入要点。
- 夹具页面没有声明配色，浏览器是深色配色方案时黑底黑字。`index.html` 改为显式声明浅色配色。
- `injectNexusStyle` 注入的挂载淡入作用于 surface 下所有新挂载的节点（含宿主自定义组件），没有 `prefers-reduced-motion` 的兜底；选择器 `.nexus-surface *` 还会覆盖宿主组件自己的动画。已按业界做法修复，见“处置”一行与 DESIGN D13。
- 独立宿主 Demo（3100，走 SDK 的 Koa 发送层）补做一轮：反馈卡生成 → 评分 52、置顶 → 「已记录：score=52，pinned=true」→ 取消置顶后按 Enter 连续提交 → 「pinned=false」，第二次请求只带新编辑的草稿，控制台为空。这一轮面板在后台，输入是页面内派发。Playground（5173）本轮没有复跑，S4 跑过。

**S5.5.4 支持矩阵**（只列实际执行过的目标）：

| 目标 | 结果 | 证据 |
| --- | --- | --- |
| ZCode 内置浏览器：Electron 44.7.0 / Chromium 152.0.7977.130，macOS arm64 | 已执行 | `navigator.userAgent` 实测；上表各项 |
| 视口 1280×720，DPR 1（面板默认） | 已执行 | 面板 `viewportSize()` 与页面 `innerWidth/innerHeight`、`clientWidth` 一致 |
| 视口 390×844，DPR 1（override） | 已执行 | 同上，无横向溢出 |
| 系统 Chrome 158.0.8127.109（headless，经 CDP 模拟 `prefers-reduced-motion`） | 只执行了骨架样式的层叠实测 | 默认与 `reduce` 两种设置下加载构建产物核对，见“处置”一行；9 行夹具没有在它上面跑 |
| Firefox、Safari、Edge | 未执行 | 限制 |
| 触摸与移动端引擎 | 未执行 | override 后 `pointer: coarse` 仍是 false、`hover: hover` 仍是 true、DPR 仍是 1，只有视口尺寸变了，不算移动端验收 |
| DPR ≠ 1；两个尺寸以外的视口 | 未执行 | 限制 |
| 屏幕阅读器与完整 WCAG 扫描 | 未执行 | 只在 DOM 层核对了 `aria-invalid`、`aria-describedby`、禁用 `fieldset` 和标签关联 |
| Playground（5173） | 本轮未复跑 | S4 的记录见 [S4-ACCEPTANCE](S4-ACCEPTANCE.md) |

### 官方一致性套件体检（2026-12-16）

**依据**：官方 `a2ui-project/a2ui` 的 `conformance/` 是语言无关的一致性框架（`core/` 30 份套件，另有 agent、adapter、e2e）。本仓此前只跑 `specification/v0_9/test/cases` 的 9 份旧快照（S4 验收时 80 条：36 pass / 44 已决策偏差 / 0 fail）。官方 Agent 指南写明服务端本就逐条按 Catalog 校验模型输出（“The catalog is the guardrail”），所以「服务端校验」不是差异点；本仓独有的是官方协议到 1.0 都没有的提交基准、`actionId` 防重放、提交事实与运行治理（`client_to_server.json` 与 `specification/` 各版本 schema 中 revision、actionId、eventId、correlationId、idempotency 均 0 处）。

**方法**：仓外判卷器直接读官方 `conformance/core/*.yaml`，驱动 `@nexus-ui/core` 的 `A2UIRuntime.dispatchChecked`，判卷口径取自官方 TypeScript 判卷器（`typescript/core/web_core/tests/conformance/conformance_test.mjs`）的 `validate` 与 `process_messages`。只判 v0.9。错误类别体系（Nexus 没有）只记录不计分；`message` 文案不同单列。判卷器先用「全放行」「全拒绝」两个假实现证伪：validator 套件上分别 FAIL 31 / FAIL 12，message_processor 套件上分别 FAIL 20 / FAIL 17，两个方向的差异都能报出。

| 套件 | 可判 | 等价 | 结论同、报错或原因不同 | 应拒不拒 | 应过拒 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `validator_v0_9` | 40 | 7 | 10 | 19 | 4 | 「结论同」含 3 例都判了拒绝但原因不同，见第 4 类 |
| `message_processor_v0_9` | 37 | 12 | 11 | 7 | 6 | 其余 11 例属其它动作或 v0.9.1；1 例的自定义 Catalog 无法等价构造 |
| `error_responses`（v0.9） | 1 | 0 | 0 | 1 | 0 | 其余 23 例为 1.0 |
| 合计 | 78 | 19 | 21 | 27 | 10 | 等价 19 例，占 24%；另有 1 例无法等价构造 |

差距按性质归为四类：

1. **组件结构校验缺失（「应拒不拒」27 例中的 19 例）**：循环引用、自引用、悬空子引用、孤儿组件、缺 root、结构化数组与 ComponentId 数组里的子引用。官方严格模式一律拒绝，core 实测全部放行。
2. **报错形状与对外错误消息（「结论同」21 例中的 18 例）**：官方渲染端校验失败时向 Agent 发 `{ version, error: { code, surfaceId, path, message } }`，`path` 是消息内的 JSON Pointer。Nexus core 只把 `A2UIError` 交给本地回调，不产生对外 error 消息；协议层错误不带 `surfaceId` 与路径；诊断路径形如 `Text.accessibility`（组件名.字段名）；文案为中文。官方错误码 `VALIDATION_FAILED`、`INTEGRITY_ERROR`、`RECURSION_LIMIT_EXCEEDED` 在 core、client、server 源码中均 0 处。
3. **能力缺口（「应过拒」10 例）**：FunctionCall 3 例、List 的 ChildList 模板 1 例、`sendDataModel: true` 1 例、v0.9.1 版本串 1 例；另 4 例是官方 message_processor 用例接受 `Button.label`，而 v0.9 Button 没有 `label` 字段、官方 validator 套件对同类写法要求拒绝——官方两套用例口径不一，待定。
4. **结论同为拒绝、原因不同（3 例）**：2 例因 core 不支持 action 里的 FunctionCall 而整体拒绝（官方要考的是未知函数名、参数 schema 不匹配），1 例的非法主题一步被「Surface 已存在」挡住。判卷算通过，但官方要考的校验没有发生。

其余「应拒不拒」8 例：主题字段类型不校验 3 例（实测 `theme.primaryColor: 12345` 经协议层、Profile、运行时三层均放行）；`Button` 无 child、`Text` 无 text 仍通过 1 例；绑定路径的非法转义 `~2` 1 例；组件嵌套深度上限 50 1 例；`updateDataModel` 非法路径 1 例；自定义 Catalog 声明为必填的 `children` 既不校验类型也不校验必填 1 例。

**局限**：只判了 `validate` 与 `process_messages` 两个动作，`data_model`（52 例）、`actions`（18 例）、`resolve_path` 等尚未判卷；高德等实现是否带私有扩展未审计。为让用例考其本意，体检时把用例里出现的 `catalogId` 按标准声明注册（Nexus 要求 catalogId 已注册，官方处理器对任意 id 放行；「未知 catalog 报错」一例除外）。判卷器把「不产生对外 error 消息」作为 core 的已知行为，依据是 runtime 只经 `onError` 与 `store.errors` 上报，没有在 client、server 链路上实测。套件取自官方仓库提交 `c7bb83c`；判卷器与逐例结果保存在仓外 `~/.cache/nexus-ui/conformance-exam-2026-12-16/`，未入库；官方套件与判卷器是否纳入根 test 归后续节点决定。

### 剩余细项（11 项）

**S5.6 完整门禁与 CI（5 项）**

| 子项 | 做什么 | 完成判据 | 状态与证据（2026-12-16） |
| --- | --- | --- | --- |
| S5.6.1 格式清理 | 3 个已跟踪文件过 prettier：`examples/playground-server/tests/policy.test.ts`、`packages/nexus-server/test/agent/access.test.ts`、`packages/nexus-server/test/api/sse-backpressure.test.ts` | 工作区 `format:check` 除未提交的 WIP 文件外 exit 0 | 已完成。三个文件去掉空白、逗号、括号、分号后与改动前逐字相同；工作区 `format:check` 只剩未提交的 `docs/architecture-visual.html` 与 `scripts/quality-report.mjs` |
| S5.6.2 CI 步骤 | `.github/workflows/ci.yml` 在 build 之后增加 `format:check` 与 `release:check`；按 GitHub 安全加固指南收紧：令牌只给 `contents: read`，三个动作固定到完整提交 SHA（checkout v4.4.0、pnpm/action-setup v4.3.0、setup-node v4.4.0）；另加 `timeout-minutes: 15` 与取消同分支上一轮的 `concurrency` | 本地按 CI 顺序执行全 exit 0 | 本地已过：干净克隆叠加 S5.6.1 的文件后，按 install → build → format:check → release:check → typecheck → lint → test 执行，全 exit 0。远端结果待推送后读取（S5.6.5） |
| S5.6.3 根测试稳定性 | 根 `pnpm test` 连续运行 3 次 | 3 次均 exit 0；出现并发偶发失败则定位并修复 | 已完成。`8f866be` 的全新克隆里根 test 连续 3 次 exit 0，每次 1272 项 |
| S5.6.4 全新克隆 | 对含 S5 改动的提交克隆到仓外：`pnpm install --frozen-lockfile` → build → typecheck → lint → test → format → 产物检查 | 全部 exit 0；记录测试总数与 conformance 数字 | 进行中。`8f866be` 的全新克隆：install、build、typecheck、lint、release:check exit 0；format exit 1，差的正是 S5.6.1 的 3 个文件。测试 1272 项，conformance 用例 14 项通过。待含 S5.6 改动的提交推送后在新提交上复跑 |
| S5.6.5 远端 CI | 推送后读取该提交的 check-runs | 结论为 success；未通过则修复后再推 | 进行中。`8f866be` 的 check-runs：`verify` 为 success（13 步，约 1.4 分钟，旧工作流）。新工作流的结果待推送后读取 |

**S5.7 报告、升级说明与发行结论（6 项）**

| 子项 | 做什么 | 完成判据 |
| --- | --- | --- |
| S5.7.1 阶段报告 | `docs/tasks/S5-ACCEPTANCE.md`：范围、命令与退出码、测试分布、conformance、仓外验收矩阵、浏览器记录、限制 | 每条结论对应实际执行记录 |
| S5.7.2 支持子集与限制 | 首发支持的协议子集、运行环境（Node 24、React ≥18、ESM、fetch/SSE）与未支持项 | 在 README 与报告中声明，指向 SPEC §1 |
| S5.7.3 升级说明 | 根 `CHANGELOG.md`：alpha 的变更与升级说明，含 Provider/Surface 行为变更、Node 24 要求与依赖变化 | 覆盖从未发布的 workspace 状态迁到 alpha 所需的全部改动 |
| S5.7.4 发行元数据 | 仓库目前没有 LICENSE 文件，五个 manifest 也都没有 `license` 字段。补根 `LICENSE`，四包补 `license`、`repository`、`author`；检查器新增对应规则 | 打包 manifest 含上述字段；许可类型待定 |
| S5.7.5 文档收口 | README 状态；CURRENT 收敛为 S5 验收摘要与未解决事项；DESIGN/SPEC/ARCHITECTURE 现状句同步 | 无过期现状描述；本地链接可达 |
| S5.7.6 alpha 结论 | 按 PRD §5.2 门禁逐条对照，给出就绪或未就绪及依据 | 结论不超出实际证据；公开发布不属于实施步骤 |

### 已定做法与前置

**已按默认做法实施（S5.2）**：

- source map：alpha 不发布。
- core 移除 `zustand`，成为零运行时依赖的包。
- `koa` 作为 server 的可选 peer（运行时）；它的类型包 `@types/koa`、`@types/koa__router` 是 server 的正式依赖（S5.3.4 更正时补上）。

**待定**：许可类型（S5.7.4）；是否公开 alpha（S5.7.6，含翻转 `private`、定版本号、publish）；S5.4 对测发现的处置，是否在 alpha 前处理见下——是否提供不依赖 Koa 的 SSE 发送器（慢消费保护与背压）、是否公开请求体读取、会话是否需要“忘记 surface”的入口、done 丢失后的恢复是否由服务端提供完整视图。

已关闭的待定：action 请求 envelope 的解析已作为公开入口（`parseNexusActionRequest`，S5.4.6）；骨架样式的减少动效与特指度按最佳实践实施（DESIGN D13，S5.5）。

**前置**：

- Node 24（`.nvmrc`）。每单元完成即报告；评审与 commit/push 不在实施步骤内。
- 与未提交 WIP 的交界：S5.6 会改 CI 配置，动手前重读文件；根 `package.json` 的 `engines` 与 `test`/`test:release`/`release:check`/`fixture:install` 脚本已随 S5 改动，与 `report:quality` 相邻，提交时在同一处改动里；core 的 src/测试 WIP 不在后续单元的改动范围内。
- 非 Koa 的 HTTP 宿主接 client 的 action 请求时，信封解析用 server 根入口的 `parseNexusActionRequest`（S5.4.6 已公开，与 Koa 路由同一份校验）；请求体读取、SSE 帧写出、断开即取消与输出背压仍是宿主自己的责任，参照 `fixtures/sdk-install/src/server/http.ts`。
- 全仓 `format:check` 现有 5 处失败：3 处已跟踪文件由 S5.6.1 清理；`docs/architecture-visual.html`、`scripts/quality-report.mjs` 是未提交的 WIP，不进入全新克隆，但会让工作区全仓格式检查失败，处置待定。另有 6 个已跟踪文件在 HEAD 处格式不合格（core 的 `src/buffer/index.ts`、`src/checks/safe-regex.ts` 与 4 个测试文件），当前被工作区未提交的格式化覆盖；全新克隆的格式门禁以这些改动已提交为前提。
- S5.6.4、S5.6.5 的全新克隆与远端 CI 证据依赖 S5 改动的提交与推送。

## 待办归属与暂缓项

只列未完成项；已解决问题不再重复挂账。S2 报告中的历史问题表不自动等于当前阶段新增承诺，具体实施以本计划和契约决策为准。

| 待办 | 归属与处置 |
| --- | --- |
| 浏览器兼容与远端 CI | 浏览器关键路径已于 2026-12-16 在最终产物上复跑，仓外安装于 2026-12-15 验证，见 S5.5、S5.3 交付摘要；未执行的浏览器与视口见 S5.5.4 支持矩阵；远端 CI 归 S5.6，不引用历史单测替代 |
| S5.4 对测发现 | SSE 慢消费保护只在 Koa 发送层、非 Koa 宿主需自行实现请求体读取与 SSE 写出、会话对已删 surface 保留跟踪、done 丢失后的恢复缺完整视图来源：已记入 S5.4 交付摘要，未改 SDK；是否在 alpha 前处理待定 |
| 全仓格式问题 | 3 处已跟踪文件由 S5.6 清理；HEAD 另有 6 处被工作区未提交的格式化覆盖，2 处为未提交 WIP，见 S5 前置 |
| 每消息全量组件重校验的增量优化 | 保持有界正确行为；优化暂缓，依据真实瓶颈决定 |
| 独立 Catalog 包、Vue、完整 v0.9/v1.0、分布式调度 | 非首发范围，暂缓 |

## 验证与文档维护

代码门禁遵循根 AGENTS.md：Node 24、相关单测/typecheck、根与相关包 lint、构建；跨包改动加根 test。core API 变更先构建 core 再跑 React 测试；安全/隔离/幂等声明须有证伪测试，显著或协议面变更须执行 SDK review。仓外、浏览器与 CI 结论只使用实际环境证据。

文档维护：当前阶段保留可执行细项；验收后收敛为交付摘要、最终证据入口及未解决事项，移除已完成拆分、重复修复日志和被取代快照。契约/结构/决策回到主链文档，阶段报告保存验收证据，过程由 Git 追溯，CURRENT 不追加会话流水账。
