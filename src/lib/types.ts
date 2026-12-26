// EXPORTS: IUser, ITrade, IShopItem, IOrder, IAuction, IAuctionBid, IMail, ICardSeries, IShopCategory, IAppState
export type VipLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type SpecialType = 'pre' | 'error' | 'restricted';
export type AddonType = 'only1' | 'signature' | 'shape3d' | 'back';
export type DeliveryType = 'official' | 'seller';

export type TradeStatus =
  | 'on_sale'
  | 'pending_payment'
  | 'pending_delivery'
  | 'delivered'
  | 'refunded'
  | 'cancelled';

export type OrderType = 'card' | 'shop' | 'auction';
export type OrderStatus =
  | 'unpaid'
  | 'paid'
  | 'pending_delivery'
  | 'delivered'
  | 'refunded'
  | 'cancelled';

/**
 * 商城限购方式。
 *
 * 'none' = 不限购（只受单次购买上限与库存约束）。
 * 前置商品激活不再是限购方式的一种，而是独立字段 unlockItemId：
 * 填了就要求先买够指定件数的前置商品，没填就不需要激活。
 */
export type ShopLimitType = 'none' | 'total' | 'weekly' | 'monthly' | 'yearly';
export type AuctionStatus = 'pending' | 'active' | 'ended' | 'cancelled';

export interface IUser {
  id: string;
  username: string;
  email: string;
  phone?: string;
  role: 'user' | 'admin';
  vip: VipLevel;
  tb: number;
  avatarText: string;
  avatarDataUrl?: string;
  loginPasswordHash?: string;
  paymentPinHash?: string;
  banUntil?: string | null;
  lastCheckinDate?: string;
  contact?: string;
  createdAt: string;
}

export interface ICardSeries {
  id: string;
  name: string;
  /** 年度分类，例如「2025」。用于后台按年度分组管理卡面系列。 */
  year?: string;
  defaultImageDataUrl?: string;
}

export interface ICardBase {
  seriesId: string;
  seriesName?: string;
  /**
   * 卡片代号：卡面最下面方框里的数字，纯数字（如 "29"）。
   *
   * 取代过去的「卡片编号＝系列名-代号」复合串 —— 那时候要靠合成才能唯一定位，
   * 现在「系列 + 代号」两个字段各管各的，展示名由 cardDisplayName 现场合成，
   * 不会再出现库里的编号和实际系列对不上的情况。
   */
  cardCode: string;
  ability: number;
  advance: number;
  enhance: number;
  breakLevel: number;
  specials: SpecialType[];
  addons: AddonType[];
  faceValue: number;
  imageDataUrl?: string;
  /** 卡面属性是否由 AI 识别填入。详情页据此展示「AI验真」标签。 */
  aiVerified?: boolean;
}

export interface ITrade extends ICardBase {
  id: string;
  code: string;
  sellerId: string;
  buyerId?: string;
  price: number;
  expectedReceive: number;
  delivery: DeliveryType;
  contact?: string;
  deliveryCode?: string;
  status: TradeStatus;
  createdAt: string;
  paidAt?: string;
  soldAt?: string;
}

export interface IShopCategory {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: string;
}

export interface IShopItem {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  price: number;
  stock: number;
  minVip: VipLevel;
  needDeliveryCode: boolean;
  limitType: ShopLimitType;
  limitCount: number;
  unlockItemId?: string;
  unlockMinQuantity?: number;
  offShelfDate?: string | null;
  imageDataUrl?: string;
  createdAt: string;
}

export interface IOrder {
  id: string;
  code: string;
  type: OrderType;
  buyerId: string;
  sellerId?: string;
  itemId?: string;
  tradeId?: string;
  auctionId?: string;
  name: string;
  quantity: number;
  amount: number;
  status: OrderStatus;
  deliveryCode?: string;
  dueAt?: string;
  createdAt: string;
  paidAt?: string;
  deliveredAt?: string;
}

export interface IAuction extends ICardBase {
  id: string;
  sellerId: string;
  startPrice: number;
  minIncrement: number;
  startAt: string;
  endAt: string;
  status: AuctionStatus;
  winnerId?: string;
  createdAt: string;
}

export interface IAuctionBid {
  id: string;
  auctionId: string;
  userId: string;
  amount: number;
  deposit: number;
  createdAt: string;
}

export interface IMail {
  id: string;
  toUserId: string;
  from: string;
  title: string;
  body: string;
  compensation?: number;
  read: boolean;
  createdAt: string;
}

/** 交付码核销结果。 */
export interface IVerifyResult {
  ok: boolean;
  message: string;
  order?: IOrder;
}

export interface IAppState {
  version: number;
  currentUserId: string;
  users: IUser[];
  series: ICardSeries[];
  trades: ITrade[];
  shopCategories: IShopCategory[];
  shopItems: IShopItem[];
  orders: IOrder[];
  auctions: IAuction[];
  bids: IAuctionBid[];
  mails: IMail[];
}
