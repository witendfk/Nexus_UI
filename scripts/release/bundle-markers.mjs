/**
 * Nexus UI —— 浏览器产物的包内容判读（S5.3.4）。
 *
 * 仓外项目用 Vite 打包后回答两个问题：
 * 1. 装进项目的 core/client/react 是否真的进了浏览器产物；
 * 2. 只能在 Node 里运行的 server 包有没有被打进页面。
 *
 * 标记是产物里的字符串字面量（压缩不改写字符串）。判读前先核对标记仍然存在于已安装包的
 * dist，且不出现在其他前端包里——标记过期或不唯一时显式报出，不因标记本身失效而空转通过。
 */

/** 每个前端包的 dist 独有、其他前端包没有的字符串。 */
export const FRONTEND_MARKERS = {
  core: 'X-Nexus-Run-Id',
  client: 'start.runId 与响应头不一致',
  react: 'nexus-react-style',
};
/** 只存在于 server dist 的字符串：出现在浏览器产物里即说明 Node 专用包被打进了页面。 */
export const SERVER_ONLY_MARKER = 'GENERATE_ACCESS_NOT_CONFIGURED';

/**
 * @param {object} options
 * @param {string} options.bundleText 浏览器产物（全部 JS 拼接）。
 * @param {(shortName: string) => string | undefined} options.packageTextOf 已安装包的 dist JS 文本。
 * @returns {string[]} 问题描述；空数组即通过。
 */
export function bundleProblems({ bundleText, packageTextOf }) {
  const problems = [];
  const distText = Object.fromEntries(
    [...Object.keys(FRONTEND_MARKERS), 'server'].map((name) => [name, packageTextOf(name) ?? '']),
  );
  for (const [shortName, marker] of Object.entries(FRONTEND_MARKERS)) {
    if (!distText[shortName].includes(marker)) {
      problems.push(
        `标记表过期：已安装的 @nexus-ui/${shortName} 产物里没有 ${JSON.stringify(marker)}`,
      );
      continue;
    }
    const elsewhere = Object.keys(FRONTEND_MARKERS).filter(
      (name) => name !== shortName && distText[name].includes(marker),
    );
    if (elsewhere.length > 0) {
      problems.push(
        `标记不唯一：${JSON.stringify(marker)} 也出现在 ${elsewhere.map((name) => `@nexus-ui/${name}`).join('、')} 的产物里，不能证明 @nexus-ui/${shortName} 已打进页面`,
      );
      continue;
    }
    if (!bundleText.includes(marker)) {
      problems.push(
        `浏览器产物缺少 @nexus-ui/${shortName} 的内容（未出现 ${JSON.stringify(marker)}）`,
      );
    }
  }
  if (!distText.server.includes(SERVER_ONLY_MARKER)) {
    problems.push(
      `标记表过期：已安装的 @nexus-ui/server 产物里没有 ${JSON.stringify(SERVER_ONLY_MARKER)}`,
    );
  } else if (bundleText.includes(SERVER_ONLY_MARKER)) {
    problems.push(
      `浏览器产物打进了 @nexus-ui/server（出现 ${JSON.stringify(SERVER_ONLY_MARKER)}）`,
    );
  }
  return problems;
}
