import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CardThumb, OrderThumb } from '@/components/OrderThumb';
import { PaymentDialog } from '@/components/PaymentDialog';
import { useApp } from '@/state/AppContext';
import { cardTitle, formatDateTime, formatTbUnit, ORDER_STATUS_TEXT, ORDER_TYPE_TEXT, TRADE_STATUS_TEXT, AUCTION_STATUS_TEXT } from '@/lib/twt';
import { fadeUp, staggerContainer, staggerItem } from '@/lib/motion';
import { toast } from 'sonner';

/**
 * 「我的订单」聚合页。
 *
 * 把原先分散在「我的交易」「我的拍卖」「我的订单」三个页面的内容合并到一处，
 * 用标签页切换，避免同一批数据在多个入口重复出现（关联需求：#15 合并页面、#6 去重按钮）。
 * 路由 /my-trades 与 /my-auctions 保留为跳转别名，老链接不会 404。
 */
export default function MyOrdersPage() {
  const { state, currentUser, refundOrder, payOrder, getAuctionStatus, cancelTrade } = useApp();
  const [payingId, setPayingId] = useState('');
  const [tab, setTab] = useState('orders');

  const allOrders = useMemo(
    () => state.orders
      .filter((order) => order.buyerId === currentUser.id || currentUser.role === 'admin')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [state.orders, currentUser.id, currentUser.role],
  );
  const selling = state.trades.filter((trade) => trade.sellerId === currentUser.id);
  const buying = state.trades.filter((trade) => trade.buyerId === currentUser.id);
  const myAuctions = state.auctions.filter((auction) => auction.sellerId === currentUser.id);
  const myBids = state.bids.filter((bid) => bid.userId === currentUser.id);

  const orderGroups = {
    all: allOrders,
    paid: allOrders.filter((order) => ['paid', 'pending_delivery', 'delivered'].includes(order.status)),
    unpaid: allOrders.filter((order) => order.status === 'unpaid'),
  };

  const renderOrders = (orders: typeof allOrders) => (
    <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-3">
      {orders.map((order) => {
        const item = state.shopItems.find((shopItem) => shopItem.id === order.itemId);
        const trade = state.trades.find((entry) => entry.id === order.tradeId);
        const buyer = state.users.find((user) => user.id === order.buyerId);
        return (
          <motion.div key={order.id} variants={staggerItem}>
            {/* 整张卡片可点击进入订单详情（#16） */}
            <Link
              to={`/order/${order.id}`}
              className="card-lift flex flex-wrap items-center gap-4 rounded-xl border border-white/[0.08] bg-card p-4 transition-colors hover:border-gold-500/30"
            >
              {/* 缩略图展示商品 / 卡面图片；核销码以文字形式显示在下方的「交付码」行 */}
              <OrderThumb order={order} state={state} size={96} />
              <div className="min-w-60 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-bold">
                  <span>{item?.name ?? (trade ? cardTitle(trade, state.series) : order.name)}{order.quantity > 1 ? ` × ${order.quantity}` : ''}</span>
                  <Badge>{ORDER_STATUS_TEXT[order.status]}</Badge>
                  <Badge variant="outline">{ORDER_TYPE_TEXT[order.type]}</Badge>
                </div>
                <div className="mt-1 text-xs text-muted-foreground">订单号 {order.code} · 下单时间 {formatDateTime(order.createdAt)} · 买家 {buyer?.username}</div>
                {order.deliveryCode && <div className="mt-1 text-xs text-muted-foreground">交付码 <span className="font-mono text-sm text-gold-300">{order.deliveryCode}</span></div>}
                {order.dueAt && order.status === 'unpaid' && <div className="mt-1 text-xs text-destructive">付款截止：{formatDateTime(order.dueAt)}</div>}
              </div>
              <div className="text-right">
                <div className="text-[11px] uppercase tracking-wide text-muted-foreground">订单金额（TB）</div>
                <div className="text-lg font-bold text-gold-400">{formatTbUnit(order.amount)}</div>
                <div className="text-xs text-muted-foreground">查看详情 →</div>
              </div>
            </Link>
            {/* 支付与退款属于卡片外的独立动作，避免点击卡片时误触发 */}
            {order.buyerId === currentUser.id && order.status === 'unpaid' ? (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button onClick={() => setPayingId(order.id)}>立即付款</Button>
              </div>
            ) : null}
            {currentUser.role === 'admin' && !['refunded', 'delivered'].includes(order.status) ? (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button variant="destructive" onClick={async () => {
                  if (!window.confirm(`确定要退款订单 ${order.code} 吗？已付款金额将退回买家，不可撤销。`)) return;
                  const error = await refundOrder(order.id);
                  if (error) toast.error(error);
                  else toast.success('退款成功');
                }}>管理员退款</Button>
              </div>
            ) : null}
          </motion.div>
        );
      })}
      {orders.length === 0 && <div className="rounded-lg border border-dashed border-white/[0.12] p-8 text-center text-muted-foreground">暂无订单</div>}
    </motion.div>
  );

  const renderTrades = (trades: typeof selling, seller: boolean) => (
    <motion.div key={seller ? 'selling' : 'buying'} variants={staggerContainer} initial="hidden" animate="show" className="space-y-3">
      {trades.map((trade) => {
        const buyer = state.users.find((user) => user.id === trade.buyerId);
        const order = state.orders.find((item) => item.tradeId === trade.id);
        const series = state.series.find((item) => item.id === trade.seriesId);
        return (
          <motion.div key={trade.id} variants={staggerItem}>
            <Card className="card-lift">
              <CardContent className="flex flex-wrap items-center gap-4 p-4">
                {/* 卡面缩略图：展示商品本身，而不是核销码二维码 */}
                <CardThumb card={trade} series={series} size={96} />
                <div className="min-w-48 flex-1">
                  <div className="flex items-center gap-2">
                    <Link to={`/trade/${trade.id}`} className="font-bold text-white transition-colors hover:text-gold-300">{cardTitle(trade, state.series)}</Link>
                    <Badge>{TRADE_STATUS_TEXT[trade.status]}</Badge>
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">交易编码 {trade.code} · 发布于 {formatDateTime(trade.createdAt)}</div>
                  {buyer && <div className="mt-1 text-xs text-muted-foreground">买家：{buyer.username}{order?.dueAt ? ` · 付款截止 ${order.dueAt.slice(0, 10)}` : ''}</div>}
                  {order?.deliveryCode && (
                    <div className="mt-1 text-xs text-muted-foreground">
                      交付码（需管理员核销）<span className="font-mono text-sm text-gold-300">{order.deliveryCode}</span>
                    </div>
                  )}
                </div>
                <div className="text-right">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground">售价（TB）</div>
                  <div className="font-bold text-gold-400">{formatTbUnit(trade.price)}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">卡面价值 {formatTbUnit(trade.faceValue)}</div>
                </div>
                {seller && trade.status === 'on_sale' && (
                  <div className="flex gap-2">
                    <Button variant="secondary" asChild><Link to={`/trade/${trade.id}/edit`}>修改</Link></Button>
                    <Button variant="destructive" onClick={async () => {
                      if (!window.confirm('确定要取消这笔交易吗？取消后不可恢复。')) return;
                      const error = await cancelTrade(trade.id);
                      if (error) toast.error(error);
                      else toast.success('已取消');
                    }}>取消</Button>
                  </div>
                )}
                {!seller && trade.status === 'pending_payment' && <Button onClick={() => setPayingId(trade.id)}>立即付款</Button>}
              </CardContent>
            </Card>
          </motion.div>
        );
      })}
      {trades.length === 0 && <div className="rounded-lg border border-dashed border-white/[0.12] p-8 text-center text-muted-foreground">暂无记录</div>}
    </motion.div>
  );

  return (
    <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-5">
      <motion.div variants={fadeUp} className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[radial-gradient(ellipse_50%_60%_at_15%_0%,hsl(43_55%_47%/0.08),transparent)] p-6">
        <h1 className="text-2xl font-black text-white">我的订单</h1>
        <p className="mt-1 text-sm text-muted-foreground">订单、交易与拍卖记录统一在此查看；拍卖成交订单请在付款期限内完成支付。</p>
      </motion.div>
      <motion.div variants={fadeUp}>
        <Card>
          <CardHeader><CardTitle>我的订单 · 交易 · 拍卖</CardTitle></CardHeader>
          <CardContent>
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList className="flex-wrap">
                <TabsTrigger value="orders">订单</TabsTrigger>
                <TabsTrigger value="selling">我卖出的</TabsTrigger>
                <TabsTrigger value="buying">我买入的</TabsTrigger>
                <TabsTrigger value="auctions">我发起的拍卖</TabsTrigger>
                <TabsTrigger value="bids">我参与的出价</TabsTrigger>
              </TabsList>
              <TabsContent value="orders" className="mt-4">
                <Tabs defaultValue="all">
                  <TabsList><TabsTrigger value="all">全部</TabsTrigger><TabsTrigger value="paid">已支付</TabsTrigger><TabsTrigger value="unpaid">未支付</TabsTrigger></TabsList>
                  {(['all', 'paid', 'unpaid'] as const).map((key) => <TabsContent key={key} value={key} className="mt-4">{renderOrders(orderGroups[key])}</TabsContent>)}
                </Tabs>
              </TabsContent>
              <TabsContent value="selling" className="mt-4">{renderTrades(selling, true)}</TabsContent>
              <TabsContent value="buying" className="mt-4">{renderTrades(buying, false)}</TabsContent>
              <TabsContent value="auctions" className="mt-4">
                <div className="space-y-3">
                  {myAuctions.map((auction) => {
                    const status = getAuctionStatus(auction);
                    const highest = state.bids.filter((bid) => bid.auctionId === auction.id).sort((a, b) => b.amount - a.amount)[0];
                    return (
                      <Card key={auction.id} className="card-lift">
                        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Link to={`/auction/${auction.id}`} className="font-bold hover:text-gold-300">{cardTitle(auction, state.series)}</Link>
                              <Badge>{AUCTION_STATUS_TEXT[status]}</Badge>
                            </div>
                            <div className="mt-1 text-xs text-muted-foreground">截止时间 {formatDateTime(auction.endAt)} · 起拍价 {formatTbUnit(auction.startPrice)}</div>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-bold text-gold-400">{highest ? formatTbUnit(highest.amount) : '暂无出价'}</span>
                            <Button asChild variant="outline" size="sm"><Link to={`/auction/${auction.id}`}>查看详情</Link></Button>
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                  {myAuctions.length === 0 && <div className="rounded-lg border border-dashed border-white/[0.12] p-8 text-center text-muted-foreground">暂无发起的拍卖</div>}
                </div>
              </TabsContent>
              <TabsContent value="bids" className="mt-4">
                <div className="space-y-3">
                  {myBids.map((bid) => {
                    const auction = state.auctions.find((item) => item.id === bid.auctionId);
                    return (
                      <Card key={bid.id} className="card-lift">
                        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
                          <Link to={`/auction/${bid.auctionId}`} className="font-bold hover:text-gold-300">{auction ? cardTitle(auction, state.series) : '拍卖已删除'}</Link>
                          <div className="text-sm">
                            <span className="font-bold text-gold-400">我的出价 {formatTbUnit(bid.amount)}</span>
                            <span className="ml-3 text-muted-foreground">保证金 {bid.deposit > 0 ? `${formatTbUnit(bid.deposit)}（已冻结）` : '无需保证金（后续加价）'}</span>
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                  {myBids.length === 0 && <div className="rounded-lg border border-dashed border-white/[0.12] p-8 text-center text-muted-foreground">暂无出价记录</div>}
                </div>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </motion.div>
      <PaymentDialog
        open={Boolean(payingId)}
        onOpenChange={(open) => !open && setPayingId('')}
        title="支付订单款项"
        description="支付密码仅用于本地演示。"
        onConfirm={async (pin) => {
          // 交易与订单两类记录都通过订单 ID 付款：交易需先找到对应订单。
          const orderId = state.orders.find((order) => order.id === payingId || order.tradeId === payingId)?.id;
          if (!orderId) return;
          const error = await payOrder(orderId, pin);
          setPayingId('');
          if (error) toast.error(error); else toast.success('支付成功');
        }}
      />
    </motion.div>
  );
}