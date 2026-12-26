import { createContext, useContext } from 'react';
import type {
  IAppState,
  IAuction,
  ICardBase,
  IOrder,
  IShopCategory,
  IShopItem,
  ITrade,
  IUser,
  VipLevel,
} from '@/lib/types';

export interface ITradeInput extends Omit<ICardBase, 'faceValue' | 'seriesName'> {
  faceValue?: number;
  price: number;
  delivery: ITrade['delivery'];
  contact?: string;
}

export interface IAuctionInput extends Omit<ICardBase, 'faceValue' | 'seriesName'> {
  faceValue?: number;
  startPrice: number;
  minIncrement: number;
  startAt: string;
  endAt: string;
}

export interface IVerifyResult {
  ok: boolean;
  message: string;
  order?: IOrder;
}

/**
 * 批量添加系列的服务端返回值。
 * created / skipped 分开返回，界面才能如实告诉管理员「建了几个、跳过了几个」，
 * 而不是把重名项也算成新增。
 */
export interface ISeriesBatchPayload {
  created: string[];
  skipped: string[];
  year: string;
  total: number;
}

/** 批量添加系列的最终结果：ok=false 时 message 是错误文案。 */
export interface ISeriesBatchOutcome {
  ok: boolean;
  message: string;
  created: string[];
  skipped: string[];
  year: string;
  total: number;
}

/**
 * 全局业务上下文。
 *
 * 所有会写数据的操作都是异步的：它们把命令发给后端，
 * 由后端在数据库事务里完成校验与落库，再把结果回传给前端。
 * 返回值仍然是「错误文案或 null」，与改造前保持一致，调用方写法基本不用变。
 * 例外是两个需要回传明细的命令：verifyCode 返回核销结果，
 * createSeriesBatch 返回新建/跳过的清单，两者都是 { ok, message, ... } 形状。
 */
export interface IAppContextValue {
  state: IAppState;
  currentUser: IUser;
  /** 数据是否已从后端加载完毕。 */
  ready: boolean;
  /** 后端连接或运行错误，非空时应提示用户。 */
  connectionError: string | null;
  /** 实时同步（SSE）是否已连接。未连接时其他端的改动需要刷新才能看到。 */
  liveSync: boolean;
  login: (account: string, password: string) => Promise<string | null>;
  register: (username: string, email: string, password: string) => Promise<string | null>;
  logout: () => void;
  setPaymentPin: (pin: string, confirm: string) => Promise<string | null>;
  updateLoginPassword: (oldPassword: string, newPassword: string, confirm: string) => Promise<string | null>;
  updateProfile: (patch: Partial<Pick<IUser, 'avatarText' | 'contact'>>) => Promise<string | null>;
  checkIn: () => Promise<string | null>;
  createTrade: (input: ITradeInput) => Promise<string | null>;
  updateTrade: (id: string, patch: Partial<ITrade>) => Promise<string | null>;
  cancelTrade: (id: string) => Promise<string | null>;
  buyTrade: (id: string, method: 'now' | 'later', pin: string) => Promise<string | null>;
  payOrder: (id: string, pin: string) => Promise<string | null>;
  createShopItem: (input: Omit<IShopItem, 'id' | 'createdAt'>) => Promise<string | null>;
  updateShopItem: (id: string, patch: Partial<IShopItem>) => Promise<string | null>;
  deleteShopItem: (id: string) => Promise<string | null>;
  addCategory: (name: string, sortOrder: number) => Promise<string | null>;
  updateCategory: (id: string, name: string, sortOrder: number) => Promise<string | null>;
  deleteCategory: (id: string) => Promise<string | null>;
  buyShopItem: (id: string, quantity: number) => Promise<string | null>;
  refundOrder: (id: string) => Promise<string | null>;
  createAuction: (input: IAuctionInput) => Promise<string | null>;
  placeBid: (auctionId: string, amount: number, pin: string) => Promise<string | null>;
  settleAuction: (id: string) => Promise<string | null>;
  cancelAuction: (id: string) => Promise<string | null>;
  getAuctionStatus: (auction: IAuction) => IAuction['status'];
  /**
   * 发送站内信。targets 支持：
   *   - 'all'  全体用户
   *   - string 单个用户 ID
   *   - string[] 指定的一批用户（只发给部分用户）
   */
  sendMail: (targets: string | 'all' | string[], title: string, body: string, compensation?: number) => Promise<string | null>;
  markAllMailRead: () => Promise<void>;
  markMailRead: (id: string) => Promise<string | null>;
  adminUpdateUser: (id: string, patch: Partial<Pick<IUser, 'tb' | 'vip' | 'role' | 'username'>>) => Promise<string | null>;
  adminCreateUser: (username: string, vip: VipLevel, tb: number, role: IUser['role'], loginPassword?: string, paymentPin?: string) => Promise<string | null>;
  adminDeleteUser: (id: string) => Promise<string | null>;
  adminBan: (id: string, days: number) => Promise<string | null>;
  adminUnban: (id: string) => Promise<string | null>;
  createSeries: (name: string, defaultImageDataUrl?: string, year?: string) => Promise<void>;
  /**
   * 批量添加系列。返回结构化结果（而非「错误文案或 null」），
   * 因为新建与跳过需要分开告知管理员；失败时 ok=false 且 message 为错误文案。
   */
  createSeriesBatch: (names: string[], year?: string, defaultImageDataUrl?: string) => Promise<ISeriesBatchOutcome>;
  updateSeries: (id: string, patch: Partial<{ name: string; year?: string; defaultImageDataUrl?: string }>) => Promise<string | null>;
  deleteSeries: (id: string) => Promise<string | null>;
  verifyCode: (code: string) => Promise<IVerifyResult>;
  resetDemo: () => Promise<void>;
  exportData: () => void;
}

export const AppContext = createContext<IAppContextValue | null>(null);

export function useApp(): IAppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within AppProvider');
  return context;
}

export type { IShopCategory };
