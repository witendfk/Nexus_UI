import { CatalogRegistry, createCatalogPromptContract } from '@nexus-ui/core';
import type { CatalogDefinition } from '@nexus-ui/core';

import type { AgentAdapter } from '../agent/adapter.js';
import { SERVER_API_VERSION } from '../version.js';
import {
  createAgentOnboardingContract,
  type AgentOnboardingContractPayload,
} from './agent-onboarding.js';
import { CATALOG_CONTRACT_VERSION, createCatalogContractHash } from '../agent/catalog-contract.js';

export interface CatalogContractPayload {
  readonly serverApiVersion: 1;
  readonly kind: 'catalog-contract';
  readonly contractVersion: typeof CATALOG_CONTRACT_VERSION;
  readonly contractHash: string;
  readonly catalog: CatalogDefinition;
  readonly promptContract: string;
}

export interface PublishedCatalogSummary {
  readonly catalogId: string;
  readonly contractVersion: typeof CATALOG_CONTRACT_VERSION;
  readonly contractHash: string;
  readonly components: readonly string[];
  /** v2 声明数量；components 为组件名列表（对外摘要保持字符串数组）。 */
  readonly actions: readonly string[];
  readonly catalogContractUrl: string;
  readonly agentOnboardingUrl: string;
}

export interface PublishedCatalogsPayload {
  readonly serverApiVersion: 1;
  readonly kind: 'published-catalog-list';
  readonly catalogs: readonly PublishedCatalogSummary[];
}

export interface PublicationOptions {
  /** Catalogs the host explicitly publishes to external Agent developers. */
  readonly catalogContracts?: readonly CatalogDefinition[];
  /** Optional onboarding publication details; never inferred from adapter internals. */
  readonly agentOnboarding?: {
    rpcEndpoint?: string;
    verificationCommand?: string;
  };
}

/**
 * 已公开的 Catalog contract 与 onboarding contract，按 catalogId 索引。Koa 路由与
 * 不依赖 Koa 的处理器共用同一张表（S6.5）：公开内容、校验与错误只在这里装配一次。
 */
export interface PublishedContracts {
  readonly catalogs: ReadonlyMap<string, CatalogContractPayload>;
  readonly onboarding: ReadonlyMap<string, AgentOnboardingContractPayload>;
}

/**
 * S2.5.5：发布内容与执行契约一致。装配期先复制再校验，hash、prompt 与发布的
 * catalog 全部来自同一份独立副本——初始化后修改调用方对象不能造成内容/hash
 * 分裂。注册闸门复用 core 既有规则，不复制通用 schema 解释器。
 */
function buildPublishedCatalogContract(
  catalog: CatalogDefinition,
  adapter: AgentAdapter,
): CatalogContractPayload {
  const published = structuredClone(catalog);
  try {
    new CatalogRegistry([published]);
  } catch (error) {
    throw new Error(
      `公开 Catalog 未通过注册校验: ${published.catalogId} (${
        error instanceof Error ? error.message : String(error)
      })`,
    );
  }
  const actual = adapter.describeCatalog(published.catalogId);
  if (!actual || createCatalogContractHash(actual) !== createCatalogContractHash(published)) {
    throw new Error(`公开 Catalog 与 adapter 实际执行契约不一致: ${published.catalogId}`);
  }
  return {
    serverApiVersion: SERVER_API_VERSION,
    kind: 'catalog-contract',
    contractVersion: CATALOG_CONTRACT_VERSION,
    contractHash: createCatalogContractHash(published),
    catalog: published,
    promptContract: createCatalogPromptContract(published),
  };
}

/** 装配期的公开表；重复公开同一个 Catalog、与执行契约不一致都在装配时抛错。 */
export function publishContracts(
  adapter: AgentAdapter,
  options: PublicationOptions,
): PublishedContracts {
  const catalogs = new Map<string, CatalogContractPayload>();
  for (const catalog of options.catalogContracts ?? []) {
    const payload = buildPublishedCatalogContract(catalog, adapter);
    if (catalogs.has(payload.catalog.catalogId)) {
      throw new Error(`Catalog contract 重复公开: ${payload.catalog.catalogId}`);
    }
    catalogs.set(payload.catalog.catalogId, payload);
  }
  const onboarding = new Map<string, AgentOnboardingContractPayload>();
  for (const [catalogId, catalogContract] of catalogs) {
    onboarding.set(
      catalogId,
      createAgentOnboardingContract({
        catalogContract,
        rpcEndpoint: options.agentOnboarding?.rpcEndpoint,
        verificationCommand: options.agentOnboarding?.verificationCommand,
      }),
    );
  }
  return { catalogs, onboarding };
}
