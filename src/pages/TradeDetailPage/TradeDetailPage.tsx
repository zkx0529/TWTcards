import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { fadeUp, staggerContainer } from '@/lib/motion';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CardArt } from '@/components/CardArt';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PaymentDialog } from '@/components/PaymentDialog';
import { QrCodeImage } from '@/components/QrCodeImage';
import { useApp } from '@/state/AppContext';
import { ADDON_LABELS, cardTitle, formatDateTime, formatTb, SPECIAL_LABELS, VIP_LABELS } from '@/lib/twt';
import { toast } from 'sonner';

const statusText = {
  on_sale: '在售',
  pending_payment: '待付款',
  pending_delivery: '待核销',
  delivered: '已完成',
  refunded: '已退款',
  cancelled: '已取消',
};

export default function TradeDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { state, currentUser, buyTrade, cancelTrade } = useApp();
  const [dialog, setDialog] = useState<null | 'now' | 'later'>(null);
  const trade = state.trades.find((item) => item.id === id);
  if (!trade) return <div className="rounded-xl border border-dashed border-white/[0.12] p-8 text-center text-muted-foreground">交易不存在或已被移除</div>;
  const seller = state.users.find((user) => user.id === trade.sellerId);
  const buyer = state.users.find((user) => user.id === trade.buyerId);
  const series = state.series.find((item) => item.id === trade.seriesId);
  const isOwner = currentUser.id === trade.sellerId;
  const myOrder = state.orders.find((order) => order.tradeId === trade.id && order.buyerId === currentUser.id);

  const confirm = async (pin: string) => {
    if (!dialog) return;
    const error = await buyTrade(trade.id, dialog, pin);
    setDialog(null);
    if (error) toast.error(error);
    else toast.success(dialog === 'now' ? '购买成功' : '已锁定交易，请在 5 日内付款');
  };

  return (
    <motion.div
      variants={staggerContainer}
      initial="hidden"
      animate="show"
      className="grid gap-5 lg:grid-cols-[380px_1fr]"
    >
      <motion.div variants={fadeUp}>
        <Card className="overflow-hidden">
          <CardContent className="p-4">
            <CardArt card={trade} series={series} sellerVip={seller?.vip} className="h-96" />
          </CardContent>
        </Card>
      </motion.div>
      <div className="space-y-5">
        <motion.div variants={fadeUp}>
          <Card>
            <CardHeader className="flex-row items-start justify-between">
              <div>
                <CardTitle className="text-2xl">{cardTitle(trade, state.series)}</CardTitle>
                <div className="mt-2 text-sm text-muted-foreground">交易编码 {trade.code} · 发布时间 {formatDateTime(trade.createdAt)}</div>
              </div>
              <Badge>{statusText[trade.status]}</Badge>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
                <div className="rounded-lg bg-muted/40 p-3"><div className="text-muted-foreground">能力值</div><div className="text-lg font-bold">{trade.ability}</div></div>
                <div className="rounded-lg bg-muted/40 p-3"><div className="text-muted-foreground">进阶</div><div className="text-lg font-bold">{trade.advance}</div></div>
                <div className="rounded-lg bg-muted/40 p-3"><div className="text-muted-foreground">强化</div><div className="text-lg font-bold">{trade.enhance}</div></div>
                <div className="rounded-lg bg-muted/40 p-3"><div className="text-muted-foreground">突破</div><div className="text-lg font-bold">{trade.breakLevel}</div></div>
              </div>
              <div className="flex flex-wrap gap-2">
                {trade.specials.map((item) => <Badge key={item} variant="destructive">{SPECIAL_LABELS[item]}</Badge>)}
                {trade.addons.map((item) => <Badge key={item} className="bg-emerald-500/15 text-emerald-200">{ADDON_LABELS[item]}</Badge>)}
                {/* 卡面属性由 AI 识别自动填入时，在附加标签一栏补充黄色「AI验真」标记（#13） */}
                {trade.aiVerified && <Badge className="bg-amber-500/20 text-amber-200">AI验真</Badge>}
              </div>
              <div className="grid gap-2 rounded-xl border border-white/[0.08] p-4 sm:grid-cols-2">
                <div><span className="text-muted-foreground">卖家：</span>{seller?.username}（{seller ? VIP_LABELS[seller.vip] : '—'}）</div>
                {buyer && <div><span className="text-muted-foreground">买家：</span>{buyer.username}</div>}
                <div><span className="text-muted-foreground">卡面价值：</span>{formatTb(trade.faceValue)} TB</div>
                <div><span className="text-muted-foreground">售价：</span><span className="text-gold-gradient text-xl font-black">{formatTb(trade.price)} TB</span></div>
                <div><span className="text-muted-foreground">预计卖家到账：</span>{formatTb(trade.expectedReceive)} TB</div>
                <div><span className="text-muted-foreground">交付方式：</span>{trade.delivery === 'official' ? '官方交付' : '卖家交付'}</div>
                {trade.delivery === 'seller' && <div className="sm:col-span-2"><span className="text-muted-foreground">联系方式：</span>{trade.contact}</div>}
              </div>
              {trade.status === 'on_sale' && !isOwner && (
                <div className="flex flex-wrap gap-2">
                  <Button size="lg" onClick={() => setDialog('now')}>立即购买</Button>
                  <Button size="lg" variant="secondary" disabled={currentUser.vip < 5} onClick={() => setDialog('later')}>先买后付（V5+）</Button>
                </div>
              )}
              {isOwner && ['on_sale', 'pending_payment'].includes(trade.status) && (
                <Button variant="destructive" onClick={async () => {
                  if (!window.confirm('确定要取消这笔交易吗？取消后不可恢复。')) return;
                  const error = await cancelTrade(trade.id);
                  if (error) { toast.error(error); return; }
                  toast.success('交易已取消');
                  navigate('/my-orders');
                }}>取消交易</Button>
              )}
              {(isOwner || trade.buyerId === currentUser.id) && (
                <Button variant="outline" asChild><Link to="/my-orders">在我的订单中查看</Link></Button>
              )}
            </CardContent>
          </Card>
        </motion.div>
        {myOrder?.deliveryCode && (
          <motion.div variants={fadeUp}>
            <Card>
              <CardHeader><CardTitle className="text-lg">交付码</CardTitle></CardHeader>
              <CardContent className="flex flex-wrap items-center gap-5">
                <QrCodeImage value={myOrder.deliveryCode} />
                <div>
                  <div className="font-mono text-2xl font-bold tracking-wider text-gold-400">{myOrder.deliveryCode}</div>
                  <p className="mt-2 text-sm text-muted-foreground">请在后台「卡片核销」页面扫码或手动输入。</p>
                </div>
              </CardContent>
            </Card>
          </motion.div>
        )}
        {trade.deliveryCode && currentUser.role === 'admin' && (
          <motion.div variants={fadeUp}>
            <Card><CardContent className="pt-6 font-mono">管理员查看：{trade.deliveryCode}</CardContent></Card>
          </motion.div>
        )}
      </div>
      <PaymentDialog
        open={dialog !== null}
        onOpenChange={(open) => !open && setDialog(null)}
        title={dialog === 'later' ? '先买后付确认' : '确认立即购买'}
        description={dialog === 'later' ? '锁定交易后需在 5 日内付款，逾期账号将封禁 7 天。支付密码用于确认本人操作。' : '支付密码仅保存在本机，用于确认购买。'}
        confirmText={dialog === 'later' ? '锁定交易' : '确认支付'}
        onConfirm={confirm}
      />
    </motion.div>
  );
}
