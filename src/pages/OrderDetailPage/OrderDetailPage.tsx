import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { QrCodeImage } from '@/components/QrCodeImage';
import { CardArt } from '@/components/CardArt';
import { PaymentDialog } from '@/components/PaymentDialog';
import { useApp } from '@/state/AppContext';
import { ADDON_LABELS, formatDateTime, formatTbUnit, SPECIAL_LABELS, ORDER_STATUS_TEXT, ORDER_TYPE_TEXT, TRADE_STATUS_TEXT } from '@/lib/twt';
import { getOrderVerifyState } from '@/lib/domain';
import { fadeUp, staggerContainer } from '@/lib/motion';
import { toast } from 'sonner';

const VERIFY_STATE_TEXT = {
  pending: '待核销',
  verified: '已核销',
  none: '无需核销',
} as const;

/**
 * 订单详情页：点击「我的订单」中的任意订单进入（#16）。
 * 集中展示卡面信息、价格、上架与购买时间、买卖双方与核销情况，
 * 与后台的订单详情保持同一套字段口径。
 */
export default function OrderDetailPage() {
  const { id = '' } = useParams();
  const { state, currentUser, payOrder } = useApp();
  const [paying, setPaying] = useState(false);
  const order = state.orders.find((item) => item.id === id);

  if (!order) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-dashed border-white/[0.12] p-10 text-center text-muted-foreground">订单不存在或已被移除</div>
        <Button asChild variant="outline"><Link to="/my-orders">返回我的订单</Link></Button>
      </div>
    );
  }

  const buyer = state.users.find((user) => user.id === order.buyerId);
  const seller = state.users.find((user) => user.id === order.sellerId);
  const trade = state.trades.find((item) => item.id === order.tradeId);
  const auction = state.auctions.find((item) => item.id === order.auctionId);
  const shopItem = state.shopItems.find((item) => item.id === order.itemId);
  const card = trade ?? auction;
  const series = card ? state.series.find((item) => item.id === card.seriesId) : undefined;
  const verifyState = getOrderVerifyState(order);
  const canPay = order.buyerId === currentUser.id && order.status === 'unpaid';

  const timeline: Array<[string, string | undefined]> = [
    ['下单时间', order.createdAt],
    ['付款时间', order.paidAt],
    ['付款截止', order.dueAt],
    ['核销时间', order.deliveredAt],
  ];

  return (
    <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-5">
      <motion.div variants={fadeUp} className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[radial-gradient(ellipse_50%_60%_at_15%_0%,hsl(43_55%_47%/0.08),transparent)] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-black text-white">{order.name}{order.quantity > 1 ? ` × ${order.quantity}` : ''}</h1>
            <p className="mt-1 text-sm text-muted-foreground">订单号 {order.code}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{ORDER_STATUS_TEXT[order.status]}</Badge>
            <Badge variant="outline">{ORDER_TYPE_TEXT[order.type]}</Badge>
            <Badge variant={verifyState === 'verified' ? 'outline' : 'default'}>{VERIFY_STATE_TEXT[verifyState]}</Badge>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link to="/my-orders">返回我的订单</Link></Button>
          {trade && <Button asChild variant="secondary"><Link to={`/trade/${trade.id}`}>查看交易详情</Link></Button>}
          {canPay && <Button size="lg" onClick={() => setPaying(true)}>立即付款 {formatTbUnit(order.amount)}</Button>}
        </div>
      </motion.div>

      <div className="grid gap-5 lg:grid-cols-[340px_1fr]">
        <motion.div variants={fadeUp}>
          <Card className="overflow-hidden">
            <CardContent className="p-4">
              {card ? (
                <CardArt card={card} series={series} sellerVip={seller?.vip} className="h-80" />
              ) : shopItem?.imageDataUrl ? (
                <img src={shopItem.imageDataUrl} alt={shopItem.name} className="h-80 w-full rounded-xl object-cover" />
              ) : (
                <div className="flex h-80 items-center justify-center rounded-xl bg-gradient-to-br from-[#141210] to-black text-3xl font-black tracking-[0.35em] text-gold-600/70">PACK</div>
              )}
            </CardContent>
          </Card>
          {order.deliveryCode && (
            <motion.div variants={fadeUp}>
              <Card className="mt-5">
                <CardHeader><CardTitle className="text-lg">交付码</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  {order.deliveryCode.endsWith('USED') ? (
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">
                      该交付码已于 {formatDateTime(order.deliveredAt)} 完成核销。
                    </div>
                  ) : (
                    <>
                      <QrCodeImage value={order.deliveryCode} />
                      <div className="font-mono text-2xl font-bold tracking-wider text-gold-400">{order.deliveryCode}</div>
                      <p className="text-sm text-muted-foreground">请把此交付码或订单号交给管理员，在后台「核销」页扫码或手动输入即可完成核销。</p>
                    </>
                  )}
                </CardContent>
              </Card>
            </motion.div>
          )}
        </motion.div>

        <motion.div variants={fadeUp} className="space-y-5">
          <Card>
            <CardHeader><CardTitle className="text-lg">卡面信息</CardTitle></CardHeader>
            <CardContent>
              {card ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg bg-muted/40 p-3"><div className="text-xs text-muted-foreground">能力值</div><div className="text-lg font-bold">{card.ability}</div></div>
                  <div className="rounded-lg bg-muted/40 p-3"><div className="text-xs text-muted-foreground">进阶 / 强化 / 突破</div><div className="text-lg font-bold">{card.advance} / {card.enhance} / {card.breakLevel}</div></div>
                  <div className="rounded-lg bg-muted/40 p-3"><div className="text-xs text-muted-foreground">卡面系列</div><div className="font-medium">{card.seriesName || series?.name || '—'}</div></div>
                  <div className="rounded-lg bg-muted/40 p-3"><div className="text-xs text-muted-foreground">卡片代号</div><div className="font-medium">{card.cardCode || '—'}</div></div>
                  <div className="rounded-lg bg-muted/40 p-3"><div className="text-xs text-muted-foreground">卡面价值</div><div className="font-bold text-gold-400">{formatTbUnit(card.faceValue)}</div></div>
                  <div className="rounded-lg bg-muted/40 p-3"><div className="text-xs text-muted-foreground">上架时间</div><div className="font-medium">{formatDateTime(card.createdAt)}</div></div>
                  <div className="rounded-lg bg-muted/40 p-3"><div className="text-xs text-muted-foreground">{trade ? '售价' : '起拍价'}</div><div className="font-bold text-gold-400">{formatTbUnit(trade ? trade.price : auction?.startPrice ?? 0)}</div></div>
                  <div className="flex flex-wrap gap-2 sm:col-span-2">
                    {card.specials.map((item) => <Badge key={item} variant="destructive">{SPECIAL_LABELS[item]}</Badge>)}
                    {card.addons.map((item) => <Badge key={item} className="bg-emerald-500/15 text-emerald-200">{ADDON_LABELS[item]}</Badge>)}
                    {card.aiVerified && <Badge className="bg-amber-500/20 text-amber-200">AI验真</Badge>}
                  </div>
                  {trade && <div className="text-xs text-muted-foreground sm:col-span-2">交易状态：{TRADE_STATUS_TEXT[trade.status]}</div>}
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg bg-muted/40 p-3"><div className="text-xs text-muted-foreground">商品单价</div><div className="font-bold text-gold-400">{formatTbUnit(shopItem?.price ?? order.amount)}</div></div>
                  <div className="rounded-lg bg-muted/40 p-3"><div className="text-xs text-muted-foreground">是否需要核销</div><div className="font-medium">{shopItem?.needDeliveryCode ? '需要交付码核销' : '下单即交付'}</div></div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-lg">订单与时间线</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg bg-muted/40 p-3">
                  <div className="text-xs text-muted-foreground">买家信息</div>
                  <div className="mt-1 font-medium">{buyer?.username ?? '—'}</div>
                  <div className="text-xs text-muted-foreground">{buyer?.email || '未填写邮箱'}</div>
                  {buyer && <div className="text-xs text-muted-foreground">VIP {buyer.vip} · TB 余额 {formatTbUnit(buyer.tb)}</div>}
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <div className="text-xs text-muted-foreground">卖家信息</div>
                  <div className="mt-1 font-medium">{seller?.username ?? '平台自营'}</div>
                  <div className="text-xs text-muted-foreground">{seller?.email || '—'}</div>
                  {seller && <div className="text-xs text-muted-foreground">VIP {seller.vip} · TB 余额 {formatTbUnit(seller.tb)}</div>}
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <div className="text-xs text-muted-foreground">订单金额</div>
                  <div className="text-lg font-bold text-gold-400">{formatTbUnit(order.amount)}</div>
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <div className="text-xs text-muted-foreground">核销情况</div>
                  <div className="text-lg font-bold">{VERIFY_STATE_TEXT[verifyState]}</div>
                </div>
              </div>
              <div className="space-y-1 border-t border-white/[0.06] pt-3 text-sm">
                {timeline.map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-4">
                    <span className="text-muted-foreground">{label}</span>
                    <span>{formatDateTime(value)}</span>
                  </div>
                ))}
                <div className="flex justify-between gap-4">
                  <span className="text-muted-foreground">交付码</span>
                  <span className="font-mono">{order.deliveryCode || '—'}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </div>

      <PaymentDialog
        open={paying}
        onOpenChange={setPaying}
        title="支付订单"
        description={`订单 ${order.code} · 应付 ${formatTbUnit(order.amount)}`}
        onConfirm={async (pin) => {
          const error = await payOrder(order.id, pin);
          setPaying(false);
          if (error) toast.error(error); else toast.success('支付成功');
        }}
      />
    </motion.div>
  );
}