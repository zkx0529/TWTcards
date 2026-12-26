// 纯数据层：演示数据的唯一事实来源。
//
// 这个文件被前端（src/lib/seed.ts）与后端（api-server/db.mjs）同时引用，
// 因此必须保持「纯函数 + 无浏览器依赖」，且所有相对导入都要带 .ts 扩展名，
// 以便 Node 22 直接加载（类型剥离）时能正确解析。
import type { IAppState } from './types.ts';
import { hashSecret } from './credentials.ts';

export const APP_STATE_VERSION = 1;

export interface ISeedCredentials {
  username: string;
  password: string;
  paymentPin: string;
}

export interface ISeedOptions {
  /** 管理员初始登录密码；不传则随机生成（服务端打印一次）。 */
  adminPassword?: string;
  /** 演示账号初始登录密码；不传则随机生成（与管理员不同）。 */
  demoPassword?: string;
  /** 种子账号支付密码（6 位数字）；不传则随机生成。 */
  paymentPin?: string;
}

function randomText(length: number): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
}

function randomPin(): string {
  const bytes = new Uint32Array(1);
  globalThis.crypto.getRandomValues(bytes);
  return String(bytes[0] % 1000000).padStart(6, '0');
}

/**
 * 生成种子状态并返回初始凭证。
 *
 * 安全要求：源码里不写死任何口令。未通过环境变量注入时，
 * 管理员与演示账号各随机生成登录密码、共用一个随机支付密码，
 * 由服务端在首次灌库/重置时打印一次，之后只能改密、无法找回。
 */
