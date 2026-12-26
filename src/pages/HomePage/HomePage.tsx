import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { fadeUp, staggerContainer, staggerItem } from '@/lib/motion';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CardArt } from '@/components/CardArt';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useApp } from '@/state/AppContext';
import { cardTitle, formatTbUnit, VIP_LABELS } from '@/lib/twt';
import { Info } from 'lucide-react';

export default function HomePage() {
  const { state } = useApp();
  const [keyword, setKeyword] = useState('');
  const [seriesId, setSeriesId] = useState('');
  const [sort, setSort] = useState<'new' | 'priceAsc' | 'priceDesc'>('new');

  const trades = useMemo(() => {
    let result = state.trades.filter((trade) => trade.status === 'on_sale');
    if (keyword) result = result.filter((trade) => cardTitle(trade, state.series).toLowerCase().includes(keyword.toLowerCase()) || trade.code.toLowerCase().includes(keyword.toLowerCase()));
    if (seriesId) result = result.filter((trade) => trade.seriesId === seriesId);
    result = [...result].sort((a, b) => {
      if (sort === 'priceAsc') return a.price - b.price;
      if (sort === 'priceDesc') return b.price - a.price;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
    return result;
  }, [state.trades, state.series, keyword, seriesId, sort]);

  return (
    <motion.div
      variants={staggerContainer}
      initial="hidden"
      animate="show"
      className="space-y-6"
    >
      <motion.div
        variants={fadeUp}
        className="rounded-2xl border border-white/[0.08] bg-[radial-gradient(ellipse_50%_60%_at_15%_0%,hsl(43_55%_47%/0.08),transparent)] p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-black text-white">TWT 交易大厅</h1>
            <p className="mt-2 text-sm text-muted-foreground">当前在售 {state.trades.filter((trade) => trade.status === 'on_sale').length} 张卡；所有数据保存在本机 SQLite 数据库。</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline"><Link to="/public-rules"><Info className="mr-1 h-4 w-4" />信息公示</Link></Button>
            <Button asChild variant="secondary"><Link to="/shop">TB 商城</Link></Button>
            <Button asChild><Link to="/auction">拍卖中心</Link></Button>
          </div>
        </div>
      </motion.div>

      <motion.div variants={fadeUp}>
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-lg">筛选交易</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-[1fr_220px_180px]">
            <div className="grid gap-1.5">
              <Label htmlFor="filter-keyword" className="text-xs text-muted-foreground">搜索卡片代号 / 交易编码</Label>
              <Input id="filter-keyword" placeholder="输入卡片代号或交易编码关键词" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="filter-series" className="text-xs text-muted-foreground">卡面系列</Label>
              <select id="filter-series" className="h-9 rounded-md border border-input bg-transparent px-3 text-sm" value={seriesId} onChange={(event) => setSeriesId(event.target.value)}>
                <option value="">全部系列</option>
                {state.series.map((series) => <option key={series.id} value={series.id}>{series.name}</option>)}
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="filter-sort" className="text-xs text-muted-foreground">排序方式</Label>
              <select id="filter-sort" className="h-9 rounded-md border border-input bg-transparent px-3 text-sm" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
                <option value="new">最新发布</option>
                <option value="priceAsc">价格从低到高</option>
                <option value="priceDesc">价格从高到低</option>
              </select>
            </div>
          </CardContent>
        </Card>
      </motion.div>

      <motion.div
        key={keyword + seriesId + sort}
        variants={staggerContainer}
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      >
        {trades.map((trade) => {
          const seller = state.users.find((user) => user.id === trade.sellerId);
          const series = state.series.find((item) => item.id === trade.seriesId);
          return (
            <motion.div key={trade.id} variants={staggerItem}>
              <Card className="card-lift group h-full overflow-hidden">
                <CardContent className="p-3">
                  <CardArt card={trade} series={series} sellerVip={seller?.vip} className="h-56" />
                  <div className="mt-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="truncate text-sm font-bold">{cardTitle(trade, state.series)}</div>
                      <Badge variant="outline">{trade.delivery === 'official' ? '官方交付' : '卖家交付'}</Badge>
                    </div>
                    <div className="text-xs text-muted-foreground">卖家 {seller?.username ?? '—'} · {VIP_LABELS[seller?.vip ?? 0]}</div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">卡面价值 {formatTbUnit(trade.faceValue)}</span>
                      <span className="text-sm font-black text-gold-400">售价 {formatTbUnit(trade.price)}</span>
                    </div>
                    <Button asChild className="w-full"><Link to={`/trade/${trade.id}`}>查看详情</Link></Button>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          );
        })}
      </motion.div>
      {trades.length === 0 && (
        <motion.div variants={fadeUp} className="rounded-xl border border-dashed border-white/[0.12] p-12 text-center text-muted-foreground">
          暂无符合条件的交易
        </motion.div>
      )}
    </motion.div>
  );
}
