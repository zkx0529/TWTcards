// 共享业务规则层（单一事实来源）。
//
// 这个文件同时被前端（src/state/AppProvider.tsx）与后端（api-server/domain.mjs）引用：
//   - 后端用 Node 22 的类型剥离直接加载本文件，保证校验规则只写一遍、不会前后端跑偏。
//   - 因此本文件必须是纯逻辑：不碰 DOM、不碰 window/localStorage、不使用 Node 专属 API。
//   - 所有相对导入必须带 .ts 扩展名，否则 Node 无法解析。
import type {
  IAppState,
  IAuction,
  IAuctionBid,
  ICardSeries,
  IOrder,
  IShopCategory,
  IShopItem,
  ITrade,
  IUser,
  IVerifyResult,
  ShopLimitType,
  VipLevel,
} from './types.ts';
import {
  addDays,
  calculateCardValue,
  cardTitle,
  checkinReward,
  isBanned,
  isValidCardCode,
  makeDeliveryCode,
  makeId,
  makeOrderCode,
  makeTradeCode,
  sellerReceive,
  SHOP_MAX_SINGLE_QUANTITY,
  shopLimitExceededText,
  todayLocalDate,
} from './twt.ts';
import { hashSecret, secretNeedsUpgrade, verifySecret } from './credentials.ts';

/** 命令类型：所有会改变后端数据的操作都在这里登记。 */
export type ICommandType =
  | 'register'
  | 'login'
  | 'setPaymentPin'
  | 'updateLoginPassword'
  | 'updateProfile'
  | 'checkIn'
  | 'createTrade'
  | 'updateTrade'
  | 'cancelTrade'
  | 'buyTrade'
  | 'payOrder'
  | 'createShopItem'
  | 'updateShopItem'
  | 'deleteShopItem'
  | 'addCategory'
  | 'updateCategory'
  | 'deleteCategory'
  | 'buyShopItem'
  | 'refundOrder'
  | 'createAuction'
  | 'placeBid'
  | 'settleAuction'
  | 'cancelAuction'
  | 'sendMail'
  | 'markAllMailRead'
  | 'markMailRead'
  | 'adminUpdateUser'
  | 'adminCreateUser'
  | 'adminDeleteUser'
  | 'adminBan'
  | 'adminUnban'
  | 'createSeries'
  | 'createSeriesBatch'
  | 'updateSeries'
  | 'deleteSeries'
  | 'verifyCode';

export interface ICommand {
  type: ICommandType;
  /** 会话用户 id：命令按「谁发起的」执行，服务端据此定位 currentUser。 */
  actorId: string;
  payload?: Record<string, unknown>;
}

export interface ICommandResult {
  ok: boolean;
  error?: string;
  /** 执行后的完整业务状态（不含会话态 currentUserId）。 */
  state: IAppState;
  /** 部分命令的附加返回值，例如核销结果、签到奖励。 */
  result?: unknown;
}

