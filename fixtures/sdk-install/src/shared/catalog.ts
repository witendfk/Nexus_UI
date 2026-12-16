import type { CatalogDefinition } from '@nexus-ui/core';

/**
 * 宿主自己的两个 Catalog，互不相关、命名也互不借用：
 * - note：展示摘要 + 两个自定义输入 + 自定义 action 触发器；
 * - tracker：另一套展示/输入/action，用来证明同一机制不依赖某个具体 Catalog。
 *
 * 两个都没有声明 SDK 的标准 Button：标准名字未在宿主 Catalog 注册时同样要被拒。
 * 组件 schema 只约束形状，取值含义与文案属宿主。
 */
export const NOTE_CATALOG_ID = 'https://example.com/catalogs/install-fixture/note/v1';
export const NOTE_ACTION = 'record';
export const TRACKER_CATALOG_ID = 'https://example.com/catalogs/install-fixture/tracker/v1';
export const TRACKER_ACTION = 'advance';

const SCORE = { type: 'integer', minimum: 0, maximum: 100 } as const;
const STEP = { type: 'integer', minimum: 1, maximum: 10 } as const;

const noteCatalog: CatalogDefinition = {
  catalogId: NOTE_CATALOG_ID,
  components: {
    Column: { schema: { type: 'object' } },
    Text: { schema: { type: 'object' } },
    FeedbackSummary: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'note'],
        properties: {
          title: { type: 'string', dynamic: 'required' },
          note: { type: 'string', dynamic: 'required' },
        },
      },
      origin: 'host-extension',
    },
    ScoreDial: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['score'],
        properties: {
          score: { dynamic: 'required', ...SCORE },
          label: { type: 'string', dynamic: 'allowed' },
        },
      },
      // 自定义输入：inputs 的键就是可写属性的属性名，值是允许写入的 schema。
      inputs: { score: SCORE },
      origin: 'host-extension',
    },
    PinnedToggle: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['pinned'],
        properties: { pinned: { type: 'boolean', dynamic: 'required' } },
      },
      inputs: { pinned: { type: 'boolean' } },
      origin: 'host-extension',
    },
    SubmitCard: {
      schema: { type: 'object' },
      action: { required: true },
      origin: 'host-extension',
    },
  },
  actions: [
    {
      name: NOTE_ACTION,
      sources: ['SubmitCard'],
      // 交给 handler 的参数形状；值由服务端按输入基础模型重算，客户端 context 不是权威值。
      paramSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['score', 'pinned'],
        properties: { score: SCORE, pinned: { type: 'boolean' } },
      },
    },
  ],
};

const trackerCatalog: CatalogDefinition = {
  catalogId: TRACKER_CATALOG_ID,
  components: {
    Column: { schema: { type: 'object' } },
    Text: { schema: { type: 'object' } },
    ProgressBanner: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['headline', 'detail'],
        properties: {
          headline: { type: 'string', dynamic: 'required' },
          detail: { type: 'string', dynamic: 'required' },
        },
      },
      origin: 'host-extension',
    },
    Stepper: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['step'],
        properties: {
          step: { dynamic: 'required', ...STEP },
          label: { type: 'string', dynamic: 'allowed' },
        },
      },
      inputs: { step: STEP },
      origin: 'host-extension',
    },
    CommitChip: {
      schema: { type: 'object' },
      action: { required: true },
      origin: 'host-extension',
    },
  },
  actions: [
    {
      name: TRACKER_ACTION,
      sources: ['CommitChip'],
      paramSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['step'],
        properties: { step: STEP },
      },
    },
  ],
};

export const hostCatalogs: readonly CatalogDefinition[] = [noteCatalog, trackerCatalog];

export const catalogById: ReadonlyMap<string, CatalogDefinition> = new Map(
  hostCatalogs.map((catalog) => [catalog.catalogId, catalog]),
);

/** 宿主可信装配：每个 Catalog 允许浏览器写入的数据路径白名单；不在表内的路径一律拒绝。 */
export const editablePathsByCatalog: ReadonlyMap<string, readonly string[]> = new Map([
  [NOTE_CATALOG_ID, ['/score', '/pinned']],
  [TRACKER_CATALOG_ID, ['/step']],
]);
