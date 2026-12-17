/**
 * @nexus-ui/react/theme —— 主题变量（DESIGN D18）。
 *
 * 标准组件的颜色与卡片阴影全部读 CSS 变量；变量名与默认值只在 `VARIABLES` 这一处定义。
 * 品牌归宿主：宿主在自己的样式里给这些变量赋值即可换肤——写在任意祖先元素上都行，
 * CSS 变量沿 DOM 继承，SDK 不注入任何样式规则去和宿主争层叠（同 D13 的零特指度口径）。
 *
 * Agent 在 `createSurface.theme` 里带的 `primaryColor` 是协议里的 surface 级主题参数。
 * 官方从 v0.8 的 `styles` 到 v0.9 的 `theme` 再到 v1.0 删掉 `theme`，方向是把布局与品牌
 * 分开；本仓按这个口径，它默认不生效，宿主用 `allowAgentTheme` 显式授权后才经
 * `themeVariables` 换算并写在 surface 根节点的行内样式上。只消费 `primaryColor`：它是
 * 官方 Basic Catalog 主题里唯一的颜色参数（主按钮、选中态等高亮）。`iconUrl`、
 * `agentDisplayName` 与宿主自定义参数是宿主界面外壳的数据，SDK 校验并保存在 surface
 * 视图里，不写进样式——其中 `iconUrl` 是 Agent 给出的 URL，加载与否归宿主的媒体 URL
 * 策略（D11）。
 */
import type { CSSProperties } from 'react';

/** 官方口径的 primaryColor：6 位十六进制（Basic Catalog theme schema 的 pattern）。 */
const PRIMARY_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
/** 主色浅底的透明度：叠在任意底色上都成立，暗色底上是更暗的同色，不与白色混。 */
const PRIMARY_SOFT_ALPHA = 0.16;
/** 主色上的两种文字色：按 WCAG 对比度取与主色相差更大的一个。 */
const ON_PRIMARY_LIGHT = '#ffffff';
const ON_PRIMARY_DARK = '#111827';

/** 变量名 → 默认值。`token` 由它生成，两者是同一份数据。 */
const VARIABLES = {
  /** 高亮：主按钮、无边框按钮文字、复选框与滑块的强调色、选中态边框、标签页下划线。 */
  primary: ['--nexus-primary-color', '#2563eb'],
  /** 主色上的文字。 */
  onPrimary: ['--nexus-on-primary-color', '#fff'],
  /** 主色的浅底：选中选项的背景。 */
  primarySoft: ['--nexus-primary-soft-color', 'rgba(37, 99, 235, 0.16)'],
  /** 正文与标签。 */
  text: ['--nexus-text-color', '#444'],
  /** 次要文字：未选中的标签页标题、说明文字。 */
  muted: ['--nexus-muted-color', '#666'],
  /** 容器与分隔线的边框：卡片、分隔线、默认按钮、标签页底线。 */
  border: ['--nexus-border-color', '#e3e3e3'],
  /** 表单控件的边框：输入框、可选项。 */
  controlBorder: ['--nexus-control-border-color', '#ccc'],
  /** 容器底色：卡片、可选项。 */
  surface: ['--nexus-surface-color', '#fff'],
  /** 中性填充：默认按钮、未选中的胶囊选项。 */
  neutralFill: ['--nexus-neutral-fill-color', '#f3f4f6'],
  /** 校验未通过：输入框边框与说明文字。 */
  error: ['--nexus-error-color', '#dc2626'],
  /** 卡片阴影。 */
  cardShadow: ['--nexus-card-shadow', '0 1px 4px rgba(0,0,0,0.06)'],
} as const;

function reference([name, fallback]: readonly string[]): string {
  return `var(${name}, ${fallback})`;
}

/** 变量名 → 默认值；文档与测试核对公开契约用。 */
export const NEXUS_VARIABLES: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.values(VARIABLES).map(([name, fallback]) => [name, fallback])),
);

/** 标准组件用的设计令牌：每项是带默认值的 `var()` 引用，宿主覆盖变量即生效。 */
export const token = Object.freeze(
  Object.fromEntries(Object.entries(VARIABLES).map(([key, entry]) => [key, reference(entry)])),
) as unknown as { readonly [K in keyof typeof VARIABLES]: string };

/** 由 `createSurface.theme` 换算出的变量；类型上可直接作 React 的 `style`。 */
export interface NexusThemeVariables extends CSSProperties {
  '--nexus-primary-color'?: string;
  '--nexus-on-primary-color'?: string;
  '--nexus-primary-soft-color'?: string;
}

const NONE: NexusThemeVariables = Object.freeze({});
const cache = new WeakMap<object, NexusThemeVariables>();

function toRgb(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

/** WCAG 相对亮度。 */
function luminance([r, g, b]: readonly [number, number, number]): number {
  const linear = (value: number) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** `ON_PRIMARY_DARK` 的相对亮度；白的是 1。 */
const DARK_LUMINANCE = luminance(toRgb(ON_PRIMARY_DARK));

/** WCAG 对比度：主色偏深配白字，偏浅配深字，取对比更大的一个。 */
function onPrimaryColor(rgb: readonly [number, number, number]): string {
  const value = luminance(rgb);
  const withLight = 1.05 / (value + 0.05);
  const withDark = (value + 0.05) / (DARK_LUMINANCE + 0.05);
  return withLight >= withDark ? ON_PRIMARY_LIGHT : ON_PRIMARY_DARK;
}

/**
 * 把 surface 的 `theme` 换算成写在根节点上的 CSS 变量。
 *
 * 门控在渲染层再做一次：Catalog 的 theme schema 由宿主声明，可能比官方的 pattern 宽
 * （例如只写 `type: string`），所以这里只接受 6 位十六进制，其余一律当作没有主题——
 * 不合法的值不会进入任何样式声明。同一个 theme 对象重复读取返回同一个结果，
 * 供 `useSyncExternalStore` 判断快照是否变化。
 */
export function themeVariables(theme: unknown): NexusThemeVariables {
  if (typeof theme !== 'object' || theme === null) return NONE;
  const hit = cache.get(theme);
  if (hit) return hit;
  const record = theme as Record<string, unknown>;
  const primary = Object.prototype.hasOwnProperty.call(record, 'primaryColor')
    ? record.primaryColor
    : undefined;
  if (typeof primary !== 'string' || !PRIMARY_COLOR_PATTERN.test(primary)) return NONE;
  const rgb = toRgb(primary);
  const variables: NexusThemeVariables = Object.freeze({
    '--nexus-primary-color': primary,
    '--nexus-on-primary-color': onPrimaryColor(rgb),
    '--nexus-primary-soft-color': `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${PRIMARY_SOFT_ALPHA})`,
  });
  cache.set(theme, variables);
  return variables;
}
