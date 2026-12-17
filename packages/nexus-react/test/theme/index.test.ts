import { describe, expect, it } from 'vitest';
import { NEXUS_VARIABLES, themeVariables, token } from '../../src/theme/index';

/**
 * 主题变量（S6.6，DESIGN D18）。两件事各有证伪：
 * - `token` 钉住公开契约：变量名与默认值是宿主换肤的入口，改任何一个都是契约变更。
 * - `themeVariables` 钉住门控：Agent 带来的 primaryColor 只有 6 位十六进制才进入样式，
 *   其余键不写。每个非法值旁边都有只差一处的合法对照，避免「没到门控就被拒」的假阳性。
 */

/** 公开契约的期望值，手写在这里，不引用实现：变量名、令牌键、默认值。 */
const EXPECTED_TOKENS: ReadonlyArray<readonly [string, string, string]> = [
  ['--nexus-primary-color', 'primary', '#2563eb'],
  ['--nexus-on-primary-color', 'onPrimary', '#fff'],
  ['--nexus-primary-soft-color', 'primarySoft', 'rgba(37, 99, 235, 0.16)'],
  ['--nexus-text-color', 'text', '#444'],
  ['--nexus-muted-color', 'muted', '#666'],
  ['--nexus-border-color', 'border', '#e3e3e3'],
  ['--nexus-control-border-color', 'controlBorder', '#ccc'],
  ['--nexus-surface-color', 'surface', '#fff'],
  ['--nexus-neutral-fill-color', 'neutralFill', '#f3f4f6'],
  ['--nexus-error-color', 'error', '#dc2626'],
  ['--nexus-card-shadow', 'cardShadow', '0 1px 4px rgba(0,0,0,0.06)'],
];

const EXPECTED_VARIABLES: Record<string, string> = Object.fromEntries(
  EXPECTED_TOKENS.map(([name, , fallback]) => [name, fallback]),
);

const keysOf = (value: object) => Object.keys(value).sort();

describe('token：变量名与默认值只有一份', () => {
  it('变量名与默认值是约定的 11 个，改名或改默认值即契约变更', () => {
    expect(NEXUS_VARIABLES).toEqual(EXPECTED_VARIABLES);
  });

  it('每个令牌都是带默认值的 var() 引用，且与 NEXUS_VARIABLES 同源', () => {
    expect(keysOf(token)).toEqual(EXPECTED_TOKENS.map(([, key]) => key).sort());
    for (const [name, key, fallback] of EXPECTED_TOKENS) {
      expect((token as Record<string, string>)[key], name).toBe(`var(${name}, ${fallback})`);
    }
    expect(Object.isFrozen(token)).toBe(true);
  });
});

