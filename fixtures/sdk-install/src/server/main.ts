/**
 * 服务入口：启动原生 http 服务（非 Koa 路径），把实际监听端口打印出来。
 */
import { createHostServer } from './http.js';

const port = Number(process.env.PORT ?? 4180);
const { server } = createHostServer();
server.listen(port, '127.0.0.1', () => {
  const address = server.address();
  process.stdout.write(
    `${JSON.stringify({ listening: typeof address === 'object' && address ? address.port : port })}\n`,
  );
});
