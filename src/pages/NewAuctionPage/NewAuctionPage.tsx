import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { NumberField } from '@/components/NumberField';
import { CardFields, type CardFormValue } from '@/components/CardFields';
import { useApp } from '@/state/AppContext';
import { calculateCardValue, formatTb } from '@/lib/twt';
import { fadeUp, staggerContainer } from '@/lib/motion';
import { toast } from 'sonner';

function localDatetimeValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function NewAuctionPage() {
  const { createAuction, currentUser } = useApp();
  const navigate = useNavigate();
  const [card, setCard] = useState<CardFormValue>({ seriesId: '', cardCode: '', ability: 143, advance: 0, enhance: 0, breakLevel: 0, specials: [], addons: [], faceValue: 0 });
  const [startPrice, setStartPrice] = useState(0);
  const [minIncrement, setMinIncrement] = useState(1000);
  const [startAt, setStartAt] = useState(() => localDatetimeValue(new Date(Date.now() + 60000)));
  const [endAt, setEndAt] = useState(() => localDatetimeValue(new Date(Date.now() + 24 * 60 * 60000)));
  const faceValue = card.specials.length ? card.faceValue ?? 0 : calculateCardValue(card);
  const effectiveStartPrice = startPrice > 0 ? startPrice : faceValue;

  const submit = async () => {
    const error = await createAuction({
      ...card,
      faceValue,
      startPrice: effectiveStartPrice,
      minIncrement,
      startAt: new Date(startAt).toISOString(),
      endAt: new Date(endAt).toISOString(),
    });
    if (error) toast.error(error);
    else {
      toast.success('拍卖已创建');
      navigate('/auction');
    }
  };

  return (
    <motion.div variants={staggerContainer} initial="hidden" animate="show" className="mx-auto max-w-3xl space-y-5">
      <motion.div variants={fadeUp} className="relative overflow-hidden rounded-2xl border border-white/[0.08] p-6">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_50%_60%_at_15%_0%,hsl(43_55%_47%/0.08),transparent)]" />
        <div className="relative">
          <h1 className="text-3xl font-black text-white">发起拍卖</h1>
          <p className="mt-2 text-sm text-muted-foreground">当前 V{currentUser.vip}；V4 及以上可发起。参与者首次出价扣 10,000 TB 保证金，不抵扣成交价。</p>
        </div>
      </motion.div>
      <motion.div variants={fadeUp}>
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">卡牌信息</CardTitle>
            <CardDescription>填写卡牌属性与卡面图片</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <CardFields value={card} onChange={(patch) => setCard((prev) => ({ ...prev, ...patch }))} />
            <div className="rounded-lg border bg-muted/30 p-3 text-sm">卡面价值（TB）：<span className="font-bold text-gold-400">{formatTb(faceValue)} TB</span></div>
          </CardContent>
        </Card>
      </motion.div>
      <motion.div variants={fadeUp}>
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">拍卖规则与周期</CardTitle>
            <CardDescription>起拍价、加价幅度与起止时间</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-2">
            <div className="grid gap-1.5"><Label htmlFor="auction-start-price">起拍价（TB）</Label><NumberField id="auction-start-price" aria-label="起拍价" min={1000} value={effectiveStartPrice} onChange={setStartPrice} /><p className="text-xs text-muted-foreground">默认填入卡面价值，可手动修改，最低 1,000 TB</p></div>
            <div className="grid gap-1.5"><Label htmlFor="auction-min-increment">每次最低加价（TB）</Label><NumberField id="auction-min-increment" aria-label="每次最低加价" min={100} value={minIncrement} onChange={setMinIncrement} /><p className="text-xs text-muted-foreground">每次出价至少在此幅度上加价，最低 100 TB</p></div>
            <div className="grid gap-1.5"><Label htmlFor="auction-start-at">拍卖开始时间</Label><Input id="auction-start-at" type="datetime-local" value={startAt} onChange={(event) => setStartAt(event.target.value)} /><p className="text-xs text-muted-foreground">到该时间后拍卖自动进入「进行中」</p></div>
            <div className="grid gap-1.5"><Label htmlFor="auction-end-at">拍卖结束时间（截止）</Label><Input id="auction-end-at" type="datetime-local" value={endAt} onChange={(event) => setEndAt(event.target.value)} /><p className="text-xs text-muted-foreground">必须晚于开始时间；到点后由管理员结算</p></div>
          </CardContent>
        </Card>
      </motion.div>
      <motion.div variants={fadeUp}>
        <Button className="w-full" size="lg" onClick={submit}>发布拍卖</Button>
      </motion.div>
    </motion.div>
  );
}
