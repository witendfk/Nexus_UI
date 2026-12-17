// 确定性 SDK 验收载体；仅消费公开根入口，不作为业务宿主或 HTTP 服务实现。
import { useEffect, useLayoutEffect, useReducer, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  A2UIRuntime,
  CatalogRegistry,
  getCatalogContractHashInput,
  standardCatalogComponentDeclarations,
} from '@nexus-ui/core';
import type { CatalogDefinition, SurfaceViewSnapshot } from '@nexus-ui/core';
import { createClientSession } from '@nexus-ui/client';
import type { ClientSession, SessionTransport, SseFrame } from '@nexus-ui/client';
import { A2UIProvider, A2UISurface, A2UIPreview, standardRenderMap } from '@nexus-ui/react';
import type { RenderMap } from '@nexus-ui/react';
import './style.css';

const catalogId = 'https://example.com/catalogs/browser-acceptance/v1';
const standard = standardCatalogComponentDeclarations();
const catalog: CatalogDefinition = {
  catalogId,
  components: {
    ...standard,
    FixtureInput: { ...standard.TextField, inputs: { value: { type: 'string', maxLength: 200 } } },
    FixtureAction: standard.Button,
  },
  actions: [
    {
      name: 'apply',
      sources: ['FixtureAction'],
      paramSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
  ],
};
const renderMap: RenderMap = {
  ...standardRenderMap,
  FixtureInput: standardRenderMap.TextField,
  FixtureAction: standardRenderMap.Button,
};

type Mode = 'normal' | 'eof' | 'unknown' | 'hold';
function createFixture(hash: string) {
  let mode: Mode = 'normal';
  let notify = () => {};
  let sequence = 0;
  let opens = 0;
  let closes = 0;
  const pending = new Set<() => void>();
  const requests: unknown[] = [];
  const revisions = new Map<string, number>();
  const frame = (event: string, data: unknown): SseFrame => ({ event, data: JSON.stringify(data) });
  const transport: SessionTransport = {
    async open(request) {
      const body = request.body as {
        message?: string | { action: { surfaceId: string } };
        nexus?: { inputs?: Array<{ value: unknown }> };
      };
      const action = typeof body.message === 'object' ? body.message.action : undefined;
      const surfaceId = action?.surfaceId ?? String(body.message);
      const runId = `browser-${++sequence}`;
      const currentMode = mode;
      const identity = {
        sessionVersion: 1,
        runId,
        surfaceId,
        catalogId,
        contractVersion: 2,
        catalogHash: hash,
      };
      const revision = (revisions.get(surfaceId) ?? 0) + 1;
      const value = action
        ? String(body.nexus?.inputs?.[0]?.value ?? 'unchanged').toUpperCase()
        : `${surfaceId} initial`;
      requests.push(structuredClone(request.body));
      opens++;
      let closed = false;
      let unblock: (() => void) | undefined;
      const gate =
        currentMode === 'hold'
          ? new Promise<void>((resolve) => {
              unblock = resolve;
              pending.add(resolve);
            })
          : undefined;
      const close = () => {
        if (closed) return;
        closed = true;
        closes++;
        request.signal?.removeEventListener('abort', close);
        unblock?.();
        if (unblock) pending.delete(unblock);
        notify();
      };
      request.signal?.addEventListener('abort', close, { once: true });
      if (request.signal?.aborted) close();
      notify();
      return {
        runIdHeader: runId,
        close,
        frames: (async function* () {
          if (closed) return;
          yield frame('start', { type: 'start', ...identity });
          const messages: unknown[] = action
            ? []
            : [
                { version: 'v0.9', createSurface: { surfaceId, catalogId } },
                {
                  version: 'v0.9',
                  updateComponents: {
                    surfaceId,
                    components: [
                      { id: 'root', component: 'Column', children: ['field', 'submit'] },
                      {
                        id: 'field',
                        component: 'FixtureInput',
                        label: '验收输入',
                        value: { path: '/value' },
                        validationRegexp: '^[A-Z].*',
                      },
                      {
                        id: 'submit',
                        component: 'FixtureAction',
                        child: 'label',
                        action: { event: { name: 'apply', context: {} } },
                      },
                      { id: 'label', component: 'Text', text: '应用输入' },
                    ],
                  },
                },
              ];
          messages.push({
            version: 'v0.9',
            updateDataModel: { surfaceId, value: { value } },
          });
          for (const message of messages) {
            if (closed) return;
            yield frame('message', message);
          }
          if (gate) await gate;
          if (closed || currentMode === 'eof') return;
          if (currentMode === 'unknown') {
            yield frame('error', {
              type: 'error',
              ...identity,
              code: 'RUN_COMMIT_UNKNOWN',
              message: '确定性 unknown 反例；不代表业务失败',
              commitState: 'unknown',
            });
            return;
          }
          revisions.set(surfaceId, revision);
          yield frame('done', { ...identity, surfaceRevision: revision });
        })(),
      };
    },
  };
  const session: ClientSession = createClientSession({
    endpoints: { generate: 'fixture:generate', event: 'fixture:action' },
    catalogHashes: new Map([[catalogId, hash]]),
    runtimeOptions: {
      catalogRegistry: new CatalogRegistry([catalog]),
      onAction: (event) => {
        void session.action(event);
      },
    },
    transport,
  });
  return {
    session,
    observe(listener: () => void) {
      notify = listener;
      const unsubscribe = session.subscribe(listener);
      return () => {
        notify = () => {};
        unsubscribe();
      };
    },
    setMode(value: Mode) {
      mode = value;
    },
    finish() {
      for (const resolve of pending) resolve();
    },
    diagnostics() {
      return { opens, closes, active: opens - closes, requests };
    },
  };
}

// ── 主题（S6.6，DESIGN D18）─────────────────────────────────────────────────
// 宿主在自己的样式里给 SDK 的 CSS 变量赋值；Agent 在 createSurface.theme 里带的
// primaryColor 由 SDK 写在 surface 根节点上。这里把浏览器计算后的颜色与期望逐项比对：
// jsdom 不解析 var()，换肤是否真的生效只能在真实浏览器里看。

interface ThemeCase {
  id: string;
  title: string;
  theme?: Record<string, unknown>;
  /** 宿主在祖先元素上用 CSS 设了变量。 */
  hostBrand?: boolean;
  /** 宿主已用 allowAgentTheme 授权：只有这时 Agent 的 primaryColor 才生效（DESIGN D18）。 */
  granted?: boolean;
  /** 祖先元素是暗色宿主（深色底、浅色文字）。 */
  darkHost?: boolean;
  /** 期望值按规则手写：主色、主色上的文字色、主色浅底。 */
  primary: string;
  onPrimary: string;
  soft: string;
}

const DEFAULT_PRIMARY = 'rgb(37, 99, 235)';
const DEFAULT_SOFT = 'rgba(37, 99, 235, 0.16)';
const TEAL = 'rgb(15, 118, 110)';
const HOST_PRIMARY = 'rgb(180, 83, 9)';

const THEME_CASES: ThemeCase[] = [
  {
    id: 'theme-default',
    title: '没有主题',
    primary: DEFAULT_PRIMARY,
    onPrimary: 'rgb(255, 255, 255)',
    soft: DEFAULT_SOFT,
  },
  {
    id: 'theme-teal',
    title: '授权后：Agent 主题 #0f766e',
    theme: { primaryColor: '#0f766e' },
    granted: true,
    primary: TEAL,
    onPrimary: 'rgb(255, 255, 255)',
    soft: 'rgba(15, 118, 110, 0.16)',
  },
  {
    id: 'theme-light',
    title: '授权后：Agent 主题 #4a90d9（偏浅，文字换深色）',
    theme: { primaryColor: '#4a90d9' },
    granted: true,
    primary: 'rgb(74, 144, 217)',
    onPrimary: 'rgb(17, 24, 39)',
    soft: 'rgba(74, 144, 217, 0.16)',
  },
  {
    id: 'theme-host',
    title: '宿主在 CSS 里设变量',
    hostBrand: true,
    primary: HOST_PRIMARY,
    onPrimary: 'rgb(255, 255, 255)',
    soft: 'rgba(180, 83, 9, 0.16)',
  },
  {
    id: 'theme-host-agent-ungranted',
    title: '宿主变量 + 未授权的 Agent 主题：宿主说了算',
    theme: { primaryColor: '#0f766e' },
    hostBrand: true,
    primary: HOST_PRIMARY,
    onPrimary: 'rgb(255, 255, 255)',
    soft: 'rgba(180, 83, 9, 0.16)',
  },
  {
    id: 'theme-host-agent',
    title: '宿主变量 + 授权后的 Agent 主题',
    theme: { primaryColor: '#0f766e' },
    hostBrand: true,
    granted: true,
    primary: TEAL,
    onPrimary: 'rgb(255, 255, 255)',
    soft: 'rgba(15, 118, 110, 0.16)',
  },
  {
    id: 'theme-agent-ungranted',
    title: '未授权的 Agent 主题：按默认外观，根节点不写 style',
    theme: { primaryColor: '#0f766e' },
    primary: DEFAULT_PRIMARY,
    onPrimary: 'rgb(255, 255, 255)',
    soft: DEFAULT_SOFT,
  },
  {
    id: 'theme-invalid',
    title: '授权后不合法的 primaryColor（渲染层不写）',
    theme: { primaryColor: 'red' },
    granted: true,
    primary: DEFAULT_PRIMARY,
    onPrimary: 'rgb(255, 255, 255)',
    soft: DEFAULT_SOFT,
  },
  {
    id: 'theme-dark-host',
    title: '暗色宿主：卡内文字仍是深色，可读',
    darkHost: true,
    primary: DEFAULT_PRIMARY,
    onPrimary: 'rgb(255, 255, 255)',
    soft: DEFAULT_SOFT,
  },
];

function themeView(surfaceId: string, theme?: Record<string, unknown>): SurfaceViewSnapshot {
  return {
    surfaceId,
    catalogId,
    components: [
      {
        id: 'root',
        component: 'Column',
        children: ['caption', 'card', 'primary', 'name', 'picks', 'score', 'tabs'],
      },
      { id: 'caption', component: 'Text', text: '说明文字', variant: 'caption' },
      { id: 'card', component: 'Card', child: 'card-text' },
      { id: 'card-text', component: 'Text', text: '卡片内容' },
      // Catalog 只允许 apply 挂在 FixtureAction 上；输入控件的 value 必须是 { path } 绑定。
      {
        id: 'primary',
        component: 'FixtureAction',
        child: 'primary-label',
        variant: 'primary',
        action: { event: { name: 'apply', context: {} } },
      },
      { id: 'primary-label', component: 'Text', text: '主按钮' },
      { id: 'name', component: 'TextField', label: '名称', value: { path: '/name' } },
      {
        id: 'picks',
        component: 'ChoicePicker',
        label: '标签',
        options: [
          { label: '甲', value: 'a' },
          { label: '乙', value: 'b' },
        ],
        value: { path: '/picks' },
      },
      {
        id: 'score',
        component: 'Slider',
        label: '分数',
        min: 0,
        max: 10,
        value: { path: '/score' },
      },
      {
        id: 'tabs',
        component: 'Tabs',
        tabs: [
          { title: '甲', child: 'tab-a' },
          { title: '乙', child: 'tab-b' },
        ],
      },
      { id: 'tab-a', component: 'Text', text: '第一页' },
      { id: 'tab-b', component: 'Text', text: '第二页' },
    ],
    dataModel: { name: '', picks: ['a'], score: 3 },
    ...(theme === undefined ? {} : { theme }),
  };
}

function computed(element: Element | null, property: string): string {
  return element === null ? '(元素不存在)' : getComputedStyle(element).getPropertyValue(property);
}

/** 读浏览器计算后的样式，与手写的期望值逐项比对。 */
function measureThemes(): { lines: string[]; pass: number; total: number } {
  const lines: string[] = [];
  let pass = 0;
  let total = 0;
  const check = (title: string, label: string, expected: string, actual: string) => {
    total += 1;
    const ok = expected === actual;
    if (ok) pass += 1;
    lines.push(
      `${ok ? '一致' : '不一致'} | ${title} | ${label} | 期望 ${expected} | 实际 ${actual}`,
    );
  };
  for (const item of THEME_CASES) {
    const root = document.querySelector(`.nexus-surface[data-surface-id="${item.id}"]`);
    const buttons = Array.from(root?.querySelectorAll('button') ?? []);
    const tabs = buttons.filter((button) => button.getAttribute('role') === 'tab');
    const options = buttons.filter((button) => button.hasAttribute('aria-pressed'));
    const actions = buttons.filter((button) => !tabs.includes(button) && !options.includes(button));
    const selected =
      options.find((button) => button.getAttribute('aria-pressed') === 'true') ?? null;
    const activeTab = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') ?? null;
    const range = root?.querySelector('input[type="range"]') ?? null;
    check(item.title, '主按钮背景', item.primary, computed(actions[0] ?? null, 'background-color'));
    check(item.title, '主按钮文字', item.onPrimary, computed(actions[0] ?? null, 'color'));
    check(item.title, '选中项背景', item.soft, computed(selected, 'background-color'));
    check(item.title, '选中项边框', item.primary, computed(selected, 'border-top-color'));
    check(item.title, '滑块强调色', item.primary, computed(range, 'accent-color'));
    check(item.title, '标签页下划线', item.primary, computed(activeTab, 'border-bottom-color'));
    if (item.theme !== undefined && item.granted !== true) {
      const inline = Array.from(root?.getAttribute('style')?.split(';') ?? []).filter((part) =>
        part.includes('--nexus-'),
      );
      check(item.title, '根节点上的主题变量', '0 个', `${inline.length} 个`);
    }
  }
  // 暗色宿主：祖先把文字设成浅色，卡片的底色与文字颜色都来自令牌，卡内文字不跟着宿主变浅。
  const dark = document.querySelector('.host-dark');
  const darkCard = dark?.querySelector('[style*="--nexus-card-shadow"]') ?? null;
  const darkCardText = darkCard?.querySelector('p') ?? null;
  check(
    '暗色宿主',
    '宿主文字是浅色（前提）',
    'rgb(226, 232, 240)',
    computed(dark?.querySelector('figcaption') ?? null, 'color'),
  );
  check('暗色宿主', '卡片底色', 'rgb(255, 255, 255)', computed(darkCard, 'background-color'));
  check('暗色宿主', '卡内正文文字', 'rgb(68, 68, 68)', computed(darkCardText, 'color'));
  const base = document.querySelector('.nexus-surface[data-surface-id="theme-default"]');
  const card = base?.querySelector('[style*="--nexus-card-shadow"]') ?? null;
  const shared: Array<[string, string, Element | null]> = [
    ['输入框边框', 'rgb(204, 204, 204)', base?.querySelector('input[type="text"]') ?? null],
    ['卡片底色', 'rgb(255, 255, 255)', card],
    ['卡片边框', 'rgb(227, 227, 227)', card],
    ['卡片阴影', 'rgba(0, 0, 0, 0.06) 0px 1px 4px 0px', card],
    [
      '说明文字',
      'rgb(102, 102, 102)',
      base?.querySelector('[style*="--nexus-muted-color"]') ?? null,
    ],
  ];
  const properties = [
    'border-top-color',
    'background-color',
    'border-top-color',
    'box-shadow',
    'color',
  ];
  shared.forEach(([label, expected, element], index) => {
    check('默认外观（没有主题）', label, expected, computed(element, properties[index]));
  });
  return { lines, pass, total };
}

function ThemePanel() {
  const [runtime] = useState(() => {
    const created = new A2UIRuntime({ catalogRegistry: new CatalogRegistry([catalog]) });
    for (const item of THEME_CASES) created.restoreSurfaceView(themeView(item.id, item.theme));
    return created;
  });
  const [report, setReport] = useState<{ lines: string[]; pass: number; total: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    setReport(measureThemes());
  }, []);
  return (
    <section aria-label="主题核对">
      <h2>主题核对</h2>
      <p role="status">
        {report ? `浏览器计算后的颜色 ${report.pass}/${report.total} 项与期望一致` : '核对中'}
      </p>
      {(
        [
          ['宿主没有授权：Agent 的主色不生效', false],
          ['宿主用 allowAgentTheme 授权后', true],
        ] as Array<[string, boolean]>
      ).map(([caption, allowAgentTheme]) => (
        <A2UIProvider
          key={String(allowAgentTheme)}
          runtime={runtime}
          renderMap={{ ...renderMap }}
          allowAgentTheme={allowAgentTheme}
        >
          <h3>{caption}</h3>
          <div className="theme-grid">
            {THEME_CASES.filter((item) => (item.granted === true) === allowAgentTheme).map(
              (item) => (
                <figure
                  key={item.id}
                  className={[item.hostBrand ? 'host-brand' : '', item.darkHost ? 'host-dark' : '']
                    .filter(Boolean)
                    .join(' ')}
                >
                  <figcaption>{item.title}</figcaption>
                  <A2UISurface surfaceId={item.id} />
                </figure>
              ),
            )}
          </div>
        </A2UIProvider>
      ))}
      <details open>
        <summary>主题计算结果</summary>
        <pre aria-label="主题计算结果">{report ? report.lines.join('\n') : ''}</pre>
      </details>
    </section>
  );
}

