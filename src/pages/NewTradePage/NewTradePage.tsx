import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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

const initialCard: CardFormValue = {
  seriesId: '',
  cardCode: '',
  ability: 143,
  advance: 0,
  enhance: 0,
  breakLevel: 0,
  specials: [],
  addons: [],
  faceValue: 0,
};

export default function NewTradePage() {
  const { createTrade, currentUser } = useApp();
  const navigate = useNavigate();
  const [card, setCard] = useState<CardFormValue>(initialCard);
  const [price, setPrice] = useState(0);
  const [delivery, setDelivery] = useState<'official' | 'seller'>('official');
  const [contact, setContact] = useState('');
  const faceValue = card.specials.length ? card.faceValue ?? 0 : calculateCardValue(card);
  const maxPrice = useMemo(() => faceValue * 6, [faceValue]);
  const expected = sellerReceive(price || 0, currentUser.vip);

  const submit = async () => {
    const error = await createTrade({
      ...card,
      faceValue,
      price,
      delivery,
      contact,
    });
    if (error) {
      toast.error(error);
      return;
    }
    toast.success('交易已发布');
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
        <h1 className="text-3xl font-black text-white">新建交易</h1>
        <p className="mt-2 text-sm text-muted-foreground">填写卡片信息与出售方式，发布后将在交易大厅展示。</p>
      </motion.div>

      <motion.div variants={fadeUp}>
        <Card>
          <CardHeader>
            <CardTitle>交易信息</CardTitle>
            <CardDescription>出售价最高为卡面价值 6 倍；你当前 V{currentUser.vip} 卖家费率为 {VIP_RATES[currentUser.vip] * 100}%。</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <CardFields value={card} onChange={(patch) => setCard((prev) => ({ ...prev, ...patch }))} />
            <div className="grid gap-3 md:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="trade-price">出售价格（TB）</Label>
                <NumberField id="trade-price" aria-label="出售价格" min={1} max={maxPrice} value={price} onChange={setPrice} />
                <p className="text-xs text-muted-foreground">最高 {formatTb(maxPrice)} TB（卡面价值 × 6），预计到账 <span className="font-semibold text-gold-400">{formatTb(expected)} TB</span></p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="trade-delivery">交付方式</Label>
                <select id="trade-delivery" className="h-9 rounded-md border border-input bg-transparent px-3 text-sm" value={delivery} onChange={(event) => setDelivery(event.target.value as typeof delivery)}>
                  <option value="official">官方交付（生成交付码）</option>
                  <option value="seller">卖家交付（展示联系方式）</option>
                </select>
                <p className="text-xs text-muted-foreground">官方交付由系统生成交付码；卖家交付由你自行联系买家完成核销。</p>
              </div>
            </div>
            {delivery === 'seller' && (
              <div className="grid gap-1.5">
                <Label htmlFor="trade-contact">卖家联系方式（买家可见，必填）</Label>
                <Textarea id="trade-contact" value={contact} onChange={(event) => setContact(event.target.value)} placeholder="QQ / 微信 / 邮箱等" />
              </div>
            )}
            <Button className="w-full" size="lg" onClick={submit}>发布交易</Button>
          </CardContent>
        </Card>
      </motion.div>
    </motion.div>
  );
}
