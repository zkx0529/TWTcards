import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CardArt } from '@/components/CardArt';
import { useApp } from '@/state/AppContext';
import { cardTitle, formatDateTime, formatTbUnit, AUCTION_STATUS_TEXT, AUCTION_STATUS_CLASS } from '@/lib/twt';
import { fadeUp, staggerContainer, staggerItem } from '@/lib/motion';
import { Plus } from 'lucide-react';

export default function AuctionPage() {
  const { state, getAuctionStatus } = useApp();
  const auctions = [...state.auctions].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return (
    <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={fadeUp} className="relative overflow-hidden rounded-2xl border border-white/[0.08] p-6">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_50%_60%_at_15%_0%,hsl(43_55%_47%/0.08),transparent)]" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-black text-white">拍卖中心</h1>
            <p className="mt-2 text-sm text-muted-foreground">参与先扣 10,000 TB 保证金；成交后扣 5% 手续费；无人出价自动作废。</p>
          </div>
          <Button asChild disabled={false}><Link to="/auction/create"><Plus className="mr-1 h-4 w-4" />发起拍卖（V4+）</Link></Button>
        </div>
      </motion.div>
      <motion.div key={auctions.length} variants={staggerContainer} initial="hidden" animate="show" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {auctions.map((auction) => {
          const status = getAuctionStatus(auction);
          const bids = state.bids.filter((bid) => bid.auctionId === auction.id).sort((a, b) => b.amount - a.amount);
          const series = state.series.find((item) => item.id === auction.seriesId);
          const seller = state.users.find((user) => user.id === auction.sellerId);
          return (
            <motion.div key={auction.id} variants={staggerItem}>
              <Card className="h-full overflow-hidden card-lift">
                <CardContent className="p-3">
                  <CardArt card={auction} series={series} sellerVip={seller?.vip} className="h-56" />
                  <div className="mt-3 space-y-2">
                    <div className="flex items-center justify-between"><span className="font-bold">{cardTitle(auction, state.series)}</span><Badge className={AUCTION_STATUS_CLASS[status]}>{AUCTION_STATUS_TEXT[status]}</Badge></div>
                    <div className="text-xs text-muted-foreground">拍卖截止 {formatDateTime(auction.endAt)}</div>
                    <div className="grid grid-cols-2 gap-2 text-sm">
                      <div className="rounded bg-muted p-2"><div className="text-xs text-muted-foreground">起拍价（TB）</div><div className="font-bold text-gold-400">{formatTbUnit(auction.startPrice)}</div></div>
                      <div className="rounded border border-gold-500/20 bg-gold-600/10 p-2"><div className="text-xs text-muted-foreground">当前最高出价（TB）</div><div className="font-bold text-gold-300">{bids[0] ? formatTbUnit(bids[0].amount) : '暂无'}</div></div>
                    </div>
                    <Button asChild className="w-full"><Link to={`/auction/${auction.id}`}>查看拍卖</Link></Button>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          );
        })}
      </motion.div>
      {auctions.length === 0 && (
        <motion.div variants={fadeUp} className="rounded-xl border border-dashed border-white/[0.12] p-8 text-center">
          <div className="text-base font-bold text-white">暂无拍卖</div>
          <div className="mt-1 text-sm text-muted-foreground">V4 及以上用户可发起拍卖。开始前请准备卡面图片和卡片代号。</div>
        </motion.div>
      )}
    </motion.div>
  );
}
