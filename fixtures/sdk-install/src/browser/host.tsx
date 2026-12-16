/**
 * 宿主的页面：`@nexus-ui/client` 管理会话，`@nexus-ui/react` 只负责把 surface 放进
 * 宿主自己的布局。布局、自定义组件怎么渲染、何时生成与删除 surface 都是宿主的决定。
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ChangeEvent, ReactElement, ReactNode } from 'react';
import { toDisplayString } from '@nexus-ui/core';
import type { ClientSession } from '@nexus-ui/client';
import type { HostStatus, RunLog } from './session.js';
import { A2UIProvider, A2UISurface, standardRenderMap } from '@nexus-ui/react';
import type { RenderContext, RenderMap } from '@nexus-ui/react';
import { NOTE_CATALOG_ID, TRACKER_CATALOG_ID } from '../shared/catalog.js';

const cardStyle = {
  border: '1px solid #cbd5e1',
  borderRadius: 8,
  padding: 16,
  display: 'grid',
  gap: 10,
  backgroundColor: '#fff',
} as const;
const fieldStyle = { display: 'grid', gap: 4, fontSize: 14 } as const;
const mutedStyle = { margin: 0, color: '#475569', fontSize: 14 } as const;
const triggerStyle = {
  justifySelf: 'start',
  border: '1px dashed #0f766e',
  borderRadius: 8,
  padding: '10px 14px',
  cursor: 'pointer',
  fontSize: 14,
  backgroundColor: '#f0fdfa',
} as const;

interface FieldProps {
  id: string;
  surfaceId: string;
  value: unknown;
  setInputValue: RenderContext['setInputValue'];
}

interface TextFieldProps extends FieldProps {
  property: string;
  label: string;
  testId: string;
}

function NumberField({
  id,
  surfaceId,
  value,
  property,
  label,
  testId,
  setInputValue,
}: TextFieldProps) {
  return (
    <label style={fieldStyle}>
      {label}
      <input
        data-testid={testId}
        type="number"
        value={typeof value === 'number' ? value : ''}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          if (event.target.value === '') return;
          // 只上报用户新值；整数与范围由 SDK 按宿主 Catalog 的声明校验，拒绝时不写回。
          setInputValue(id, surfaceId, property, Number(event.target.value));
        }}
      />
    </label>
  );
}

function ToggleField({
  id,
  surfaceId,
  value,
  property,
  label,
  testId,
  setInputValue,
}: TextFieldProps) {
  return (
    <label style={fieldStyle}>
      <input
        data-testid={testId}
        type="checkbox"
        checked={value === true}
        onChange={(event: ChangeEvent<HTMLInputElement>) =>
          setInputValue(id, surfaceId, property, event.target.checked)
        }
      />
      {label}
    </label>
  );
}

function Banner({
  title,
  detail,
  testId,
  children,
}: {
  title: unknown;
  detail: unknown;
  testId: string;
  children?: ReactNode[];
}) {
  return (
    <section style={cardStyle} data-testid={testId}>
      <h2 style={{ margin: 0, fontSize: 17 }}>{toDisplayString(title)}</h2>
      <p style={mutedStyle} data-testid={`${testId}-detail`}>
        {toDisplayString(detail)}
      </p>
      {children}
    </section>
  );
}

interface TriggerProps {
  label: string;
  testId: string;
  actionsEnabled: boolean;
  onActivate: () => void;
  children?: ReactNode[];
}

/** 自定义 action 触发器：不是 SDK 的 Button，鼠标与键盘都经同一个出口。 */
function Trigger({ label, testId, actionsEnabled, onActivate, children }: TriggerProps) {
  return (
    <button
      data-testid={testId}
      type="button"
      style={{ ...triggerStyle, opacity: actionsEnabled ? 1 : 0.5 }}
      disabled={!actionsEnabled}
      aria-label={label}
      onClick={onActivate}
    >
      {children?.length === 0 || children === undefined ? label : children}
    </button>
  );
}

/** 宿主自定义组件的 React 映射；Column/Text 沿用 SDK 的标准渲染。 */
export const hostRenderMap: RenderMap = {
  ...standardRenderMap,
  FeedbackSummary: (vnode, children) => (
    <Banner key={vnode.id} title={vnode.props.title} detail={vnode.props.note} testId="summary">
      {children}
    </Banner>
  ),
  ProgressBanner: (vnode, children) => (
    <Banner key={vnode.id} title={vnode.props.headline} detail={vnode.props.detail} testId="banner">
      {children}
    </Banner>
  ),
  ScoreDial: (vnode, _children, context) => (
    <NumberField
      key={vnode.id}
      id={vnode.id}
      surfaceId={vnode.surfaceId}
      value={vnode.props.score}
      property="score"
      label="评分（0-100 整数）"
      testId="score"
      setInputValue={context.setInputValue}
    />
  ),
  PinnedToggle: (vnode, _children, context) => (
    <ToggleField
      key={vnode.id}
      id={vnode.id}
      surfaceId={vnode.surfaceId}
      value={vnode.props.pinned}
      property="pinned"
      label="置顶本次反馈"
      testId="pinned"
      setInputValue={context.setInputValue}
    />
  ),
  Stepper: (vnode, _children, context) => (
    <NumberField
      key={vnode.id}
      id={vnode.id}
      surfaceId={vnode.surfaceId}
      value={vnode.props.step}
      property="step"
      label="步数（1-10 整数）"
      testId="step"
      setInputValue={context.setInputValue}
    />
  ),
  SubmitCard: (vnode, children, context) => (
    <Trigger
      key={vnode.id}
      label="记录反馈"
      testId="record"
      actionsEnabled={context.actionsEnabled !== false}
      onActivate={() => context.triggerAction(vnode.id, vnode.surfaceId)}
    >
      {children}
    </Trigger>
  ),
  CommitChip: (vnode, children, context) => (
    <Trigger
      key={vnode.id}
      label="推进一步"
      testId="advance"
      actionsEnabled={context.actionsEnabled !== false}
      onActivate={() => context.triggerAction(vnode.id, vnode.surfaceId)}
    >
      {children}
    </Trigger>
  ),
};