function App({ hash }: { hash: string }) {
  const [fixture] = useState(() => createFixture(hash));
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [message, setMessage] = useState('就绪');
  const [mounted, setMounted] = useState(true);
  const [renders, setRenders] = useState(0);
  const { session } = fixture;
  useEffect(() => {
    const stop = fixture.observe(refresh);
    return () => {
      stop();
      session.dispose();
    };
  }, [fixture, session]);
  const generate = async (surfaceId: string) => {
    const result = await session.generate({ catalogId, message: surfaceId });
    setMessage(`生成 ${surfaceId}: ${result.status}`);
  };
  const recover = (surfaceId: string, invalid: boolean) => {
    const fixed = session.getCommittedSurface(surfaceId);
    if (!fixed) return;
    try {
      const input = invalid
        ? {
            ...structuredClone(fixed),
            commit: { ...fixed.commit, catalogHash: `sha256:${'0'.repeat(64)}` },
          }
        : structuredClone(fixed);
      setMessage(`恢复 ${surfaceId}: ${session.recover(input).status}`);
    } catch {
      setMessage(`恢复 ${surfaceId}: rejected`);
    }
  };
  return (
    <main>
      <header>
        <h1>Nexus SDK 浏览器验收</h1>
        <p>宿主布局 · 自定义输入/action · 双 surface · 确定性 transport</p>
      </header>
      <aside aria-label="宿主控制区">
        <label>
          响应场景
          <select
            defaultValue="normal"
            onChange={(event) => fixture.setMode(event.target.value as Mode)}
          >
            <option value="normal">正常提交</option>
            <option value="hold">挂起终态</option>
            <option value="eof">缺失 done</option>
            <option value="unknown">提交未知</option>
          </select>
        </label>
        <button onClick={() => fixture.finish()}>交付终态</button>
        <button onClick={() => session.cancel()}>取消运行</button>
        <button onClick={() => setRenders(renders + 1)}>父组件重渲 {renders}</button>
        <button onClick={() => setMounted(!mounted)}>
          {mounted ? '卸载视图' : '重新挂载视图'}
        </button>
        <a href="/">重置验收夹具</a>
        <p role="status">{message}</p>
      </aside>
      {mounted && (
        <A2UIProvider runtime={session.runtime} renderMap={{ ...renderMap }}>
          <div className="surfaces">
            {['A', 'B'].map((id) => {
              const state = session.getSurface(id);
              return (
                <section key={id} aria-label={`Surface ${id}`}>
                  <h2>Surface {id}</h2>
                  <button disabled={state !== undefined} onClick={() => void generate(id)}>
                    生成 {id}
                  </button>
                  <button onClick={() => recover(id, true)}>非法恢复 {id}</button>
                  <button onClick={() => recover(id, false)}>恢复 {id}</button>
                  <button
                    onClick={() => {
                      session.runtime.removeSurfaceView(id);
                      refresh();
                    }}
                  >
                    删除 {id}
                  </button>
                  <p role={state?.phase === 'desync' ? 'alert' : 'status'}>
                    {state
                      ? `${state.phase} · revision ${state.baseline?.surfaceRevision ?? 0} · action ${state.actionOpen ? 'open' : 'closed'}${state.blockReason ? ` · ${state.blockReason}` : ''}`
                      : '无视图'}
                  </p>
                  <A2UISurface surfaceId={id} actionsEnabled={state?.actionOpen ?? false} />
                  {state?.preview && <A2UIPreview view={state.preview} renderMap={renderMap} />}
                </section>
              );
            })}
          </div>
        </A2UIProvider>
      )}
      <ThemePanel />
      <details open>
        <summary>公开契约观测：请求 / 资源</summary>
        <pre aria-label="请求与资源">{JSON.stringify(fixture.diagnostics(), null, 2)}</pre>
      </details>
    </main>
  );
}

async function boot() {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(getCatalogContractHashInput(catalog)),
  );
  const hash = `sha256:${Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('')}`;
  createRoot(document.getElementById('root')!).render(<App hash={hash} />);
}
void boot();
