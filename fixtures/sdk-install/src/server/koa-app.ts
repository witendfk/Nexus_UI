/**
 * 同一份宿主装配接到 Koa：`AgentAdapter` + SDK 的 `createAgentRouter`。
 * 与原生 http 服务（`./http.ts`）共用装配，用来对测两条路径的准入与提交结果。
 */
import Koa from 'koa';
import { AgentAdapter, createAgentRouter } from '@nexus-ui/server';
import { createHostAssembly } from '../shared/host.js';
import type { HostOptions } from '../shared/host.js';

export function createHostKoaApp(userOptions: HostOptions = {}): {
  app: Koa;
  assembly: ReturnType<typeof createHostAssembly>;
  adapter: AgentAdapter;
} {
  const assembly = createHostAssembly(userOptions);
  const adapter = new AgentAdapter(assembly.options);
  const app = new Koa();
  app.use(createAgentRouter({ adapter }).routes());
  return { app, assembly, adapter };
}