/** 实体集合名，与 IAppState 中的数组一一对应。 */
export const STATE_COLLECTIONS = [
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

export type IStateCollection = (typeof STATE_COLLECTIONS)[number];

export interface IEntityPatches {
  upsert: Record<string, unknown>[];
  remove: string[];
}

export type IPatchSet = Partial<Record<IStateCollection, IEntityPatches>>;

/** 从 state 中取出当前登录用户。 */
export function findCurrentUser(state: IAppState, actorId: string): IUser | undefined {
  return state.users.find((user) => user.id === actorId);
}

/** 拍卖的实时状态：结束时间已过但尚未结算时也算已结束。 */
export function getAuctionStatus(auction: IAuction): IAuction['status'] {
  if (auction.status === 'cancelled') return 'cancelled';
  if (auction.winnerId || new Date(auction.endAt).getTime() < Date.now()) return 'ended';
  if (new Date(auction.startAt).getTime() <= Date.now()) return 'active';
  return 'pending';
}

/**
 * 逾期未付款的订单会把买家封禁 7 天。
 * 服务端每次读取状态时应用一次，保证所有客户端看到的封禁状态一致。
 */
export function applyOverdueBans(state: IAppState): IAppState {
  const draft = structuredClone(state);
  const now = Date.now();
  draft.orders.forEach((order) => {
    if (order.status === 'unpaid' && order.dueAt && new Date(order.dueAt).getTime() < now) {
      const buyer = draft.users.find((user) => user.id === order.buyerId);
      if (buyer && !isBanned(buyer)) buyer.banUntil = addDays(order.dueAt, 7);
    }
  });
  return draft;
}

function addMail(
  draft: IAppState,
  toUserId: string,
  title: string,
  body: string,
  compensation = 0,
  from = '系统',
): void {
  const user = draft.users.find((item) => item.id === toUserId);
  if (user && compensation > 0) user.tb += compensation;
  draft.mails.unshift({
    id: makeId('m'),
    toUserId,
    from,
    title,
    body: compensation > 0 ? `${body}\n\nTB补偿：${compensation.toLocaleString('zh-CN')} TB（已入账）` : body,
    compensation: compensation > 0 ? compensation : undefined,
    read: false,
    createdAt: new Date().toISOString(),
  });
}

function validatePin(user: IUser, pin: string): string | null {
  if (!/^\d{6}$/.test(pin)) return '支付密码必须是 6 位数字';
  if (!user.paymentPinHash) return '请先在个人设置中设置 6 位支付密码';
  if (!verifySecret(pin, user.paymentPinHash)) return '支付密码错误';
  return null;
}


const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/;

/**
 * 图片 data URL 校验（服务端权威，前端共用同一规则）。
 * 只允许 png/jpeg/webp/gif（拒绝 svg），解码后不超过 5MB。
 * 空值表示未提供图片，返回 null；不合法返回错误文案。
 */
export function validateImageDataUrl(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return '图片格式不正确';
  const matched = IMAGE_DATA_URL_RE.exec(value.trim());
  if (!matched) return '图片只支持 PNG/JPEG/WebP/GIF 格式';
  const base64 = matched[2];
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const bytes = Math.floor((base64.length * 3) / 4) - padding;
  if (bytes > MAX_IMAGE_BYTES) return '单张图片不能超过 5MB';
  return null;
}

function createOrderForTrade(
  draft: IAppState,
  trade: ITrade,
  buyer: IUser,
  status: IOrder['status'],
  dueAt?: string,
): IOrder {
  const order: IOrder = {
    id: makeId('o'),
    code: makeOrderCode(),
    type: 'card',
    buyerId: buyer.id,
    sellerId: trade.sellerId,
    tradeId: trade.id,
    name: cardTitle(trade, draft.series),
    quantity: 1,
    amount: trade.price,
    status,
    dueAt,
    createdAt: new Date().toISOString(),
  };
  draft.orders.unshift(order);
  return order;
}

function settleTradePayment(
  draft: IAppState,
  trade: ITrade,
  buyer: IUser,
  order: IOrder,
): void {
  const seller = draft.users.find((item) => item.id === trade.sellerId);
  if (!seller) throw new Error('卖家不存在');
  buyer.tb -= trade.price;
  seller.tb += trade.expectedReceive;
  trade.status = trade.delivery === 'official' ? 'pending_delivery' : 'delivered';
  trade.buyerId = buyer.id;
  trade.paidAt = new Date().toISOString();
  order.status = trade.delivery === 'official' ? 'pending_delivery' : 'delivered';
  order.paidAt = new Date().toISOString();
  if (trade.delivery === 'official') {
    trade.deliveryCode = makeDeliveryCode('CARD');
    order.deliveryCode = trade.deliveryCode;
  }
  order.deliveredAt = trade.delivery === 'seller' ? order.paidAt : undefined;
}

/** 限购统计口径：按累计 / 周 / 月 / 年统计已购数量。 */
type TShopLimitWindow = Exclude<ShopLimitType, 'none'>;

/**
 * 统计某买家在某商品上的有效已购数量。
 *
 * 口径由 window 决定：
 *   - total   累计（不限周期）
 *   - weekly  本周（周一 0 点起）
 *   - monthly 本月
 *   - yearly  本年
 * 已退款 / 已取消的订单不计入。
 */
function purchasedQuantity(
  draft: IAppState,
  buyerId: string,
  itemId: string,
  window: TShopLimitWindow,
): number {
  const now = new Date();
  return draft.orders
    .filter((order) => order.buyerId === buyerId && order.itemId === itemId && order.type === 'shop' && !['refunded', 'cancelled'].includes(order.status))
    .filter((order) => {
      if (window === 'total') return true;
      const date = new Date(order.createdAt);
      if (window === 'weekly') {
        const start = new Date(now);
        start.setDate(now.getDate() - ((now.getDay() + 6) % 7));
        start.setHours(0, 0, 0, 0);
        return date >= start;
      }
      if (window === 'monthly') return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
      return date.getFullYear() === now.getFullYear();
    })
    .reduce((sum, order) => sum + order.quantity, 0);
}

/** 前置商品激活要求。未设置前置商品时为 null。 */
export interface IShopPrerequisite {
  /** 前置商品 ID。 */
  itemId: string;
  /** 前置商品名称（商品被删除时回退为「指定商品」）。 */
  itemName: string;
  /** 需要买够的前置商品件数。 */
  requiredQuantity: number;
  /** 买家已购买的前置商品件数。 */
  purchasedQuantity: number;
  /** 是否已满足激活条件。前置商品不存在时永远为 false。 */
  satisfied: boolean;
  /** 前置商品是否仍然存在于商城。 */
  itemExists: boolean;
}

/**
 * 商城限购方式白名单。
 * 'none' 为不限购；'unlock_required' 是历史遗留值，读取时按 'total' 兜底（见 migrateShopLimitTypes）。
 */
const SHOP_LIMIT_TYPES: ShopLimitType[] = ['none', 'total', 'weekly', 'monthly', 'yearly'];

/**
 * 校验并归一化商城商品的限购配置。
 *
 * 规则：
 *   - limitType 必须是白名单内的值；
 *   - limitCount 必须是非负整数（不限购时记 0）；
 *   - unlockItemId 填了就要指向真实存在、且不是自己的商品；没填就不需要前置激活；
 *   - unlockMinQuantity 至少为 1（没填按 1 处理）。
 */
function normalizeShopItemInput(
  input: Partial<IShopItem>,
  draft: IAppState,
): { value: Omit<IShopItem, 'id' | 'createdAt'> } | { error: string } {
  const rawLimitType = String(input.limitType ?? 'total');
  const limitType = (SHOP_LIMIT_TYPES as string[]).includes(rawLimitType)
    ? (rawLimitType as ShopLimitType)
    : 'total';
  const limitCount = Math.max(0, Math.floor(Number(input.limitCount) || 0));
  const unlockItemId = String(input.unlockItemId ?? '').trim();
  const unlockMinQuantity = Math.max(1, Math.floor(Number(input.unlockMinQuantity) || 1));

  if (unlockItemId) {
    const target = draft.shopItems.find((item) => item.id === unlockItemId);
    if (!target) return { error: '前置商品不存在' };
    if (input.id && input.id === unlockItemId) return { error: '前置商品不能是商品自己' };
  }

  const imageError = validateImageDataUrl(input.imageDataUrl);
  if (imageError) return { error: imageError };
  const price = Math.max(0, Number(input.price) || 0);
  const stock = Math.max(0, Math.floor(Number(input.stock) || 0));
  const minVip = Math.min(7, Math.max(0, Math.floor(Number(input.minVip) || 0))) as VipLevel;

  return {
    value: {
      categoryId: String(input.categoryId ?? ''),
      name: String(input.name ?? '').trim(),
      description: String(input.description ?? ''),
      price,
      stock,
      minVip,
      needDeliveryCode: Boolean(input.needDeliveryCode),
      limitType,
      limitCount: limitType === 'none' ? 0 : limitCount,
      unlockItemId: unlockItemId || undefined,
      unlockMinQuantity: unlockItemId ? unlockMinQuantity : undefined,
      offShelfDate: input.offShelfDate || null,
      imageDataUrl: input.imageDataUrl || undefined,
    },
  };
}

/**
 * 商城限购状态与前置商品激活状态。
 * 前后端共用：后端 buyShopItem 拿它做拦截，前端商城页拿它显示「已购 X 件、还可买 Y 件」。
 */
export interface IShopLimitStatus {
  limitType: ShopLimitType;
  /** 限购数量；不限购时为 0。 */
  limitCount: number;
  /** 是否不限购。 */
  unlimited: boolean;
  /** 当前限购口径下已购买的件数。 */
  purchased: number;
  /** 当前限购口径下还剩多少件可买；不限购时为 Infinity。 */
  remaining: number;
  /** 本次下单最多能买多少件（受剩余额度与单次 99 件上限共同约束）。 */
  maxQuantity: number;
  /** 是否已达限购上限（不能再买）。 */
  reachedLimit: boolean;
  /** 前置商品激活要求；未设置前置商品时为 null。 */
  prerequisite: IShopPrerequisite | null;
}

/**
 * 计算商品对指定买家的限购状态。
 *
 * 前后端共用：后端 buyShopItem 拿它做拦截，前端商城页拿它显示「已购 X 件、还可买 Y 件」。
 */
export function getShopLimitStatus(state: IAppState, item: IShopItem, buyerId: string): IShopLimitStatus {
  // 防御旧值：'unlock_required' 已下线（拆分到 unlockItemId），按 'total' 口径兜底。
  const rawLimitType = String(item.limitType ?? 'total');
  const limitType = (SHOP_LIMIT_TYPES as string[]).includes(rawLimitType)
    ? (rawLimitType as ShopLimitType)
    : 'total';
  const unlimited = limitType === 'none';
  const window: TShopLimitWindow = unlimited ? 'total' : limitType;
  const purchased = purchasedQuantity(state, buyerId, item.id, window);
  const limitCount = Math.max(0, Math.floor(Number(item.limitCount) || 0));
  const remaining = unlimited ? Number.POSITIVE_INFINITY : Math.max(0, limitCount - purchased);
  const maxQuantity = Math.max(0, Math.min(SHOP_MAX_SINGLE_QUANTITY, remaining));

  const prerequisiteItemId = (item.unlockItemId ?? '').trim();
  let prerequisite: IShopPrerequisite | null = null;
  if (prerequisiteItemId) {
    const target = state.shopItems.find((entry) => entry.id === prerequisiteItemId);
    const requiredQuantity = Math.max(1, Math.floor(Number(item.unlockMinQuantity) || 1));
    const bought = purchasedQuantity(state, buyerId, prerequisiteItemId, 'total');
    prerequisite = {
      itemId: prerequisiteItemId,
      itemName: target?.name ?? '指定商品',
      requiredQuantity,
      purchasedQuantity: bought,
      satisfied: Boolean(target) && bought >= requiredQuantity,
      itemExists: Boolean(target),
    };
  }

  return {
    limitType,
    limitCount,
    unlimited,
    purchased,
    remaining,
    maxQuantity,
    reachedLimit: !unlimited && purchased >= limitCount,
    prerequisite,
  };
}

function highestBid(draft: IAppState, auctionId: string): IAuctionBid | undefined {
  return draft.bids.filter((bid) => bid.auctionId === auctionId).sort((a, b) => b.amount - a.amount)[0];
}

/**
 * 把某场拍卖中标者冻结的保证金退回本人（置零防重复退）。
 * 调用时机：中标者付清成交价（payOrder），或成交订单被退款/作废（refundOrder）。
 * 未中标者的保证金在结算时已退，这里只处理中标者。
 */
function returnWinnerDeposit(draft: IAppState, auctionId: string, winnerId: string): void {
  const depositBid = draft.bids.find((bid) => bid.auctionId === auctionId && bid.userId === winnerId && bid.deposit > 0);
  if (!depositBid) return;
  const winner = draft.users.find((item) => item.id === winnerId);
  if (!winner) return;
  const amount = depositBid.deposit;
  winner.tb += amount;
  depositBid.deposit = 0;
  addMail(draft, winnerId, '拍卖保证金已退回', `${amount.toLocaleString('zh-CN')} TB 保证金已退回你的账户。`);
}

/**
 * 只有管理员可以执行的命令。
 * 前端 UI 的角色判断只是展示层约束；真正的权限闸门在这里（前后端共用），
 * 缺了这一层，任何登录用户都能直接以命令接口改余额、发钱、退单。
 */
const ADMIN_COMMANDS = new Set<ICommandType>([
  'createShopItem',
  'updateShopItem',
  'deleteShopItem',
  'addCategory',
  'updateCategory',
  'deleteCategory',
  'refundOrder',
  'settleAuction',
  'sendMail',
  'adminUpdateUser',
  'adminCreateUser',
  'adminDeleteUser',
  'adminBan',
  'adminUnban',
  'createSeries',
  'createSeriesBatch',
  'updateSeries',
  'deleteSeries',
]);

/**
 * 执行一条业务命令，返回新的完整状态。
 * 校验失败时返回 ok=false 与中文错误文案，由调用方直接展示给用户。
 */
export function applyCommand(inputState: IAppState, command: ICommand): ICommandResult {
  const draft = structuredClone(inputState);
  // 会话身份不落库，只在执行期间注入，供各处查找 currentUser。
  draft.currentUserId = command.actorId;
  const payload = (command.payload ?? {}) as Record<string, any>;
  const currentUser = findCurrentUser(draft, command.actorId);

  const fail = (error: string): ICommandResult => ({ ok: false, error, state: inputState });
  const done = (result?: unknown): ICommandResult => ({ ok: true, state: draft, result });

  // 管理命令统一在此拦截：不登录或非管理员一律拒绝。
  if (ADMIN_COMMANDS.has(command.type)) {
    if (!currentUser) return fail('请先登录');
    if (currentUser.role !== 'admin') return fail('该操作需要管理员权限');
  }

  switch (command.type) {
    case 'register': {
      const username = String(payload.username ?? '').trim();
      const email = String(payload.email ?? '').trim();
      const password = String(payload.password ?? '');
      if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return fail('用户名需为 3-20 位字母、数字或下划线');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('邮箱格式不正确');
      if (password.length < 6) return fail('密码至少 6 位');
      if (draft.users.some((user) => user.username.toLowerCase() === username.toLowerCase())) return fail('用户名已存在');
      if (draft.users.some((user) => user.email.toLowerCase() === email.toLowerCase())) return fail('邮箱已注册');
      const user: IUser = {
        id: makeId('u'),
        username,
        email,
        role: 'user',
        vip: 0,
        // 新用户初始余额为 0：任何 TB 都必须通过签到、交易或管理员充值获得。
        tb: 0,
        avatarText: username.slice(0, 2),
        loginPasswordHash: hashSecret(password),
        createdAt: new Date().toISOString(),
      };
      draft.users.push(user);
      addMail(draft, user.id, '注册成功', '欢迎使用 TWTcards。新用户初始余额为 0，可通过每日签到或交易获得 TB。');
      return done({ userId: user.id });
    }

    // 登录校验放在共享规则层，由服务端执行。
    // 密码哈希只留在服务端，前端永远拿不到，也就不存在「浏览器内比对密码」这回事。
    case 'login': {
      const account = String(payload.account ?? '').trim().toLowerCase();
      const password = String(payload.password ?? '');
      if (!account) return fail('请输入账号');
      if (!password) return fail('请输入密码');
      const matched = draft.users.find(
        (user) => user.username.toLowerCase() === account || user.email.toLowerCase() === account,
      );
      // 账号不存在与密码错误返回同一句文案，避免账号枚举。
      if (!matched?.loginPasswordHash || !verifySecret(password, matched.loginPasswordHash)) {
        return fail('账号或密码错误');
      }
      if (isBanned(matched)) return fail('账号已被封禁，请联系管理员');
      // 存量账号仍存着 legacy 弱哈希，登录成功即无感升级为 scrypt。
      if (secretNeedsUpgrade(matched.loginPasswordHash)) {
        matched.loginPasswordHash = hashSecret(password);
      }
      return done({ userId: matched.id });
    }

    case 'setPaymentPin': {
      const pin = String(payload.pin ?? '');
      const confirm = String(payload.confirm ?? '');
      if (!/^\d{6}$/.test(pin)) return fail('支付密码必须是 6 位数字');
      if (pin !== confirm) return fail('两次输入的支付密码不一致');
      if (!currentUser) return fail('用户不存在');
      currentUser.paymentPinHash = hashSecret(pin);
      return done();
    }

    case 'updateLoginPassword': {
      const oldPassword = String(payload.oldPassword ?? '');
      const newPassword = String(payload.newPassword ?? '');
      const confirm = String(payload.confirm ?? '');
      if (!currentUser?.loginPasswordHash || !verifySecret(oldPassword, currentUser.loginPasswordHash)) return fail('原登录密码错误');
      if (newPassword.length < 6) return fail('新登录密码至少 6 位');
      if (newPassword !== confirm) return fail('两次输入的新登录密码不一致');
      currentUser.loginPasswordHash = hashSecret(newPassword);
      return done();
    }

    case 'updateProfile': {
      if (!currentUser) return fail('用户不存在');
      // 字段白名单：role/tb/vip/密码哈希等一律不可通过 patch 改写。
      const patch = (payload.patch ?? {}) as Record<string, unknown>;
      if (patch.avatarText !== undefined) currentUser.avatarText = String(patch.avatarText).slice(0, 8);
      if (patch.contact !== undefined) currentUser.contact = patch.contact ? String(patch.contact).slice(0, 200) : undefined;
      if (patch.avatarDataUrl !== undefined) {
        const imageError = validateImageDataUrl(patch.avatarDataUrl);
        if (imageError) return fail(imageError);
        currentUser.avatarDataUrl = patch.avatarDataUrl ? String(patch.avatarDataUrl) : undefined;
      }
      return done();
    }

    case 'checkIn': {
      const today = todayLocalDate();
      if (!currentUser) return fail('用户不存在');
      if (isBanned(currentUser)) return fail('账号封禁期间不能签到');
      if (currentUser.lastCheckinDate === today) return fail('今天已经签到过了');
      const reward = checkinReward(currentUser.vip);
      currentUser.tb += reward;
      currentUser.lastCheckinDate = today;
      addMail(draft, currentUser.id, '每日签到成功', `本次签到获得 ${reward.toLocaleString('zh-CN')} TB。`, reward);
      return done({ reward });
    }

    case 'createTrade': {
      if (!currentUser) return fail('请先登录');
      if (isBanned(currentUser)) return fail('账号封禁期间不能发布交易');
      const input = payload.input as ITrade;
      if (!input.cardCode?.trim()) return fail('请填写卡片代号');
      if (!isValidCardCode(input.cardCode)) return fail('卡片代号只能是数字（1-9999）');
      if (!input.seriesId) return fail('请选择卡面系列');
      if (input.ability < 1 || input.ability > 149) return fail('基础能力值必须在 1-149 之间');
      if (input.advance < 0 || input.advance > 15) return fail('进阶等级必须在 0-15 之间');
      if (input.enhance < 0 || input.enhance > 20) return fail('强化等级必须在 0-20 之间');
      if (input.breakLevel < 0 || input.breakLevel > 8) return fail('突破等级必须在 0-8 之间');
      if (input.specials.length > 0 && input.faceValue <= 0) return fail('特殊卡不支持自动估价，请手动输入卡面价值');
      const faceValue = input.specials.length > 0 ? input.faceValue : calculateCardValue(input);
      if (input.price <= 0) return fail('出售价格必须大于 0');
      if (input.price > faceValue * 6) return fail(`出售价最高为卡面价值 6 倍（${(faceValue * 6).toLocaleString('zh-CN')} TB）`);
      if (input.delivery === 'seller' && !input.contact?.trim()) return fail('卖家交付必须填写联系方式');
      const tradeImageError = validateImageDataUrl(input.imageDataUrl);
      if (tradeImageError) return fail(tradeImageError);
      const trade: ITrade = {
        ...input,
        cardCode: input.cardCode.trim(),
        faceValue,
        id: makeId('t'),
        code: makeTradeCode(),
        sellerId: currentUser.id,
        buyerId: undefined,
        deliveryCode: undefined,
        price: input.price,
        expectedReceive: sellerReceive(input.price, currentUser.vip),
        status: 'on_sale',
        contact: input.delivery === 'seller' ? input.contact?.trim() : undefined,
        createdAt: new Date().toISOString(),
      };
      draft.trades.unshift(trade);
      return done({ tradeId: trade.id });
    }

    case 'updateTrade': {
      const id = String(payload.id ?? '');
      const patch = payload.patch as Partial<ITrade>;
      const trade = draft.trades.find((item) => item.id === id);
      const seller = draft.users.find((user) => user.id === trade?.sellerId);
      if (!trade || !seller || trade.status !== 'on_sale') return fail('交易不存在或不可修改');
      // 只有卖家本人（或管理员）能改；此前缺属主校验，任何人都能改价、改归属。
      if (trade.sellerId !== command.actorId && currentUser?.role !== 'admin') return fail('只能修改自己发布的交易');
      // 字段白名单：id / sellerId / status / 买家与交付码等归属信息一律不可通过 patch 改写。
      const EDITABLE_TRADE_FIELDS = [
        'seriesId', 'seriesName', 'cardCode', 'ability', 'advance', 'enhance', 'breakLevel',
        'specials', 'addons', 'faceValue', 'imageDataUrl', 'aiVerified', 'price', 'delivery', 'contact',
      ] as const;
      const safePatch: Partial<ITrade> = {};
      (EDITABLE_TRADE_FIELDS as readonly string[]).forEach((key) => {
        if (key in patch) (safePatch as Record<string, unknown>)[key] = (patch as Record<string, unknown>)[key];
      });
      // 用合并后的完整交易按 createTrade 同一套规则校验，防止 patch 绕过价格上限与取值范围。
      const merged = { ...trade, ...safePatch } as ITrade;
      if (!merged.cardCode?.trim()) return fail('请填写卡片代号');
      if (!isValidCardCode(merged.cardCode)) return fail('卡片代号只能是数字（1-9999）');
      if (!merged.seriesId) return fail('请选择卡面系列');
      if (merged.ability < 1 || merged.ability > 149) return fail('基础能力值必须在 1-149 之间');
      if (merged.advance < 0 || merged.advance > 15) return fail('进阶等级必须在 0-15 之间');
      if (merged.enhance < 0 || merged.enhance > 20) return fail('强化等级必须在 0-20 之间');
      if (merged.breakLevel < 0 || merged.breakLevel > 8) return fail('突破等级必须在 0-8 之间');
      if (merged.specials.length > 0 && merged.faceValue <= 0) return fail('特殊卡不支持自动估价，请手动输入卡面价值');
      const faceValue = merged.specials.length > 0 ? merged.faceValue : calculateCardValue(merged);
      if (merged.price <= 0) return fail('出售价格必须大于 0');
      if (merged.price > faceValue * 6) return fail(`出售价最高为卡面价值 6 倍（${(faceValue * 6).toLocaleString('zh-CN')} TB）`);
      if (merged.delivery === 'seller' && !merged.contact?.trim()) return fail('卖家交付必须填写联系方式');
      const mergedImageError = validateImageDataUrl(merged.imageDataUrl);
      if (mergedImageError) return fail(mergedImageError);
      Object.assign(trade, safePatch, {
        cardCode: merged.cardCode.trim(),
        faceValue,
        contact: merged.delivery === 'seller' ? merged.contact?.trim() : undefined,
      });
      trade.expectedReceive = sellerReceive(trade.price, seller.vip);
      return done();
    }

    case 'cancelTrade': {
      const id = String(payload.id ?? '');
      const trade = draft.trades.find((item) => item.id === id);
      if (!trade) return fail('交易不存在');
      if (trade.sellerId !== command.actorId && currentUser?.role !== 'admin') return fail('只能取消自己发布的交易');
      if (!['on_sale', 'pending_payment'].includes(trade.status)) return fail('该交易当前不可取消');
      trade.status = 'cancelled';
      draft.orders.filter((order) => order.tradeId === id).forEach((order) => {
        if (order.status === 'unpaid') order.status = 'cancelled';
      });
      return done();
    }

    case 'buyTrade': {
      const id = String(payload.id ?? '');
      const method = payload.method as 'now' | 'later';
      const pin = String(payload.pin ?? '');
      const buyer = currentUser;
      const trade = draft.trades.find((item) => item.id === id);
      if (!buyer) return fail('请先登录');
      if (!trade || trade.status !== 'on_sale') return fail('该交易不可购买');
      if (trade.sellerId === buyer.id) return fail('不能购买自己发布的交易');
      if (isBanned(buyer)) return fail('账号封禁期间不能购买');
      const pinError = validatePin(buyer, pin);
      if (pinError) return fail(pinError);
      if (method === 'later' && buyer.vip < 5) return fail('V5 及以上用户才能先买后付');
      if (method === 'now' && buyer.tb < trade.price) return fail('TB 余额不足');
      trade.buyerId = buyer.id;
      if (method === 'later') {
        trade.status = 'pending_payment';
        createOrderForTrade(draft, trade, buyer, 'unpaid', addDays(new Date(), 5));
        addMail(draft, buyer.id, '交易已锁定', `你购买的 ${cardTitle(trade, draft.series)} 需在 5 日内付款，逾期账号将封禁 7 天。`);
      } else {
        try {
          const order = createOrderForTrade(draft, trade, buyer, 'pending_delivery');
          settleTradePayment(draft, trade, buyer, order);
          addMail(draft, buyer.id, '交易购买成功', `你已购买 ${cardTitle(trade, draft.series)}。${trade.delivery === 'official' ? `交付码：${trade.deliveryCode}` : `卖家联系方式：${trade.contact || '—'}`}`);
        } catch (error) {
          return fail(error instanceof Error ? error.message : '购买失败');
        }
      }
      return done();
    }

    case 'payOrder': {
      const id = String(payload.id ?? '');
      const pin = String(payload.pin ?? '');
      const buyer = currentUser;
      const order = draft.orders.find((item) => item.id === id);
      if (!buyer || !order || order.buyerId !== buyer.id) return fail('订单不存在');
      if (order.status !== 'unpaid') return fail('该订单无需付款');
      const pinError = validatePin(buyer, pin);
      if (pinError) return fail(pinError);
      if (buyer.tb < order.amount) return fail('TB 余额不足');
      if (order.type === 'card' && order.tradeId) {
        const trade = draft.trades.find((item) => item.id === order.tradeId);
        if (!trade) return fail('交易不存在');
        try {
          settleTradePayment(draft, trade, buyer, order);
        } catch (error) {
          return fail(error instanceof Error ? error.message : '付款失败');
        }
      } else if (order.type === 'auction' && order.auctionId) {
        const auction = draft.auctions.find((item) => item.id === order.auctionId);
        if (!auction) return fail('拍卖不存在');
        const seller = draft.users.find((item) => item.id === auction.sellerId);
        if (!seller) return fail('卖家不存在');
        buyer.tb -= order.amount;
        seller.tb += Math.round(order.amount * 0.95);
        auction.status = 'ended';
        auction.winnerId = buyer.id;
        order.status = 'pending_delivery';
        order.paidAt = new Date().toISOString();
        order.deliveryCode = makeDeliveryCode('CARD');
        // 中标者付清成交价后，冻结的保证金全额退回（不抵扣成交价）。
        returnWinnerDeposit(draft, order.auctionId, buyer.id);
        addMail(draft, buyer.id, '拍卖付款成功', `你拍得的 ${cardTitle(auction, draft.series)} 交付码：${order.deliveryCode}。保证金不抵扣成交价，已全额退回。`);
      } else return fail('该订单类型不支持在此付款');
      return done();
    }

    case 'createShopItem': {
      const input = payload.input as Omit<IShopItem, 'id' | 'createdAt'>;
      const normalized = normalizeShopItemInput(input, draft);
      if ('error' in normalized) return fail(normalized.error);
      const item: IShopItem = { ...normalized.value, id: makeId('i'), createdAt: new Date().toISOString() };
      draft.shopItems.unshift(item);
      return done({ itemId: item.id });
    }

    case 'updateShopItem': {
      const id = String(payload.id ?? '');
      const patch = payload.patch as Partial<IShopItem>;
      const item = draft.shopItems.find((entry) => entry.id === id);
      if (!item) return fail('商品不存在');
      const merged = normalizeShopItemInput({ ...item, ...patch }, draft);
      if ('error' in merged) return fail(merged.error);
      Object.assign(item, merged.value);
      return done();
    }

    case 'deleteShopItem': {
      const id = String(payload.id ?? '');
      draft.shopItems = draft.shopItems.filter((item) => item.id !== id);
      return done();
    }

    case 'addCategory': {
      const name = String(payload.name ?? '').trim();
      const sortOrder = Number(payload.sortOrder ?? 0);
      if (!name) return fail('请填写分类名称');
      if (draft.shopCategories.some((item) => item.name === name)) return fail('该分类名称已存在');
      const category: IShopCategory = { id: makeId('c'), name, sortOrder, createdAt: new Date().toISOString() };
      draft.shopCategories.push(category);
      return done({ categoryId: category.id });
    }

    case 'updateCategory': {
      const id = String(payload.id ?? '');
      const name = String(payload.name ?? '').trim();
      const sortOrder = Number(payload.sortOrder ?? 0);
      const category = draft.shopCategories.find((item) => item.id === id);
      if (!category) return fail('分类不存在');
      if (!name) return fail('请填写分类名称');
      if (draft.shopCategories.some((item) => item.name === name && item.id !== id)) return fail('该分类名称已存在');
      category.name = name;
      if (Number.isFinite(sortOrder)) category.sortOrder = sortOrder;
      return done();
    }

    case 'deleteCategory': {
      const id = String(payload.id ?? '');
      if (draft.shopItems.some((item) => item.categoryId === id)) return fail('该分类下仍有商品，不能删除');
      draft.shopCategories = draft.shopCategories.filter((item) => item.id !== id);
      return done();
    }

    case 'buyShopItem': {
      const id = String(payload.id ?? '');
      const quantity = Number(payload.quantity ?? 0);
      const buyer = currentUser;
      const item = draft.shopItems.find((shopItem) => shopItem.id === id);
      if (!buyer || !item) return fail('商品或用户不存在');
      if (isBanned(buyer)) return fail('账号封禁期间不能购买');
      if (quantity < 1 || quantity > SHOP_MAX_SINGLE_QUANTITY) return fail(`购买数量必须在 1-${SHOP_MAX_SINGLE_QUANTITY} 之间`);
      if (item.stock < quantity) return fail('库存不足');
      if (buyer.vip < item.minVip) return fail(`V${item.minVip} 以上才能购买`);
      if (item.offShelfDate && new Date(item.offShelfDate).getTime() < Date.now()) return fail('商品已下架');
      // 限购与前置商品是两个独立维度：任一不满足都拒绝下单。
      // （此前 unlock_required 分支会整段跳过 limitCount 检查，导致限购形同虚设。）
      const status = getShopLimitStatus(draft, item, buyer.id);
      if (status.prerequisite && !status.prerequisite.satisfied) {
        if (!status.prerequisite.itemExists) return fail('前置商品不存在，请联系管理员');
        return fail(`需要先购买「${status.prerequisite.itemName}」满 ${status.prerequisite.requiredQuantity} 件`);
      }
      if (!status.unlimited && status.purchased + quantity > status.limitCount) {
        return fail(shopLimitExceededText(status.limitType, status.limitCount));
      }
      const amount = item.price * quantity;
      if (buyer.tb < amount) return fail('TB 余额不足');
      buyer.tb -= amount;
      item.stock -= quantity;
      const deliveryCode = item.needDeliveryCode ? makeDeliveryCode('SHOP') : undefined;
      const order: IOrder = {
        id: makeId('o'),
        code: makeOrderCode(),
        type: 'shop',
        buyerId: buyer.id,
        itemId: item.id,
        name: item.name,
        quantity,
        amount,
        status: item.needDeliveryCode ? 'pending_delivery' : 'delivered',
        deliveryCode,
        createdAt: new Date().toISOString(),
        paidAt: new Date().toISOString(),
        deliveredAt: item.needDeliveryCode ? undefined : new Date().toISOString(),
      };
      draft.orders.unshift(order);
      addMail(draft, buyer.id, '商城购买成功', `你已购买 ${item.name} ×${quantity}。${deliveryCode ? `交付码：${deliveryCode}` : '商品已交付。'}`);
      return done({ orderId: order.id });
    }

    case 'refundOrder': {
      const id = String(payload.id ?? '');
      const order = draft.orders.find((item) => item.id === id);
      if (!order) return fail('订单不存在');
      if (order.status === 'refunded') return fail('订单已退款');
      if (order.status === 'delivered') return fail('已核销订单不能退款');
      const buyer = draft.users.find((item) => item.id === order.buyerId);
      if (!buyer) return fail('买家不存在');
      // 只有真正付过款的订单才有资金回退；未付款/已取消的订单退款只是状态回收。
      // 此前不区分：先买后付未付款订单退款会把卖家从未收到的 expectedReceive 扣走。
      const wasPaid = ['paid', 'pending_delivery'].includes(order.status);
      if (wasPaid) buyer.tb += order.amount;
      if (order.type === 'shop' && order.itemId && wasPaid) {
        const item = draft.shopItems.find((shopItem) => shopItem.id === order.itemId);
        if (item) item.stock += order.quantity;
      }
      if (order.tradeId) {
        const trade = draft.trades.find((item) => item.id === order.tradeId);
        if (trade) {
          trade.status = 'refunded';
          if (wasPaid) {
            const seller = draft.users.find((item) => item.id === trade.sellerId);
            if (seller) seller.tb = Math.max(0, seller.tb - trade.expectedReceive);
          }
        }
      }
      if (order.auctionId) {
        const auction = draft.auctions.find((item) => item.id === order.auctionId);
        if (auction) {
          auction.status = 'cancelled';
          if (wasPaid) {
            const seller = draft.users.find((item) => item.id === auction.sellerId);
            if (seller) seller.tb = Math.max(0, seller.tb - Math.round(order.amount * 0.95));
          }
          // 订单作废时，中标者冻结的保证金一并退回（无论是否已付款）。
          returnWinnerDeposit(draft, order.auctionId, order.buyerId);
        }
      }
      order.status = 'refunded';
      addMail(draft, buyer.id, '订单已退款', wasPaid
        ? `订单 ${order.code} 已退款，金额 ${order.amount.toLocaleString('zh-CN')} TB。`
        : `订单 ${order.code} 已作废退款处理（该订单尚未付款，无资金变动）。`);
      return done();
    }

    case 'createAuction': {
      const input = payload.input as IAuction;
      const seller = currentUser;
      if (!seller) return fail('请先登录');
      if (seller.vip < 4) return fail('V4 及以上才能发起拍卖');
      if (isBanned(seller)) return fail('账号封禁期间不能发起拍卖');
      if (new Date(input.endAt).getTime() <= new Date(input.startAt).getTime()) return fail('结束时间必须晚于开始时间');
      if (input.startPrice <= 0) return fail('起拍价必须大于 0');
      if (input.minIncrement < 100) return fail('最低加价不能低于 100 TB');
      if (!input.cardCode?.trim()) return fail('请填写卡片代号');
      if (!isValidCardCode(input.cardCode)) return fail('卡片代号只能是数字（1-9999）');
      if (!input.seriesId) return fail('请选择卡面系列');
      if (input.specials.length > 0 && input.faceValue <= 0) return fail('特殊卡请手动输入卡面价值');
      const auctionImageError = validateImageDataUrl(input.imageDataUrl);
      if (auctionImageError) return fail(auctionImageError);
      const faceValue = input.specials.length > 0 ? input.faceValue : calculateCardValue(input);
      const auction: IAuction = {
        ...input,
        cardCode: input.cardCode.trim(),
        faceValue,
        id: makeId('a'),
        sellerId: seller.id,
        winnerId: undefined,
        status: new Date(input.startAt).getTime() > Date.now() ? 'pending' : 'active',
        createdAt: new Date().toISOString(),
      };
      draft.auctions.unshift(auction);
      return done({ auctionId: auction.id });
    }

    case 'placeBid': {
      const auctionId = String(payload.auctionId ?? '');
      const amount = Number(payload.amount ?? 0);
      const pin = String(payload.pin ?? '');
      const bidder = currentUser;
      const auction = draft.auctions.find((item) => item.id === auctionId);
      if (!bidder || !auction) return fail('拍卖不存在');
      if (getAuctionStatus(auction) !== 'active') return fail('当前拍卖不在进行中');
      if (auction.sellerId === bidder.id) return fail('卖家不能参与自己的拍卖');
      if (isBanned(bidder)) return fail('账号封禁期间不能出价');
      // 是否已参与本场拍卖：首次出价需支付密码二次确认，之后加价免密。
      const participated = draft.bids.some((bid) => bid.auctionId === auctionId && bid.userId === bidder.id);
      if (!participated) {
        const pinError = validatePin(bidder, pin);
        if (pinError) return fail(pinError);
      }
      const currentHighest = highestBid(draft, auctionId);
      if (!currentHighest && amount < auction.startPrice) return fail(`首拍价格不能低于 ${auction.startPrice.toLocaleString('zh-CN')} TB`);
      if (currentHighest && amount < currentHighest.amount + auction.minIncrement) return fail('出价必须高于当前最高价加最低加价');
      if (!participated) {
        if (bidder.tb < 10000) return fail('保证金需要 10,000 TB');
        bidder.tb -= 10000;
      }
      // 出价必须被余额覆盖：否则拍中后必然违约，卖家白白错过整场拍卖。
      if (amount > bidder.tb) {
        if (!participated) bidder.tb += 10000; // 回滚刚扣的保证金，保持事务干净
        return fail('出价金额不能超过当前 TB 余额');
      }
      const bid: IAuctionBid = {
        id: makeId('b'),
        auctionId,
        userId: bidder.id,
        amount,
        deposit: participated ? 0 : 10000,
        createdAt: new Date().toISOString(),
      };
      draft.bids.push(bid);
      return done({ bidId: bid.id, needPin: !participated });
    }

    case 'settleAuction': {
      const id = String(payload.id ?? '');
      const auction = draft.auctions.find((item) => item.id === id);
      if (!auction) return fail('拍卖不存在');
      if (getAuctionStatus(auction) !== 'ended' || auction.winnerId) return fail('拍卖还不能结算');
      const bids = draft.bids.filter((bid) => bid.auctionId === id).sort((a, b) => b.amount - a.amount);
      if (!bids.length) {
        auction.status = 'cancelled';
        addMail(draft, auction.sellerId, '拍卖已作废', `${cardTitle(auction, draft.series)} 无人出价，拍卖已自动作废。`);
        return done();
      }
      const winner = bids[0];
      const winnerUser = draft.users.find((user) => user.id === winner.userId);
      if (!winnerUser) return fail('中标用户不存在');
      auction.status = 'ended';
      auction.winnerId = winnerUser.id;
      const order: IOrder = {
        id: makeId('o'),
        code: makeOrderCode(),
        type: 'auction',
        buyerId: winnerUser.id,
        sellerId: auction.sellerId,
        auctionId: auction.id,
        name: cardTitle(auction, draft.series),
        quantity: 1,
        amount: winner.amount,
        status: 'unpaid',
        dueAt: addDays(new Date(), 7),
        createdAt: new Date().toISOString(),
      };
      draft.orders.unshift(order);
      const losers = [...new Set(draft.bids.filter((bid) => bid.auctionId === id && bid.userId !== winnerUser.id && bid.deposit > 0).map((bid) => bid.userId))];
      losers.forEach((userId) => {
        const user = draft.users.find((item) => item.id === userId);
        if (user) {
          user.tb += 10000;
          addMail(draft, userId, '拍卖保证金已退回', `你未中标 ${cardTitle(auction, draft.series)}，10,000 TB 保证金已退回。`);
        }
      });
      addMail(draft, winnerUser.id, '恭喜你中标', `你已拍得 ${cardTitle(auction, draft.series)}，成交价 ${winner.amount.toLocaleString('zh-CN')} TB。保证金不抵扣成交价，请在 7 日内付款。`);
      addMail(draft, auction.sellerId, '拍卖已结束', `${cardTitle(auction, draft.series)} 已由 ${winnerUser.username} 中标，成交后平台扣除 5% 手续费。`);
      return done({ orderId: order.id });
    }

    case 'cancelAuction': {
      const id = String(payload.id ?? '');
      const auction = draft.auctions.find((item) => item.id === id);
      if (!auction) return fail('拍卖不存在');
      // 只有卖家本人（或管理员）能取消；取消会罚卖家款，绝不能由他人触发。
      if (auction.sellerId !== command.actorId && currentUser?.role !== 'admin') return fail('只能取消自己发起的拍卖');
      const status = getAuctionStatus(auction);
      if (!['pending', 'active'].includes(status)) return fail('当前拍卖不能取消');
      const bids = draft.bids.filter((bid) => bid.auctionId === id);
      const seller = draft.users.find((item) => item.id === auction.sellerId);
      if (!seller) return fail('卖家不存在');
      const highest = highestBid(draft, id);
      const penalty = highest ? Math.round(highest.amount * 0.5) : Math.round(auction.faceValue * 0.2);
      seller.tb = Math.max(0, seller.tb - penalty);
      const participants = [...new Set(bids.filter((bid) => bid.deposit > 0).map((bid) => bid.userId))];
      participants.forEach((userId) => {
        const user = draft.users.find((item) => item.id === userId);
        if (user) {
          user.tb += 10000;
          addMail(draft, userId, '拍卖已取消，保证金退回', `拍卖 ${cardTitle(auction, draft.series)} 已取消，10,000 TB 保证金已退回。`);
        }
      });
      auction.status = 'cancelled';
      addMail(draft, seller.id, '拍卖已取消', `拍卖 ${cardTitle(auction, draft.series)} 已取消，卖家扣款 ${penalty.toLocaleString('zh-CN')} TB。`);
      return done();
    }

    case 'sendMail': {
      const title = String(payload.title ?? '');
      const body = String(payload.body ?? '');
      const compensation = Number(payload.compensation ?? 0);
      const from = currentUser?.role === 'admin' ? '管理员' : '系统';
      if (!title.trim() && !body.trim()) return fail('请至少填写标题或正文');
      if (!Number.isFinite(compensation) || compensation < 0) return fail('补偿金额不能为负数');
      // 收件人可以是全体（toUserId = 'all'）、单个用户，或一组指定用户（toUserIds）。
      // 「只发给部分用户」走 toUserIds 白名单：服务端按用户 ID 过滤后再投递，
      // 前端勾选哪些人只是给出一个候选集合，真正的投递范围以服务端判定为准。
      const rawIds = Array.isArray(payload.toUserIds) ? payload.toUserIds.map((id) => String(id ?? '')) : null;
      let targets: IUser[];
      if (rawIds) {
        const wanted = new Set(rawIds.filter(Boolean));
        if (!wanted.size) return fail('请至少选择一位收件人');
        targets = draft.users.filter((user) => wanted.has(user.id));
        if (!targets.length) return fail('选中的收件人不存在');
      } else {
        const toUserId = String(payload.toUserId ?? 'all');
        if (toUserId === 'all') {
          targets = draft.users;
        } else {
          targets = draft.users.filter((user) => user.id === toUserId);
          if (!targets.length) return fail('收件人不存在');
        }
      }
      targets.forEach((user) => addMail(draft, user.id, title, body, compensation, from));
      return done({ recipients: targets.length });
    }

    case 'markAllMailRead': {
      draft.mails = draft.mails.map((mail) => (mail.toUserId === command.actorId ? { ...mail, read: true } : mail));
      return done();
    }

    case 'markMailRead': {
      // 单封已读：邮箱页点击邮件时调用，只能标记发给本人的邮件。
      const mailId = String(payload.id ?? '');
      const mail = draft.mails.find((item) => item.id === mailId && item.toUserId === command.actorId);
      if (!mail) return fail('邮件不存在');
      mail.read = true;
      return done();
    }

    case 'adminUpdateUser': {
      const id = String(payload.id ?? '');
      // 字段白名单：管理员可改 tb/vip/role/username，但密码哈希、邮箱、id 等不可经 patch 改写。
      const patch = (payload.patch ?? {}) as Record<string, unknown>;
      const user = draft.users.find((item) => item.id === id);
      if (!user) return fail('用户不存在');
      if (patch.tb !== undefined) {
        const tb = Number(patch.tb);
        if (!Number.isFinite(tb) || tb < 0) return fail('TB 余额不能为负数');
        user.tb = tb;
      }
      if (patch.vip !== undefined) {
        const vip = Number(patch.vip);
        if (!Number.isInteger(vip) || vip < 0 || vip > 7) return fail('VIP 等级必须在 0-7 之间');
        user.vip = vip as VipLevel;
      }
      if (patch.role !== undefined) {
        if (patch.role !== 'admin' && patch.role !== 'user') return fail('角色不正确');
        user.role = patch.role;
      }
      if (patch.username !== undefined) {
        const username = String(patch.username).trim();
        if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return fail('用户名需为 3-20 位字母、数字或下划线');
        if (draft.users.some((item) => item.id !== id && item.username.toLowerCase() === username.toLowerCase())) return fail('用户名已存在');
        user.username = username;
      }
      return done();
    }

    case 'adminCreateUser': {
      const username = String(payload.username ?? '').trim();
      const vip = Number(payload.vip ?? 0) as VipLevel;
      const tb = Number(payload.tb ?? 0);
      const role = payload.role as IUser['role'];
      // 登录密码与支付密码必须由管理员在建号时明确指定，不再回落到任何默认口令。
      const loginPassword = String(payload.loginPassword ?? '').trim();
      const paymentPin = String(payload.paymentPin ?? '').trim();
      if (!loginPassword) return fail('请填写初始登录密码');
      if (!paymentPin) return fail('请填写初始支付密码');
      if (role !== 'admin' && role !== 'user') return fail('角色不正确');
      if (!username) return fail('请填写用户名');
      if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return fail('用户名需为 3-20 位字母、数字或下划线');
      if (loginPassword.length < 6) return fail('登录密码至少 6 位');
      if (!/^\d{6}$/.test(paymentPin)) return fail('支付密码必须是 6 位数字');
      if (!Number.isInteger(vip) || vip < 0 || vip > 7) return fail('VIP 等级必须在 0-7 之间');
      if (!Number.isFinite(tb) || tb < 0) return fail('初始 TB 余额不能为负数');
      if (draft.users.some((user) => user.username.toLowerCase() === username.toLowerCase())) return fail('用户名已存在');
      const user: IUser = {
        id: makeId('u'),
        username,
        email: `${username}@twt.local`,
        role,
        vip,
        tb,
        avatarText: username.slice(0, 2),
        loginPasswordHash: hashSecret(loginPassword),
        paymentPinHash: hashSecret(paymentPin),
        createdAt: new Date().toISOString(),
      };
      draft.users.push(user);
      addMail(draft, user.id, '账号已创建', `管理员已为你开通账号 ${username}，请使用管理员告知你的初始密码登录，并尽快在「个人设置」中修改。`);
      return done({ userId: user.id });
    }

    case 'adminDeleteUser': {
      const id = String(payload.id ?? '');
      const target = draft.users.find((user) => user.id === id);
      if (!target) return fail('用户不存在');
      if (id === command.actorId || target.role === 'admin') return fail('管理员账号不可删除');
      // 有未完结业务的用户不可删除：会留下孤儿交易/订单，或吞掉其冻结的保证金。
      const activeTrade = draft.trades.some((trade) => trade.sellerId === id
        && ['on_sale', 'pending_payment', 'pending_delivery'].includes(trade.status));
      const activeAuction = draft.auctions.some((auction) => auction.sellerId === id
        && ['pending', 'active'].includes(getAuctionStatus(auction)));
      const activeOrder = draft.orders.some((order) => (order.buyerId === id || order.sellerId === id)
        && ['unpaid', 'pending_delivery'].includes(order.status));
      const frozenDeposit = draft.bids.some((bid) => bid.userId === id && bid.deposit > 0);
      if (activeTrade || activeAuction || activeOrder || frozenDeposit) {
        return fail('该用户仍有在售交易、进行中拍卖、未完结订单或冻结保证金，请先处理后再删除');
      }
      draft.users = draft.users.filter((user) => user.id !== id);
      // 站内邮件一并清理，避免悬挂指向已删除用户。
      draft.mails = draft.mails.filter((mail) => mail.toUserId !== id);
      return done();
    }

    case 'adminBan': {
      const id = String(payload.id ?? '');
      const days = Number(payload.days ?? 0);
      const target = draft.users.find((user) => user.id === id);
      if (!target) return fail('用户不存在');
      if (target.role === 'admin') return fail('管理员账号不受封禁约束');
      target.banUntil = addDays(new Date(), days);
      return done();
    }

    case 'adminUnban': {
      const id = String(payload.id ?? '');
      const target = draft.users.find((user) => user.id === id);
      if (!target) return fail('用户不存在');
      target.banUntil = null;
      return done();
    }

    case 'createSeries': {
      const seriesImageError = validateImageDataUrl(payload.defaultImageDataUrl);
      if (seriesImageError) return fail(seriesImageError);
      const name = String(payload.name ?? '').trim();
      if (!name) return fail('请填写系列名称');
      if (draft.series.some((item) => item.name === name)) return fail('该系列名称已存在');
      const series: ICardSeries = {
        id: makeId('s'),
        name,
        year: normalizeYear(payload.year),
        defaultImageDataUrl: payload.defaultImageDataUrl ? String(payload.defaultImageDataUrl) : undefined,
      };
      draft.series.push(series);
      return done({ seriesId: series.id });
    }

    case 'createSeriesBatch': {
      const batchImageError = validateImageDataUrl(payload.defaultImageDataUrl);
      if (batchImageError) return fail(batchImageError);
      // 批量添加：一次提交多个系列名称（换行/逗号/顿号/分号分隔），共用一张默认卡面图。
      const names = parseSeriesNames(payload.names);
      if (!names.length) return fail('请至少填写一个系列名称');
      if (names.length > 100) return fail('一次最多添加 100 个系列');
      const year = normalizeYear(payload.year);
      const defaultImageDataUrl = payload.defaultImageDataUrl ? String(payload.defaultImageDataUrl) : undefined;
      const created: string[] = [];
      const skipped: string[] = [];
      names.forEach((name) => {
        // 批内重名已在解析阶段去掉，这里只需比对库里已有的同名系列。
        if (draft.series.some((item) => item.name === name)) {
          skipped.push(name);
          return;
        }
        const series: ICardSeries = { id: makeId('s'), name, year, defaultImageDataUrl };
        draft.series.push(series);
        created.push(name);
      });
      if (!created.length) return fail('所填系列名称均已存在');
      return done({ created, skipped, year, total: names.length });
    }

    case 'updateSeries': {
      const id = String(payload.id ?? '');
      const patch = payload.patch as Partial<{ name: string; year?: string; defaultImageDataUrl?: string }>;
      const series = draft.series.find((item) => item.id === id);
      if (!series) return fail('系列不存在');
      if (patch.name !== undefined) {
        const name = String(patch.name).trim();
        if (!name) return fail('请填写系列名称');
        if (draft.series.some((item) => item.name === name && item.id !== id)) return fail('该系列名称已存在');
        series.name = name;
      }
      if (patch.year !== undefined) series.year = normalizeYear(patch.year);
      if (patch.defaultImageDataUrl !== undefined) {
        const seriesPatchImageError = validateImageDataUrl(patch.defaultImageDataUrl);
        if (seriesPatchImageError) return fail(seriesPatchImageError);
        series.defaultImageDataUrl = patch.defaultImageDataUrl ? String(patch.defaultImageDataUrl) : undefined;
      }
      return done();
    }

    case 'deleteSeries': {
      const id = String(payload.id ?? '');
      const series = draft.series.find((item) => item.id === id);
      if (!series) return fail('系列不存在');
      // 系列被交易或拍卖引用时不能删，否则这些卡面会失去归属。
      const usedByTrade = draft.trades.some((trade) => trade.seriesId === id);
      const usedByAuction = draft.auctions.some((auction) => auction.seriesId === id);
      if (usedByTrade || usedByAuction) return fail('该系列下仍有交易或拍卖，不能删除');
      draft.series = draft.series.filter((item) => item.id !== id);
      return done();
    }

    case 'verifyCode': {
      const code = String(payload.code ?? '').trim().toUpperCase();
      if (!currentUser) return fail('用户不存在');
      // 核销入口既接受交付码（CARD-/SHOP-），也接受订单号（ORD-）。
      const orderByCode = draft.orders.find((item) => item.code.toUpperCase() === code);
      const deliveryCode = orderByCode?.deliveryCode ?? code;
      // 已核销的码会带 -USED 后缀：直接拒绝，防止通过订单号反复「核销成功」。
      if (deliveryCode.endsWith('-USED')) {
        const usedTrade = draft.trades.find((item) => item.deliveryCode === deliveryCode);
        const buyerId = orderByCode?.buyerId ?? usedTrade?.buyerId;
        if (currentUser.role !== 'admin' && buyerId !== currentUser.id) {
          return fail('无权核销该交付码：只有管理员或买家本人可以操作');
        }
        const usedResult: IVerifyResult = { ok: false, message: '该交付码已核销，不能重复使用', order: orderByCode };
        return done(usedResult);
      }
      const trade = draft.trades.find((item) => item.deliveryCode === deliveryCode);
      const order = draft.orders.find((item) => item.deliveryCode === deliveryCode);
      // 什么都找不到时直接返回「未找到」，不再让无效码撞上越权提示。
      if (!trade && !order && !orderByCode) {
        const notFound: IVerifyResult = { ok: false, message: '未找到有效交付码或订单号，或该码已被使用' };
        return done(notFound);
      }
      // 交付码等于所有权凭证，核销会终止交易，必须校验操作者身份：
      // 只允许管理员核销，或由该笔交易的买家本人确认收货。
      const isAdmin = currentUser.role === 'admin';
      const targetTrade = trade ?? draft.trades.find((item) => item.id === order?.tradeId);
      const buyerId = order?.buyerId ?? orderByCode?.buyerId ?? targetTrade?.buyerId;
      if (!isAdmin && buyerId !== currentUser.id) {
        return fail('无权核销该交付码：只有管理员或买家本人可以操作');
      }
      if (trade) {
        trade.status = 'delivered';
        trade.deliveryCode = trade.deliveryCode ? `${trade.deliveryCode}-USED` : trade.deliveryCode;
        const related = draft.orders.find((item) => item.tradeId === trade.id && item.status === 'pending_delivery');
        if (related) {
          related.status = 'delivered';
          related.deliveryCode = related.deliveryCode ? `${related.deliveryCode}-USED` : related.deliveryCode;
          related.deliveredAt = new Date().toISOString();
        }
        const result: IVerifyResult = { ok: true, message: '卡片交付码核销成功', order: related };
        return done(result);
      }
      if (order) {
        order.status = 'delivered';
        order.deliveryCode = order.deliveryCode ? `${order.deliveryCode}-USED` : order.deliveryCode;
        order.deliveredAt = new Date().toISOString();
        const result: IVerifyResult = { ok: true, message: '商城交付码核销成功', order };
        return done(result);
      }
      const result: IVerifyResult = { ok: false, message: '该订单暂无可核销的交付码（可能未付款或无需核销）' };
      return done(result);
    }

    default:
      return fail('未知命令');
  }
}

/**
 * 年度分类归一化：接受「2025」「2025年度」「2025 年」等写法，统一存成 4 位年份。
 * 解析不出年份时返回空串，表示「未归入年度」。
 */
export function normalizeYear(value: unknown): string {
  const text = String(value ?? '').trim();
  if (!text) return '';
  const matched = text.match(/(\d{4})/);
  return matched ? matched[1] : '';
}

/**
 * 批量添加系列时的名称解析：把「一段文本」拆成系列名列表。
 *
 * 管理员通常是从 Excel、网页或聊天记录里粘贴，分隔符五花八门：
 * 换行、逗号（中英文）、顿号、分号（中英文）、制表符都可能出现在同一段文本里。
 * 这里统一按这些分隔符切分，并去掉首尾空白、空行以及批内重复项
 * （同一个名字写两遍只建一个，避免管理员以为漏建而反复提交）。
 *
 * 前后端共用这一份规则：界面上预览出几个名字，服务端就建几个，不会出现
 * 「前端显示 3 个、后端只建 1 个」这种对不上的情况。
 */
export function parseSeriesNames(raw: unknown): string[] {
  const items = Array.isArray(raw) ? raw : [raw];
  const names: string[] = [];
  const seen = new Set<string>();
  items.forEach((item) => {
    String(item ?? '')
      .split(/[\r\n,，、;；\t]+/)
      .map((part) => part.trim())
      .filter(Boolean)
      .forEach((name) => {
        if (seen.has(name)) return;
        seen.add(name);
        names.push(name);
      });
  });
  return names;
}

/**
 * 订单的核销情况：后台订单列表要直观区分「未核销 / 已核销 / 无需核销」。
 * 商城商品若不需交付码则下单即交付，视为无需核销。
 */
export function getOrderVerifyState(order: IOrder): 'pending' | 'verified' | 'none' {
  if (order.deliveryCode) return order.status === 'delivered' ? 'verified' : 'pending';
  if (order.status === 'delivered') return 'verified';
  return 'none';
}

/**
 * 比较执行前后的状态，得出需要写库与需要下发给客户端的增量。
 * 这样每次命令只传输变化的实体，而不是整份状态。
 */
export function diffState(before: IAppState, after: IAppState): IPatchSet {
  const patches: IPatchSet = {};
  STATE_COLLECTIONS.forEach((key) => {
    const beforeMap = new Map<string, unknown>(
      (before[key] as Array<{ id: string }>).map((item) => [String(item.id), item]),
    );
    const afterMap = new Map<string, unknown>(
      (after[key] as Array<{ id: string }>).map((item) => [String(item.id), item]),
    );
    const upsert: Record<string, unknown>[] = [];
    const remove: string[] = [];
    afterMap.forEach((item, id) => {
      const previous = beforeMap.get(id);
      if (!previous || JSON.stringify(previous) !== JSON.stringify(item)) {
        upsert.push(item as Record<string, unknown>);
      }
    });
    beforeMap.forEach((_item, id) => {
      if (!afterMap.has(id)) remove.push(id);
    });
    if (upsert.length || remove.length) patches[key] = { upsert, remove };
  });
  return patches;
}

/** 凭证字段：这些内容永远不该离开服务端。 */
const CREDENTIAL_FIELDS = ['loginPasswordHash', 'paymentPinHash'] as const;

function stripCredentials<T extends Record<string, unknown>>(entity: T): T {
  const copy = { ...entity };
  CREDENTIAL_FIELDS.forEach((field) => {
    delete copy[field];
  });
  return copy;
}

/**
 * 下发给客户端前的脱敏：移除所有用户的登录密码与支付密码哈希。
 *
 * 这是必须的一道闸 —— /api/state 会把整份 users 列表发给每个客户端，
 * 哈希一旦泄漏，配合弱哈希即可离线爆破（支付密码仅 6 位数字）。
 * 登录校验因此改为走服务端 login 命令，见 applyCommand 的 'login' 分支。
 */
export function sanitizeState(state: IAppState): IAppState {
  return {
    ...state,
    users: state.users.map((user) => stripCredentials(user as unknown as Record<string, unknown>) as unknown as IUser),
  };
}

/** 增量补丁同样要脱敏：注册、改密码都会把哈希写进 patches.users。 */
export function sanitizePatches(patches: IPatchSet): IPatchSet {
  const users = patches.users;
  if (!users?.upsert.length) return patches;
  return {
    ...patches,
    users: {
      ...users,
      upsert: users.upsert.map((entity) => stripCredentials(entity)),
    },
  };
}
