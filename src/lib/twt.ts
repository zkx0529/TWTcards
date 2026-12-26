import type { AddonType, AuctionStatus, OrderStatus, OrderType, ShopLimitType, TradeStatus, VipLevel } from './types';

export const VIP_RATES: Record<VipLevel, number> = {
  0: 0.4,
  1: 0.5,
  2: 0.55,
  3: 0.6,
  4: 0.65,
  5: 0.7,
  6: 0.8,
  7: 0.9,
};

export const VIP_LABELS = ['V0', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7'];

export const SPECIAL_LABELS = {
  pre: '预版卡',
  error: '错版卡',
  restricted: '限制交易',
} as const;

export const ADDON_LABELS = {
  only1: 'Only1',
  signature: '签名',
  shape3d: '3D/异形卡',
  back: '卡背内容',
} as const;

/** 附加项对卡面价值的影响说明，用于表单与计算器提示。 */
export const ADDON_HINTS: Record<AddonType, string> = {
  only1: '卡面价值 ×1.4',
  signature: '卡面价值 ×1.2',
  shape3d: '卡面价值 ×1.1',
  back: '卡面价值 +1,000 TB',
};

/** 特殊卡类型说明：勾选后不再自动估价，需手填卡面价值。 */
export const SPECIAL_HINTS: Record<string, string> = {
  pre: '官方未正式发行',
  error: '官方承认的印刷错误',
  restricted: '官方限定流通',
};

export const AUCTION_STATUS_TEXT: Record<AuctionStatus, string> = {
  pending: '未开始',
  active: '进行中',
  ended: '已结束',
  cancelled: '已取消',
};

export const AUCTION_STATUS_CLASS: Record<AuctionStatus, string> = {
  pending: 'bg-blue-500/15 text-blue-200',
  active: 'bg-emerald-500/15 text-emerald-200',
  ended: 'bg-zinc-500/20 text-zinc-300',
  cancelled: 'bg-red-500/15 text-red-200',
};

export const ORDER_STATUS_TEXT: Record<OrderStatus, string> = {
  unpaid: '未支付',
  paid: '已付款待核销',
  pending_delivery: '已付款待交付',
  delivered: '已交付',
  refunded: '已退款',
  cancelled: '已取消',
};

export const ORDER_TYPE_TEXT: Record<OrderType, string> = {
  card: '卡片',
  shop: '商城',
  auction: '拍卖',
};

export const TRADE_STATUS_TEXT: Record<TradeStatus, string> = {
  on_sale: '在售',
  pending_payment: '待付款',
  pending_delivery: '待核销',
  delivered: '已完成',
  refunded: '已退款',
  cancelled: '已取消',
};

export const SHOP_LIMIT_TEXT: Record<ShopLimitType, string> = {
  none: '不限购',
  total: '总限购',
  weekly: '每周限购',
  monthly: '每月限购',
  yearly: '每年限购',
};

/**
 * 限购周期口径的文案前缀，用于「本周已购 2 件」这类提示。
 * 'none'（不限购）没有周期，不在此表中。
 */
export const SHOP_LIMIT_WINDOW_TEXT: Record<Exclude<ShopLimitType, 'none'>, string> = {
  total: '累计',
  weekly: '本周',
  monthly: '本月',
  yearly: '本年',
};

/**
 * 商城单笔购买数量上限（平台硬规则，与商品的限购配置无关）。
 * 前端输入框与后端校验共用同一个值，避免「界面能填、后端拒绝」。
 */
export const SHOP_MAX_SINGLE_QUANTITY = 99;

/* ── 卡片代号 ───────────────────────────────────────────────── */

/**
 * 卡片代号的取值范围。
 *
 * 卡片代号就是卡面最下面方框里的那个数字（卡面版式里的「人员代号」），
 * 因此上限与识别规则里的口径一致（1-9999）。
 */
export const CARD_CODE_MIN = 1;
export const CARD_CODE_MAX = 9999;

/**
 * 卡片代号是否合法：纯数字，且落在 1-9999 之间。
 *
 * 前后端共用同一个判断，避免「界面能填、后端拒绝」。
 * 代号是标识符而不是数量，所以按字符串校验（保留用户输入的原样数字，如 "007"）。
 */
export function isValidCardCode(value: unknown): boolean {
  const text = String(value ?? '').trim();
  if (!/^\d+$/.test(text)) return false;
  const num = Number(text);
  return num >= CARD_CODE_MIN && num <= CARD_CODE_MAX;
}

/**
 * 卡片展示名：系列名-代号（如「2025周年庆-1」）。
 *
 * 库里只存「系列（seriesId）+ 代号（cardCode）」两个字段，展示名现场合成：
 * 这样系列改名后各处展示会跟着变，不会出现「库里编号和实际系列对不上」的旧问题。
 */
export function cardDisplayName(seriesName: string | undefined, cardCode: string | undefined): string {
  const name = String(seriesName ?? '').trim();
  const code = String(cardCode ?? '').trim();
  if (!name) return code;
  if (!code) return name;
  return `${name}-${code}`;
}

/**
 * 按系列列表解析卡片展示名。
 *
 * 优先用系列表里的实时名称（state.series / draft.series），
 * 找不到时退回卡片自带的 seriesName 快照。
 */
export function cardTitle(
  card: { seriesId?: string; seriesName?: string; cardCode?: string },
  seriesList?: Array<{ id: string; name: string }>,
): string {
  const live = seriesList?.find((item) => item.id === card.seriesId)?.name;
  return cardDisplayName(live ?? card.seriesName, card.cardCode);
}

/**
 * 把限购规则渲染成「每周限购 2 件」这样的完整短语。
 * 不限购时只说「不限购」，不拼件数。
 */
export function shopLimitText(limitType: ShopLimitType, limitCount: number): string {
  if (limitType === 'none') return SHOP_LIMIT_TEXT.none;
  return `${SHOP_LIMIT_TEXT[limitType]} ${limitCount} 件`;
}

/** 限购周期口径（total / weekly / monthly / yearly）。不限购时返回 null。 */
export function shopLimitWindow(limitType: ShopLimitType): Exclude<ShopLimitType, 'none'> | null {
  return limitType === 'none' ? null : limitType;
}

/** 超出限购时的报错文案，按限购方式区分口径。 */
export function shopLimitExceededText(limitType: ShopLimitType, limitCount: number): string {
  if (limitType === 'none') return '已达限购数量';
  return `已达${SHOP_LIMIT_TEXT[limitType]}数量（${limitCount} 件）`;
}

export function simpleHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function verifyHash(input: string, hash?: string | null): boolean {
  return Boolean(hash && simpleHash(input) === hash);
}

export function formatTb(value: number): string {
  return Math.round(value).toLocaleString('zh-CN');
}

/**
 * 带 TB 单位的金额格式化。全站金额展示统一走这个函数，
 * 避免出现「12,000」这种看不出单位的裸数字。
 */
export function formatTbUnit(value: number): string {
  return `${formatTb(value)} TB`;
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDate(value?: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleDateString('zh-CN');
}

export function todayLocalDate(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

export function addDays(base: string | Date, days: number): string {
  const date = new Date(base);
  date.setDate(date.getDate() + days);
  return date.toISOString();
}

export function daysUntil(value?: string | null): number {
  if (!value) return 0;
  const ms = new Date(value).getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / 86400000));
}

export function isBanned(user: { banUntil?: string | null }): boolean {
  return Boolean(user.banUntil && new Date(user.banUntil).getTime() > Date.now());
}

export function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function randomCodeBlock(length: number): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

export function makeTradeCode(): string {
  const now = new Date();
  const date = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('');
  return `TWT${date}${randomCodeBlock(4)}`;
}

export function makeDeliveryCode(prefix: 'CARD' | 'SHOP'): string {
  return `${prefix}-${randomCodeBlock(4)}-${randomCodeBlock(4)}`;
}

export function makeOrderCode(): string {
  return `ORD-${todayLocalDate().replace(/-/g, '')}-${randomCodeBlock(5)}`;
}

export interface ICardPriceInput {
  ability: number;
  advance: number;
  enhance: number;
  breakLevel: number;
  addons: AddonType[];
}

export function tieredValue(level: number, ranges: Array<[number, number]>): number {
  let result = 0;
  let floor = 0;
  for (const [ceiling, unit] of ranges) {
    const used = Math.min(level, ceiling);
    if (used > floor) result += (used - floor) * unit;
    floor = used;
  }
  return result;
}

export function getAbilityBaseValue(ability: number): number {
  const normalized = Math.max(0, Math.min(149, Math.round(ability)));
  if (normalized <= 141) return 10000;
  const table: Record<number, number> = {
    142: 12000,
    143: 14000,
    // 规则文档原文写为 1600TB；按相邻档位与线上卡面反推为 16000TB。
    144: 16000,
    145: 18000,
    146: 20000,
    147: 24000,
    148: 26000,
    149: 30000,
  };
  return table[normalized] ?? 10000;
}

export function calculateCardParts(input: ICardPriceInput) {
  const ability = Math.max(0, Math.min(149, Math.round(Number(input.ability) || 0)));
  const advance = Math.max(0, Math.min(15, Math.round(input.advance)));
  const enhance = Math.max(0, Math.min(20, Math.round(input.enhance)));
  const breakLevel = Math.max(0, Math.min(8, Math.round(input.breakLevel)));
  const base = getAbilityBaseValue(ability);
  const advanceValue = tieredValue(advance, [
    [5, 300],
    [10, 450],
    [14, 600],
    [15, 800],
  ]);
  const enhanceValue = tieredValue(enhance, [
    [5, 100],
    [10, 150],
    [15, 200],
    [19, 300],
    [20, 450],
  ]);
  const breakValue = tieredValue(breakLevel, [
    [3, 500],
    [5, 300],
    [7, 300],
    [8, 300],
  ]);
  const ordinarySubtotal = base + advanceValue + enhanceValue + breakValue;
  const addonMultiplier = input.addons.reduce((total, addon) => {
    if (addon === 'only1') return total * 1.4;
    if (addon === 'signature') return total * 1.2;
    if (addon === 'shape3d') return total * 1.1;
    return total;
  }, 1);
  const cardBackValue = input.addons.includes('back') ? 1000 : 0;
  return {
    ability,
    advance,
    enhance,
    breakLevel,
    base,
    advanceValue,
    enhanceValue,
    breakValue,
    ordinarySubtotal,
    addonMultiplier,
    cardBackValue,
  };
}

export function calculateCardValue(input: ICardPriceInput): number {
  const parts = calculateCardParts(input);
  return Math.round(parts.ordinarySubtotal * parts.addonMultiplier + parts.cardBackValue);
}

export function sellerReceive(price: number, vip: VipLevel): number {
  return Math.round(price * VIP_RATES[vip]);
}

export function checkinReward(vip: VipLevel): number {
  const roll = Math.random();
  if (vip === 7) {
    if (roll < 0.6) return 2000;
    if (roll < 0.999) return 10000;
    return 1000000;
  }
  if (vip >= 4) {
    if (roll < 0.9) return 1000;
    if (roll < 0.99) return 5000;
    return 20000;
  }
  if (roll < 0.9) return 100;
  if (roll < 0.99) return 1000;
  return 10000;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function readFileAsDataUrl(file: File, maxSize = 900): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('图片解析失败'));
      image.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
        const width = Math.round(image.width * scale);
        const height = Math.round(image.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) {
          resolve(String(reader.result));
          return;
        }
        context.drawImage(image, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.86));
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * 读取卡面原图，供视觉识别使用。
 *
 * 与 readFileAsDataUrl 的区别：识别需要看清属性行里的小数字
 * （红色空心三角 / 绿色空心圆里的数字通常只有十几个像素高），
 * 900px 的存档图不足以分辨，因此这里用更高分辨率与更高压缩质量。
 * 只在识别时用一次，不入库，避免数据库膨胀。
 */
export function readCardImageForRecognition(file: File, maxSize = 1800): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('图片解析失败'));
      image.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
        const width = Math.round(image.width * scale);
        const height = Math.round(image.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) {
          resolve(String(reader.result));
          return;
        }
        context.drawImage(image, 0, 0, width, height);
        // 质量取 0.92：小字号的笔画在高压缩下容易糊成一团。
        resolve(canvas.toDataURL('image/jpeg', 0.92));
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
