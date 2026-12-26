import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CardArt } from '@/components/CardArt';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NumberField } from '@/components/NumberField';
import { PaymentDialog } from '@/components/PaymentDialog';
import { useApp } from '@/state/AppContext';
import { cardTitle, formatDateTime, formatTbUnit, VIP_LABELS, AUCTION_STATUS_TEXT, AUCTION_STATUS_CLASS } from '@/lib/twt';
import { fadeUp, staggerContainer, staggerItem } from '@/lib/motion';
import { toast } from 'sonner';

export default function AuctionDetailPage() {
  const { id } = useParams();
  const { state, currentUser, getAuctionStatus, placeBid, settleAuction, cancelAuction } = useApp();
  const [amount, setAmount] = useState(0);
  const [payOpen, setPayOpen] = useState(false);
  const auction = state.auctions.find((item) => item.id === id);
  const bids = useMemo(() => state.bids.filter((bid) => bid.auctionId === id).sort((a, b) => b.amount - a.amount), [state.bids, id]);
  if (!auction) return <div className="rounded-xl border border-dashed border-white/[0.12] p-8 text-center text-muted-foreground">拍卖不存在</div>;
  const status = getAuctionStatus(auction);
  const highest = bids[0];
  const seller = state.users.find((user) => user.id === auction.sellerId);
  const winnerUser = state.users.find((user) => user.id === auction.winnerId);
  const series = state.series.find((item) => item.id === auction.seriesId);
  const myBid = bids.find((bid) => bid.userId === currentUser.id);
  // 首次出价才需要支付密码；已参与过的用户直接提交（#23）。
  const needPin = !myBid;
  const minNext = highest ? highest.amount + auction.minIncrement : auction.startPrice;
  const canSettle = status === 'ended' && currentUser.role === 'admin';

  const submitBid = async (pin: string) => {
    const error = await placeBid(auction.id, amount, pin);
    setPayOpen(false);
    if (error) toast.error(error);
    else toast.success(needPin ? '出价成功，保证金已冻结' : '加价成功');
  };

  const onBidClick = () => {
    if (amount <= 0) {
      toast.error('请填写出价金额');
      return;
    }
    // 免密加价时直接提交，不弹支付密码框。
    if (!needPin) void submitBid('');
    else setPayOpen(true);
  };

  return (
    <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid gap-5 lg:grid-cols-[380px_1fr]">
      <motion.div variants={fadeUp}>
        <Card><CardContent className="p-4"><CardArt card={auction} series={series} sellerVip={seller?.vip} className="h-96" /></CardContent></Card>
      </motion.div>
      <motion.div variants={fadeUp} className="space-y-5">
        <Card>
          <CardHeader className="flex-row items-start justify-between">
            <div>
              <CardTitle className="text-2xl">{cardTitle(auction, state.series)}</CardTitle>
              <div className="mt-2 text-sm text-muted-foreground">拍卖开始 {formatDateTime(auction.startAt)} · 拍卖截止 {formatDateTime(auction.endAt)}</div>
            </div>
            <Badge className={AUCTION_STATUS_CLASS[status]}>{AUCTION_STATUS_TEXT[status]}</Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 md:grid-cols-3">
              <div className="rounded-lg bg-muted p-3"><div className="text-xs text-muted-foreground">起拍价（TB）</div><div className="font-bold text-gold-400">{formatTbUnit(auction.startPrice)}</div></div>
              <div className="rounded-lg border border-gold-500/20 bg-gold-600/10 p-3"><div className="text-xs text-muted-foreground">当前最高出价（TB）</div><div className="text-gold-gradient text-lg font-black">{highest ? formatTbUnit(highest.amount) : '暂无'}</div></div>
              <div className="rounded-lg bg-muted p-3"><div className="text-xs text-muted-foreground">每次最低加价（TB）</div><div className="font-bold">{formatTbUnit(auction.minIncrement)}</div></div>
            </div>
            <div className="text-sm text-muted-foreground">
              卖家 {seller?.username}（{seller ? `VIP ${VIP_LABELS[seller.vip]}` : ''}）；我的保证金：{myBid ? formatTbUnit(myBid.deposit) : '未参与出价'}。
            </div>
            {status === 'active' && auction.sellerId !== currentUser.id && (
              <div className="grid max-w-md gap-2">
                <Label htmlFor="bid-amount">我的出价（TB）</Label>
                <NumberField id="bid-amount" aria-label="我的出价" min={minNext} value={amount} onChange={setAmount} placeholder={`最低 ${formatTbUnit(minNext)}`} />
                <p className="text-xs text-muted-foreground">
                  本次报价不得低于当前最高价 + 最低加价；首次出价将冻结 10,000 TB 保证金。
                  {/* 首次出价后本场加价免密，避免每次跟价都要重新输入支付密码（#23）。 */}
                  {myBid ? '你已参与本场拍卖，后续加价无需再输入支付密码。' : '首次参与需输入 6 位支付密码确认。'}
                </p>
                <Button className="justify-self-start" onClick={onBidClick}>提交出价</Button>
              </div>
            )}
            {status === 'active' && auction.sellerId === currentUser.id && <Button variant="destructive" onClick={async () => {
              const penaltyText = bids[0]
                ? `取消将按当前最高出价的 50% 罚款（${formatTbUnit(Math.round(bids[0].amount * 0.5))}）`
                : `取消将按卡面价值的 20% 罚款（${formatTbUnit(Math.round(auction.faceValue * 0.2))}）`;
              if (!window.confirm(`确定要取消这场拍卖吗？${penaltyText}，且不可恢复。`)) return;
              const error = await cancelAuction(auction.id);
              if (error) { toast.error(error); return; }
              toast.success('拍卖已取消');
            }}>取消拍卖</Button>}
            {canSettle && <Button onClick={async () => { const error = await settleAuction(auction.id); if (error) toast.error(error); else toast.success('已结算'); }}>管理员结算</Button>}
            {status === 'ended' && <div className="rounded-lg border bg-muted p-4">{highest ? <>成交价 <span className="font-bold text-gold-400">{formatTbUnit(highest.amount)}</span>{winnerUser ? <>，中拍人：<span className="font-bold">{winnerUser.username}</span></> : ''}；中拍人可在「我的订单」完成付款。</> : '无人出价，自动作废'}</div>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-lg">出价记录（共 {bids.length} 次）</CardTitle></CardHeader>
          <CardContent>
            <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-2">
              <div className="hidden grid-cols-[1fr_1fr_1fr] gap-3 px-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:grid">
                <span>出价人</span><span>出价时间</span><span className="text-right">出价金额（TB）</span>
              </div>
              {bids.map((bid, index) => {
                const user = state.users.find((item) => item.id === bid.userId);
                return (
                  <motion.div
                    key={bid.id}
                    variants={staggerItem}
                    className={`grid items-center gap-3 rounded-lg px-3 py-2 text-sm sm:grid-cols-[1fr_1fr_1fr] ${index === 0 ? 'border border-gold-500/25 bg-gold-600/10' : 'bg-muted/40'}`}
                  >
                    <span className="font-medium">{user?.username ?? '已注销用户'}{index === 0 && <span className="text-gold-400"> · 当前领先</span>}</span>
                    <span className="text-muted-foreground">{formatDateTime(bid.createdAt)}</span>
                    <span className="font-bold text-gold-400 sm:text-right">{formatTbUnit(bid.amount)}</span>
                  </motion.div>
                );
              })}
              {bids.length === 0 && <div className="text-muted-foreground">暂无出价</div>}
            </motion.div>
          </CardContent>
        </Card>
      </motion.div>
      <PaymentDialog
        open={payOpen}
        onOpenChange={setPayOpen}
        title="确认拍卖出价"
        description="首次出价将冻结 10,000 TB 保证金；未中标将在结算后退还。"
        confirmText="确认出价"
        warnNoRefund={false}
        onConfirm={submitBid}
      />
    </motion.div>
  );
}
