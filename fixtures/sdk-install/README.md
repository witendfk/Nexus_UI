# sdk-install —— 仓外安装夹具模板

模拟一个宿主自己的 React + Node 项目，用来回答一个问题：**别人能不能在仓库之外把 SDK 装上并用起来。**

- 只依赖四个本地 tarball（`file:` 依赖）与公开根入口，没有 workspace 链接，也没有任何 `packages/` 路径。
- 包间依赖（client/react/server → core）经 `pnpm.overrides` 指向同一个本地 tarball；`.npmrc` 把 `@nexus-ui` scope 指到一个连不上的地址，安装过程中只要出现该 scope 的 registry 请求，安装就以 `ERR_PNPM_META_FETCH_FAIL` 失败（pnpm 自带重试，约 70 秒后报错），不会悄悄解析到别处。
- 类型检查跑两遍：`tsconfig.json`（NodeNext，Node 服务的消费方式）与 `tsconfig.bundler.json`（Bundler，Vite 工程常见的解析方式），都关着 `skipLibCheck`——开着时依赖里缺类型不会报错，仓外宿主一引用就红。

`__TARBALL_*__`、`__PNPM_VERSION__` 占位符由运行器替换为当次打包的文件名与仓库声明的 pnpm 版本；本目录自身不是 workspace 包，不参与根 `pnpm -r` 脚本。

## 组成

| 位置 | 作用 |
| --- | --- |
| `src/shared/catalog.ts`、`host.ts` | 宿主自己的两个互不相关的 Catalog（反馈面、进度面），以及装配：生成源、action handler、可写路径白名单、访问准入。`HostStandIn` 是业务替身，记下 handler 收到的权威参数和“已经发生的业务副作用” |
| `src/server/http.ts` | 原生 http + `createAgentRuntime` + `createAgentHttpHandlers`（非 Koa 路径）：静态页面、生成与 action 接口、五个查询接口。运行接口的请求语义与 SSE 治理、查询接口的判定都来自 SDK 的处理器，与 Koa 路由是同一份实现；宿主只做路径分派与错误兜底 |
| `src/server/stream.ts`、`in-process-transport.ts` | Session v1 事件 → SSE 帧（进程内 transport 用）；以及不经 HTTP、直接交给宿主 runtime 的 transport |
| `src/server/koa-app.ts` | 同一份装配接到 Koa（`AgentAdapter` + `createAgentRouter`），只用于对测 |
| `src/browser/session.ts` | 会话装配：浏览器端注入宿主 Catalog，把 action 出口接到页面状态。页面入口和测试共用这一个工厂 |
| `src/browser/host.tsx`、`main.tsx` | 宿主页面与入口：自定义组件、输入、action 触发器；挂载哪些 surface 由宿主自己掌握 |

## 运行

仓库根目录（Node 24）：

```sh
pnpm fixture:install            # 构建 → 打包 → 仓外安装 → 类型检查 → Vite 构建 → 夹具用例 → 启动并核对
pnpm fixture:install --keep     # 额外保留生成的项目目录，便于排查
```

运行器是 `scripts/release/run-install-fixture.mjs`。生成的项目放在 `~/.cache/nexus-ui/install-fixture/` 下（环境变量 `NEXUS_FIXTURE_HOME` 可改），用完即删，`--keep` 时保留。不放系统临时目录：macOS 的 `dirhelper` 按访问时间清理 `/var/folders` 下的文件，pnpm 硬链接带着 store 的旧访问时间，刚装好的 `node_modules` 会被它掏空。排查时可直接复用已保留的项目：

```sh
pnpm exec node scripts/release/run-install-fixture.mjs --reuse <保留的项目目录>
```

运行器只认确实执行并通过的用例（读 TAP 汇总行），并逐个核对宿主注册的每个 Catalog 各一次生成的完整流。

## 夹具用例

`test/` 下的用例随 `pnpm fixture:install` 在仓外、只经公开入口执行：页面用例在 jsdom 里渲染真实的宿主页面，网络是到夹具服务的真实 HTTP。

| 文件 | 覆盖 |
| --- | --- |
| `surfaces.test.tsx` | 自有 Catalog 全链路、双 surface、两个 Catalog 同一套机制 |
| `falsify.test.ts` | 九类证伪清单与 guarded Agent 流的生命周期边界，每类先有合法对照 |
| `failure.test.tsx` | 失败语义：已发生的业务副作用不被重放或回滚 |
| `neutrality.test.ts` | 业务中立：三个 Catalog 跑同一张检查表，业务词不触发特例 |
| `parity.test.ts` | Koa 与原生 http 两个公开入口对测（含慢消费：停读的客户端在两条路径上都让运行失败且不提交；查询接口：done 没有送达时经 HTTP 确认提交事实、未配置 read 准入时都是 403）；transport 可替换 |

写用例时的三条约定：

- **断言不要直接比较页面上的 DOM 元素。** 已挂载的元素带着 React 的 fiber 属性，严格断言失败时 Node 为它生成错误信息会把堆撑爆，进程直接被杀——表现为“测试挂起几十秒后什么都没报”。判断“元素不在”就比较数量或布尔值。
- **页面里未捕获的异常要让用例失败。** 事件处理器里抛出的错只会表现为“页面没反应”；`setupPage` 在用例结束时核对页面控制台没有报错。
- **等页面变化用 `waitFor`。** React 在 act 回调返回后才刷新排队的更新，把整个等待包进一个 act 会永远等不到。

## 接入要点

这几条在夹具里都实际踩过，SDK 的行为是对的，是宿主容易漏的装配：

- 浏览器端的 runtime 必须注入宿主自己的 Catalog（`runtimeOptions.catalogRegistry`）。不注入时输入写回一律返回 `false`，页面表现为“输入不生效”。
- SDK 不自动接管 action 出口：宿主在创建 runtime 时把 `onAction` 接到 `session.action`。
- 挂载哪些 surface 由宿主自己掌握。会话对删除的 surface 仍保留跟踪（用来门控动作），不能把 `session.surfaces()` 直接当作布局；删除要经 `runtime.subscribeSurfaceRender` 收到 `null` 得知。
- `surfaceRevision` 是 runtime 级单调序列，不是每个 surface 各自计数。
- 客户端 action `context` 只能带 `paramSchema` 里声明的键，值以服务端重算为准。
- handler 的 `updateDataModel` 不带 `path` 时整体替换该 surface 的 dataModel（v0.9 语义；SPEC：根替换以 handler 的完整新模型为准）。要保留的字段必须回显，或改用具体 `path` 只改一处，否则漏掉的字段绑定取不到值，页面上显示为空。
- 不用 Koa 的宿主把运行接口交给 `createAgentHttpHandlers({ runtime })`，不要自己拼 SSE：请求体上限与超时、拒绝文案与状态码、背压、慢消费期限、断连取消都在处理器里，与 Koa 路由是同一份实现。自己写 `write` 循环又不看返回值时，慢客户端会让输出无界缓冲并照常提交。
- 处理器只在占用响应之前 reject（入队或占用本身抛错），宿主在 `catch` 里回 5xx 即可；占用之后的流式失败（慢消费、断连）由 SDK 收尾，处理器返回的 Promise 已经落定。