function statusText(status: HostStatus): string {
  if ('state' in status) return status.state;
  return status.status === 'committed'
    ? status.status
    : `${status.status}：${'reason' in status ? status.reason : ''}`;
}

const CATALOG_TITLES: ReadonlyMap<string, string> = new Map([
  [NOTE_CATALOG_ID, '反馈面'],
  [TRACKER_CATALOG_ID, '进度面'],
]);

interface SurfaceSectionProps {
  session: ClientSession;
  surfaceId: string;
  title: string;
  onRemoved(surfaceId: string): void;
}

/**
 * 宿主布局里的一个 surface。surface 被删除（宿主受控删除 `removeSurfaceView`）时，
 * runtime 把它的渲染根置为 null 并通知订阅者；宿主据此把它从自己的布局里摘掉。
 */
function SurfaceSection({
  session,
  surfaceId,
  title,
  onRemoved,
}: SurfaceSectionProps): ReactElement {
  useEffect(
    () =>
      session.runtime.subscribeSurfaceRender(surfaceId, (root) => {
        if (root === null) onRemoved(surfaceId);
      }),
    [session, surfaceId, onRemoved],
  );
  return (
    <section
      data-surface={surfaceId}
      style={{ border: '2px solid #0f766e', borderRadius: 10, padding: 12 }}
    >
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, fontSize: 15 }}>{title}</h2>
        <button
          type="button"
          data-testid={`remove-${surfaceId}`}
          onClick={() => session.runtime.removeSurfaceView(surfaceId)}
        >
          删除
        </button>
      </header>
      <A2UISurface surfaceId={surfaceId} />
    </section>
  );
}

export interface HostPageProps {
  session: ClientSession;
  runLog: RunLog;
}

export function HostPage({ session, runLog }: HostPageProps): ReactElement {
  // 挂载哪些 surface 由宿主自己掌握：会话对删除的 surface 仍保留跟踪（用来门控动作），
  // 所以不能把 session.surfaces() 直接当作当前布局；删除只经渲染订阅的 null 通知得知，
  // 摘掉的要记住，否则下一次会话通知会把它加回来。
  const [mounted, setMounted] = useState<ReadonlyMap<string, string>>(() => new Map());
  const removed = useRef(new Set<string>());
  const status = useSyncExternalStore(runLog.subscribe, runLog.get, runLog.get);
  useEffect(
    () =>
      session.subscribe(() =>
        setMounted((current) => {
          const next = new Map(current);
          for (const surface of session.surfaces()) {
            if (!next.has(surface.surfaceId) && !removed.current.has(surface.surfaceId))
              next.set(surface.surfaceId, surface.surfaceId);
          }
          return next.size === current.size ? current : next;
        }),
      ),
    [session],
  );
  const onRemoved = useCallback((surfaceId: string) => {
    removed.current.add(surfaceId);
    setMounted((current) => {
      if (!current.has(surfaceId)) return current;
      const next = new Map(current);
      next.delete(surfaceId);
      return next;
    });
  }, []);

  const generate = (catalogId: string): void => {
    const title = CATALOG_TITLES.get(catalogId) ?? catalogId;
    runLog.set({ state: `生成中：${title}` });
    void session.generate({ catalogId }).then(
      (result) => {
        if (result.status === 'committed')
          setMounted((current) =>
            current.has(result.surfaceId) ? new Map(current).set(result.surfaceId, title) : current,
          );
        runLog.set(result);
      },
      (error) =>
        runLog.set({
          state: `生成异常：${error instanceof Error ? error.message : String(error)}`,
        }),
    );
  };

  return (
    <A2UIProvider runtime={session.runtime} renderMap={hostRenderMap}>
      <main
        style={{
          fontFamily: 'system-ui, sans-serif',
          maxWidth: 960,
          margin: '0 auto',
          padding: 24,
        }}
      >
        <h1>Nexus SDK 安装夹具</h1>
        <div role="toolbar" style={{ display: 'flex', gap: 12 }}>
          <button type="button" onClick={() => generate(NOTE_CATALOG_ID)}>
            生成反馈面
          </button>
          <button type="button" onClick={() => generate(TRACKER_CATALOG_ID)}>
            生成进度面
          </button>
        </div>
        <p data-testid="status">{statusText(status)}</p>
        <div
          style={{
            display: 'grid',
            gap: 16,
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            marginTop: 12,
          }}
        >
          {[...mounted].map(([surfaceId, title]) => (
            <SurfaceSection
              key={surfaceId}
              session={session}
              surfaceId={surfaceId}
              title={title}
              onRemoved={onRemoved}
            />
          ))}
        </div>
      </main>
    </A2UIProvider>
  );
}