export function createSeedStateWithCredentials(options: ISeedOptions = {}): {
  state: IAppState;
  credentials: ISeedCredentials[];
} {
  const now = new Date().toISOString();
  const adminPassword = options.adminPassword || randomText(16);
  const demoPassword = options.demoPassword || randomText(16);
  const paymentPin = options.paymentPin || randomPin();
  const pinHash = hashSecret(paymentPin);
  const credentials: ISeedCredentials[] = [
    { username: 'admin', password: adminPassword, paymentPin },
    { username: 'test_vip7', password: demoPassword, paymentPin },
    { username: 'seller_v0', password: demoPassword, paymentPin },
    { username: 'seller_v7', password: demoPassword, paymentPin },
    { username: 'buyer_v5', password: demoPassword, paymentPin },
  ];
  const state: IAppState = {
    version: APP_STATE_VERSION,
    currentUserId: '',
    users: [
      {
        id: 'u-admin',
        username: 'admin',
        email: 'admin@twt.local',
        role: 'admin',
        vip: 7,
        tb: 999999999,
        avatarText: '管',
        loginPasswordHash: hashSecret(adminPassword),
        paymentPinHash: pinHash,
        createdAt: now,
      },
      {
        id: 'u-test',
        username: 'test_vip7',
        email: 'test_vip7@twt.local',
        role: 'user',
        vip: 7,
        tb: 999999999,
        avatarText: 'TE',
        loginPasswordHash: hashSecret(demoPassword),
        paymentPinHash: pinHash,
        createdAt: now,
      },
      {
        id: 'u-seller0',
        username: 'seller_v0',
        email: 'seller0@twt.local',
        role: 'user',
        vip: 0,
        tb: 15000,
        avatarText: 'V0',
        loginPasswordHash: hashSecret(demoPassword),
        paymentPinHash: pinHash,
        createdAt: now,
      },
      {
        id: 'u-seller7',
        username: 'seller_v7',
        email: 'seller7@twt.local',
        role: 'user',
        vip: 7,
        tb: 1200000,
        avatarText: 'V7',
        loginPasswordHash: hashSecret(demoPassword),
        paymentPinHash: pinHash,
        createdAt: now,
      },
      {
        id: 'u-buyer',
        username: 'buyer_v5',
        email: 'buyer5@twt.local',
        role: 'user',
        vip: 5,
        tb: 500000,
        avatarText: 'B5',
        loginPasswordHash: hashSecret(demoPassword),
        paymentPinHash: pinHash,
        createdAt: now,
      },
    ],
    series: [
      { id: 's-anniv', name: '2025周年庆', year: '2025' },
      { id: 's-404', name: '404', year: '2025' },
      { id: 's-found', name: 'TWT创始系列', year: '2025' },
    ],
    trades: [
      {
        id: 't-1',
        code: 'TWT20260510196624',
        sellerId: 'u-seller0',
        seriesId: 's-anniv',
        cardCode: '1',
        ability: 143,
        advance: 1,
        enhance: 2,
        breakLevel: 1,
        specials: [],
        addons: ['back'],
        faceValue: 16000,
        price: 95000,
        expectedReceive: 38000,
        delivery: 'official',
        status: 'on_sale',
        createdAt: '2026-05-10T13:48:00.000Z',
      },
      {
        id: 't-2',
        code: 'TWT20260510196625',
        sellerId: 'u-seller7',
        seriesId: 's-404',
        cardCode: '38',
        ability: 148,
        advance: 15,
        enhance: 20,
        breakLevel: 8,
        specials: [],
        addons: ['only1', 'signature', 'shape3d', 'back'],
        faceValue: 74643,
        price: 447500,
        expectedReceive: 402750,
        delivery: 'official',
        status: 'on_sale',
        createdAt: '2026-05-11T08:30:00.000Z',
      },
      {
        id: 't-3',
        code: 'TWT20260510196626',
        sellerId: 'u-seller0',
        seriesId: 's-anniv',
        cardCode: '16',
        ability: 146,
        advance: 8,
        enhance: 8,
        breakLevel: 3,
        specials: [],
        addons: ['only1', 'back'],
        faceValue: 36420,
        price: 60000,
        expectedReceive: 24000,
        delivery: 'seller',
        contact: '微信：TWT-trade-16',
        status: 'on_sale',
        createdAt: '2026-05-12T02:10:00.000Z',
      },
      {
        id: 't-4',
        code: 'TWT20260510196627',
        sellerId: 'u-seller7',
        seriesId: 's-found',
        cardCode: '38',
        ability: 145,
        advance: 10,
        enhance: 10,
        breakLevel: 8,
        specials: [],
        addons: [],
        // 与公示规则一致：145 能力值 + 进阶10 + 强化10 + 突破8 = 26,000 TB（此前手写成 1000，与计算器矛盾）。
        faceValue: 26000,
        price: 6000,
        expectedReceive: 5400,
        delivery: 'official',
        status: 'on_sale',
        createdAt: '2026-05-13T09:00:00.000Z',
      },
    ],
    shopCategories: [{ id: 'c-pack', name: '卡包', sortOrder: 1, createdAt: now }],
    shopItems: [
      {
        id: 'i-city',
        categoryId: 'c-pack',
        name: '曼城联名包1张（特价购买）',
        description: '购买至尊包后可特价购买',
        price: 19999,
        stock: 998,
        minVip: 0,
        needDeliveryCode: true,
        // 限购数量口径与前置商品激活是两个独立维度：
        // 累计限购 99 件，同时必须先买够 1 件「至尊精选包」才能下单。
        limitType: 'total',
        limitCount: 99,
        unlockItemId: 'i-premium',
        unlockMinQuantity: 1,
        offShelfDate: null,
        createdAt: now,
      },
      {
        id: 'i-premium',
        categoryId: 'c-pack',
        name: '至尊精选包',
        description: '1张146+至尊精选人员包',
        price: 50000,
        stock: 998,
        minVip: 0,
        needDeliveryCode: true,
        limitType: 'total',
        limitCount: 99,
        offShelfDate: null,
        createdAt: now,
      },
      {
        id: 'i-basic-sale',
        categoryId: 'c-pack',
        name: '基础人员卡包（特价）',
        description: '特价20张141-146基础人员卡',
        price: 150000,
        stock: 999,
        minVip: 0,
        needDeliveryCode: true,
        limitType: 'total',
        limitCount: 1,
        offShelfDate: null,
        createdAt: now,
      },
      {
        id: 'i-basic',
        categoryId: 'c-pack',
        name: '基础人员卡包',
        description: '20张141-146基础人员卡',
        price: 200000,
        stock: 998,
        minVip: 0,
        needDeliveryCode: true,
        limitType: 'total',
        limitCount: 99,
        offShelfDate: null,
        createdAt: now,
      },
    ],
    orders: [],
    auctions: [],
    bids: [],
    mails: [
      {
        id: 'm-welcome',
        toUserId: 'u-test',
        from: '系统',
        title: '欢迎来到 TWTcards 单机版',
        body: '本机演示数据已载入。交易、商城、拍卖、订单、邮箱、后台数据均保存在本机 SQLite 数据库。',
        read: false,
        createdAt: now,
      },
    ],
  };
  return { state, credentials };
}

export function createSeedState(options: ISeedOptions = {}): IAppState {
  return createSeedStateWithCredentials(options).state;
}

const STATE_COLLECTIONS = [
  'users',
  'series',
  'trades',
  'shopCategories',
  'shopItems',
  'orders',
  'auctions',
  'bids',
  'mails',
] as const;

/**
 * 校验一份状态是否结构完整。任何不合法的数据都不得进入数据库。
 * 前端加载本地缓存时也复用这个判断，避免把损坏的数据写回服务端。
 */
export function isValidAppState(value: unknown): value is IAppState {
  if (!value || typeof value !== 'object') return false;
  const parsed = value as Record<string, unknown>;
  if (parsed.version !== APP_STATE_VERSION) return false;
  if (!Array.isArray(parsed.users) || parsed.users.length === 0) return false;
  return STATE_COLLECTIONS.every((key) => Array.isArray(parsed[key]));
}
