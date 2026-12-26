import { useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { fadeUp, staggerContainer } from '@/lib/motion';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { NumberField } from '@/components/NumberField';
import { CardFields, type CardFormValue } from '@/components/CardFields';
import { useApp } from '@/state/AppContext';
import { calculateCardValue, formatTb, sellerReceive, VIP_RATES } from '@/lib/twt';
import { toast } from 'sonner';

export default function EditTradePage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { state, currentUser, updateTrade } = useApp();
  const trade = state.trades.find((item) => item.id === id);
  const [card, setCard] = useState<CardFormValue>(() => trade ? {
    seriesId: trade.seriesId,
    cardCode: trade.cardCode,
    ability: trade.ability,
    advance: trade.advance,
    enhance: trade.enhance,
    breakLevel: trade.breakLevel,
    specials: trade.specials,
    addons: trade.addons,
    imageDataUrl: trade.imageDataUrl,
    faceValue: trade.faceValue,
  } : {
    seriesId: '',
    cardCode: '',
    ability: 143,
    advance: 0,
    enhance: 0,
    breakLevel: 0,
    specials: [],
    addons: [],
    faceValue: 0,
  });
  const [price, setPrice] = useState(trade?.price ?? 0);
  const [delivery, setDelivery] = useState(trade?.delivery ?? 'official');
  const [contact, setContact] = useState(trade?.contact ?? '');
  const faceValue = card.specials.length ? card.faceValue ?? 0 : calculateCardValue(card);
  const maxPrice = useMemo(() => faceValue * 6, [faceValue]);

  if (!trade || trade.sellerId !== currentUser.id || trade.status !== 'on_sale') return <Navigate to="/my-orders" replace />;

  const save = async () => {
    if (price <= 0) {
      toast.error('请输入出售价格');
      return;
    }
    if (price > maxPrice) {
      toast.error(`出售价不能超过卡面价值 6 倍（${formatTb(maxPrice)} TB）`);
      return;
    }
    if (delivery === 'seller' && !contact.trim()) {
      toast.error('卖家交付必须填写联系方式');
      return;
    }
    const error = await updateTrade(trade.id, {
      ...card,
      faceValue,
      price,
      delivery,
      contact,
      seriesName: state.series.find((series) => series.id === card.seriesId)?.name ?? trade.seriesName,
    });
    if (error) {
      toast.error(error);
      return;
    }
    toast.success('交易已修改');
    navigate('/my-orders');
  };

  return (
    <motion.div
      variants={staggerContainer}
      initial="hidden"
      animate="show"
      className="mx-auto max-w-3xl space-y-5"
    >
      <motion.div
        variants={fadeUp}
        className="rounded-2xl border border-white/[0.08] bg-[radial-gradient(ellipse_50%_60%_at_15%_0%,hsl(43_55%_47%/0.08),transparent)] p-6"
      >
        <h1 className="text-3xl font-black text-white">修改交易</h1>
        <p className="mt-2 text-sm text-muted-foreground">调整卡片信息、售价或交付方式，保存后立即生效。</p>
      </motion.div>

      <motion.div variants={fadeUp}>
        <Card>
          <CardHeader>
            <CardTitle>交易信息</CardTitle>
            <CardDescription>仅在售交易可修改；出售价最高为卡面价值 6 倍，你当前 V{currentUser.vip} 卖家费率为 {VIP_RATES[currentUser.vip] * 100}%。</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <CardFields value={card} onChange={(patch) => setCard((prev) => ({ ...prev, ...patch }))} />
            <div className="grid gap-3 md:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="edit-price">出售价格（TB）</Label>
                <NumberField id="edit-price" aria-label="出售价格" min={1} max={maxPrice} value={price} onChange={setPrice} />
                <p className="text-xs text-muted-foreground">最高 {formatTb(maxPrice)} TB（卡面价值 × 6），预计到账 <span className="font-semibold text-gold-400">{formatTb(sellerReceive(price || 0, currentUser.vip))} TB</span></p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="edit-delivery">交付方式</Label>
                <select id="edit-delivery" className="h-9 rounded-md border border-input bg-transparent px-3 text-sm" value={delivery} onChange={(event) => setDelivery(event.target.value as typeof delivery)}>
                  <option value="official">官方交付（生成交付码）</option>
                  <option value="seller">卖家交付（展示联系方式）</option>
                </select>
                <p className="text-xs text-muted-foreground">官方交付由系统生成交付码；卖家交付由你自行联系买家完成核销。</p>
              </div>
            </div>
            {delivery === 'seller' && <div className="grid gap-1.5"><Label htmlFor="edit-contact">卖家联系方式（买家可见，必填）</Label><Textarea id="edit-contact" value={contact} onChange={(event) => setContact(event.target.value)} placeholder="QQ / 微信 / 邮箱等" /></div>}
            <div className="flex gap-2">
              <Button className="flex-1" size="lg" onClick={save}>保存修改</Button>
              <Button variant="outline" size="lg" onClick={() => navigate('/my-orders')}>取消</Button>
            </div>
          </CardContent>
        </Card>
      </motion.div>
    </motion.div>
  );
}
