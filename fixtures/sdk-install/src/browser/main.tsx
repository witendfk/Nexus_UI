/**
 * 页面入口：用 Web Crypto 复算两个宿主 Catalog 的契约 hash，建会话，渲染宿主页面。
 */
import { createRoot } from 'react-dom/client';
import { getCatalogContractHashInput } from '@nexus-ui/core';
import { injectNexusStyle } from '@nexus-ui/react';
import { hostCatalogs } from '../shared/catalog.js';
import { HostPage } from './host.js';
import { createHostSession } from './session.js';

// 标准组件的样式由宿主显式选择注入；宿主自定义组件的样式由宿主自己负责。
injectNexusStyle();

/** 与服务端同源：core 公开的规范化载荷 + Web Crypto，摘要值与 server 的契约 hash 一致。 */
async function contractHash(catalogId: string): Promise<string> {
  const catalog = hostCatalogs.find((item) => item.catalogId === catalogId);
  if (catalog === undefined) throw new Error(`未知的 Catalog：${catalogId}`);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(getCatalogContractHashInput(catalog)),
  );
  return `sha256:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

async function bootstrap(): Promise<void> {
  const catalogHashes = new Map<string, string>();
  for (const catalog of hostCatalogs)
    catalogHashes.set(catalog.catalogId, await contractHash(catalog.catalogId));
  const { session, runLog } = createHostSession({
    endpoints: { generate: '/api/a2ui/generate', event: '/api/a2ui/event' },
    catalogHashes,
    catalogs: hostCatalogs,
  });
  createRoot(document.getElementById('root')!).render(
    <HostPage session={session} runLog={runLog} />,
  );
}

void bootstrap();
