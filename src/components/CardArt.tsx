import type { ICardBase, ICardSeries } from '@/lib/types';
import { ADDON_LABELS, cardTitle, SPECIAL_LABELS, VIP_LABELS } from '@/lib/twt';

type CardArtProps = {
  card: ICardBase;
  series?: ICardSeries;
  sellerVip?: number;
  className?: string;
};

export function CardArt({ card, series, sellerVip, className = '' }: CardArtProps) {
  const seriesName = series?.name ?? 'TWT';
  const title = cardTitle(card, series ? [series] : undefined);
  const imageDataUrl = card.imageDataUrl || series?.defaultImageDataUrl;
  const specialText = card.specials.map((item) => SPECIAL_LABELS[item]);
  const addonText = card.addons.map((item) => ADDON_LABELS[item]);
  return (
    <div className={`relative overflow-hidden rounded-xl border border-gold-600/30 bg-gradient-to-br from-[#141210] via-[#0D0C0A] to-black ${className}`}>
      {imageDataUrl ? (
        <img src={imageDataUrl} alt={title} className="absolute inset-0 h-full w-full object-cover opacity-90" />
      ) : (
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_18%,hsl(43_55%_47%/0.16),transparent_42%),linear-gradient(135deg,rgba(255,255,255,0.04),transparent)]" />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/88 via-black/28 to-black/18" />
      <div className="relative flex h-full flex-col justify-between p-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.22em] text-gold-400/80">{seriesName}</div>
            <div className="mt-1 line-clamp-2 text-sm font-bold text-white">{title}</div>
          </div>
          {sellerVip !== undefined && (
            <span className="rounded border border-gold-500/40 bg-gold-600/20 px-1.5 py-0.5 text-[10px] font-bold text-gold-300" title="卖家 VIP 等级，决定卖家到手比例">
              卖家 {VIP_LABELS[sellerVip]}
            </span>
          )}
        </div>
        <div className="flex flex-1 items-center justify-center">
          <div className="flex h-20 w-16 items-center justify-center rounded-lg border border-gold-400/20 bg-white/5 shadow-inner">
            <div className="text-center">
              <div className="text-[10px] leading-none text-gold-200/70">基础能力值</div>
              <div className="text-gold-gradient mt-0.5 text-2xl font-black">{card.ability}</div>
            </div>
          </div>
        </div>
        <div className="space-y-1">
          <div className="grid grid-cols-3 gap-1 text-center text-[10px] text-zinc-300">
            <span className="rounded bg-black/35 py-1">进阶 {card.advance} 级</span>
            <span className="rounded bg-black/35 py-1">强化 {card.enhance} 级</span>
            <span className="rounded bg-black/35 py-1">突破 {card.breakLevel} 级</span>
          </div>
          {(specialText.length > 0 || addonText.length > 0) && (
            <div className="flex flex-wrap gap-1">
              {specialText.map((text) => (
                <span key={text} className="rounded bg-red-500/20 px-1.5 py-0.5 text-[9px] font-bold text-red-200">{text}</span>
              ))}
              {addonText.map((text) => (
                <span key={text} className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-200">{text}</span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
