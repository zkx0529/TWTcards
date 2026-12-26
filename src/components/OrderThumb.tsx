import type { IAppState, ICardBase, IOrder } from '@/lib/types';

/**
 * 订单缩略图：优先展示商品 / 卡面图片。
 *
 * 需求（#3）：订单列表里的图片应该是「买的东西长什么样」，
 * 而不是核销码二维码 —— 核销码以文字形式展示在订单信息里就够了。
 *
 * 商城订单用商品图；卡片 / 拍卖订单用卡面图（没有则退回系列默认图）；
 * 都没有时给出占位块，避免出现空白。
 */
export function OrderThumb({
  order,
  state,
  size = 96,
  className = '',
}: {
  order: IOrder;
  state: IAppState;
  size?: number;
  className?: string;
}) {
  const shopItem = order.itemId ? state.shopItems.find((item) => item.id === order.itemId) : undefined;
  const card = order.tradeId
    ? state.trades.find((trade) => trade.id === order.tradeId)
    : order.auctionId
      ? state.auctions.find((auction) => auction.id === order.auctionId)
      : undefined;
  const series = card ? state.series.find((item) => item.id === card.seriesId) : undefined;
  return (
    <Thumb
      imageDataUrl={shopItem?.imageDataUrl ?? card?.imageDataUrl ?? series?.defaultImageDataUrl}
      ability={card?.ability}
      size={size}
      className={className}
    />
  );
}

/** 卡面缩略图：用于交易 / 拍卖列表（没有订单记录时）。 */
export function CardThumb({
  card,
  series,
  size = 96,
  className = '',
}: {
  card: ICardBase;
  series?: { defaultImageDataUrl?: string };
  size?: number;
  className?: string;
}) {
  return (
    <Thumb
      imageDataUrl={card.imageDataUrl ?? series?.defaultImageDataUrl}
      ability={card.ability}
      size={size}
      className={className}
    />
  );
}

function Thumb({
  imageDataUrl,
  ability,
  size,
  className,
}: {
  imageDataUrl?: string;
  ability?: number;
  size: number;
  className: string;
}) {
  const boxStyle = { width: size, height: size };

  if (imageDataUrl) {
    return (
      <img
        src={imageDataUrl}
        alt="商品图"
        className={`shrink-0 rounded-lg border border-white/10 object-cover ${className}`}
        style={boxStyle}
      />
    );
  }

  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-lg border border-white/10 bg-gradient-to-br from-[#141210] via-[#0D0C0A] to-black ${className}`}
      style={boxStyle}
    >
      {ability !== undefined ? (
        <div className="text-center">
          <div className="text-[10px] leading-none text-gold-200/70">能力值</div>
          <div className="mt-0.5 text-xl font-black text-gold-gradient">{ability}</div>
        </div>
      ) : (
        <div className="text-lg font-black tracking-[0.2em] text-gold-600/70">PACK</div>
      )}
    </div>
  );
}
