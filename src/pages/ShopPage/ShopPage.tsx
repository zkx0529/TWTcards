import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { NumberField } from '@/components/NumberField';
import { useApp } from '@/state/AppContext';
import type { IShopItem } from '@/lib/types';
import { formatDate, formatTbUnit, shopLimitText, SHOP_LIMIT_WINDOW_TEXT, SHOP_MAX_SINGLE_QUANTITY } from '@/lib/twt';
import { getShopLimitStatus } from '@/lib/domain';
import { fadeUp, staggerContainer, staggerItem } from '@/lib/motion';
import { toast } from 'sonner';

/** 已过下架日期的商品不再出现在商城货架（购买校验仍在服务端兜底）。 */
function isOffShelf(item: IShopItem): boolean {
  return Boolean(item.offShelfDate && new Date(item.offShelfDate).getTime() < Date.now());
}

export default function ShopPage() {
  const { state, currentUser, buyShopItem } = useApp();
  const [categoryId, setCategoryId] = useState('');
  const [selected, setSelected] = useState<IShopItem | null>(null);
  const [quantity, setQuantity] = useState(1);

  const items = useMemo(
    () => state.shopItems.filter((item) => (!categoryId || item.categoryId === categoryId) && !isOffShelf(item)),
    [state.shopItems, categoryId],
  );
  const categoryName = (id: string) => state.shopCategories.find((item) => item.id === id)?.name ?? '未分类';

  // 限购状态由共享规则层算出，商城展示与后端拦截用的是同一份数据，
  // 避免出现「界面写 99 件、后端按 1 件拒单」这种对不上的情况。
  const limitStatus = useMemo(
    () => (selected ? getShopLimitStatus(state, selected, currentUser.id) : null),
    [state, selected, currentUser.id],
  );

  const buy = async () => {
    if (!selected) return;
    const error = await buyShopItem(selected.id, quantity);
    if (error) toast.error(error);
    else {
      toast.success('购买成功，交付码可在我的订单查看');
      setSelected(null);
    }
  };

  return (
    <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={fadeUp} className="relative overflow-hidden rounded-2xl border border-white/[0.08] p-6">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_50%_60%_at_15%_0%,hsl(43_55%_47%/0.08),transparent)]" />
        <div className="relative">
          <h1 className="text-3xl font-black text-white">TB 商城</h1>
          <p className="mt-2 text-sm text-muted-foreground">商品限购、库存、下架时间和交付码均在本机模拟；购买后可在后台核销。</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant={categoryId === '' ? 'default' : 'secondary'} size="sm" onClick={() => setCategoryId('')}>全部</Button>
            {[...state.shopCategories].sort((a, b) => a.sortOrder - b.sortOrder).map((category) => (
              <Button key={category.id} variant={categoryId === category.id ? 'default' : 'secondary'} size="sm" onClick={() => setCategoryId(category.id)}>{category.name}</Button>
            ))}
          </div>
        </div>
      </motion.div>
      <motion.div key={categoryId} variants={staggerContainer} initial="hidden" animate="show" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {items.map((item) => {
          const status = getShopLimitStatus(state, item, currentUser.id);
          const prerequisite = status.prerequisite;
          return (
            <motion.div key={item.id} variants={staggerItem}>
              <Card className="h-full overflow-hidden card-lift">
                <div className="relative flex h-40 items-center justify-center overflow-hidden bg-gradient-to-br from-[#141210] via-[#0D0C0A] to-black">
                  <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_80%_at_50%_0%,hsl(43_55%_47%/0.10),transparent)]" />
                  {item.imageDataUrl ? <img src={item.imageDataUrl} alt={item.name} className="absolute inset-0 h-full w-full object-cover" /> : <div className="text-3xl font-black tracking-[0.35em] text-gold-600/70">PACK</div>}
                  <Badge className="absolute left-2 top-2">{categoryName(item.categoryId)}</Badge>
                </div>
                <CardHeader className="pb-2">
                  <CardTitle className="text-lg">{item.name}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="min-h-10 text-sm text-muted-foreground">{item.description}</p>
                  {prerequisite && (
                    <div className="rounded border border-gold-500/20 bg-gold-600/10 px-2 py-1 text-xs text-gold-300">
                      需先购买「{prerequisite.itemName}」满 {prerequisite.requiredQuantity} 件
                      {prerequisite.itemExists
                        ? `（已购 ${prerequisite.purchasedQuantity} 件）`
                        : '（前置商品已下架，暂不可购买）'}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 text-xs">
                    <Badge variant="outline">库存 {item.stock} 件</Badge>
                    <Badge variant="outline">VIP {item.minVip}+ 可购</Badge>
                    {item.needDeliveryCode && <Badge variant="outline">含交付码</Badge>}
                    <Badge variant="outline">{shopLimitText(item.limitType, item.limitCount)}</Badge>
                    {item.offShelfDate && <Badge variant="outline">下架日期 {formatDate(item.offShelfDate)}</Badge>}
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xl font-black text-gold-400">{formatTbUnit(item.price)}</span>
                    <Button
                      disabled={item.stock <= 0 || currentUser.vip < item.minVip || status.maxQuantity < 1 || Boolean(prerequisite && !prerequisite.satisfied)}
                      onClick={() => { setSelected(item); setQuantity(1); }}
                    >购买</Button>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          );
        })}
      </motion.div>
      {items.length === 0 && (
        <motion.div variants={fadeUp} className="rounded-xl border border-dashed border-white/[0.12] p-8 text-center text-sm text-muted-foreground">
          该分类暂无商品
        </motion.div>
      )}
      <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认购买</DialogTitle>
            <DialogDescription>{selected?.name}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex justify-between text-sm"><span>商品单价（TB）</span><span>{selected ? formatTbUnit(selected.price) : ''}</span></div>
            <div className="grid gap-2">
              <Label htmlFor="buy-quantity">
                购买数量（1-{limitStatus?.maxQuantity ?? SHOP_MAX_SINGLE_QUANTITY} 件）
              </Label>
              <NumberField
                id="buy-quantity"
                aria-label="购买数量"
                min={1}
                max={limitStatus?.maxQuantity ?? SHOP_MAX_SINGLE_QUANTITY}
                value={quantity}
                onChange={setQuantity}
              />
              <p className="text-xs text-muted-foreground">{describeLimit(selected, limitStatus)}</p>
            </div>
            {limitStatus?.prerequisite && (
              <div className="rounded border border-gold-500/20 bg-gold-600/10 px-2 py-1 text-xs text-gold-300">
                需先购买「{limitStatus.prerequisite.itemName}」满 {limitStatus.prerequisite.requiredQuantity} 件
                {limitStatus.prerequisite.itemExists
                  ? `（已购 ${limitStatus.prerequisite.purchasedQuantity} 件）`
                  : '（前置商品已下架，暂不可购买）'}
              </div>
            )}
            <div className="flex justify-between rounded-lg bg-muted p-3 font-bold"><span>应付合计（TB）</span><span className="text-gold-gradient">{selected ? formatTbUnit(selected.price * quantity) : ''}</span></div>
          </div>
          <DialogFooter>
            <Button
              disabled={!selected || !limitStatus || limitStatus.maxQuantity < 1 || Boolean(limitStatus.prerequisite && !limitStatus.prerequisite.satisfied)}
              onClick={buy}
            >确认购买</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </motion.div>
  );
}

/**
 * 生成限购说明文案。
 *
 * 口径全部来自共享规则层，与后端 buyShopItem 的拦截条件一一对应：
 *   - 不限购：只受单次上限与库存约束；
 *   - 有限购：说明周期、限购数、已购数与本次还能买多少。
 */
function describeLimit(item: IShopItem | null, status: ReturnType<typeof getShopLimitStatus> | null): string {
  if (!item || !status) return `单次最多购买 ${SHOP_MAX_SINGLE_QUANTITY} 件。`;
  if (status.unlimited) return `不限购，单次最多购买 ${SHOP_MAX_SINGLE_QUANTITY} 件（受库存约束）。`;
  const windowText = SHOP_LIMIT_WINDOW_TEXT[status.limitType as Exclude<typeof status.limitType, 'none'>] ?? '累计';
  if (status.reachedLimit) return `已达${windowText}限购数量（${status.limitCount} 件），本期不能再购买。`;
  return `${windowText}限购 ${status.limitCount} 件，已购 ${status.purchased} 件，本次最多可购 ${status.maxQuantity} 件。`;
}
