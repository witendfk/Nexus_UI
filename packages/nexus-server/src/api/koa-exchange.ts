import type Koa from 'koa';
import type { QueryExchange } from './query-handlers.js';

/**
 * Koa 路由的查询连接面（S6.5）：查询参数取原始 query string（重复键、空值的结论与
 * 原生 http 一致），JSON 响应经 `ctx.body` 写出，宿主 access 钩子拿到 Koa Context。
 */
export function koaQueryExchange(ctx: Koa.Context): QueryExchange {
  return {
    query: new URLSearchParams(ctx.querystring),
    origin: ctx.origin,
    context: ctx,
    sendJson: (status, body) => {
      ctx.status = status;
      ctx.body = body;
    },
  };
}