describe('themeVariables：primaryColor 换算成根节点上的变量', () => {
  it('合法的 6 位十六进制换算出主色、主色上的文字色与主色浅底', () => {
    expect(themeVariables({ primaryColor: '#0f766e' })).toEqual({
      '--nexus-primary-color': '#0f766e',
      '--nexus-on-primary-color': '#ffffff',
      '--nexus-primary-soft-color': 'rgba(15, 118, 110, 0.16)',
    });
    expect(themeVariables({ primaryColor: '#ABCDEF' })).toEqual({
      '--nexus-primary-color': '#ABCDEF',
      '--nexus-on-primary-color': '#111827',
      '--nexus-primary-soft-color': 'rgba(171, 205, 239, 0.16)',
    });
  });

  it('默认主色换算出的浅底与令牌的默认值一致：带不带主题，#2563eb 的样子相同', () => {
    expect(themeVariables({ primaryColor: '#2563eb' })['--nexus-primary-soft-color']).toBe(
      EXPECTED_VARIABLES['--nexus-primary-soft-color'],
    );
    expect(themeVariables({ primaryColor: '#2563eb' })['--nexus-on-primary-color']).toBe('#ffffff');
  });

  it('主色上的文字色按对比度选：偏深配白，偏浅配深', () => {
    const onPrimary = (primaryColor: string) =>
      themeVariables({ primaryColor })['--nexus-on-primary-color'];
    expect(onPrimary('#2563eb')).toBe('#ffffff');
    expect(onPrimary('#0f766e')).toBe('#ffffff');
    expect(onPrimary('#000000')).toBe('#ffffff');
    expect(onPrimary('#ffffff')).toBe('#111827');
    expect(onPrimary('#ffff00')).toBe('#111827');
    // 偏浅的蓝：白字对比度 3.3:1，深字 5.3:1。
    expect(onPrimary('#4a90d9')).toBe('#111827');
  });

  it('分界点两侧：灰度 123 配白，124 配深（阈值由亮度决定，不是写死的名单）', () => {
    expect(themeVariables({ primaryColor: '#7b7b7b' })['--nexus-on-primary-color']).toBe('#ffffff');
    expect(themeVariables({ primaryColor: '#7c7c7c' })['--nexus-on-primary-color']).toBe('#111827');
  });

  const invalidValues: Array<[string, unknown]> = [
    ['颜色名', 'red'],
    ['3 位十六进制', '#fff'],
    ['少一位', '#0f766'],
    ['多一位', '#0f766ee'],
    ['带分号与大括号', '#0f766e;}'],
    ['带 url()', 'url(https://evil.example/x.png)'],
    ['前后空白', ' #0f766e'],
    ['数字', 123],
    ['空串', ''],
    ['null', null],
    ['对象', { toString: () => '#0f766e' }],
  ];

  for (const [label, value] of invalidValues) {
    it(`不合法的 primaryColor（${label}）当作没有主题，一个变量都不写`, () => {
      const variables = themeVariables({ primaryColor: value });
      expect(keysOf(variables)).toEqual([]);
    });
  }

  it('对照：同一形状的主题把值换成合法颜色就生效（上面各例不是被别的条件挡住的）', () => {
    for (const [label] of invalidValues) {
      expect(keysOf(themeVariables({ primaryColor: '#0f766e', note: label }))).toHaveLength(3);
    }
  });

  const missingThemes: Array<[string, unknown]> = [
    ['undefined', undefined],
    ['null', null],
    ['字符串', '#0f766e'],
    ['数字', 42],
    ['空对象', {}],
    ['数组', []],
    ['只有别的键', { iconUrl: 'https://x/y.png', agentDisplayName: 'Bot' }],
  ];
  for (const [label, value] of missingThemes) {
    it(`没有可用 primaryColor 的 theme（${label}）返回空结果`, () => {
      expect(keysOf(themeVariables(value))).toEqual([]);
    });
  }

  it('primaryColor 必须是自有属性，原型上的不算', () => {
    const inherited = Object.create({ primaryColor: '#0f766e' }) as object;
    expect(keysOf(themeVariables(inherited))).toEqual([]);
    const own = Object.assign(Object.create({ primaryColor: '#ffffff' }), {
      primaryColor: '#0f766e',
    });
    expect(themeVariables(own)['--nexus-primary-color']).toBe('#0f766e');
  });

  it('只写 primaryColor 换算出的三个变量：iconUrl、agentDisplayName 与自定义键不进样式', () => {
    const variables = themeVariables({
      primaryColor: '#0f766e',
      iconUrl: 'https://agent.example/logo.png',
      agentDisplayName: '审批助手',
      surfaceColor: '#000000',
      '--nexus-border-color': 'red',
    });
    expect(keysOf(variables)).toEqual([
      '--nexus-on-primary-color',
      '--nexus-primary-color',
      '--nexus-primary-soft-color',
    ]);
  });

  it('结果冻结且按 theme 对象复用，供 useSyncExternalStore 判断快照未变', () => {
    const theme = { primaryColor: '#0f766e' };
    const first = themeVariables(theme);
    expect(Object.isFrozen(first)).toBe(true);
    expect(themeVariables(theme)).toBe(first);
    expect(themeVariables(undefined)).toBe(themeVariables(undefined));
  });
});
